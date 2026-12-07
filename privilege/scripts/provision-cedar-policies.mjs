#!/usr/bin/env node
// Owner-run: create the Cedar AI policies the cedar-in-privilege lab's Real mode needs on ONE door, or read them back.
//
//   shapes (one policy per door + shape + tool), each with its OWN read-only tool so a refusal is unambiguous:
//     actsub   refuse ListIndexTool unless the token's act.sub contains --agent   (PF-CLAIMS-IN-CEDAR-POLICIES.md, measured 2026-11-16)
//              CountTool is the served control: it carries no gate, so an allowed call proves the door itself is fine
//     scope    refuse SearchIndexTool unless the token's scopes contain --scope    (PF-TOKEN-EXCHANGE-PASS-AGENT-TOKEN.md part I, measured 2026-10-27)
//     block    refuse ClusterHealthTool for every caller of the door               (the console builder's "Refuse the request" text; reply wording NOT captured)
//   --tool overrides the default, but a gate on CountTool (the control) is refused (exit 2) unless you add --allow-control-tool, and --apply refuses (exit 2) to put a second gate KIND on a tool that already has one on the same door
//   (it reads the existing policies back to check; a dry run cannot look). Same kind again is an update.
//   The door's GRANT must permit each of the four tools (CountTool, ListIndexTool, SearchIndexTool, ClusterHealthTool), or a refusal would come from
//   the grant, not the policy. UNVERIFIED that the grant permits ClusterHealthTool: check it before trusting a block refusal.
//   The human-in-the-loop HOLD is not made here: create-hitl-banking-door.py makes it (`lab-banking-hitl-hold`, for that door only). Do not duplicate it.
//   Read-only tools only.
//
// SAFE BY DEFAULT
//   * No --apply = DRY RUN: prints the exact request body and the Cedar text and makes NO network call. It needs no tenant (a placeholder is shown).
//   * --apply and --list REQUIRE --tenant (or PRIV_TENANT) and print the tenant they use. There is no built-in tenant.
//   * State is Candidate (validated and stored, NOT ENFORCED: the call still goes through) unless --state Active.
//     --apply with --state Active also needs --confirm <the policy name>, because an Active forbid changes what the live door refuses for
//     every caller (the door lab-pftoken-full is shared with the PingFederate token labs).
//   * --apply never lowers enforcement silently: if the policy already exists as Active and the new State is Candidate, it REFUSES (exit 1, nothing
//     changed, the door would fail OPEN) unless you add --confirm-downgrade, which prints a loud warning and then writes.
//   * --list is read-only (GET only). There is NO delete mode: no DELETE route for AI policies is documented or has been proven.
//     GAP, owner-run console step until a throwaway test proves the route: delete a policy in the console (Access Management, AI Policies,
//     the policy, Delete), or press Disable to stop enforcing it. A deleted or disabled policy fails OPEN: the call goes through.
//
// AUTH (UNDOCUMENTED, read this): where the local console's API key/secret/session for WRITES come from is not written down anywhere in this repo.
//   The older provision-act-sub-cedar-policy.mjs sends x-api-key / x-api-secret (the console "For Developers" key); create-hitl-banking-door.py and
//   cleanup-rename-apps.mjs send only an x-procyon-session-id and say the local console accepts any scheme, so a 200 does not prove the credentials.
//   This script reads PROCYON_API_KEY and PROCYON_API_SECRET from the ENVIRONMENT (never from a flag: a flag lands in shell history and `ps`).
//   If both are set they are sent as x-api-key / x-api-secret; if only one is set it says so and sends neither; if none, only the session id is sent.
//   Neither value is ever printed. A new key or secret goes in Bitwarden (owner rule 14), never in chat, a file in the repo or this script's output.
//
// After --apply it reads the policy back (State, Validation, PolicyCount, Stages) and POLLS the controller read-back, default every 10 s up to 300 s
// (--poll-interval 1..60 s, --poll-ceiling 10..900 s), until Validation is Valid AND State is the one you planned (for a planned Candidate an empty
// State also counts: the docs say an API-created policy may read back State ""). It prints the State and Validation it observed. If the controller
// keeps reporting a different State on 3 reads in a row it stops early (exit 3) instead of waiting out the ceiling.
// That read-back is the CONTROLLER's view only. The gateway picks a policy up later (7 s on one 2026-11-16 first poll, about 4 minutes in the
// 2026-11-23 cleanup), and nothing in the console API shows when. A door call that should be refused is the only proof of enforcement.
//
// UNVERIFIED: the Cedar matches `context.app == "<door>"`. The naming convention says the gateway sets context.app to the door's name, but that was
// never measured for lab-pftoken-full; the measured policies used context.app == "pftoken" on the old tenant. If it does not match, the policy never
// fires and the door fails OPEN. A door call that should be refused is the check.
//
// Usage:
//   node privilege/scripts/provision-cedar-policies.mjs --shape actsub --agent <act.sub value> [--tool ListIndexTool] [--door lab-pftoken-full]
//   node privilege/scripts/provision-cedar-policies.mjs --shape scope  --scope opensearch:search [--tool SearchIndexTool]
//   node privilege/scripts/provision-cedar-policies.mjs --shape block  [--tool ClusterHealthTool]
//   add --apply (with --tenant) to write; --state Active (with --confirm <name>) to enforce; --list --tenant <uuid> [--door X] to read back.
//   Optional: --tenant <uuid> (or PRIV_TENANT), --poll-ceiling <sec>, --poll-interval <sec>; console URL from PROCYON_URL
//   (default https://local.procyon.ai:8643; only local.procyon.ai, localhost and 127.0.0.1 are accepted because TLS verification is switched off for it).
//   Exit: 0 ok | 1 refused or bad flags | 2 the controller says the policy is Invalid, or a bad --poll-* value, no tenant, or a second gate kind on a tool
//         or a gate on CountTool without --allow-control-tool (the message says which) | 3 poll ceiling reached or State never matched (the write already happened) | 4 console error or the TLS re-exec child killed by a signal.
// Names follow privilege/NAMING-CONVENTION.md section 1: <door>-<what>-<tool word>, what = scope|actsub|block, tool word = count|list|search|health.

import crypto from 'node:crypto';

// The four read-only tools of the lab's door and their tool words (the last part of the policy name).
const TOOLS = { CountTool: 'count', ListIndexTool: 'list', SearchIndexTool: 'search', ClusterHealthTool: 'health' };
const SHAPES = ['scope', 'actsub', 'block'];
// One tool per gate kind, so a refusal can only come from that kind. CountTool is the served control and carries no gate.
const DEFAULT_TOOL = { scope: 'SearchIndexTool', actsub: 'ListIndexTool', block: 'ClusterHealthTool' };
const DEFAULT_DOOR = 'lab-pftoken-full';
const TENANT_PLACEHOLDER = '<TENANT-UUID: set --tenant or PRIV_TENANT>';
const LOCAL_HOSTS = ['local.procyon.ai', 'localhost', '127.0.0.1'];
// Values are written between double quotes in Cedar: refuse anything that could close the string or add a clause.
const SAFE = /^[A-Za-z0-9._:/@-]+$/;
const DOOR_OK = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VALUE_FLAGS = ['door', 'shape', 'tool', 'scope', 'agent', 'state', 'tenant', 'confirm', 'poll-ceiling', 'poll-interval'];
const BOOL_FLAGS = ['apply', 'list', 'help', 'confirm-downgrade', 'allow-control-tool'];
const RANK = { Candidate: 1, Active: 2 }; // enforcement level; "" reads as Candidate; anything else (Disabled ...) is 0
const STABLE_READS = 3; // identical wrong-State reads in a row before the poll gives up early
const POLL = { ceiling: [10, 900, 300], interval: [1, 60, 10] }; // [min, max, default] seconds

class Refusal extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}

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

// A policy name this script makes: <door>-<scope|actsub|block>-<tool word>. Returns { shape, word } or null.
const gateOf = (name, door) => {
  const m = name.startsWith(`${door}-`) && name.slice(door.length + 1).match(/^(scope|actsub|block)-(count|list|search|health)$/);
  return m ? { shape: m[1], word: m[2] } : null;
};
const isOurs = (name, door) => Boolean(gateOf(name, door)) || name === `${door}-hold`;
const effState = (p) => p?.State || 'Candidate'; // an API-created policy may read back State "": the docs say that is Candidate
const shownState = (s) => (s ? s : '(empty)');

function pollSetting(args, flag) {
  const [min, max, dflt] = POLL[flag];
  const raw = args[`poll-${flag}`];
  if (raw === undefined) return dflt;
  const n = raw.trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new Refusal(`--poll-${flag} must be a number from ${min} to ${max} seconds, got "${raw}"`, 2);
  return n;
}

function resolveTenant(args) {
  const t = args.tenant || process.env.PRIV_TENANT || '';
  if (t && !/^[0-9a-f-]{36}$/.test(t)) throw new Refusal('--tenant must be a tenant UUID');
  return t;
}
const needTenant = (tenant, why) => {
  if (!tenant) throw new Refusal(`${why} needs a tenant: pass --tenant <uuid> or set PRIV_TENANT. There is no built-in tenant.`, 2);
};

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
  const tool = resolveTool(args.tool || DEFAULT_TOOL[shape]);
  if (tool === 'CountTool' && !args['allow-control-tool']) {
    throw new Refusal(`CountTool is the door's ungated control (an allowed CountTool call proves the door itself is fine), so a ${shape} gate on it would remove the control. Nothing was changed. Use another tool (default ${DEFAULT_TOOL[shape]}), or add --allow-control-tool if you mean to gate it.`, 2);
  }
  const need = { scope: ['scope'], actsub: ['agent'], block: [] }[shape];
  for (const f of ['scope', 'agent']) {
    if (need.includes(f) && !args[f]) throw new Refusal(`--${f} is required for --shape ${shape}`);
    if (!need.includes(f) && args[f] !== undefined) throw new Refusal(`--${f} is not used by --shape ${shape}`);
    if (args[f] !== undefined && !SAFE.test(args[f])) throw new Refusal(`--${f} "${args[f]}" has characters outside A-Z a-z 0-9 . _ : / @ -`);
  }
  const state = args.state || 'Candidate';
  if (!['Candidate', 'Active'].includes(state)) throw new Refusal(`--state must be Candidate or Active, got "${state}"`);
  const pollCeiling = pollSetting(args, 'ceiling');
  const pollInterval = pollSetting(args, 'interval');
  if (pollInterval > pollCeiling) throw new Refusal(`--poll-interval (${pollInterval} s) must not be longer than --poll-ceiling (${pollCeiling} s)`, 2);
  const tenant = resolveTenant(args) || TENANT_PLACEHOLDER;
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
  return { shape, door, tool, state, tenant, name, cedar, body, pollCeiling, pollInterval };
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

function credentialsLine() {
  const key = Boolean(process.env.PROCYON_API_KEY);
  const secret = Boolean(process.env.PROCYON_API_SECRET);
  if (key && secret) return 'credentials: PROCYON_API_KEY and PROCYON_API_SECRET sent as x-api-key / x-api-secret (values not shown)';
  const sent = 'sending only the session id header (what create-hitl-banking-door.py does; UNVERIFIED that writes work this way)';
  if (key) return `credentials: only the key is set; both are needed (PROCYON_API_KEY and PROCYON_API_SECRET), so neither is sent; ${sent}`;
  if (secret) return `credentials: only the secret is set; both are needed (PROCYON_API_KEY and PROCYON_API_SECRET), so neither is sent; ${sent}`;
  return `credentials: none set; ${sent}`;
}

function makeApi(tenant) {
  const base = consoleUrl();
  const headers = { 'content-type': 'application/json', accept: 'application/json' };
  if (process.env.PROCYON_API_KEY && process.env.PROCYON_API_SECRET) {
    headers['x-api-key'] = process.env.PROCYON_API_KEY; headers['x-api-secret'] = process.env.PROCYON_API_SECRET;
  }
  return async (method, path, payload) => {
    const res = await fetch(`${base}/api/${tenant}/v1/${path}`, {
      method, headers: { ...headers, 'x-procyon-session-id': crypto.randomUUID() },
      body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    try { return JSON.parse(text); } catch { return text; }
  };
}

const listPolicies = async (api) => ((await api('GET', 'aipolicys')).AIPolicys || []);
const summary = (p) => {
  if (!p) return 'policy not found in the read-back';
  const st = p?.Status || {};
  return `State: ${shownState(p.State)} | Validation: ${st.Validation} | PolicyCount: ${st.PolicyCount} | Stages: ${(st.Stages?.Elems || []).join(', ')}${st.Error ? ` | Error: ${st.Error}` : ''}`;
};

// The local console serves a self-signed cert. Re-exec once with TLS verification off for this process only (the host was checked before).
// This runs BEFORE anything is printed, so the child is the only process that prints.
async function ensureTlsOff() {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') return;
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0' }, stdio: 'inherit' });
  if (r.error) fail(4, `console error: could not start the TLS re-exec child: ${r.error.message}; nothing was written`);
  if (r.status === null) fail(4, `console error: the TLS re-exec child was killed by signal ${r.signal || '(unknown)'}; nothing was written by this process (the child may have written before it died: run --list to check)`);
  process.exit(r.status);
}

async function runList(args, tenant) {
  const door = args.door || DEFAULT_DOOR;
  const api = makeApi(tenant);
  say(`tenant: ${tenant} (read only)`);
  say(credentialsLine());
  const rows = (await listPolicies(api)).filter((p) => isOurs(p.ObjectMeta?.Name || '', door));
  say(`read-only: ${rows.length} AI polic${rows.length === 1 ? 'y' : 'ies'} on ${door}, only the exact names this script makes: ${door}-(scope|actsub|block)-(${Object.values(TOOLS).join('|')}) and ${door}-hold (other policies on the door are not shown; Candidate = stored, NOT enforced)`);
  for (const p of rows) say(`${p.ObjectMeta.Name} | ${summary(p)}`);
}

async function runApply(plan, args) {
  const api = makeApi(plan.tenant);
  say(`tenant: ${plan.tenant} (will write to this tenant)`);
  say(credentialsLine());
  const all = await listPolicies(api);
  const existing = all.find((p) => p.ObjectMeta?.Name === plan.name);

  // One gate kind per tool per door: a refusal must have one possible cause.
  const clash = all.map((p) => ({ p, g: gateOf(p.ObjectMeta?.Name || '', plan.door) }))
    .find(({ g }) => g && g.word === TOOLS[plan.tool] && g.shape !== plan.shape);
  if (clash) {
    throw new Refusal(`one gate kind per tool: ${clash.p.ObjectMeta.Name} already puts a ${clash.g.shape} gate on ${plan.tool}, so a ${plan.shape} gate on it too would make a refusal ambiguous. Nothing was changed. Use another tool for the ${plan.shape} gate (default ${DEFAULT_TOOL[plan.shape]}).`, 2);
  }
  // A purpose gate (<door>-purpose, NAMING-CONVENTION.md section 1) covers every tool on its door, so no per-tool gate may join it.
  const purposeGate = all.find((p) => p.ObjectMeta?.Name === `${plan.door}-purpose`);
  if (purposeGate) {
    throw new Refusal(`one gate kind per tool: ${purposeGate.ObjectMeta.Name} already gates every tool on ${plan.door} (purpose), so a ${plan.shape} gate on ${plan.tool} would make a refusal ambiguous. Nothing was changed. Use another door.`, 2);
  }

  const lowers = existing && (RANK[existing.State || 'Candidate'] ?? 0) > (RANK[plan.state] ?? 0);
  if (lowers && !args['confirm-downgrade']) {
    throw new Refusal(`${plan.name} is already ${existing.State} on door ${plan.door}; writing State ${plan.state} would turn enforcement OFF and the door would fail OPEN (the call goes through). Nothing was changed. Re-run with --confirm-downgrade if you mean it, or leave the policy alone.`);
  }

  let wrote = true;
  if (existing && effState(existing) === plan.state && existing.Spec?.Cedar === plan.cedar) {
    wrote = false;
    say(`unchanged: ${plan.name} already has this Cedar and State ${plan.state}; no write`);
  } else {
    if (lowers) say(`WARNING: DOWNGRADE (--confirm-downgrade given): ${plan.name} goes from ${existing.State} to ${plan.state}. Once the gateway picks it up the door stops refusing ${plan.tool} and fails OPEN (the call goes through).`);
    if (existing) say(`exists: ${plan.name} (State ${shownState(existing.State)}); updating it to State ${plan.state}`);
    if (existing) await api('PUT', `aipolicys/default/${plan.name}`, { ...plan.body, ObjectMeta: { ...existing.ObjectMeta } });
    else await api('POST', 'aipolicys', plan.body);
    say(existing ? 'updated' : 'created', plan.name);
  }

  const afterWrite = wrote
    ? `the write succeeded (the policy is stored); the controller still reads a different State; re-run with --list in a minute; do not re-apply; the read-back is the controller's view only, a door call is the only proof of enforcement.`
    : `no write was made in this run (the policy was already identical); re-run with --list in a minute; do not re-apply; the read-back is the controller's view only, a door call is the only proof of enforcement.`;
  const interval = plan.pollInterval * 1000;
  const ceiling = plan.pollCeiling * 1000;
  const matches = (p) => p?.State === plan.state || (plan.state === 'Candidate' && !p?.State);
  const t0 = Date.now();
  let last;
  let wrongRun = 0;
  for (;;) {
    const prev = last;
    last = (await listPolicies(api)).find((p) => p.ObjectMeta?.Name === plan.name);
    say(`read-back after ${Math.round((Date.now() - t0) / 1000)} s: ${summary(last)}`);
    const valid = last?.Status?.Validation === 'Valid';
    if (last?.Status?.Validation === 'Invalid') fail(2, `the controller says ${plan.name} is Invalid${last.Status.Error ? `: ${last.Status.Error}` : ''}`);
    if (valid && matches(last)) break;
    wrongRun = valid && prev && (prev.State || '') === (last.State || '') ? wrongRun + 1 : valid ? 1 : 0;
    if (valid && wrongRun >= STABLE_READS) {
      fail(3, `the controller reports State ${JSON.stringify(last.State ?? '')}, not the planned ${plan.state}, on ${STABLE_READS} reads in a row; not waiting for the ceiling. ${afterWrite} Last: ${summary(last)}`);
    }
    if (Date.now() - t0 >= ceiling) fail(3, `poll ceiling (${ceiling / 1000} s) reached; the read-back never showed Valid and State ${plan.state}. ${afterWrite} Last: ${summary(last)}`);
    await new Promise((r) => setTimeout(r, interval));
  }
  say(`observed: State=${JSON.stringify(last.State ?? '')} Validation=${last.Status.Validation} (the controller's view, not the gateway's)`);
  say("The read-back is only the controller's view. It cannot see the gateway: a door call that should be refused is the only proof of enforcement. Propagation was 7 s to about 4 minutes when measured. A missing or disabled policy fails OPEN.");
  if (plan.state === 'Candidate') {
    say(`Candidate = NOT ENFORCED. ${plan.name} is stored and validated; the door still lets the call through. Re-run with --state Active --confirm ${plan.name} (after the owner says go) to enforce it.`);
  } else {
    say(`The controller shows ${plan.name} Active and Valid. That is not proof the gateway enforces it yet: check with a door call that should be refused before trusting it.`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log('see the header of privilege/scripts/provision-cedar-policies.mjs'); return; }

  if (args.list) {
    if (args.apply) throw new Refusal('--list is read-only; do not combine it with --apply');
    const door = args.door || DEFAULT_DOOR;
    if (!DOOR_OK.test(door)) throw new Refusal(`--door "${door}" must be lowercase letters, digits and - (naming convention section 1)`);
    const tenant = resolveTenant(args);
    needTenant(tenant, '--list');
    consoleUrl();
    await ensureTlsOff();
    await runList(args, tenant);
    return;
  }

  const plan = buildPlan(args);
  if (args.apply && plan.state === 'Active' && args.confirm !== plan.name) {
    throw new Refusal(`--state Active enforces ${plan.name} on door ${plan.door} for every caller. Re-run with --confirm ${plan.name} to say you mean it (or leave --state off for Candidate, which is not enforced).`);
  }
  if (args.apply) {
    needTenant(resolveTenant(args), '--apply');
    consoleUrl();
    await ensureTlsOff(); // before the first line is printed: the re-exec'd child prints everything
  }
  say(`policy: ${plan.name} | door: ${plan.door} | state: ${plan.state} | ${args.apply ? 'APPLY' : 'DRY RUN (no --apply): no network call is made'}`);
  say(plan.state === 'Candidate' ? 'Candidate = stored and validated, NOT ENFORCED (the call still goes through).' : 'Active = ENFORCED for every caller of the door once the gateway picks it up.');
  if (plan.shape === 'block' && plan.state === 'Active') say(`WARNING: block refuses ${plan.tool} for EVERY caller of ${plan.door}, including other labs that share it.`);
  say('Cedar:');
  say(plan.cedar);
  say(`UNVERIFIED: context.app == "${plan.door}" is what the naming convention says the gateway sets for a door named ${plan.door}; it was never measured for this door. The measured policies used context.app == "pftoken" on the old tenant. If it does not match, this policy never fires and the door fails OPEN. A door call that should be refused is the only check.`);
  say(`GRANT: the door's grant must permit each of the four tools (${Object.keys(TOOLS).join(', ')}), or a refusal would come from the grant, not this policy. UNVERIFIED that the grant permits ClusterHealthTool.`);
  say(`one gate kind per tool: --apply reads the door's policies back and refuses (exit 2) to put a second kind on ${plan.tool}; this dry run cannot check. If ${plan.name} already exists as Active, --apply refuses to lower it to Candidate unless you add --confirm-downgrade.`);
  say(`request: POST /api/${plan.tenant}/v1/aipolicys (or PUT /api/${plan.tenant}/v1/aipolicys/default/${plan.name} when the name exists; a dry run cannot look)`);
  say(JSON.stringify(plan.body, null, 2));
  say('The hold policy is not made here. create-hitl-banking-door.py creates lab-banking-hitl-hold for the HITL banking door only; for any other door the hold is a console step.');
  if (!args.apply) return;
  await runApply(plan, args);
}

main().catch((e) => {
  if (e instanceof Refusal) fail(e.code, `refused: ${e.message}`);
  fail(4, `console error: ${e.message}`);
});
