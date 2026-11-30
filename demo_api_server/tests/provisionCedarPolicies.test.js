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

function run(args, env = {}, { fake = true } = {}) {
  const r = spawnSync(process.execPath, [...(fake ? ['--import', FAKE] : []), SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 30000,
    env: { PATH: process.env.PATH, NODE_TLS_REJECT_UNAUTHORIZED: '0', ...env },
  });
  return { code: r.status, out: r.stdout, err: r.stderr, all: `${r.stdout}\n${r.stderr}`, calls: r.stderr.split('\n').filter((l) => l.startsWith('FAKE ')) };
}

const FAST = ['--poll-interval', '0.05', '--poll-ceiling', '0.3'];
const bodyOf = (out) => JSON.parse(out.slice(out.indexOf('\n{\n'), out.indexOf('\n}\n') + 2));

describe('provision-cedar-policies.mjs dry run (default)', () => {
  it.each([
    ['scope', ['--tool', 'SearchIndexTool', '--scope', 'opensearch:search'], 'lab-pftoken-full-scope-search',
      ['@reason("SearchIndexTool needs the opensearch:search scope in the agent\'s token")',
        'forbid (principal, action == Action::"mcp:Invoke", resource == Tool::"SearchIndexTool")',
        'when   { context.app == "lab-pftoken-full" }',
        'unless { context has token && context.token.scopes.contains("opensearch:search") };']],
    ['actsub', ['--tool', 'CountTool', '--agent', 'pf-route-c-test'], 'lab-pftoken-full-actsub-count',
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
    const r = run(['--shape', 'block', '--tool', 'count', '--door', 'lab-other-door']);
    expect(r.code).toBe(0);
    expect(bodyOf(r.out).ObjectMeta.Name).toBe('lab-other-door-block-count');
    expect(r.out).toContain('context.app == "lab-other-door"');
  });

  it('never prints a credential even when one is in the environment', () => {
    const r = run(['--shape', 'block', '--tool', 'count'], { PROCYON_API_KEY: KEY, PROCYON_API_SECRET: SECRET });
    expect(r.all).not.toContain(KEY);
    expect(r.all).not.toContain(SECRET);
    expect(r.calls).toEqual([]);
  });

  it('says the hold is made elsewhere', () => {
    expect(run(['--shape', 'block', '--tool', 'count']).out).toContain('create-hitl-banking-door.py');
  });
});

describe('provision-cedar-policies.mjs refusals (exit 1, no call)', () => {
  it.each([
    ['no shape', []],
    ['the hold shape', ['--shape', 'hold', '--tool', 'count']],
    ['no tool', ['--shape', 'block']],
    ['a write tool', ['--shape', 'block', '--tool', 'transfer_funds']],
    ['scope without --scope', ['--shape', 'scope', '--tool', 'count']],
    ['actsub without --agent', ['--shape', 'actsub', '--tool', 'count']],
    ['--agent on a scope shape', ['--shape', 'scope', '--tool', 'count', '--scope', 'a:b', '--agent', 'x']],
    ['--scope on a block shape', ['--shape', 'block', '--tool', 'count', '--scope', 'a:b']],
    ['a quote in the agent', ['--shape', 'actsub', '--tool', 'count', '--agent', 'x") || true //']],
    ['a quote in the scope', ['--shape', 'scope', '--tool', 'count', '--scope', 'a"b']],
    ['an uppercase door', ['--shape', 'block', '--tool', 'count', '--door', 'Lab_Door']],
    ['a bad state', ['--shape', 'block', '--tool', 'count', '--state', 'Enforced']],
    ['an unknown flag', ['--shape', 'block', '--tool', 'count', '--delete']],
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
    const r = run(['--shape', 'block', '--tool', 'count', '--apply'], { PROCYON_URL: 'https://example.com' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('not the local console');
    expect(r.calls).toEqual([]);
  });

  it('has no delete mode: no DELETE request exists in the script', () => {
    expect(require('fs').readFileSync(SCRIPT, 'utf8')).not.toMatch(/['"`]DELETE['"`]/);
  });
});

describe('provision-cedar-policies.mjs --apply against the in-process fake console', () => {
  const base = ['--shape', 'actsub', '--tool', 'count', '--agent', 'pf-route-c-test', '--apply', ...FAST];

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
    const dry = run(['--shape', 'actsub', '--tool', 'count', '--agent', 'pf-route-c-test']);
    const same = bodyOf(dry.out);
    const unchanged = run(base, { FAKE_EXISTING: JSON.stringify(same) });
    expect(unchanged.out).toContain('unchanged');
    expect(unchanged.calls.some((c) => /POST|PUT/.test(c))).toBe(false);

    const other = run(base, { FAKE_EXISTING: JSON.stringify({ ...same, State: 'Active', Spec: { ...same.Spec, Cedar: 'old' } }) });
    expect(other.code).toBe(0);
    expect(other.out).toContain('exists: lab-pftoken-full-actsub-count (State Active); updating it to State Candidate');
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
    const r = run(['--list', '--door', 'lab-pftoken-full'], { FAKE_EXISTING: JSON.stringify(bodyOf(dry.out)) });
    expect(r.code).toBe(0);
    expect(r.calls.every((c) => c.startsWith('FAKE GET '))).toBe(true);
    expect(r.out).toContain('read-only');
    expect(r.out).toContain('lab-pftoken-full-block-list | State: Candidate');
    const none = run(['--list', '--door', 'lab-banking-hitl'], { FAKE_EXISTING: JSON.stringify(bodyOf(dry.out)) });
    expect(none.out).toContain('0 AI policies');
  });
});
