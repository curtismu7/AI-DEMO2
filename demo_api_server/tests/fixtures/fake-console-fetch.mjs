// Test-only preload for provision-cedar-policies.mjs: replaces global fetch with an in-process fake of the local
// console's aipolicys routes. Nothing here opens a socket. Every request is logged to stderr as "FAKE <method> <path> <has-api-key>".
// FAKE_BEHAVIOR: ok (default) | invalid (Validation Invalid) | never-valid (stays Pending) | echo-secret (a 500 whose body echoes the api secret)
// FAKE_EXISTING: JSON of a policy the fake console already holds.
const behavior = process.env.FAKE_BEHAVIOR || 'ok';
const store = new Map();
let reads = 0;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const method = init.method || 'GET';
  const h = init.headers || {};
  process.stderr.write(`FAKE ${method} ${u.pathname} ${h['x-api-key'] ? 'key-sent' : 'no-key'}\n`);
  const reply = (status, obj) => new Response(typeof obj === 'string' ? obj : JSON.stringify(obj), { status });
  if (behavior === 'echo-secret') return reply(500, `boom: your secret was ${h['x-api-secret']} and key ${h['x-api-key']}`);
  const m = u.pathname.match(/\/v1\/aipolicys(?:\/default\/(.+))?$/);
  if (!m) return reply(404, 'no route');
  if (method === 'GET') {
    reads++;
    const rows = [...store.values()].map((p) => ({
      ...p,
      Status: { Validation: behavior === 'invalid' ? 'Invalid' : behavior === 'never-valid' ? 'Pending' : 'Valid', PolicyCount: 1, Stages: { Elems: ['mcp:pre_guard'] }, Error: behavior === 'invalid' ? 'bad cedar' : '' },
    }));
    return reply(200, { AIPolicys: rows });
  }
  const body = JSON.parse(init.body);
  store.set(body.ObjectMeta.Name, body);
  return reply(200, body);
};
if (process.env.FAKE_EXISTING) store.set(JSON.parse(process.env.FAKE_EXISTING).ObjectMeta.Name, JSON.parse(process.env.FAKE_EXISTING));
