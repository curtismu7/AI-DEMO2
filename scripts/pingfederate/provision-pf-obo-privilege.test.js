// Runs the real provision script against an in-memory PingFederate (fake fetch, git and vault).
// Nothing leaves the process. node --test scripts/pingfederate/provision-pf-obo-privilege.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, 'provision-pf-obo-privilege.js');
const HOST = 'https://mcpgw.ai-demo.ping-devops.com';
const DOOR = `${HOST}/lab-pftoken-full/mcp`;
const GW_DOOR = `${HOST}/lab-obo-pf/mcp`;
const BASE = 'https://pf.invalid/pf-admin-api/v1';

// Preloaded into the script's process: replaces everything it would reach outside.
const PRELOAD = `
const cp = require('node:child_process');
const fs = require('node:fs');
const store = JSON.parse(fs.readFileSync(process.env.FAKE_IN, 'utf8'));
const writes = [];
cp.execFileSync = (file, args) => {
    if (file === 'git') return '/nowhere/.git\\n';
    const [, command, name] = args;
    if (command === 'list') return store.vault.join('\\n');
    if (command === 'set') { store.vault.push(name); writes.push('vault ' + name); return ''; }
    if (command === 'get') return 'fake-value';
    throw new Error('unexpected command ' + file);
};
const realRead = fs.readFileSync;
fs.readFileSync = (file, ...rest) => (String(file).endsWith('demo_api_server/.env')
    ? 'VAULT_PASSWORD=fake' : realRead(file, ...rest));
globalThis.fetch = async (url, { method, body }) => {
    if (!url.startsWith(process.env.PF_BASE + '/')) throw new Error('unexpected host ' + url);
    let key = decodeURIComponent(url.slice(process.env.PF_BASE.length + 1));
    const reply = (status, json) => ({ ok: status < 400, status, json: async () => json });
    if (method === 'GET') return store.pf[key] ? reply(200, structuredClone(store.pf[key])) : reply(404, {});
    const sent = JSON.parse(body);
    if (method === 'POST') key = key + '/' + (sent.id || sent.clientId);
    store.pf[key] = sent;
    writes.push(method + ' ' + key);
    return reply(200, sent);
};
process.on('exit', () => fs.writeFileSync(process.env.FAKE_OUT, JSON.stringify({ ...store, writes })));
`;

const field = (name, value = '') => ({ name, value });
const freshPf = () => ({
    vault: [],
    pf: {
        'oauth/authServerSettings': { scopes: [] },
        'idp/tokenProcessors/aiDemoPfAccessSubjectProcessor': {
            configuration: { tables: [{ name: 'Allowed Issuers', rows: [] }, { name: 'Allowed Audiences', rows: [] }] },
        },
        'oauth/accessTokenManagers/aiDemoPfJwtAtm': {
            id: 'aiDemoPfJwtAtm',
            name: 'template',
            sequenceNumber: 1,
            attributeContract: { extendedAttributes: [{ name: 'scope' }] },
            configuration: {
                tables: [{ name: 'Certificates', rows: [] }],
                fields: ['Audience Claim Value', 'Issuer Claim Value', 'Use Centralized Signing Key',
                    'Active Signing Certificate Key ID', 'Publish Keys to the PingFederate JWKS Endpoint'].map((name) => field(name)),
            },
        },
    },
});

function run(store, { apply = true, env = {} } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-obo-test-'));
    const files = { preload: path.join(dir, 'preload.js'), in: path.join(dir, 'in.json'), out: path.join(dir, 'out.json') };
    fs.writeFileSync(files.preload, PRELOAD);
    fs.writeFileSync(files.in, JSON.stringify({ vault: store.vault, pf: store.pf }));
    const result = spawnSync(process.execPath, ['--require', files.preload, SCRIPT, ...(apply ? ['--apply'] : [])], {
        encoding: 'utf8',
        // A clean environment: no door override can leak in from the machine running the test.
        env: { PATH: process.env.PATH, PF_BASE: BASE, PINGFEDERATE_ADMIN_PASSWORD: 'fake', FAKE_IN: files.in, FAKE_OUT: files.out, ...env },
    });
    assert.equal(result.status, 0, result.stderr);
    const after = JSON.parse(fs.readFileSync(files.out, 'utf8'));
    fs.rmSync(dir, { recursive: true, force: true });
    return { ...after, log: result.stdout };
}

const atm = (state, id) => state.pf[`oauth/accessTokenManagers/${id}`];
const resourceUris = (state, id) => atm(state, id)?.selectionSettings?.resourceUris;
const audience = (state, id) => atm(state, id).configuration.fields.find((f) => f.name === 'Audience Claim Value').value;

test('a new routeCTestAtm is selectable by the door URL', () => {
    const state = run(freshPf());
    assert.deepEqual(resourceUris(state, 'routeCTestAtm'), [DOOR]);
});

test('a routeCTestAtm missing only its resource URI is repaired', () => {
    const broken = run(freshPf());
    delete atm(broken, 'routeCTestAtm').selectionSettings;

    const dry = run(broken, { apply: false });
    assert.match(dry.log, /ATM routeCTestAtm: WOULD apply/);
    assert.deepEqual(dry.writes, []);

    assert.deepEqual(resourceUris(run(broken), 'routeCTestAtm'), [DOOR]);
});

test('a resource URI for another door counts as missing', () => {
    const stale = run(freshPf());
    atm(stale, 'routeCTestAtm').selectionSettings = { resourceUris: [`${HOST}/pftoken/mcp`] };
    assert.deepEqual(resourceUris(run(stale), 'routeCTestAtm'), [DOOR]);
});

test('the default doors are the current names', () => {
    const state = run(freshPf());
    assert.equal(audience(state, 'routeCTestAtm'), DOOR);
    assert.equal(audience(state, 'testoboAgentAtm'), GW_DOOR);
    assert.deepEqual(resourceUris(state, 'testoboAgentAtm'), [GW_DOOR]);
    assert.equal(state.pf['idp/spConnections/aiDemoPfPrivilegeOboSp'].entityId, DOOR);
});

test('the door env vars still override the defaults', () => {
    const state = run(freshPf(), { env: { PF_TOKEN_DEMO_DOOR_URL: `${HOST}/a/mcp`, PF_GW_OBO_DOOR_URL: `${HOST}/b/mcp` } });
    assert.deepEqual(resourceUris(state, 'routeCTestAtm'), [`${HOST}/a/mcp`]);
    assert.deepEqual(resourceUris(state, 'testoboAgentAtm'), [`${HOST}/b/mcp`]);
});

test('a dry run writes nothing and a second apply changes nothing', () => {
    assert.deepEqual(run(freshPf(), { apply: false }).writes, []);
    const again = run(run(freshPf()));
    assert.deepEqual(again.writes, []);
});

test('the gateway OBO policy also accepts an actor token, and act names it', () => {
    const old = run(freshPf());
    const key = 'oauth/tokenExchange/processor/policies/aiDemoPfGwOboPolicy';
    // A PingFederate provisioned before actor support: subject-only mapping.
    old.pf[key].processorMappings = old.pf[key].processorMappings.filter((m) => !m.actorTokenType);
    const state = run(old);
    const [plain, withActor] = state.pf[key].processorMappings;
    assert.equal(plain.actorTokenType, undefined);
    assert.equal(withActor.actorTokenType, 'urn:ietf:params:oauth:token-type:access_token');
    assert.equal(withActor.actorTokenProcessor.id, 'aiDemoPfAccessSubjectProcessor');
    assert.deepEqual(withActor.attributeContractFulfillment.actor, { source: { type: 'ACTOR_TOKEN' }, value: 'sub' });
    assert.equal(state.pf[key].actorTokenRequired, false);
    const mapping = Object.entries(state.pf).find(([k]) => k.startsWith('oauth/accessTokenMappings/') && k.includes('aiDemoPfGwOboPolicy'))[1];
    assert.match(mapping.attributeContractFulfillment.act.value, /tepp\.actor/);
});
