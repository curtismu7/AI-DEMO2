// node --test privilege/semantic-cache/encoder.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
      res.end(out.raw ?? JSON.stringify(out));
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
  // Pinned on purpose: the gateway keys its cache by this, so it must only change with the model.
  assert.equal(body.artifact_sha256, '2886fc658ce880ba941ec3a016159a0e54553d39dab917dcc51ce7e4350b08d9');
});

test('/embed returns one vector per unit, in order, with the same artifact', async (t) => {
  // Upstream answers out of order: the index decides.
  const { post } = await setup(t, { reply: (input) => ({ data: input.map((s, index) => ({ index, embedding: [s.length] })).reverse() }) });
  const body = await (await post({ texts: ['a', 'bbb'] })).json();
  assert.deepEqual(body.vectors, [[1], [3]]);
  assert.equal(body.artifact_sha256, ARTIFACT_SHA256);
});

test('an unexpected request shape is a 400 that logs names and types, never text', async (t) => {
  const { post, seen, logs } = await setup(t);
  const res = await post({ texts: [{ text: 'SECRET PROMPT', role: 'user' }], extra: 'SECRET PROMPT' });
  assert.equal(res.status, 400);
  assert.equal(seen.length, 0);
  const line = logs.join('\n');
  assert.match(line, /texts/);
  assert.match(line, /role/);
  assert.doesNotMatch(line, /SECRET/);
});

for (const [name, body, status] of [
  ['no texts', {}, 400],
  ['empty texts', { texts: [] }, 400],
  ['empty string', { texts: [''] }, 400],
  ['too many texts', { texts: Array(65).fill('a') }, 400],
  ['oversized unit', { texts: ['a'.repeat(8001)] }, 400],
  ['not JSON', 'nope', 400],
  ['body too large', { texts: ['a'], pad: 'a'.repeat(300_000) }, 413],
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
  test(`${name} is a 502`, { timeout: 5000 }, async (t) => {
    const { post } = await setup(t, { reply, timeoutMs: 200 });
    assert.equal((await post({ texts: ['a'] })).status, 502);
  });
}

test('success logs never contain the text', async (t) => {
  const { post, logs } = await setup(t);
  await post({ texts: ['SECRET PROMPT'] });
  assert.ok(logs.length > 0);
  assert.doesNotMatch(logs.join('\n'), /SECRET/);
});

for (const [name, reply] of [
  ['a failing upstream', () => ({ status: 500 })],
  // A non-JSON reply that echoes the input: the parse error message quotes it.
  ['a non-JSON upstream reply that echoes the input', (input) => ({ raw: `${input[0]} is not json` })],
]) {
  test(`logs for ${name} never contain the text`, async (t) => {
    const { post, logs } = await setup(t, { reply });
    assert.equal((await post({ texts: ['SECRET PROMPT'] })).status, 502);
    assert.ok(logs.length > 0);
    assert.doesNotMatch(logs.join('\n'), /SECRET/);
  });
}

test('logs for rejected requests never contain text, even as a body, key or value', async (t) => {
  const { post, logs } = await setup(t);
  await post('SECRET PROMPT not json');
  await post({ texts: { 'SECRET account balance for Jane': 1 } });
  await post({ texts: ['SECRET'.repeat(2000)] });
  assert.equal(logs.length, 3);
  assert.doesNotMatch(logs.join('\n'), /SECRET|Jane/);
});

test('a rejection says which limit was hit, and a 413 is logged', async (t) => {
  const { post, logs } = await setup(t);
  await post({ texts: ['a'.repeat(8001)] });
  await post({ texts: Array(65).fill('a') });
  await post({ texts: ['a'], pad: 'a'.repeat(300_000) });
  assert.match(logs[0], /longest=8001/);
  assert.match(logs[1], /count=65/);
  assert.match(logs[2], /413/);
});

test('deeply nested input is rejected without taking the server down', async (t) => {
  const { url, post } = await setup(t);
  const deep = `{"texts":${'['.repeat(20_000)}${']'.repeat(20_000)}}`;
  assert.equal((await post(deep)).status, 400);
  assert.equal((await fetch(`${url}/healthz`)).status, 200);
});

// A Kubernetes ConfigMap mounts /srv/encoder.mjs as a symlink to ..data/encoder.mjs.
test('starts when run through a symlink, as from a ConfigMap mount', { timeout: 10_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'encoder-'));
  mkdirSync(join(dir, '..data'));
  copyFileSync(fileURLToPath(new URL('./encoder.mjs', import.meta.url)), join(dir, '..data', 'encoder.mjs'));
  symlinkSync(join('..data', 'encoder.mjs'), join(dir, 'encoder.mjs'));
  const child = spawn(process.execPath, [join(dir, 'encoder.mjs')], { env: { ...process.env, PORT: '0' } });
  t.after(() => { child.kill(); rmSync(dir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (c) => { out += c; const m = out.match(/on :(\d+)/); if (m) resolve(Number(m[1])); });
    child.on('exit', (code) => reject(new Error(`exited ${code} without listening`)));
  });
  assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
});

// What gateway v1.261127 sent on 2026-12-03: a `texts` list of four strings.
test('accepts the request shape the gateway sends', async (t) => {
  const { post } = await setup(t);
  const res = await post({ texts: ['a', 'bb', 'ccc', 'dddd'] });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).vectors.length, 4);
});

test('unknown paths are 404', async (t) => {
  const { url } = await setup(t);
  assert.equal((await fetch(`${url}/v1/embeddings`, { method: 'POST', body: '{}' })).status, 404);
});
