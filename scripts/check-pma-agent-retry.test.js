'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const http = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const test = require('node:test');

const manifest = readFileSync(path.join(__dirname, '../k8s/58-pma-lanes.yaml'), 'utf8');
const block = /(^|\n)  agent\.mjs: \|\n([\s\S]*?)\n---(?:\n|$)/.exec(manifest);
assert.ok(block, 'agent.mjs remains a separately extractable ConfigMap script');
const source = block[2].split('\n').map((line) => line.startsWith('    ') ? line.slice(4) : line).join('\n') + '\n';

async function drive(statuses, retryAfter) {
  const requests = [];
  const waits = [];
  const previousFetch = global.fetch;
  const previousSetTimeout = global.setTimeout;
  const previousBase = process.env.AGENT_UPSTREAM_BASE;
  const previousKey = process.env.AGENT_UPSTREAM_KEY;
  const previousBearer = process.env.LANE_BEARER;
  let server;
  try {
    global.setTimeout = (callback, delay, ...args) => {
      waits.push(delay);
      return previousSetTimeout(callback, Math.min(delay, 10), ...args);
    };
    global.fetch = async (url, options) => {
      const request = { url: String(url), body: JSON.parse(options.body) };
      requests.push(request);
      assert.equal(request.url, 'https://gateway.example/v1/messages');
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.authorization, 'Bearer test-only');
      const status = statuses[Math.min(requests.length - 1, statuses.length - 1)];
      if (status === 200) return new Response(JSON.stringify({ model: 'real-model', content: [{ type: 'text', text: JSON.stringify({ assistantText: 'Real answer', toolCalls: [{ tool: 'explain', arguments: { topic: 'model-armor' } }] }) }] }), { status, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ error: { type: status === 429 ? 'rate_limit_error' : 'invalid_api_key' } }), { status, headers: { 'content-type': 'application/json', ...(retryAfter === undefined ? {} : { 'retry-after': retryAfter }) } });
    };
    process.env.AGENT_UPSTREAM_BASE = 'https://gateway.example';
    process.env.AGENT_UPSTREAM_KEY = 'test-only';
    process.env.LANE_BEARER = '';
    // Execute the exact ConfigMap script; only its upstream fetch is a fixture.
    const executable = source.replace("import http from 'node:http';", "const http = require('node:http');").replace('server.listen(PORT,', 'server.listen(0,');
    server = new Function('require', `${executable}\nreturn server;`)(require);
    if (!server.listening) await once(server, 'listening');
    const body = JSON.stringify({ protocol: 'pma-agent-json/1', model: 'real-model', message: 'Explain Model Armor', context: {} });
    const response = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/pma/agent/v1/chat', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
        let text = ''; res.setEncoding('utf8'); res.on('data', (c) => { text += c; });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
      });
      req.on('error', reject); req.end(body);
    });
    return { ...response, requests, waits };
  } finally {
    if (server?.listening) {
      server.closeIdleConnections?.(); server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    global.fetch = previousFetch;
    global.setTimeout = previousSetTimeout;
    if (previousBase === undefined) delete process.env.AGENT_UPSTREAM_BASE; else process.env.AGENT_UPSTREAM_BASE = previousBase;
    if (previousKey === undefined) delete process.env.AGENT_UPSTREAM_KEY; else process.env.AGENT_UPSTREAM_KEY = previousKey;
    if (previousBearer === undefined) delete process.env.LANE_BEARER; else process.env.LANE_BEARER = previousBearer;
  }
}

test('a transient upstream 429 is retried once and the real model answer is returned', async () => {
  const result = await drive([429, 200], '1');
  assert.equal(result.status, 200);
  assert.equal(result.requests.length, 2);
  assert.deepEqual(result.waits, [1000]);
  assert.deepEqual(result.requests[0], result.requests[1]);
  assert.deepEqual(result.body, { assistantText: 'Real answer', toolCalls: [{ tool: 'explain', arguments: { topic: 'model-armor' } }] });
});

test('a repeated 429 stays an explicit failure after two attempts, with no fabricated reply', async () => {
  const result = await drive([429, 429], '1');
  assert.equal(result.status, 502);
  assert.equal(result.requests.length, 2);
  assert.deepEqual(result.waits, [1000]);
  assert.deepEqual(result.body, { error: { type: 'upstream_error', message: 'the LLM gateway answered HTTP 429' } });
});

test('a rejected key is not retried and a successful answer takes one call', async () => {
  const denied = await drive([403]);
  assert.equal(denied.status, 502);
  assert.equal(denied.requests.length, 1);
  assert.deepEqual(denied.waits, []);
  const success = await drive([200]);
  assert.equal(success.status, 200);
  assert.equal(success.requests.length, 1);
  assert.deepEqual(success.waits, []);
});

test('a long Retry-After is capped; missing, malformed or negative values use the short fallback', async () => {
  assert.deepEqual((await drive([429, 200], '60')).waits, [2000]);
  assert.deepEqual((await drive([429, 200], undefined)).waits, [250]);
  assert.deepEqual((await drive([429, 200], 'not-a-number')).waits, [250]);
  assert.deepEqual((await drive([429, 200], '-1')).waits, [250]);
});
