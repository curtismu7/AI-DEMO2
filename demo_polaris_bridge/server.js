'use strict';

// polaris-bridge: a gateway sidecar that accepts OpenAI chat/completions and
// calls Polaris (Anthropic Messages). The Privilege gateway's
// OpenAI-Compatible (Custom) key points its CustomUpstream at this sidecar and
// sends the Polaris key as `Authorization: Bearer`; we forward it as x-api-key.
// No secret lives here.
// Spec: docs/superpowers/specs/2026-12-06-polaris-openai-bridge.md

const http = require('node:http');
const { toAnthropic, fromAnthropic, StreamTranslator, mapUpstreamError, parseSSE, usageOf, BridgeError } = require('./translate');

const PORT = Number(process.env.PORT || 8087);
const HOST = process.env.HOST || '127.0.0.1';
const BASE = (process.env.POLARIS_BASE_URL || 'https://llm-gateway.polaris.pingidentity.com/v1').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS || 120000);
const MAX_BODY = Number(process.env.MAX_BODY_BYTES || 10 * 1024 * 1024);
const ANTHROPIC_VERSION = '2023-06-01';
const CHAT_PATHS = new Set(['/v1/chat/completions', '/chat/completions']);

function log(fields) {
  console.log(JSON.stringify({ msg: 'polaris-bridge', ...fields }));
}

function sendJSON(res, status, body, headers = {}) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s), ...headers });
  res.end(s);
}

const errBody = (message, type, code = null) => ({ error: { message, type, code } });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    let size = 0;
    let tooLarge = declared > MAX_BODY;
    const parts = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) tooLarge = true;
      if (!tooLarge) parts.push(c);
    });
    req.on('end', () => (tooLarge ? reject(new BridgeError(413, 'request body too large')) : resolve(Buffer.concat(parts).toString('utf8'))));
    req.on('error', reject);
  });
}

async function handleChat(req, res) {
  const started = Date.now();
  const line = { status: 0, model: null, stream: false };
  const finish = (extra) => log({ ...line, ...extra, latencyMs: Date.now() - started });

  const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization || '');
  let raw;
  try {
    raw = await readBody(req);
  } catch (e) {
    line.status = e.status || 400;
    sendJSON(res, line.status, errBody(e.message, 'invalid_request_error'));
    return finish({ error: 'body' });
  }
  if (!m) {
    line.status = 401;
    sendJSON(res, 401, errBody('missing bearer token (the Polaris key the gateway injects)', 'authentication_error'));
    return finish({ error: 'no_bearer' });
  }

  let body;
  let upstreamBody;
  try {
    try { body = JSON.parse(raw); } catch { throw new BridgeError(400, 'request body is not valid JSON'); }
    upstreamBody = toAnthropic(body);
  } catch (e) {
    line.status = e.status || 400;
    sendJSON(res, line.status, e instanceof BridgeError ? e.toBody() : errBody('bad request', 'invalid_request_error'));
    return finish({ error: 'translate' });
  }
  line.model = upstreamBody.model;
  line.stream = !!upstreamBody.stream;

  const ac = new AbortController();
  let timedOut = false;
  let timer;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; ac.abort(); }, TIMEOUT_MS); };
  res.on('close', () => { if (!res.writableFinished) ac.abort(); clearTimeout(timer); });
  arm();

  let upstream;
  try {
    upstream = await fetch(`${BASE}/messages`, {
      method: 'POST',
      signal: ac.signal,
      headers: {
        'content-type': 'application/json',
        accept: upstreamBody.stream ? 'text/event-stream' : 'application/json',
        'x-api-key': m[1],
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify(upstreamBody),
    });
  } catch {
    clearTimeout(timer);
    if (res.destroyed) return finish({ status: 499, error: 'client_closed' });
    line.status = timedOut ? 504 : 502;
    sendJSON(res, line.status, errBody(timedOut ? 'Polaris did not answer in time' : 'Polaris is unreachable', 'server_error'));
    return finish({ error: timedOut ? 'timeout' : 'unreachable' });
  }

  if (!upstream.ok) {
    let text = '';
    try { text = await upstream.text(); } catch { /* ignore */ }
    clearTimeout(timer);
    line.status = upstream.status;
    const mapped = mapUpstreamError(upstream.status, text);
    const ra = upstream.headers.get('retry-after');
    sendJSON(res, upstream.status, mapped, ra ? { 'retry-after': ra } : {});
    return finish({ error: mapped.error.code || 'upstream' });
  }

  if (!upstreamBody.stream) {
    try {
      const json = await upstream.json();
      clearTimeout(timer);
      const out = fromAnthropic(json);
      line.status = 200;
      sendJSON(res, 200, out);
      return finish({ promptTokens: out.usage.prompt_tokens, completionTokens: out.usage.completion_tokens });
    } catch {
      clearTimeout(timer);
      if (res.destroyed) return finish({ status: 499, error: 'client_closed' });
      line.status = timedOut ? 504 : 502;
      sendJSON(res, line.status, errBody(timedOut ? 'Polaris did not answer in time' : 'Polaris sent an unreadable answer', 'server_error'));
      return finish({ error: timedOut ? 'timeout' : 'bad_upstream_body' });
    }
  }

  // Streaming: translate event by event; the timeout is an idle timeout.
  line.status = 200;
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const t = new StreamTranslator({ includeUsage: body.stream_options?.include_usage === true });
  const write = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  let error = null;
  try {
    for await (const ev of parseSSE(upstream.body)) {
      arm();
      let data;
      try { data = JSON.parse(ev.data); } catch { continue; }
      for (const c of t.feed(ev.event === 'message' ? data.type : ev.event, data)) write(c);
      if (t.done) break;
    }
    if (!t.done) throw new BridgeError(502, 'Polaris ended the stream early', 'server_error');
  } catch (e) {
    error = e;
  }
  clearTimeout(timer);
  if (res.destroyed) return finish({ status: 499, error: 'client_closed' });
  if (error) {
    const be = error instanceof BridgeError ? error
      : new BridgeError(timedOut ? 504 : 502, timedOut ? 'Polaris went silent mid-stream' : 'Polaris stream failed', 'server_error');
    write(be.toBody());
    res.end();
    return finish({ error: be.code || (timedOut ? 'stream_timeout' : 'stream_broken') });
  }
  res.end('data: [DONE]\n\n');
  const u = usageOf(t.usage);
  return finish({ promptTokens: u.prompt_tokens, completionTokens: u.completion_tokens });
}

const server = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://bridge').pathname;
  if (path === '/health') {
    if (req.method !== 'GET') return sendJSON(res, 405, errBody('method not allowed', 'invalid_request_error'));
    return sendJSON(res, 200, { ok: true });
  }
  if (CHAT_PATHS.has(path)) {
    if (req.method !== 'POST') return sendJSON(res, 405, errBody('method not allowed', 'invalid_request_error'));
    return handleChat(req, res).catch(() => {
      if (!res.headersSent) sendJSON(res, 500, errBody('internal error', 'server_error'));
      else res.end();
      log({ status: 500, error: 'internal' });
    });
  }
  return sendJSON(res, 404, errBody('not found', 'invalid_request_error'));
});

server.listen(PORT, HOST, () => {
  console.log(`polaris-bridge listening on ${HOST}:${PORT} -> ${new URL(BASE).origin}`);
});

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
