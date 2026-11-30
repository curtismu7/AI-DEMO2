// Test-only preload for provision-cedar-policies.mjs: replaces global fetch with an in-process fake of the local
// console's aipolicys routes. Nothing here opens a socket. Every request is logged to stderr as "FAKE <method> <path> <has-api-key>".
// FAKE_BEHAVIOR: ok (default) | invalid (Validation Invalid) | never-valid (stays Pending) | echo-secret (a 500 whose body echoes the api secret)
// FAKE_EXISTING: JSON of a policy (or an array of policies) the fake console already holds.
// FAKE_BEHAVIOR also: hide (the read-back never lists the policy) | kill-child (the TLS re-exec child, which has NODE_TLS_REJECT_UNAUTHORIZED=0, kills itself with SIGKILL)
// FAKE_STATE: when set (an empty string counts), every read-back reports this State instead of the stored one.
// FAKE_STATE_FROM_READ: N applies FAKE_STATE only from the Nth GET (1 = the first list, before any write).
// FAKE_TIME_SCALE: N makes setTimeout wait 1/N as long and Date.now run N times faster, so a 10 s poll ceiling takes 0.05 s.
const behavior = process.env.FAKE_BEHAVIOR || 'ok';
const scale = Number(process.env.FAKE_TIME_SCALE || 1);
if (scale !== 1) {
  const realTimeout = globalThis.setTimeout; const realNow = Date.now; const t0 = realNow();
  globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms / scale, ...a);
  Date.now = () => t0 + (realNow() - t0) * scale;
}
if (behavior === 'kill-child' && process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') process.kill(process.pid, 'SIGKILL');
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
    const rows = (behavior === 'hide' ? [] : [...store.values()]).map((p) => ({
      ...p,
      ...('FAKE_STATE' in process.env && reads >= Number(process.env.FAKE_STATE_FROM_READ || 1) ? { State: process.env.FAKE_STATE } : {}),
      Status: { Validation: behavior === 'invalid' ? 'Invalid' : behavior === 'never-valid' ? 'Pending' : 'Valid', PolicyCount: 1, Stages: { Elems: ['mcp:pre_guard'] }, Error: behavior === 'invalid' ? 'bad cedar' : '' },
    }));
    return reply(200, { AIPolicys: rows });
  }
  const body = JSON.parse(init.body);
  store.set(body.ObjectMeta.Name, body);
  return reply(200, body);
};
if (process.env.FAKE_EXISTING) for (const p of [].concat(JSON.parse(process.env.FAKE_EXISTING))) store.set(p.ObjectMeta.Name, p);
