'use strict';

// OpenAI chat/completions <-> Anthropic Messages, pure functions, no I/O.
// Spec: docs/superpowers/specs/2026-12-06-polaris-openai-bridge.md

const DEFAULT_MAX_TOKENS = 4096;

class BridgeError extends Error {
  constructor(status, message, type = 'invalid_request_error', code = null) {
    super(message);
    this.status = status;
    this.type = type;
    this.code = code;
  }
  toBody() {
    return { error: { message: this.message, type: this.type, code: this.code } };
  }
}

const bad = (message) => new BridgeError(400, message);

function textOf(content, where) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p) => {
      if (p?.type !== 'text' || typeof p.text !== 'string') throw bad(`${where}: only text parts are supported`);
      return p.text;
    }).join('');
  }
  if (content == null) return '';
  throw bad(`${where}: content must be a string or an array of parts`);
}

function imageBlock(part) {
  const url = part?.image_url?.url;
  if (typeof url !== 'string') throw bad('image_url part needs image_url.url');
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  if (m) return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } };
  if (/^https?:\/\//i.test(url)) return { type: 'image', source: { type: 'url', url } };
  throw bad('image_url.url must be a data: URL or an http(s) URL');
}

function userBlocks(content) {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  if (!Array.isArray(content)) throw bad('user content must be a string or an array of parts');
  return content.flatMap((p) => {
    // Anthropic refuses an empty text block.
    if (p?.type === 'text' && typeof p.text === 'string') return p.text ? [{ type: 'text', text: p.text }] : [];
    if (p?.type === 'image_url') return [imageBlock(p)];
    throw bad(`unsupported content part type: ${String(p?.type)}`);
  });
}

function parseArgs(args, name) {
  if (args == null || args === '') return {};
  if (typeof args !== 'string') throw bad(`tool call ${name}: arguments must be a JSON string`);
  try {
    const v = JSON.parse(args);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    return v;
  } catch {
    throw bad(`tool call ${name}: arguments are not a JSON object`);
  }
}

function assistantBlocks(msg) {
  const blocks = [];
  const text = textOf(msg.content, 'assistant');
  if (text) blocks.push({ type: 'text', text });
  for (const tc of msg.tool_calls || []) {
    const name = tc?.function?.name;
    if (typeof tc?.id !== 'string' || typeof name !== 'string') throw bad('tool_calls need id and function.name');
    blocks.push({ type: 'tool_use', id: tc.id, name, input: parseArgs(tc.function.arguments, name) });
  }
  return blocks;
}

function toolResultBlock(msg) {
  if (typeof msg.tool_call_id !== 'string') throw bad('tool message needs tool_call_id');
  let content;
  if (typeof msg.content === 'string') content = msg.content;
  else if (Array.isArray(msg.content)) content = [{ type: 'text', text: textOf(msg.content, 'tool') }];
  else throw bad('tool content must be a string or an array of text parts');
  return { type: 'tool_result', tool_use_id: msg.tool_call_id, content };
}

function mapToolChoice(choice, parallel) {
  let out;
  if (choice === undefined || choice === null) out = parallel === false ? { type: 'auto' } : undefined;
  else if (choice === 'auto') out = { type: 'auto' };
  else if (choice === 'none') out = { type: 'none' };
  else if (choice === 'required') out = { type: 'any' };
  else if (choice?.type === 'function' && typeof choice.function?.name === 'string') out = { type: 'tool', name: choice.function.name };
  else throw bad('unsupported tool_choice');
  if (out && parallel === false && out.type !== 'none') out.disable_parallel_tool_use = true;
  return out;
}

function toAnthropic(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw bad('request body must be a JSON object');
  if (typeof body.model !== 'string' || !body.model) throw bad('model is required');
  if (!Array.isArray(body.messages) || body.messages.length === 0) throw bad('messages must be a non-empty array');
  if (body.n !== undefined && body.n !== 1) throw bad('n > 1 is not supported');
  const rf = body.response_format?.type;
  if (rf !== undefined && rf !== 'text') throw bad(`response_format ${String(rf)} is not supported; ask for JSON in the prompt instead`);

  const system = [];
  const messages = [];
  const push = (role, blocks) => {
    if (blocks.length === 0) return;
    const prev = messages.at(-1);
    if (prev && prev.role === role) prev.content.push(...blocks);
    else messages.push({ role, content: blocks });
  };

  for (const msg of body.messages) {
    switch (msg?.role) {
      case 'system':
      case 'developer': {
        const t = textOf(msg.content, msg.role);
        if (t) system.push(t);
        break;
      }
      case 'user': push('user', userBlocks(msg.content)); break;
      case 'assistant': push('assistant', assistantBlocks(msg)); break;
      case 'tool': push('user', [toolResultBlock(msg)]); break;
      default: throw bad(`unsupported role: ${String(msg?.role)}`);
    }
  }
  if (messages.length === 0) throw bad('messages must include at least one user or assistant message');

  const maxTokens = body.max_completion_tokens ?? body.max_tokens ?? DEFAULT_MAX_TOKENS;
  if (!Number.isInteger(maxTokens) || maxTokens < 1) throw bad('max_tokens must be a positive integer');

  const out = { model: body.model, max_tokens: maxTokens };
  if (system.length) out.system = system.join('\n\n');
  out.messages = messages;

  if (Array.isArray(body.tools) && body.tools.length) {
    out.tools = body.tools.map((t) => {
      if (t?.type !== 'function' || typeof t.function?.name !== 'string') throw bad('only function tools are supported');
      const tool = { name: t.function.name };
      if (t.function.description) tool.description = t.function.description;
      tool.input_schema = t.function.parameters || { type: 'object', properties: {} };
      return tool;
    });
  }
  const tc = mapToolChoice(body.tool_choice, body.parallel_tool_calls);
  if (tc && out.tools) out.tool_choice = tc;

  if (typeof body.temperature === 'number') out.temperature = Math.min(Math.max(body.temperature, 0), 1);
  // Newer Claude models refuse temperature and top_p together; temperature wins.
  if (typeof body.top_p === 'number' && out.temperature === undefined) out.top_p = body.top_p;
  if (typeof body.stop === 'string') out.stop_sequences = [body.stop];
  else if (Array.isArray(body.stop) && body.stop.length) out.stop_sequences = body.stop.filter((s) => typeof s === 'string');
  if (body.stream === true) out.stream = true;
  return out;
}

const FINISH = { end_turn: 'stop', stop_sequence: 'stop', max_tokens: 'length', tool_use: 'tool_calls', refusal: 'content_filter', pause_turn: 'stop' };
const finishReason = (r) => FINISH[r] || 'stop';

function usageOf(u = {}) {
  const prompt = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
  const completion = u.output_tokens || 0;
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
}

function fromAnthropic(resp, created = Math.floor(Date.now() / 1000)) {
  const blocks = Array.isArray(resp.content) ? resp.content : [];
  const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const toolCalls = blocks.filter((b) => b.type === 'tool_use').map((b) => ({
    id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
  }));
  const message = { role: 'assistant', content: text || (toolCalls.length ? null : '') };
  if (toolCalls.length) message.tool_calls = toolCalls;
  return {
    id: `chatcmpl-${resp.id}`,
    object: 'chat.completion',
    created,
    model: resp.model,
    choices: [{ index: 0, logprobs: null, finish_reason: finishReason(resp.stop_reason), message }],
    usage: usageOf(resp.usage),
  };
}

const ERROR_TYPES = {
  invalid_request_error: 'invalid_request_error',
  authentication_error: 'authentication_error',
  permission_error: 'permission_error',
  not_found_error: 'not_found_error',
  request_too_large: 'invalid_request_error',
  rate_limit_error: 'rate_limit_error',
  api_error: 'server_error',
  overloaded_error: 'server_error',
};

function mapUpstreamError(status, bodyText) {
  let err;
  try { err = JSON.parse(bodyText)?.error; } catch { /* not JSON */ }
  if (err && typeof err.message === 'string') {
    const t = typeof err.type === 'string' ? err.type : null;
    return { error: { message: err.message, type: ERROR_TYPES[t] || (status >= 500 ? 'server_error' : 'invalid_request_error'), code: t } };
  }
  return { error: { message: `Polaris returned HTTP ${status}`, type: status >= 500 ? 'server_error' : 'invalid_request_error', code: null } };
}

// Turns Anthropic stream events into OpenAI chat.completion.chunk objects.
class StreamTranslator {
  constructor({ created = Math.floor(Date.now() / 1000), includeUsage = false } = {}) {
    this.created = created;
    this.includeUsage = includeUsage;
    this.id = 'chatcmpl-unknown';
    this.model = undefined;
    this.usage = {};
    this.stopReason = null;
    this.toolIndex = new Map(); // anthropic block index -> openai tool_calls index
    this.done = false;
  }

  chunk(delta, finish = null) {
    return {
      id: this.id, object: 'chat.completion.chunk', created: this.created, model: this.model,
      choices: [{ index: 0, delta, logprobs: null, finish_reason: finish }],
    };
  }

  feed(type, data) {
    switch (type) {
      case 'message_start': {
        const m = data.message || {};
        if (m.id) this.id = `chatcmpl-${m.id}`;
        this.model = m.model;
        Object.assign(this.usage, m.usage);
        return [this.chunk({ role: 'assistant', content: '' })];
      }
      case 'content_block_start': {
        const b = data.content_block || {};
        if (b.type === 'text' && b.text) return [this.chunk({ content: b.text })];
        if (b.type === 'tool_use') {
          const i = this.toolIndex.size;
          this.toolIndex.set(data.index, i);
          return [this.chunk({ tool_calls: [{ index: i, id: b.id, type: 'function', function: { name: b.name, arguments: '' } }] })];
        }
        return [];
      }
      case 'content_block_delta': {
        const d = data.delta || {};
        if (d.type === 'text_delta' && d.text) return [this.chunk({ content: d.text })];
        if (d.type === 'input_json_delta' && this.toolIndex.has(data.index) && d.partial_json) {
          return [this.chunk({ tool_calls: [{ index: this.toolIndex.get(data.index), function: { arguments: d.partial_json } }] })];
        }
        return [];
      }
      case 'message_delta':
        if (data.delta?.stop_reason) this.stopReason = data.delta.stop_reason;
        Object.assign(this.usage, data.usage);
        return [];
      case 'message_stop': {
        this.done = true;
        const out = [this.chunk({}, finishReason(this.stopReason))];
        if (this.includeUsage) {
          out.push({ id: this.id, object: 'chat.completion.chunk', created: this.created, model: this.model, choices: [], usage: usageOf(this.usage) });
        }
        return out;
      }
      case 'error': {
        const e = data.error || {};
        throw new BridgeError(502, e.message || 'Polaris stream error', ERROR_TYPES[e.type] || 'server_error', e.type || null);
      }
      default:
        return []; // ping, content_block_stop, unknown future events
    }
  }
}

// Parses an SSE byte stream into { event, data } objects.
async function* parseSSE(stream) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const piece of stream) {
    buf += decoder.decode(piece, { stream: true });
    let m;
    while ((m = /\r?\n\r?\n/.exec(buf)) !== null) {
      const raw = buf.slice(0, m.index);
      buf = buf.slice(m.index + m[0].length);
      let event = 'message';
      const data = [];
      for (const line of raw.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) yield { event, data: data.join('\n') };
    }
  }
}

module.exports = { toAnthropic, fromAnthropic, StreamTranslator, mapUpstreamError, parseSSE, usageOf, BridgeError, DEFAULT_MAX_TOKENS };
