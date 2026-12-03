// node --test privilege/semantic-cache/encoder.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createEncoder, ARTIFACT_SHA256 } from './encoder.mjs';

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));

// A stand-in for llama.cpp's /v1/embeddings. `reply` can be swapped per test.
async function setup(t, { reply, timeoutMs } = {}) {
  const seen = [];
  const upstream = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const input = JSON.parse(body).input;
      seen.push(input);
      const out = reply ? reply(input) : { data: input.map((s, index) => ({ index, embedding: [s.length, 1] })) };
      if (out === 'hang') return;
      res.writeHead(out.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    });
  });
  const logs = [];
  const encoder = createEncoder({ upstream: `${await listen(upstream)}/v1/embeddings`, log: (l) => logs.push(l), timeoutMs });
  const url = await listen(encoder);
  t.after(() => { upstream.closeAllConnections(); upstream.close(); encoder.close(); });
  const post = (body) => fetch(`${url}/embed`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { url, post, seen, logs };
}

test('/info reports a stable sha256', async (t) => {
  const { url } = await setup(t);
  const body = await (await fetch(`${url}/info`)).json();
  assert.equal(body.artifact_sha256, ARTIFACT_SHA256);
  assert.match(body.artifact_sha256, /^[0-9a-f]{64}$/);
});

test('/embed returns one vector per unit, in order, with the same artifact', async (t) => {
  // Upstream answers out of order: the index decides.
  const { post } = await setup(t, { reply: (input) => ({ data: input.map((s, index) => ({ index, embedding: [s.length] })).reverse() }) });
  const body = await (await post({ units: ['a', 'bbb'] })).json();
  assert.deepEqual(body.vectors, [[1], [3]]);
  assert.equal(body.artifact_sha256, ARTIFACT_SHA256);
});

test('an unexpected request shape is a 400 that logs names and types, never text', async (t) => {
  const { post, seen, logs } = await setup(t);
  const res = await post({ units: [{ text: 'SECRET PROMPT', role: 'user' }], extra: 'SECRET PROMPT' });
  assert.equal(res.status, 400);
  assert.equal(seen.length, 0);
  const line = logs.join('\n');
  assert.match(line, /units/);
  assert.match(line, /role/);
  assert.doesNotMatch(line, /SECRET/);
});

for (const [name, body, status] of [
  ['no units', {}, 400],
  ['empty units', { units: [] }, 400],
  ['empty string', { units: [''] }, 400],
  ['too many units', { units: Array(65).fill('a') }, 400],
  ['oversized unit', { units: ['a'.repeat(8001)] }, 400],
  ['not JSON', 'nope', 400],
  ['body too large', { units: ['a'], pad: 'a'.repeat(300_000) }, 413],
]) {
  test(`rejects ${name} without calling upstream`, async (t) => {
    const { post, seen } = await setup(t);
    assert.equal((await post(body)).status, status);
    assert.equal(seen.length, 0);
  });
}

for (const [name, reply] of [
  ['an upstream error', () => ({ status: 500 })],
  ['too few vectors', () => ({ data: [] })],
  ['non-numeric vectors', (input) => ({ data: input.map((_, index) => ({ index, embedding: ['x'] })) })],
  ['an upstream that hangs', () => 'hang'],
]) {
  test(`${name} is a 502`, async (t) => {
    const { post } = await setup(t, { reply, timeoutMs: 200 });
    assert.equal((await post({ units: ['a'] })).status, 502);
  });
}

test('success and failure logs never contain the text', async (t) => {
  const { post, logs } = await setup(t);
  await post({ units: ['SECRET PROMPT'] });
  assert.ok(logs.length > 0);
  assert.doesNotMatch(logs.join('\n'), /SECRET/);
});

test('unknown paths are 404', async (t) => {
  const { url } = await setup(t);
  assert.equal((await fetch(`${url}/v1/embeddings`, { method: 'POST', body: '{}' })).status, 404);
});
