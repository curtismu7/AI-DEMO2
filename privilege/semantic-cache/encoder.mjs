// Stand-in encoder for the Privilege gateway's per-key semantic cache. NOT Ping's encoder.
// Translates the gateway's protocol (GET /info, POST /embed {units} -> {artifact_sha256, vectors}, read
// from the gateway binary; the unit type is a guess) to an OpenAI-style /v1/embeddings service.
// Never logs prompt text. Why and limits: docs/superpowers/specs/2026-12-02-semantic-cache-encoder.md
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

// Not a file hash: it identifies the model behind the vectors. Change it whenever the model changes,
// because the gateway keys its cache by it.
const MODEL = 'nomic-embed-text-v1.5';
export const ARTIFACT_SHA256 = createHash('sha256').update(`${MODEL} Q8_0 mean-pooling llama.cpp adapter-v1`).digest('hex');

const MAX_BODY = 256 * 1024;
const MAX_UNITS = 64;
const MAX_CHARS = 8000;

// Field names and types only, for diagnosing a wrong protocol guess.
function shape(value, depth = 0) {
  if (Array.isArray(value)) return value.length ? [shape(value[0], depth + 1), `x${value.length}`] : [];
  if (value && typeof value === 'object') {
    if (depth > 2) return 'object';
    return Object.fromEntries(Object.entries(value).slice(0, 20).map(([k, v]) => [k.slice(0, 40), shape(v, depth + 1)]));
  }
  return value === null ? 'null' : typeof value;
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

export function createEncoder({ upstream, log = console.log, timeoutMs = 10_000 }) {
  async function embed(units) {
    const res = await fetch(upstream, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: units, model: MODEL }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`upstream status ${res.status}`);
    const rows = (await res.json()).data;
    if (!Array.isArray(rows) || rows.length !== units.length) throw new Error('upstream vector count');
    const vectors = [...rows].sort((a, b) => a.index - b.index).map((r) => r.embedding);
    if (!vectors.every((v) => Array.isArray(v) && v.length && v.every(Number.isFinite))) throw new Error('upstream vector values');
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
    req.on('end', async () => {
      if (size > MAX_BODY) return send(res, 413, { error: 'body too large' });
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        log('POST /embed 400 not JSON');
        return send(res, 400, { error: 'not JSON' });
      }
      const units = body?.units;
      if (!Array.isArray(units) || !units.length || units.length > MAX_UNITS
        || !units.every((u) => typeof u === 'string' && u.length && u.length <= MAX_CHARS)) {
        log(`POST /embed 400 unexpected shape ${JSON.stringify(shape(body))}`);
        return send(res, 400, { error: 'units must be a list of non-empty strings' });
      }
      try {
        const started = Date.now();
        const vectors = await embed(units);
        log(`POST /embed 200 units=${units.length} ms=${Date.now() - started}`);
        return send(res, 200, { artifact_sha256: ARTIFACT_SHA256, vectors });
      } catch (err) {
        // err.message is one of our own strings or a fetch/timeout error; it holds no prompt text.
        log(`POST /embed 502 ${err.name}: ${String(err.message).slice(0, 80)}`);
        return send(res, 502, { error: 'embedding failed' });
      }
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const upstream = process.env.EMBEDDINGS_URL || 'http://embeddings:8080/v1/embeddings';
  const port = Number(process.env.PORT || 8080);
  createEncoder({ upstream }).listen(port, '0.0.0.0', () => console.log(`semantic-cache encoder on :${port} -> ${upstream}`));
  process.on('SIGTERM', () => process.exit(0));
}
