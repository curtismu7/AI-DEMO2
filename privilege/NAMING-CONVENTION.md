# Privilege Naming Convention (Agentic Apps, Agent Keys, Policies)

**Purpose:** every agent that creates, renames or cleans up objects in the PingOne Privilege
tenant (local console `https://local.procyon.ai:8643`, tenant `5bfb4e12-8d71-4b81-8ef8-940b91728c05` from 2026-11-24; was `ea040334-d50b-4ded-8d98-4d5cd14dbd4d`)
follows this pattern. Established 2026-11-23 in the great tenant cleanup (PR curtismu7/AI-DEMO2#3686);
this file is the rulebook going forward.

**How to read this as an agent:** before you POST an `applications`, `agentaccesskeys` or
`pacpolicys` object, derive its name from §1. If the name you want doesn't fit any family,
§5 is the escape hatch — do not invent a new shape silently.

---

## 0. This is a standard (binding, all future development)

- **Who and where.** Every agent and every person, in every repo (AI-DEMO2, AI-DEMO-Standalone, all `*-LAB` repos, the rebuild runbooks), whenever a
  Privilege app, agent key, policy or gateway is created, renamed or removed. Pick the name from §1-§3 and §8 before you create anything.
- **It changes with the apps.** If your change adds a system word (§1), a family (§5 and `FAMILIES` in `apply-tag-schema.mjs`), a rename (the `APPS` / `KEYS`
  tables in `cleanup-rename-apps.mjs`) or a gateway, **edit this file in the same PR** and add a dated line to the change log (§9). A PR that adds or renames
  objects without touching this file is incomplete.
- **How it is enforced.** `demo_api_server/tests/privilegeNamingConvention.test.js` fails when: a name declared in `cleanup-rename-apps.mjs` breaks the grammar
  or fits no family (the static form of `orphan 0`); a `tag-map-*` family exists in the script but not in §5, or the reverse; the system words in §1 are not
  the ones the grammar accepts; or this file lost its change log or stopped being linked from `CLAUDE.md`. On the live tenant, `apply-tag-schema.mjs` must report `orphan 0`.
- **Exceptions are written down.** Unprefixed production-plumbing names stay as they are until the owner says otherwise (§1). Any other exception gets a line in §9
  with the reason, or it is a defect.

---

## 1. The name grammar

```
<prefix>-<system>-<variant>
```

| Part | Values | Meaning |
|---|---|---|
| `prefix` | `lab-` \| `demo-` \| nothing | `lab-` = test/standalone-lab object, disposable. `demo-` = customer-facing demo object, treated as semi-permanent. No prefix = production demo plumbing (AI-DEMO2 core), never renamed without an owner go. |
| `system` | `banking`, `agg`, `opensearch`, `obo`, `pftoken`, `a2a`, `meridian`, `muse`, `hostile`, `infra`, `aicontrol`, `recognize` | which backend/system the door fronts |
| `variant` | `full`, `limited`, `blocked`, or a feature word (`hitl`, `governed`, `worker`) | what makes this object different from its siblings |

Examples: `lab-banking-full`, `lab-banking-limited`, `lab-banking-blocked`,
`lab-agg-limited`, `lab-pftoken-key`, `demo-banking-full` (a future customer-facing triple).

The `aicontrol` system fronts the banking MCP backend like `lab-banking-*`, for ai-control-LAB.
Spec D5 declares `lab-aicontrol-full`, `lab-aicontrol-limited`, `lab-aicontrol-blocked`,
`lab-aicontrol-key`, `lab-aicontrol-federated-key`, `lab-aicontrol-full-permit`,
`lab-aicontrol-limited-permit`, `lab-aicontrol-key-grant` and `lab-aicontrol-federated-key-grant`. The federated key's custodian
is a `NonHumanIdentity` and it has no `VirtualKey` (§4). The owner creates these objects;
no `-blocked` permit exists, following §2.

Recognize's face-approval lab declares `lab-recognize-full`, `lab-recognize-limited`, `lab-recognize-blocked`,
the role-scoped caller key `lab-recognize-full-key`, permits `lab-recognize-full-permit` and
`lab-recognize-limited-permit`, and grant `lab-recognize-full-key-grant`. These names are reserved for optional
Real routing in recognize-LAB; no tenant object or credential has been created by this declaration. A live dispatch
still requires the lab's local policy and face approval, and `-blocked` has no permit, following §2.

**AI policies** (Cedar objects such as a human-in-the-loop hold): `<prefix>-<system>-<variant>-<what>`, with `<what>` = `hold`, `expiry` or `purpose` (one per door, no tool word), named after the door's family, for example `lab-banking-hitl-hold`, `lab-banking-hitl-expiry`, `lab-opensearch-hitl-hold`, `lab-banking-full-purpose`. The Cedar rule keeps matching the **door** name in `context.app`, so renaming the policy never touches the door. The tag map does not cover AI policies (`apply-tag-schema.mjs` tags apps, keys and PAC policies), so `orphan 0` does not check them; this line is the only guard. A missing hold fails open (the call goes through), so check the held call after any change.

**Cedar gate policies** (added 2026-11-29 for the cedar-in-privilege lab's Real mode): `<door>-<what>-<tool word>`, one policy per door, kind and tool, where `<door>` is the full door name with its variant (`lab-pftoken-full`).
The grammar above only had `<door>-<what>` for `hold` and `expiry`; the trailing tool word is the extension, because two gates of one kind on one door (CountTool and ListIndexTool, both act.sub) would otherwise need the same name.

| `<what>` | Cedar it holds | Made by |
|---|---|---|
| `hold`, `expiry` | the human-in-the-loop hold and its expiry (no tool word: one per door) | `create-hitl-banking-door.py` (hold) |
| `scope` | refuse the tool unless `context.token.scopes` contains the scope (`PF-TOKEN-EXCHANGE-PASS-AGENT-TOKEN.md` part I) | `provision-cedar-policies.mjs --shape scope` |
| `actsub` | refuse the tool unless `context.token.claims["act.sub"]` contains the agent (`PF-CLAIMS-IN-CEDAR-POLICIES.md`) | `provision-cedar-policies.mjs --shape actsub` |
| `block` | refuse the tool for every caller of the door (`forbid` with no `unless`) | `provision-cedar-policies.mjs --shape block` |
| `purpose` | refuse any call on the door from a key that declared a purpose (`PurposeProfile`) when the call is outside it: `forbid (principal, action == Action::"mcp:Invoke", resource is Tool) when { context.app == "<door>" && context.purpose.declared && !context.purpose.conforms }` (`resource is Tool` is required: without it the console compiler warns that the forbid also covers the handshake and `tools/list`). No tool word: one per door, it covers every tool. Keys with no purpose are never refused by it | AI-DEMO-Standalone `docs/privilege-env-rebuild/scripts/step21_purpose_intent.py` (spec `docs/specs/2026-12-07-privilege-purpose-intent.md`; both on AI-DEMO-Standalone PR #1096 until it merges) |
| `claim` | RESERVED for a named custom claim, the user in `sub` or a list claim such as `groups`; no script makes it yet, because how a real door reads those is not measured | nothing yet |

| Tool word | Tool |
|---|---|
| `count` | `CountTool` |
| `list` | `ListIndexTool` |
| `search` | `SearchIndexTool` |
| `health` | `ClusterHealthTool` |

The four tools are the lab door's read-only ones; a fifth tool word needs a row here and in `TOOLS` in `provision-cedar-policies.mjs` (the drift test reads both).
**A door with a `purpose` gate carries no per-tool gate, and the reverse**: the purpose gate covers every tool, so `provision-cedar-policies.mjs --apply` refuses (exit 2) any gate on a door that has `<door>-purpose`, and step21 refuses to add a purpose gate to a door that has a per-tool gate. Whether a key whose `PurposeProfile.Targets` is empty conforms for every tool is UNVERIFIED: measure it with the gate as a Candidate before it goes Active (spec acceptance criterion 5). **One gate kind per tool per door, so a refusal is unambiguous.** The default tool per kind is `scope` on `SearchIndexTool`, `actsub` on `ListIndexTool` and `block` on `ClusterHealthTool`; `CountTool` carries no gate and is the served control. `provision-cedar-policies.mjs --apply` refuses (exit 2) to put a second kind on a tool that already has one on the same door; the same kind again is an update. "Layered" (several gates on one tool) is therefore not made by the script.
The door's grant must permit each of the four tools, or a refusal would come from the grant, not the policy (UNVERIFIED that the grant permits `ClusterHealthTool`).
Examples: `lab-pftoken-full-scope-search`, `lab-pftoken-full-actsub-list`, `lab-pftoken-full-block-health`. The older console-made names `pftoken-scope-search`, `pftoken-actsub-allow` and `pftoken-actsub-deny` (and the first script's default `act-sub-<app>-<tool>`) predate this rule; they are historical, not renamed here.
The door in `context.app` stays the door's own name, so a policy only ever applies to its door. A gate's State is `Candidate` (stored, not enforced) until the owner runs the script with `--state Active`; there is no scripted delete (see `PRIVILEGE-CEDAR-REAL-MODE-POLICIES.md`).

## 2. The two-versions rule (allow-all + half-tools)

Every demo/test **door trio** comes in three variants — this is the standing pattern:

| Suffix | Tools policy | Policy object |
|---|---|---|
| `-full` | ALL tools (`[".*"]` in the grant's tool Capabilities) | `<app>-permit`, issued to demoAdmin, demouser, aidemo |
| `-limited` | the 7 read-only tools: `list_entitlements`, `who_has_role`, `get_access_grants`, `get_portfolio_summary`, `get_investment_accounts`, `get_investment_balance`, `get_investment_transactions` | `<app>-permit` with that tool list |
| `-blocked` | NO policy at all (no policy = deny all) | none — that is the point |

Key-bound grants follow the same split: `<key>-grant` for `-full`/`-limited`, nothing for `-blocked`.

## 3. Agent keys

```
lab-<system>-key            # unconstrained caller for the -full door
lab-<system>-<role>-key     # role-scoped: lab-agg-delegate-key, lab-agg-guest-key
```

- `lab-banking-purpose-key` (2026-12-07) is the purpose demo key: its grant `lab-banking-purpose-key-grant` allows every tool on `lab-banking-full`, but its declared purpose covers only the 7 read-only tools, so the `lab-banking-full-purpose` gate (§1) refuses `transfer_funds` from it. It is not a door-trio key; `lab-banking-full-key`'s grant keeps all tools, and its own purpose (empty `Targets`) is meant to cover every tool, which is UNVERIFIED until measured with the gate as a Candidate (§1).

- An MCP key must have `Spec.Scopes = { Elems: ["mcp"] }` and **no** `Provider` field.
  A key with `Provider: anthropic` / scopes `["llm"]` is an LLM-proxy key — never clone one
  to serve as a door key (the API 400s).
- LLM proxy keys keep provider names: `anthropic`, `openai`, `ollama`, `pgc-agent-llm`.
- A lab-owned LLM key that exists to exercise one gateway feature is `lab-<feature>-llm-key`, so it is not mistaken for the shared provider keys: `lab-semantic-cache-llm-key` (the semantic cache of privilege-semantic-cache-LAB, 2026-12-01; setup in `SEMANTIC-CACHE-SETUP.md`). Its lab `.env` setting is `PSC_LLM_VIRTUAL_KEY`. `lab-model-fallback-llm-key` (model fallback of privilege-model-fallback-LAB, 2026-12-05; setup in `MODEL-FALLBACK-SETUP.md`); its lab `.env` setting is `PMF_LLM_VIRTUAL_KEY`. `lab-model-armor-llm-key` (the Real lane of privilege-model-armor-LAB; its lab `.env` setting is `PMA_LLM_VIRTUAL_KEY`). A lab with more than one LLM key adds a role before `-key`, as for agent keys: airguard-LAB uses `lab-meridian-llm-key` (normal limits), `lab-meridian-llm-limited-key` (the capped key) and `lab-meridian-llm-guarded-key` (AI Guard blocks prompt injection); setup in that lab's `scripts/owner/llm-keys-setup.md`. `lab-polaris-llm-key` (2026-12-06) is an OpenAI-Compatible (Custom) key whose CustomUpstream is the `polaris-bridge` gateway sidecar (`http://localhost:8087`), so lab chat agents reach Polaris models in OpenAI format; spec `docs/superpowers/specs/2026-12-06-polaris-openai-bridge.md`. The A2A lab's two agents each have their own Polaris key, so the per-agent cost split stays: `lab-a2a-llm-main-key` and `lab-a2a-llm-worker-key` (2026-12-07; same upstream and models as `lab-polaris-llm-key`; lab settings `MAIN_AGENT_LLAMACPP_KEY` / `WORKER_AGENT_LLAMACPP_KEY` with the llamacpp provider). Its "injection gets through, then blocked" scenario adds two llm-only keys on the `llama.cpp` custom lane (2026-12-07): `lab-a2a-llm-unguarded-key` (AI Guard off on purpose; lab setting `MAIN_AGENT_LLAMACPP_KEY_UNGUARDED`) and `lab-a2a-llm-guarded-key` (the `llama.cpp` guardrail copied; lab setting `MAIN_AGENT_LLAMACPP_KEY_GUARDED`; the only key the lab's live toggle may change, and only `AIGuardConfig.Enabled`, which the lab turns back on after 120 s, at start-up and at shutdown; its `Webhook.Roles` are `user_prompt` and `tool_result`, see `AGENTLESS-CONFIGURATION.md`); spec `docs/specs/2026-12-07-injection-through-then-blocked.md` in that lab.
- Key names are referenced as `PGC_GW_KEY_<NAME_UPPER_SNAKE>` in lab `.env` files
  (`lab-banking-full` → `PGC_GW_KEY_LAB_BANKING_FULL`). The lab resolves that mapping
  dynamically; keep the two in sync.

## 4. The rename procedure (names are immutable)

Never PUT a new name onto an existing object. Rename = **backup → create new → migrate → delete old**:

1. **Backup** every touched object: `GET <collection>/default/<name>` → save full JSON to
   `/tmp/priv-cleanup/` (or the session scratchpad). This is the restore path.
2. **Dry run** first: the reference script `privilege/scripts/cleanup-rename-apps.mjs`
   prints `would create ...` with no `--apply`. Copy its structure for new renames.
3. **Create** the new object from the backup of the old one (strip
   `UUID/CreatedAt/UpdatedAt/RevisionID`, replace the name in `ObjectMeta.Name`,
   `ObjectMeta.ID` = base64(`{tenant}@@@default@@@{name}`), and in every
   `*.applications.procyon.ai` URL).
 4. **Migrate consumers** (`.env` files, lab code, docs, tests) to the new names **before**
    deleting the old object, and restart the consuming lab. **Include cluster Secrets**:
    a lab served from k8s reads its key from a Secret (e.g. the A2A lab's
    `workeragentdemo2` door reads `WORKER_AGENT_KEY` from Secret
    `privilege-a2a-demo-pingid`, namespace `ping-devops-cmuir`) — patch the Secret and
    roll the Deployment (`kubectl set env … RELOAD=<ts>`), or the door keeps
    authenticating with the deleted old key and the hop 401s after the rename.
5. **Delete** the old object — and any old policies/grants that named it.
6. **Re-run** `node privilege/scripts/apply-tag-schema.mjs --tenant <T> --key ... --secret ...`
   and require `orphan 0`. Add/extend a `tag-map-*` family in that script if the new name
   matches none.

### Traps learned 2026-11-23 (do not rediscover these)
- A key and its grant share a **custodian identity**: creating a second key for the same
  identity while the old one still exists → 409 "a token cannot select between two keys
  sharing one identity". Delete the old key first.
- Cloning an LLM-shaped key into an MCP role → 400. Rebuild from a known-good MCP key template.
- Policy propagation to the gateway takes **~4 minutes**; don't judge a rename broken before that.
- `McpAppConfig.EntryPath` does not recompute on PUT; a fresh create sets it right.
- A POST that already exists → 500 (app) or 409 (key), not a friendly duplicate error.
  Make scripts idempotent: skip create when the new name is already present.
- A door that accepts **PingFederate tokens** has its name in more places than Privilege. Renaming `pftoken` and deleting `testobo` on 2026-11-23 left every token
  minted for the old URLs useless (gateway `token_not_found`, PingFederate `invalid_target`). **Re-hit 2026-11-26:** the Cedar labs' central credentials
  (`~/Development/.ping-labs/pf-route-c.env`) still carried the old `/pftoken/mcp` door URL three days later, and the probe got `403 refused-at-grant` on every
  call — the audience in the minted token named `lab-pftoken-full/mcp`, which is the tell. When you rename or recreate such a door, move the door URL in all of:
  the console identity's audience (`PFtoken`, `PFtoken-testobo`), the PingFederate access token manager's Audience Claim Value **and** Resource URI (`routeCTestAtm`,
  `testoboAgentAtm`; a request's `resource=` picks the manager by it), the door defaults in `scripts/pingfederate/provision-pf-obo-privilege.js` and
  `demo_api_server/routes/pfTokenPrivilegeDemo.js`, `MCP_RESOURCE_SERVER_RESOURCE_URI` in `k8s/02-configmap.yaml`, the token-exchange SP connection's entity ID and resource URI (`aiDemoPfPrivilegeOboSp`), the token processor's Allowed Audiences
  (`aiDemoPfAccessSubjectProcessor`), and the lab's door URL. Then confirm a live call: 200 with a real token, 401 with a made-up one.
- Console-made policies (the generated `<Name>River-<hex>` ones, issued to an identity) hold their rules by app and key **name**, and a rename or delete leaves them
  pointing at nothing: the gateway then logs `policy <River…> has no rule matching this application and principal` and the door answers 403 even though the token is
  accepted. After a rename, list every policy and repoint those rules (`KarunRiver` for `PFtoken`, `StillwaterRiver` for `PFtoken-testobo`). A key-bound grant written
  before a key was deleted and recreated also stays stale; recreate it after the key.
- An `obo` door's **client secret is write-only**: a copy made from a backup has no secret, and the gateway's own exchange fails with `invalid_client` (door answers 502).
  Re-enter it in the console (for the PingFederate client `privilege-gw-obo` the secret is `PF_GW_OBO_CLIENT_SECRET` in the **repo's encrypted vault** —
  `AI-DEMO2/secrets.vault`, unlocked by `VAULT_PASSWORD` in `demo_api_server/.env`, read with `node demo_api_server/scripts/vault.js get PF_GW_OBO_CLIENT_SECRET`;
  NOT a Bitwarden item) after every recreate.
- A key that authenticates by an identity's token must have the **identity as its custodian** (`CustodianRef` kind `NonHumanIdentity`) and no `VirtualKey`; a stored
  virtual key cannot be cleared by PUT, so a key built from a user-custodian template has to be deleted and recreated under the same name. `lab-pftoken-key` and
  `lab-obo-pf-key` are bound to `PFtoken` and `PFtoken-testobo` this way.

## 5. Families and the tag map

Every object must match exactly one `tag-map-*` family regex in
`privilege/scripts/apply-tag-schema.mjs`. Current families (keep this table in sync when you edit the script):

| Family | Matches | Tags |
|---|---|---|
| `tag-map-banking` | `banking-mcp`, `banking-openapi`, `lab-banking-*` | banking-transfers / governed |
| `tag-map-aicontrol`, `tag-map-key-aicontrol`, `tag-map-pol-aicontrol` | `lab-aicontrol-*` doors, caller keys, permits and grants | banking-transfers / governed |
| `tag-map-recognize`, `tag-map-key-recognize`, `tag-map-pol-recognize` | `lab-recognize-*` doors, `lab-recognize-full-key`, permits and its grant | recognize-approval / governed |
| `tag-map-aggregate` | `aggregate*`, `lab-agg-*` | multi-server-aggregate / governed |
| `tag-map-opensearch` | `opensearch(-hitl2?)` | access-review-search / governed |
| `tag-map-hostile` | `hostile-*`, `libre` | hostile-redteam / **hostile** |
| `tag-map-a2a` | `worker-agent`, `langchain-midagent`, `refused-agent`, `a2a-mcp-tools`, `workeragentdemo2`, `aws-agent-*` | a2a-agent-chain / governed |
| `tag-map-infra` | `agent-gateway`, `pingone-admin-local` | gateway-infra / governed |
| `tag-map-idjag` | `obo-*`, `pftoken*`, `lab-obo-*`, `lab-pftoken-*` | id-jag-test / **sandbox** |
| `tag-map-meridian` | `meridian-*` | payments-demo / governed |
| `tag-map-muse` | `muse-*` | content-demo / governed |
| key families | `*-key`, provider names, `priv-log-agent`… | inherit their app family |
| policy families | `<app>-permit`, `<key>-grant`, River principals | inherit their app family |

Every `tag-map-*` family currently in the script (the drift test keeps this list identical to the script; add a name here in the same edit as the script):
`tag-map-banking`, `tag-map-aicontrol`, `tag-map-aggregate`, `tag-map-opensearch`, `tag-map-hostile`, `tag-map-a2a`, `tag-map-catalog`, `tag-map-infra`, `tag-map-idjag`,
`tag-map-meridian`, `tag-map-muse`, `tag-map-key-aggregate`, `tag-map-key-a2a`, `tag-map-key-lab-banking`, `tag-map-key-llm`, `tag-map-key-logging`,
`tag-map-key-idjag`, `tag-map-key-obs`, `tag-map-pol-lab-banking`, `tag-map-pol-aicontrol`, `tag-map-pol-recognize`, `tag-map-key-recognize`, `tag-map-pol-lab-idjag`, `tag-map-pol-river`, `tag-map-pol-opensearch`,
`tag-map-pol-aggregate`, `tag-map-pol-a2a`, `tag-map-scratch`, `tag-map-key-spiffe`, `tag-map-pol-spiffe`, `tag-map-key-hitl`, `tag-map-pol-hitl`, `tag-map-banking-hitl`, `tag-map-pol-banking-hitl`, `tag-map-key-aicontrol`, `tag-map-recognize`.

AI policies are not tagged and match no `tag-map-*` family (`apply-tag-schema.mjs` tags apps, keys and PAC policies), so the Cedar gate names in §1 add **no** family and no regex; the drift test checks their words against `provision-cedar-policies.mjs` instead.

Adding a family: edit `FAMILIES` in the script, follow the existing comment style
("Edit HERE when apps are added or renamed"), then re-run and require `orphan 0`.

## 6. Verification before you call it done

- [ ] Dry run printed the expected create plan.
- [ ] All new objects answer (app POST 200, key has a `VirtualKey`, grant exists).
- [ ] Live call through the gateway: `-full` 200, `-limited` tools/list = the 7 tools, `-blocked` 403.
- [ ] Old objects and old policies deleted; listing counts match the plan.
- [ ] `apply-tag-schema.mjs` → `orphan 0`.
- [ ] Consuming labs' tests pass after the rename (e.g. `privilege-gateway-client-LAB`:
      server `npm test`, web `npx vitest run`), and the lab was restarted to pick up new `.env` values.
- [ ] Browser check of the affected lab through the lab proxy (not curl only).
- [ ] Docs/READMEs that name the objects updated; historical capture data left as-is.

## 7. Reference implementation

`privilege/scripts/cleanup-rename-apps.mjs` (this repo) implements the whole pattern for the
2026-11-23 cleanup: APPS + KEYS tables at the top are declarative; the rest is generic.
Copy it, edit the two tables, dry-run, apply.

## 8. Gateways (decided 2026-11-23)

Gateway names never contain a PingOne environment name, because the environment behind a gateway changes. Scheme: **`mcpgw-<where>-<role><n>`**.

| Part | Values |
|---|---|
| `where` | `cm` = Kubernetes namespace `ping-devops-cmuir`, `ct` = `ping-devops-curtismuir`, `local` = the owner's Mac |
| `role` | `lb` front door, `pool` behind the load balancer and takes traffic, `spare` running but parked, `dev` development/demo outside the pool, `retired` old-tenant gateway scaled to 0 |

Every Deployment carries the labels `ping.demo/gateway`, `ping.demo/where`, `ping.demo/role` and the annotation `ping.demo/purpose`. List them with
`kubectl get deploy -A -l ping.demo/gateway`. The cluster ID in the console stays `ai-demo-cmuir` for every node of a tenant (it cannot change after registration);
nodes are told apart by the names above. The per-gateway table (host, HAProxy backend, image) is kept in the rebuild runbook's `GATEWAY-INVENTORY.md`.
HAProxy backend names are the gateway names too (`loadBalancer.ownName` and `peers[].name` in `gateway1-lb.values.yaml`): `mcpgw-ct-retired1` (own, parked),
`mcpgw-cm-pool1`, `mcpgw-cm-spare1` (parked), `mcpgw-ct-pool2`. The names are written into the HAProxy config and into the OAuth callback strip, so they may only use
letters, digits, `-` and `_`, start with a letter or digit, be at least 6 characters and unique, and keep their order when renamed (it sets the consistent-hash positions); the chart refuses anything else. Since PR
`chart/haproxy-backend-names` the strip is built from the configured names (old names go in `loadBalancer.legacyNodeNames` so logins in flight still complete; `gateway-<n>` tags are always stripped). The live cluster still runs the old
names until the owner applies the overlay (`helm upgrade --reuse-values -f gateway1-lb.values.yaml`, dry-run first); then `gateway-pingid-1/2/3` and `gateway-old-1` are gone.

## 9. Change log (add a line whenever the names, families or rules change)

| Date | Change | Why |
|---|---|---|
| 2026-12-10 | recognize-LAB optional Privilege objects declared before they exist: system word `recognize`, door trio `lab-recognize-full` / `-limited` / `-blocked`, role-scoped key `lab-recognize-full-key`, permits `lab-recognize-full-permit` / `lab-recognize-limited-permit` and grant `lab-recognize-full-key-grant`. Added `tag-map-recognize`, `tag-map-key-recognize` and `tag-map-pol-recognize` and a static coverage test; no tenant object, credential or gateway change. Owner creates any live objects, then runs the read-only gateway policy check and tag schema requiring `orphan 0`. | Optional Real MCP dispatch must follow local policy and a valid face approval; the naming and response boundaries were built and stub-tested in recognize-LAB. |
| 2026-11-23 | Rulebook created: grammar, full/limited/blocked trio, key rules, rename procedure, families (PRs #3686, #3687) | Tenant cleanup after the Pingid-privilege rebuild |
| 2026-11-23 | Made binding for all repos and agents (§0); drift test added; §8 gateway scheme added; full family list recorded in §5 | Owner request: one naming standard, kept current as apps change |
| 2026-11-23 | HAProxy backends take the gateway names (chart: callback strip built from the configured node names; overlay updated to `mcpgw-cm-pool1`, `mcpgw-cm-spare1`, `mcpgw-ct-pool2`, `mcpgw-ct-retired1`); not yet applied to the cluster | Gateway naming scheme decided earlier the same day; the fixed `gateway-<n>` regex was the only blocker |
| 2026-11-23 | `lab-obo-pf` (door), `lab-obo-pf-permit`, `lab-obo-pf-key`, `lab-obo-pf-key-grant` added for the PingFederate on-behalf-of lab (system `obo`, variant `pf`, a feature word); `lab-pftoken-key` rebuilt with the identity `PFtoken` as custodian; new traps (PingFederate-side audiences, River policies, write-only OBO secret) | The cleanup renamed `pftoken` and deleted `testobo`, which broke the live OBO lab; recreated under this convention |
| 2026-11-24 | Tenant changed to `5bfb4e12-8d71-4b81-8ef8-940b91728c05` ("Pingid_Privillege"); names and rules unchanged. Objects are replayed under these names during the move | Owner moved Privilege to a new console-made environment; `ea040334` is retired after the move |
| 2026-11-25 | A2A lab keys renamed on the new tenant: `main-agent` → `lab-a2a-main-key`, `worker-agent` → `lab-a2a-worker-key`; grant `MainAgentA2aMcpTools` recreated as `lab-a2a-main-key-grant`; River policies `BeniRiver-334766334b4b` and `WisconsinRiver-717544326454` repointed in place; `tag-map-key-a2a` / `tag-map-pol-a2a` regexes updated, and `lab-hitl-mfa*` folded into the HITL families (script §5). Lab `.env` (`privilege-a2a-anthropic-demo-LAB`) migrated to the fresh key values | Bring the A2A lab's keys into the naming standard (rename procedure §4) |
| 2026-11-26 | §4 step 4 extended: consumers include k8s Secrets — a door served from the cluster (e.g. `workeragentdemo2` ← Secret `privilege-a2a-demo-pingid`) keeps using the deleted old key until the Secret is patched and the Deployment rolled | Renaming `main-agent`/`worker-agent` to `lab-a2a-main-key`/`lab-a2a-worker-key` left the cluster Secret stale; the A2A hop 401'd until it was patched |
| 2026-11-26 | No rename. `pftoken`→`lab-pftoken-full` (2026-11-23) was still missing from the Cedar labs' central PF credentials and the probe got 403-at-grant; fixed the door URL there and in `.env` copies | Re-hit of the 2026-11-23 trap, found while verifying the labs' new Real mode; trap bullet above now names it |
| 2026-11-27 | Doors `lab-banking-hosted`, `lab-opensearch-hosted`, `lab-hostile-hosted` added (system words `banking`/`opensearch`/`hostile`, feature word `hosted` — no new family or system word needed); key-bound grants `lab-banking-hosted-key-grant`, `lab-opensearch-hosted-key-grant`, `lab-hostile-hosted-key-grant`. Tag families already match. `lab-banking-hosted` is issued to `lab-banking-full-key`, the opensearch/hostile pair to `lab-opensearch-hitl-key`. Trap recorded: a new door with no key-bound grant 403s with the same bare `Forbidden` as an expired policy | Owner asked for new hosted doors on the tenant (2026-11-27 session) |
| 2026-11-27 | Correction: the hosted doors' names did NOT already match the tag-map regexes — `hosted` had to be added to `tag-map-banking` (apps + grant family), `tag-map-opensearch` (app), `tag-map-hostile` (app) and `tag-map-pol-hitl` (the two non-banking grants); `apply-tag-schema.mjs` then reports orphan 0 (applied for real, 109 unchanged). The first change-log line above was written before the dry run proved otherwise | Dry run found 6 orphans; rulebook requires the families be fixed in the same change |
| 2026-11-28 | AI-policy naming rule added under §1. The HITL hold `opensearch-hitl2-hold` was missing from the tenant (held call returned 200); restored from backup, then renamed to `lab-opensearch-hitl-hold` (backup, create with identical Cedar, delete old, held call re-checked: `policy_ids: lab-opensearch-hitl-hold:1`). No door, key or tag-map change. `privilege/scripts/create-hitl-banking-door.py` clones the new name | The old name had no `lab-` prefix and matched no rule; the convention said nothing about AI policies |
| 2026-11-29 | §1 grammar extended for AI policies: Cedar gates are `<door>-<what>-<tool word>` with `<what>` = `scope`, `actsub`, `block` (and `claim`, reserved) and tool words `count`, `list`, `search`, `health`; one gate kind per tool per door, default tools `scope` on `SearchIndexTool`, `actsub` on `ListIndexTool`, `block` on `ClusterHealthTool` (`CountTool` is the served control), so a refusal is unambiguous; "layered" is not made by the script. No door, key, family or tag-map change (AI policies are untagged). New owner-run script `privilege/scripts/provision-cedar-policies.mjs`; no delete mode, because no DELETE route for AI policies is documented | The cedar-in-privilege lab's Real mode needs scope, act.sub and block policies on `lab-pftoken-full`; the convention only knew `hold` and `expiry`, and a refusal had to have one possible cause (one gate kind per tool, so `health` was added as the block's own tool) |
| 2026-12-01 | `lab-semantic-cache-llm-key` added to section 3 and to the `tag-map-key-llm` regex; tag apply on 2026-12-02 reported `orphan 0` | A lab-owned LLM key for one gateway feature (semantic cache) |
| 2026-12-05 | No rename. The door list in §4 now includes the provision script's defaults, and says both token managers need a Resource URI; the script defaults moved to `lab-pftoken-full` / `lab-obo-pf` | `routeCTestAtm` on cmuir-pf had no Resource URI (the script re-wrote it without one), so the cedar lab's `resource=` token request was refused |
| 2026-12-05 | No rename. AI policy `lab-pftoken-full-block-health` created and enforced (Active) on `lab-pftoken-full` with `provision-cedar-policies.mjs --shape block`: it refuses `ClusterHealthTool` for every caller of that door. AI policies are not in the tag map | The cedar-in-privilege lab's block case needs a live forbid; owner's go the same day |
| 2026-12-05 | `lab-model-fallback-llm-key` added to section 3 and to the `tag-map-key-llm` regex, before the key exists; the owner creates it in the console (`MODEL-FALLBACK-SETUP.md`), then `apply-tag-schema.mjs` must report `orphan 0` | A lab-owned LLM key for one gateway feature (model fallback); the owner chose a new key over reusing one, so privilege-model-fallback-LAB's Real mode shows a real fallback |
| 2026-12-06 | No rename. `lab-model-armor-llm-key`, `lab-meridian-llm-key` and `lab-meridian-llm-limited-key` existed in the tenant with no family (the tag apply reported them as the only 3 orphans); they and the planned `lab-meridian-llm-guarded-key` are added to section 3 and to the `tag-map-key-llm` regex. `lab-model-fallback-llm-key` created by the owner. Tag apply on 2026-12-06 tagged these 4 keys and reported `orphan 0` (re-run: 117 unchanged) | Every LLM key has a family |
| 2026-12-06 | No rename. The BFF defaults in `demo_api_server/routes/pfTokenPrivilegeDemo.js` (door `lab-pftoken-full`, whoami door `lab-pftoken-limited`), their `.env.example` comment and `MCP_RESOURCE_SERVER_RESOURCE_URI` in `k8s/02-configmap.yaml` moved to the renamed doors; a test pins the defaults. The ConfigMap change takes effect only when applied (not applied here) | Those three places were still on `/pftoken/mcp` and `/pftoken-rs/mcp`, two of the places §4 says to move on a door rename |
| 2026-12-06 | `lab-polaris-llm-key` added to section 3 and to the `tag-map-key-llm` regex, before the key exists; the owner creates it in the console once the `polaris-bridge` sidecar runs on all three gateway nodes, then `apply-tag-schema.mjs` must report `orphan 0` | A lab-owned LLM key that routes lab chat agents to Polaris through the gateway |
| 2026-12-07 | No rename. `WisconsinRiver-717544326454`'s HTTP rule pointed at app `lab-a2a-worker-key`, which does not exist (the 2026-11-25 repoint used the key name where an app name belongs); repointed to the app `worker-agent` (backup taken first, only `.Spec.ActionMap.HTTP.PolicyRule[0].ObjectRef.RefID` changed, re-read after 30 s). `lab-a2a-main-key` also needs `worker-agent` ticked in its Remote Agents list (console step), because `lab-a2a-main-key-grant` covers only `workeragentdemo2` | The A2A main-to-worker hop was refused with 403 |
| 2026-12-07 | `lab-a2a-llm-main-key` and `lab-a2a-llm-worker-key` added to section 3 and to the `tag-map-key-llm` regex (role before `-key`, as for the meridian LLM keys; `tag-map-key-a2a` does not match them). Both are OpenAI-Compatible (Custom) keys cloned from `lab-polaris-llm-key` (upstream `http://localhost:8087`, Real Key = the Polaris API key) and passed a live call through the gateway (200 each). Tag apply on 2026-12-07 updated the `tag-map-key-llm` record and reported `orphan 0` (re-run: 120 unchanged) | The owner chose two per-agent Polaris keys for the A2A lab to keep its per-agent cost split |
| 2026-12-07 | No rename. Grant for key `langchain-caller` on remote agent `hostile-a2a` recreated by the owner in the console (Agent Registry → `langchain-caller` → Remote Agents), so it carries the console name `AwashRiver-72346f6e766c` (key-bound HTTP rule); `<key>-grant` = `langchain-caller-grant` applies if it is ever renamed (§4). `restrictedagent` stays ungranted on purpose. `lab-a2a-worker-key`'s Anthropic real key re-saved the same day | The grant was lost in the 2026-11-24 tenant rebuild: the chain hop `langchain-caller` → `hostile-a2a` (specialist `refunds`) got 403 although `privilege/RED-TEAM-HOSTILE-A2A.md` says the key is granted exactly `hostile-a2a` |
| 2026-12-07 | `lab-a2a-llm-unguarded-key` and `lab-a2a-llm-guarded-key` added to section 3 and to the `tag-map-key-llm` regex, before the keys exist (the owner creates them in the console). Both are llm-only keys on the llama.cpp custom lane for privilege-a2a-anthropic-demo-LAB's "injection gets through, then blocked" scenario: `-unguarded` has AI Guard off on purpose (the attack must visibly succeed), `-guarded` copies the `llama.cpp` guardrail and is the only key the lab's live toggle may flip (`Detectors.webhook`). Role words before `-key`, as for `lab-a2a-llm-main-key`; no apps, so no grants. Run `apply-tag-schema.mjs` after creation: `orphan 0` | The demo must never toggle the shared `llama.cpp` key; the unguarded key is fenced (llm scope, one model, 90-day expiry, RPM 20) |
| 2026-12-07 | No rename. `lab-pftoken-limited` (the passthrough door in front of `mcp-resource-server`) had no policy, so workload-identity-LAB's Real whoami step got 403. `lab-pftoken-key-grant` gained a third MCP rule: door `lab-pftoken-limited`, tool `whoami`, required claim `scope` = `whoami:read` (backup taken first; `gw-policy-check.sh lab-pftoken-limited`: all nodes agree). The live `mcp-resource-server` Deployment carried a hand-set `MCP_RESOURCE_SERVER_RESOURCE_URI` with the old `/pftoken/mcp` audience, overriding `k8s/02-configmap.yaml`; replaced with `/lab-pftoken-full/mcp` and rolled. Live: whoami 200, token passed unchanged. workload-identity-LAB's default doors moved to `lab-pftoken-full` / `lab-pftoken-limited` (#57) | The 2026-11-23 rename trap again: a consumer (lab defaults, a Deployment env override) still named the old door |
| 2026-12-07 | No rename. Cedar gate word `purpose` added to §1 (`<door>-purpose`, no tool word, first one `lab-banking-full-purpose`); key `lab-banking-purpose-key` and its grant `lab-banking-purpose-key-grant` added to §3 and to the `tag-map-key-lab-banking` / `tag-map-pol-lab-banking` regexes, before they exist (the AI-DEMO-Standalone step21 script creates them with the owner's go; then `apply-tag-schema.mjs` must report `orphan 0`). The same day the leftover `"testing logging"` purpose was cleared on 9 keys (backups in `~/.config/demo-kit/backups`) | Owner 2026-12-07: lab keys declare a purpose and one gate refuses a call outside it, with a separate key for the live refusal so `-full` keeps meaning all tools |
| 2026-12-07 | No rename. Both keys created by API (`lab-a2a-llm-unguarded-key`, `lab-a2a-llm-guarded-key`); the tag-map dry run reported `orphan 0`. Owner decision: the tag-map **apply was skipped**, so `lab-a2a-llm-unguarded-key` keeps the accurate `protection: ungoverned-allow-all` (its family `tag-map-key-llm` would set `governed`). **A later `apply-tag-schema.mjs` run will flip it to `governed`**: re-set it afterwards, or give unguarded keys their own family first | An unguarded key labelled `governed` would mislead anyone reading the tags |
| 2026-12-07 | No rename. The `purpose` gate row in §1 now gives the full Cedar with `resource is Tool`; `lab-banking-full-purpose`, `lab-banking-purpose-key` and `lab-banking-purpose-key-grant` exist (step21 `--apply`, gate Candidate, compiles `Valid` with no warnings); tag schema dry run `orphan 0` | Without `resource is Tool` the console warned that the forbid would also cover the client handshake and `tools/list` |
| 2026-12-07 | ai-control-LAB D5 objects declared before they exist: system word `aicontrol` (the banking MCP backend), door trio `lab-aicontrol-full` / `-limited` / `-blocked`, keys `lab-aicontrol-key` and `lab-aicontrol-federated-key` (NonHumanIdentity custodian, no VirtualKey), permits `lab-aicontrol-full-permit` / `lab-aicontrol-limited-permit` and grants `lab-aicontrol-key-grant` / `lab-aicontrol-federated-key-grant` (the latter on `lab-aicontrol-full`). Added `tag-map-aicontrol`, `tag-map-key-aicontrol` and `tag-map-pol-aicontrol`; no rename script entries because these are new objects. Owner creates them after this naming change; then the owner runs the tag schema and requires `orphan 0`. | ai-control-LAB presents all AI Control features in one PingAir chat (spec `2026-12-07-ai-control-lab.md`, D5) |
| 2026-12-07 | No rename. The live toggle on `lab-a2a-llm-guarded-key` now flips `AIGuardConfig.Enabled` (the whole AI Guard), not `Detectors.webhook`: measured live, with only the webhook off the gateway's built-in detector still blocked the leaked reply (`malicious_content`), so the demo could not show a leak. Owner decision; the lab still writes that one key and one field only, and re-arms it. Same day, owner: that key's `Webhook.Roles` dropped `system_prompt` (AI-DEMO2 #3785). Lab PR: privilege-a2a-anthropic-demo-LAB #96. |
| 2026-12-08 | No rename. New for meridian-a2a-hop-LAB: workload identity `MeridianPaymentsAgent` (audience `meridian-payments-api`, the payments client only) and its key `meridian-payments-agent` (custodian that identity, no VirtualKey); `meridian-payments-permit` is now issued to `MeridianPaymentsAgent` instead of `MeridianAgent`, which keeps `meridian-payouts-permit`. Two identities cannot share an issuer and audience, so payments got its own PingOne resource. Live check: each specialist's token is 200 at its own door and 403 at the other | The gateway, not only the lab, keeps the two specialists apart |
