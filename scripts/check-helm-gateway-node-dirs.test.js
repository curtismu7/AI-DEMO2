'use strict';

// Two gateway releases with the same name, in different namespaces, shared one node's log directory, and gateway 1
// advertised a public name where nothing serves the mesh port (both found 2026-12-03). Needs `helm`: locally it skips
// without it; in CI (CI=true) it fails.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const AGENTLESS = path.resolve(__dirname, '..', 'pingone-privgateway-helm-main/agentless');
const CHART = path.join(AGENTLESS, 'agentless-mcpgw');
const OVERLAY = path.join(AGENTLESS, 'gateway1-lb.values.yaml');
const HELM = spawnSync('helm', ['version'], { stdio: 'ignore' }).status === 0;
const skip = HELM || process.env.CI ? false : 'helm not installed (this skips locally and fails in CI)';

function render(extra = []) {
  const r = spawnSync('helm', ['template', 'gw', CHART, '-n', 'x', '--set', 'hostname=h.example.com', '--set', 'namespace=x', ...extra], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const hostPaths = (out) => [...out.matchAll(/^\s+path: (\/var\/\S+procyon\S+)$/gm)].map((m) => m[1]);

test('without hostPathSuffix the node directories keep their old names', { skip }, () => {
  assert.deepEqual(hostPaths(render()), ['/var/log/procyon/agentless-mcpgw', '/var/lib/procyon/recordings/agentless-mcpgw']);
});

test('hostPathSuffix is appended to both the log and the recordings directory', { skip }, () => {
  assert.deepEqual(hostPaths(render(['--set', 'hostPathSuffix=-ns-b'])), ['/var/log/procyon/agentless-mcpgw-ns-b', '/var/lib/procyon/recordings/agentless-mcpgw-ns-b']);
});

test('the gateway 1 overlay uses its own directories and advertises a Service name that serves the mesh port', { skip }, () => {
  const out = render(['-f', OVERLAY]);
  assert.deepEqual(hostPaths(out), ['/var/log/procyon/agentless-mcpgw-ping-devops-curtismuir', '/var/lib/procyon/recordings/agentless-mcpgw-ping-devops-curtismuir']);
  assert.match(out, /"agentless-mcpgw\.ping-devops-curtismuir\.svc\.cluster\.local"/);
  assert.match(out, /- name: mesh\s+port: 8690\s+targetPort: 8690/);
});

// se-gateways.sh applies this overlay; `latest` or no tag would move the gateway to whatever was pushed last.
test('the gateway 1 overlay pins a version tag', () => {
  const tag = fs.readFileSync(OVERLAY, 'utf8').match(/^image:\n  tag: (v[\d.]+)$/m)?.[1];
  assert.ok(tag, 'gateway 1 overlay pins a version tag');
});
