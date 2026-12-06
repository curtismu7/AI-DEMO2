'use strict';

// End-to-end tests: the bridge runs as a child process against a fake Polaris.
// Spec: docs/superpowers/specs/2026-12-06-polaris-openai-bridge.md
// Run: node --test demo_polaris_bridge/test/

const assert = require('node:assert/strict');
const { test, before, after, beforeEach } = require('node:test');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');
const KEY = 'polaris-test-key-5d1c9e';
const PROMPT = 'The secret prompt text 8b2f';
const M = 'anthropic.Polaris.Model.Smart.Medium';

// ---- fake Polaris ---------------------------------------------------------
let fake;
let fakePort;
let seen = [];          // requests the fake received
let behave = null;      // (req, res, body) => void, set per test

function sse(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [type, data] of events) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  res.end();
}

const REPLY = {
  id: 'msg_1', type: 'message', role: 'assistant', model: M, stop_reason: 'end_turn',
  content: [{ type: 'text', text: 'Bonjour' }], usage: { input_tokens: 4, output_tokens: 2 },
};

const STREAM = [
  ['message_start', { type: 'message_start', message: { id: 'msg_s', model: M, usage: { input_tokens: 4, output_tokens: 1 } } }],
  ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Bon' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'jour' } }],
  ['content_block_stop', { type: 'content_block_stop', index: 0 }],
  ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }],
  ['message_stop', { type: 'message_stop' }],
];

// ---- bridge child process -------------------------------------------------
let child;
let bridgePort;
let logs = '';

function startBridge(env) {
  return new Promise((resolve, reject) => {
    const port = 18000 + Math.floor(Math.random() * 2000);
    const proc = spawn(process.execPath, [SERVER], {
      env: { PATH: process.env.PATH, PORT: String(port), ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => reject(new Error('bridge did not start: ' + logs)), 5000);
    const onData = (b) => {
      logs += String(b);
      if (logs.includes('listening')) { clearTimeout(timer); resolve({ proc, port }); }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => { clearTimeout(timer); if (!logs.includes('listening')) reject(new Error('exited ' + code + ': ' + logs)); });
  });
}

before(async () => {
  fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null });
      if (behave) return behave(req, res, body);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(REPLY));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakePort = fake.address().port;
  ({ proc: child, port: bridgePort } = await startBridge({
    POLARIS_BASE_URL: `http://127.0.0.1:${fakePort}/v1`,
    UPSTREAM_TIMEOUT_MS: '400',
    MAX_BODY_BYTES: '20000',
  }));
});

after(() => { child?.kill(); fake?.close(); });
beforeEach(() => { seen = []; behave = null; });

function call(pathname, { method = 'POST', body, auth = `Bearer ${KEY}`, raw } = {}) {
  return fetch(`http://127.0.0.1:${bridgePort}${pathname}`, {
    method,
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
}

const chatBody = (extra = {}) => ({ model: M, messages: [{ role: 'user', content: PROMPT }], ...extra });

// ---- tests ----------------------------------------------------------------
test('health', async () => {
  const r = await call('/health', { method: 'GET', auth: null });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
});

test('non-streaming call: key goes as x-api-key, no authorization header, answer translated', async () => {
  for (const p of ['/v1/chat/completions', '/chat/completions']) {
    seen = [];
    const r = await call(p, { body: chatBody() });
    assert.equal(r.status, 200, p);
    const j = await r.json();
    assert.equal(j.choices[0].message.content, 'Bonjour');
    assert.deepEqual(j.usage, { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, '/v1/messages');
    assert.equal(seen[0].headers['x-api-key'], KEY);
    assert.equal(seen[0].headers['anthropic-version'], '2023-06-01');
    assert.equal(seen[0].headers.authorization, undefined);
    assert.equal(seen[0].body.model, M);
    assert.equal(seen[0].body.messages[0].content[0].text, PROMPT);
  }
});

test('streaming call: SSE chunks end in [DONE], usage chunk when asked', async () => {
  behave = (req, res) => sse(res, STREAM);
  const r = await call('/v1/chat/completions', { body: chatBody({ stream: true, stream_options: { include_usage: true } }) });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const text = await r.text();
  const datas = text.split('\n\n').filter(Boolean).map((b) => b.replace(/^data: /, ''));
  assert.equal(datas.at(-1), '[DONE]');
  const chunks = datas.slice(0, -1).map((d) => JSON.parse(d));
  assert.equal(chunks.map((c) => c.choices[0]?.delta?.content || '').join(''), 'Bonjour');
  assert.deepEqual(chunks.at(-1).usage, { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 });
  assert.equal(seen[0].body.stream, true);
});

test('no bearer -> 401, no upstream call', async () => {
  for (const auth of [null, 'Basic abc', 'Bearer ']) {
    const r = await call('/v1/chat/completions', { body: chatBody(), auth });
    assert.equal(r.status, 401, String(auth));
    assert.equal((await r.json()).error.type, 'authentication_error');
  }
  assert.equal(seen.length, 0);
});

test('bad JSON, bad body and oversized body are refused without an upstream call', async () => {
  let r = await call('/v1/chat/completions', { raw: '{nope' });
  assert.equal(r.status, 400);
  r = await call('/v1/chat/completions', { body: { model: M, messages: [] } });
  assert.equal(r.status, 400);
  r = await call('/v1/chat/completions', { body: chatBody({ n: 3 }) });
  assert.equal(r.status, 400);
  r = await call('/v1/chat/completions', { raw: JSON.stringify(chatBody({ pad: 'x'.repeat(30000) })) });
  assert.equal(r.status, 413);
  assert.equal(seen.length, 0);
});

test('unknown path -> 404, wrong method -> 405', async () => {
  assert.equal((await call('/v1/models', { method: 'GET' })).status, 404);
  assert.equal((await call('/v1/chat/completions', { method: 'GET' })).status, 405);
  assert.equal((await call('/health', { method: 'POST', body: {} })).status, 405);
});

test('upstream errors keep their status; 429 keeps retry-after', async () => {
  behave = (req, res) => {
    res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '7' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'Slow down' } }));
  };
  let r = await call('/v1/chat/completions', { body: chatBody() });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '7');
  assert.deepEqual(await r.json(), { error: { message: 'Slow down', type: 'rate_limit_error', code: 'rate_limit_error' } });

  behave = (req, res) => { res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })); };
  r = await call('/v1/chat/completions', { body: chatBody({ stream: true }) });
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error.type, 'authentication_error');
});

test('slow upstream -> 504; stalled stream -> error event, no [DONE]', async () => {
  behave = () => { /* never answers */ };
  let r = await call('/v1/chat/completions', { body: chatBody() });
  assert.equal(r.status, 504);

  behave = (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`event: message_start\ndata: ${JSON.stringify(STREAM[0][1])}\n\n`);
    // then silence
  };
  r = await call('/v1/chat/completions', { body: chatBody({ stream: true }) });
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.ok(!text.includes('[DONE]'));
  assert.match(text, /"error"/);
});

test('upstream stream that breaks mid-way -> error event, no [DONE]', async () => {
  behave = (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`event: message_start\ndata: ${JSON.stringify(STREAM[0][1])}\n\n`);
    res.write(`event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })}\n\n`);
    res.end();
  };
  const r = await call('/v1/chat/completions', { body: chatBody({ stream: true }) });
  const text = await r.text();
  assert.ok(!text.includes('[DONE]'));
  assert.match(text, /Overloaded/);
});

test('upstream that ends a stream early (no message_stop) -> error event, no [DONE]', async () => {
  behave = (req, res) => sse(res, STREAM.slice(0, 3));
  const r = await call('/v1/chat/completions', { body: chatBody({ stream: true }) });
  const text = await r.text();
  assert.ok(!text.includes('[DONE]'));
  assert.match(text, /"error"/);
});

test('client disconnect mid-stream aborts the upstream request', async () => {
  let upstreamClosed;
  const closed = new Promise((r) => { upstreamClosed = r; });
  behave = (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`event: message_start\ndata: ${JSON.stringify(STREAM[0][1])}\n\n`);
    res.on('close', () => upstreamClosed(true));
  };
  const ac = new AbortController();
  const r = await fetch(`http://127.0.0.1:${bridgePort}/v1/chat/completions`, {
    method: 'POST', signal: ac.signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
    body: JSON.stringify(chatBody({ stream: true })),
  });
  const reader = r.body.getReader();
  await reader.read();
  ac.abort();
  const result = await Promise.race([closed, new Promise((r2) => setTimeout(() => r2(false), 1000))]);
  assert.equal(result, true);
});

test('Polaris unreachable -> 502', async () => {
  const { proc, port } = await startBridge({ POLARIS_BASE_URL: 'http://127.0.0.1:9/v1', UPSTREAM_TIMEOUT_MS: '2000' });
  try {
    const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: JSON.stringify(chatBody()),
    });
    assert.equal(r.status, 502);
    assert.equal((await r.json()).error.type, 'server_error');
  } finally { proc.kill(); }
});

test('logs carry status and model but never the key or the prompt', async () => {
  await call('/v1/chat/completions', { body: chatBody() });
  await new Promise((r) => setTimeout(r, 50));
  assert.match(logs, /"status":200/);
  assert.match(logs, /Smart\.Medium/);
  assert.ok(!logs.includes(KEY), 'key leaked to logs');
  assert.ok(!logs.includes(PROMPT), 'prompt leaked to logs');
  assert.ok(!logs.includes('Bonjour'), 'answer leaked to logs');
});
