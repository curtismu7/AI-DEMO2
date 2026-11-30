#!/usr/bin/env node
// Owner-run: create the Cedar AI policies the cedar-in-privilege lab's Real mode needs on ONE door, or read them back.
//
//   shapes (one policy per door + shape + tool):
//     scope    refuse <tool> unless the token's scopes contain --scope        (PF-TOKEN-EXCHANGE-PASS-AGENT-TOKEN.md part I, measured 2026-10-27)
//     actsub   refuse <tool> unless the token's act.sub contains --agent      (PF-CLAIMS-IN-CEDAR-POLICIES.md, measured 2026-11-16)
//     block    refuse <tool> for every caller of the door                     (the console builder's "Refuse the request" text; reply wording NOT captured)
//   The human-in-the-loop HOLD is not made here: create-hitl-banking-door.py creates it (name `<door>-hold`). Do not duplicate it.
//   Read-only tools only: CountTool, ListIndexTool, SearchIndexTool.
//
// SAFE BY DEFAULT
//   * No --apply = DRY RUN: prints the exact request body and the Cedar text and makes NO network call.
//   * State is Candidate (validated and stored, NOT ENFORCED: the call still goes through) unless --state Active.
//     --apply with --state Active also needs --confirm <the policy name>, because an Active forbid changes what the live door refuses for
//     every caller (the door lab-pftoken-full is shared with the PingFederate token labs).
//   * --list is read-only (GET only). There is NO delete mode: no DELETE route for AI policies is documented or has been proven.
//     GAP, owner-run console step until a throwaway test proves the route: delete a policy in the console (Access Management, AI Policies,
//     the policy, Delete), or press Disable to stop enforcing it. A deleted or disabled policy fails OPEN: the call goes through.
//
// AUTH (UNDOCUMENTED, read this): where the local console's API key/secret/session for WRITES come from is not written down anywhere in this repo.
//   The older provision-act-sub-cedar-policy.mjs sends x-api-key / x-api-secret (the console "For Developers" key); create-hitl-banking-door.py and
//   cleanup-rename-apps.mjs send only an x-procyon-session-id and say the local console accepts any scheme, so a 200 does not prove the credentials.
//   This script reads PROCYON_API_KEY and PROCYON_API_SECRET from the ENVIRONMENT (never from a flag: a flag lands in shell history and `ps`).
//   If both are set they are sent as x-api-key / x-api-secret; if not, only the session id is sent. Neither value is ever printed.
//   A new key or secret goes in Bitwarden (owner rule 14), never in chat, a file in the repo or this script's output.
//
// After --apply it reads the policy back (State, Validation, PolicyCount, Stages) and POLLS the controller read-back, default every 10 s up to 300 s,
// until it shows Valid and the State you asked for. That is the CONTROLLER's view. The gateway picks a policy up later (7 s on one 2026-11-16 first
// poll, about 4 minutes in the 2026-11-23 cleanup), and nothing in the console API shows when. UNVERIFIED: prove it with a door call that should be refused.
//
// Usage:
//   node privilege/scripts/provision-cedar-policies.mjs --shape scope  --tool SearchIndexTool --scope opensearch:search [--door lab-pftoken-full]
//   node privilege/scripts/provision-cedar-policies.mjs --shape actsub --tool CountTool --agent <act.sub value>
//   node privilege/scripts/provision-cedar-policies.mjs --shape block  --tool ListIndexTool
//   add --apply to write; --state Active (with --confirm <name>) to enforce; --list [--door X] to read back.
//   Optional: --tenant <uuid> (or PRIV_TENANT), --poll-ceiling <sec>, --poll-interval <sec>; console URL from PROCYON_URL
//   (default https://local.procyon.ai:8643; only local.procyon.ai, localhost and 127.0.0.1 are accepted because TLS verification is switched off for it).
//   Exit: 0 ok | 1 refused or bad flags | 2 the controller says the policy is Invalid | 3 poll ceiling reached | 4 console error.
// Names follow privilege/NAMING-CONVENTION.md section 1: <door>-<what>-<tool word>, what = scope|actsub|block, tool word = count|list|search.

import crypto from 'node:crypto';

// The three read-only tools of the lab's door and their tool words (the last part of the policy name).
const TOOLS = { CountTool: 'count', ListIndexTool: 'list', SearchIndexTool: 'search' };
const SHAPES = ['scope', 'actsub', 'block'];
const DEFAULT_TENANT = '5bfb4e12-8d71-4b81-8ef8-940b91728c05';
const DEFAULT_DOOR = 'lab-pftoken-full';
const LOCAL_HOSTS = ['local.procyon.ai', 'localhost', '127.0.0.1'];
// Values are written between double quotes in Cedar: refuse anything that could close the string or add a clause.
const SAFE = /^[A-Za-z0-9._:/@-]+$/;
const DOOR_OK = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VALUE_FLAGS = ['door', 'shape', 'tool', 'scope', 'agent', 'state', 'tenant', 'confirm', 'poll-ceiling', 'poll-interval'];
const BOOL_FLAGS = ['apply', 'list', 'help'];

class Refusal extends Error {}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Refusal(`unexpected argument "${a}"`);
    const k = a.slice(2);
    if (BOOL_FLAGS.includes(k)) { out[k] = true; continue; }
    if (!VALUE_FLAGS.includes(k)) throw new Refusal(`unknown flag --${k}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Refusal(`--${k} needs a value`);
    out[k] = v; i++;
  }
  return out;
}

function resolveTool(t) {
  const full = Object.keys(TOOLS).find((n) => n === t || TOOLS[n] === t);
  if (!full) throw new Refusal(`--tool must be one of ${Object.keys(TOOLS).join(', ')} (read-only tools only), got "${t}"`);
  return full;
}

function buildCedar({ shape, door, tool, scope, agent }) {
  const head = `forbid (principal, action == Action::"mcp:Invoke", resource == Tool::"${tool}")`;
  const when = `when   { context.app == "${door}" }`;
  if (shape === 'scope') {
    return [`@reason("${tool} needs the ${scope} scope in the agent's token")`, head, when,
      `unless { context has token && context.token.scopes.contains("${scope}") };`].join('\n');
  }
  if (shape === 'actsub') {
    return [`@reason("${tool} requires act.sub to be ${agent}")`, head, when,
      'unless { context.token.claims has "act.sub"', `         && context.token.claims["act.sub"].contains("${agent}") };`].join('\n');
  }
  return [`@reason("${tool} is blocked on this door")`, head, `${when};`].join('\n');
}

function buildPlan(args) {
  const shape = args.shape;
  if (!SHAPES.includes(shape)) throw new Refusal(`--shape must be one of ${SHAPES.join(', ')} (the hold is made by create-hitl-banking-door.py), got "${shape ?? ''}"`);
  const door = args.door || DEFAULT_DOOR;
  if (!DOOR_OK.test(door)) throw new Refusal(`--door "${door}" must be lowercase letters, digits and - (naming convention section 1)`);
  if (!args.tool) throw new Refusal('--tool is required');
  const tool = resolveTool(args.tool);
  const need = { scope: ['scope'], actsub: ['agent'], block: [] }[shape];
  for (const f of ['scope', 'agent']) {
    if (need.includes(f) && !args[f]) throw new Refusal(`--${f} is required for --shape ${shape}`);
    if (!need.includes(f) && args[f] !== undefined) throw new Refusal(`--${f} is not used by --shape ${shape}`);
    if (args[f] !== undefined && !SAFE.test(args[f])) throw new Refusal(`--${f} "${args[f]}" has characters outside A-Z a-z 0-9 . _ : / @ -`);
  }
  const state = args.state || 'Candidate';
  if (!['Candidate', 'Active'].includes(state)) throw new Refusal(`--state must be Candidate or Active, got "${state}"`);
  const tenant = args.tenant || process.env.PRIV_TENANT || DEFAULT_TENANT;
  if (!/^[0-9a-f-]{36}$/.test(tenant)) throw new Refusal('--tenant must be a tenant UUID');
  const name = `${door}-${shape}-${TOOLS[tool]}`;
  const cedar = buildCedar({ shape, door, tool, scope: args.scope, agent: args.agent });
  const what = { scope: `scope gate: ${tool} needs the ${args.scope} scope`, actsub: `act.sub gate: only ${args.agent} may call ${tool}`, block: `block: ${tool} is refused for every caller` }[shape];
  const body = {
    ObjectMeta: {
      Kind: 'AIPolicy', Tenant: tenant, Namespace: 'default', Name: name,
      ID: Buffer.from(`${tenant}@@@default@@@${name}`).toString('base64'), // base64("<tenant>@@@default@@@<name>")
    },
    State: state,
    Spec: { Description: `${what} on ${door}. Created by provision-cedar-policies.mjs.`, Cedar: cedar, AuthoringMode: 'text', TemplateID: '', TemplateParams: { Map: {} } },
  };
  return { shape, door, tool, state, tenant, name, cedar, body };
}

function consoleUrl() {
  const raw = process.env.PROCYON_URL || 'https://local.procyon.ai:8643';
  let u;
  try { u = new URL(raw); } catch { throw new Refusal('PROCYON_URL is not a URL'); }
  if (!LOCAL_HOSTS.includes(u.hostname)) throw new Refusal(`PROCYON_URL host "${u.hostname}" is not the local console (${LOCAL_HOSTS.join(', ')}); TLS verification is switched off for this script, so it will not talk to anything else`);
  return u.origin;
}

// Every value that came from the environment's credentials is removed from anything we print.
const scrub = (text) => [process.env.PROCYON_API_KEY, process.env.PROCYON_API_SECRET].filter((v) => v && v.length >= 4)
  .reduce((t, v) => t.split(v).join('[redacted]'), String(text));
const say = (...a) => console.log(scrub(a.join(' ')));
const fail = (code, msg) => { console.error(scrub(msg)); process.exit(code); };

function makeApi(tenant) {
  const base = consoleUrl();
  const headers = { 'content-type': 'application/json', accept: 'application/json' };
  const hasCreds = Boolean(process.env.PROCYON_API_KEY && process.env.PROCYON_API_SECRET);
  if (hasCreds) { headers['x-api-key'] = process.env.PROCYON_API_KEY; headers['x-api-secret'] = process.env.PROCYON_API_SECRET; }
  const api = async (method, path, payload) => {
    const res = await fetch(`${base}/api/${tenant}/v1/${path}`, {
      method, headers: { ...headers, 'x-procyon-session-id': crypto.randomUUID() },
      body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    try { return JSON.parse(text); } catch { return text; }
  };
  return { api, hasCreds };
}

const listPolicies = async (api) => ((await api('GET', 'aipolicys')).AIPolicys || []);
const summary = (p) => {
  const st = p?.Status || {};
  return `State: ${p?.State} | Validation: ${st.Validation} | PolicyCount: ${st.PolicyCount} | Stages: ${(st.Stages?.Elems || []).join(', ')}${st.Error ? ` | Error: ${st.Error}` : ''}`;
};

// The local console serves a self-signed cert. Re-exec once with TLS verification off for this process only (the host was checked above).
async function ensureTlsOff() {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') return;
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, process.argv.slice(1), { env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0' }, stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

async function runList(args) {
  const door = args.door || DEFAULT_DOOR;
  if (!DOOR_OK.test(door)) throw new Refusal(`--door "${door}" must be lowercase letters, digits and - (naming convention section 1)`);
  const tenant = args.tenant || process.env.PRIV_TENANT || DEFAULT_TENANT;
  consoleUrl();
  await ensureTlsOff();
  const { api } = makeApi(tenant);
  const rows = (await listPolicies(api)).filter((p) => (p.ObjectMeta?.Name || '').startsWith(`${door}-`));
  say(`read-only: ${rows.length} AI polic${rows.length === 1 ? 'y' : 'ies'} named ${door}-*  (Candidate = stored, NOT enforced)`);
  for (const p of rows) say(`${p.ObjectMeta.Name} | ${summary(p)}`);
}

async function runApply(plan, args) {
  consoleUrl();
  await ensureTlsOff();
  const { api, hasCreds } = makeApi(plan.tenant);
  say(hasCreds ? 'credentials: PROCYON_API_KEY and PROCYON_API_SECRET sent as x-api-key / x-api-secret (values not shown)' : 'credentials: none set; sending only the session id header (what create-hitl-banking-door.py does; UNVERIFIED that writes work this way)');
  const existing = (await listPolicies(api)).find((p) => p.ObjectMeta?.Name === plan.name);
  if (existing && existing.State === plan.state && existing.Spec?.Cedar === plan.cedar) {
    say(`unchanged: ${plan.name} already has this Cedar and State ${plan.state}; no write`);
  } else {
    if (existing) say(`exists: ${plan.name} (State ${existing.State}); updating it to State ${plan.state}`);
    if (existing) await api('PUT', `aipolicys/default/${plan.name}`, { ...plan.body, ObjectMeta: { ...existing.ObjectMeta } });
    else await api('POST', 'aipolicys', plan.body);
    say(existing ? 'updated' : 'created', plan.name);
  }

  const interval = Math.max(0.05, Number(args['poll-interval'] ?? 10)) * 1000;
  const ceiling = Math.min(600, Number(args['poll-ceiling'] ?? 300)) * 1000;
  const t0 = Date.now();
  let last;
  for (;;) {
    last = (await listPolicies(api)).find((p) => p.ObjectMeta?.Name === plan.name);
    say(`read-back after ${Math.round((Date.now() - t0) / 1000)} s: ${summary(last)}`);
    if (last?.Status?.Validation === 'Invalid') fail(2, `the controller says ${plan.name} is Invalid${last.Status.Error ? `: ${last.Status.Error}` : ''}`);
    if (last?.Status?.Validation === 'Valid' && last.State === plan.state) break;
    if (Date.now() - t0 >= ceiling) fail(3, `poll ceiling (${ceiling / 1000} s) reached; the read-back never showed Valid and State ${plan.state}. Last: ${summary(last)}`);
    await new Promise((r) => setTimeout(r, interval));
  }
  if (plan.state === 'Candidate') {
    say(`Candidate = NOT ENFORCED. ${plan.name} is stored and validated; the door still lets the call through. Re-run with --state Active --confirm ${plan.name} (after the owner says go) to enforce it.`);
  } else {
    say(`The controller shows ${plan.name} Active and Valid. That is not proof the gateway enforces it yet: propagation was 7 s to about 4 minutes when measured, and this script cannot see the gateway. Check with a door call that should be refused before trusting it. A missing or disabled policy fails OPEN.`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log('see the header of privilege/scripts/provision-cedar-policies.mjs'); return; }
  if (args.list) { if (args.apply) throw new Refusal('--list is read-only; do not combine it with --apply'); await runList(args); return; }
  const plan = buildPlan(args);
  if (args.apply && plan.state === 'Active' && args.confirm !== plan.name) {
    throw new Refusal(`--state Active enforces ${plan.name} on door ${plan.door} for every caller. Re-run with --confirm ${plan.name} to say you mean it (or leave --state off for Candidate, which is not enforced).`);
  }
  say(`policy: ${plan.name} | door: ${plan.door} | state: ${plan.state} | ${args.apply ? 'APPLY' : 'DRY RUN (no --apply): no network call is made'}`);
  say(plan.state === 'Candidate' ? 'Candidate = stored and validated, NOT ENFORCED (the call still goes through).' : 'Active = ENFORCED for every caller of the door once the gateway picks it up.');
  if (plan.shape === 'block' && plan.state === 'Active') say(`WARNING: block refuses ${plan.tool} for EVERY caller of ${plan.door}, including other labs that share it.`);
  say('Cedar:');
  say(plan.cedar);
  say(`request: POST /api/${plan.tenant}/v1/aipolicys (or PUT /api/${plan.tenant}/v1/aipolicys/default/${plan.name} when the name exists; a dry run cannot look)`);
  say(JSON.stringify(plan.body, null, 2));
  say(`The hold policy is not made here: see create-hitl-banking-door.py (name ${plan.door}-hold).`);
  if (!args.apply) return;
  await runApply(plan, args);
}

main().catch((e) => {
  if (e instanceof Refusal) fail(1, `refused: ${e.message}`);
  fail(4, `console error: ${e.message}`);
});
