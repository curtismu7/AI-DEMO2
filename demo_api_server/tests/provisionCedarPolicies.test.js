'use strict';

// privilege/scripts/provision-cedar-policies.mjs, with NO network: every case runs the script in a child process
// with an in-process fake console (fixtures/fake-console-fetch.mjs) in place of fetch. The dry run must not call it at all.

const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'privilege', 'scripts', 'provision-cedar-policies.mjs');
const FAKE = path.join(__dirname, 'fixtures', 'fake-console-fetch.mjs');
const KEY = 'sentinel-api-key-0001';
const SECRET = 'sentinel-api-secret-0002';

function run(args, env = {}, { fake = true, tls = true } = {}) {
  const r = spawnSync(process.execPath, [...(fake ? ['--import', FAKE] : []), SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 30000,
    env: { PATH: process.env.PATH, ...(tls ? { NODE_TLS_REJECT_UNAUTHORIZED: '0' } : {}), ...(fake ? { FAKE_TIME_SCALE: '200' } : {}), ...env },
  });
  return { code: r.status, out: r.stdout, err: r.stderr, all: `${r.stdout}\n${r.stderr}`, calls: r.stderr.split('\n').filter((l) => l.startsWith('FAKE ')) };
}

// The script bounds the poll (interval 1..60 s, ceiling 10..900 s); the fake console runs time 200 times faster so these cost milliseconds.
const TENANT = '11111111-2222-3333-4444-555555555555';
const FAST = ['--poll-interval', '1', '--poll-ceiling', '10', '--tenant', TENANT];
const readBacks = (out) => out.split('\n').filter((l) => l.startsWith('read-back after')).length;
const bodyOf = (out) => JSON.parse(out.slice(out.indexOf('\n{\n'), out.indexOf('\n}\n') + 2));

describe('provision-cedar-policies.mjs dry run (default)', () => {
  it.each([
    ['scope', ['--tool', 'SearchIndexTool', '--scope', 'opensearch:search'], 'lab-pftoken-full-scope-search',
      ['@reason("SearchIndexTool needs the opensearch:search scope in the agent\'s token")',
        'forbid (principal, action == Action::"mcp:Invoke", resource == Tool::"SearchIndexTool")',
        'when   { context.app == "lab-pftoken-full" }',
        'unless { context has token && context.token.scopes.contains("opensearch:search") };']],
    ['actsub', ['--tool', 'CountTool', '--allow-control-tool', '--agent', 'pf-route-c-test'], 'lab-pftoken-full-actsub-count',
      ['@reason("CountTool requires act.sub to be pf-route-c-test")',
        'forbid (principal, action == Action::"mcp:Invoke", resource == Tool::"CountTool")',
        'when   { context.app == "lab-pftoken-full" }',
        'unless { context.token.claims has "act.sub"',
        '         && context.token.claims["act.sub"].contains("pf-route-c-test") };']],
    ['block', ['--tool', 'ListIndexTool'], 'lab-pftoken-full-block-list',
      ['@reason("ListIndexTool is blocked on this door")',
        'forbid (principal, action == Action::"mcp:Invoke", resource == Tool::"ListIndexTool")',
        'when   { context.app == "lab-pftoken-full" };']],
  ])('%s: prints the exact Cedar and body, defaults to Candidate, makes no call', (shape, extra, name, lines) => {
    const r = run(['--shape', shape, ...extra]);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([]);
    expect(r.out).toContain('DRY RUN (no --apply): no network call is made');
    expect(r.out).toContain('NOT ENFORCED');
    for (const l of lines) expect(r.out).toContain(l);
    const body = bodyOf(r.out);
    expect(body.State).toBe('Candidate');
    expect(body.ObjectMeta.Name).toBe(name);
    expect(body.ObjectMeta.Kind).toBe('AIPolicy');
    expect(Buffer.from(body.ObjectMeta.ID, 'base64').toString()).toBe(`${body.ObjectMeta.Tenant}@@@default@@@${name}`);
    expect(body.Spec.Cedar).toBe(lines.join('\n'));
    expect(body.Spec.AuthoringMode).toBe('text');
  });

  it('uses the requested door and accepts a short tool word', () => {
    const r = run(['--shape', 'block', '--tool', 'count', '--allow-control-tool', '--door', 'lab-other-door']);
    expect(r.code).toBe(0);
    expect(bodyOf(r.out).ObjectMeta.Name).toBe('lab-other-door-block-count');
    expect(r.out).toContain('context.app == "lab-other-door"');
  });

  it('never prints a credential even when one is in the environment', () => {
    const r = run(['--shape', 'block', '--tool', 'count', '--allow-control-tool'], { PROCYON_API_KEY: KEY, PROCYON_API_SECRET: SECRET });
    expect(r.all).not.toContain(KEY);
    expect(r.all).not.toContain(SECRET);
    expect(r.calls).toEqual([]);
  });

  it('D5: says the hold is made by create-hitl-banking-door.py for the HITL banking door only, a console step elsewhere', () => {
    const out = run(['--shape', 'block', '--tool', 'count', '--allow-control-tool']).out;
    expect(out).toContain('create-hitl-banking-door.py');
    expect(out).toContain('for the HITL banking door only');
    expect(out).toContain('for any other door the hold is a console step');
    expect(out).not.toContain('lab-pftoken-full-hold');
  });

  it('D9: each gate kind has its own default tool (actsub ListIndexTool, scope SearchIndexTool, block ClusterHealthTool)', () => {
    for (const [shape, extra, name, tool] of [
      ['actsub', ['--agent', 'a1'], 'lab-pftoken-full-actsub-list', 'ListIndexTool'],
      ['scope', ['--scope', 'a:b'], 'lab-pftoken-full-scope-search', 'SearchIndexTool'],
      ['block', [], 'lab-pftoken-full-block-health', 'ClusterHealthTool'],
    ]) {
      const r = run(['--shape', shape, ...extra]);
      expect(r.code).toBe(0);
      expect(bodyOf(r.out).ObjectMeta.Name).toBe(name);
      expect(r.out).toContain(`resource == Tool::"${tool}"`);
    }
    const word = run(['--shape', 'block', '--tool', 'health']);
    expect(bodyOf(word.out).ObjectMeta.Name).toBe('lab-pftoken-full-block-health');
    expect(word.out).toContain('Tool::"ClusterHealthTool"');
  });

  it('D9: says the door GRANT must permit all four tools, and that ClusterHealthTool in the grant is UNVERIFIED', () => {
    const out = run(['--shape', 'block']).out;
    expect(out).toContain('GRANT');
    expect(out).toMatch(/UNVERIFIED[^\n]*ClusterHealthTool/);
  });

  it('D8: says UNVERIFIED that context.app equals the door name, and that the measured policies used "pftoken"', () => {
    const out = run(['--shape', 'block']).out;
    expect(out).toMatch(/UNVERIFIED: context\.app == "lab-pftoken-full"/);
    expect(out).toContain('context.app == "pftoken"');
    expect(out).toContain('fails OPEN');
  });

  it('D6: a dry run needs no tenant, prints a placeholder and never the old hard-coded live tenant', () => {
    const r = run(['--shape', 'block']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('<TENANT-UUID');
    expect(r.all).not.toContain('5bfb4e12');
    const withFlag = run(['--shape', 'block', '--tenant', TENANT]);
    expect(bodyOf(withFlag.out).ObjectMeta.Tenant).toBe(TENANT);
  });
});

describe('provision-cedar-policies.mjs refusals (exit 1, no call)', () => {
  it.each([
    ['no shape', []],
    ['the hold shape', ['--shape', 'hold', '--tool', 'count', '--allow-control-tool']],
    ['a write tool', ['--shape', 'block', '--tool', 'transfer_funds']],
    ['scope without --scope', ['--shape', 'scope', '--tool', 'count', '--allow-control-tool']],
    ['actsub without --agent', ['--shape', 'actsub', '--tool', 'count', '--allow-control-tool']],
    ['--agent on a scope shape', ['--shape', 'scope', '--tool', 'count', '--allow-control-tool', '--scope', 'a:b', '--agent', 'x']],
    ['--scope on a block shape', ['--shape', 'block', '--tool', 'count', '--allow-control-tool', '--scope', 'a:b']],
    ['a quote in the agent', ['--shape', 'actsub', '--tool', 'count', '--allow-control-tool', '--agent', 'x") || true //']],
    ['a quote in the scope', ['--shape', 'scope', '--tool', 'count', '--allow-control-tool', '--scope', 'a"b']],
    ['an uppercase door', ['--shape', 'block', '--tool', 'count', '--allow-control-tool', '--door', 'Lab_Door']],
    ['a bad state', ['--shape', 'block', '--tool', 'count', '--allow-control-tool', '--state', 'Enforced']],
    ['an unknown flag', ['--shape', 'block', '--tool', 'count', '--allow-control-tool', '--delete']],
    ['a flag with no value', ['--shape', 'block', '--tool']],
    ['--list with --apply', ['--list', '--apply']],
  ])('refuses %s', (_label, args) => {
    const r = run(args);
    expect(r.code).toBe(1);
    expect(r.err).toContain('refused:');
    expect(r.calls).toEqual([]);
  });

  it('refuses --apply --state Active without --confirm <name>, before any call', () => {
    const r = run(['--shape', 'block', '--tool', 'list', '--apply', '--state', 'Active']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('--confirm lab-pftoken-full-block-list');
    expect(r.calls).toEqual([]);
    const wrong = run(['--shape', 'block', '--tool', 'list', '--apply', '--state', 'Active', '--confirm', 'something-else']);
    expect(wrong.code).toBe(1);
    expect(wrong.calls).toEqual([]);
  });

  it('refuses a console URL that is not the local console', () => {
    const r = run(['--shape', 'block', '--tool', 'count', '--allow-control-tool', '--apply', '--tenant', TENANT], { PROCYON_URL: 'https://example.com' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('not the local console');
    expect(r.calls).toEqual([]);
  });

  it('has no delete mode: no DELETE request exists in the script', () => {
    expect(require('fs').readFileSync(SCRIPT, 'utf8')).not.toMatch(/['"`]DELETE['"`]/);
  });
});

describe('provision-cedar-policies.mjs --apply against the in-process fake console', () => {
  const base = ['--shape', 'actsub', '--tool', 'count', '--allow-control-tool', '--agent', 'pf-route-c-test', '--apply', ...FAST];
  const dryBody = (extra = []) => bodyOf(run(['--shape', 'actsub', '--tool', 'count', '--allow-control-tool', '--agent', 'pf-route-c-test', ...extra]).out);

  it('creates as Candidate, reads back, and says Candidate is not enforced', () => {
    const r = run(base, { PROCYON_API_KEY: KEY, PROCYON_API_SECRET: SECRET });
    expect(r.code).toBe(0);
    expect(r.calls[0]).toMatch(/GET .*\/aipolicys key-sent/);
    expect(r.calls.some((c) => /POST .*\/aipolicys /.test(c))).toBe(true);
    expect(r.out).toContain('created lab-pftoken-full-actsub-count');
    expect(r.out).toContain('State: Candidate | Validation: Valid | PolicyCount: 1');
    expect(r.out).toContain('Candidate = NOT ENFORCED');
    expect(r.all).not.toContain(KEY);
    expect(r.all).not.toContain(SECRET);
  });

  it('with no credentials set, sends none and says writes are unverified that way', () => {
    const r = run(base);
    expect(r.code).toBe(0);
    expect(r.calls[0]).toMatch(/no-key/);
    expect(r.out).toContain('UNVERIFIED');
  });

  it('Active with --confirm: reports the controller view only, not enforcement', () => {
    const r = run([...base, '--state', 'Active', '--confirm', 'lab-pftoken-full-actsub-count']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('State: Active | Validation: Valid');
    expect(r.out).toContain('not proof the gateway enforces it');
    expect(r.out).not.toContain('Candidate = NOT ENFORCED');
  });

  it('updates with PUT when the name exists with different Cedar, and skips the write when identical', () => {
    const same = dryBody(['--tenant', TENANT]);
    const unchanged = run(base, { FAKE_EXISTING: JSON.stringify(same) });
    expect(unchanged.out).toContain('unchanged');
    expect(unchanged.calls.some((c) => /POST|PUT/.test(c))).toBe(false);

    const other = run(base, { FAKE_EXISTING: JSON.stringify({ ...same, State: 'Candidate', Spec: { ...same.Spec, Cedar: 'old' } }) });
    expect(other.code).toBe(0);
    expect(other.out).toContain('exists: lab-pftoken-full-actsub-count (State Candidate); updating it to State Candidate');
    expect(other.calls.some((c) => /PUT .*\/aipolicys\/default\/lab-pftoken-full-actsub-count/.test(c))).toBe(true);
  });

  it('exits 2 when the controller says the policy is Invalid', () => {
    const r = run(base, { FAKE_BEHAVIOR: 'invalid' });
    expect(r.code).toBe(2);
    expect(r.all).toContain('bad cedar');
  });

  it('exits 3 at the poll ceiling when the read-back never shows Valid', () => {
    const r = run(base, { FAKE_BEHAVIOR: 'never-valid' });
    expect(r.code).toBe(3);
    expect(r.err).toContain('poll ceiling');
  });

  it('redacts credentials echoed back in a console error body', () => {
    const r = run(base, { FAKE_BEHAVIOR: 'echo-secret', PROCYON_API_KEY: KEY, PROCYON_API_SECRET: SECRET });
    expect(r.code).toBe(4);
    expect(r.err).toContain('[redacted]');
    expect(r.all).not.toContain(SECRET);
    expect(r.all).not.toContain(KEY);
  });
});

describe('provision-cedar-policies.mjs --list', () => {
  it('only GETs, filters to the door, and shows State', () => {
    const dry = run(['--shape', 'block', '--tool', 'list']);
    const r = run(['--list', '--door', 'lab-pftoken-full', '--tenant', TENANT], { FAKE_EXISTING: JSON.stringify(bodyOf(dry.out)) });
    expect(r.code).toBe(0);
    expect(r.calls.every((c) => c.startsWith('FAKE GET '))).toBe(true);
    expect(r.out).toContain('read-only');
    expect(r.out).toContain('lab-pftoken-full-block-list | State: Candidate');
    const none = run(['--list', '--door', 'lab-banking-hitl', '--tenant', TENANT], { FAKE_EXISTING: JSON.stringify(bodyOf(dry.out)) });
    expect(none.out).toContain('0 AI policies');
  });
});

// ---- the independent reviewer's findings (D1 to D9) ----

describe('D1: --apply never silently turns enforcement off', () => {
  const base = ['--shape', 'actsub', '--tool', 'count', '--allow-control-tool', '--agent', 'pf-route-c-test', '--apply', ...FAST];
  const same = bodyOf(run(['--shape', 'actsub', '--tool', 'count', '--allow-control-tool', '--agent', 'pf-route-c-test', '--tenant', TENANT]).out);
  const active = JSON.stringify({ ...same, State: 'Active' });
  const writes = (r) => r.calls.filter((c) => /FAKE (POST|PUT|DELETE|PATCH) /.test(c));

  it('refuses to overwrite an Active policy with Candidate: clear message, non-zero exit, no write', () => {
    const r = run(base, { FAKE_EXISTING: active });
    expect(r.code).toBe(1);
    expect(r.err).toContain('refused:');
    expect(r.err).toContain('already Active');
    expect(r.err).toContain('--confirm-downgrade');
    expect(r.err).toContain('fail OPEN');
    expect(r.err).toContain('Nothing was changed');
    expect(writes(r)).toEqual([]);
  });

  it('with --confirm-downgrade it writes, after a loud warning', () => {
    const r = run([...base, '--confirm-downgrade'], { FAKE_EXISTING: active });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/WARNING: DOWNGRADE/);
    expect(r.out).toContain('fails OPEN');
    expect(writes(r).some((c) => /PUT .*\/aipolicys\/default\/lab-pftoken-full-actsub-count/.test(c))).toBe(true);
    expect(r.out.indexOf('WARNING: DOWNGRADE')).toBeLessThan(r.out.indexOf('updated lab-pftoken-full-actsub-count'));
  });

  it('does not ask for it when nothing is lowered (Candidate to Candidate, or an empty State to Candidate)', () => {
    for (const State of ['Candidate', '']) {
      const r = run(base, { FAKE_EXISTING: JSON.stringify({ ...same, State, Spec: { ...same.Spec, Cedar: 'old' } }) });
      expect(r.code).toBe(0);
      expect(r.out).not.toContain('DOWNGRADE');
    }
  });

  it('treats an empty State with identical Cedar as unchanged (empty means Candidate)', () => {
    const r = run(base, { FAKE_EXISTING: JSON.stringify({ ...same, State: '' }) });
    expect(r.code).toBe(0);
    expect(r.out).toContain('unchanged');
    expect(writes(r)).toEqual([]);
  });

  it('Active to Active needs only the usual --confirm', () => {
    const r = run([...base, '--state', 'Active', '--confirm', 'lab-pftoken-full-actsub-count'], { FAKE_EXISTING: active });
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('DOWNGRADE');
  });

  it('the dry run warns that an existing Active policy will not be downgraded without the flag', () => {
    expect(run(['--shape', 'block']).out).toContain('--confirm-downgrade');
  });
});

describe('D2: --poll-ceiling and --poll-interval are validated (exit 2, no call)', () => {
  const go = (extra) => run(['--shape', 'block', '--apply', '--tenant', TENANT, ...extra]);
  it.each([
    ['ceiling NaN', ['--poll-ceiling', 'abc']],
    ['ceiling Infinity', ['--poll-ceiling', 'Infinity']],
    ['ceiling empty', ['--poll-ceiling', '']],
    ['ceiling 0', ['--poll-ceiling', '0']],
    ['ceiling negative', ['--poll-ceiling', '-5']],
    ['ceiling below 10', ['--poll-ceiling', '9']],
    ['ceiling above 900', ['--poll-ceiling', '901']],
    ['interval NaN', ['--poll-interval', 'abc']],
    ['interval 0', ['--poll-interval', '0']],
    ['interval below 1', ['--poll-interval', '0.5']],
    ['interval above 60', ['--poll-interval', '61']],
    ['interval longer than the ceiling', ['--poll-interval', '60', '--poll-ceiling', '30']],
  ])('refuses %s', (_l, extra) => {
    const r = go(extra);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--poll-(ceiling|interval)/);
    expect(r.calls).toEqual([]);
  });

  it('accepts the bounds themselves', () => {
    expect(go(['--poll-interval', '1', '--poll-ceiling', '10']).code).toBe(0);
    expect(go(['--poll-interval', '60', '--poll-ceiling', '900']).code).toBe(0);
  });
});

describe('D3: the poll reads State honestly and never waits for a State it cannot know', () => {
  const base = ['--shape', 'block', '--apply', ...FAST];
  it('a planned Candidate succeeds on the first read when the controller reports State "" (and prints it)', () => {
    const r = run(base, { FAKE_STATE: '' });
    expect(r.code).toBe(0);
    expect(readBacks(r.out)).toBe(1);
    expect(r.out).toContain('State: (empty)');
    expect(r.out).toMatch(/observed: State=""[^\n]*Validation=Valid/);
  });

  it('a planned Candidate succeeds when the controller reports State "Candidate"', () => {
    const r = run(base, { FAKE_STATE: 'Candidate' });
    expect(r.code).toBe(0);
    expect(readBacks(r.out)).toBe(1);
    expect(r.out).toMatch(/observed: State="Candidate"[^\n]*Validation=Valid/);
  });

  it('a planned Active is NOT satisfied by State "": stops after 3 identical reads, not at the ceiling', () => {
    const r = run([...base, '--state', 'Active', '--confirm', 'lab-pftoken-full-block-health'], { FAKE_STATE: '' });
    expect(r.code).toBe(3);
    expect(readBacks(r.out)).toBe(3);
    expect(r.err).toContain('not the planned Active');
  });

  it('an unexpected State (Disabled) with a planned Candidate also stops early and says what it saw', () => {
    const r = run(base, { FAKE_STATE: 'Disabled' });
    expect(r.code).toBe(3);
    expect(readBacks(r.out)).toBe(3);
    expect(r.err).toContain('Disabled');
  });

  it('says the read-back is the controller view only and a door call is the only proof of enforcement', () => {
    for (const extra of [[], ['--state', 'Active', '--confirm', 'lab-pftoken-full-block-health']]) {
      const r = run([...base, ...extra]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("only the controller's view");
      expect(r.out).toContain('a door call that should be refused is the only proof of enforcement');
    }
  });
});

describe('D4: the TLS re-exec prints the plan once', () => {
  it('with NODE_TLS_REJECT_UNAUTHORIZED unset, a real-path --apply (closed loopback port) shows the plan block once', () => {
    const r = run(['--shape', 'block', '--apply', '--tenant', TENANT], { PROCYON_URL: 'https://127.0.0.1:1' }, { fake: false, tls: false });
    expect(r.code).toBe(4);
    expect(r.out.split('policy: lab-pftoken-full-block-health |').length - 1).toBe(1);
    expect(r.out.split('\nCedar:\n').length - 1).toBe(1);
    expect(r.out.split('tenant: ').length - 1).toBe(1);
  });
});

describe('D6: tenant is required to write or list; credentials are described exactly', () => {
  it('--apply without --tenant or PRIV_TENANT exits 2 before any call', () => {
    const r = run(['--shape', 'block', '--apply', ...FAST.slice(0, 4)]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--tenant');
    expect(r.err).toContain('PRIV_TENANT');
    expect(r.calls).toEqual([]);
  });

  it('--list without a tenant exits 2 before any call', () => {
    const r = run(['--list']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--tenant');
    expect(r.calls).toEqual([]);
  });

  it('PRIV_TENANT works, and the tenant it will write to / read from is printed', () => {
    const apply = run(['--shape', 'block', '--apply', ...FAST.slice(0, 4)], { PRIV_TENANT: TENANT });
    expect(apply.code).toBe(0);
    expect(apply.out).toContain(`tenant: ${TENANT} (will write to this tenant)`);
    const list = run(['--list'], { PRIV_TENANT: TENANT });
    expect(list.code).toBe(0);
    expect(list.out).toContain(`tenant: ${TENANT} (read only)`);
  });

  it('a malformed tenant is refused', () => {
    const r = run(['--shape', 'block', '--apply', '--tenant', 'nope']);
    expect(r.code).toBe(1);
    expect(r.calls).toEqual([]);
  });

  const apply = ['--shape', 'block', '--apply', ...FAST];
  it.each([
    ['only the key', { PROCYON_API_KEY: KEY }, 'only the key is set; both are needed'],
    ['only the secret', { PROCYON_API_SECRET: SECRET }, 'only the secret is set; both are needed'],
    ['neither', {}, 'none set'],
    ['both', { PROCYON_API_KEY: KEY, PROCYON_API_SECRET: SECRET }, 'PROCYON_API_KEY and PROCYON_API_SECRET sent'],
  ])('credentials line for %s', (_l, env, text) => {
    const r = run(apply, env);
    expect(r.out).toContain(text);
    if (text !== 'none set') expect(r.out).not.toContain('credentials: none set');
    expect(r.all).not.toContain(KEY);
    expect(r.all).not.toContain(SECRET);
  });
});

describe('D7: --list shows only the exact gate names this script makes (and the hold)', () => {
  const mk = (Name) => ({ ObjectMeta: { Name }, State: 'Candidate', Spec: { Cedar: 'x' } });
  it('--door lab-pftoken does not list lab-pftoken-limited-* policies', () => {
    const names = ['lab-pftoken-scope-search', 'lab-pftoken-actsub-list', 'lab-pftoken-block-health', 'lab-pftoken-hold',
      'lab-pftoken-limited-scope-search', 'lab-pftoken-limited-hold', 'lab-pftoken-other', 'lab-pftoken-scope-transfer', 'lab-pftoken-block-list-extra'];
    const r = run(['--list', '--door', 'lab-pftoken', '--tenant', TENANT], { FAKE_EXISTING: JSON.stringify(names.map(mk)) });
    expect(r.code).toBe(0);
    expect(r.out).toContain('4 AI policies');
    for (const n of names.slice(0, 4)) expect(r.out).toContain(`${n} | State`);
    for (const n of names.slice(4)) expect(r.out).not.toContain(`${n} |`);
    expect(r.out).toContain('lab-pftoken-(scope|actsub|block)-(count|list|search|health)');
    expect(r.out).toContain('lab-pftoken-hold');
  });
});

describe('D9: one gate kind per tool per door (exit 2 when the other kind already exists)', () => {
  const mk = (Name) => ({ ObjectMeta: { Name }, State: 'Candidate', Spec: { Cedar: 'x' } });
  const writes = (r) => r.calls.filter((c) => /FAKE (POST|PUT) /.test(c));
  it.each([
    ['block on the tool an act.sub gate owns', ['--shape', 'block', '--tool', 'list'], 'lab-pftoken-full-actsub-list'],
    ['actsub on the tool a scope gate owns', ['--shape', 'actsub', '--tool', 'search', '--agent', 'a1'], 'lab-pftoken-full-scope-search'],
    ['scope on the tool a block gate owns', ['--shape', 'scope', '--tool', 'health', '--scope', 'a:b'], 'lab-pftoken-full-block-health'],
    ['any per-tool gate on a door that has a purpose gate', ['--shape', 'block'], 'lab-pftoken-full-purpose'],
  ])('refuses %s', (_l, args, existing) => {
    const r = run([...args, '--apply', ...FAST], { FAKE_EXISTING: JSON.stringify(mk(existing)) });
    expect(r.code).toBe(2);
    expect(r.err).toContain(existing);
    expect(r.err).toContain('one gate kind per tool');
    expect(writes(r)).toEqual([]);
  });

  it('allows the same kind again (an update), the default tools side by side, and the same kind on another door', () => {
    const existing = JSON.stringify([mk('lab-pftoken-full-actsub-list'), mk('lab-pftoken-full-scope-search'), mk('lab-other-door-block-health')]);
    expect(run(['--shape', 'actsub', '--agent', 'a1', '--apply', ...FAST], { FAKE_EXISTING: existing }).code).toBe(0);
    expect(run(['--shape', 'block', '--apply', ...FAST], { FAKE_EXISTING: existing }).code).toBe(0);
    expect(run(['--shape', 'block', '--tool', 'list', '--door', 'lab-third-door', '--apply', ...FAST], { FAKE_EXISTING: existing }).code).toBe(0);
  });

  it('the dry run says it cannot check and that --apply will', () => {
    expect(run(['--shape', 'block']).out).toContain('one gate kind per tool');
  });
});

describe('review nits P1-P4', () => {
  const applyBlock = ['--shape', 'block', '--apply', ...FAST];
  const planned = ['--state', 'Active', '--confirm', 'lab-pftoken-full-block-health'];

  describe('P1: an early stop after a write says the write already happened', () => {
    it('after a PUT/POST of Active the controller still reads another State: exit 3, says the write succeeded, re-run --list, do not re-apply', () => {
      const r = run([...applyBlock, ...planned], { FAKE_STATE: '' });
      expect(r.code).toBe(3);
      expect(r.calls.some((c) => /FAKE POST /.test(c))).toBe(true);
      expect(r.err).toContain('the write succeeded');
      expect(r.err).toContain('re-run with --list in a minute');
      expect(r.err).toContain('do not re-apply');
      expect(r.err).toContain('a door call is the only proof of enforcement');
    });

    it('when nothing was written (identical policy already there) it does not claim a write happened', () => {
      const same = bodyOf(run(['--shape', 'block', '--tenant', TENANT]).out);
      const r = run(applyBlock, { FAKE_STATE: 'Disabled', FAKE_STATE_FROM_READ: '2', FAKE_EXISTING: JSON.stringify(same) });
      expect(r.code).toBe(3);
      expect(r.calls.some((c) => /FAKE (POST|PUT) /.test(c))).toBe(false);
      expect(r.err).not.toContain('the write succeeded');
      expect(r.err).toContain('no write was made in this run');
      expect(r.err).toContain('a door call is the only proof of enforcement');
    });
  });

  describe('P2: a policy missing from the read-back is named, not printed as undefined', () => {
    it('prints "policy not found in the read-back" and never "Validation: undefined"', () => {
      const r = run(applyBlock, { FAKE_BEHAVIOR: 'hide' });
      expect(r.code).toBe(3);
      expect(r.all).toContain('policy not found in the read-back');
      expect(r.all).not.toContain('undefined');
      expect(r.all).not.toContain('State: (empty) | Validation');
    });
  });

  describe('P3: a TLS re-exec child killed by a signal is reported', () => {
    it('exit 4 and the signal name, not a silent exit 1', () => {
      const r = run(applyBlock, { FAKE_BEHAVIOR: 'kill-child' }, { tls: false });
      expect(r.code).toBe(4);
      expect(r.err).toContain('SIGKILL');
      expect(r.err).toContain('nothing was written');
    });
  });

  describe('P4: CountTool is the ungated control', () => {
    it.each([
      ['scope', ['--scope', 'a:b']],
      ['actsub', ['--agent', 'x']],
      ['block', []],
    ])('%s: --tool count (or CountTool) is refused with exit 2 and no call, and says why', (shape, extra) => {
      for (const t of ['count', 'CountTool']) {
        const r = run(['--shape', shape, '--tool', t, ...extra]);
        expect(r.code).toBe(2);
        expect(r.err).toContain('refused:');
        expect(r.err).toContain('control');
        expect(r.err).toContain('--allow-control-tool');
        expect(r.calls).toEqual([]);
      }
    });

    it('--allow-control-tool lets it through (dry run and apply)', () => {
      const dry = run(['--shape', 'block', '--tool', 'count', '--allow-control-tool']);
      expect(dry.code).toBe(0);
      expect(bodyOf(dry.out).ObjectMeta.Name).toBe('lab-pftoken-full-block-count');
      expect(run(['--shape', 'block', '--tool', 'count', '--allow-control-tool', '--apply', ...FAST]).code).toBe(0);
    });

    it('the other three tools never need the flag', () => {
      for (const t of ['list', 'search', 'health']) expect(run(['--shape', 'block', '--tool', t]).code).toBe(0);
    });
  });
});
