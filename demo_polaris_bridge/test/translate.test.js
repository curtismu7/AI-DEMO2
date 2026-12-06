'use strict';

// Unit tests for the OpenAI <-> Anthropic translation.
// Spec: docs/superpowers/specs/2026-12-06-polaris-openai-bridge.md
// Run: node --test demo_polaris_bridge/test/

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  toAnthropic, fromAnthropic, StreamTranslator, mapUpstreamError, BridgeError, DEFAULT_MAX_TOKENS,
} = require('../translate');

const M = 'anthropic.Polaris.Model.Smart.Medium';

test('system and developer messages join into system; text passes through', () => {
  const out = toAnthropic({
    model: M,
    messages: [
      { role: 'system', content: 'Be brief.' },
      { role: 'developer', content: [{ type: 'text', text: 'Answer in English.' }] },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello.' },
      { role: 'user', content: [{ type: 'text', text: 'Again' }] },
    ],
  });
  assert.deepEqual(out, {
    model: M,
    max_tokens: DEFAULT_MAX_TOKENS,
    system: 'Be brief.\n\nAnswer in English.',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Hi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Hello.' }] },
      { role: 'user', content: [{ type: 'text', text: 'Again' }] },
    ],
  });
});

test('image parts become image blocks (data URL and https URL)', () => {
  const out = toAnthropic({
    model: M,
    messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      { type: 'image_url', image_url: { url: 'https://example.com/a.jpg' } },
    ] }],
  });
  assert.deepEqual(out.messages[0].content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    { type: 'image', source: { type: 'url', url: 'https://example.com/a.jpg' } },
  ]);
});

test('assistant tool_calls become tool_use; consecutive tool messages merge into one user message', () => {
  const out = toAnthropic({
    model: M,
    messages: [
      { role: 'user', content: 'Weather in Paris and Rome?' },
      { role: 'assistant', content: null, tool_calls: [
        { id: 'call_1', type: 'function', function: { name: 'weather', arguments: '{"city":"Paris"}' } },
        { id: 'call_2', type: 'function', function: { name: 'weather', arguments: '' } },
      ] },
      { role: 'tool', tool_call_id: 'call_1', content: 'Sunny' },
      { role: 'tool', tool_call_id: 'call_2', content: [{ type: 'text', text: 'Rain' }] },
    ],
  });
  assert.deepEqual(out.messages.slice(1), [
    { role: 'assistant', content: [
      { type: 'tool_use', id: 'call_1', name: 'weather', input: { city: 'Paris' } },
      { type: 'tool_use', id: 'call_2', name: 'weather', input: {} },
    ] },
    { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'call_1', content: 'Sunny' },
      { type: 'tool_result', tool_use_id: 'call_2', content: [{ type: 'text', text: 'Rain' }] },
    ] },
  ]);
});

test('tools, tool_choice and parallel_tool_calls map across', () => {
  const tools = [{ type: 'function', function: { name: 'weather', description: 'Get weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } } },
    { type: 'function', function: { name: 'ping' } }];
  const base = { model: M, messages: [{ role: 'user', content: 'x' }], tools };
  const out = toAnthropic(base);
  assert.deepEqual(out.tools, [
    { name: 'weather', description: 'Get weather', input_schema: { type: 'object', properties: { city: { type: 'string' } } } },
    { name: 'ping', input_schema: { type: 'object', properties: {} } },
  ]);
  assert.equal(out.tool_choice, undefined);
  assert.deepEqual(toAnthropic({ ...base, tool_choice: 'auto' }).tool_choice, { type: 'auto' });
  assert.deepEqual(toAnthropic({ ...base, tool_choice: 'none' }).tool_choice, { type: 'none' });
  assert.deepEqual(toAnthropic({ ...base, tool_choice: 'required' }).tool_choice, { type: 'any' });
  assert.deepEqual(toAnthropic({ ...base, tool_choice: { type: 'function', function: { name: 'ping' } } }).tool_choice, { type: 'tool', name: 'ping' });
  assert.deepEqual(toAnthropic({ ...base, parallel_tool_calls: false }).tool_choice, { type: 'auto', disable_parallel_tool_use: true });
  assert.deepEqual(toAnthropic({ ...base, tool_choice: 'required', parallel_tool_calls: false }).tool_choice, { type: 'any', disable_parallel_tool_use: true });
});

test('sampling params: max tokens precedence, temperature clamp, stop, stream', () => {
  const m = [{ role: 'user', content: 'x' }];
  assert.equal(toAnthropic({ model: M, messages: m, max_tokens: 50 }).max_tokens, 50);
  assert.equal(toAnthropic({ model: M, messages: m, max_tokens: 50, max_completion_tokens: 70 }).max_tokens, 70);
  const out = toAnthropic({ model: M, messages: m, temperature: 1.7, top_p: 0.9, stop: 'END', stream: true });
  assert.equal(out.temperature, 1);
  assert.equal(out.top_p, undefined); // temperature wins; see the review-fix test below
  assert.deepEqual(out.stop_sequences, ['END']);
  assert.equal(out.stream, true);
  assert.deepEqual(toAnthropic({ model: M, messages: m, stop: ['a', 'b'] }).stop_sequences, ['a', 'b']);
  assert.equal(toAnthropic({ model: M, messages: m, temperature: 0.2 }).temperature, 0.2);
});

test('an empty assistant message is dropped', () => {
  const out = toAnthropic({ model: M, messages: [
    { role: 'user', content: 'a' }, { role: 'assistant', content: '' }, { role: 'user', content: 'b' }] });
  assert.deepEqual(out.messages, [{ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }]);
});

test('bad requests are refused with 400 before any upstream call', () => {
  const bad = [
    null,
    { model: M },
    { model: M, messages: [] },
    { messages: [{ role: 'user', content: 'x' }] },
    { model: M, messages: [{ role: 'user', content: 'x' }], n: 2 },
    { model: M, messages: [{ role: 'function', content: 'x' }] },
    { model: M, messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: {} }] }] },
    { model: M, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'ftp://x/y.png' } }] }] },
    { model: M, messages: [{ role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'f', arguments: '{not json' } }] }] },
    { model: M, messages: [{ role: 'user', content: 'x' }], max_tokens: 0 },
    { model: M, messages: [{ role: 'system', content: 'only a system prompt' }] },
  ];
  for (const body of bad) {
    assert.throws(() => toAnthropic(body), (e) => e instanceof BridgeError && e.status === 400, JSON.stringify(body));
  }
});

test('non-streaming response: text, tool calls, finish reason and usage', () => {
  const out = fromAnthropic({
    id: 'msg_1', type: 'message', role: 'assistant', model: M, stop_reason: 'tool_use',
    content: [
      { type: 'thinking', thinking: 'hidden', signature: 's' },
      { type: 'text', text: 'Checking ' },
      { type: 'text', text: 'now.' },
      { type: 'tool_use', id: 'toolu_1', name: 'weather', input: { city: 'Paris' } },
    ],
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 },
  }, 1700000000);
  assert.deepEqual(out, {
    id: 'chatcmpl-msg_1', object: 'chat.completion', created: 1700000000, model: M,
    choices: [{ index: 0, logprobs: null, finish_reason: 'tool_calls', message: {
      role: 'assistant', content: 'Checking now.',
      tool_calls: [{ id: 'toolu_1', type: 'function', function: { name: 'weather', arguments: '{"city":"Paris"}' } }],
    } }],
    usage: { prompt_tokens: 15, completion_tokens: 5, total_tokens: 20 },
  });
});

test('finish reasons map; tool-only reply has null content', () => {
  const r = (stop_reason, content = [{ type: 'text', text: 'x' }]) =>
    fromAnthropic({ id: 'm', model: M, stop_reason, content, usage: { input_tokens: 1, output_tokens: 1 } }, 1).choices[0];
  assert.equal(r('end_turn').finish_reason, 'stop');
  assert.equal(r('stop_sequence').finish_reason, 'stop');
  assert.equal(r('max_tokens').finish_reason, 'length');
  assert.equal(r('refusal').finish_reason, 'content_filter');
  const only = r('tool_use', [{ type: 'tool_use', id: 't', name: 'f', input: {} }]);
  assert.equal(only.message.content, null);
  assert.equal(only.message.tool_calls[0].function.arguments, '{}');
  assert.equal(r('end_turn', []).message.content, '');
  assert.equal(r('end_turn', []).message.tool_calls, undefined);
});

function runStream(events, includeUsage) {
  const t = new StreamTranslator({ created: 1, includeUsage });
  const chunks = [];
  for (const [type, data] of events) chunks.push(...t.feed(type, data));
  return { chunks, done: t.done };
}

const STREAM = [
  ['message_start', { type: 'message_start', message: { id: 'msg_s', model: M, usage: { input_tokens: 7, output_tokens: 1 } } }],
  ['ping', { type: 'ping' }],
  ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'secret' } }],
  ['content_block_stop', { type: 'content_block_stop', index: 0 }],
  ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Checking ' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'now.' } }],
  ['content_block_stop', { type: 'content_block_stop', index: 1 }],
  ['content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_a', name: 'weather', input: {} } }],
  ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"city":' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"Paris"}' } }],
  ['content_block_stop', { type: 'content_block_stop', index: 2 }],
  ['content_block_start', { type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 'toolu_b', name: 'ping', input: {} } }],
  ['content_block_stop', { type: 'content_block_stop', index: 3 }],
  ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } }],
  ['message_stop', { type: 'message_stop' }],
];

test('stream: chunks rebuild the same text and tool calls as a non-streaming reply', () => {
  const { chunks, done } = runStream(STREAM, false);
  assert.equal(done, true);
  for (const c of chunks) {
    assert.equal(c.object, 'chat.completion.chunk');
    assert.equal(c.id, 'chatcmpl-msg_s');
    assert.equal(c.model, M);
  }
  assert.deepEqual(chunks[0].choices[0].delta, { role: 'assistant', content: '' });
  let text = '';
  const calls = [];
  for (const c of chunks) {
    const d = c.choices[0].delta;
    if (d.content) text += d.content;
    for (const tc of d.tool_calls || []) {
      calls[tc.index] ||= { id: '', name: '', arguments: '' };
      if (tc.id) calls[tc.index].id = tc.id;
      if (tc.function?.name) calls[tc.index].name = tc.function.name;
      calls[tc.index].arguments += tc.function?.arguments || '';
    }
  }
  assert.equal(text, 'Checking now.');
  assert.ok(!JSON.stringify(chunks).includes('secret'), 'thinking text must not leak');
  assert.deepEqual(calls, [
    { id: 'toolu_a', name: 'weather', arguments: '{"city":"Paris"}' },
    { id: 'toolu_b', name: 'ping', arguments: '' },
  ]);
  const last = chunks.at(-1);
  assert.deepEqual(last.choices[0].delta, {});
  assert.equal(last.choices[0].finish_reason, 'tool_calls');
  assert.equal(chunks.filter((c) => c.choices[0]?.finish_reason).length, 1);
  assert.ok(chunks.every((c) => c.usage === undefined));
});

test('stream: include_usage adds a final usage chunk with empty choices', () => {
  const { chunks } = runStream(STREAM, true);
  const last = chunks.at(-1);
  assert.deepEqual(last.choices, []);
  assert.deepEqual(last.usage, { prompt_tokens: 7, completion_tokens: 9, total_tokens: 16 });
});

test('stream: an error event becomes a BridgeError', () => {
  const t = new StreamTranslator({ created: 1 });
  assert.throws(() => t.feed('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }),
    (e) => e instanceof BridgeError && e.message === 'Overloaded' && e.type === 'server_error');
});

test('upstream errors map to the OpenAI error shape', () => {
  assert.deepEqual(mapUpstreamError(429, JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'Slow down' } })),
    { error: { message: 'Slow down', type: 'rate_limit_error', code: 'rate_limit_error' } });
  assert.deepEqual(mapUpstreamError(401, JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })),
    { error: { message: 'invalid x-api-key', type: 'authentication_error', code: 'authentication_error' } });
  assert.deepEqual(mapUpstreamError(529, JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })),
    { error: { message: 'Overloaded', type: 'server_error', code: 'overloaded_error' } });
  // An OpenAI-style body from an intermediate gateway keeps its message.
  assert.deepEqual(mapUpstreamError(400, JSON.stringify({ error: { message: 'bad model', type: 'invalid_request_error' } })),
    { error: { message: 'bad model', type: 'invalid_request_error', code: 'invalid_request_error' } });
  // HTML or other junk is not echoed.
  assert.deepEqual(mapUpstreamError(502, '<html>Bad gateway</html>'),
    { error: { message: 'Polaris returned HTTP 502', type: 'server_error', code: null } });
});

// ---- review fixes (2026-12-06) --------------------------------------------
const { parseSSE } = require('../translate');

test('temperature and top_p together: top_p is dropped (newer Claude models refuse both)', () => {
  const out = toAnthropic({ model: M, messages: [{ role: 'user', content: 'x' }], temperature: 0.2, top_p: 1 });
  assert.equal(out.temperature, 0.2);
  assert.equal(out.top_p, undefined);
  assert.equal(toAnthropic({ model: M, messages: [{ role: 'user', content: 'x' }], top_p: 0.5 }).top_p, 0.5);
});

test('empty text parts are dropped', () => {
  const out = toAnthropic({ model: M, messages: [{ role: 'user', content: [{ type: 'text', text: '' }, { type: 'text', text: 'hi' }] }] });
  assert.deepEqual(out.messages[0].content, [{ type: 'text', text: 'hi' }]);
});

test('response_format other than text is refused', () => {
  const m = [{ role: 'user', content: 'x' }];
  for (const type of ['json_object', 'json_schema']) {
    assert.throws(() => toAnthropic({ model: M, messages: m, response_format: { type } }), (e) => e.status === 400);
  }
  assert.doesNotThrow(() => toAnthropic({ model: M, messages: m, response_format: { type: 'text' } }));
});

test('SSE parser handles LF, CRLF and mixed separators', async () => {
  const text = 'event: a\ndata: 1\n\nevent: b\r\ndata: 2\r\n\nevent: c\r\ndata: 3\r\n\r\nevent: d\ndata: 4\n\n';
  async function* byChar() { for (const ch of text) yield new TextEncoder().encode(ch); }
  async function* whole() { yield new TextEncoder().encode(text); }
  for (const src of [byChar, whole]) {
    const got = [];
    for await (const ev of parseSSE(src())) got.push(`${ev.event}=${ev.data}`);
    assert.deepEqual(got, ['a=1', 'b=2', 'c=3', 'd=4'], src.name);
  }
});
