// Stand-in encoder for the Privilege gateway's per-key semantic cache. NOT Ping's encoder.
// Translates the gateway's protocol (GET /info, POST /embed {texts: [string]} -> {artifact_sha256, vectors})
// to an OpenAI-style /v1/embeddings service. The request shape is the one the gateway sent on 2026-12-03.
// Never logs prompt text. Why and limits: docs/superpowers/specs/2026-12-02-semantic-cache-encoder.md
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

// Not a file hash: it identifies the model behind the vectors. Change it whenever the model changes,
// because the gateway keys its cache by it.
const MODEL = 'nomic-embed-text-v1.5';
export const ARTIFACT_SHA256 = createHash('sha256').update(`${MODEL} Q8_0 mean-pooling llama.cpp adapter-v1`).digest('hex');

const MAX_BODY = 256 * 1024;
const MAX_TEXTS = 64;
const MAX_CHARS = 8000;

// Field names and types only, for diagnosing a wrong protocol guess. A key is printed only if it looks
// like a field name, in case the body turns out to be a map keyed by text.
function shape(value, depth = 0) {
  if (value === null) return 'null';
  if (typeof value !== 'object') return typeof value;
  if (depth > 2) return 'nested';
  if (Array.isArray(value)) return value.length ? [shape(value[0], depth + 1), `x${value.length}`] : [];
  return Object.fromEntries(Object.entries(value).slice(0, 20)
    .map(([k, v]) => [/^[A-Za-z_][A-Za-z0-9_]{0,23}$/.test(k) ? k : '<key>', shape(v, depth + 1)]));
}

// An error whose message is one of our own strings, so it is safe to log.
class AdapterError extends Error {}

// Why a body is refused, or null: counts and lengths for a limit, names and types for a wrong shape.
function refusal(body) {
  const texts = body?.texts;
  if (!Array.isArray(texts) || !texts.length || !texts.every((u) => typeof u === 'string')) {
    return `unexpected shape ${JSON.stringify(shape(body))}`;
  }
  const longest = texts.reduce((n, u) => Math.max(n, u.length), 0);
  if (texts.length > MAX_TEXTS || longest > MAX_CHARS || texts.some((u) => !u.length)) {
    return `outside limits count=${texts.length} longest=${longest}`;
  }
  return null;
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

export function createEncoder({ upstream, log = console.log, timeoutMs = 10_000 }) {
  async function embed(texts) {
    const res = await fetch(upstream, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: texts, model: MODEL }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new AdapterError(`upstream status ${res.status}`);
    const rows = (await res.json()).data;
    if (!Array.isArray(rows) || rows.length !== texts.length) throw new AdapterError('upstream vector count');
    const vectors = [...rows].sort((a, b) => a.index - b.index).map((r) => r.embedding);
    if (!vectors.every((v) => Array.isArray(v) && v.length && v.every(Number.isFinite))) throw new AdapterError('upstream vector values');
    return vectors;
  }

  return createServer((req, res) => {
    const path = req.url.split('?')[0].replace(/\/+$/, '');
    if (req.method === 'GET' && path === '/healthz') return send(res, 200, { ok: true });
    if (req.method === 'GET' && path === '/info') {
      log('GET /info 200');
      return send(res, 200, { artifact_sha256: ARTIFACT_SHA256 });
    }
    if (req.method !== 'POST' || path !== '/embed') {
      log(`${req.method} ${path.slice(0, 80)} 404`);
      return send(res, 404, { error: 'not found' });
    }

    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
    });

    async function answer() {
      if (size > MAX_BODY) {
        log('POST /embed 413 body too large');
        return send(res, 413, { error: 'body too large' });
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        log('POST /embed 400 not JSON');
        return send(res, 400, { error: 'not JSON' });
      }
      const why = refusal(body);
      if (why) {
        log(`POST /embed 400 ${why}`);
        return send(res, 400, { error: 'texts must be a list of non-empty strings within limits' });
      }
      const started = Date.now();
      const vectors = await embed(body.texts);
      log(`POST /embed 200 texts=${body.texts.length} ms=${Date.now() - started}`);
      return send(res, 200, { artifact_sha256: ARTIFACT_SHA256, vectors });
    }

    req.on('end', () => answer().catch((err) => {
      // Other errors' messages can quote the upstream body, which can echo the text: log the name only.
      log(`POST /embed 502 ${err instanceof AdapterError ? err.message : err.name}`);
      if (!res.headersSent) send(res, 502, { error: 'embedding failed' });
    }));
  });
}

// import.meta.main, not a path comparison: a ConfigMap mount runs this file through a symlink.
if (import.meta.main) {
  const upstream = process.env.EMBEDDINGS_URL || 'http://embeddings:8080/v1/embeddings';
  const server = createEncoder({ upstream });
  server.listen(Number(process.env.PORT || 8080), '0.0.0.0',
    () => console.log(`semantic-cache encoder on :${server.address().port} -> ${upstream}`));
  process.on('SIGTERM', () => process.exit(0));
}
