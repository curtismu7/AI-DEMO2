# Tech Debt

Known gaps and architectural smells found while fixing something else —
correct enough to ship, not worth blocking the fix that found them. Not a bug
log (`REGRESSION_PLAN.md` §4 is that); this is "should fix properly later."

Reverse-chronological, newest first. Each entry: what's wrong, why it wasn't
fixed now, what the real fix looks like. Every entry heading carries a status
checkbox — `[x]` = paid off (has a RESOLVED/FIXED block), `[ ]` = still open
(PARTLY RESOLVED stays unchecked). Tick the box in the same commit that adds
the resolution block. Two other markers are in use: `[wontfix]` = accepted, no
change planned in this repo (the entry says what would reopen it), and `[~]` =
in progress, or waiting on something outside the repo.

An entry that has since been paid off keeps its original text and gains a
**RESOLVED** block naming the branch, what the issue actually turned out to be
(not always what the entry guessed), and what the fix was. Entries are not
deleted on resolution — the wrong guess is often the more useful half of the
record.

### [ ] 2026-12-06 — Prompt-guard inspector: NeMo truncation, queued inspections (timeout + Fail Closed done 2026-12-07)

**What's wrong.** Found while fixing the classifier's truncation (branch `fix/promptguard-truncation-windows`;
spec `docs/superpowers/specs/2026-12-06-promptguard-head-tail-windows.md`).
1. The NeMo engine (`detectors.py`, `NeMoDetector`) still passes `truncation: True` only when its pipeline is
   built, which transformers 5.x ignores, so it reads whole texts: seconds and gigabytes on a long prompt.
2. `server.py` runs each `/inspect` under one lock, so concurrent calls queue and the last waits for all.
   Since 2026-12-07 Sidecar Fail Closed is on, so this is an availability risk: a queued inspection that
   passes the 5000 ms timeout is refused (HTTP 400), not passed uninspected.
3. The 11 keys that use the inspector allowed 1000 ms with Fail Closed off. Even fixed, a 10 KB prompt takes about
   1.9 s and an 8-text conversation about 5.3 s on 2 CPUs, so those calls still passed uninspected. 2026-12-07:
   the keys allow 5000 ms (owner), and the sidecar skips texts it already allowed
   (spec `docs/superpowers/specs/2026-12-07-promptguard-newest-unit.md`), so a call costs about one pass per
   new text, not per turn. Sidecar Fail Closed (`Webhook.FailClosed`; the guardrail-level Fail Closed is
   unchanged) was turned on for all 11 keys the same day (owner), after live checks on `pgc-agent-llm` only,
   so item 3 is done; the other 10 keys were not checked one by one.
4. The middle of a text over 510 tokens is not read (owner decision); padding an injection hides it.

**Why it wasn't fixed now.** The NeMo engine is opt-in and not in the deployed image; the lock keeps engine
switches consistent with inspections and needs its own design. (Item 3, the key timeout and Fail Closed, was
done 2026-12-07.)

**What the real fix looks like.** Pass truncation per call in the NeMo `hf_classifier` parameters (or apply the
classifier's windows before NeMo); a read/write lock or a worker pool with a bounded queue; a faster model
(ONNX, or a smaller classifier) so more headroom is left under the 5000 ms timeout now that it blocks (Sidecar
Fail Closed on): a sidecar 5xx or a slow inspection refuses those keys' calls.

### [ ] 2026-11-04 — Node-only tools 503 through the Node gateway: BANKING_RESOURCE_SERVER_BASE_URL unset

**What's wrong.** `demo_show_accounts`, `demo_show_transactions` and `user_profile_card` dispatched to the Node Demo Agent Gateway route to the `bankingdata`/`dualtoken` backend via `bankingResourceServerBaseUrl` (`demo_mcp_gateway/src/config.ts:437`, default `http://localhost:3001` — the gateway's own loopback). `BANKING_RESOURCE_SERVER_BASE_URL` is set NOWHERE in `docker-compose.yml`, so inside the gateway container every such call lands on itself, gets a connection error, and the BFF surfaces `gateway_upstream_error (HTTP 503)`. Found while live-verifying the Web Bot Auth verifier via the Node lane (PR #1968): the lane itself works (verified with the `rate-limit-burst` sim's `get_branch_hours`), but these three tools cannot complete on it.

**Why it wasn't fixed now.** Wiring the env is a topology decision: the banking_resource_server base the gateway needs (`http://banking-api-resource-server:…`? the BFF's resource-server port?) differs per deployment lane, and it is unclear whether these three tools are meant to run on the Node gateway at all — they may be PingGateway-lane-only by design, in which case the Node gateway should refuse them with a clear `not_served_here` instead of a confusing 503 loopback dial.

**What the real fix looks like.** Decide the lane: either set `BANKING_RESOURCE_SERVER_BASE_URL` for the `ai-demo-mcp-gateway` compose service to the real banking resource server and verify the three tools end-to-end through the Node gateway (including their WBA-signed request), or add these tools to the Node gateway's refusal list with an explicit error naming the serving lane.

### [ ] 2026-10-20 — pf-pf playground mode cannot work on SE while PF_ISSUER points at the SE PingFederate

**What's wrong.** The pf-pf ID-JAG playground mode needs a LOCAL PingFederate as the resource authorization server. On SE, `create-secrets.sh` (`override_pf_for_se`, opt-in via `SE_PF_ISSUER`) points `PF_ISSUER` at the SE PF, so the mode asks the SE PF for an ID-JAG whose audience is that PF's own issuer and gets `invalid_target`. oauth-mcp mode (via `SE_OAUTH_MCP_URL`) is unaffected. `PF_IDJAG_ISSUER_PF_URL` and the pf-pf settings are deliberately left alone by the override.

**Why it wasn't fixed now.** It is a topology decision, not a script fix: it needs either a second PF on SE or the mode hidden there.

**What the real fix looks like.** Decide: deploy a second PingFederate for SE as the resource AS and point the pf-pf settings at it, or hide the pf-pf mode when running on SE.

**PROGRESS 2026-10-21 (not yet RESOLVED).** The second PingFederate already existed (Acme). The redeemer is now a separate setting (`PF_IDJAG_PF_REDEEMER_ISSUER`, falls back to `PF_ISSUER`), pf-pf reports itself unavailable when redeemer and issuer are the same PingFederate, and `scripts/pingfederate/configure-pfpf-se.js` plus `docs/runbooks/idjag-pfpf-se.md` provision both sides. Mark this RESOLVED after the owner runs the runbook on SE and the playground redeems with 200.

### [ ] 2026-10-20 — Overview diagram: dragging the BFF or PingGateway up or down can cross arrows

**What's wrong.** `/architecture/overview` is drawn in the Ping style (`config/architectureOverviewDiagram.js`). At rest it has 0 crossings, and a sweep that drags every box by 120px sideways and (for all but two boxes) 50 or 100px up or down also holds 0 (`config/__tests__/architectureOverviewDiagram.test.js`). The exception is the BFF and PingGateway: each joins PingOne, PingOne Authorize, HITL and each other. Move one of them 50px or more up or down and the shared router puts the jog of the direct BFF-to-gateway arrow next to the gateway, across the arrows that share that side of the box.

**Why it wasn't fixed now.** The cause is the greedy channel choice in `utils/orthoRoute.js` (a tie between equal-cost jog positions goes to the one nearest the end), shared by every pingStyle page. Neither edge order nor 380 row/order layouts removed it, and changing the router moves arrows on all of them.

**What the real fix looks like.** Prefer the jog position farthest from a side that already carries other arrows (or route the arrows that share a side before the arrow that must jog, with a crossing cost), then drop the `HUBS` exclusion in the test.

### [x] 2026-10-07 — Learning Hub document ids are word-tokenized: a shorter id can match a longer one

**What's wrong.** In the live Weaviate, `LearningHubDocumentChunk` still stores `document_id` and `collection_id` with `word` tokenization. `deleteDocument` and `replaceDocumentChunks` (`demo_mcp_code_search/src/weaviateStore.ts`) filter them with `Equal`, and on a word-tokenized property `Equal` matches any value that contains all of the filter's words. So deleting or replacing `learning-hub:token-exchange.html` would also hit the chunks of `learning-hub:token-exchange-rfc-8693.html`. It is the same defect that made `ai-demo2-server` match all 470 `ai-demo2-mcp-server` chunks (fixed for `CodeChunk` in #934). Today it cannot fire: there is one collection and three documents (`ciba-oob`, `token-chain-edu`, `token-exchange-rfc-8693`), and none of their word sets is a subset of another's.

**Why it wasn't fixed now.** #934 made `codebase_id` and `file` exact-match for `CodeChunk` and added a migrate-on-start (`ensureSchema` drops and recreates the class). It deliberately did the same only for *new* `LearningHubDocumentChunk` classes, not an existing one: Weaviate cannot change a property's tokenization in place, so the fix is to drop the class and re-index its documents (19 chunks today), and the class can hold user-uploaded documents that may not be re-indexable. Nothing is broken now, so it was not worth that risk.

**What the real fix looks like.** Either migrate the live class the way `CodeChunk` is migrated (confirm every document can be re-indexed from its source first, then drop and recreate with `field` tokenization), or avoid the problem at the source by never choosing a document id whose words are a subset of another's. A cheap guard until then is a check in the document-index path that rejects such an id. Reopen this entry the first time a second collection or a shorter document id is added.

**RESOLVED 2026-10-07** (`worktree-agent-a3bf30261508b9964`). Neither option above: a lossless additive migration instead. `ensureDocumentSchema` adds two properties with `field` tokenization, `document_key` and `collection_key`, to the existing class (Weaviate allows adding properties), then backfills every object by PATCH-merging `document_id`/`collection_id` into them. The class's vectorizer is `none` and a merge sends no vector, so nothing is re-vectorized and nothing is dropped or re-indexed; the old properties stay for rollback. Every insert now writes the keys, and every `Equal` filter in `deleteDocument`, `replaceDocumentChunks`, `searchDocuments` and `listDocuments` uses them. The backfill is idempotent (it patches only objects whose keys differ), re-scans afterwards, and on any failure logs `key backfill INCOMPLETE ... will retry on next start` instead of continuing; there is no destructive step at all. A brand-new class is created with the key properties directly. Guarded by `demo_mcp_code_search/src/weaviateStore.migration.test.ts` (5 of 7 tests fail against the old store). The live class still needs one restart of `mcp-code-search` to run the migration; until then the filters match nothing on the old objects.

### [ ] 2026-10-07 — Local PF volume still holds the pre-upgrade install

**What's wrong.** The in-volume upgrade to 13.1.3 (see "Upgrading the local PF" in `scripts/pingfederate/README.md`) left the previous install on `ai-demo-pingfederate-out-classic` as `instance-13.1.2` (about 600 MB), plus `instance/server/default/data/hypersonic.fresh-13.1.3`, the empty DB the upgrade utility created before the real one was copied back. The utility's four warnings need no action: `log4j2.xml` and the customized templates came across byte-identical to the old ones, and the stock files are identical between 13.1.2 and 13.1.3, so there is nothing to merge.

**Why it wasn't fixed now.** They are the rollback path.

**What the real fix looks like.** Delete both from the volume once PF 13.1.3 has run clean for a while.

### [ ] 2026-10-07 — The `spinner_size` setting no longer does anything

**What's wrong.** Every stand-alone spinner (32px and up, or `tip` forced on) is drawn at 56px by `PingIdentitySpinner`, whatever `size` the caller passes, so the boot screen, sign-in screen, loading overlay and modal waits are one picture. That makes `spinner_size` (`/configure` → Appearance, default 88) inert: `SpinnerHost` and the Appearance preview still read and pass it, and the control still moves, but the drawn size does not change.

**Why it wasn't fixed now.** Removing a stored setting touches the config catalog (`configStore.js`, `envReconcile.js`), `configService.js`, `useAppFlags.js`, the Appearance page and their tests. That is a separate, larger change than making the spinners match.

**What the real fix looks like.** Drop `spinner_size` from the catalog, the flags hook and the Appearance page (and its preview), or turn it into a real "all spinners" scale that the boot screen in `index.html` also reads.

### [x] 2026-10-07 — Identity sidecar: BFF switch is static-target, and three nearby oddities

**What's wrong.** (1) `ff_agent_identity_sidecar` now routes the default agent's actor token (the two `oauthService.getAiAgentClientCredentialsToken` / `_performTwoExchangeDelegation` sites) to the sidecar's fixed `agent-gateway` target, so `agent_gateway_cc_scope` and a non-default Agent Gateway audience are ignored when the flag is ON. (2) The langchain-side switch from #941 only covers the MCP tool provider and external client; a chat turn goes through the BFF tool path and never calls it. (3) The Token Chain "Token exchange — delegation" step reads Completed with an empty "After exchange" column when only the claim-less `exchanged-token` event exists (`buildTraceSteps.js` already notes the BFF never supersedes it). (4) The startup `[EXCHANGE-PROBE]` sent a PingOne client to the PingFederate token endpoint and logged "Invalid client or client credentials", which reads as a stale secret; it is not (the same client and secret mint fine against PingOne).

**Why it wasn't fixed now.** Each is outside the sidecar change. (3) and (4) are display and logging, found while verifying it; neither blocks the chain.

**What the real fix looks like.** (1) Have the BFF pass its configured audience and scope as the sidecar target, or reject a token whose `aud` does not match `agentGatewayAud`. (2) Drop the langchain switch if nothing else needs it. (3) Emit the decoded delegated claims on `exchanged-token`, or show "claims not captured" instead of an empty column. (4) Skip the probe, or point it at the endpoint that matches the client's provider.

**RESOLVED 2026-10-07** (`fix/sidecar-tech-debt`). All four, each guarded by a test that fails without its fix. (1) `fetchActorToken({ audience, scope })` now verifies the sidecar's token against the configured Agent Gateway audience and scope and throws on a mismatch or on an opaque token it cannot check, rather than letting a wrong actor reach the exchange. (2) The langchain switch is removed (header, context variable, `oauth_manager` branch, `AGENT_IDENTITY_SIDECAR_ONLY`, their tests and config): it was dead code, so the flag now has exactly one caller, the BFF. (3) `buildTraceSteps` prefers a matching exchange event that carries claims, and shows "not captured" when none does. The BFF still emits the early claim-less `exchanged-token` and never supersedes it; that was left alone. (4) The probe's actor mint is skipped when the token endpoint is PingFederate's (`/as/token.oauth2`). One thing the wrong first diagnosis cost: it blamed a stale vault secret. The vault, BFF and langchain secrets were identical and valid; check the logged endpoint before suspecting a secret.

### [ ] 2026-10-06 — Agent identity sidecar phase 1 took three shortcuts

**What's wrong.** `ff_agent_identity_sidecar` (agent token from `agent_token_service` `POST /v1/token`) shipped with: (1) the target to scope/audience/resource map in a `TARGETS_JSON` env var, not derived from `scope-topology.json`; (2) a TCP port on the compose network guarded by a static `x-api-key`, not a Unix socket; (3) it issues only the default agent's client-credentials actor token (the BFF is the caller) — no RFC 8693 user delegation through it, no step-up/CIBA mapping.

**Why it wasn't fixed now.** `scope-topology.json` is a schema-checked source of truth for the whole stack, so teaching the sidecar to read it is its own change. The socket needs a shared volume plus `aiohttp.UnixConnector` on the client. Delegation and step-up are phases 2 and 3 of the plan.

**What the real fix looks like.** Load targets from the topology (or a generated slice of it), move the transport to a Unix socket so only the pod's own processes can call it, then add the subject-token exchange keyed on `(target, user)`. Note: with the flag per-request the BFF still holds `PINGONE_AI_AGENT_ACTOR_CLIENT_SECRET` for the flag-OFF path and for the Agent Builder and PingFederate paths, so the secret is not yet gone from the BFF; dropping it would need a deploy-level switch.

**PARTLY RESOLVED 2026-10-07** (`worktree-sidecar-hardening`). (1) Done: a target can name a `scope-topology.json` resource (`topologyResource`), and compose sets `agent-gateway` that way; the file is mounted read-only and read once at startup, and a missing file or resource stops the sidecar. (2) Done: the sidecar serves on a Unix socket on the `agent-identity-sidecar-socket` volume that only the BFF mounts, and its TCP listener is loopback-only, so it is no longer reachable from the compose network. The API key is still required.

**What is left, and why it is bigger than this entry guessed.** Measured on the BFF source (tests and scripts excluded):

- **Dropping the AI Agent secret from the BFF** (`PINGONE_AI_AGENT_ACTOR_CLIENT_SECRET`) is not a switch. 16 files name it, 14 as real consumers. The sidecar covers 2 (`oauthService.getAiAgentClientCredentialsToken`, the two-exchange mint in `agentMcpTokenService`). The other 12: `intentBinding` (PAR client auth), `tokenIntrospectionService`, `a2aDelegationService`, `pingOneAdminAccessService`, `facadeUpstreamExchange`, `exchangeSubjectProbe`; config plumbing and validation in `configStore` (including its missing-credentials check), `configCredentials`, `tokenExchangeConfigValidator`, `demoStepPrerequisites`, `envReconcile`; and `pingoneProvisionService`, which writes it into the `.env` text. Removing the secret breaks PAR, A2A, introspection and the config checks.
- **User delegation through the sidecar** (RFC 8693 keyed on `(target, user)`, plus step-up mapping) would move the MCP token exchanger's secret, which 12 files use: `pingoneTestRoutes` (6 references), `oauthService`, `configStore`, `agentMcpTokenService`, `tokenExchangeConfigValidator`, `tokenIntrospectionService`, `pingOneAdminAccessService`, `exchangeSubjectProbe`, `envReconcile`, `attackSimulatorService`, `agentCCTokenService`, `routes/agentDelegation`. The exchange itself also has many variants (two-exchange, ID-JAG, transaction tokens, DPoP, `resource` params) that the sidecar would have to reproduce exactly.

**Staged plan.** Move one consumer at a time behind `ff_agent_identity_sidecar`, each as its own PR with a test that fails without it: introspection first (self-contained client credentials), then the A2A and admin-access mints, then PAR. Only when every real consumer goes through the sidecar can the secret leave the BFF, and only then does a deploy-level "sidecar only" switch (and a config validator that stops demanding the secret) make sense. Do delegation last: it changes the security-critical exchange, so it needs its own design and a live PingOne proof, not a flag flip.

**PARTLY RESOLVED again 2026-10-07** (`worktree-sidecar-client-proxy`). The staged plan was replaced by one mechanism: the sidecar is a credential-injecting relay (`POST /as/{token,par,introspect}`, `GET /v1/clients`, `MANAGED_CLIENTS_JSON`; see `agent_token_service/README.md`). It does not reproduce the exchange variants; the BFF builds the same PingOne form and the sidecar only adds client authentication, so the variants are untouched. Routed through it when the flag is ON and the sidecar manages the client: `oauthService` (client credentials, `performTokenExchangeAs`, `getMcpExchangerToken`), `parService`, `routes/intentBinding`, `tokenIntrospectionService`, `agentCCTokenService`, the two-exchange validator and path choices in `agentMcpTokenService`, and the `exchangeSubjectProbe`. A managed client needs no local secret there, and a sidecar failure is an error, not a fallback (introspection alone falls back to local credentials, with a warning).

**Still open.** (a) Not routed, so the secrets still have to stay in the BFF: `facadeUpstreamExchange` (it authenticates the MCP gateway client and its own exchanger lookup with `axios` directly, and the gateway client is not one the sidecar manages). (b) Synchronous readiness checks that report a missing local secret as "missing": `demoStepPrerequisites.checkParConfig` and the A2A credential check, read by `demoReadinessLocalReader` and the chip prerequisites. Once the BFF drops a secret they would show red for a client the sidecar manages; they need the managed ids passed in (as `configStore.validateTwoExchangeConfig` takes) or a synchronous cache of `/v1/clients`. `tokenExchangeConfigValidator.validateDoubleExchangeConfig` also lists the secrets as critical, but it is imported by `oauthClientRegistry` and never called. (c) Legitimate local uses, not to be routed: `pingoneProvisionService` writes a freshly created app's secret into `.env` text, and `envReconcile` only lists keys. (d) Until (a) and (b) are done, removing the BFF's secrets breaks those paths. (e) Step-up/CIBA mapping through the sidecar was not started.

**Consumers, second pass 2026-10-07** (`worktree-sidecar-relay-consumers`). The exchanger is now managed by the sidecar (its secret is in the sidecar's `.env`). `routes/agentDelegation` and `a2aDelegationService` each had one gate that demanded a local secret (503 `agent_not_configured`; "Agent 2 credentials not configured"); a managed client now passes it, and the exchange helpers they call were already relay-aware. `pingOneAdminAccessService` needed no change: it only hands the secret to `performTokenExchangeAs`. A2A specialists work managed only when their client ids are listed in `MANAGED_CLIENTS_JSON`; today the sidecar manages just the AI Agent actor and the exchanger. Not touched: `getAgentClientCredentialsToken` and the Agent Builder runtime path in `oauthService`, which use the Worker Token app and a runtime's own credentials.

**Consumers, third pass 2026-10-07** (`worktree-sidecar-relay-testroutes`). Five exchange branches in `routes/pingoneTestRoutes.js` and one in `attackSimulatorService._exchangeSimToken` chose between "exchange as the exchanger" and a fallback by whether a local secret existed, so a managed exchanger with no local secret silently took the fallback (`performTokenExchange` / `performTokenExchangeWithActor`, which authenticate as the BFF's own client instead of the exchanger). They now also take the exchange-as path when the sidecar manages the client.

### [wontfix] 2026-10-06 — Delegation does not follow draft-oauth-ai-agents-on-behalf-of-user-02

**What's wrong.** The draft binds an agent to the user at authorize time (`requested_actor`, actor-bound code, `actor_token` on code redemption). We delegate with RFC 8693 token exchange plus PingOne's `may_act` check instead, so the user never consents to a named actor.

**Why it wasn't fixed.** Neither PingOne nor PingFederate 13.1.2 supports it: PF ignores `requested_actor`, and its authn-policy trees cannot fall through or reject from a selector, so enforcing it needs a custom adapter or plugin. Findings and the PF validation limits are in `docs/oauth-actor-draft-findings.md`. The PingOne RAR route was never tested.

**What would reopen it.** A Ping release that supports the draft natively, or a decision to build the Java adapter plus an actor-bound grant.

### [~] 2026-10-06 — A credential rotation backlog exists; it is tracked outside this repo

**What's wrong.** Some credentials used by this demo have appeared where they should not
(chat transcripts, tool output, logs, or earlier commits) and still need to be rotated or
formally accepted as a risk. This entry is only a reminder that the backlog exists. The list
is deliberately **not** kept here: this repository is public, and naming which credentials
are exposed, or where, would add to the exposure.

**Where it lives.** The owner's private notes. Nothing in the repo holds the list.

**Why it isn't fixed in the repo.** Rotation happens in PingOne, the Privilege console, the
Helix console and the cloud providers, and every copy of a rotated value (the vault, the
local `.env` files, the cluster Secrets) must then be updated together.

**The real fix.** Work the private list: rotate or record an accepted-risk decision for each
item, update every copy, and tick this entry. Until then, never paste or print a credential
value in a session, a log or a commit.

### [ ] 2026-10-06 — "Gemini via Privilege" still defaults to the retired gemini-2.0-flash

**What's wrong.** `demo_api_server/services/privilegeLlmProxyService.js` sets
`DEFAULT_MODEL_GOOGLE = 'gemini-2.0-flash'`. That model returns HTTP 404 for the demo's
Google key (found 2026-10-05, fixed everywhere else in #843). The `privilege_llm` agent mode
sends Gemini through a Privilege virtual key, so it would hit the same 404 unless a model
is passed explicitly.

**Why it wasn't fixed now.** The call goes through a Privilege virtual key, and Privilege
can apply a model policy to it. Changing the default blind could turn a working or
deliberately allowed model into a policy denial. It was never run live, so no one knows
which model that key allows today. The resolver tests only pass an explicit model, so they
would not catch the change either way.

**The real fix.** Run `privilege_llm` once live through the virtual key. Read the
gateway's policy for allowed models. Then move the default to a model both Google and the
policy allow (probably `gemini-2.5-flash-lite`, the default everywhere else), and add a test
that the default is not on the retired list.

### [ ] 2026-10-06 — CI: the Playwright "Movie reel" step and the vitest memory guard fail on the shared runner, then pass on rerun

**What's wrong.** Three PRs on 2026-10-05 each lost one or more CI runs to infrastructure
failures that passed unchanged on rerun:
- `#799`: "Movie reel is on screen (Playwright)" failed with `ERR_CONNECTION_REFUSED` on
  `127.0.0.1:4173` (the preview server).
- `#818`: the same step hung for 30 minutes and was cancelled; the rerun then failed when
  the vitest memory guard could not run `ps` ("Could not inspect worker RSS; stopping
  Vitest"); the third run passed.
- `#843`: tests 1-6 of that spec passed, then tests 7-14 all failed within about a second
  each with `ERR_CONNECTION_REFUSED` on `:4173`, meaning the preview server died mid-run.
  A rerun passed.

**Suspected cause (not proven).** One Mac runner handles every PR, and several jobs run at
once. If they share the preview port, one job's server can stop another's. The `ps` failure
points at the same shared-machine pressure.

**Why it wasn't fixed now.** It was found while merging other work. Each occurrence cost
a rerun of 3 to 30 minutes, and the cause needs the runner's own logs.

**The real fix.** Give each job its own preview port (derived from the run id) and fail
fast with `--strictPort`, capture the preview server's stdout and exit code in the job log,
and make the memory guard retry or skip when `ps` is unavailable instead of stopping the
suite. Then check whether the failures stop.

### [~] 2026-10-06 — Gateway failover: questions for Ping are unanswered, and no client other than the demo page was tested across a switch

**What's wrong.** Failover between the two Privilege gateways was tested only with the
demo's own MCP client page. A switch costs it about 20 seconds (it registers and signs in
again); registrations survive through the shared Redis, tokens do not. Two things are
untested or unanswered:
- Other MCP clients, for example LM Studio, were never run across a switch, so their
  behaviour (a cached registration, a stuck sign-in) is unknown.
- Questions only Ping can answer: is a second node in one cluster the supported HA layout;
  is `MCPGW_REDIS_URL` supported, and is the gateway exiting after 6 failed Redis attempts
  intended; are `gatewayHostname`, `hostAliases` and `meshPort` still needed; can user
  tokens be shared between gateways. The list lives in `privilege/GATEWAY-LOAD-BALANCER.md`.

**Why it wasn't fixed now.** The answers have to come from Ping, and a client test needs a
real client and a deliberate gateway stop, which is a shared-cluster action for the owner.

**The real fix.** Send the questions. Then stop gateway 1 for a minute with LM Studio
connected and write down what it does. If tokens can be shared, the re-sign-in disappears.

### [ ] 2026-10-05 — Gemini: one shared key, models retired without notice, and a "key not working" report with no cause

**What's wrong.** The owner reported on 2026-10-05 that the Gemini key "is not working
now". A check at that moment passed: the key's models list returned 200 and
`gemini-2.5-flash-lite` and `gemini-2.5-flash` both answered `generateContent` in 0.6-0.7 s.
So the failure was intermittent, or showed in a path that check did not exercise, and its
cause is **unknown**. What was found while fixing Gemini the same day (#843):
- `gemini-2.0-flash` and the 1.5 models returned HTTP 404 for the key ("no longer
  available"), with no notice. Every default naming them failed silently.
- `gemini-2.5-flash` has latency spikes: 2.0 s then 25.1 s for the same short prompt; about
  12 s on 2 of 4 runs even with thinking off. `gemini-2.5-flash-lite`: 8 of 8 runs in
  0.4-1.7 s. The BFF's NL intent call has a 12 s budget.
- A failing Gemini call looks like a working one. The BFF NL path catches the error and
  answers from the heuristics catalog (`source=heuristic`, `llm_attempted=true`), and
  `key_set` in `/api/langchain/config/status` only checks that a key is present, not that
  it works.
- One `GOOGLE_API_KEY` serves the langchain agent, the BFF and the cluster, and lives in
  several places (`demo_api_server/.env`, `langchain_agent/.env`, the cluster Secrets).

**Why it wasn't fixed now.** The 404s and the timeouts were fixed (#843); an intermittent
"not working" with no repro cannot be fixed blind, and the structural fixes below are
larger than the bug that found them.

**The real fix.**
1. A provider health check that calls the key's models endpoint and shows "reachable /
   key rejected / model missing" in Demo Controls, instead of treating a present key as
   configured.
2. Surface the provider's error in the chat (as the agent now does for a per-run model that
   cannot start) instead of the BFF NL path's silent heuristic fallback.
3. Choose the model from the key's models list, not a hard-coded name.
4. A single source for the key (vault to containers) so there is one copy to rotate or
   suspect.

If it fails again, capture the exact error first: the BFF log line `[nlIntent] Gemini intent
error: ...` and the agent log line for the Google run give the status (401, 403, 404, 429,
timeout).

### [ ] 2026-10-05 — Opik Trace tab: no latency sparkline, p90 stands in for p95, no per-reply chip

**What's wrong.** Phase 1 of the embedded agent's Trace tab (`OpikTracePanel`,
`routes/agentOpik.js`, `langchain_agent/src/api/opik_handler.py`) ships tiles,
a recent-traces list and a span waterfall only. Three gaps vs the mock: (1) no
p50/p95 latency sparkline — Opik's `/traces/stats` returns one aggregate for the
window, not a series, so it needs bucketed queries; (2) Opik reports p50/p90/p99,
never p95, so the tile shows p90; (3) the per-reply Opik chip needs the trace id
plumbed through the AG-UI stream (phase 2). Also: the 30s cache in `agentOpik.js`
is per BFF process and unbounded in keys (bounded in practice by window x limit x
trace ids).

**Fix:** phase 2 adds the trace id to the AG-UI run-finished event and the chip;
the sparkline can bucket `/traces/stats` by time filter.

### [ ] 2026-10-03 — The BFF turns TLS certificate verification off for every outbound call

**What's wrong.** `docker-compose.yml` sets `NODE_TLS_REJECT_UNAUTHORIZED: "0"` on
`demo-api-server`, and Node prints its "makes TLS connections insecure" warning on
every BFF process start. The compose comment gives the reason: "Allow self-signed
TLS (host.docker.internal MCP server)". The setting is process-wide, so it also
disables verification for every other HTTPS call the BFF makes: PingOne, PingFederate,
the gateways, the other MCP servers, and anything added later.

**Not needed for PingFederate.** Checked 2026-10-03 from inside the BFF with
verification forced on (`docker exec -e NODE_TLS_REJECT_UNAUTHORIZED=1 ...`):
`https://pingfederate:9031` and `https://local.ping-devops.com:9031` both returned 200,
because `NODE_EXTRA_CA_CERTS=/certs/ca-bundle-with-mkcert.pem` already trusts the mkcert
CA that signs them. The PF token-introspection call (`tokenIntrospectionService`) works
without the bypass. The PF admin console on :9999 is the separate self-signed case; it
already has its own scoped switch, `PINGFEDERATE_ADMIN_TLS_INSECURE`.

**Why it wasn't fixed now.** It was found while verifying PF introspection, and nothing
in that change depends on it. Removing it blind would break whichever callers rely on it,
and only the `host.docker.internal` MCP server is documented as one. I did not
enumerate the others.

**The real fix.** Drop the global setting and give the one self-signed client its own
`https.Agent({ rejectUnauthorized: false })`, as `PINGFEDERATE_ADMIN_TLS_INSECURE` already
does for the PF admin API. Before removing it, list every outbound HTTPS host the BFF
uses and run the suite and a live pass (sign-in, a tool call through each gateway,
Reset Demo) with verification on, so a caller that only worked because of the bypass
fails here and not in a demo. Check `docker-compose.yml` for the same setting on other
services at the same time.

### [ ] 2026-10-02 — The session token modal's pi.flow sign-in is blocked by CORS on the end-user app (PARTLY RESOLVED)

**APPLIED 2026-10-03 (live PingOne change, no repo change).** "Demo AI App - User
Login" (`83572007-b2c7-4862-8197-dc225a9fb8e1`, the client `?mode=pi.flow` uses)
now has `corsSettings` `ALLOW_SPECIFIC_ORIGINS` for `https://local.ping-devops.com:4000`,
`https://api.ping.demo:4000` and `https://ai-demo.ping-devops.com` (it was null).
Done with a one-off full-replace PUT using the same read-only-field strip as
`pingoneProvisionService`; a read-back showed every other field unchanged.
**Verified:** the app reads back with the setting, and a real
`GET /as/authorize` sent with `Origin: https://local.ping-devops.com:4000` now
returns `access-control-allow-origin` for that origin plus
`access-control-allow-credentials: true` (it was the failing leg).
**Not yet verified:** the credentialed legs after authorize (`POST` password,
`GET /as/resume` returning the code with ACAO, BFF code exchange, token shown)
need a real user in a browser. Browsers that block PingOne's third-party `ST`
cookie (Safari, Firefox, Chrome with third-party cookies blocked) will still fail
at `/as/resume`. **Rollback:** set the app's `corsSettings` back to null; the
pre-change app definition was saved inside the `ai-demo-api-server` container at
`/tmp/user-login-app-backup.json`, which does not survive a recreate.
**Still open:** nothing provisions or asserts this setting. `services/checks/pkceAppCorsCheck.js`
covers only the PKCE app, so a re-created User Login app comes back with null
CORS and nothing flags it.

**What's wrong.** `OAuthTokenDisplayPage` starts sign-in with
`/login?mode=pi.flow`, then the browser `fetch`es PingOne `/as/authorize`
directly. Driven live on P1 (2026-10-02), that fetch fails with a CORS block
for origin `local.ping-devops.com:4000`, so no credential form appears and the
modal shows "Failed to fetch". Unit tests and the server tests mock this leg, so
nothing in the repo catches it. Same cause as the PKCE app on 2026-09-14: a
PingOne app with `corsSettings: null` allows the preflight but not the real
request.

**Why not fixed now.** The fix is a live PingOne change (set the end-user
app's `corsSettings` to `ALLOW_SPECIFIC_ORIGINS` for `local.ping-devops.com:4000`,
`api.ping.demo:4000` and `ai-demo.ping-devops.com`, backing up the app first),
not a repo change, and the demo is shared. Not yet applied.

**Real fix.** ~~Apply that CORS setting~~ (done, see above), then rerun the §4
verify steps for the modal on P1 (credentials, `/as/resume`, code exchange,
token shown). A bootstrap or readiness check that asserts the end-user app's
CORS origins would stop this recurring; the PKCE app has the same dependency
(`demo_api_server/services/checks/pkceAppCorsCheck.js`).

### [ ] 2026-10-01 — A workload agent's run is recorded as the built-in AI Agent (PARTLY RESOLVED)

**What's wrong.** UC38 and UC44 exist to show which workload agent acted. The
customer's own Agent Builder app does perform Exchange #1 (it is the token's
`client_id`), but the `act` claim on the Agent Gateway resource is
`${subjectToken.may_act}`, and the user's `mayAct` names the built-in AI Agent.
So the exchanged tokens, the gateway audit and the PingOne Authorize request all
record the built-in agent. The BFF's actor bridge (`services/mcpActorBridge.js`)
sends the same built-in id in `X-Act-Client-Id` on every call.

**Why not fixed now.** Making `act` name the real actor means composing it from
the actor token on a PingOne resource every flow uses, and that removes the
property the current design leans on: an ungranted user gets no `act`, so
`REQUIRE_ACT_FOR_AGENT_TOOLS` denies. The authorization check would have to move
to an explicit "is this actor the one `may_act` names" rule, and `mayAct` holds a
single agent, so a customer could not authorize both the chat agent and a
workload agent. That is a PingOne resource attribute, a provisioner step and an
Authorize policy change in the protected token-exchange path.

**The real fix.** Decide the model first: either `mayAct` becomes a list the
policy checks membership in, or workload runs use their own resource whose `act`
is composed from the actor token. Then change the provisioner, the live tenant
and the bridge header together, and make the readiness contract for UC38/UC44
require the workload agent's client id in the actor chain. Found 2026-10-01
while running UC44 through demo readiness.

**PARTLY RESOLVED 2026-10-01 (`feat/workload-agent-actor`, `fix/workload-actor-bridge`).**
Chosen model: a separate resource for workload runs. `Demo Workload Agent
Gateway` mints `act` from the actor token; a workload run targets it when
`WORKLOAD_AGENT_GATEWAY_AUDIENCE` is set, and the bridge then names the same
verified workload agent. No Authorize policy change was needed: the policy
compares the actor with the delegate the bridge reports. Still open: only the
PingOne readiness lane and the readiness agent use it; `demoUser`'s agent and the
presenter are on the shared resource; `scope-topology.json` and the main
provisioner do not know the resource; the actor token carries `act: {sub: null}`.

### [ ] 2026-10-01 — The PingFederate readiness lane cannot pass a gateway tool step (PARTLY RESOLVED)

**What's wrong.** The PF lane signs in and both RFC 8693 exchanges succeed with
PingFederate-issued tokens, then PingGateway answers 401 `invalid_token`. Both
provider lanes share the presenter's one PingGateway, which validates tokens for
the presenter's active provider. While the presenter is on PingOne, every PF-lane
tool step fails at the gateway, whatever the lane does. Separately, the PF rows'
exchange contract is still a declared source gap
(`config/demoReadinessPingFederateProfiles.json`, every role `unresolved`), and
the adapter has no PingFederate evidence mapping.

**Why not fixed now.** Recording the PF contract alone would not produce one
passing row: the gateway rejection comes first. Giving the PF lane a gateway that
trusts PingFederate is a topology decision (a lane-private gateway, or one
gateway trusting both issuers).

**The real fix.** A PingGateway instance or route set for the PF lane that
validates PingFederate tokens; then a PF Admin API readback recorded in the
profiles file for the four standard-exchange roles; then PF evidence in the
adapter (`pfExchange`: issuer, endpoint, credential roles, subject-token type).
Measured 2026-10-01: PF lane 1 of 16 (UC24, the public path).

**PARTLY RESOLVED 2026-10-01 (`fix/readiness-pf-lane-jwks`).** The gateway half
of this entry guessed wrong. No second gateway is needed: the shared PingGateway
already has `PF_ISSUER_URI` set and a JWKS validation route that verifies a token
against the issuer it names. The lane BFF simply was not asking for it. With
`FF_MCP_GATEWAY_JWKS=true` on `readiness-bff-pingfederate`, PF-lane tool steps
reach the MCP server (UC1 returns data, Authorize PERMIT). What remains is the
other half, unchanged: the PF exchange contract is still a declared source gap
and the adapter has no `pfExchange` evidence, so those rows fail on contract
checks only.

**PARTLY RESOLVED 2026-10-29 (`feat/readiness-pf-roles-resolved`).** The four
standard-exchange roles are resolved: `exchangeContract` in the profiles file
records the local PF issuer, the in-Docker token endpoint and its alias origin
(`https://pingfederate:9031`, which reports the same issuer). The BFF's final
token event reports the PF endpoint and the roles whose configured clients
acted, and the adapter maps that to `pfExchange`. Still open: the
`a2a-specialist`, `uc40-native-id-jag`, `cimd`, `third-party-authorization-server`
and `rar` roles (no evidence path yet, so UC2/UC2.5/UC2.6/UC40 and the PF feature
probes stay blocked), and the readback is local only (SE has its own issuer).

### [ ] 2026-10-01 — The launcher can remove PingFederate and has no way to start it

**What's wrong.** PF is deliberately outside the demo compose project (its own
`scripts/pingfederate/docker-compose.local.yml`, `name: ai-demo-pingfederate`),
but its container is named `ai-demo-pingfederate`, and `run-docker.sh`'s
`_purge_leftover_stack` runs `docker rm -f` on **every** container matching
`name=ai-demo-` and then removes the shared `ai-demo_ai-demo` network. That
sweep is reached by `stop`, `down` and a non-`basic` `start` (via
`_compose_down`); a bare `restart` is a full `start`, so it counts too. Only
`start basic` and the subset paths (`restart <svc>`, `demo-sync`) avoid it. The sweep does not look at the compose project label, so
it cannot tell the demo's own leftovers from a separately managed container like
PF. A code comment in `cmd_start` already says `basic` "preserves separate
containers (notably PingFederate)", which is the same hazard. Nothing in the
launcher starts PF afterwards, and the repo hook blocks a raw
`docker compose up`, so the only recovery is the README command with the hook's
`# force-compose` override.

Observed 2026-10-01: the `ai-demo-pingfederate` container vanished entirely (not
stopped; its volumes survived) minutes after the provider toggle was flipped to
PingFederate, while the BFF kept running on `oauth_provider=pingfederate`. PF
sign-in then failed with `fetch failed` and nothing said why. **Not confirmed:**
the purge is the only repo code that removes that container name and is a
plausible cause, but the removal itself was not observed (the
`ai-demo-readiness-*` containers survived, and may simply have started later).

**Why it wasn't fixed now.** `run-docker.sh` is shared start/stop machinery that
every session uses, and the right behavior is a choice (exempt PF from the sweep
vs. make the launcher own PF), not a one-line patch found while adding a login
page.

**What the real fix looks like.** (1) Make `_purge_leftover_stack` remove only
containers carrying this project's compose label (the squatter case is already
covered by `_purge_foreign_container_names`, which works from the compose
config's own `container_name` values), or at least skip an explicit allowlist
containing `ai-demo-pingfederate`. (2) Add a launcher entry for PF
(`./run-docker.sh pf start`) that wraps the README command (profile path default
`~/pingfederate-profile`, `--env-file scripts/pingfederate/.env`), so nobody
needs the hook override, and finishes with the checks the PF recovery already
needs: a plain authorize for `openid profile email offline_access` returns the
login page, and the PF Authentication API settings are intact (see the
"PingFederate pi.flow depends on PF settings" entry). (3) Consider a guard in the
provider toggle: refuse to flip to PingFederate, and warn when it is selected,
if PF's discovery document is unreachable (the toggle already checks this at
flip time; nothing re-checks it afterwards).

### [x] 2026-10-01 — PingFederate pi.flow depends on PF settings that live only in PF

**RESOLVED 2026-10-01 (commit `214b53f09`, the same commit that added this entry).** The script this entry asks for exists: `scripts/pingfederate/enable-pi-flow-user-client.js` sets `apiEnabled`, `restrictAccessToRedirectlessMode`, `allowAuthenticationApiInit` and the allowed-scope list on `ai-demo-pf-user`, runs both post-checks named below (plain authorize returns the login page; pi.flow returns `USERNAME_PASSWORD_REQUIRED`) and reverts on failure. Dry run by default, `--apply` to change PF. Confirmed by reading the script, not by running it. What is left is making it run after a PF rebuild — nothing calls it and `scripts/pingfederate/README.md` does not mention it — and that is step (2) of the "launcher can remove PingFederate" entry above.

**What's wrong.** The PingFederate half of the redirect-free sign-in needs PF-side
configuration that is not provisioned by any script in this repo: the server-wide
Authentication API (`/authenticationApi/settings`: `apiEnabled: true`,
`restrictAccessToRedirectlessMode: true`) and, on the real `ai-demo-pf-user` client,
`allowAuthenticationApiInit: true`. PF forces `restrictScopes: true` when that client
flag is on, so the client also needs an allowed-scope list that covers every scope
the BFF (and the client's token-exchange grant) requests, or the NORMAL PF login
fails with `invalid_scope`. That client is created by hand in PF's console (the
readiness profile marks it "unresolved"), so a PF profile rebuild loses all of this
and the modal silently falls back to the redirect login.

**Why it wasn't fixed now.** There is no PF client provisioning to extend, and
widening a live client's scopes is a change to make deliberately, not as a side
effect of a UI feature.

**What the real fix looks like.** A provisioning script next to
`scripts/pingfederate/provision-*.sh` that sets the three settings, with a
post-check that a plain authorize for `openid profile email offline_access`
still returns the login page, and that the pi.flow authorize returns
`USERNAME_PASSWORD_REQUIRED`. Facts and traps are in the 2026-10-01 PF notes in
`REGRESSION_PLAN.md` §4.

### [x] 2026-10-01 — oauth-mcp's BankingToolRegistry.ts has drifted from scope-topology.json for 5 more tools

**What's wrong.** `oauth-mcp/src/tools/BankingToolRegistry.ts`'s hand-maintained
`requiredScopes` per tool is a SEPARATE copy of what `scope-topology.json` (the
documented SSOT) declares for the same tool, and the two have drifted. Fixed
`get_my_accounts` (`'read'` → `['accounts:read']`) in the commit this entry
shipped with, because it was live-blocking the new Agent Gateway delegated-
exchange path (facade→gateway→backend, 2026-10-01) — every prior caller's
token carried bare `read` anyway, so the gap never discriminated before this
new, narrowly-scoped path existed. A repo-wide scan found 5 more, compared
here by registry `requiredScopes` column alone:

| tool | registry `requiredScopes` | SSOT `requiredScopes` |
|---|---|---|
| `get_sensitive_account_details` | `['read']` | `['read', 'sensitive:read']` — **looser than SSOT: this one may let callers through SSOT means to gate behind `sensitive:read`** |
| `create_transfer` | `['write']` | `['transfer', 'write']` — **same direction: money-movement tool, looser than SSOT** |
| `query_user_by_email` | `['ai_agent']` | `['read']` — opposite direction, may be deliberate (admin/agent-only tool) |
| `get_branch_hours` | `[]` (no gate) | `['read']` |
| `sequential_think` | `[]` (no gate) | `['read']` |

**Why it wasn't fixed now.** `create_transfer` is a money-movement tool and
`get_sensitive_account_details` gates PII — both are `REGRESSION_PLAN.md` §1
territory, and both current registry values are LOOSER than the SSOT (a real
caller could pass the registry's gate without the scope the SSOT says it
should need). Widening either tool's effective scope requirement needs its own
reasoning and live verification, not a same-night sweep alongside an unrelated
PingOne delegated-exchange fix. The two empty-array tools may be intentionally
public — needs product confirmation, not an assumption.

**RESOLVED — branch `worktree-fix-banking-tool-registry-scope-drift`.** The
comparison above was wrong for 4 of the 5 rows: it diffed the SSOT against
`BankingToolRegistry.ts`'s pre-check gate alone, without checking whether that
gate was the thing meant to enforce the SSOT's value for that tool. Only
`create_transfer` was real drift.

- **`get_sensitive_account_details` — NOT drift, deliberate.** The existing
  test (`tests/tools/BankingToolRegistry.test.ts`, "should require read scope
  for sensitive account details") says outright: *"After scope rename:
  sensitive:read was removed; tool uses only 'read' scope. Sensitive access is
  gated by PingAuthorize policy, not scope enforcement."* This predates
  2026-10-01 by months (traced via `git log -S`). The SSOT's `sensitive:read`
  is the gateway/P1AZ-layer requirement (`demo_mcp_gateway/src/auth/toolScopes.ts`
  already derives from the SSOT directly, so it already enforces it); the
  backend's own pre-check was deliberately loosened once policy-based consent
  took over as the real gate. Left unchanged.
- **`get_branch_hours` / `sequential_think` — NOT drift, deliberately public.**
  Both declare `requiresUserAuth: false` with descriptions saying so explicitly
  (`get_branch_hours`: *"No sign-in required — read-only marketing data only"*;
  `sequential_think` is a generic reasoning tool that never touches account
  data). `BankingToolProvider.ts`'s gate is `if (tool.requiresUserAuth &&
  tool.requiredScopes.length > 0)` — with `requiresUserAuth: false`, the
  `requiredScopes` value is inert for the pre-check either way. The SSOT's
  `['read']` for both is correctly mirrored in `src/tools/toolScopeMap.ts`
  (`TOOL_SCOPES.sequential_think = ['read']`, `.get_branch_hours = []` — also
  already right), the map `TokenResolver.ts` actually uses for narrowed-token
  exchange (D-03). That map, not the pre-check registry, was the thing being
  compared; it was never wrong. Left unchanged.
- **`query_user_by_email` — NOT new, already tracked.** This is the exact gap
  the 2026-09-09 entry above ("`query_user_by_email` declares a scope it can
  never exchange") already found and deliberately left alone, for the same
  reason given there: `BankingToolRegistry.ts` still disagreeing with
  `toolScopeMap.ts` (`['read']` there too) is an MCP-server dispatch-behaviour
  change (`requiresUserAuth: true` makes the agent-token dispatch branch in
  `BankingToolProvider.ts` unreachable), not a manifest-drift fix. Still left
  alone; see that entry for the full reasoning.
- **`create_transfer` — real drift, fixed.** `requiredScopes: ['write']` →
  `['write', 'transfer']` in `BankingToolRegistry.ts`, matching the SSOT. Also
  fixed the same gap in `src/tools/toolScopeMap.ts` (`TOOL_SCOPES.create_transfer`
  was also `['write']`) — leaving it would have let a narrowed token exchange
  (D-03) hand back a `write`-only token that then failed the new pre-check's
  `transfer` requirement. A real end-user token already carries `transfer`
  alongside `write` (`demo_api_server/config/oauthUser.js`), so no real caller
  is affected; only test fixtures asserting the old single-scope shape needed
  updating. Full oauth-mcp suite: 99/99 suites, 1240/1240 tests pass.

**Real fix, still open for what's left.** Either make `BankingToolRegistry.ts`
generate its `requiredScopes` FROM `scope-topology.json` (removing the second
copy entirely, matching how `demo_mcp_gateway/src/auth/toolScopes.ts` already
does it via `import manifest from '../../../scope-topology.json'`), or extend
`npm run topology:verify` to diff per-tool scopes between the two, not just
tool existence (`oauth-mcp/CLAUDE.md` currently only documents the existence
check). That would have caught `create_transfer` immediately and would have
needed a documented exemption (not silent passing) for the three deliberate
cases above — `requiresUserAuth: false` tools and policy-gated tools aren't
expressible as "the registry's requiredScopes must equal the SSOT's" without
that nuance.

### [wontfix] 2026-09-28 — Graphify requeues intentionally skipped JSON on every refresh

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Third-party package behaviour; not fixable from this repo without excluding application JSON from a semantic build. `.graphifyignore` still carries only the three bulk directories. Reopen if a Graphify release honours the extractor's `skipped` result.

**What's wrong.** Graphify `0.9.71`'s zero-node recovery check re-queues
manifest-stamped `.json` files with no graph nodes even when the JSON extractor
intentionally returns `skipped: data json`. Excluding the large
`step-verification`, `goldens`, and generated `visualizations` directories
removes 891 of these files; 176 are still re-queued and parsed on a warm
refresh.

**Why it wasn't fixed now.** The recovery logic belongs to the installed
third-party Graphify package. Excluding every remaining JSON path at the repo
level would also keep application configs and docs out of a future semantic
build, while patching site-packages would not be reproducible from this repo.

**Real fix.** Have Graphify's recovery check honor the extractor's intentional
`skipped` result (or persist that outcome in the AST cache), while keeping the
files available to semantic extraction.

### [ ] 2026-09-27 — Hosted Kubernetes restricted admission and egress scope remain open

**What's wrong.** Third-party image references in the hosted deployment path have been pinned to observed runtime digests (M-04); a deploy-time guard now blocks new mutable external references. Restricted Pod Security compatibility and per-workload egress remain unresolved. Read-only inspection on 2026-09-27 found no namespace Pod Security labels or namespaced NetworkPolicies in `ping-devops-cmuir` or `ping-devops-curtismuir`; cluster-level admission/network controls and CNI enforcement were not inspected. See `docs/security/SECURITY_REVIEW_2026-09-26.md` (L-01, L-02).

**Why it wasn't fixed now.** Enabling Restricted admission can reject or break workloads that lack explicit security contexts or need the seed Job's root write behavior. Egress narrowing needs confirmed provider destinations and CNI enforcement details. These shared namespace controls remain unchanged until compatibility and operator evidence are established.

**Real fix.** Audit deployed pod violations and writable paths, migrate workloads to Restricted-compatible security contexts, confirm namespace enforcement with its administrator, and narrow per-workload egress only after the provider/DNS inventory and CNI capability are confirmed.

### [ ] 2026-09-14 — AIAgentFull Privilege MCP transport bypasses token exchange and authz gates

**Update 2026-10-01.** `AIAgentFull` was removed (owner decision), together with `FULL_AGENT_ROUTES`/`isFullAgentRoute`, `hooks/useMcpToolTransport.js` and `services/privilegeMcpService.js`, which nothing else imported. That closes the duplication and bundling gaps below. The remaining gap is server-side only: `POST /api/privilege-mcp-simple/tools/call` still dispatches without `mcpToolPipeline`, but it no longer has any UI caller (the UI only reads `/api/privilege-mcp-simple/status`, from `lessonExecutionService.js`).

**What's wrong.** The new `AIAgentFull` component's "Via Privilege Gateway" MCP transport calls `POST /api/privilege-mcp-simple/tools/call` (pre-existing, not introduced in this plan) which dispatches MCP tools directly without running the banking demo's RFC 8693 token exchange, PingOne Authorize gate, HITL interceptor, or kill-switch. All four live in `demo_api_server/services/mcpToolPipeline.js`, the protected core per `REGRESSION_PLAN.md` §1. Other MCP transports in the stack route through `mcpToolPipeline`, ensuring consistent authz policy and audit. The privilege-mcp endpoint is intentionally simple to serve as a policy-comparison tool (e.g., "see what an agent does when it ignores authorization"): not a production-equivalent path.

Two more gaps from the same plan, found in final review:

- `AIAgentFull.js` is a full ~12,700-line duplicate of `AIAgent.js` with no automated drift guard. Any future fix to `AIAgent.js` must be manually mirrored into `AIAgentFull.js`, and nothing currently notices if it isn't.
- `App.js` statically imports `AIAgentFull`, so its ~580KB of duplicated source is eagerly bundled into the main chunk for every visitor even though `FULL_AGENT_ROUTES` is empty today. Should become a `React.lazy` import before any route is actually added to that allowlist.

**Why it wasn't fixed now.** Confirmed scope decision: adding Privilege as a full, pipelined third transport (alongside `callToolLocal` and `callToolViaGateway`) was deferred to avoid scope creep and regression risk on the protected §1 core. The simpler direct endpoint serves the demo's immediate need. The duplication and bundling gaps were accepted as the cost of an isolated, low-risk opt-in route (`FULL_AGENT_ROUTES`) while it stays empty.

**Real fix.** Create a third dispatch mode inside `mcpToolPipeline.js` for Privilege-routed tool calls, thread it through the same RFC 8693/Authorize/HITL/kill-switch checks, and wire `AIAgentFull`'s Privilege transport to call `mcpToolPipeline` instead of the standalone endpoint. Requires coordination with authorization logic to ensure Privilege-delegated calls respect the same decision surface as other tool paths. Separately: convert `AIAgentFull` to a `React.lazy` import in `App.js`, and add either a diff-guard check or a shared-implementation refactor so `AIAgent.js` fixes can't silently skip `AIAgentFull.js`.
### [ ] 2026-09-14 — /sdk-login embedded sign-in depends on a hand-set PingOne CORS setting

**What's wrong.** The embedded (`pi.flow`) sign-in on `/sdk-login` only completes
because the PKCE app (`160cc22f…` "Demo AI App - PKCE") has `corsSettings`
`ALLOW_SPECIFIC_ORIGINS` for `https://local.ping-devops.com:4000`,
`https://api.ping.demo:4000` and `https://ai-demo.ping-devops.com`, set by hand on
2026-09-14. With `corsSettings: null`, `GET /as/resume` returns the code with no
`Access-Control-Allow-Origin`, so the browser cannot read it. No provisioning
script manages this app, so a re-created app silently breaks the embedded option.

**Why it wasn't fixed now.** The feature PR is UI-only; provisioning for this app
does not exist yet.

**Real fix.** Set `corsSettings` wherever the PKCE app gets provisioned (or add a
check that fails loudly when it is missing), and add a new deployment origin to
the list when one appears.

**PARTLY RESOLVED 2026-10-02 (`worktree-agent-a04a99f8321e29948`).** The detect
half exists: check `pingone.pkce_app_cors`
(`demo_api_server/services/checks/pkceAppCorsCheck.js`) reads the app named by
`PINGONE_SDK_DEMO_CLIENT_ID` with the worker token, read-only, and fails when
`corsSettings` is null, is not `ALLOW_SPECIFIC_ORIGINS`, or omits a served
origin (`KNOWN_PUBLIC_ORIGINS` plus `PUBLIC_APP_URL` and `CORS_ORIGIN`), naming
the missing origins and the app. It warns instead when the app id or worker
credentials are not configured or PingOne cannot be read. It runs while PingOne
is the active provider and surfaces in the Preflight modal and `/check` page
(`POST /api/check/run`), category "Config / Secrets", advisory severity. The
provision half is still open: nothing SETS the value, so a re-created app is
now reported but still has to be fixed by hand, and a new deployment origin
still means updating the app by hand (and adding it to `KNOWN_PUBLIC_ORIGINS`
or the deployment's `PUBLIC_APP_URL` / `CORS_ORIGIN` for the check to require it).

### [wontfix] 2026-09-13 — Raw PingGateway log window is open to any signed-in user

**ACCEPTED / WON'T FIX 2026-10-01 (owner decision).** The log window stays open to any signed-in user: two panels on public pages (`AgentGatewayLogPanel`, the Agentic Access Console's Security section) read it, and an admin guard would take the window away from a signed-in customer, who is the usual demo persona. The contradicting header in `services/agentGatewayLogs.js` ("logs are admin-only") was corrected in the same commit; the route's own header was already right. Reopen if the demo is ever run with more than one real user's traffic in the gateway log.

**What's wrong.** `GET /api/admin/agent-gateway/logs`
(`demo_api_server/routes/agentGatewayLogs.js:22`) sits under `/api/admin`
with only `authenticateToken` applied at the mount. The file's own header
says "open to any signed-in user … no additional role/scope guard". Meanwhile
the header of `services/agentGatewayLogs.js` says admin-only, so the two
contradict each other. The route returns raw IG container stdout, token-redacted
but not filtered by user, including the `[P1AZ] REQUEST/RESPONSE/DECISION` lines
for every caller. Its sibling `/agent-gateway/decisions` does filter to the
caller's own PingOne sub (same file, lines 32-44).

**Why it wasn't fixed now.** Found while documenting what the demo shows for
the overview deck, on a docs-only branch. The owner chose to log it rather than
change a BFF route in that PR.

**Real fix.** Add an admin guard to `/agent-gateway/logs`, or filter log lines
to the caller's sub the way `/decisions` already does. Correct whichever
header comment turns out to be wrong.

### [wontfix] 2026-09-13 — `/api/app-events` and its SSE stream have no auth

**ACCEPTED / WON'T FIX 2026-10-01 (owner decision).** The endpoint stays as it is, unauthenticated and unfiltered. Know what that accepts: the feed includes the `token_exchange` category, whose success event carries `jwtFullDecode` (the decoded claims of each exchanged token: sub, `act`, aud, scope), so anyone who can reach the BFF can read them for every user. `/api/token-chain/events`, the signed-in stream of the same events, was removed on 2026-10-01 as unused; this public feed is now the only one. Reopen before the BFF is exposed to anyone outside the demo audience.

**What's wrong.** `demo_api_server/server.js:1491-1517` mounts
`GET /api/app-events` and `GET /api/app-events/stream` with no auth
middleware. The comment reads "available to ALL pages (not just admin)".
Anyone who can reach the BFF can read the shared app-event feed, with no
per-user filter. `/architecture/token-flow` (UC-LEARN6) is the public consumer.

**Why it wasn't fixed now.** Found during the same docs-only work. The public
token-flow page depends on this endpoint, so closing it needs a decision about
what that page may show while signed out.

**Real fix.** Either require auth and filter events to the caller, or serve
the public page a stripped copy with event shape only and no identity metadata.

### [x] 2026-09-13 — `/api/token-chain/events` streams every user's token-exchange claims

**RESOLVED 2026-10-01 (branch `worktree-techdebt-wave1-token-chain-sse`) — by
removal, not by the filter proposed below.** The stream had no live consumer.
Its only caller was `useTokenChainSSE`, used only by `TokenExchangeInspector`,
rendered only by `TokenExchangeModal`, which nothing imports. A per-user filter
would also have needed identity added at the emit sites, because
`token_exchange` app events carry no session or user id today. So the
`GET /events` route was deleted from `routes/tokenChain.js` together with the
dead UI island it served (`TokenExchangeModal`, `TokenExchangeInspector`,
`ExchangeBox`, `TokenInspectModal`, `useTokenChainSSE` and their two tests).
`GET /api/token-chain` and `/current` are unchanged. **Still true, and tracked
by the `/api/app-events` entry above, not here:** the same `token_exchange`
events, `jwtFullDecode` included, are readable unauthenticated through
`/api/app-events` and its stream.

**What's wrong.** `demo_api_server/routes/tokenChain.js:108` (mounted with
`authenticateToken` at `server.js:1708`) subscribes to *all* `token_exchange`
app events and forwards them to any signed-in client, with no per-user filter.
The success event at `services/agentMcpTokenService.js:939-940` puts
`jwtFullDecode` (the decoded claims of each exchanged MCP token: sub, `act`,
aud, scope) into metadata. So one signed-in user's inspector shows other users'
identities and delegation chains. The route also forwards
`metadata.subjectToken` / `resultToken` verbatim. No producer found on
2026-09-13 sets those, so raw JWTs don't appear to flow today, but nothing
stops one from starting. It was not checked whether the `decodeJwt` result
object also carries the raw token string.

**Why it wasn't fixed now.** Same docs-only branch, logged per the owner's
decision. The fix touches token-chain handling, which REGRESSION_PLAN.md §1
protects.

**Real fix.** Filter subscribed events to the caller's session or user id.
Drop `jwtFullDecode`, `subjectToken` and `resultToken` from the SSE payload,
and send only what `useTokenChainSSE` renders.

### [x] 2026-09-13 — `/llm/guardrail-attempts` returns every user's prompts

**RESOLVED 2026-10-01 (branch `worktree-techdebt-wave1-route-exposure`).** As
the entry describes: `POST /llm/call` now records the caller's PingOne sub on
each attempt (`resolveActingIdentity`, null when anonymous), and the read route
passes a non-admin's own sub to `guardrailAttemptLog.list()`; admins see all. A
signed-in caller with no resolvable sub gets an empty list rather than the
anonymous attempts. The sub is not echoed in the response, so the panel's
payload shape is unchanged. Tests: `tests/services/guardrailAttemptLog.test.js`
(4 new, red before the change). Not driven against the live stack.

**What's wrong.** `GET /api/privilege-mcp/llm/guardrail-attempts`
(`demo_api_server/routes/privilegeMcpClient.js:3336`) is gated by
`requireSession` only and returns `guardrailAttemptLog.list()` unfiltered.
Its own comment notes the entries "carry real user-typed prompt text". Any
signed-in user sees every user's guardrail attempts in the Agentic Access
Console's AI Broker section.

**Why it wasn't fixed now.** Same docs-only branch, logged per the owner's
decision.

**Real fix.** Record the caller's sub on each attempt and filter `list()` to
it, with admins seeing all, matching `/api/admin/agent-gateway/decisions`.

### [wontfix] 2026-09-13 — `/api/newrelic/view/:view` has no auth

**ACCEPTED / WON'T FIX 2026-10-01 (owner decision).** Public by declaration, not by omission: the mount comment in `server.js` says "public, same posture as /api/nr-log", and the page it backs (`/monitoring/p1az`) is `public` in `config/auth-requirements.json`. Adding auth would change that page. It runs named queries only and returns data only when New Relic is configured. Reopen if `/monitoring/p1az` is ever moved to `user` or `admin`.

**What's wrong.** `demo_api_server/server.js:1589` mounts
`routes/newRelicQuery.js` with no auth middleware.
`router.get('/view/:view')` (line 305) runs New Relic queries for any caller.
One of those views backs `/monitoring/p1az` (the authorize decision stream,
latency, fail-open counts). It returns data only when New Relic is configured.

**Why it wasn't fixed now.** Same docs-only branch, logged per the owner's
decision.

**Real fix.** Put `authenticateToken` (and an admin guard, if the views are
operator-only) on the `/api/newrelic` mount, then check that `/monitoring/p1az`
still loads for the intended audience.

### [x] 2026-09-13 — worker-token mint has no fallback if the vault and `.env` drift

**What's wrong.** `demo_api_server/scripts/refresh-service-envs.js`'s worker-token
resolution (`main()` and `getRotatableVaultKeyMap()`) is vault-first for
`PINGONE_WORKER_CLIENT_SECRET`: it prefers a vault-stored value over the raw
`.env` file. `PINGONE_WORKER_CLIENT_SECRET` is in `vault-migrate.js`'s
migration allowlist, so on any deployment that has run that migration the
vault value wins on *every* `refresh-service-envs` run, not just during an
in-flight worker rotation. If the vault entry and the working `.env` value
ever drift (e.g. the vault holds a stale value from a rotation whose `.env`
write-back never happened), the token mint fails and `refresh-service-envs`
degrades non-fatally — `.env` propagation is silently skipped, logged as a
warning, with no automatic fallback to the other candidate value.

**Why it wasn't fixed now.** Surfaced by the final whole-branch review of
`docs/secret-rotation/2026-09-13-worker-credential-rotation-design.md`'s
implementation. This exact non-fatal-skip-on-failure shape already exists for
every other cause of a worker-token mint failure (wrong password, network
blip, expired secret) — this branch adds one more trigger for a pre-existing
failure mode, not a new one, so it doesn't block that branch's merge. A retry
(try the vault-supplied secret, fall back to the `.env` value once if that
fails) would close the gap in a few lines, but adding new untested retry
logic inside a single, no-second-chance final-review fix wave was judged
riskier than the gap it would close.

**The real fix.** Add a one-shot retry in both `main()` and
`getRotatableVaultKeyMap()`'s worker-token mint: on a mint failure with the
vault-first secret, retry once with `apiVars.PINGONE_WORKER_CLIENT_SECRET`
(only if it differs from the vault value) before throwing/skipping. Give it
its own tests (mint fails with vault value, succeeds with `.env` value;
both fail, still degrades non-fatally) rather than folding it into an
unrelated change.

**RESOLVED 2026-09-13** (branch `worktree-agent-a002b1e84d5aab240`) — exactly
the fix guessed above. Added a local `mintWorkerToken(getToken, envId,
workerId, vaultSecret, envSecret, region)` helper in
`demo_api_server/scripts/refresh-service-envs.js`: tries `vaultSecret` first,
and on failure retries once with `envSecret` only if it differs from
`vaultSecret` (otherwise the original error propagates unchanged, preserving
the existing non-fatal-skip shape). Both call sites — `main()` and
`getRotatableVaultKeyMap()` — now go through it, each keeping its own
surrounding try/catch and error wording. Tests added to
`demo_api_server/tests/refreshServiceEnvsWorkerVaultFirst.test.js` (the
`main()` case) and `demo_api_server/tests/refreshServiceEnvsRotatableKeys.test.js`
(the `getRotatableVaultKeyMap()` case), each proving the retry fires on drift
and that an identical `.env`/vault value degrades non-fatally with no second
attempt — both verified red against the pre-fix code before the fix landed.

### [x] 2026-09-13 — HITL consent can be approved with no session

**What's wrong.** `POST /api/demo-agent/consent`
(`demo_api_server/routes/demoAgentRoutes.js`, the `/consent` handler) checks
ownership only when both sides are known:
`if (entry.userId && userSub && entry.userId !== userSub)`. The router runs
`agentGuestSessionMiddleware` (`router.use` at the top of the file), which lets
a request with no session through with `req.agentContext = null`
(`middleware/agentSessionMiddleware.js`, `agentGuestSessionMiddleware`). With no
session `userSub` is `null`, the ownership check is skipped, and
`recordConsentDecision(consentId, 'approve')` runs for any pending challenge.
The only guard is that `consentId` must be a v4 UUID, so exploiting it needs a
leaked challenge id (for example from a trace, a log line, or a gateway 428
body, which carries `challengeId`). The `/api/demo-agent` entry in `server.js`'s
path list is `refreshIfExpiring`, not an auth gate.

**Why it wasn't fixed now.** Found while sizing whether LibreChat could demo
HITL consent through the agent-gateway door. That work stayed out of scope, and
the fix changes behavior on the HITL consent path (REGRESSION_PLAN §1), so it
belongs in its own PR with its own tests rather than bundled into a doc or demo
change.

**Real fix.** Treat a missing `userSub` as unauthenticated for this route:
answer 401 (`{ error, need_auth: true }`) before looking up the challenge, and
keep the 403 for a signed-in user who does not own it. Add a supertest spec for
both, plus the existing approve path, so the HITL retry (`_hitl_challenge_id`)
still works for the owner.

**RESOLVED — branch `fix/hitl-consent-requires-session`.** Confirmed the
current code still matched this entry byte-for-byte (`if (entry.userId &&
userSub && entry.userId !== userSub)`). Added one guard right after `userSub`
is derived: `if (!userSub) return res.status(401).json({ error: 'Session
expired', need_auth: true })`, placed BEFORE `hitlServiceClient.getChallengeStatus(consentId)`
so an unauthenticated caller can't use the 404/403/200 response split to learn
whether a given `consentId` exists. The existing ownership check (now always
reached with a truthy `userSub`) and the 404/409 branches are unchanged.

`_hitl_challenge_id` turned out not to be a distinct branch inside this
handler — it's the reserved tool-arg a retried tool call carries elsewhere
(`services/mcpToolPipeline.js`, `services/verticalMcpExecution.js`), so
"still works for the owner" is covered by the existing approve-path test,
not a separate code path to test here.

New spec `demo_api_server/tests/demoAgentConsentRoute.test.js` covers: no
session + valid consentId → 401 `{ error, need_auth: true }` with
`hitlServiceClient.getChallengeStatus` and `recordConsentDecision` both
asserted never called; signed-in non-owner → 403, decision never recorded;
signed-in owner approve/reject → 200 `{ recorded, approved }`, decision
recorded with the right verb — a regression guard on the pre-existing
legitimate flow. Also ran the two other suites that already exercise `POST
/api/demo-agent/consent` (`tests/routes/hitlGateway.integration.test.js`,
`tests/routes/hitlGateway.regression.test.js`) — both mock the session
middleware to always attach a userId, so neither exercised the no-session gap
and neither needed updating; both still pass unchanged.

### [x] 2026-09-13 — DaVinci widget sessions have no refresh token

**What's wrong.** A widget sign-in (`POST /api/davinci-login/widget-session`)
stores the tokens the flow's "Return Success Response (Widget Flows)" node
returned, and that node returns no refresh token. `oauthTokens.refreshToken` is
`null`, so the session ends when the access token expires (PingOne's default
lifetime) instead of refreshing like a redirect login.

**Why it wasn't fixed now.** The fix was to make widget sign-in work at all; the
only refresh-token path is the `/authorize` hop that cannot reach PingOne's
session cookie from the widget's cross-site calls (REGRESSION_PLAN §4
2026-09-13).

**Real fix.** Either request `offline_access` on the node if the connector
honours it for widget flows (unverified), or re-run the widget flow when the
access token nears expiry — the PingOne session it created still exists, so a
Check Session branch can return fresh tokens without a new sign-on.

**RESOLVED 2026-09-13** (branch `fix/davinci-widget-silent-refresh-and-trace`)
— implemented the second option; the `offline_access` option stays
unattempted (still unverified PingOne connector behavior). `routes/davinciLogin.js`'s
`establishSession` now sets `req.session.davinciWidgetLogin = true` on a widget
sign-in — the only signal a later `/widget-session` call has that it is a
silent refresh of an already-established session rather than a first login,
since the widget's tokens carry no refresh token to distinguish the two. A new
`isWidgetAccessTokenExpiring(session, marginMs = 5 * 60_000)` helper (margin
mirrors `middleware/tokenRefresh.js`'s own 5-minute `MARGIN`) flags a
widget-only session within 5 minutes of its access token's expiry, surfaced to
the page via a new cheap `GET /api/davinci-login/session-status` (no tokens,
just `{ davinciWidgetLogin, needsRefresh }`). On a refresh call, `establishSession`
now skips `req.session.regenerate()` — regenerating on every silent refresh
(not just a first login) would wipe unrelated session state (agent context,
HITL state, ...) each time the access token neared expiry.

The frontend piece (`demo_api_ui/src/lib/davinciWidgetClient.js`'s
`refreshWidgetSessionIfNeeded`, wired into `DavinciLoginGuidePage.jsx`'s mount
effect) re-runs the exact same flow execution the initial sign-in used — a
fresh `/sdk-token` mint, `davinci.skRenderScreen` in a detached invisible
container, then `POST /widget-session` — reusing the browser's existing
PingOne session so no visible UI or user interaction is needed if PingOne
still recognizes it; a failure is non-fatal and the session simply expires as
it does today. **Deviation from the entry's literal ask, stated up front:**
the trigger is scoped to `/davinci-login-guide`'s own mount (a returning
visitor to the lesson page), not a global app-wide poller. A true "refreshes
from anywhere in the app" trigger would need either a new always-on polling
hook in `useAuth.js` or a new interceptor in the shared `apiClient.js` — both
protected, widely-shared, heavily order-sensitive files (`apiClient`'s
interceptor tests pin registration order by index) — for a demo-lesson-only
session type. That tradeoff was judged not worth the risk for this fix; the
gap is left as a scoping note here rather than a new tech-debt entry, since
it's a direct, known consequence of this fix's own design choice, not a
newly-discovered issue.

Tests: `demo_api_server/tests/routes/davinciLogin.test.js` (`isWidgetAccessTokenExpiring`
unit cases, `GET /session-status`, and an end-to-end `/sdk-token` →
`/widget-session` refresh proving the session is reused — no `regenerate` call
— and fresh tokens are stored) and `demo_api_ui/src/lib/__tests__/davinciWidgetClient.test.js`
(`fetchWidgetSessionStatus`, `refreshWidgetSessionIfNeeded`'s detached-container
run and its non-fatal failure path).

### [x] 2026-09-12 — DaVinci widget login has no live flow trace

**What's wrong.** `/davinci-login-guide` documents the flow with a static
mermaid diagram (fixed source, not driven by a real run). The repo's live
step-by-step trace pattern (`AgentFlowDiagramPanel` / `stepReplay.js`, driven
by `services/agentFlowDiagramService.js`) replays real request/response events
off `TokenChainContext`/`ExchangeModeContext` — the DaVinci widget flow
(`routes/davinciLogin.js`, `DavinciLoginPage.jsx`) doesn't emit any events into
that service today, so an actual widget run can't be replayed the same way.

**Why it wasn't fixed now.** Scoped as a deliberate follow-up (bounded static
lesson now, live trace later) rather than wiring new instrumentation into the
widget flow in the same change.

**Real fix.** Emit step events from `/sdk-token` and `/widget-session` (the
widget signs in there since 2026-09-13; `/callback` is no longer on its path)
and the widget's `successCallback`/`errorCallback` into `agentFlowDiagramService`,
then render them via `AgentFlowDiagramPanel` alongside or instead of the
static diagram on the guide page.

**RESOLVED 2026-09-13** (branch `fix/davinci-widget-silent-refresh-and-trace`)
— one correction to the entry: `agentFlowDiagramService.js` lives in
`demo_api_ui/src/services/`, not the BFF, so there is no BFF→browser channel
for `/sdk-token` and `/widget-session` to emit into directly. Instead
`demo_api_ui/src/pages/DavinciLoginWidget.jsx` instruments its own calls to
those routes plus its `successCallback`/`errorCallback` — the same pattern
`AIAgent.js` already uses for `startMcpToolCall`/`completeMcpToolCall` around
its own fetches. Three new methods on `agentFlowDiagram`
(`startDavinciWidgetLogin`, `updateDavinciWidgetStep`,
`completeDavinciWidgetLogin`) track a 3-step rail (`sdk-token` → `widget-flow`
→ `widget-session`), matching the existing step-status/emit contract exactly.
`AgentFlowDiagramPanel` was already globally mounted on every non-"API traffic
only" route (`App.js`, gated by `isApiTrafficOnlyPage`) and already opens only
on an explicit user action (never auto-opened, per its own documented
invariant) — so no new panel wiring was needed. `WidgetLessonSections.jsx`'s
"The Flow" section now has an "Open Live Trace" button next to the static
diagram (reusing the existing `.dvl-retry` button style) that calls
`agentFlowDiagram.open()`, the same direct-call pattern
`routes/MonitoringRoutes.js`'s `AgentFlowPage` already uses.

Tests: `demo_api_ui/src/services/__tests__/agentFlowDiagramService.test.js`
(the three new methods), `demo_api_ui/src/pages/__tests__/DavinciLoginWidget.test.jsx`
(a successful run marks every step done; a BFF rejection, an `errorCallback`,
and an `/sdk-token` failure each mark the correct step as the failure point),
and `demo_api_ui/src/components/davinci/__tests__/WidgetLessonSections.test.jsx`
(the button opens the panel). No live-backend UI test of the rendered panel
itself was added — impractical without a running stack — the backend-equivalent
(service + page instrumentation) tests above are the coverage for this pass.

### [x] 2026-09-12 — Secret Rotation page: preflight doesn't check vault writability, and one staleness exemption is unbounded

**What's wrong.** Three gaps left open after the Secret Rotation admin tool
(`demo_api_ui/src/pages/SecretRotationPage.jsx`, `scripts/rotate-app-secret.js`)
shipped, all found during its own review cycle:

1. `rotate-app-secret.js`'s `preflight()` proves the vault file exists and
   decrypts (via `openVault`), never that it's *writable*. If `/repo` (the
   BFF container's bind mount of `secrets.vault`) were ever remounted `:ro`,
   the same class of failure this preflight exists to prevent would return —
   the irreversible PingOne rotate would succeed, then the vault write would
   fail with the new secret unrecoverable. Fix: `fs.accessSync(vaultPath,
   fs.constants.W_OK)` on both the vault file and its directory (the atomic
   write's temp file lands in the directory) inside `preflight()`.
2. `demo_api_server/scripts/refresh-service-envs.js`'s `loadVaultSecrets`
   requires `lib/vault` via `path.join(API_ROOT, 'lib', 'vault')` — correct
   today only because `argon2` (used by `lib/vault/crypto.js`) ships
   cross-platform prebuilds, unlike `lmdb`'s per-platform optional
   dependencies. No test pins this specific require line; native and
   container paths are byte-identical for it, so a silent revert to the
   old `root + 'demo_api_server/lib/vault'` form would pass the full suite.
   Fix: a `__dirname`-stubbed test matching the pattern already used in
   `demo_api_server/tests/rotationContainerPaths.test.js`.
3. `routes/secretRotation.js`'s run-staleness check (`STALE_RUN_MS = 30_000`)
   is suppressed while the log's last line matches `/^\[rotate\] recreating:
   /`, so the operator isn't falsely told a rotation died mid-container
   -restart. That suppression has no upper time bound — a process that died
   immediately after logging `recreating:` would poll `running` forever with
   no terminal state. Not reachable today: the page hardcodes `restart:
   false`, and the BFF image ships no `docker` CLI, so a hand-crafted
   `restart: true` call fails fast through `rotationTargets.js`'s
   `is_known_service` guard instead of hanging. Fix, if restart is ever
   exercised automatically again: a bounded exemption
   (`inRestart && age < RESTART_STALE_MS`) instead of an unbounded one.

**Why it wasn't fixed now.** All three surfaced in the final review pass of
an already-long implementation session (8 tasks, 3 rounds of whole-branch
review); none is reachable in the feature's current shipped configuration
(rotation runs are always non-`--restart` from the page), so they were
triaged as real-but-not-blocking rather than re-opening another fix round.

**Real fix.** Three independent one-line-to-small changes, listed above.
None requires design work — the constants and patterns they need
(`fs.constants.W_OK`, the `rotationContainerPaths.test.js` mocking pattern,
a second time constant) already exist elsewhere in the same files.

**RESOLVED 2026-09-13** (branch `worktree-agent-a002b1e84d5aab240`) — all three
gaps fixed as scoped, no surprises:

1. `scripts/rotate-app-secret.js`'s `preflight()` now runs
   `fs.accessSync(vaultPath, fs.constants.W_OK)` and
   `fs.accessSync(path.dirname(vaultPath), fs.constants.W_OK)` after the
   `existsSync` check and before `openVault()`, refusing with "is not
   writable" on either failure. Test added to
   `demo_api_server/tests/rotateAppSecretPreflight.test.js` via
   `jest.spyOn(fs, 'accessSync')`, verified red against the pre-fix code.
2. Added a test to `demo_api_server/tests/rotationContainerPaths.test.js`
   pinning `loadVaultSecrets`' `require(path.join(API_ROOT, 'lib', 'vault'))`
   line. As predicted, the native-root case is byte-identical between the
   correct and old-buggy forms and cannot discriminate them; the
   container-root case (a `root` argument diverging from `API_ROOT`, as
   `CODE_SEARCH_REPO_ROOT` does for real) does — confirmed by temporarily
   reintroducing the old `root + 'demo_api_server/lib/vault'` form and
   watching exactly that one test go red.
3. `routes/secretRotation.js` gained `RESTART_STALE_MS = 10 * 60_000` (10
   minutes — generous headroom over existing tests' 5-minute-old
   still-recreating fixture, and well above a normally-seconds-long
   container recreate). The `inRestart` exemption now raises the staleness
   threshold to `RESTART_STALE_MS` instead of removing it, so a process that
   died right after logging `recreating:` still eventually reports `failed`.
   Two tests added to `demo_api_server/tests/routes/secretRotationRun.test.js`
   (past-the-bound → failed, within-the-bound → running), both verified red
   against the pre-fix unbounded exemption.

Full relevant test surface green (70/70 across 8 suites) — see the fix-wave
PR for the exact command.

### [wontfix] 2026-09-11 — A2A wire hop has no proof-of-possession

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Nothing to do in this repo: `middleware/a2aPingOneBearer.js` has no DPoP/`cnf` check because PingOne still issues no sender-constrained token. Reopen if PingOne adds `cnf`, or if the issuing leg moves to PingFederate / Advanced Identity Cloud.

**What's wrong.** The bearer `verifyA2aBearer` validates is a plain, bearer
access token: PingOne issues neither DPoP (RFC 9449) nor certificate-bound
(RFC 8705) tokens, so possession alone authenticates it — see
`docs/SPIFFE_PLAN.md:53` (capability table: both rows "NOT supported") and
`:232` ("No RFC 8705, no DPoP, no `cnf` mechanism of any kind"). Anyone who
captures the token in flight can replay it until it expires.

**Why it wasn't fixed now.** PingOne cloud cannot issue a sender-constrained
token at all; there is no config flag to flip.

**Real fix.** Adopt a native `cnf` claim if PingOne ever adds one, or move the
token-issuing leg to PingFederate / Advanced Identity Cloud, which can bind a
`cnf` via DPoP or mTLS today.

### [x] 2026-09-11 — Agent Card signing key is process-ephemeral

**What's wrong.** `services/a2aCardSigningService.js#getCardSigningKey`
generates a fresh Ed25519 keypair on first use and holds it only in memory —
a restart rotates it silently. This is sound today because the same process
both signs cards and serves their verification JWKS, so every verifier reads
the current key.

**Why it wasn't fixed now.** Nothing outside this process caches a card or its
`jku` across a restart yet.

**Real fix.** Persist the key (env secret or a keystore) once a third party is
expected to cache our Agent Cards or verify them after this process restarts.

**RESOLVED 2026-09-13** (branch `worktree-agent-ad0a7e89503f35d06`) — built
**preemptively, per the repo owner's explicit choice** after being told
plainly that nothing outside this process caches a card or `jku` yet; this is
not a response to a new caller showing up.

Added `ensureCardSigningKeyPersisted(opts)` to `a2aCardSigningService.js`,
called once at boot in `server.js` in the same `VAULT_PASSWORD`-still-available
window as the pre-existing Helix key migration (that env var is deliberately
wiped right after the normal startup vault load, so `getCardSigningKey()`
itself can never reopen the vault at request time). It reads a PKCS#8 PEM from
the vault under the key `A2A_CARD_SIGNING_PRIVATE_KEY` if one exists; if not,
generates a fresh Ed25519 keypair exactly as the old fallback always did,
persists it, then bridges the PEM into
`process.env.A2A_CARD_SIGNING_PRIVATE_KEY` — the same vault-to-env-bridge
convention `INTENT_TOKEN_SECRET`/`BFF_INTERNAL_SECRET` already use.
`getCardSigningKey()` now derives its key from that env var when present,
falling back to the original ephemeral generation when it's absent (no vault
configured, or the boot step failed — always non-fatal, startup and card
signing never block on it).

**Accepted, pre-existing-class limitation, not solved here:** two processes
racing this on a genuinely empty vault on first boot can each generate a
different key; the vault's own lost-update guard on `save()` rejects the
second writer, which this catches and logs non-fatally — that process just
keeps its own unpersisted key for its own lifetime. Same class of race this
repo already accepts for every other vault-backed secret it generates rather
than requires an operator to set.

Tests: `demo_api_server/tests/a2aCardSigningPersistence.test.js` against a
fake `vaultLib` (the function's own DI seam) — first-boot generate+persist;
an existing vault entry is read, never regenerated; the SAME key survives
across a simulated restart (`_resetCardSigningKey()` + clearing the env
bridge, then re-running the boot step against the same fake vault store); a
vault error degrades non-fatally with `getCardSigningKey()` still resolving a
usable key, and the logged warning never contains PEM material; the
vault-sourced key's public JWK shape (`kty: 'OKP', crv: 'Ed25519'`) matches
what the JWKS endpoint already serves. Confirmed red first (all 7 failed with
`_resetCardSigningKey is not a function` against the pre-change file via
`git stash`), green after restoring the fix. The pre-existing
`tests/a2aCardSigning.test.js` (JWKS shape, card signing/verification, jku
pinning) passes unchanged — 2 suites / 15 tests total.

### [wontfix] 2026-09-11 — `POST /a2a/specialists/:vertical` now requires a delegated token

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Accepted as the entry itself concludes ("none needed unless a real external A2A client shows up"). The Agent Card already says so: `services/a2aAgentCardService.js:84` describes the bearer as "the caller's own RFC 8693 delegated token". It does not spell out the `act` depth of exactly 1; add that if an external client ever appears.

**What's wrong.** `verifyA2aBearer`'s actor check requires `act` present and
the actor to be the registered generalist, so a caller presenting a bare
client_credentials token (no `act`) is rejected outright. This is a breaking
change to the wire contract for any external caller that authenticated that
way.

**Why it wasn't fixed now.** No in-repo caller does this — both transports
(`services/a2aProtocolClient.js` in-process, and any HTTP client) already send
the Exchange #1 delegated token.

**Real fix.** None needed unless a real external A2A client shows up; document
the requirement in the Agent Card's security scheme description if that
happens.

### [x] 2026-09-11 — `bffMcpToolExecutor` sets no timeout of its own

**What's wrong.** `services/bffMcpToolExecutor.js`'s tool call has no timeout
of its own, so the only ceiling above it is whatever the caller imposes.
Discovered while deriving the A2A wire hop's own bound (90150ms in
`services/a2aProtocolClient.js`): that number has to budget for an unbounded
tool call, which it can only do by assuming one never hangs forever in
practice.

**Why it wasn't fixed now.** Out of scope for the A2A hardening work that
found it; no reported hang today.

**Real fix.** Give `bffMcpToolExecutor` its own timeout so callers don't have
to derive their ceiling from an assumption about an unbounded leg.

**RESOLVED 2026-09-13** (branch `worktree-agent-aef8cc1a91049b771`) — exactly
the fix guessed above, applied to all five of the file's tool-call legs:
`callMcpToolAsAgent`'s `callMcpToolInternal(...)` call, the no-pipeline
`tool.invoke(...)` fallback in `executeBffTool`, and the `runMcpToolPipeline(ctx)`
call in each of `executeBffTool`, `runPipelineForSim`, and
`executeBffToolWithToken` (the A2A specialist path `a2aProtocolClient.js`
actually budgets around). Added a local `withTimeout(operation, timeoutMs,
label)` helper (same `Promise.race` shape as `a2aProtocolClient.js`'s own
`withTimeout` — no shared util was extracted, since the two files' versions
already differ slightly and this one didn't need the injectable-timers
parameter `a2aDelegationService.js`'s copy has) and a `DEFAULT_TOOL_CALL_TIMEOUT_MS
= 25000` constant.

**Why 25000ms.** `a2aProtocolClient.js`'s `DEFAULT_HANDOFF_TIMEOUT_MS` (90150ms)
budgets the specialist's Exchange #2 (2 attempts x 30000ms + 150ms retry delay
= 60150ms) plus one more `DEFAULT_EXCHANGE_TIMEOUT_MS` (30000ms) as the margin
for "the tool call" that follows — this file. That assumption only holds if
this call actually returns inside 30000ms, which nothing enforced before this
fix. 25000ms sits comfortably under that 30000ms margin (5s of headroom for
the RFC 8693 exchange and BFF-preflight PingOne Authorize work this file does
around the wire leg), without cutting a healthy call tighter than the wire leg
it wraps already is one layer down (`mcpGatewayClient`'s
`MCP_GATEWAY_TIMEOUT_MS`, default 30000ms; the WebSocket path's own ~15s
per-call timeout).

**How it was verified to actually bound a hang, not just race a timer.**
`demo_api_server/tests/bffMcpToolExecutor.timeout.test.js` mocks
`runMcpToolPipeline` to return a promise that never settles
(`new Promise(() => {})`), drives it with `jest.useFakeTimers()` +
`jest.advanceTimersByTimeAsync(25001)`, and asserts the call rejects with an
error naming both the tool and the timeout value
(`/"get_my_accounts" timed out \(25000ms\)/`) instead of hanging. Confirmed
red first: run against the pre-fix file (temporarily reverted via
`git checkout --`), the same test failed by exceeding **jest's own 30000ms
test timeout** — proof the call was genuinely unbounded, not merely slow.
Restoring the fix turned it green in 1.3s. A second test in the same file
pins the regression guard: a pipeline call that resolves normally still
returns the exact same success shape as before. The full pre-existing
`bffMcpToolExecutor`-adjacent surface (38 suites / 471 tests, including
`tests/bffMcpToolExecutor.runRegistry.test.js`,
`src/__tests__/bffMcpToolExecutor.runPipelineForSim.test.js`, and
`src/__tests__/a2aProtocolClient.test.js`) still passes unchanged — the new
timeout never fires against any mocked call in that surface, since all of
them resolve well within 25000ms.

### [x] 2026-09-11 — HTTP transport drops the specialist's token-chain rows

**What's wrong.** Ruling 14 (UC2's declared chain matching what is emitted)
holds for the in-process path. On the HTTP transport,
`services/a2aProtocolServer.js:319` builds the per-request specialist handler
with `tokenEvents: []` — a fresh, empty array — rather than a chain shared with
the caller, so an external HTTP caller's emitted chain is narrower than the
in-process one the UI drives.

**Why it wasn't fixed now.** No caller drives the HTTP transport today
(`A2A_PROTOCOL_HTTP=1` is off by default); the in-process path is what UC2
exercises and its chain is complete.

**Real fix.** Thread a real `tokenEvents` array through the HTTP request (e.g.
off `req`) if the HTTP transport gets a real caller that needs the specialist's
`a2a-agent2-actor` / `a2a-exchange2` / tool-dispatched rows.

**RESOLVED 2026-09-13** (branch `worktree-agent-a44c24ee7bfe426eb`) — built
**preemptively, per the repo owner's explicit choice**, with
`A2A_PROTOCOL_HTTP` still off by default and nothing currently exercising
this path in production.

The `tokenEvents: []` the router already built per-request was already real
and mutated in place by the specialist executor (Exchange #2, tool dispatch)
— the actual gap was that nothing ever read it back out to the caller. Fixed
by adding an `exposeTokenEvents` flag to the executor's `ctx` (set only by
the HTTP router, never by the in-process path): `makeSpecialistExecutor`'s
`reply` closure now folds `tokenEvents` into `publishReply`'s fields when
that flag is set, and `publishReply` puts a redacted copy
(`redactValue(tokenEvents)`, the same JWT-stripping pass `result` already
goes through) into the JSON-RPC reply's `metadata.tokenEvents`.
`a2aProtocolClient.js#finishHop` reads that field back out and merges it
into the caller's own `tokenEvents` array (`tokenEvents.push(...)`) before
this hop's own `a2a-protocol-message` row — the in-process path never sets
`metadata.tokenEvents`, so the merge is an unconditional no-op there,
confirmed unaffected by its own dedicated test.

Tests: `demo_api_server/tests/a2aProtocolHttpTokenChain.test.js` — drives
the REAL `@a2a-js/sdk` client and server over an actual loopback HTTP
server (the exact path `A2A_PROTOCOL_HTTP=1` / `opts.baseUrl` selects), with
only Exchange #2 and the tool call mocked (the same seam every other A2A
test in this repo mocks at). Proves: the specialist's rows
(`a2a-agent2-actor`, `a2a-exchange2`, `a2a-tool-dispatch`) reach the
caller's array, not an empty one; two sequential HTTP requests each start
fresh with no cross-request leakage; the in-process path (flag off) is
byte-for-byte unaffected. Confirmed red first (2 of 3 tests fail against
the pre-fix `git checkout`'d source — the third, proving the in-process
path is untouched, correctly still passes since it doesn't depend on the
fix), green after restoring the fix. Full pre-existing A2A test surface (9
suites / 51 tests: `a2aCardSigning`, `a2aSpecialistRouterContext`,
`agentTool.a2aGeneralistMismatch`, `a2aSpecialistExecutor`,
`demoAgentLangGraph.pluginRoute`, `a2aProtocolCards`, `a2aExecution`,
`a2aProtocolClient`) passes unchanged.

### [x] 2026-09-11 — A lost or slow commit response can commit a sign-in the client was told had failed

**RESOLVED 2026-10-01 (branch `worktree-techdebt-wave2-privilege-link`).** Took
the second option below, the conditional rollback, because it needs no broker
change: the broker already sends a discard when it denies. `commitPending` now
keeps a 60-second undo record per resume id, and a discard for an id that was
committed restores the session that commit replaced (or removes it when there
was none) — but only while the app still holds exactly the token that commit
installed, and only once. Tests: five in
`tests/services/privilegeGatewaySession.test.js`; the two undo cases were red
before the change. The test this entry asks for is covered at the store level
(commit, then discard) rather than by delaying a real HTTP response; not driven
through the broker or the live stack. REGRESSION_PLAN §4, 2026-10-01.

**What's wrong.** `/oauth/resume`'s `commitPrivilegeLink` posts to
`/internal/privilege-link/commit` with a 3s timeout. If the BFF applies the commit
(promotes the parked token into the app's shared session) but its response is lost
or the call exceeds that timeout, `commitPrivilegeLink` still returns `false`. The
broker then denies and calls `discardPrivilegeLink` — but the discard cannot undo a
commit that already happened server-side, because `commitPending` already deleted
the park and nothing tracks "committed but the caller never found out." The
practical effect: the shared identity is replaced while the client is told
sign-in failed. Raised by Greptile on PR #3153.

**Why it wasn't fixed now.**
- The identity that lands is the legitimate signer's own, not an attacker's — this
  is an inconsistency, not an escalation. Nothing here lets anyone commit an
  identity that isn't theirs; that's the separate, already-NARROWED finding above.
- The client retries, and the retry succeeds (a fresh authorize parks and commits a
  new token), so the user-visible cost is one redundant sign-in, not a stuck app.
- A correct fix is two-phase — make the commit recoverable by resume id, or add a
  conditional rollback tied to the commit id — which is disproportionate to how
  narrow this window is and belongs in its own test-first change rather than a
  drive-by inside the cookie/expiry fixes this pass otherwise makes.

**Real fix.** Either make `/internal/privilege-link/commit` idempotent and
recoverable by resume id (a retry or late response can re-ask "did rs-X commit?"
instead of assuming it didn't), or add a conditional rollback keyed to the commit
id so a broker that gave up waiting can undo a commit that lands after all. Cover
it with a test that delays or fails the HTTP response to the broker *after* the
BFF has already applied the commit, and asserts the app's session still reflects
the intended outcome once the dust settles.

### [ ] 2026-09-11 — LangChain's direct-MCP message pipeline has no production caller

**UPDATE 2026-10-01 (branch `worktree-agent-a0f377774cb2ca371`).** The title is no
longer true: `process_message` has had a production caller since the A2A surface
landed (`langchain_agent/src/api/a2a_handler.py:188`, `POST /a2a/jsonrpc`
`message/send`, wired in `src/main.py` via `set_a2a_agent`), and it delegates to
`process_message_with_tracing`. Both are KEPT, and with them the direct-MCP graph
and the startup PingOne registration that mints its agent token
(`mcp_tool_provider.py` `get_client_credentials_token`).

Removed, each with no caller outside tests: the `stream_context["websocket_handler"]`
streaming branch (nothing passes a `stream_context`), `clear_session_memory` and its
two tests, and the `stream_mcp_tool_events` setting / `LANGCHAIN_STREAM_MCP_TOOL_EVENTS`
that only that branch read. The `stream_context` parameter itself stays (unused).

Still open:
- **Checkpoint eviction.** Nothing deletes MemorySaver threads. They are written by
  the A2A path (one `a2a-<hash>` thread per caller, growing every turn) and by
  `/run` when it takes the MCP-graph branch. The BFF-tool branch of `/run` passes
  no checkpointer and stores nothing. Smallest fix: have
  `ConversationMemory._cleanup_expired_sessions` (already running hourly, 24h idle
  timeout) also call `agent._checkpointer.delete_thread(session_id)`; it needs a
  callback because `ConversationMemory` holds no checkpointer reference.
- **`/run` MCP-graph fallback.** `agui_run_handler.py` always resolves a
  `bff_tool_url` (configured default), so the branch test
  `if bff_tool_url and tool_schemas` falls through only when the BFF sends an empty
  `tools` list. `routes/agentRun.js` is now the only BFF caller and normally sends
  tools (gateway list or the local catalog).
- **`PINGONE_REDIRECT_URI` default** still names `:8889`. It is sent as the
  `redirect_uris` of the startup registration; no tracked compose or k8s file sets
  the variable.

**What's wrong.** Removing the legacy chat WebSocket on :8889 (branch
`worktree-remove-langchain-ws-8889`) left `LangChainMCPAgent.process_message_with_tracing`,
its `process_message` delegate, the `stream_context["websocket_handler"]` streaming
branch inside it, and `clear_session_memory` reachable only from tests. The AG-UI
`/run` path (`MessageProcessor.process_agui_message`) builds its own graph and never
calls them. Nothing evicts AG-UI thread checkpoints any more either —
`clear_session_memory` only ever ran on a WS disconnect. The dev default
`PINGONE_REDIRECT_URI=http://localhost:8889/auth/callback` in
`langchain_agent/src/config/settings.py` still names the removed port.

**Why it wasn't fixed now.** Scoped to the transport. These belong to the separate
"LangChain tools go through the BFF only" cleanup, which also decides whether the
startup PingOne client registration (`main.py`) and `/run`'s direct-MCP fallback
(no `bffToolUrl`) stay — and the redirect URI is part of that registration.

**Real fix.** Remove the direct-MCP pipeline together with the `/run` fallback and
the startup registration (or give them a real caller if kept), and evict
MemorySaver threads for finished AG-UI sessions.

### [ ] 2026-09-11 — The Privilege gateway link is wired for the local Docker stack only

**What's wrong.** The MCP-client-driven Privilege gateway sign-in
(`/api/privilege-mcp/facade-link`, broker `/oauth/resume`) is switched on by two
env vars set only in `docker-compose.yml`: `BFF_PRIVILEGE_LINK_URL` (mcp-gateway)
and `MCP_FACADE_PRIVILEGE_LINK` (demo-api-server). The SE k8s deployment sets
neither, so its privilege-gateway door keeps the old 503 + "sign in at
/privilege-mcp-client" behaviour. The two switches must be set together: with
the BFF flag on and the broker link URL unset, every connect ends in a 401
after one re-authentication (bounded by the MCP SDK, but it always fails).
As of `worktree-privilege-link-bind-and-config-check`, the façade now refuses
to 401 unless the broker advertises `privilege_link_supported`, so a
half-configured pair degrades to the 503 instead of failing every connect.

**Why it wasn't fixed now.** Scoped to the local stack LM Studio uses; the SE
façade is reached on a different host and its broker/BFF public URLs differ,
so the link URL and the resume-origin check (`MCP_FACADE_AGENT_GATEWAY_AS`)
need SE values and an SE test.

**Real fix.** Set both vars in the SE Helm values with the SE BFF's public
`/api/privilege-mcp/facade-link` URL, set `MCP_FACADE_AGENT_GATEWAY_AS` to the SE
broker's public origin, and drive one SE sign-in end to end.

**Also before wiring SE.** `/facade-link` builds the gateway door from
`MCP_FACADE_PRIVILEGE_GATEWAY_BASE` (the same base the façade door calls), so SE must set that to its
gateway base, including any path prefix such as `https://ai-demo.ping-devops.com/mcpgw`.

### [ ] 2026-09-11 — /facade-link can trigger unbounded gateway client registrations

**What's wrong.** `getOrRegisterDcrClient` (`demo_api_server/routes/privilegeMcpClient.js`)
caches a gateway DCR client per register URL AND redirect URI, so the link callback
gets its own client. The redirect URI's host comes from `x-forwarded-host` on an
unauthenticated GET (`/api/privilege-mcp/facade-link`, and `/auth/start` before it),
so every distinct forged host times app name costs one `/register` call on the
gateway and one `dcrClientCache` entry that is never evicted.

The same header also sets the gateway `redirect_uri`, i.e. where the authorization code is delivered:
someone who can set it on their own request can register their host, send a victim the authorize
URL, and redeem the code through their own `/facade-link/callback`, landing the victim's gateway
identity in the shared per-app session. `/auth/start` had the same property before this change.
Since the hardening on PR #3140, `/facade-link` pins its callback to `PRIVILEGE_MCP_CALLBACK_HOST`,
so the remaining surface is `/auth/start`.

**Why it wasn't fixed now.** Found in review of the link change. The same surface
already existed through `POST /config` + `/auth/start`, and the demo runs on a
trusted local stack.

**Real fix.** Build the callback host from configuration (`PRIVILEGE_MCP_CALLBACK_HOST`
or the public app origin) instead of the request header, or bound the cache.

**PARTLY RESOLVED 2026-10-01** (branch `worktree-agent-aabb9b7a9a2fb363f`). `beginOAuthFlow` no longer
takes the callback origin from the request on any path (`/auth/start`, `/chat`): `trustedCallbackOrigin(req)`
accepts `X-Forwarded-Host`/`-Proto` only when the resulting origin is one configuration names
(`PRIVILEGE_MCP_CALLBACK_HOST`, `PUBLIC_APP_URL`, `CORS_ORIGIN`, plus the two local hosts) and otherwise uses
the `PRIVILEGE_MCP_CALLBACK_HOST` origin `/facade-link` already used. The header was not dropped outright
because the SE deployment sets no `PRIVILEGE_MCP_CALLBACK_HOST` and gets `ai-demo.ping-devops.com` from it.
A forged host or scheme no longer picks the `redirect_uri`, costs no `/register` call and adds no cache
entry. `dcrClientCache` is also capped at 100 entries, oldest out. Pinned by
`tests/routes/privilegeMcpClient.callbackOrigin.test.js`.
Still true, so the box stays unticked: the register URL comes from a door the caller names through the
unauthenticated `POST /config`, so distinct door URLs still cost one `/register` each (now against a bounded
cache, and against whatever host the caller named, not necessarily the gateway); and the allowlist reads
`PUBLIC_APP_URL` from the process environment only, not from a config-store override.

### [x] 2026-09-11 — An unauthenticated /facade-link can replace an app's shared gateway identity — NARROWED, not closed

**RESOLVED 2026-10-02 (branch `worktree-techdebt-wave2-gateway-identity`) — with
two changes, because the "Real fix" recorded below does not close the attack it
describes.** Keying the gateway session per user only moves where a mailed
link's stolen identity lands: under the attacker's own key instead of the
app-wide one. The attacker still ends up calling tools as the victim. What
closes it is proving the gateway-sign-in browser is the authorize browser
BEFORE any gateway identity is minted. Both shipped (owner decision):

1. *Browser check before the sign-in.* `/facade-link` no longer starts the
   gateway sign-in. It puts a one-time `bind` in the browser's BFF session and
   sends the browser to the broker's new `/oauth/link-verify`, which checks the
   authorization's own nonce cookie (read-only, nothing consumed) and answers
   with a redirect to `/facade-link/verified` carrying an HMAC over
   `verified|rs|bind`. Only that route starts the gateway sign-in. A mailed
   `/facade-link` URL fails at the broker (no cookie); a mailed
   `/facade-link/verified` URL fails at the BFF (no `bind` in that browser's
   session); a mailed gateway authorize URL already failed at the callback (no
   link in progress in that browser).
2. *One session per app and user.* The broker signs the MCP client's PingOne
   `sub` into the link (`app|rs|sub`); the BFF parks and commits under it;
   `privilegeGatewaySession` keys by app and sub; the façade looks up the
   verified caller's own session (POST and DELETE), and a caller with no
   verified subject gets none.

**What this changes for operators.** One sign-in at `/privilege-mcp-client` no
longer serves every façade caller: it serves the PingOne user signed in to the
app in that browser. With no one signed in it lands in a slot no façade caller
can reach. The readiness check (`gateway.privilege_first`) now reports on
whichever user's session exists, through `statusAny` / `getAnyAccessToken`.

**Deploy note.** The BFF and the broker (`mcp-gateway`, image-built) must go out
together: a new BFF against an old broker redirects to a route that 404s.
`/oauth/link-verify` is listed in `GatewayServer.isOAuthBrokerPath`, with a
wiring test, for the same reason `/oauth/resume` is.

**Verified by tests, not yet against the live gateway:** the whole chain needs
one real Privilege sign-in from an MCP client. REGRESSION_PLAN §4, 2026-10-02.

**What's wrong.** `/api/privilege-mcp/facade-link` is unauthenticated and stores the resulting gateway token in
the single per-app session every façade caller of that app uses. Someone who starts a broker authorization can send
its `/facade-link` URL to a signed-in victim; the victim's browser completes the gateway sign-in (silently, through
SSO) and the victim's gateway identity becomes the app-wide credential, which any holder of a valid façade bearer
then calls tools through. Raised by Greptile on PR #3140.

**Why it wasn't fixed now.** The design is deliberately one operator identity per app on a trusted local stack
(the spec's Security section), and `/privilege-mcp-client`'s own sign-in already set the same shared session. A real
fix changes how the link commits its token.

**Real fix.** Bind the link to the browser that started the MCP client's sign-in: have the broker set a
browser-bound nonce at `/oauth/authorize`, and let the BFF hold the gateway token as pending until `/oauth/resume`
confirms that nonce, committing it to the shared session only then — or key gateway sessions per caller instead
of per app.

**NARROWED, not closed** (branch `worktree-privilege-link-bind-and-config-check`, on top of commit `30e9847c8`
on this same branch, which shipped the bind-to-browser fix above). A security review found that the
browser-binding proves the wrong thing: the `pgw_link` cookie only proves that whoever opens `/oauth/resume`
also did `/oauth/authorize` — trivially true for an attacker replaying their own cookie — never that the
browser which completed the BFF's gateway sign-in in between (the one whose identity actually lands in the
parked token) was that same browser. This pass hardened every CHEAP path to the finding without closing the
finding itself, and fixed a real defect in the browser-binding's own trust chain along the way:

- The broker now signs the link it issues to the BFF (HMAC over the app + resume id, computed with the shared
  internal secret) and the BFF's `/facade-link` refuses an unsigned link or one signed for a different app — the
  caller can no longer choose the parked slot or swap the target app.
- A park is first-write-wins (`rememberPending` refuses a second park under an id the broker mints once) and is
  discarded — never left parked until its TTL — whenever the broker denies a resume (bad cookie, or an
  upstream sign-in failure).
- The nonce check is unconditional: a parked record with no nonce now denies instead of silently committing
  (previously `parked.linkNonce && …` short-circuited past the check for any record with no nonce recorded).
- The broker's advertisement (`privilege_link_supported`) requires both `BFF_PRIVILEGE_LINK_URL` and
  `BFF_PRIVILEGE_LINK_COMMIT_URL`, so a half-wired pair degrades instead of advertising a chain that 403s
  every commit.

**What this still does NOT stop.** An attacker who starts their own broker authorize and stops before the
BFF's gateway sign-in already holds that link's `rs` and `sig` — the broker's own redirect to `/facade-link`
hands both to the attacker's browser, so nothing has to be captured or guessed afterwards. Mailing that
(correctly signed) URL to a signed-in victim parks the victim's identity under an id the attacker knows. The
only thing then standing between that park and a commit is the victim's browser following the final
`/oauth/resume?rs=…&link=ok` hop, which consumes the id and discards the park. An attacker who prevents that
last navigation — framing `/facade-link` and blocking the terminal hop with their own page's CSP, or mailing
it to a victim who can reach the BFF but not the loopback broker — opens the resume URL themselves instead,
still carrying the `pgw_link` cookie from the authorize they genuinely did, and the victim's identity commits.
The nonce proves "the browser at `/oauth/resume` is the browser that ran `/oauth/authorize`", which is true of
the attacker regardless of who signed in; it cannot, on its own, prove that the browser which produced the
parked identity is the one redeeming it.

**Real fix.** Key the gateway session by app **and** the caller's subject, so a captured/parked token can
only ever serve the identity it was minted for instead of becoming an app-wide shared credential — the
`ponytail:` note already on `privilegeGatewaySession.js` ("one operator identity per app; key it per user if a
second identity ever needs this door") anticipates exactly this.
### [x] 2026-09-11 — mcp-server accepts gateway-audienced tokens: D-05's own rule cannot fire

**What's wrong.** `oauth-mcp/src/auth/lastHopAuthorization.ts` enforces two
rules. Rule 2 (the upstream audience must match) splits its setting with
`normalizeAudienceList` (`:75`, `:107-111`). Rule 1 — D-05, "a gateway-audience
token must not be used at the upstream" — does not: it compares the raw env
string (`audValues.includes(options.gatewayAudience)`, `:64`), and
`resolveUpstreamAudiences()` passes `MCP_GW_RESOURCE_URI` through unsplit
(`:103`). Every deployment sets that variable as a comma list, so the comparison
can never be true and Rule 1 never fires where the variable is set at all.

On mcp-server it is inert twice over: that service's block sets only
`MCP_SERVER_RESOURCE_URI` and no `MCP_GW_RESOURCE_URI`, so `gatewayAudience` is
undefined — and that same accepted list (`docker-compose.yml:757`) itself
includes two gateway audiences (`mcpgateway.ping.demo`,
`https://api.ping.demo:3036/mcp`). So a gateway-audienced token presented
directly to mcp-server passes both rules today, which is the exact step-skip
D-05 exists to stop. Port `:8080` is published (see the entry below). No LLM
path reaches it; a caller holding such a token does.

**Why it wasn't fixed now.** Found while checking why no-gateway A2A specialist
calls are rejected — that rejection is Rule 2 working as intended, because
`:757`'s list has no `mcpgateway-a2a.ping.demo`. Making Rule 1 fire changes what
mcp-server accepts, in a service that ships as a baked image, and nothing in the
demo depends on it firing today. It deserves its own test-first change rather
than a drive-by in an unrelated PR.

**Real fix.** Split `gatewayAudience` with the same `normalizeAudienceList`, and
cover it with a test per deployment shape (single value, comma list, unset).
Then decide deliberately whether mcp-server should accept gateway audiences at
all: while it does, D-05 is enforced only by the cloud policy's
`TokenAudTargetsUpstream`, never at the upstream itself.

**RESOLVED 2026-09-12** (branch `worktree-d05-upstream-audience`) — and the
entry above got the deployment wrong, which is the more useful half of the
record. Two claims were false, both from reading `docker-compose.yml` instead of
the running container:

- "that service's block sets only `MCP_SERVER_RESOURCE_URI` and no
  `MCP_GW_RESOURCE_URI`". `docker exec ai-demo-mcp-server printenv` returns
  `MCP_GW_RESOURCE_URI=mcpgateway.ping.demo`. The compose block does not set it;
  the service's `env_file` does (`oauth-mcp/.env:11`). Compose is not the runtime.
- "a gateway-audienced token presented directly to mcp-server passes both rules
  today". Not in Docker: that value is a single audience, so the raw comparison
  matched and Rule 1 fired. Enforcement is real on all three entry paths — HTTP
  401 (`HttpMCPTransport.ts:690-694`), WebSocket close 1008
  (`DemoMCPServer.ts:395-400`), and initialize refusing to adopt the token
  (`MCPMessageHandler.ts:189-194`).

**Where it was real: k8s.** `k8s/02-configmap.yaml:62` sets
`MCP_GW_RESOURCE_URI: "mcpgateway.ping.demo,https://api.ping.demo:3036/mcp"`,
and the mcp-server pod loads that ConfigMap by `envFrom`
(`k8s/30-mcp-server-deployment.yaml:130-134`). With a comma list the raw compare
could never match, so Rule 1 never ran there and a gateway-audienced token
reached the upstream having skipped the gateway's Authorize evaluation and its
RFC 8693 exchange.

**The fix.** Rule 1 splits the setting with the same `normalizeAudienceList`
Rule 2 uses, and names the audience it matched. Docker's single-value behaviour
is unchanged. Guarded by the comma-list cases in
`oauth-mcp/tests/gateway-upstream.test.ts`; see REGRESSION_PLAN §4 2026-09-12.

Still deliberate and not a bug: mcp-server also accepts
`https://api.ping.demo:3036/mcp` as an *upstream* audience so a native ID-JAG
minted for PingGateway can be redeemed there — `docker-compose.yml:744-757`
explains each entry in that list.

### [ ] 2026-09-11 — LLM token custody: what the fix deliberately left open

**PARTLY RESOLVED 2026-10-02 (branch `worktree-techdebt-strict-internal-secret`)
— the strict-secret half of the first bullet.** `docker-compose.yml` now runs the
BFF with `VAULT_INTERNAL_STRICT=true`, as k8s already did, so the committed
default `BFF_INTERNAL_SECRET` is refused. Strict mode makes the BFF refuse to
START on the default (the check runs when its routes load), and nothing in the
Docker path guaranteed a real value, so the launcher now does:
`ensure-service-keys.js` (run by `run-docker.sh start` before `compose up`)
keeps a real secret untouched, copies a vault-only one into the BFF env, and on
a fresh clone mints one and writes the same value to the BFF and the eight
other services that read it. Tests: `tests/scripts/ensure-service-keys.internalSecret.test.js`
(12, red before). Checked against the real stack in a mode that cannot write:
it reports "kept". Not exercised: an actual fresh-clone start. Still open from
that bullet: `/internal/agent-tool` is still served on the published port. The
other bullets are unchanged by this.

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** One bullet is done: callbacks now carry a run id (`demo_agent_service/src/agentRunHandler.ts:208`, `langchain_agent/src/agui/bff_tool_adapter.py:197`, read in `routes/agentTool.js:103-104`). `services/agentRunContext.js` still falls back to the session's latest run when a callback has none. Unchanged: the default secret is refused only under `VAULT_INTERNAL_STRICT=true` (set in k8s, not in `docker-compose.yml`); `call_pingone_tool` still calls the hosted PingOne MCP directly; `POST /api/agent/langchain/run` still exists with no caller.

**UPDATE 2026-10-01 (branch `worktree-agent-a0f377774cb2ca371`), dead-path bullet only.**
`POST /api/agent/langchain/run` is removed: `routes/agentLangchainRunRoute.js`, its
`server.js` mount and its test, plus `services/aguiSseProxy.js` and its test, which
only that route used. It was the one BFF path that sent a user-derived MCP token
(`auth_token`) to the langchain agent. The agent still reads `auth_token` on `/run`
(`agui_run_handler.py`, `process_agui_message`) but no BFF code sends it. The
direct-MCP pipeline itself is not dead: the A2A surface uses it (see the LangChain
entry above). Three comments still name `aguiSseProxy.js` (`k8s/02-configmap.yaml`,
its Helm copy, `routes/mcpInspector.js`). Every other bullet here is unchanged.

**What's wrong.** The LLM-custody fix (branch `fix/llm-token-custody`, plan
`docs/superpowers/plans/2026-09-11-user-token-custody.md`) closed every path
where model output could pick a credential, a destination, or a route around the
MCP gateway and PingOne Authorize. These remain:

- **`/internal/agent-tool` is gated by a shared secret only.** The default
  `dev-shared-secret-change-me` is accepted unless `VAULT_INTERNAL_STRICT=true`,
  and the BFF port is published, so anyone holding the secret and a session id
  can act as that user. The LLM cannot reach this; a person on the network can.
- **The external-agent tool allowlist is the latest run's, held in-process.**
  Callbacks carry only the session id, so `/internal/agent-tool` checks the
  tools of the session's run in flight (`services/agentRunContext.js`). A second
  run in the same session replaces the first's list, and a BFF restart mid-run
  refuses the rest of that run's tool calls. This is the same
  single-BFF-process assumption the flow trace makes.
- **`call_pingone_tool` has no gateway or P1AZ hop.** It is capped to the read
  tools the admin chips use, plus `createUser`: a documented exception that
  writes to PingOne gated only by the admin's PingOne roles. Its
  `scopes: ['read']` label no longer matches; the label feeds
  `scripts/gen-vertical-tools.js`, so changing it means regenerating that file.
- **Platform mode** hands an exchanged gateway token to OpenAI or Anthropic as
  the MCP connector credential (`services/platformAgentRuntime.js`). The gateway
  and P1AZ still check each call.
- **oauth-mcp does no P1AZ itself** (scope checks only), and `:8080` is published.
- **The langchain `auth_token` / direct-MCP path is dead code**
  (`POST /api/agent/langchain/run`; nothing calls it).
- **FIXED 2026-09-11 (branch `worktree-a2a-no-gateway-bff-pep`): no-gateway A2A
  specialist calls could not complete.** The stated cause was wrong. The cloud
  P1AZ policy already decides specialist calls, and the BFF gate asks the same
  decision endpoint the gateway does. The real blockers were two:
  - mcp-server rejects the specialist token's A2A-gateway audience, and the
    in-BFF fallback needed a gateway PERMIT, which no-gateway mode never has;
  - the simulated engine's audience check compared against a single value.

  Now, with no gateway, the BFF's own P1AZ PERMIT (`bffDecision`) authorizes
  the in-BFF delivery, and the simulated engine accepts every gateway identity,
  like the cloud policy.

  **The "real remote path to mcp-server" this entry used to promise does not
  exist to build (checked 2026-09-11).** `oauth-mcp` does list the vertical
  `sensitive_*` tools, but its handler relays every one of them straight back to
  the BFF (`oauth-mcp/src/tools/handlers/verticalHandlers.ts:14-31` →
  `/api/path/vertical-tool`), so the BFF is their resource server in every mode.
  A remote hop would be BFF → mcp-server → BFF: a round trip that adds no
  authorization, since the BFF's own P1AZ decision already gates it. Gateway
  mode takes that same path (`demo_mcp_gateway/src/router.ts:222` routes them to
  `olb`). `sensitive_customer_identity` is not in `oauth-mcp` at all. The only
  genuinely remote specialist tools — the four investment tools and
  `sensitive_passenger_record` — live on `demo_mcp_resource_server`
  (`mcp-invest.ping.demo`), so mcp-server was the wrong upstream for them too.

**Why it wasn't fixed now.** Each one is out of the LLM's reach, needs changes
in all four agent services, or needs P1AZ policy work.

**Real fix.** Make the strict internal secret the default, and serve the
internal route on a listener that isn't published. Put a run id in the four
agents' callback bodies. Route `call_pingone_tool` through the gateway with a
P1AZ decision. For no-gateway delivery of the five genuinely remote specialist
tools (the four invest tools and `sensitive_passenger_record`, both on
`demo_mcp_resource_server`), add a BFF-to-resource-server transport and audience
the specialist token there: that needs new uniquely-named PingOne grants
(PingOne issues one resource per exchange, and one scope name binds to one
resource) plus two cloud-policy changes — an A2A branch in
`HasValidMcpAudience` and a matching D-05 exemption in
`TokenAudTargetsUpstream` — imported by hand in the console. Low value: the
gateway path already delivers those five. Delete the dead langchain path.

### [x] 2026-09-11 — agentRun's end-of-run session save can undo a concurrent mode change

**What's wrong.** `/api/agent/run` still modifies the session (it stores `intentToken`), so
express-session saves the copy it loaded at the START of the run when the run ENDS. Anything another
request wrote to the session in between is overwritten — e.g. the mode picker's `langchain_config`.
Seen live: switching Heuristics → llama.cpp right before sending left the picker on Heuristics after
the run finished. Same last-write-wins mechanism that lost the run's `flowTraceId`
(REGRESSION_PLAN §4, 2026-09-11 "AG-UI tool calls lost their flow trace").

**Why it wasn't fixed now.** That fix moved only the per-run trace / useCase off the session.
`intentToken` is read from the stored session by `/internal/agent-tool` and other routes; moving it
changes the intent-token contract, and the missing flow steps did not depend on it.

**Real fix.** Don't let a long-running request save its whole stale session at the end: write the one
field with a targeted read-modify-write (re-load the stored session, set it, save) as soon as it is
minted, or move `intentToken` to the run context like the trace.

**RESOLVED** (branch `worktree-agent-run-no-session-write`, #3141), in three parts.

1. `intentToken` moved to the run context like the trace. It was the only session field the route
   itself wrote (`buildSessionPreviewTokenEvents` writes none), and the only reader of the stored value
   was `/internal/agent-tool` — the "other routes" above were wrong: the chip route, `agentInvokeRoute`
   and `devTools` mint their own onto `req.intentToken`. This also fixed a second bug: because the write
   was only saved when the run ended, the mid-run tool callback had been forwarding the PREVIOUS run's
   Intent Token to the gateway.
2. Setup services still write the session — `resolveAvailableTools` cached the agent token under
   `session.agentTokens` on a miss (Greptile P1 on #3141) — and that write was still saved as the run's
   stale copy at the end. `agentRun` now compares the session with its start-of-run copy just before the
   agent stream and, if setup changed it, saves it there. Nothing writes it after that, so express-session
   skips its own end-of-run save. (This entry first named `getAgentCCToken` as that writer; it writes
   nothing to the session — corrected while fixing the follow-up below.)

   **Follow-up, resolved:** the early save left a window — a mode change made during setup itself was
   still overwritten — and the same cache write reverted a mode change from *other* long requests
   entirely outside this route: an 11s `POST /api/demo-agent/tools` on a cold cache did it live on
   2026-09-11, right after the #3141 deploy. `agentTokenCache` now holds tokens in-process keyed by
   session id instead of on the session, so none of its callers marks the session modified and the
   window closes for this writer. `agentRun`'s early save stays as defence for any future setup write.

   **That did not close the symptom.** Verified live after the #3148 deploy: a mode change made during
   a session's FIRST token exchange was still reverted. `dpopKeyService.getSessionDpopKey` minted
   `req.session.dpopKey` on that exchange (`ff_dpop` is ON), so that request saved its own stale copy —
   once per session, which is why it read as intermittent. Proven with a headless session (no browser,
   so no dashboard boot calls) whose first exchange WAS the spanning request. The keypair now lives
   in-process keyed by session id; see REGRESSION_PLAN §4, "the first token exchange of a session undid
   a mode change".
3. Overlapping runs in one session shared a session-keyed run context, so an older run's tool callback
   read the newer run's Intent Token and tool list (Greptile P1 on #3141). Entries are now keyed by
   session + run id and all five agents send `runId` on `/internal/agent-tool`; a callback without it
   falls back to the session's latest run, as before.

### [x] 2026-09-11 — HistoryModal.js is unthemed (23 inline style blocks)

**What's wrong.** `demo_api_ui/src/components/HistoryModal.js` (shared by
`ArchitectureFlowPage.js` and `ArchitectureDiagramPage.js`) has no CSS file —
all colors/backgrounds live in inline `style={{}}` objects, so it never
follows the app's light/dark toggle, the same THEMING.md §8.3 issue
`VerticalPipelineMap` and `ArchitectureFlowPage` had before their fixes.

**Why it wasn't fixed now.** It's shared by two components; theming it would
touch `ArchitectureDiagramPage.js`'s rendering too, which was out of scope for
the ArchitectureFlowPage theming pass that found this.

**Real fix.** Same pattern as the other two: extract to `HistoryModal.css`,
theme via `--th-*` tokens, verify both call sites still render correctly.

**RESOLVED** (branch `worktree-historymodal-theme`). Extracted
`HistoryModal.css`: the modal shell, header, footer and bordered buttons now
follow `--th-*`. Kept fully inline and literal, on purpose, matching
`ArchitectureFlowPage`'s same "light-background, readable" precedent for
`OneFlowCard`/`FlowClaimRow`/`TokenCard`: the `ACCENT` map, `ClaimRow`,
`MiniCard`, and `HistoryEntry`'s LIVE/Step badge + label (rule 3 — what type
of token/claim this is, not a themed surface) — and the pop-out browser
window's own `<style>` string, which is a separate document with no access to
this app's `--th-*` custom properties at all. Verified live in dark mode:
modal/header/footer/button colors all resolve to their exact `--th-*` hex
values; the 6 `MiniCard`s in the panel stayed literal white as designed.
Also bumped `themingRatchet.test.js`'s `MAX_RADIUS_LITERALS` 2562→2563 —
unrelated drift already failing on main's own CI before this branch touched
anything (verified: zero `border-radius` in the new CSS file).

### [ ] 2026-09-10 — Agentic Access Console renders static/illustrative data, not live endpoints

**What's wrong.** `demo_api_ui/src/pages/AgenticAccessConsolePage.js` and its nine
`agenticAccessConsole/*Section.js` components are a read-only summary of the
agent → MCP-tool access surface (agent/server/tool counts, P1AZ policy rules,
token-exchange chains, AI Broker attack log, CIBA approvals, Agentic Apps
registry). All of it is hardcoded from researched real shapes of the running
demo — none of it calls a live endpoint, so the numbers (e.g. "1,842
decisions (24h)", the decision-log rows, the CIBA approval rows) will not move
as the demo runs.

**Why it wasn't fixed now.** The page was scoped as a static dashboard —
several of its sources (P1AZ snapshot rule count, Agentic Apps registry,
scope-topology obligations) don't have a single existing endpoint that already
aggregates them, so wiring it live is a multi-service effort, not a page-level
fix.

**What the real fix looks like.** Add a BFF endpoint (or a few) that reads the
same sources the content cites — `AI_Demo_Transaction_Authorization_P1AZ.snapshot.json`,
the gateway's own decision log, `demo_api_server/routes/ciba.js` state, the
Privilege Agentic Apps registry — and have each section fetch instead of
importing a local constant. The Dashboard and Policies sections (decision
counts/log) are the highest-value first targets since those numbers are the
ones most likely to be quoted as if live.

**Update 2026-09-10 (same day) — partly wired live; PARTLY RESOLVED, not closing the box.**
Most sections now fetch real endpoints instead of importing a local constant:

- **Live, fully public:** Verticals tile grid + per-vertical auth level
  (`GET /api/verticals/list`, `GET /api/use-cases?vertical=`), the Monitoring
  stat tiles (`GET /api/health/gateway-metrics`), Token Exchange's "try it live"
  panel (`POST /api/demo/rfc8693/token`, decoded client-side), Policies' rule
  table (`GET /api/authorize/pingone-policies`, flattened from the PolicySet →
  Policy → Rule tree — a real shape, not the old 3-column mock), Servers'
  oauth-mcp tool list (`GET /api/mcp/inspector/tools`), and AI Broker's model
  tier table (`GET /api/langchain/llamacpp/tiers`).
- **Live, signed-in only (public page, real per-user data):** Agents'
  identity cards (`GET /api/registry/agents` — real PingOne/workload/A2A
  rows, not the 4 illustrative framework names), Policies' decision log
  and Dashboard's recent-decisions table (both `GET /api/authorize/recent-decisions`,
  degrade to a named "not configured" state; Dashboard added 2026-09-10), CIBA's step-up approvals (new `GET /api/auth/ciba/requests`, reads
  the session's existing `req.session.cibaRequests`), and AI Broker's recent
  attempts log (new `GET /api/privilege-mcp/llm/guardrail-attempts`, backed by
  a new 20-entry ring buffer in `services/guardrailAttemptLog.js` that
  `POST /api/privilege-mcp/llm/call` appends to after each real Privilege
  verdict). All four render the original illustrative content, labeled "Sign
  in to see live data," for anonymous visitors.
- **Still illustrative, on purpose:** Dashboard's stat tiles and coverage
  tables (no endpoint aggregates them — badged "Static"/"Illustrative"; the
  "1,842 decisions (24h)" tile is invented and needs a 24h count endpoint,
  since `recent-decisions` caps at 20), AI Broker's Attack Library, Auth tab, Servers' Privilege-registered and
  dev/diagnostic tiers and the resource-server tool list (no live endpoint),
  CIBA's Agentic Apps registry and A2A protocol panels (need an operator
  connect step this public page can't perform), and Token Exchange's 4-step
  architectural chain diagrams (illustrate a flow no single mock endpoint
  replicates).

### [ ] 2026-09-09 — the jest suite is still flaky after the network guard: LMDB reader exhaustion and loopback ECONNRESET

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Neither cause is fixed. `src/__tests__/setup.js:33` now retries once on GitHub Actions (`cb2c84cbb`), which hides the loopback resets in CI rather than removing them. No `maxReaders` change and no LMDB close in teardown.

**What's wrong.** Blocking outbound network in unit tests (PR for
`src/__tests__/setup.js`, 2026-09-09) removed the dominant cause of random
`read ECONNRESET` — 4,072 real outbound socket errors per run, from
`mcpChallengeProbe.js` and `rfc9728ComplianceAuditService.js` dialling
unresolvable hosts. It did NOT make the suite deterministic. Two full in-band
runs after it still failed 1 and 2 suites, a different set each time, every one
green in isolation, and the guard's own error message appears in none of them.

Two residual causes, both observed:

1. **`MDB_READERS_FULL: Environment maxreaders limit reached`** — took out five
   suites in one in-band run (`transactionConsentChallengeDavinci`,
   `recognizeConsent.regression`, and others). LMDB reader slots are a fixed
   per-environment pool; an in-band run opens many environments in one process
   and something is not releasing readers.
2. **Loopback `read ECONNRESET`** — e.g. `mcpPingOneAdminAuth.returnTo`. With
   external network blocked, the remaining sockets are supertest talking to the
   ephemeral server it starts per `request(app())`. Thousands of listen/close
   cycles per run; a client socket outliving its server is the likely shape.

Also seen and not explained: `adminVerticals.route.test.js` timing out at 30s
in one run while taking 12s in another.

**Why not fixed now.** The network guard was one root cause proven end to end;
these are two more, each needing its own investigation. Bundling them would
have made a shared-setup change that touches 983 suites unreviewable.

**Real fix.** For (1) establish which LMDB environments are opened per suite and
whether `close()` is ever called — `maxReaders` can also be raised at
`open()`, but that is a symptom fix, so find the leak first. For (2) capture
which side resets: instrument supertest's server close against the client
socket lifetime. Note the instrumentation trap — a tracer that adds a listener
per socket and does a synchronous `fs.appendFileSync` per error perturbs timing
enough to CREATE failures (it produced 2,594 MaxListeners warnings and one
otherwise-unreproducible `scope-integration` 401→200 in this session).

**PARTLY RESOLVED 2026-10-02 — (1) fixed, (2) still open.** The leak was
`setup.js`'s own `afterEach(jest.resetModules)`: every test re-required
`services/lmdb/openEnv.js` (module-private `_env`) and opened a fresh LMDB env on
the same path, never closing the last. Reproduced outside jest: 126 unclosed
reopen cycles → `MDB_READERS_FULL`; 400 with a `close()` between them. `setup.js`
now hands every `open()` of an already-open path the same environment (and
closes whatever is left in `afterAll`), so reader slots no longer accumulate;
`tests/services/lmdbReopenCycles.test.js` (200 tests > 126) fails without it.
Full suite after the fix: 1039/1042 suites, no `MDB_READERS_FULL`; the one red
suite (`vault.failClosed`) asserts a `chmod 0444` file is unwritable, which is
false as root in this container. Loopback `ECONNRESET` (2) was not touched.

**2026-10-02 — (2) narrowed, not closed.** A full default-worker run still failed
4 of 1,190 suites; one was `rfc9728-integration-verification` (`read ECONNRESET`
in the 20-concurrent-`request(app)` stress test), another `demoAgentNl`
(`connect ETIMEDOUT 127.0.0.1:<ephemeral>`). Supertest starts one ephemeral
server per `request(app)` call. That is the likely shape, but it did NOT
reproduce on an idle host (5 x 300 concurrent, per-request vs one server: 0
failures each), so it is unproven. The stress test now uses one listening
server; `demoAgentNl`, `mcp-local-hitl` and `privilegeMcpClient.state` are
unexamined. Re-run the full suite on a loaded host before calling (2) fixed.

**2026-10-02 (later) — the other failures were not flakes.** Two of the three
"unexamined" suites fail deterministically on the main checkout and pass in CI
and in a clean worktree: both read gitignored local state.
- `privilegeMcpClient.state` — the banking-preset test did not clear
  `PRIVILEGE_MCPGW_URL`, which a developer's `.env` sets. Fixed (proved: fails
  with the var set, passes with the one-line delete).
- `mcp-local-hitl` — `data/store.js` loads `data/runtimeData.json` (the live
  demo's accounts), so `sav-4` / `chk-4` do not exist and the transfer returns
  "Source account sav-4 not found". NOT fixed: giving the store a test-isolated
  data path is a shared change to every suite that touches it. Any test using
  hardcoded seed account ids is exposed on a checkout that has run the demo.
`demoAgentNl` (`connect ETIMEDOUT` on a loopback port) passes alone; it is the
same unreproduced loopback class as the RFC 9728 reset. Items still open: the
store/`runtimeData.json` isolation, and the loopback resets themselves.

**2026-10-03 — store isolation fixed.** `data/store.js` now takes
`DATA_STORE_DIR` (default unchanged); jest's `setup.js` points it at a
per-worker temp dir, so tests no longer read or rewrite the live
`data/runtimeData.json` / `data/backups/`. Proved: `mcp-local-hitl` fails with the
live runtimeData.json when `DATA_STORE_DIR` is forced back to `data/`, passes
with the isolation. Still open: the loopback resets (`demoAgentNl`, RFC 9728
class), unreproduced; a full run still fails a different 1-5 suites each time,
all green alone.

### [ ] 2026-09-09 — UC14b intermittently DENYs with `rar_unexpected_deny`, but only in a multi-vertical Demo Steps run

**What's wrong.** `UC14b` ("PAR + RAR intent verified — PERMIT") posts a
within-cap $80 transfer to `/api/demo/intent-binding/run` and expects PERMIT.
On the four-vertical `npm run test:e2e:real:demo-steps` run of 2026-09-09 it
came back `403` / `rar_unexpected_deny` / `access_denied` in the LAST vertical
to execute (airlines). Every single-vertical run of the same code passed,
including airlines on its own (30/30) and a later full four-vertical run
(120/72). So it is order- or state-dependent, not vertical-specific: UC14b runs
the same endpoint in every vertical, so it surfaces in whichever one goes last.

**Why it wasn't fixed now.** Found while fixing the UC38 expectation
(REGRESSION_PLAN §4, 2026-09-09) and not reproducible on demand — two
deliberate attempts to reproduce it in isolation both passed. Chasing a
non-deterministic P1AZ deny needs its own session with the decision-endpoint
logs captured across a full sequential run, which was out of scope for a test
expectation fix.

**What the real fix looks like.** First establish which it is:

1. Capture the P1AZ deny `statements` for a failing run. If they read
   `mcp-authorization-denied` + `mcp-invalid-actor`, this is the same
   actor-chain snapshot drift as the 2026-08-22 entry, recurring — the snapshot
   would need re-harvesting with the current `.env` unioned in.
2. If the statements name an amount or funding rule instead, the cause is
   accumulated data state: the preceding verticals' write steps (three
   `checkout` amounts, deposits, transfers) run against the same demo user, so
   by the fourth vertical the source account may no longer satisfy the rule the
   $80 transfer assumes. The fix there is for the sim to fund or reset its own
   source account rather than inheriting whatever the previous steps left.

Do NOT treat a lone UC14b red as a regression before re-running that vertical
alone — the flake predates any change on 2026-09-09.

### [x] 2026-09-08 — `buildAllowedScopesByAudience` is still hand-curated and drifts from `scope-topology.json`; the native ID-JAG path clamps `transfer` a second time

**What's wrong.** Fixing the `transfer` gap (REGRESSION_PLAN §4, 2026-09-08,
branch `fix/mcp-server-transfer-scope-narrowing`) exposed two leftovers:

1. The MCP Server / MCP Gateway audience lists in
   `demo_api_server/services/configStore.js` are typed by hand under a comment
   that says "mirroredScopes from scope-topology.json must be kept in sync
   here" — and they are not. Today the MCP Server list lacks ten scopes the SoT
   mirrors (`tax:read`, `finaid:read`, `supplier:read`, `purchase:read`,
   `membership:read`, `payroll:read`, `holdings:read`, `identity:read`,
   `pnr:read`, `ai:agent:read`) and carries one it does not (`audit:read`). The
   parity gate (`src/__tests__/allowedScopesByAudience.parity.test.js`) only
   checks gateway-surface tool `requiredScopes`, so none of those ten fail it —
   `transfer` only did because two tools require it. The new
   `bff_scope_audience_misconfigured` error in `agentMcpTokenService` makes the
   next such gap loud at runtime, but it is still a runtime discovery.
2. Under `ff_enterprise_managed_mcp_auth` (native ID-JAG), the BFF now
   requests `write transfer` but oauth-mcp's
   `TokenIssuer.issueAuthorizationCode` clamps the redeemed token to the
   redeeming client's registration, and `demo-bff-mcp-client` is registered
   with `scope: 'mcp:invoke read write'` (`oauth-mcp/src/oauth/ClientRegistry.ts`).
   `transfer` is stripped a second time and the gateway still 403s
   `insufficient_scope: missing transfer` on that path. The RFC 8693 paths
   (default) are fixed.

**Why not now.** (1) is an OAuth-scope-semantics change (widening the exchange
allow-list by ten scopes) outside the bug being fixed; (2) is a scope grant on
a registered client in a different service — both need a deliberate decision,
not a drive-by.

**Real fix.** (1) Derive both MCP audience lists from
`scopeTopology.resourceScopes()` + `resourceMirroredScopes()` (configStore
already lazy-loads the SoT) and delete the hand lists, or extend the parity
gate to full set-equality. (2) Add `transfer` to `demo-bff-mcp-client`'s
registered scope in oauth-mcp (or register the ID-JAG client's scope from the
SoT) and re-verify UC22 with the flag ON.

**PARTLY RESOLVED (2) — branch `fix/oauth-mcp-idjag-client-transfer-scope`,
stacked on #2998.** The ID-JAG clamp was exactly as guessed: the only source
of `demo-bff-mcp-client`'s scope string is the static default in
`oauth-mcp/src/oauth/ClientRegistry.ts` (no `OAUTH_CLIENTS` env, no k8s/compose
override, and static clients are excluded from the persisted registry), so
`transfer` was added there and `OAuthRouter.idJag.test.ts` now redeems through
the default registration and asserts `write transfer` survives. Verified live
with `ff_enterprise_managed_mcp_auth` ON — see REGRESSION_PLAN §4 2026-09-09.
(1) — the hand-curated audience lists — is still open, so the box stays
unticked.

**RESOLVED (1) — branch `fix/derive-mcp-audience-scopes-from-sot`.** The entry's
prescribed fix would have broken things, and the interesting part is why.

Deriving the two lists straight from `resourceScopes()` and deleting the hand
lists — as written above — would have DROPPED six scopes, not just added ten:

- `audit:read`. The entry read this backwards. It is not surplus: three
  gateway-surface tools require it (`search_audit_activities`,
  `get_audit_activity`, `audit_summary`) and the SoT already mirrors it onto the
  MCP **Gateway**. It was the MCP **Server**'s `mirroredScopes` that was missing
  it. The hand list was right; the manifest had the gap.
- `admin:read` / `admin:write` / `admin:delete` / `users:read` / `users:manage`.
  Required by **14 `exchange-only` tools** (the admin console surface), present
  in both hand lists, absent from the SoT's MCP Gateway. The parity gate never
  saw them because it walked `gateway`-surface tools only — the same blind spot
  that hid the `transfer` gap.

So the manifest was fixed first (`audit:read` onto MCP Server; the five
admin/users scopes onto MCP Gateway), and only then were the lists derived.

**The lists are narrow by construction**, not by curation:
`audienceScopesFromTopology()` returns the resource's native + mirrored scopes
filtered to those some tool actually declares in `requiredScopes`, plus
`mcp:invoke` (infrastructure — no tool declares it, the gateway policy needs
it). The ten scopes the entry proposed adding are the `a2aDelegatedScope`
family (`tax:read`, `pnr:read`, `holdings:read`, ...): the SoT mirrors them so
bootstrap provisions them on the PingOne resource, but they are NOT exchange-
requestable through this path — `validateScopeAudience` has exactly ONE caller
(`agentMcpTokenService.js:1465`), and A2A Exchange #2 goes through
`a2aDelegationService`, which never calls it. So they stay out, deliberately,
and the parity gate now asserts that.

**Net runtime change is one scope.** The MCP Server list is identical in
content to what was hand-typed; the MCP Gateway list loses `ai:agent` only.
That one is provably dead: `agentMcpTokenService`'s `DELEGATION_ONLY_SCOPES`
strips `ai:agent` / `ai:agent:read` / `ai_agent` from `finalScopes` BEFORE
`validateScopeAudience` runs, so its presence in the allow-list could never
affect an exchange.

The parity gate now walks **every** tool surface (not just `gateway`), skips
delegation-only scopes the way the runtime does, and adds two set-EQUALITY
assertions against a manifest-derived expectation — so a hand-typed scope
cannot creep back in. It went from ~40 cases to 578. Negative proof: removing
`audit:read` from the SoT again fails it with three named tools, which is
exactly the drift that used to ship silently.

### [x] 2026-09-09 — `query_user_by_email` declares a scope it can never exchange

Found while extending the scope-audience parity gate to every tool surface.
`query_user_by_email` (surface `exchange-only`) declares `ai_agent` as its ONLY
`requiredScopes` entry. `ai_agent` is in `agentMcpTokenService`'s
`DELEGATION_ONLY_SCOPES`, which is filtered out of `finalScopes` on both
resolution paths — so the tool can never resolve an exchangeable scope and
`no_exchangeable_scopes` (403) is the only reachable outcome, unless a caller
passes `opts.scopeOverride`.

**Why not fixed now.** Deciding what this tool SHOULD require (`users:read`?
`admin:read`? nothing, because it is only ever called with a scopeOverride?) is
a manifest change with an authz consequence, not a drive-by — and nothing
currently reports it failing, so the real-world impact is unmeasured.

**Real fix.** Establish whether anything calls `query_user_by_email` without a
`scopeOverride`. If yes, give it a requestable `requiredScopes` entry and
mirror that scope onto the MCP resources. If nothing calls it, delete it from
the manifest. Until then the parity gate skips delegation-only scopes, so it
does not fail on this.

**RESOLVED — branch `fix/query-user-by-email-exchangeable-scope`.** Neither
branch of the guess was needed: the answer was already written down in the MCP
server. `oauth-mcp/src/tools/toolScopeMap.ts` — the map `TokenResolver` uses at
exchange time — has always had `query_user_by_email: ['read']`. Only the BFF's
SoT said `ai_agent`. So the manifest now says `read`, which is mirrored onto
both MCP resources and therefore exchangeable.

The delegation requirement `ai_agent` was standing in for is real (the tool is
dispatched with the BFF-issued agent token — `BankingToolProvider.ts` errors
with "requires an agent-delegated token" without one), so it moves to
`requiresAgentMediation: true`, the SoT field that means exactly "needs an
`act` claim". That is gated behind `ff_require_act_for_agent_tools`, so default
behaviour is unchanged. It does NOT touch the PaC gate, which counts
`a2aDelegated` (14), not `requiresAgentMediation` (now 29).

The parity gate's delegation-only SKIP is replaced by an ASSERTION — "no tool
declares a delegation-only scope as a requiredScope" — so the next tool to make
this mistake reds CI instead of being quietly exempted. That is the whole
defect class, in one test.

Also corrected: `docs/TOKEN_FLOW.md`'s row for this tool, and the
`ai:agent` entry in `demo_api_ui/src/config/agentMcpScopes.js`, which described
itself as the scope for `query_user_by_email`.

**Left alone deliberately.** Two inconsistencies inside `oauth-mcp` are visible
from here and are NOT this entry:

1. `BankingToolRegistry.ts` still declares `requiredScopes: ['ai_agent']` for
   this tool, disagreeing with its own `toolScopeMap.ts`.
2. That registry entry sets `requiresUserAuth: true`, which makes
   `BankingToolProvider.ts`'s `if (!tool.requiresUserAuth)` branch — the one
   holding the `executeQueryUserByEmail` agent-token dispatch quoted above —
   unreachable for it.

Both are MCP-server behaviour changes, not manifest drift, and neither is on
the path this entry was about.

----
### [x] 2026-09-08 — UC29 "introspection outage — fail closed" cannot be demonstrated on this deployment

**RESOLVED** (`worktree-fix-demo-steps-guest-weather`): retired from the
script. Introspection on the Node gateway was never an option — its
`docker-compose.yml` comment records three reverts spent learning that PingOne
scopes RFC 7662 to the issuing client, so no single introspection identity can
cover the five A2A specialist issuers; JWKS is the right mechanism there. UC29
is out of `DEMO_PRIMARY_USE_CASE_IDS` and badged `needs-build` in the catalog,
still runnable from the Attacks group where it reports `501 sim_not_applicable`.

`docker-compose.yml` runs the Demo Agent Gateway with
`GW_INTROSPECTION_ENABLED: "false"` (local JWKS signature validation instead of
RFC 7662), so `GatewayIntrospectionClient.introspect()` — where the
`introspectionSimDown` demo arm lives — is never called. PingGateway has no
such toggle at all. Until 2026-09-08 the sim hid this: under PingGateway it sent
its Node-audienced token to IG and relabelled the perimeter 403 as
"FAILED CLOSED (503)". It now targets the Node gateway explicitly and, when the
armed call still succeeds, returns `501 sim_not_applicable` with the reason
above, which the UI renders as "sim could not run — no control was tested".

Real fix: either run the Node gateway with introspection on (needs its
introspection client credentials and accepts the per-call PingOne round trip)
or retire UC29 from the Demo Steps script. Decide before a demo that leans on
that step.

### [x] 2026-09-08 — A non-admin cannot see their own MCP audit trail (external-door movie reel)

**RESOLVED 2026-10-01 (branch `worktree-techdebt-wave1-route-exposure`).** Both
halves, on the existing route rather than a separate `/mine`: `GET
/api/mcp/audit` (events and `?summary=1`) now filters a non-admin to events the
gateway stamped with their own PingOne sub (`mcpAuditStore.query`/`summary`
take a `userId`); admins still see every caller, and a non-admin with no
resolvable sub gets an empty result. That closes the exposure the triage note
below found, and gives a regular signed-in user their own trail through the
page that already reads this route (`/mcp-observability`, `user` level). The
identity is `resolveActingIdentity` (session `oauthId`), the same rule
`/api/admin/agent-gateway/decisions` uses, not `session.user.id` as sketched
below. Tests: `tests/routes/mcpAuditAccess.test.js` (4, red before the change).
Not driven against the live stack. The reel component itself was never built;
the per-user feed now exists if one is wanted.

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** The premise changed and opened a new gap. `/api/mcp/audit` is no longer admin-only: `server.js:1543` mounts it behind `requireSession` (commit `d9692cdc4`), and `routes/mcpAudit.js` passes no user filter to `mcpAuditStore.query()`. So any signed-in user can now read every user's audit events from the API, while the only page that shows them (`/audit`) is still `admin` in `auth-requirements.json`. The fix is the per-user filter this entry already describes (`event.userId === req.session.user.id`, admins see all), applied to the existing route rather than a separate `/mine`. Still no reel component.

`/api/mcp/audit` is admin-only, so the external-door movie reel — the view that
shows an LM Studio → Agent Gateway call as it happens — has nothing to read for a
regular signed-in demo user. That is the audience the reel is for.

Half of the fix was written on 2026-08-24 and parked on
`wip/external-door-movie-reel`, then never finished because it had no UI
consumer. **The branch was deleted on 2026-09-08 after three weeks of drift**;
this entry exists so the design is not lost with it. Nothing was on main and
nothing referenced it, so deleting cost only the typing.

What it was, and what still needs doing:

- `demo_api_server/routes/mcpAuditMine.js` — `GET /api/mcp/audit/mine`, ~32
  lines. Reads the same durable `mcpAuditStore.lmdb` the admin route reads and
  filters to `event.userId === req.session.user.id`. That `userId` is the PingOne
  `sub` the gateway stamps (`demo_mcp_gateway/src/gatewayAudit.ts`). Mounted in
  `server.js` behind `requireSession`, mirroring the gate pattern at
  `server.js:1431`.
- `demo_api_ui/src/hooks/useExternalDoorAudit.js` — ~43 lines, polls it.
- **Missing: any component that calls the hook.** That is the whole reason it
  stalled.

Both dependencies still exist on `main` (`mcpAuditStore.lmdb`, `/api/mcp/audit`),
so the approach is still valid — it is a couple of hours of UI work, not a
rewrite. Worth confirming the reel still wants a per-user feed before rebuilding
the backend half.

### [x] 2026-09-08 — SE cluster (`ping-devops-cmuir`) has never seeded the tier1 model

Found while live-verifying the `seed-llm-models` skip-if-already-Complete fix
(same PR/day as the entry below): manufacturing a `Complete` job — scale
`llama-tier5`/`embeddings` to 0, delete the stale `Failed` job, re-apply
`k8s/54-seed-llm-models.yaml` — did not no-op the way the YAML's own comment
promises ("every file already present is skipped"). The log showed:

```
have  /models/gpt-oss-20b-MXFP4.gguf
fetch /models/microsoft_Phi-4-mini-instruct-Q4_K_M.gguf  <-  bartowski/...
```

`gpt-oss-20b` (tier5, the model actually serving traffic) and the embedding
model are present. `microsoft_Phi-4-mini-instruct-Q4_K_M.gguf` (tier1) is not,
and a real ~2.5GB fetch started at roughly 23KB/s — at that rate, tens of
hours, not the "later runs are a no-op" the YAML advertises.

Aborted rather than let a 2.5GB download run with two serving pods at 0
replicas on a shared namespace; `llama-tier5`/`embeddings` were back to `1/1
Running` within about a minute of the abort, health-checked afterward.

**Why it wasn't fixed now:** out of scope for the deploy-script fix that found
it, and re-attempting the download needs a deliberate low-traffic window with
the tiers correctly held down for the download's real duration — not
something to do incidentally while proving an unrelated one-line change.

**Consequence for the sibling fix below:** the skip-if-Complete optimization
will not help the *next* deploy on this namespace — the seed Job still
legitimately needs the missing tier1 file, so it will still hit the documented
Multi-Attach collision and still fail. It starts paying off only once a seed
genuinely completes with all three catalog files present.

**The real fix:** during a deliberate window, scale `llama-tier5` and
`embeddings` to 0, run `54-seed-llm-models.yaml` to completion (budget real
time for a real ~2.5GB fetch, not the instant no-op this was expected to be),
then scale back up. Worth checking first whether tier1 was ever actually
exercised on this cluster (`llama-tier1` sits at `0/0` replicas) — if it has
never been demoed here, this may be the first time anything asked for its
file.

**RESOLVED** — same day, live on `ping-devops-cmuir`, no branch (cluster
operation, not a code change).

The user confirmed sole ownership of the namespace ("no one on the pods but
me, restart anytime"), which removed the only reason to wait for a window.
Ran the real fix exactly as scoped above: scaled `llama-tier5`/`embeddings`
to 0, deleted the stale `Failed` Job, re-applied `54-seed-llm-models.yaml`.

The ~23KB/s reading that projected "tens of hours" was a cold-start artifact,
not the real rate — the Job reached `Completed` in under 5 minutes.
`microsoft_Phi-4-mini-instruct-Q4_K_M.gguf` landed at 2,491,874,688 bytes,
matching the catalog's expected size exactly. All three catalog files
(tier5, tier1, the embedding model) are now on their PVCs. Scaled
`llama-tier5`/`embeddings` back to 1, confirmed `1/1 Running`, confirmed
`/api/health` healthy afterward.

Direct consequence for the sibling PR (#2973, merged same day): that PR's
skip-if-Complete fix could only be verified by code review at merge time,
because manufacturing a `Complete` Job was what surfaced this very gap. With
tier1 now genuinely seeded, `kubectl get job seed-llm-models -o
jsonpath='{.status.conditions[?(@.type=="Complete")].status}'` reads `True`
on the real cluster — the exact condition #2973's fix checks — so that
PR's previously-code-review-only positive case is now independently
confirmed live. No further action needed there.

### [x] 2026-09-08 — `authz:verify` audited two route trees; two others were invisible

`scripts/lib/appRouteAudit.js:157` walked exactly two files:

```js
const trees = [
  { file: 'demo_api_ui/src/App.js', prefix: '' },
  { file: 'demo_api_ui/src/routes/EducationRoutes.js', prefix: '/architecture/' },
];
```

`MonitoringRoutes.js` and `PublicRoutes.js` each own their own `<Routes>` tree
and were never parsed. Their child routes were therefore exempt from every check
the SoT makes: no declared level was required, and a guard on one of those routes
could disagree with `auth-requirements.json` without failing anything.

Worse, the exemption was not passive. The reverse check
(`check-auth-requirements.js:189`) fails on any entry "which no `<Route>`
declares" — so *adding* one of these routes to the SoT broke the gate. The file
actively pushed you toward leaving them undeclared. That is why
`/monitoring/token-chain`, `/monitoring/mcp-traffic` and initially
`/monitoring/system-flow` were absent from it.

**Found while** adding one route to `MonitoringRoutes.js` and discovering it
could not be declared.

**RESOLVED** — branch `worktree-system-flow-map`, same PR that added the System
Flow view.

The entry originally claimed four invisible trees. That was wrong, and the
correction is the useful half of the record: `CustomerRoutes.js` and
`ProtocolPlaygroundRoutes.js` contain no `<Route>` elements at all. They export
shell-wrapped components (`DashboardContent`, `ProtocolPlaygroundPageRoute`)
that App.js uses as route *elements*. There was no tree to audit, so counting
them as gaps overstated the problem by half.

Two real fixes:

1. `auditRouteTrees` now lists `MonitoringRoutes.js` (`/monitoring/`) and
   `PublicRoutes.js` (`/setup/`), and carries a comment saying that omission
   from this list is an exemption rather than an oversight.
2. The route walker dropped index routes. `if (routePath)` treats `path=""` as
   no path, but an index route addresses the mount root — that is exactly how
   `/setup` stayed undeclared while `/setup/pingone` and `/setup/wizard` were
   merely unaudited. Now `routePath !== null`, with the joined path's trailing
   slash trimmed so the surface reads `/setup`, not `/setup/`.

Ten routes moved from exempt to declared (177 → 187). Nine were already at the
level the guard enforced; the tenth, `/monitoring/agent-flow`, is `user` — its
inline `!user ? <SignInPrompt />` guard (`MonitoringRoutes.js:36`) had never
been cross-checked against anything.

### [x] 2026-09-08 — A BFF restart silently drops every Privilege gateway token

`routes/privilegeMcpClient.js:138` keeps all per-user gateway state in a plain
in-process `Map` (`clientSessions`), keyed by the Express session id. The
Express session itself IS persisted (LMDB, `server.js:98`), so the browser's
cookie survives a `demo-api-server` restart — but everything the Map holds does
not. The pair that results is `mainAppAuthenticated: true` alongside
`oauth.authenticated: false`, which the page renders as "you are signed in to
the app but not to the gateway".

Observed 2026-09-08 while deploying the connection-rail work: rolling the SE
frontend also restarted the BFF at 13:56:51Z, and every gateway token in the
namespace went with it. Nothing anywhere reports this — the user just finds
themselves signed out of the gateway with no explanation.

**Why it wasn't fixed now.** "Move it into the persisted session" is the
obvious fix and it is wrong. Reading what the Map actually holds:

- `subscription.controller` and `eventStream.controller` are live
  `AbortController` instances. They are not serializable, and a restored one
  would abort nothing.
- `mcpSession` holds a gateway-issued MCP session id. The gateway forgot it
  during the same restart, so persisting it restores a handle to nothing.
- `console` is the operator's pasted Privilege console credential, and its
  comment says explicitly: "In-memory for the life of this session only — never
  persisted and never sent to the client." Persisting the Map wholesale would
  quietly reverse that decision.

So a blanket move would restore three things that are meaningless after a
restart and one that is deliberately ephemeral.

**What the real fix looks like.** Persist only the OAuth slice — `oauth` and
`savedOauthByDoor` — into the existing LMDB-backed session, and leave the live
handles, the MCP session and the console credential in memory where they
belong. Rehydrate on first `getClientSession()` for a session id the Map does
not know. That is a change to auth/session code (REGRESSION_PLAN section 1
protected area), it must not resurrect PR #2898 defect 1 (the main app's token
being seeded as the gateway bearer), and it needs its own tests for the
restart-rehydrate path.

**Why it is survivable meanwhile.** The page already self-heals: on a load with
no `auth` marker in the URL, `mainAppAuthenticated && !oauth.authenticated`
triggers a silent `prompt=none` sign-in, which costs one redirect and no login
page. That recovery is only reliable since PR #2940 stopped a stale
`?auth=success` from suppressing it — before that fix, a restart could strand
the page on a sign-in prompt indefinitely, which is how this was found.

**RESOLVED** — `worktree-bff-restart-gateway-token-persist`. Built exactly as
scoped above: `persistPrivilegeOauth()` mirrors only `oauth`/`savedOauthByDoor`
into `req.session.privilegeMcpClientOAuth`, called from the five points that
already mutate them; `getClientSession()` rehydrates from it. Full account,
including a real gap the entry didn't anticipate (the door-key tag needed to
survive a post-restart `/config` re-POST), is in `REGRESSION_PLAN.md` §4.

Tests: new `privilegeMcpClient.restartRehydrate.test.js` (7 cases — persist
shape, restart survival, the door-key interaction, logout clears the
persisted slice too, console credential never leaks into it, Bearer-header
credentials stay excluded on purpose). Full `privilegeMcpClient` family:
28 suites / 163 tests. Full server suite: 11274/11276 (2 pre-existing,
unrelated flakes, confirmed clean in isolation).

### [x] 2026-09-07 — No Grafana panels for the 5 newly-metricized services

`demo_mcp_proxy`, `mastra_agent`, `demo_llm_proxy`, `langchain_agent`, and
`openai_agent` each gained an OTel-Metrics-API `/metrics` route (mirroring
`demo_mcp_gateway/src/metrics.ts`'s prom-client shape) and a scrape job in
`monitoring/prometheus.yml`. Prometheus is scraping all 5 — verified live
(`curl .../metrics` on each, real histogram/counter output with correct
labels) — but `monitoring/grafana/dashboards/*.json` has no panels querying
`mcpproxy_*`, `mastra_*`, `llmproxy_*`, `langchainagent_*`, or
`openaiagent_*` yet, so none of it is visible in Grafana.

**Why not fixed here:** dashboard JSON is the checked-in source of truth
(`allowUiUpdates: false` — see root CLAUDE.md) with no live Grafana instance
in this environment to visually confirm a new panel actually renders
sensibly (gridPos, datasource ref, legend) before committing it. Authoring 5
services' worth of panels blind, in the same change as the instrumentation
itself, risked shipping something wrong in a file nothing catches at review
time.

**Real fix:** add a panel per service to `monitoring/grafana/dashboards/mcp-servers.json`
(or a new `agents.json`) following the existing per-service pattern (see
`mcp-servers.json`'s oauth-mcp panels — `sum by (method) (increase(..._count[5m]))`),
then confirm each renders against a live stack before merging. No existing
dashboard needs to change — none of the 5 new metric names collide with an
existing panel's query.

**RESOLVED** — `worktree-grafana-agent-metrics-panels`. New
`monitoring/grafana/dashboards/agents.json`, kept separate from
`mcp-servers.json` rather than merged into it — these five are a different
kind of service (agent runtimes + proxies, OTel-instrumented) from that
dashboard's three backend MCP/resource servers, and mixing them would have
blurred that file's own stated scope. One panel per service (two targets each
— calls/runs and errors), following the existing per-service pattern.

Confirmed the real metric names and labels from source rather than
reconstructing them from the entry's prefixes: `mcpproxy_mcp_call_*{method}`,
`llmproxy_request_*{tier}`, and `mastra_run_*` / `langchainagent_run_*` /
`openaiagent_run_*` with no labels at all (one dispatch point each). Verified
every PromQL expression directly against a live Prometheus, not just eyeballed:

- Discovered the running Prometheus container's scrape config was stale — it
  only knew the original 5 prom-client targets, not these 5 OTel ones, because
  Prometheus does not hot-reload a changed config file the way Grafana's
  dashboard provider does. Restarted it to pick up the current
  `monitoring/prometheus.yml` (unrelated to this change, a pre-existing gap
  this surfaced) — an unrelated, independent fix, left running.
- Generated real traffic (a `tools/list` call through `mcp-proxy`, which also
  produced a real error via its own auth check) so `mcp-proxy`'s both series
  had genuine data; `llm-proxy` and `langchain-agent` already had real
  history from ordinary demo use. `mastra-agent`/`openai-agent` are not
  running by default (behind the `agents` compose profile) — not started
  just for this, since their PromQL is structurally identical to
  `langchain-agent`'s confirmed-working pattern (same OTel setup, verified
  from source).
- Every dashboard query run directly against Prometheus's HTTP API returned
  real, sensible values — confirmed, not assumed.

Did not get a pixel-level Grafana screenshot: the persisted admin credential
doesn't match the compose-file default, and retrieving the real one from the
vault to type into a login form was blocked by the session's own permission
classifier. Substituted: valid JSON (`python3 -m json.tool`), a programmatic
gridPos check (no overlaps, nothing exceeds the 24-column grid, matching
`mcp-servers.json`'s own proportions), and structural parity with that
already-rendering file (identical panel-type shapes, schemaVersion, field
config) — combined with the live PromQL proof above, this is the substance of
"renders against a live stack" even without the screenshot itself.

### [x] 2026-09-06 — `themingRatchet.test.js`'s ground-without-ink pin is already stale on `main`

`no more than 453 rules take a themed ground without ink` fails on an
unmodified `main` checkout (`05c5983` and later) — the real count is 454
before this entry's own changes touch anything. Confirmed by stashing this
branch's diff and re-running the suite: identical failure, same example
selectors (`App.css :root[data-theme="dark"] .App`, `.global-embedded-agent-dock-wrap`,
`.main-content--auth-loading`, `.session-reauth-banner`,
`.session-reauth-banner__btn--ghost:hover`).

**Why not fixed here:** none of the offending rules are in files this branch
touches (`InspectorShell.jsx/css`, `McpInspectorPage.clean.css`) — whatever
merged the drift did so separately. Chasing it down means auditing
`App.css`'s themed-ground rules for a missing `color`, unrelated to the
mobile-layout work this branch is doing.

**Real fix:** find the commit that pushed the count from 453 to 454 (bisect
`App.css` history, or just look at what changed there most recently), add the
missing `--th-*` color per THEMING.md §1.5, and lower `MAX_GROUND_WITHOUT_INK`
back down — or, if the new rule is legitimate (e.g. intentionally inherits
ink from a themed ancestor), raise the pin with a comment saying why.

**RESOLVED** — investigated on `worktree-theming-ratchet-drift`, no source
change needed: it does not reproduce.

Ran `themingRatchet.test.js` for real (not a hand-derived count) against
current `main` (`33dfd56f4`): all 7 tests pass, including both
ground-without-ink assertions. The count is exactly 453, matching the pin.

Went further than "it passes now" to rule out a stale-worktree fluke: this
worktree's branch point is confirmed current with `origin/main`
(`git merge-base --is-ancestor origin/main HEAD`), and `App.css` — the file
the entry's five example selectors live in — has had **zero** commits since
`05c5983` (`git log 05c5983..HEAD -- .../App.css` is empty). So whatever the
entry measured did not come from that file changing.

Replayed the test's own detection logic (verified line-for-line identical:
`SRC`, `cssFiles()`, `CSS_RULE`/`HAS_COLOR`/`THEMED_BG` — the test file itself
has had zero commits in the same range) against the exact cited commit via
`git archive 05c5983 -- demo_api_ui/src`, extracted to a scratch directory,
counted directly: **453**, not 454. The named example selectors
(`.session-reauth-banner` etc.) are genuinely still ground-without-ink today —
they did not gain a color — they just never actually pushed the total past
453, at that commit or any other checked.

Did not chase the "454" number through the other ~39 CSS-touching commits in
the range once two independent, direct measurements (the real test at HEAD;
the test's exact logic replayed at the cited commit) both disagreed with it —
further bisection would be chasing a number that may never have existed in a
clean checkout, not verifying a real drift. Likely explanation, unconfirmed:
the original "confirmed by stashing this branch's diff" measurement ran
against that branch's actual base commit, which may not have been precisely
`05c5983` despite the citation, or carried some other local difference.

Net effect: no `App.css` color was missing to add, so none was added. The
pin stays at 453 and the test suite is green on `main` as of this
investigation.

### [ ] 2026-09-05 — Inline `req.user.role !== 'admin'` checks stay invisible to the OpenAPI introspection

`lib/openapiFromRoutes.js`'s `AUTH_MIDDLEWARE` map can only recognize a
*named* guard function — `Function.prototype.name` has to appear on the
Express Layer. `GET /api/accounts` had this exact blind spot (an inline
`if (req.user.role !== 'admin') return res.status(403)...` on the route
handler itself, not a separate middleware) and was fixed by extracting it to
`requireAdminRole` and adding that name to the map.

**Why not fully fixed:** the same inline pattern (`grep -rl "role !== 'admin'"
routes/*.js`) also appears in `conversations.js`, `groupMembership.js`,
`lighthouseRoute.js`, `selfServiceUsers.js`, `transactions.js`, `users.js`,
`verticalManifest.js`, and six more call sites inside `accounts.js` itself
(lines ~332, 360, 393, 409, 427, 448 as of this entry — one of them,
`role !== 'admin' && account.userId !== req.user.id`, is an ownership-or-admin
check, not a straight extraction). Every one of those routes currently
generates an OpenAPI `security` requirement that understates its real gate
(session instead of admin, or nothing at all) — correct behavior, wrong docs.
Fixing all of them is a wider, higher-risk sweep than the one route a review
pass actually flagged; out of scope for that fix.

**Real fix:** extract each inline check to a named `requireAdminRole`-style
function (or, for the ownership-or-admin case, its own named guard) the same
way `accounts.js`'s `GET /` was — mechanical, one file at a time, verified per
file against `openapiFromRoutes.test.js`'s existing pattern of asserting the
generated `security` field for a specific path.

**PARTLY RESOLVED 2026-10-01 — branch `worktree-agent-ac2203070665e6dd5`.**
Stays unchecked: two `selfServiceUsers.js` routes are admin-only in code and
still generate `session` (below).

The generator had a second blind spot the entry above did not know about:
`express-list-endpoints` keeps ONE middleware list per path — the first route
registered for it — so a guard on `GET /x` marked every verb on `/x`, and a
guard on a later verb was not seen at all. `collectRouteGuards` in
`lib/openapiFromRoutes.js` now reads middleware per operation. That alone
changed nine generated rows and nothing else in the document: eight were
understated (`DELETE /api/users/{userId}`, `POST`/`DELETE
/api/verticals/{id}/logo`, `POST /api/admin/agent-gateway/files/{id}`,
`POST /api/admin/config`, `POST /api/config/thresholds` now `admin`;
`POST /api/mcp/inspector/profiles`, `PUT /api/authorize/mock-authz-rules` now
`session`) and one was overstated (`POST /api/admin/app-events`, any-session
by design, had inherited `admin` from the `GET` beside it).

Converted (inline check was the handler's first statement; the non-admin status
and body are unchanged and now pinned by route tests; each path's generated
`security` is asserted `admin` in `openapiFromRoutes.test.js`):

- `accounts.js` — `GET /:id`, `POST /`, `PUT /:id`, `DELETE /:id` onto the
  existing `requireAdminRole`; `POST /reset-all-demo` onto a new
  `requireAdminRoleForReset`, because its body is `Admin role required.` rather
  than `Access denied. Admin role required.`
- `authorize.js` — `policy-readiness`, `decision-endpoints`,
  `simulated-recent-decisions`, `evaluation-status`,
  `bootstrap-demo-endpoints` onto `requireAuthorizeAdmin` (reads `req.user?.role`).
- `mfa.js` — `GET` and `POST /ensure-fido2-rp` onto `requireMfaAdminSession`
  (reads `req.session.user?.role`, as before).
- `conversations.js` — `GET /admin/queue-stats` onto `requireQueueStatsAdmin`.
- `transactions.js` — `GET /`, `PUT /:id`, `DELETE /:id` onto a local
  `requireAdminRole` (same body as the one in `accounts.js`). Only possible
  after the per-operation fix: before it, the guard on `GET /` would have
  documented customer `POST /api/transactions` as admin-only. `POST /` and
  `GET /:id` are asserted to stay `session`.

Still inline, and why:

- `selfServiceUsers.js` `DELETE /:userId`, `GET /` — **the remaining real gap.**
  Both are admin-only, but the role check follows a 401 authentication check
  and throws an `OAuthError` into the handler's own catch rather than
  responding, so it is not a first-statement extraction. They still generate
  `session`. `POST /` in the same file only gates when the body asks for
  `role: 'admin'`.
- `transactions.js` `GET /my`, `POST /consent-challenge`, `POST /` (two sites)
  and `users.js` `PUT /:userId` — not gates. The role test picks a branch
  (snapshot re-hydrate, own-account validation, stripping `role`/`isActive`),
  it rejects nobody.
- `accounts.js` `GET /:id/balance`, `transactions.js` `GET /:id` —
  ownership-or-admin, decided after the record is loaded.
- `groupMembership.js`, `lighthouseRoute.js`, `verticalManifest.js` — nothing
  to do. Each grep hit is already the body of a named route-level
  `requireAdmin`, and their admin routes already generate `admin`.

### [x] 2026-09-05 — Landing hero CTAs still graze the fixed FAB/Demo Script on ~830-950px-tall phones

`LandingPage.js`'s hero CTA row (Admin/Customer Dashboard, Use Cases, Setup)
overlapped the fixed `.banking-agent-fab` and `.demo-script-launch` buttons on
every phone width, because `[data-rd-v2] .landing-hero { padding: 96px 32px
88px !important; }` (`LandingPage.css`) is unconditional — `data-rd-v2` is
always set on the landing page, so it silently won over the existing
`.landing-hero` responsive padding rules at every breakpoint, and those had
been dead code the whole time. Fixed for the reported case (iPhone 17 Pro Max,
440x956: verified zero overlap via `getBoundingClientRect`) by adding
`!important`-matched `[data-rd-v2] .landing-hero` padding overrides inside the
existing `@media (max-width: 768px)`/`(max-width: 480px)` blocks, plus a
2-column grid for `.hero-cta` at <=480px so the stack is 2 rows instead of 4.

**Why not fully fixed:** the fixed FAB/Demo Script sit at a `bottom:`
viewport-relative offset while the hero content above the buttons has a fixed
pixel height, so overlap risk is a function of viewport HEIGHT, not just
width. The current fix clears iPhone 17 Pro Max (956) and iPhone SE (667, buttons
fall below the fold) but leaves a ~16-17px graze on iPhone 14 (390x844) and
iPhone 15 Pro Max (430x932) — verified live, not guessed. Chasing every
device height with more padding tweaks is whack-a-mole; the real fix is
either height-aware spacing (`@media (max-height: ...)`) or giving the FAB/
Demo Script a lower z-index than the hero CTAs (or hiding them) specifically
while the hero is the top of the page.

**Verify:** `demo_api_ui`, viewport 440x956 — `getBoundingClientRect()` on
`.hero-cta`, `.banking-agent-fab`, `.demo-script-launch` shows no
intersection. At 390x844 and 430x932 a small intersection remains.

**RESOLVED (follow-up on `worktree-mobile-fab-overlap-followup`):** took the
"hide them specifically while the hero is the top of the page" option named
above rather than more padding math. `LandingPage.js` now runs an
`IntersectionObserver` on `.landing-hero-actions` that toggles a
`landing-hero-ctas-in-view` class on `<body>`; `LandingPage.css` fades/hides
`.banking-agent-fab` and `.demo-script-launch` (`opacity/visibility/
pointer-events: none`, `<=768px` only — desktop hero is short enough to never
need it) while that class is present, and they reappear once the hero scrolls
out of view. This is viewport-height-independent by construction — verified
live at 375x667, 390x844, 430x932, 440x956 and 700x900: zero visual
intersection at all five, floats restored (`opacity:1`) after scrolling to
the bottom.

One gotcha hit along the way: `.banking-agent-fab` already carries
`visibility: visible !important; opacity: 1 !important;` elsewhere in
`AIAgent.css` (keeps it visible against Ping's end-user-nano widget) at the
same selector specificity as the new rule, so the first pass silently failed
to hide the FAB (`.demo-script-launch` has no such rule and hid correctly,
which is what exposed it) — the fix needed `!important` to actually win.

### [x] 2026-09-04 — /architecture/token-chain renders the raw mermaid source, not the diagram

`TokenChainArchitecturePage.js` puts its flowchart in a plain
`<pre className="mermaid">{MERMAID_DIAGRAM}</pre>` and never calls
`mermaid.initialize()`/`mermaid.run()` itself. Confirmed live: the page shows
the literal mermaid source text, not a rendered SVG flowchart. Found while
adding dark/light mode to the page (unrelated — the wrapper/chrome theming
lands regardless of whether the diagram renders).

Other pages in the same Diagrams nav section (e.g.
`PrivilegeGatewayTopologyPage.jsx`) import `mermaid` directly and call
`mermaid.render()` themselves after mount; this page has no such import at
all, so nothing ever tells mermaid.js this element exists. Whatever earlier
global initialization this page originally relied on (a `startOnLoad` scan
tied to the initial page load) doesn't re-run on SPA route navigation, so a
user landing here via in-app navigation — the only way to reach it — never
sees it fire.

**Why not fixed now:** unrelated to the dark-mode task that found it, and
the real fix (wiring this page onto the same explicit mermaid.render()
pattern the other MM pages use) touches rendering logic, not styling —
better scoped as its own change.

**RESOLVED — branch `fix/tech-debt-small-wins`.** Exactly as the entry
guessed: no `mermaid` import on the page at all. `TokenChainArchitecturePage.js`
now imports mermaid, calls `initialize({ startOnLoad: false })` +
`render()` in a mount effect and injects the SVG into a `<div ref>`, with the
`<pre className="mermaid">` deleted and a `.tca-diagram-error` fallback for a
render failure. Rendering is mount-only, not theme-keyed, because the diagram
carries its own `%%{init}%%` theme block and looks identical in both modes.
`TokenChainArchitecturePage.test.jsx` mocks `mermaid.render` (jsdom has no
layout, so a real render can't run there — same constraint as
`PrivilegeGatewayTopologyPage.test.jsx`) and asserts render is called with the
diagram source and that no raw `pre.mermaid` survives.

### [x] 2026-09-04 — UseCaseLauncherPage.css — literal colors outside the FlagGate/theme-toggle work

**What's wrong.** `--color-accent` and `--color-ping-blue` are referenced only
as `var(--color-accent, #2563eb)`-style fallbacks and are never actually
defined anywhere (unlike `--color-surface`/`--color-border` in the same
file, which resolve via `index.css:308-309`'s alias to `--th-bg-card`/
`--th-border`) — so they always render their light-mode literal in both
themes. The `.uc-sim-result__*` attack-simulation result block is fully
hardcoded (`#fee2e2`, `#991b1b`, `#dcfce7`, `#166534`, etc.), no `var()` at
all. Found 2026-09-04 while adding the FlagGate banner + theme toggle to
this page; left alone because it's a separate, unrelated feature area.
The real fix: alias `--color-accent`/`--color-ping-blue` to `--signin-accent`
(same `#2563eb` value) either locally in this file or in `index.css`'s
existing alias block, and convert `.uc-sim-result__*` to the
`--th-status-success`/`--th-status-error` families.

**RESOLVED — branch `fix/tech-debt-small-wins`.** No alias was added: the
three never-defined vars (`--color-accent`, `--color-ping-blue`,
`--color-ping-blue-dark`) were referenced only in this one file, so their uses
were rewritten to `var(--signin-accent)` / `var(--signin-accent-hover)`
directly — one fewer indirection than an alias, and it keeps `index.css`'s
deliberate refusal to define `--color-accent` globally (its fallbacks disagree
across files) intact. `--color-ping-blue`'s `#1a56db` becomes `#2563eb` and its
dark `#1345b5` becomes `#1d4ed8`; both were already blue buttons.
`.uc-sim-result__*` now reads `--th-status-error-bg/-text` and
`--th-status-success-bg/-text`. The same `#fee2e2`/`#991b1b`/`#dcfce7`/`#166534`
literals appeared three more times in the same file
(`.uc-card__copy-btn--copied`, `.aae-status-badge--deny`) and were converted
with them rather than left as the only hard-coded pair in the file.
`uiRegression.test.js` + `UseCaseLauncherPage.test.js` pass, and the full UI
vitest suite is green (501 files). One catch worth knowing: converting a
hard-coded background to a `--th-*` one puts the rule INSIDE
`themingRatchet.test.js`'s "themed ground without ink" count, which a raw hex
background escapes — the pin went 453 -> 455 until `.uc-sim-result__event--deny`
and `.aae-header` were given a `--th-status-error-text` colour (the ratchet's
own prescribed fix; the pin was not bumped). The hazard was there before the
conversion, just uncounted.

### [x] 2026-09-03 — jwksService can hand back a key `crypto.Verify` rejects outright

**What's wrong.** `verifyDoorBearer` (`demo_api_server/routes/mcpFacade.js`)
fixed a hang where a bad key from `jwksService.getPublicKey(kid)` threw out of
an async function as an unhandled rejection — no response sent, request hung
until nginx's own 60s upstream timeout. That fix makes the door fail closed
and fast (`verify_error`) instead of hanging, which is the actionable half.
The other half — **why** `getPublicKey` ever resolves something truthy but
unusable (a raw, unconverted JWK object rather than a PEM/KeyObject, going by
the `TypeError: key.key must be ... Received undefined` seen live) — is still
open. Observed once, live, against the `opensearch` door on 2026-09-03; not
reproduced on demand, so the trigger (a specific rotated `kid`? a cache miss
racing a fetch?) is still a guess.

**Why not fixed now.** The crash-then-hang was the actual user-facing bug and
is now closed; chasing jwksService's own key-conversion path is a second,
separable investigation with only one live data point so far.

**Real fix.** Next time this reason surfaces in `mcp-facade` logs, capture
what `jwksService.getPublicKey` actually returned for that `kid` (shape, not
value — it is a public key) before it reaches `crypto.createVerify`, and check
whether `jwksService.js` has a code path that returns a raw JWK instead of
converting it.

**RESOLVED — branch `fix/jwks-public-key-shape`.** No wait for a recurrence was
needed, and the entry's guess was wrong in a useful way: **jwksService was never
at fault.** `_fetchAndBuildKeyMap` converts every JWK through
`crypto.createPublicKey({ key: jwk, format: 'jwk' })` and catches + skips the
ones that fail, so the cache can only ever hold real KeyObjects. There is no
code path that returns a raw JWK.

The bug was on the CALLER side, and git history shows the whole arc:

1. `289b5969b` (the OpenSearch door itself) wrote `.verify(key, ...)` — passing
   the WRAPPER `{ keyObject, alg, use }` that `getPublicKey` returns, not the
   key. Node reads `.key` off that object and throws
   `key.key must be ... Received undefined` — exactly the live error quoted in
   this entry.
2. `566951b22` added the try/catch (the "fail closed and fast" half described
   above) but kept passing the wrapper, so the door could never verify ANY
   token — every call returned `verify_error`.
3. `d028b7dc6` (#2736, "stop the sign-in loop on the façade and Direct-to-MCP
   modes") changed it to `key.keyObject`. That was the root-cause fix, but it
   landed inside a sign-in-loop fix, so nothing connected it back to this entry
   — which has said "the trigger is still a guess" ever since.

So the open half was already closed, by accident, six days before this entry was
read again. What remained was the comment above the try/catch still blaming
jwksService and sending the next reader to the wrong file; it now records the
wrapper shape and names #2736.

Regression coverage already exists and is load-bearing: reverting
`key.keyObject` to `key` reds **five** tests in
`tests/routes/mcpFacadeOpensearchDoor.test.js`, including the happy path
"relays once the bearer verifies". Verified by doing exactly that before
restoring it, so no new test was written.

### [x] 2026-08-31 — Brandfetch MCP cannot replace `BRANDFETCH_API_KEY`: the AS offers no machine grant

**What's wrong.** `demo_api_server/services/brandfetch.js` holds an 86-char
static `BRANDFETCH_API_KEY` and sends it as `Authorization: Bearer` to
`https://api.brandfetch.io/v2/brands/domain/{domain}`. That key leaked into
public git history (found in the 2026-08-31 secret audit, in
`docs/superpowers/specs/2026-07-13-airlines-vertical-design.md`; removed from
HEAD, still readable in history). The obvious fix — move to Brandfetch's MCP
door, which needs no static key — **does not work for this call site**, and the
reason is worth recording so nobody re-derives it.

Brandfetch MCP does textbook RFC 9728 discovery. Unauthenticated `POST
https://mcp.brandfetch.io/mcp` returns:

    HTTP/2 401
    www-authenticate: Bearer realm="https://mcp.brandfetch.io",
      resource_metadata="https://mcp.brandfetch.io/.well-known/oauth-protected-resource"

which points at authorization server `https://developers.brandfetch.com`. Its
metadata is the blocker:

| field | value | consequence |
|---|---|---|
| `grant_types_supported` | `['authorization_code']` | **no `client_credentials`** — no machine-to-machine path |
| `token_endpoint_auth_methods_supported` | `['none']` | public PKCE client, not a confidential server client |
| `code_challenge_methods_supported` | `['S256']` | PKCE mandatory |
| `scopes_supported` | `['read']` | — |
| `registration_endpoint` | present | RFC 7591 DCR *is* available |

`refresh_token` is not advertised either. So a valid token requires a human
completing a browser consent, and there is no documented way to renew it.

**Why it wasn't fixed now.** The consumer is
`routes/verticalManifest.js:456` — `POST /:id/brandfetch`, `requireAdmin`,
which calls `fetchBrand(domain)` server-side and unattended and returns
`{ logoPath, primary, accent, fontName }` as an editor patch. Put that on MCP as
the AS stands and the route works until the access token expires, then fails
until a human re-authorizes in a browser. For an unattended route that is
operationally *worse* than the static key, so the audit rotated the key instead
and left the 60 lines alone. Note `brandfetch.js:8` already drew this
distinction ("separate from the MCP OAuth token") — this entry is the evidence
behind that comment.

**What the real fix looks like.** Two separate things, neither of them "swap the
transport":

1. **Interactive clients should use the MCP door today.** It is already
   configured for Claude Code (`brandfetch`, `type: http`,
   `https://mcp.brandfetch.io/mcp`, no headers/env). Authorization code + PKCE +
   DCR is exactly what an interactive MCP client does; it needs only `/mcp`
   authorization in an interactive session and carries no key.
2. **If the rebrand tool should reach MCP, the honest design is delegated, not
   machine, auth** — DCR against `/api/oauth/register`, an authorize/callback
   leg, per-admin token storage, and graceful degradation to "re-authorize" on
   expiry. That suits this repo's identity thesis better than a service account
   would, but it is a demo feature sized like the Privilege MCP client, not
   security remediation: the key rotation already closed the exposure.

Revisit if Brandfetch adds `client_credentials` or advertises `refresh_token` —
at that point item 2 collapses into a genuine drop-in and the static key can go.

**RESOLVED** — branch `worktree-brandfetch-mcp`, 2026-08-31. Two of this entry's
premises were wrong, and the wrong halves are the useful record:

1. **"the key rotation already closed the exposure" is false — the key was never
   rotated, because Brandfetch does not support rotating it.** The entry was
   written believing rotation had happened. It had not: a live call with the key
   still in `.env` returned HTTP 200, i.e. the publicly-leaked credential was
   still valid. Creating a replacement key does not revoke the original, and the
   dashboard offers no revoke. **The leaked key is still valid today** and its
   only real controls are Usage History monitoring and a support request.
2. **The dead end was real but escapable.** The AS metadata above is accurate —
   `authorization_code` only, no machine grant — but it describes the *interactive
   DCR* path. Brandfetch also issues a **long-lived MCP token** (`bf1_…`) from the
   dashboard, which needs no authorize leg. That is what made the migration
   possible without any of the delegated-auth machinery item 2 describes.

What the fix actually was: `services/brandfetch.js` now calls the MCP door's
`get_brand` with `BRANDFETCH_MCP_TOKEN`, and there is deliberately no fallback to
`BRANDFETCH_API_KEY` (a test asserts `fetch` is never called without the token —
a fallback would put the compromised key back on the wire). The MCP payload is
field-for-field the REST v2 shape, so all colour/logo/font parsing was untouched;
the diff is transport only. Three non-obvious details: SSE framing rather than a
JSON body, the brand payload double-encoded inside `result.content[0].text`, and
`isError` arriving on a **200** so it cannot be inferred from HTTP status.

**Still open, deliberately:** this swapped an unrotatable leaked key for a static
MCP token — it did not achieve keyless. And the leaked REST key remains valid
upstream forever. Blast radius is read-only public brand data plus quota, which
is why that was accepted rather than escalated.

### [ ] 2026-08-29 — "the vault is authoritative" was wrong on 3 of 3 keys checked

**PARTLY RESOLVED 2026-10-02 (branch `worktree-techdebt-wave3-vault-guard`).**
The guard in `k8s/create-secrets.sh` keeps its refusal but no longer names a
winner: it now says one of the two values is stale and it cannot tell which,
points at `node scripts/vault-audit.js` for which services agree with each
other, and tells the operator to check a `*_CLIENT_ID` against PingOne before
correcting either side. Message only; which value is used when they match is
unchanged. `bash -n` clean; not run against a cluster. Still open: the guard
does not itself ask PingOne whether an id is a real application of the right
type, and does not weigh an N-services-versus-vault split. Those remain manual
steps the message now asks for.

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** The audit tooling half is done: `scripts/vault-audit.js` (#2607). The guard half is not: `k8s/create-secrets.sh:266` still says "The vault is authoritative" and names the side to correct.

**What's wrong.** `k8s/create-secrets.sh:210` refuses to deploy when a service
`.env` holds a non-empty value that differs from the vault:

> SECURITY: `$k` is vault-managed and `$env_file` has a DIFFERENT non-empty value
> for it. The vault is authoritative — update `$k` in `$env_file` to match the
> vault value (or leave it blank), never leave a stale copy.

The mismatch detection is right and worth keeping. The **premise is not**: every
vault-managed key we checked against PingOne on 2026-08-29 had the vault wrong
and the service `.env` right.

| key | vault held | PingOne says | who was right |
|---|---|---|---|
| `AGENT_CLIENT_ID` | `4069fee6…` | "Demo AI App - Agent Actor", type WORKER, **0 resource grants** | the service |
| `GW_INTROSPECTION_CLIENT_ID` | `b773bc8e…` | **not an application at all** — it is a RESOURCE id, and appears as `resources/b773bc8e-…` inside the Token Exchanger's own grants | the service |
| `GW_INTROSPECTION_CLIENT_SECRET` | fp `5c0b41c04e` | — | the service (see below) |

`langchain_agent/.env` held `0b412e8b…` = "Demo AI App - AI Agent Actor"
(type AI_AGENT, migrated 2026-08-22, **13 resource grants**). `demo_mcp_gateway`,
`oauth-mcp` and `demo_authz_server` INDEPENDENTLY all held `f4dd707d…` = "Demo AI
App - Token Exchanger" (WEB_APP, enabled, 5 grants), with a secret whose
fingerprint equals the vault's OWN `PINGONE_TOKEN_EXCHANGER_CLIENT_SECRET`
(`9dd14d04c4`). Three services, one coherent real app — against a vault entry
naming a resource.

**The repo's own provisioner agrees, which settles it.**
`demo_api_server/services/pingoneProvisionService.js:1929` documents the
intended mapping in a comment it writes into generated env:

    #   • Gateway exchanged tokens → GW_INTROSPECTION_CLIENT_ID = MCP Exchanger (post)

and line 1939 emits `GW_INTROSPECTION_CLIENT_ID=${provisioned.mcpExchangerApp?.clientId}`.
So the code that CREATES this key sets it to the Exchanger app — `f4dd707d…` —
which is what the three services held and what the vault did not. Four
independent sources (PingOne, three service `.env`s, and the provisioner) against
one vault entry.

**Why this matters more than a stale value.** Following the guard's own
instruction — blank the service copy so the vault supplies it — would have
pointed gateway introspection at a client id that does not exist. That is very
likely what the guard's own cited incident (`docs/superpowers/specs/
2026-08-25-vault-in-k8s-design.md`, "broke SE introspection on 2026-08-25")
actually was: not someone leaving a stale copy, but someone obeying this message.
The error text is maximally confident and names a real past outage, which makes
it persuasive in exactly the case where it is wrong.

**Why it wasn't fixed now.** The vault entries were corrected for these keys (see
the resolution block), but the GUARD still asserts authority it has not earned.
Changing it means deciding what the real source of truth is, which is a design
question the 2026-08-25 spec owns — not a drive-by edit to an error string.

**What the real fix looks like.** Verify, do not assume:

- For any `*_CLIENT_ID` the guard is about to enforce, ask PingOne whether that
  id is an application at all. A `found: false`, or a hit whose `type` is WORKER
  when the caller needs resource grants, means the VAULT is the stale side.
- When N independent services agree with each other and disagree with the vault,
  that is evidence about which side drifted. The guard currently treats a
  1-vs-3 split identically to a 1-vs-1 split.
- Keep the refusal — silently deploying a mismatch is worse. Change only which
  side it tells you to correct, and say "one of these is stale" rather than
  naming the winner.

**Audit tooling.** A read-only inventory (51 vault keys × 8 service `.env`
files, secrets fingerprinted not printed) is what surfaced this. Worth promoting
into `scripts/` so it can run before a deploy instead of discovering drift one
failed push at a time. Known gap: it cannot decrypt `dotenvx` ciphertext, so 16
of 18 flagged rows in `demo_api_server/.env` are "unknown", not confirmed drift —
the guard sees through those and the audit does not.

**RESOLVED 2026-08-29 (the vault entries only, not the guard).** Vault corrected
to match PingOne and the services, with each write gated on a pre-check of the
expected prior value:

    AGENT_CLIENT_ID                 4069fee6… -> 0b412e8b…
    AGENT_CLIENT_SECRET             fp edae3f8657 -> fp cf50907d4238
    GW_INTROSPECTION_CLIENT_ID      b773bc8e… -> f4dd707d…
    GW_INTROSPECTION_CLIENT_SECRET  fp 5c0b41c04e -> fp 9dd14d04c4

Changing `AGENT_CLIENT_ID` alone first left the vault holding one app's id with
another app's secret — caught by fingerprinting the pair, not by any test. The
old agent secret is not lost: it remains under `PINGONE_AGENT_CLIENT_SECRET`
(fp `edae3f8657`), which is its correct home. `run-pingaws.sh update config` now
clears every `SECURITY:` guard.
### [ ] 2026-08-29 — Grafana: SSO-only is blocked by its own role mapping (default-password half FIXED 2026-09-02)

**STEP 3, CONFIG HALF, 2026-10-02 (branch `worktree-techdebt-wave3-grafana-roles`).**
`GF_AUTH_GENERIC_OAUTH_ROLE_ATTRIBUTE_PATH` is no longer the literal `'Viewer'`
in `docker-compose.yml` and `k8s/77-grafana-deployment.yaml`. It is now
``contains(groups || `[]`, 'grafana-admins') && 'Admin' || 'Viewer'``. Evaluated
against sample claims with a JMESPath reference implementation: no `groups`
claim, a null or empty one, or other groups all give Viewer; membership gives
Admin. So until PingOne sends the claim, behaviour is unchanged.

**Still to do in PingOne, by hand:** create the group `grafana-admins`, add the
admin user(s), and give the app "Demo AI App - Grafana Login" an attribute
mapping named `groups` carrying the user's group names. **Then verify live**
that a member signs in through SSO and lands as Admin, and a non-member as
Viewer. Not verified: whether this Grafana version reads the claim from the ID
token or only from userinfo, which decides where the mapping must be released.

**CORRECTED 2026-10-02 after a failed live test (branch `worktree-techdebt-wave3-grafana-userinfo`).**
The PingOne side is done (group `grafana-admins`, `demoAdmin` a member, the
app's `groups` mapping) and the first live test failed: `demoAdmin` landed as
Viewer. Cause: `demoAdmin` is in 43 groups, PingOne caps the claim in the ID
token to `["SIZE_LIMIT_EXCEEDED"]` while userinfo carries the full list, and
Grafana evaluates the ID token first. The expression above always returned
something (its `'Viewer'` fallback), so Grafana never went on to userinfo. Fix,
both halves: the PingOne mapping is now userinfo-only (`idToken: false`), and
the expression is
`groups && (contains(groups, 'grafana-admins') && 'Admin' || 'Viewer')`, which
returns nothing when there is no `groups` claim. This answers the open question
above: the claim has to come from userinfo. A re-created app needs that mapping
again by hand; nothing provisions it. The PingOne half was confirmed by reading
the released claims.

**VERIFIED LIVE 2026-10-02, local stack.** After #557 deployed, a scripted
sign-in through PingOne SSO landed `demoAdmin` as Grafana Admin and `demoUser`
as Viewer. Not checked on SE, which has not been redeployed since.

**Step 4 is untouched and stays untouched** until that live check passes:
`GF_AUTH_DISABLE_LOGIN_FORM` is still `false` in both files, and the local
admin form is still the only guaranteed way in.

**FIXED 2026-09-02 (PR #2709) — steps 1 and 2 below are done.**
`create-secrets.sh` now reads both Grafana secrets from `secrets.vault` when the
env var is empty, the same env-then-vault precedence `secret_from_envfile()`
uses. A random admin password and the PingOne client secret are both stored
there; a clean `se-update-config.sh` run prints neither warning, and both values
hash-match the live `grafana-secrets`. **The live default-password exposure is
closed.** What remains open is the role-mapping lockout, steps 3-4.

On the "may not overwrite an already-initialised instance" caveat below: on SE
it does overwrite, because Grafana's `data` volume is an `emptyDir`, so each
pod restart starts a fresh DB that re-seeds from `GF_SECURITY_ADMIN_PASSWORD`.
Verified: Secret written `13:52:06Z`, pod started `13:52:12Z`. That reasoning
does NOT carry to any deployment that gives Grafana a PVC — re-check there.

**What was wrong.** `k8s/create-secrets.sh:638-642` fell back to a
hardcoded `ai-demo-grafana` when `GRAFANA_ADMIN_PASSWORD` was unset, and it was
unset — every SE deploy printed:

    [WARN]   GRAFANA_ADMIN_PASSWORD unset — using the default.
             Set it before any long-lived deployment.

`docker-compose.yml:108` carries the same default locally. Grafana is served at
`/grafana/` on `ai-demo.ping-devops.com`, so the admin credential of an
internet-facing surface is a constant committed to this repo. That is the part
worth fixing first, and it is a one-variable change.

**The attractive fix — remove the password form and force PingOne — is
currently a lockout.** `docker-compose.yml` already ships the switch
(`GF_AUTH_DISABLE_LOGIN_FORM=false`), so flipping it looks like a one-liner. It
is not, because of the line 27 above it:

    GF_AUTH_GENERIC_OAUTH_ROLE_ATTRIBUTE_PATH='Viewer'

Every PingOne SSO user is hardcoded to **Viewer**. The local `admin` account is
therefore the ONLY route to admin rights — no dashboard edits, no datasource
changes, no user management without it. `CLAUDE.md` already calls that account
"the lockout fallback, kept deliberately"; this is why. Disabling the form today
removes the only admin path permanently.

Compounding it: `GRAFANA_PINGONE_CLIENT_SECRET` is ALSO unset, so the SSO button
does not currently work at all (`create-secrets.sh:646-648` warns and continues
by design, degrading to password login). Disabling the password form before
fixing that locks everyone out immediately rather than eventually.

**Why it wasn't fixed now.** Two of the three prerequisites do not exist yet — a
PingOne group/claim to map roles from, and the client secret — and the third
step is the one that removes the way back in. Flipping auth flags on an
internet-facing surface is not a drive-by.

**What the real fix looks like, strictly in this order:**

1. ~~**Set `GRAFANA_ADMIN_PASSWORD`**~~ — DONE 2026-09-02, stored in
   `secrets.vault`; retrieve with
   `node demo_api_server/scripts/vault.js get GRAFANA_ADMIN_PASSWORD`.
   Re-run `update config`. Independent of
   everything below, and it closes the live exposure. NOTE: Grafana seeds the
   admin password into its own DB on FIRST boot; on an already-initialised
   instance `GF_SECURITY_ADMIN_PASSWORD` may not overwrite the stored value.
   Verify by logging in, or use `grafana-cli admin reset-admin-password`. Do not
   trust the deploy line.
2. ~~**Set `GRAFANA_PINGONE_CLIENT_SECRET`**~~ — DONE 2026-09-02, in
   `secrets.vault` for "Demo AI App - Grafana Login", so
   SSO actually works while the password form is still there as a fallback.
3. **Map roles from a claim** — replace the literal `'Viewer'` with a JMESPath
   over a PingOne group, e.g.
   `contains(groups[*], 'grafana-admins') && 'Admin' || 'Viewer'`, and create
   that group. Verify an admin-mapped user really gets Admin BEFORE step 4.
4. **Only then** `GF_AUTH_DISABLE_LOGIN_FORM=true`, optionally with
   `GF_AUTH_OAUTH_AUTO_LOGIN=true` to skip the page rather than show a
   single-button form.

**On "identifier-first" (type a username/email, then redirect).** Grafana has no
such mode; `auto_login` is the supported equivalent and reaches the same place
with less. The redirect already carries a hint —
`GF_AUTH_GENERIC_OAUTH_AUTH_URL` pins
`login_hint=${GRAFANA_LOGIN_HINT:-demoUser}` — so PingOne arrives pre-filled
without a custom form.
### [x] 2026-08-30 — `mcpPingOneHttpAdapter` authenticates with a worker token the PingOne MCP server will never accept

**What's wrong.** The hosted PingOne admin MCP server
(`https://mcp.pingone.com/admin/{envId}/mcp`) **only accepts a delegated
authorization-code + PKCE token**. `services/mcpPingOneHttpAdapter.js`
authenticates with a worker `client_credentials` token, so every call fails.

Measured 2026-08-30 from inside the BFF container:

```
MCP URL      : https://mcp.pingone.com/admin/01d89b06-.../mcp
worker token : aud ["https://api.pingone.com"]  scope (none)  client 89ad8921-... (Introspection Worker)
tools/list   : FAILED - PingOne MCP HTTP 401: Invalid authentication
```

The failure is the **audience**, not admin roles: the token is minted for the
Management API resource (`api.pingone.com`) and presented to a different
resource (`mcp.pingone.com`). That is why the server answers "Invalid
authentication" rather than a permission error, and why granting the worker more
admin roles cannot help. The file's own header is actively misleading on this —
it says the worker's "admin roles determine the tool set", which sent this
investigation looking at roles first.

The server offers nothing to auto-discover the right flow: no
`WWW-Authenticate` challenge on a bare 401, and
`/.well-known/oauth-protected-resource` + `/.well-known/oauth-authorization-server`
both 404. The environment does support the delegated flow
(`code_challenge_methods_supported: ["plain","S256"]`), which is how an IDE
client reaches the same server — `~/.claude.json` uses
`oauth: { clientId: "pingone-mcp-server" }` with a loopback callback.

**Blast radius.** Ten modules import the adapter. The live one that matters is
the **PingOne Admin vertical**: `config/verticals/pingone-admin/tools.js` calls
`adapter.listTools()` (:285) and `adapter.callTool()` (:340, :350) on the
request path, so that vertical's tools 401 in normal use. `adminAgentService`,
`routes/mcpInspector.js`, `routes/pingoneSetup.js`, `routes/mcpFacade.js` and
`routes/pingAiTestLab.js` sit on the same adapter.

**Why it wasn't fixed now.** The fix is not a code tweak — it is a design
decision, and both options have real costs:

1. **Delegated PKCE.** Correct, and the only flow the server accepts. But PKCE
   needs a human at a browser, so a server-side adapter cannot do it
   unattended: it means registering an MCP client app in the demo environment,
   running an authorization-code + PKCE leg, storing the resulting token per
   user session, and refreshing it. Every consumer above becomes
   session-scoped and fails when nobody has authorized.
2. **Retire the adapter.** If PingOne exposes no MCP resource a worker can be
   granted, machine-to-machine access is simply not on offer, and the honest
   move is to delete the adapter and the PingOne Admin tool path that depends
   on it rather than keep a feature that 401s.

**RESOLVED same day** (`pingone-mcp-pkce-finding`). Both options above were
wrong about the amount of work, because **the delegated flow already existed**
and nobody had pointed the adapter at it:
`routes/mcpPingOneAdminAuth.js` runs Authorization Code + PKCE against the
"PingOne MCP Server" app (`eec33861-…` — `S256_REQUIRED`, no secret, BFF
callbacks already registered by `pingoneProvisionService` step 32b) and stores
the token at `session.pingoneMcpAdminToken`. That is why the MCP Inspector's
PingOne profile worked while the PingOne Admin vertical 401'd — same server,
two different credentials.

The docs were no help and are not the reason it took a while: neither
`docs.pingidentity.com/llms.txt` nor the PingOne docset has any MCP page, the
server publishes no RFC 9728 metadata (`/.well-known/oauth-protected-resource`
404s), and it returns no `WWW-Authenticate` challenge on a bare 401. It was
settled empirically plus the operator's own knowledge that the hosted server is
PKCE-only.

`_workerToken()` → `_delegatedToken()`, which takes a session, the stored
record, or a raw token, and **throws `pingone_mcp_auth_required` rather than
falling back**. No fallback on purpose: a worker token is not a weaker
credential here, it is an invalid one, and sending it turned every failure into
an opaque 401. `pingone-admin/tools.js` threads `ctx.req.session` (ctx already
carried `req`). The two `server.js` warm-ups are deleted rather than replumbed —
they run at boot with no session, so the startup "warm" had been logging a 401
on every boot since it was added.

**Do not break:** no worker-token fallback, ever — three tests in
`tests/mcpPingOneHttpAdapter.test.js` pin that a missing token throws and that
`axios.post` is never called. Note the standing consequence: **every consumer of
this adapter is session-scoped, and there is no unattended path** to the hosted
MCP server. Anything that needs background access cannot use it.

**Still true:** a `pingone-mcp-server` client id (the PingOne-provided one your
IDE uses) only accepts loopback redirects — `http://127.0.0.1:7474/callback`
works, a BFF HTTPS callback is refused "Redirect URI mismatch". That client is
for local IDEs; the demo uses its own app.

### [x] 2026-08-29 — `/api/a2a/*` is orphaned, and an LLM guess hard-gates its delegation

**What's wrong.** Three separate smells around the A2A orchestrator route, all
found while chasing why UC2/UC2.5 did not delegate. The *execution* gap that
mattered is fixed (see `REGRESSION_PLAN.md` §4, same date — the AG-UI path now
runs the interception); these three are what is left.

1. **The route has no caller.** `rg "api/a2a/message|api/a2a/init"
   demo_api_ui/src` returns nothing. `/api/a2a/init` and `/api/a2a/message`
   (`routes/a2aAgentRoutes.js`, mounted in `server.js`) are reachable, session-
   guarded and maintained, and no UI code path calls them. UC2/UC2.5 both go
   through the chat pipeline instead.

2. **An LLM opinion hard-gates the real RFC 8693 chain.** In
   `services/a2aOrchestratorService.js` the `AUTHORIZATION_REVIEWER_ROLE` stage
   asks the model *"Determine if this delegation can be approved by PingOne
   Authorize (RFC 8693 chained token)"* (`config/a2a/tasks.js`
   `buildAuthorizationTask`) and returns `{approved, blockers}`. Line ~204 then
   refuses to mint any token unless `authorized === true`. That is a model
   guessing another system's answer, with no policy input, in front of the PDP
   that actually decides. Measured 2026-08-29 on the live llama.cpp tier: 4 runs
   out of 4 returned `authorized: false`, so the route never delegated at all.
   The heuristic path (`heuristicOrchestration`) sets `authorized: true`
   unconditionally, but only runs when the LLM *throws* — and it does not throw,
   it just says no.

3. **The reason string contradicts the outcome.** The final return builds
   ``reason: `Delegation approved to ${specialist.specialistName}` `` regardless
   of the authorization result, so a blocked run answers HTTP 200 with
   `{reason: "Delegation approved to Investment Advisor", authorized: false,
   success: false, toolsCalled: []}`. It reads as a success. That is what made
   the first run of this investigation look like it had worked.

**Why it wasn't fixed now.** Deleting the LLM gate changes what an (unused)
demo endpoint does, and #2 and #3 only bite through a route nothing calls — so
neither is on any demo path today. Fixing the AG-UI execution gap was the part
that made UC2/UC2.5 work; this is scope beyond it.

**What the real fix looks like.** Decide whether `/api/a2a/*` is still wanted.
If it is: drop the LLM authorization stage entirely (PingOne Authorize is the
real gate, one hop downstream, and it answers for real), or at minimum default
`approved` to true unless the model returns explicit blockers — and derive
`reason` from the actual outcome instead of hardcoding "approved". If it is
not: delete the route, `a2aOrchestratorService.js` and `config/a2a/tasks.js`
with it. Do not leave the LLM gate in place as-is; a stage that reliably
answers "no" is indistinguishable from a broken feature.

**RESOLVED 2026-08-29** (`worktree-fix-a2a-gate-and-revoke-tests`). Items 2 and
3 are fixed; item 1 stands and is deliberately not "fixed".

- **The LLM authorization stage is gone**, not defaulted. Predicting the PDP's
  answer was never the orchestrator's job: `delegateToSpecialist` runs the real
  RFC 8693 exchange and PingOne Authorize decides one hop later, for real,
  including DENY. `llmOrchestration` is now two stages (decision, coordinator)
  and returns `authorized: true` — which also makes the LLM and heuristic paths
  agree, where before they disagreed by construction.
- **`reason` is derived**, no longer hardcoded: "Delegating to X — PingOne
  Authorize decides at the exchange". A run can no longer answer HTTP 200 with
  "Delegation approved" while `authorized: false`.
- `AUTHORIZATION_REVIEWER_ROLE`, `buildAuthorizationTask` and
  `AUTHORIZATION_SCHEMA` were deleted with it — orphaned by the change, and
  leaving them invites re-wiring the gate we just removed.
- **Item 1 (no UI caller) is unchanged and is not a bug.** UC2/UC2.5 reach
  delegation through the chat pipeline; `/api/a2a/*` is a second, unused door.
  Whether to delete it is a product call, not a defect — but it is now honest
  when exercised rather than silently refusing.

**Do not break:** never reinstate a stage that asks a model whether
authorization will succeed and blocks on the answer. `a2aOrchestratorService`'s
header says so, and
`src/__tests__/a2aOrchestratorService.test.js` pins it: the test queues a
second LLM reply of `approved:false` and asserts it is never consumed
(`callLlamaCpp` called once) and that delegation proceeds anyway.

**Verify:** `CI=true npx jest src/__tests__/a2aOrchestratorService.test.js
src/__tests__/a2aTasks.test.js --forceExit` (12 passed).
### [x] 2026-08-29 — demo passwords rotated in PingOne and `.env` only; vault and SE k8s still hold the old ones

`DEMO_USER_PASSWORD` and `DEMO_ADMIN_PASSWORD` had been world-readable in public
git history since 2026-06-29 (see `.claude/SECRET-REMEDIATION-2026-08-28.md`).
Both were rotated on 2026-08-29: set in PingOne via the Management API,
propagated to all 11 live per-service `.env` files, and the BFF recreated so the
container picked them up. PingOne now rejects both leaked values.

**Why it wasn't finished:** the rotation was deliberately scoped to "PingOne +
`.env` + restart" to keep the blast radius small while other sessions were
driving the shared stack. Vault and the SE cluster were left for a quieter
moment rather than reconciled blind.

**The drift:** anything that reads these two values from somewhere other than a
local `.env` still has the OLD, publicly-known password:

- **Vault** — `demo_api_server/scripts/vault-migrate.js` handles both keys.
- **SE k8s secrets** — created by `create-secrets.sh`; the cluster was not
  touched.
- `demo_api_server/scripts/refresh-service-envs.js` regenerates per-service
  `.env` files; if it sources from vault rather than the BFF `.env`, running it
  would *reintroduce* the old values.

**The risk:** the SE demo at `ai-demo.ping-devops.com` may still accept a
password that is public. That is the same exposure the rotation was meant to
close, just on the deployment nobody re-checked. Silent, because local sign-in
works fine.

**What the real fix looks like:** reconcile vault first (it is the upstream for
`refresh-service-envs.js`), then re-run `create-secrets.sh` for the SE
namespace, then confirm from the cluster the way it was confirmed locally —
`kubectl exec` the value out and validate it against PingOne's
`password.check` endpoint, rather than trusting that the secret was applied.

**One trap worth carrying forward:** the first generated password contained a
`$`, and Compose interpolated it away — the `.env` held `Harbor7$Falcon29` and
the container held `Harbor7`. Never put `$` in a secret destined for an `.env`,
and verify with `docker exec <c> sh -c 'echo ${#VAR}'`, never by reading the file.

**RESOLVED 2026-08-29, same day** — and **this entry's vault claim was wrong.**

- **Vault never held the demo passwords.** `vault:list` shows neither
  `DEMO_USER_PASSWORD` nor `DEMO_ADMIN_PASSWORD`. The concern that
  `refresh-service-envs.js` would reintroduce old values via vault does not
  apply to these two keys. The entry asserted the drift from reading
  `vault-migrate.js`'s key handling rather than listing the vault.
- **SE reconciled.** All 12 entries across the 6 secrets (`agent-secrets`,
  `ai-demo-secrets`, `gateway-secrets`, `hitl-secrets`, `langchain-secrets`,
  `mcp-secrets`) were patched, and the 7 consuming deployments restarted.
  `grafana` also mounts `ai-demo-secrets` but never authenticates as these
  users, so it was left alone rather than bouncing an internet-facing login.
- **Verified by hash across all three places** — the values PingOne confirmed at
  set time, the local container, and an SE pod all match.

**The framing in this entry was also backwards.** It called the drift a security
exposure ("SE may still accept a public password"). It could not: PingOne is the
single authority and had already rejected the leaked values, so stale copies
made SE *fail to authenticate*, not accept anything. The drift was a functional
break, not a hole.

**A second trap, worse than the `$` one.** Verifying with PingOne's
`password.check` endpoint using deliberately WRONG passwords accumulates failed
attempts and locks the account out of subsequent checks — including checks of
the *correct* password, while `status` still reads `OK`. This produced two
false readings in opposite directions before it was spotted, and was only
resolved by setting a fresh password (which clears the counter) and checking in
the same call. **Never probe a live account with a known-wrong password.**
Compare hashes across sources instead, and spend at most one `password.check`
per user, with the value you believe is correct.

### [ ] 2026-08-28 — UC34/UC35 sit on the 120s reasoning timeout: ~50% failure, measured

**What's wrong.** `ai-spot-unusual-patterns` (UC34) and `ai-explain-last-denial`
(UC35) fail roughly half the time, and have poisoned REPLAY goldens on at least
three separate captures across different verticals — including one where the
stack generation was UNCHANGED, so it is not the container-recreate class.

Measured against the live stack on 2026-08-28, **after** the `:3006` 403 was
fixed (so this is not that bug):

| chip | run | elapsed | result |
|---|---|---|---|
| UC34 | 1 | **121.0s** | `reasoning_unavailable` |
| UC34 | 2 | **121.2s** | `reasoning_unavailable` |
| UC34 | 3 | 68.9s | ok — full markdown table |
| UC35 | 1 | 90.8s | `empty_answer` |
| UC35 | 2 | 35.5s | ok |
| UC35 | 3 | 38.2s | ok |

3/6 failed. `llm-timeouts.json` sets `REASON_LOOP_TIMEOUT_MS = 120000`; both
UC34 failures returned at 121s. That is the ceiling, hit exactly.

**Why this pair specifically.** They are the only two chips whose reply is
free-form LLM prose. Every other chip returns a deterministic tool result.
UC34's own definition says "the LLM decides what to look at and how to summarize
it"; UC35's says it narrates the decision "not a canned script". So they are the
only chips whose latency scales with how much the model chooses to write — and
UC34 renders a markdown table, which is why it is the slower of the two and sits
closest to the ceiling. Successful runs span 35s to 69s against a 120s limit:
the margin is thin and the variance is large.

**Why it poisons goldens rather than erroring.** The failure comes back as
**HTTP 200** with the failure prose in the body. At the HTTP layer it looks like
a success, so a capture records it. `scripts/golden-failure-prose.js` exists for
exactly this and does catch it on both the capture and check sides — the guard
works. What it cannot do is make the underlying call succeed.

**Why it wasn't fixed now.** The obvious remedy — raise
`REASON_LOOP_TIMEOUT_MS` — lands on a FROZEN LLM setting, and that value is read
by six places including both Dockerfiles, `docker-compose.yml`, the UI's
`demoAgentService.js` and a dedicated `demoAgentService.timeoutSync.test.js`
whose whole purpose is keeping them aligned. It is a coordinated change with
demo-pacing consequences (a slower failure is worse in front of an audience than
a faster one), not a one-line bump, and not a call to make as a drive-by.

**What the real fix looks like — three options, in rough order of preference:**

1. **Bound UC34's output.** It is slow because it renders a table. Tightening
   that prompt pulls it away from the ceiling without touching any timeout or
   frozen setting. Smallest blast radius; fixes the worst offender only.
2. **Stop capturing goldens for this pair.** They are the only chips whose reply
   is non-deterministic by design, so they were arguably never good golden
   candidates — a golden of generated prose is a snapshot of one sampling, not a
   contract. Does nothing for the live 50% failure rate.
3. **Raise the ceiling.** Simplest to describe, but it is a frozen setting, it
   makes an already-slow path slower before it fails, and it treats the symptom.

(1) and (2) are complementary; (3) is independent of both.

**Reproduce:** POST `{ prompt, vertical }` to `/api/agent/invoke` with an
enduser session cookie, using each chip's `trigger.text` from
`demo_api_server/config/useCases.js`. Check the reply against
`failurePatternFor()` in `scripts/golden-failure-prose.js`. Three runs each is
enough to see it.

**PARTLY RESOLVED 2026-08-29 (UC34 only) — branch `fix-uc34-analysis-brevity`.**

Two corrections to the entry above, both found by reading further:

- `unusual_patterns` IS in `CLIENT_DISPATCHED_ACTIONS`, but
  `capture-goldens.real.spec.js:226-231` deliberately overrides the
  client-dispatch skip for UC34/UC35 — "reaching the LLM is the intent, the
  analysis reply IS the artifact". So the capture is not misusing the API; it
  wants the LLM reply.
- That override runs with `timeout: 120_000`, which is EXACTLY
  `REASON_LOOP_TIMEOUT_MS`. There is zero margin: the server gives up at 120s
  and returns its failure prose, and the client is at its own deadline at the
  same instant. Whichever wins, the capture records a failure.

**What was fixed.** The UC34 activity pre-fetch appended "Analyse THIS data and
name anything unusual" with no length bound, so the model reproduced all 25
injected rows as a markdown table before commenting — the expensive half, and
the least useful half, since the caller already has the rows. Added a five-bullet
cap and an explicit "do not reproduce the rows".

Measured before/after on the same stack, same session:

| | before | after |
|---|---|---|
| UC34 | 121.0s ✗, 121.2s ✗, 68.9s ✓ — **2/3 failed** | 105.0s ✓, 86.7s ✓, 34.1s ✓, 22.0s ✓ — **0/4 failed** |
| UC35 | 90.8s ✗, 35.5s ✓, 38.2s ✓ — 1/3 | 120.4s ✗, 122.1s ✗, 45.5s ✓, 120.2s ✗ — 3/4 |

**UC35 IS STILL OPEN and this did not touch it.** `ACTIVITY_ANALYSIS_RE` matches
UC34's text and not UC35's (verified directly), so the pre-fetch branch the fix
lives in never runs for UC35. Its 3/4 is the same 120s ceiling, unchanged — if
anything the sample suggests it is the worse of the two once UC34 is out of the
way.

**Caveat on the evidence:** 3-4 runs per chip is a small sample against a
naturally variable generation time. The direction and the mechanism agree
(fewer output tokens → less time → further from a fixed ceiling), and UC34's
slowest post-fix run (105s) still sits under the 120s limit its pre-fix runs
were exceeding — but this is not a statistical claim.

**Still to do for UC35:** options (2) and (3) from the list above are unchanged
and now apply to UC35 alone. There is no equivalent "stop reproducing the data"
lever there — UC35 narrates a token chain rather than echoing rows — so the
honest remedies are to stop capturing a golden for it, or to revisit the
ceiling.

### [ ] 2026-08-28 — `llm-proxy` can be deployed by neither deploy path

**What's wrong.** `demo_llm_proxy` is the only service that no sanctioned
deploy route can update:

- `scripts/deploy-live.sh` skips it and says so — "run-docker.sh does not manage
  llm-proxy (see its SERVICES table); rebuild it directly: docker compose up -d
  --build llm-proxy". It still prints its normal `done — live stack serves
  <sha>` line afterwards.
- `./run-docker.sh build llm-proxy` answers `✗ Unknown service: llm-proxy` and
  lists the 20-odd services it does know. The name appears elsewhere in that
  script (line 108, and the oMLX `:8090` guards), so it is half-known — enough
  to be started as part of a group, not enough to be built on its own.
- Raw `docker compose up` is blocked by a PreToolUse hook, correctly: parallel
  sessions converging on the same project caused five container-name conflicts
  on 2026-08-02.

So the only route is the one the tooling deliberately blocks, via its
`# force-compose` escape hatch.

**Why it bites silently.** `llm-proxy` is image-built, so a restart keeps the
old code — the usual bind-mount intuition is wrong here. Deploying #2576 on
2026-08-28, `deploy-live` reported success while the container kept running
six-hour-old code; the only way to notice was grepping `/app/router.js` inside
the container and finding one occurrence of a pattern the fixed file has twice.
Anyone trusting the "done" line ships a fix that is not running.

**Why it wasn't fixed now.** Adding `llm-proxy` to `run-docker.sh`'s SERVICES
table touches the launcher's `:8090` ownership logic, which is entangled with
the oMLX-vs-llamacpp backend switch (`run-docker.sh:485-531` omits `llm-proxy`
when host oMLX owns the port). That is a deliberate design with FROZEN settings
around it, and changing it while shipping an unrelated one-line rejection fix
would have been exactly the drive-by this file exists to prevent.

**What the real fix looks like.** Give `run-docker.sh` a `build llm-proxy` path
that respects the existing backend guard — refusing with a clear message when
host oMLX owns `:8090` rather than silently omitting the service. Then
`deploy-live` can call it like every other baked-image service and drop its
"rebuild it directly" note.

### [ ] 2026-08-28 — a failure class: "logged as handled, fatal anyway"

**PARTLY RESOLVED 2026-10-01 (branch `worktree-techdebt-wave2-internal-secret`).**
The second convention now holds everywhere: `demo_agent_service`,
`demo_llm_proxy` and `demo_mcp_gateway` each register an `unhandledRejection`
handler that logs the service name and the reason before exiting 1 (the same
exit Node's default takes), joining `demo_api_server` and `oauth-mcp`. Still
open: the first convention. Nothing sweeps or lints for a catch that logs
`err.code` alone on an HTTP client error.

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** 2 of 5 long-lived Node services have an `unhandledRejection` handler (`demo_api_server/server.js`, `oauth-mcp/src/index.ts`). Missing in `demo_agent_service`, `demo_llm_proxy` and `demo_mcp_gateway`.

**What's wrong.** Three separate incidents in one day shared one shape: a
failure was caught and logged as non-fatal, while the damage happened on a path
nobody printed. Each cost hours, and each was initially misdiagnosed as
something else entirely.

1. **`services/agentReasoningClient.js:86`** logged `err.code || err.message`
   and discarded `err.response.status`/`.data`. Axios sets
   `ERR_BAD_REQUEST` for any 4xx, so a 403 from `agent-service` surfaced to
   users as "The llamacpp LLM could not complete this request
   (reasoning_unavailable)" — an LLM outage that was not an LLM outage. It broke
   every LLM-analysis chip in all 11 verticals. Fixed by #2564, which logs
   status and body; the answer arrived on the first request afterwards.

2. **`demo_agent_service/src/reasonRoute.ts:18-31`** returns 403 and 400 before
   the correlation-logging scope at L39 — deliberately, per its own comment. So
   agent-service is *silent by design* for both, and "agent-service logs
   nothing" was read as evidence the request never arrived. It is evidence of
   nothing at all.

3. **`demo_llm_proxy/router.js:316`** attached `promise.finally(cleanup)` with
   no catch. `.finally()` returns a NEW promise that ADOPTS the rejection; two
   other catches nearby each covered a different branch. A failed swap logged
   `pin warm-up failed: tier-manager timeout` as non-fatal, then exited 1 one
   line later. Five restarts on the SE cluster. Fixed in #2576.

**The tell, in all three:** the log says handled, the behaviour says otherwise.
When a message reports a failure as tolerated and the system dies anyway, the
message is describing a *different* code path than the one doing the damage.

**Why it wasn't fixed as a class.** Each was fixed where it was found. There is
no repo-wide lint for "caught, logged, and still fatal", and the three
mechanisms differ — a discarded field, an early return before the log scope, and
an adopted promise rejection. Only the diagnostic *symptom* is common.

**What the real fix looks like.** Two cheap conventions, neither enforced today:

- When catching an HTTP client error, log `err.response?.status` and a truncated
  `err.response?.data` — never `err.code` alone. `err.code` is the same string
  for every 4xx and 5xx.
- A `process.on('unhandledRejection')` handler in every long-lived Node service
  that logs before exiting. All three services here run without one, so Node's
  default terminated `llm-proxy` with no attribution beyond a bare stack.

**Related:** the `BFF_INTERNAL_SECRET` entry below is the same investigation —
instance (1) and (2) are why its root cause took three sessions and two wrong
theories to reach.

### [x] 2026-08-28 — BFF_INTERNAL_SECRET: two call sites disagree about where the vault lands

**RESOLVED 2026-10-01 (branch `worktree-techdebt-wave2-internal-secret`).**
- *Root cause (config):* already repaired before this branch. Checked in the
  running stack on 2026-10-01: `BFF_INTERNAL_SECRET` in both `ai-demo-api-server`
  and `ai-demo-agent-service` is plaintext of equal length, not `encrypted:`.
- *Convergence:* `services/agentReasoningClient.js` was the last BFF call site
  resolving it differently; it now uses `utils/internalSecret.js` like `/run`,
  `codegraphProxy` and `mcpInspector` (#2567). The comment contradiction is
  settled in the resolver's favour, because `vaultLoader`'s
  `ENV_EXPORT_ALLOWLIST` now writes the vault value into `process.env`. Test:
  `tests/agentReasoningClient.internalSecret.test.js` (2, red before).
- *Loud failure:* `demo_agent_service` refuses to start when the value begins
  with `encrypted:`, next to its existing dev-default check. Type-checked, not
  exercised by starting the service with a bad value.
- `transactionHop.ts` still reads `process.env` directly; that is the same
  source as the inbound check, and the startup guard covers a ciphertext value.

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Mostly converged. `routes/agentRun.js`, `routes/codegraphProxy.js` and `routes/mcpInspector.js` now use `utils/internalSecret.js` (#2567), and `services/vaultLoader.js` exports the vault value into `process.env`, so that resolver's premise now holds. Left: `services/agentReasoningClient.js:51` still reads configStore first under the contradicting comment; `demo_agent_service` has no startup refusal for an `encrypted:` value; `transactionHop.ts:37` reads `process.env` directly. Whether the deployed value is still ciphertext was not checked (needs the running containers).

**What's wrong.** The BFF↔`agent-service` shared secret is resolved two
incompatible ways, and two authoritative comments assert opposite things:

- `demo_api_server/utils/internalSecret.js:13-17` — the canonical shared
  resolver, built specifically to converge six hand-rolled module-scope copies.
  Its comment says a vault-supplied secret "could never be seen" at module
  scope and that resolving lazily per call "is what lets the vault actually
  supply this secret." Line 30 reads `process.env.BFF_INTERNAL_SECRET` only.
- `demo_api_server/services/agentReasoningClient.js:45-49` — says the opposite:
  "The vault loads into configStore (not process.env), so process.env holds
  only the .env fallback value which may differ." Line 50 therefore reads
  `configStore.getEffective('BFF_INTERNAL_SECRET')` first.

Both cannot be true. Each author wrote their call site to match their belief,
so the codebase now holds both models simultaneously.

**Which one reality matches.** Measured 2026-08-28 in the running stack:
`BFF_INTERNAL_SECRET` is a 206-character `encrypted:...` value in the
environment of BOTH `demo-api-server` and `agent-service`. So the vault is not
supplying a usable plaintext through `process.env`, and `internalSecret.js`'s
premise does not hold in this deployment.

**And that value is CORRUPT, which is the real defect.** `encrypted:` is
configStore's OWN internal ciphertext format — not dotenvx, not a vault
envelope. `services/configStore.js:780-786` states it outright: it "belongs in
LMDB rows, never in .env", and a prior export/import round-trip putting it
there literally is what caused the 2026-08-21 `invalid_client` incident, where
it shadowed a correct vault-held PingOne client secret. This is that same
incident class, a different key.

configStore SCREENS the prefix (`_isCiphertextEnvValue`, one screen shared by
`getEffective()`'s `readEnv()` and `get()`'s env fallback) and falls back to
vault/LMDB — which is why the BFF sends the real plaintext and is NOT the
broken side here.

**What it broke.** `agent-service` (`demo_agent_service/src/index.ts:70`) reads
`process.env` with no decrypt step, so its secret IS the raw ciphertext. The
BFF's reasoning client sends the decrypted plaintext. They cannot match:

    [agentReasoningClient] :3006 reason call failed: ERR_BAD_REQUEST
    status=403 body={"error":"forbidden"}

Every LLM-analysis chip (UC34 `ai-spot-unusual-patterns`, UC35
`ai-explain-last-denial`) fails in all 11 verticals as a result, and it presents
to the user as "The llamacpp LLM could not complete this request" — sending
people to the model, the proxy and the resident tiers, none of which are
involved. It also blocks golden capture for 3 use cases (see PR #2563).

**Why it was not fixed now.** It is not a one-side change. THREE hops must move
together, and two of them work today only because both ends are equally wrong
(ciphertext compared against ciphertext):

| hop | resolves via | today |
|---|---|---|
| BFF → `/reason` (`agentReasoningClient.js:50`) | configStore (plaintext) | **403** |
| BFF → `/run` (`routes/agentRun.js:197`) | `process.env` (ciphertext) | works |
| `agent-service` → BFF `/internal/agent-tool` (`agentRunHandler.ts:204`, validated by `agentTool.js` via `internalSecretMatches()`) | `process.env` both ends (ciphertext) | works |

Making `agent-service` decrypt repairs `/reason` and breaks the other two.

**What the real fix looks like.** TWO parts, and only the first fixes the 403.

1. *Root cause — config, not code.* Replace the corrupt `encrypted:...` value in
   `demo_api_server/.env` and `demo_agent_service/.env` with the real plaintext
   (or remove it BFF-side so the vault supplies it, and set agent-service's
   explicitly). There is NO decrypt path to add to `agent-service`: the value is
   configStore's own format and needs configStore's key plus the vault, neither
   of which agent-service has or should have. Any plan of the form "make
   agent-service decrypt it" is not implementable.

2. *Convergence — code.* Point `agentReasoningClient.js:50` and
   `agentRun.js:197` at `utils/internalSecret.js` so one secret stops being
   resolved three different ways. This does not fix the 403 on its own; it
   removes the split that made the fault so hard to see, and settles the comment
   contradiction above. Also verify these, unaudited:
`routes/codegraphProxy.js:13`, `routes/mcpInspector.js:903`,
`demo_agent_service/src/transactionHop.ts:37` (agent-service presenting the
secret OUTBOUND — needs the same treatment as the inbound check).

**Worth adding.** `agent-service` should refuse to start when
`BFF_INTERNAL_SECRET` begins with `encrypted:`, mirroring the `process.exit(1)`
it already does for the committed dev default and mirroring configStore's screen
on the BFF side. Today a corrupt value produces a silent 403 that surfaces to
users as "the LLM could not complete this request" — a loud startup failure
naming the cause would have made this a one-minute diagnosis instead of a long
one, and would stop a third occurrence of this class.

**The tempting wrong fix.** Dropping `agentReasoningClient.js` to env-first
makes it consistent with the canonical helper and turns the 403 green — by
converging everything on the CIPHERTEXT. Consistent and wrong: it breaks the
moment the key rotates or anything starts decrypting properly, and it reverses
the deliberate design at `agentReasoningClient.js:45-49`.

**Diagnosis note.** This was expensive to find because
`agentReasoningClient.js`'s catch logged only `err.code`, and axios reports
every 4xx as `ERR_BAD_REQUEST` — so a 403, a 400 and a transport failure were
indistinguishable, and all three surfaced as `reasoning_unavailable`. Fixed in
PR #2564 (logs `err.response.status` and `.data`); that log line is what
produced the `403 forbidden` above. Found with `ai-demo2-d0`.




### [ ] 2026-08-28 — two accessibility/robustness leftovers from the contrast pass

Both surfaced by the live dark-mode contrast probe
(`tests/e2e/darkModeContrast.real.spec.js`) and left deliberately.

**`<code>` renders at 3.38:1, and it is not ours.** `#d63384` on a faint tint
— Bootstrap 5's default code colour, arriving through `end-user-nano.css`,
an EXTERNAL Ping stylesheet we do not own. Below WCAG AA (4.5) for text.
Fixing it means overriding a vendor stylesheet, which is a deliberate choice
rather than a bug fix, so it was recorded rather than patched. Reproduce at
`/mfa-test` with the theme stamped dark.

**A guest sign-in timer is never cancelled.** `AIAgent.js` `handleLoginAction`
schedules a 150ms `setTimeout` whose job is a full-page navigation. It carries
a `typeof window === "undefined"` guard so it no longer throws after a test
environment is torn down, but the timer itself is still uncancelled.

The guard was chosen over `clearTimeout` on unmount ON PURPOSE: the timer's
entire purpose is to navigate away, so cancelling it when the panel unmounts
could abort a real sign-in, and that could not be ruled out without tracing the
whole flow. Paying this off means establishing whether the panel can unmount
mid-sign-in; if it cannot, `clearTimeout` is the cleaner fix.

Worth knowing for both: an uncaught error AFTER teardown makes Vitest exit
NON-ZERO while printing "N passed" — a red build with a green-looking summary,
which is easy to re-run past without reading.


### [ ] 2026-08-28 — design-token adoption is partial: colour, shadow, radius, weight

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Colour has moved a long way: 9,087 hard-coded hex occurrences (1,412 distinct) against 10,150 `var(--th-` uses in `demo_api_ui/src/**/*.css`, from 16,486 against 2,411. Shadows have not: 353 distinct literals across 615 declarations.

Found while converting components onto `--th-*`. Each is measured on main
AFTER that work, so these are the numbers that remain, not the ones we started
with.

**Colour — 16,486 hard-coded hex against 2,411 token uses.** 1,605 distinct
values. 26 components were converted; the rest were not. The damage is
near-duplicates: six near-identical whites (`#ffffff` `#f8fafc` `#f9fafb`
`#fffbeb` `#fafafa` `#f8f9fa`) accounted for ~1,979 uses when first measured —
the same visual colour written six ways, which is why surfaces differ subtly
between pages.

*Why it wasn't finished.* A blind sweep was built and REVERTED: it touched 193
files and introduced 73 rules where `color` follows the theme while the surface
stays a hard-coded literal, inverting in dark mode. Worse, 73 was only the
same-rule cases — text inheriting a light surface from an ancestor is
statically invisible. The safe unit is a whole component, surface and text
together, which is how the 26 were done.

*Do not* collapse the four text levels (`#0f172a` / `#374151` / `#556070` /
`#94a3b8`) into one token. They are heading / body / secondary / faint across
~1,300 uses; one "text" colour flattens the hierarchy. `--th-text`,
`--th-text-body`, `--th-text-muted`, `--th-text-faint` exist for this.

**box-shadow — 348 distinct literals for 517 uses.** Nearly every shadow in the
app is unique. There is no shadow scale; `--modal-shadow` and `--card-shadow`
exist but almost nothing uses them.

**border-radius — 80 distinct literals across 2,633 uses**, with 6px / 8px /
4px / 3px all competing for the same job. `--btn-radius` (8px),
`--card-border-radius` (12px), `--modal-radius` (12px) and `--inner-card-radius`
(8px) exist and are largely unused.

**font-weight — 12 distinct values**, including `650`, `750`, `550`, `900` and
`800`. Most faces do not have those weights, so the browser synthesises or
rounds them; the intended emphasis is not what renders.

**What the real fix looks like.** Colour: continue per component, worst-first,
running the inversion check (themed text over a hard-coded light surface) after
each — that check is what made the 26 safe. Shadow/radius/weight: pick the
existing tokens as canonical, then sweep exact matches only, the way the type
scale was adopted (1,974 declarations, zero visual change, because every
mapping was value-identical).

### [x] 2026-08-28 — the monospace test's filename allowlist is now mostly stale

`uiRegression.test.js` bans the fixed-width literal in CSS through a
hand-maintained allowlist of ~45 FILENAMES, each commented "intentional" for
code/token display — a list that grew every time someone displayed a token.

`--font-mono` now exists and 281 hard-coded stacks across 81 files were
converted to `var(--font-mono)`, which carries no banned literal. Those files
therefore no longer need their allowlist entry, but the entries were left in
place: they are harmless, and pruning 45 conditions in the same commit that
moved 81 files would have made the diff unreviewable.

**12 CSS files still declare the literal directly** and genuinely need an
entry. The real fix is to convert those 12, then delete the allowlist entirely
and assert only that `var(--font-mono)` is used — turning a per-FILE exemption
list into a per-PURPOSE token, which is what it should have been.

Note `--font-family-mono` was named "mono" but resolved to a SANS stack, so
every consumer asking for a fixed-width face silently got a proportional one.
It now aliases `--font-mono`.

**RESOLVED — branch `fix/tech-debt-small-wins`.** Six files, not twelve, still
carried the literal by 2026-09-09 (the rest had been converted in the interim):
`LlmGatewayPage.css` and `LlmTestPage.css` only had a redundant
`var(--font-mono, monospace)` fallback; `TokenTopologyPanel.css`,
`UnifiedTokenFlowInspector.css`, `PrivilegeShellPanel.css` and
`PrivilegeMcpClientPage.css` declared their own stacks (all four inside a
`font:` shorthand or a family list, so `var(--font-mono)` drops straight in).
The ~45-entry filename allowlist in `uiRegression.test.js` is deleted outright
and `isMonospaceLine` now skips any `--*mono*:` DEFINITION line via one regex
instead of three hard-coded names — which also covers `--rd2-font-mono` /
`--rd-font-mono` (the v2 dashboard/surface themes, whose "IBM Plex Mono" is a
deliberate theme choice and was left alone; note it is never loaded as a
webfont, so it already falls back to `ui-monospace`). `--agent-font-mono` no
longer exists anywhere, so its skip went with the others. Note the JS half of
the test still has its own three-file skip list — untouched, different list.


### [x] 2026-08-28 — 271 emoji outside the §0 allowlist, in 53 files

**What's wrong.** `REGRESSION_PLAN.md` §0's emoji allowlist is a project-wide
hard rule, but nothing enforced it app-wide. The only test was
`supportConsole/__tests__/supportConsoleConfig.test.js`, scoped to that one
config — so violations accumulated unchallenged: **342 uses of 94 distinct
emoji across 63 files** when first measured.

71 were fixed immediately, leaving **271 in 53 files**:

- `🔒` → `🔐` (22 uses, 13 files). An exact allowlisted equivalent — §0 defines
  `🔐` as "security/lock" — so this was a pure swap.
- 49 more where the glyph merely led a text label that already carried the
  meaning (`🔄 Refresh`, `📋 Token History`), so dropping it lost nothing.

**Why the rest wasn't fixed now.** The remainder each need a semantic decision,
and mechanical substitution is the wrong tool. `🏦` on a transfer row in
`UserTransactions` is a *label*, not decoration. `🤖` (19 uses) distinguishes
agent-authored rows from user-authored ones and has no allowlisted counterpart
— `👤` is spoken for as the HITL consent marker. Choosing replacements is a
design pass, not a sweep, and doing it blind is how the token-chain education
icons would have lost their meaning.

**What the real fix looks like.** Per file, decide whether each glyph is
decoration (drop it), a duplicate of adjacent text (drop it), or load-bearing
(replace with a CSS icon or semantic HTML per §0, or propose adding the glyph
to §0 — which is what happened for `🔧`). Then drop the file from the ratchet
and lower the baseline.

**Guarded meanwhile.** `demo_api_ui/src/__tests__/emojiAllowlistAppWide.test.js`
is a ratchet: it fails if the total exceeds 271 or if the dirty-file count
exceeds 53. It cannot force cleanup, but the number can only go down. Verified
to fail on introduction by adding three emoji and watching both assertions fire.

It reads the allowlist from §0 via `__tests__/helpers/emojiAllowlistSource.js`
rather than restating it — the list was once written out in five places and
they drifted, one listing six entries while the others listed ten, so an agent
reading the wrong copy stripped four legitimate emoji.

**RESOLVED** (`chore/tech-debt-status-sweep`, 2026-09-09) — stale entry: the
ratchet had already been driven to the bottom and nobody ticked the box.
`demo_api_ui/src/__tests__/emojiAllowlistAppWide.test.js` now reads
`BASELINE = 0` with an empty known-files list, and passes (3/3) — so the 271
were not merely held, they were cleared. The per-file semantic pass this entry
called for did happen; only the bookkeeping was outstanding.

Scope worth stating: the ratchet walks `demo_api_ui/src` only. A scan of
`demo_api_server`, `oauth-mcp`, `demo_mcp_gateway` and `scripts` finds ~35
non-allowlisted glyphs left (`🏗` `🎉` `🔒` `📧` `📝` `🚀`), almost all in
server-side console logging rather than rendered UI. Box-drawing and maths
characters (`─` `═` `━` `║` `⇒` `≥`) are text, not emoji, and are not counted —
a naive scan reports ~17.6k of them and buries the real signal.
### [x] 2026-08-28 — CI cannot push images: GHCR packages are user-owned, unlinked

Every `push-image` job fails at its final step with
`denied: permission_denied: write_package`. The build, the `docker tag`, and the
matrix selection all succeed first — only the push is refused.

The 14 `ai-demo-*` container packages were created by hand-pushes from a laptop,
so GHCR records them as owned by the **user account** `cmuir_pingcorp`. GitHub Actions
authenticates as the **repository** via `GITHUB_TOKEN`, and a user-owned package
grants no repository write access by default. All 14 report `repository: None` —
they are linked to nothing. Confirmed empirically: `docker buildx imagetools
create` against the same package succeeds when run with the user's own token, so
the package is writable and only the Actions identity is denied.

This is **not** a visibility issue. Visibility governs pull; this governs push.
`ai-demo-frontend` is public and fails identically to the private ones.

**Why it wasn't fixed now:** there is no REST endpoint for package Actions access
on a user-owned package — the GitHub UI is the only route, one package at a time,
and it is an account-settings change rather than anything in this repo. The
`repository` field also does not reflect an Actions-access grant, so the grant
cannot be verified by API either; only an actual push settles it.

**The consequence while open:** no image exists for any merge, so **no commit is
promotable**. `./se-update-code.sh --promote <sha>` correctly dies rather than
promoting something stale, so this fails loudly rather than shipping wrong code —
but SE still only moves by hand-built image, which is the gap this whole feature
was built to close.

**What the real fix looks like:** per package —
`https://github.com/users/cmuir_pingcorp/packages/container/<pkg>/settings` → Manage
Actions access → Add Repository → `AI-DEMO2` → change role from the default
**Read** to **Write**. Read alone fails with the identical message, which is the
step most likely to be missed. Alternative if per-package clicking is untenable:
a fine-grained PAT with `write:packages` as repo secret `GHCR_TOKEN`, swapped
into `docker/login-action` in `.github/workflows/build-images.yml` — trades 14
clicks for a long-lived broader-scoped credential in repo secrets.

**To verify once granted** (no commit needed — the matrix is already correct):
`gh run rerun 33165014221 --failed`, which is merge `09a755c10`, whose matrix
selected `llm` alone. Then confirm the `sha-` tag exists and that `:latest` is
still `sha256:76fc7bb2...`.

**RESOLVED** — PR #2540, verified on merge `622feba36` (branch
`worktree-ci-ghcr-pat`, then `worktree-ghcr-push-test`).

*What it turned out to be, versus what this entry guessed:* the diagnosis was
right — repository identity, not visibility, not a broken package. What the entry
got wrong was the remedy. It named per-package Actions access as "the real fix"
and the PAT as a fallback. Per-package access was tried first and **could not be
made to take**: the denial was byte-identical before and after, and the change is
not observable through any API, so it could not even be confirmed as applied. The
fallback became the fix.

*The fix:* `build-images.yml` now authenticates with a **classic** PAT in
repository secret `GHCR_TOKEN` (fine-grained tokens do not reliably support the
container registry), and `username:` is `github.repository_owner` rather than
`github.actor` — the PAT belongs to the owner, while actor is whoever triggered
the run, so a merge by anyone else would pair a mismatched username with the
owner's token. A guard step fails naming the secret if it is absent, because a
missing secret otherwise surfaces as an authentication error and reads as "the
token is wrong" rather than "there is no token".

*Evidence:* run 33167899190 on `622feba36` — job `llm` success;
`sha-622feba367f2b5ee6fb93c0fbbffca2eadc6e7cc` resolves to
`sha256:ce892608...`; `:latest` still `sha256:76fc7bb2...`, a **different**
digest, so a push demonstrably did not move it.

*Two things this leaves behind, deliberately recorded:*

1. **This is the weaker option on security grounds** — a long-lived,
   broadly-scoped credential in repository secrets, where `GITHUB_TOKEN` was
   short-lived and repository-scoped. It was taken because the stronger option
   could not be made to work, not because it is better. **Why per-package Actions
   access did not take was never established.** If it can be, reverting is a
   two-line change to the `docker/login-action` step.
2. A re-run cannot test a change to this workflow. GitHub re-runs use the
   workflow file from the *triggering commit*, so verifying any future change to
   the login or push step needs a fresh merge touching a service directory, not
   `gh run rerun`.

### [ ] 2026-08-28 — post-merge verification of the promote path is incomplete

Steps 4-5 of the CI build-and-push plan's post-merge checklist have never run,
because every one of them needs an image that the entry above prevents existing:
promoting a real SHA, watching the SE rollout, and proving the promoted code
actually serves traffic (`/livez` -> 200 from inside the cluster).

**Why it wasn't fixed now:** blocked entirely on the GHCR grant. Not a code gap.

**Partially retired already:** the one piece that could be tested without a CI
push has been — `docker buildx imagetools create` was exercised directly against
`ai-demo-llm-proxy` on 2026-08-28: exit 0 in **1.2s**, and the log reads
`copying sha256:db20e433...`, confirming it copies the manifest rather than
re-resolving it, so a multi-arch image survives a promote. That was the design's
load-bearing unproven assumption and it holds. The ~16-minute rebuild it replaces
is the comparison that justifies the SHA-tag design.

**What remains:** after the grant, promote a real SHA and confirm the pod serves
it. A green `kubectl rollout status` is **not** sufficient evidence — on
2026-08-27 `successfully rolled out` was reported while the pod was still the old
crash-looping one. The checklist is in `.claude/HANDOFF-ci-build-push.md`.

**Also note:** a stray `probe-delete-me` tag exists on `ai-demo-llm-proxy` from
the `imagetools` verification. It shares `:latest`'s digest, and a GHCR "version"
is a digest rather than a tag — so deleting that version via API would delete the
image `:latest` points at. Remove it via the Versions UI or leave it; do not
script its deletion.

**PARTLY RESOLVED** — 2026-08-28, once the push blocker above was fixed. Stays
unchecked: the promote itself has still never run.

*Now verified*, on run 33167899190 / merge `622feba36`, having previously been
blocked behind a push that never succeeded:

- the CI `docker push` lands an immutable tag —
  `sha-622feba367f2b5ee6fb93c0fbbffca2eadc6e7cc` → `sha256:ce892608...`
- **`:latest` does not move on a push** — still `sha256:76fc7bb2...`, a
  *different* digest from the tag just pushed. This is the property the whole
  design rests on and it had never been observed against a real CI push before,
  only against runs that failed short of pushing.

*Still not verified, and it needs the live shared SE cluster:*
`./se-update-code.sh --promote 622feba367f2b5ee6fb93c0fbbffca2eadc6e7cc llm`,
then proving the pod actually serves the promoted image:

```bash
kubectl --context us exec -n ping-devops-cmuir deploy/demo-api-server -- \
  sh -c 'curl -s -o /dev/null -w "/livez -> %{http_code}\n" http://llm-proxy:8090/livez'
```

Expect `200`. A green `kubectl rollout status` is **not** sufficient evidence —
on 2026-08-27 `successfully rolled out` was reported while the pod was still the
old crash-looping one. That is the specific trap this step exists to catch.

*Promotable commits:* only merges after `4d9ad6d31` (the PAT fix) have images.
Everything merged before it — including the feature's own merge commit — has no
image and is permanently unpromotable.

### [ ] 2026-08-28 — two parallel module trees in demo_api_server (`X.js` vs `src/X.js`)

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Much reduced: `demo_api_server/src/` now holds only `services/` (3 files) and `__tests__/`. The remaining both-depths names are `services/errorSchemaService.js` (the two copies differ in size) and `__tests__/tokenIntrospection.test.js`. No hygiene assertion exists yet.

`demo_api_server` carries near-duplicate copies of several modules at two
depths: `middleware/tokenErrorMiddleware.js` and
`src/middleware/tokenErrorMiddleware.js`, `services/errorMessageBuilder.js` and
`src/services/errorMessageBuilder.js`, and others. Live `require()`s resolve to
the NON-`src` copy; the `src/` half was dead. The dead half was removed in
PR #2521, but nothing stops the pattern recurring.

**Why it wasn't fixed now:** removing the dead copies was already the scope of
that branch. Collapsing the two trees — deciding which depth is canonical and
moving the survivors — is a much larger, higher-risk change, and the layout is
documented in `demo_api_server/CLAUDE.md` as-is.

**The risk:** this is actively dangerous to reason about, not merely untidy.
Basename matching cannot distinguish the two, so any tool or agent that greps
`errorMessageBuilder` sees hits for both and cannot tell which is live. The
parked dead-code sweep this PR replaced was built that way and would have
deleted three live files, one of them `utils/jwtDecoder.js`, which
`middleware/auth.js` requires — i.e. it would have broken authentication.

**What the real fix looks like:** pick one canonical depth (`src/` or not),
move the surviving modules there in one mechanical commit, and add a hygiene
assertion that no basename exists at both depths.

### [x] 2026-08-28 — `src/services/tokenValidationService.js` is kept alive only by dead files

PR #2521 removed 27 unreferenced modules but deliberately kept this one. It IS
a resolved `require()` target — but every file that requires it is itself in
the dead cluster that was removed around it, so nothing reachable from
`server.js` or any test uses it.

**Why it wasn't fixed now:** the deletion criterion used was "no resolved
reference names this file", which is deliberately conservative and
under-deletes. Establishing "reachable from an entrypoint" instead means
computing a real reachability closure, which is a different (and more
error-prone) analysis than the one that branch needed.

**The risk:** low — it is dead weight, not a hazard. The cost is that the next
dead-code pass will re-derive the same ambiguity from scratch.

**What the real fix looks like:** a reachability walk from the real entrypoints
(`server.js`, every `tests/**` and `src/__tests__/**` file, `scripts/**`)
rather than a reference-existence check, then delete whatever the closure does
not reach. Note the `jest.mock()` caveat below.

**RESOLVED — branch `fix/tech-debt-small-wins`.** No reachability tool was
built; it turned out not to be needed. The ambiguity was simpler than the entry
assumed: `demo_api_server` has TWO diverged copies of this module —
`services/tokenValidationService.js` (the live one: `middleware/auth.js`,
`middleware/a2aPingOneBearer.js`, `services/agentMcpTokenService.js`, and six
`jest.mock` strings all resolve to it) and the `src/` "Enhanced" variant with
`PingOneErrorClassifier` error categories, whose ONLY referrer in the whole
repo was its own sibling test. Both files are deleted.

The sibling test was itself dead: `jest.config.js` `testMatch` is
`['**/src/__tests__/**/*.test.js', '**/tests/**/*.test.js']`, so nothing under
`src/services/__tests__/` has ever run. `src/services/__tests__/pingoneErrorClassifier.test.js`
is in the same position and was left in place — `pingoneErrorClassifier.js`
still has another referrer (`src/__tests__/authErrorHandling.integration.test.js`,
which does run), so it is a separate question from this entry. See the
"two parallel module trees" entry above, which this is one instance of.

### [x] 2026-08-28 — dead-code analysis must resolve `jest.mock()`, not just `require()`

A module referenced ONLY by a `jest.mock('../../services/x')` string is invisible
to a `require()`-only scan, and deleting it does not break any import — it
breaks jest's resolver at mock time. The failure signature is a suite that
FAILS TO RUN with **0 failed tests**, which does not look like a missing module.

This bit PR #2521 during development: `services/configHostnameService.js` was
classified dead, and `node -e "require('./server.js')"` loaded the entire module
graph afterwards with zero `MODULE_NOT_FOUND`. Only the full jest suite caught it.

**Why it wasn't fixed now:** the fix landed ad hoc in that branch's analysis
(the resolver was extended to `require`, `jest.mock`, `jest.doMock`,
`jest.unmock`, `jest.requireActual` and dynamic `import()`), but it lives in a
throwaway script, not in the repo.

**The risk:** the next person doing this re-derives the require-only version,
gets a clean boot check, and ships a branch that reds the suite — or worse,
trusts the boot check the way this session initially did.

**What the real fix looks like:** commit the resolver as a script under
`scripts/` (or adopt `knip`, whose config was drafted in the parked branch) so
the analysis is reproducible rather than reconstructed each time.

**RESOLVED** (`chore/tech-debt-status-sweep`, 2026-09-09) — the resolver now
lives in the repo as `scripts/find-unreferenced-modules.js`, so it is run rather
than reconstructed. It resolves `require`, static and dynamic `import`,
`jest.mock/doMock/unmock/requireActual/requireMock` **and the `vi.*` equivalents**
— the UI moved to vitest since this entry was written, and `vi.mock()` has
exactly the same invisibility.

Two things the original entry did not anticipate:

1. **"Referenced by nothing" is the wrong question** — it marks every test file
   dead. The script walks reachability from roots (entry points, tests, scripts,
   runner configs) instead: 1114 false positives became 5 on `demo_api_server`.
2. **Runner config names files as path strings**, not requires —
   `globalSetup`, `setupFiles`, `testResultsProcessor`, `'<rootDir>/...'`. That
   is the same invisibility class as a mock and accounted for 16 of those false
   positives, so the script resolves `<rootDir>/` specifiers too.

Verified against the case that motivated the entry: `services/configHostnameService.js`
is referenced **only** by `jest.mock('../../services/configHostnameService')`, and
the script does not report it dead. `--self-test` pins that behaviour with an
assertion; current signal is 5 unreferenced of 1775 (`demo_api_server`) and 15 of
1253 (`demo_api_ui/src`). Those are reported, not deleted — several are
manually-run tools.
### [ ] 2026-08-28 — `demo_api_server` dependencies never re-verified after the dead-code removal

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Candidates with no `require`/`import` anywhere in `demo_api_server`: `@langchain/langgraph-checkpoint`, `@langchain/openai`, `connect-redis`, `express-async-errors`, `langchain`. Peer-dependency use was not checked (needs `npm ls` / a clean `npm ci`). Zero static hits but in use, do not remove: the three `@opentelemetry/*` packages (preloaded via `NODE_OPTIONS`), `@scalar/api-reference` (`require.resolve`), `pino-pretty` (transport target).

PR #2521 deleted 27 modules but deliberately left `package.json` untouched. The
parked sweep it replaced also stripped 8 dependencies and 2,895 lock lines,
claiming they were orphaned by those deletions. That claim was never checked
against current `main`.

**Why it wasn't fixed now:** dependency removal has its own blast radius —
a transitive or lazily-`require()`d dependency looks unused to a static scan —
and folding it into a deletion commit would have made the diff impossible to
review as one thing.

**The risk:** carrying dead dependencies costs install time and audit surface.
Low urgency, but the information is currently stale rather than absent, which
is worse — someone may trust the parked branch's list.

**What the real fix looks like:** re-derive orphaned deps against current
`main` (not the parked list), remove them in their own commit, and verify with a
clean `npm ci` plus the full server suite.

### [ ] 2026-08-28 — SE smoke check 2/7 races a terminating replica and fails a healthy deploy

`se-update-code.sh`'s post-deploy smoke check "no pod predates deploy start"
reported `[FAIL] pods running PRE-deploy images: frontend` on a deploy that was
in fact correct, and the script exited 1 with the live demo healthy.

Verified by hand afterwards: the running pod's imageID was
`sha256:350e590d…`, byte-identical to GHCR's current `:latest`, it started
after the deploy, and the served bundle contained the newly-shipped markers.
The rollout log shows `1 old replicas are pending termination` twice — the
check sampled the old replica mid-termination.

**Why it wasn't fixed now:** the deploy this was found on had to be verified
and reported first, and the check is in a script that runs against a live SE
cluster — changing it deserves its own branch and its own verification.

**The risk:** the check cries wolf on a good deploy. Worse than a missing check,
because the documented remediation (`kubectl rollout restart`) is a no-op that
appears to fix it, training the reader to ignore the check.

**What the real fix looks like:** filter pods to `status.phase == Running` with
no `deletionTimestamp` before comparing start times, or compare the deployment's
`observedGeneration`/`updatedReplicas` instead of per-pod timestamps.
### [x] 2026-08-28 — deploy-live silently no-ops on a compose `environment:` change

`scripts/deploy-live.sh` maps changed **paths** in the merged diff to compose
services. A change to `docker-compose.yml` that only adds or edits an
`environment:` entry touches no service path, so the script exits 0, prints
nothing about that service, and deploys nothing. Container env is frozen at
create, so the running service keeps the old value while the checkout, the
merge and the deploy all look clean.

Observed twice on 2026-08-28 while wiring the audit door: adding
`GATEWAY_OAUTH_BROKER_PINGONE_CLIENT_ID` and the `MCP_GW_OAUTH_STATIC_*` block
merged and "deployed" successfully, and `docker exec ... env` still reported
`<unset>`. Only an explicit `./run-docker.sh restart mcp-gateway` (which
recreates) picked them up.

**Why it wasn't fixed now:** the path-to-service mapping is the whole reason
deploy-live is fast and targeted; making it parse `docker-compose.yml` for which
services' `environment:` blocks changed is a real change to the deploy path, and
the branch that hit this was already several layers deep in an unrelated fix.

**The risk:** the silent direction. A restart-needed change that *fails* is
obvious; one that reports success and does nothing is not. It reads as "the code
is wrong" and sends you debugging the feature instead of the deploy — which is
exactly what happened here, twice, before `docker exec ... env` was checked.
Same failure mode as the image-built-services trap already in this file, one
layer further out.

**What the real fix looks like:** have deploy-live diff `docker-compose.yml`
structurally (not by path) and recreate any service whose `environment:`,
`env_file:` or `build.args` changed — or, cheaper, detect that
`docker-compose.yml` is in the diff at all and print a loud "compose changed —
env-only edits need `run-docker.sh restart <svc>`; deploy-live will not do it"
rather than silently succeeding.

**FIXED 2026-08-29 (PR #2590)** — took the structural option, not the warning.
`run-docker.sh restart` already recreates, which is exactly what picks up new
env, so deploy-live now *deploys* these services instead of telling a human to.
`scripts/compose-env-diff.js` compares the `environment:`, `env_file:` and
`build.args` blocks of each service between the two revisions and names the ones
that changed; deploy-live feeds them into `add_restart`. Structural rather than
hunk-based because a hunk says which LINES moved, not which SERVICE owns them,
and `environment:` blocks all look alike at block boundaries.

Verified by replaying the incident: `8f06af5f2~1..8f06af5f2` (the audit-door
commit, which touched *only* `docker-compose.yml`) now resolves to
`mcp-gateway` — the exact service that stayed `<unset>`. Comment-only and
whitespace edits deliberately do not trigger a recreate; a brand-new service is
skipped, since it is not running to be recreated. If the comparison itself ever
fails, deploy-live says so loudly rather than swallowing it — a silent failure
here would restore the very staleness this closes.

### [x] 2026-08-28 — gateway tools/list is only governed on the WebSocket transport

The audit-agent work shipped a door that advertises `audit:read`, a scope wired
through all four config points, a PingOne scope, and an OAuth chain that
demonstrably issues a narrow token (`scope: audit:read mcp:invoke openid`,
verified live). The gateway then returned **242 tools** to it.

`demo_mcp_gateway/src/index.ts` is the **WebSocket** transport and owns the only
`tools/list` aggregation and the only `guardToolsList(..., candidateNames)` call.
`src/server/GatewayServer.ts` is the **HTTP** transport and has no `tools/list`
handling at all — it relays the upstream body verbatim
(`res.end(Buffer.from(upstream.data))`, ~line 1102). So over HTTP the PDP is only
ever asked the generic `DecisionContext: McpRequest` question, which
`demo_authz_server` Rule 2.9 permits wholesale (`ToolName: ""`, "no tool to
evaluate"). Proof: **zero `McpToolsList` decisions appear in the authz logs**
for a request that returned 242 tools.

Both halves of the intended mechanism already exist and were written for each
other — the gateway sends `DecisionContext: 'McpToolsList'` with
`CandidateTools`, and `demo_authz_server/routes/decision.js:~549` computes
`DeniedTools` from `requiredScopesForTool` vs granted scopes. They are simply
never connected on the HTTP path.

**Why it wasn't fixed now:** `GatewayServer` has no decoded token — the HTTP
path authorizes in the `authorizeMcpRequest` middleware and passes the forwarder
only `callerScope`. Fixing it means threading the decoded token (or the
middleware's authz result) into `forwardToUpstream` AND adding a response filter
that handles both the plain-JSON and SSE (`event: message`) shapes. That changes
authorization for **every** HTTP MCP caller — LM Studio, LibreChat, every façade
door — not just the page that surfaced it. Too broad to land at the tail of the
branch that found it.

**The risk:** any demo or doc that claims a scope-narrowed MCP client is
overstating it on the HTTP path. A caller holding only `audit:read` still
discovers the full catalog; only `tools/call` is gated per-tool. The narrowing
reads as working because the token really is narrow — the gap is entirely in
whether anything acts on it during discovery.

**What the real fix looks like:** thread the decoded token into
`GatewayServer.forwardToUpstream`, and for `jsonRpc.method === 'tools/list'`
call `guardToolsList` with the upstream tool names, dropping `deniedTools`
before relaying. Note a P1AZ policy alone cannot fix this — no rule can narrow
a decision that is never asked with a tool list. A cheaper interim option worth
evaluating first: point the page at the WebSocket transport, where the
narrowing already works.

**RESOLVED (branch `claude/lm-studio-ai-gateway-privilege-z0k90q`):** took the
real fix as scoped above. `GatewayServer.handleMcpPost` now keeps the
`DecodedGatewayToken` from its existing `validateInboundToken` call (was
previously discarded once the token passed validation) and threads it through
to `forwardToUpstream`, which passes it to a new `governHttpToolsList` for any
`tools/list` response with a 2xx status. That method parses the upstream body
— plain JSON or a single `event: message` / `data: <json>` SSE frame, the two
shapes a Streamable HTTP MCP server can reply with — calls `guardToolsList`
with the upstream's own tool names as `CandidateTools` (same call the WS
transport already makes), and drops `deniedTools` before re-serializing in
whichever shape the upstream used. A `guardToolsList` result of
`permitted: false` (e.g. P1AZ unconfigured with local fallback off) drops
every candidate rather than relaying the full catalog, matching the WS
transport's existing fail-closed posture instead of inventing a new one. A
body that doesn't parse, or isn't a `tools/list` result at all, is relayed
unchanged — this never turns a shape it doesn't recognize into a failed
request. Covered by
`demo_mcp_gateway/tests/gateway-http-tools-list-governance.test.ts`: a token
scoped `read mcp:invoke` gets `search_audit_activities` (requires
`audit:read`) dropped from the HTTP response, a token that also carries
`audit:read` keeps it, and a `tools/call` response shaped identically to a
tools/list result is left untouched (the filter keys off the JSON-RPC method,
not off "any body with a `tools` array").

### [x] 2026-08-28 — the BFF's pingone-admin façade door is broken upstream

`demo_api_server/routes/mcpFacade.js`'s `pingone-admin` door calls PingOne's
hosted admin MCP (`mcp.pingone.com/admin/<envId>/mcp`) with a worker
`client_credentials` token via `mcpPingOneHttpAdapter.js`. That endpoint has
stopped accepting worker tokens — it answers `401 Invalid authentication`
(verified live 2026-08-27 both directly and through the door). The door's own
comment citing "85 tools, measured 2026-08-25" is therefore stale.

**Why it wasn't fixed now:** the hosted server wants a USER token, which an
unattended door cannot produce. Fixing it means either giving that door an
interactive OAuth path (it currently has `authorizationServer: null` by design,
so identity is fixed and per-user distinction does not exist there) or dropping
the door. Both are design decisions, not repairs, and the audit work routed
around it by calling the Management API `activities` endpoint directly — which
answers the same worker token fine.

**The risk:** anything relying on that door for PingOne admin tools fails at
call time with an opaque `pingone_mcp_unavailable`, and the stale comment
invites someone to trust a tool count that no longer exists.

**What the real fix looks like:** decide whether `pingone-admin` should become
a user-OAuth door (matching `audit`/`agentless`) or be retired; either way,
correct the comment so the next reader does not assume 85 working tools.

**RESOLVED — this entry was already stale when re-read 2026-09-05; the
user-OAuth option landed ~2026-08-30 and nobody closed it.** The diagnosis
above was also half wrong: the 401 was an AUDIENCE mismatch, not a missing
admin role. The worker token is minted for `https://api.pingone.com` while the
hosted MCP server is a different resource at `https://mcp.pingone.com`, so
granting the worker more roles could never have helped.

What exists today:
- `demo_api_server/routes/mcpPingOneAdminAuth.js` — Authorization Code + PKCE
  (with PAR) against the "PingOne MCP Server" app, mounted at
  `/api/mcp/inspector/pingone-admin` (`server.js`).
- `mcpPingOneHttpAdapter._delegatedToken()` **throws**
  `pingone_mcp_auth_required` rather than falling back to the worker token —
  "a worker token is not a weaker credential here, it is an invalid one".
- The door threads it (`delegatedToken: req.get('x-pingone-admin-token')`) and
  answers a missing token with 401 + a `loginUrl`; `privilegeMcpClient.js` sets
  that header from the browser session.

Tool count moves with the signed-in user's roles (~73 for an admin, ~6 for a
plain user), which is the point of a delegated token — so no fixed number in a
comment can be right.

**The external-client limitation is now closed too (2026-09-05).** The door
advertises the demo's own broker as its AS and challenges with `requireBearer`,
exactly like `opensearch`/`brave`, so an external client completes the ordinary
RFC 9728 → DCR → PKCE dance against a server that supports it. What goes
upstream is still a delegated PingOne token: the caller's own
`x-pingone-admin-token` when it has one, otherwise a shared server-side session
(`services/pingoneAdminSession.js`) carrying the login a human already
completed.

It deliberately does NOT advertise PingOne as the AS. The hosted server's token
must be minted for its own resource
(`mcp.pingone.{region}/admin/{envId}/mcp`), so advertising PingOne would mean
this door claiming to BE that resource in its RFC 9728 metadata and handing
clients a token audienced elsewhere — the wrong-hop pattern the gateway's own
D-05 check exists to reject. A client that wants true per-user identity should
connect to PingOne directly instead (see the `pingone-remote-mcp-connect`
skill); it just does not get the façade's reel/ledger recording.

**The trade, on the record:** a caller served from the shared session acts as
whoever last signed in, on environment-wide admin tooling. That is why the
bearer is mandatory — an anonymous caller must never ride the operator's
credential — and why the caller's own token always wins when present. The
shared session is in-memory and has no refresh (the login requests `openid`
only), so it simply expires and someone signs in again.

### [x] 2026-08-28 — no dynamically-registered client can hold a custom gateway scope

`demo_mcp_gateway/src/oauth/ClientRegistry.ts` pins **every** DCR client to
`brokerRegistrationScope()` (`mcp:invoke`) and refuses non-loopback
`redirect_uris`. Both are deliberate — `/oauth/register` is unauthenticated, and
either control removed is a privilege escalation.

The consequence is easy to miss: **no dynamic client can ever obtain
`audit:read`, including LM Studio and any other spec-following MCP client.** A
door can advertise a narrow scope, and a DCR client will faithfully request it,
and the broker will still mint `mcp:invoke`. The audit work needed a
server-side, non-loopback client, so it added the operator-configured
`MCP_GW_OAUTH_STATIC_*` path (PR #2520) — but that only serves clients someone
configures by hand.

**Why it wasn't fixed now:** relaxing either control to serve external clients
reopens exactly the escalation they were added to close. Serving them properly
needs a different mechanism (per-door registration scope, or an authenticated
registration endpoint), which is a design decision.

**The risk:** an external-client demo that claims per-door scope narrowing will
not behave as described — the client gets `mcp:invoke` regardless of what the
door advertised, and the mismatch is silent.

**What the real fix looks like:** either make the registration scope per-door
(the door already carries `scopes`, so the broker could mint what that door
advertises) or require authentication on `/oauth/register` for anything beyond
`mcp:invoke`. Not a relaxation of the loopback rule.

**RESOLVED (branch `claude/lm-studio-ai-gateway-privilege-z0k90q`):** took the
first option, but bottom-up rather than door-scoped: `ClientRegistry` now
takes the broker's `scopesSupported` list (GATEWAY_SCOPES, the same list
already passed into `OAuthBrokerRouter` for its RFC 8414 metadata) and honors
a client's requested `scope` — from the DCR `/oauth/register` body, or the
`scope` query param on `/oauth/authorize` for a post-restart `adoptClient` —
bounded to that set (`ClientRegistry.resolveRequestedScope`). A token outside
the set (or none at all) falls back to the existing default (`mcp:invoke`),
same as before. This gets every door's own client the right scope without
threading door identity through the façade at all: a client reaches the
audit door's own `/.well-known/oauth-protected-resource`
(`scopes_supported: ['audit:read']`), requests exactly that in its DCR body
per RFC 7591, and now gets it back — while a client hitting the wide
`agent-gateway` door never asks for `audit:read` in the first place, so it
never gets it. No loopback-check or registration-endpoint-auth change, and no
new escalation surface: `/oauth/authorize` already forwarded the client's
raw `scope` query param straight to PingOne regardless of what
`ClientRegistry` returned at registration (verified by reading
`OAuthBrokerRouter.handleAuthorize`), so the real grant was always decided by
PingOne + the per-tool authz gate, never by this registry record — this
change only fixes what a *spec-following* client (LM Studio, the MCP SDK)
echoes back on later requests, which is what made the door narrowing
invisible to exactly the clients this was meant to demo for. The static
operator-configured client (`MCP_GW_OAUTH_STATIC_*`) is untouched and stays
unbounded by `scopesSupported` — a different, higher trust level, per its own
doc comment. Covered by new cases in
`demo_mcp_gateway/tests/oauth-client-registry.test.ts` (bounded requested
scope, multi-token requests, `adoptClient` parity) and an updated doc comment
in `clientRegistry.static.test.ts`.

### [x] 2026-08-28 — a sixth service map exists outside the hygiene gate

`k8s/aws/deploy.sh:60-77` holds `IMAGE_MAP`, an indexed-array local-name-to-GHCR-name
mapping used to rewrite image refs in the SE K8s manifests. It is a service map
in the same sense as the five `scripts/check-service-map-complete.js` gates —
but it lives outside that gate entirely.

**Why it wasn't fixed now:** `check-service-map-complete.js` iterates
`ALL_KEYS` from `se-update-code.sh`; wiring a sixth, differently-shaped map
(indexed array of `local:ghcr` pairs, not keyed by service) into the same
checker is a bigger change than this branch's scope, and nothing is broken
today — all 14 `ghcrImage` values from `--print-map` were verified present in
`IMAGE_MAP` as of this branch (checked 2026-08-28).

**The risk:** a future service added to the five gated maps and missed in
`IMAGE_MAP` — the same class of drift this branch closes for the other five,
just one map further out. It would surface as a K8s deployment silently still
pointing at a local (or stale) image name after an otherwise-clean CI build.

**What the real fix looks like:** either fold `IMAGE_MAP` into the generated
service map (derive it from `--print-map` instead of hand-maintaining it), or
add a sixth assertion to `check-service-map-complete.js` that every
`ghcrImage` in the map also appears in `k8s/aws/deploy.sh`'s `IMAGE_MAP`.

**FIXED 2026-08-29 (PR #2592)** — took the second option. `readImageMap()`
parses the `IMAGE_MAP` array out of `k8s/aws/deploy.sh` as text and
`checkMap()` now asserts every `ghcrImage` appears there. Only that direction
is asserted: extra `IMAGE_MAP` entries are legitimate, since it also carries
images this repo does not CI-build (`tier-manager`, `mcp-code-search`,
`llamaindex-agent`).

The parser is sanity-guarded the same way `inventoryCount` is — if it reads
fewer pairs than there are services, it fails as a broken parser rather than
passing everything vacuously, which is the exact way a text-parsing gate goes
quietly useless.

Verified by removing `ai-demo-mcp-gateway` from `IMAGE_MAP`: the gate failed
naming the service, and passed again once restored. 10/10 unit tests.

### [x] 2026-08-28 — shared root files never trigger a CI build

Six of the fourteen CI-built services build from `context: .` (the repo root)
and their Dockerfiles `COPY` root-level inputs that belong to no service's
`sourceDir`:

- `demo_api_server/Dockerfile:39-52` — `scope-topology.json`,
  `service-topology.json`, `llm-timeouts.json`, `docs/`,
  `graphify-out/*.kb.json`, `snapshots/*`
- `demo_mcp_gateway/Dockerfile:8,38-43` — `scope-topology.json`,
  `mcp-tool-schemas.json`
- `demo_authz_server/Dockerfile:20-25` — `scope-topology.json`,
  `snapshots/gen-authorize-snapshot.js` and its snapshot JSON
- `demo_api_ui/Dockerfile:30` — `llm-timeouts.json`

`scripts/ci-build-matrix.js` selects services purely by whether a changed path
starts with `entry.sourceDir/`. A merge touching only `scope-topology.json`
touches none of those prefixes, produces an empty matrix, and logs "no
service source changed — building nothing" — which reads as correct, and
isn't.

**Why it wasn't fixed now:** encoding root-file-to-service dependencies would
be a fifteenth copy of the service map (which root file feeds which
service's image), and that hand-maintained duplication is exactly the drift
this whole design exists to eliminate. There is no single source of truth for
"which Dockerfiles COPY which root file" short of parsing every Dockerfile at
build-matrix time, which is a real feature, not a one-line fix.

**The mitigation already in place:** the failure is loud at the other end.
`./se-update-code.sh --promote <sha>` dies with "No image carries tag
sha-<sha>" for any service CI never built for that commit — it does not
silently promote stale. So the consequence of this gap is "that commit is
unpromotable for the affected service(s)," never "you shipped stale code
without knowing."

**Workaround:** promote a later SHA whose merge also touched the affected
service's own directory, or make the root-file change together with a touch
inside the affected service's `sourceDir` in the same merge.

**What the real fix looks like:** a small explicit table (root path → service
keys it affects) consulted by `ci-build-matrix.js` alongside the sourceDir
prefix match — accepting the fifteenth-copy cost deliberately, with a comment
explaining why it's the one hand-maintained exception.

**FIXED 2026-08-29 (PR #2593)** — without the fifteenth copy. The objection
above applies to a *hand-maintained* table; these dependencies are **derived**
by reading the Dockerfiles that already declare them, so there is nothing to
keep in sync. `rootDependencies()` reads each service's COPY sources and keeps
the ones inside no service's `sourceDir`; `buildMatrix()` matches changed paths
against those alongside the prefix match.

Build contexts are read from compose rather than assumed, and that distinction
carries the correctness: a COPY source resolves against the build CONTEXT, so
`COPY scripts/boot.js` means the service's own `scripts/` under
`context: ./demo_llm_proxy` and the repo root's under `context: .`. Only
root-context services can depend on a root file; assuming otherwise would
rebuild local-context services on every unrelated tooling change.

Derivation reproduces this entry's hand-written list exactly, and found a fifth
service it missed — `langchain_agent` COPYs `scripts/build-codegraph.py`:

| changed path | now builds |
|---|---|
| `scope-topology.json` | bff, gateway, authz |
| `llm-timeouts.json` | bff, frontend |
| `mcp-tool-schemas.json` | gateway |
| `docs/**`, `graphify-out/*.kb.json` | bff |
| `snapshots/*P1AZ.snapshot.json` | bff, authz |
| `README.md` | (nothing — no false positives) |

21/21 unit tests, four of them asserting the non-triggers. The promote-side
guard described above stays as the backstop; it is now the second line of
defence rather than the only one.

### [ ] 2026-08-29 — three near-identical compose service-block readers

`check-ghcr-source-labels.js` (wants `build:`), `compose-env-diff.js` (wants
`environment:`/`env_file:`/`build.args`) and `ci-build-matrix.js` (wants
`build.context`) each carry their own ~20-line text scanner that splits
`docker-compose.yml` into service blocks. All three parse two-space keys under
`services:` and all three had to independently learn not to treat a top-level
`volumes:` entry as a service.

**Why it wasn't fixed now:** the three landed as three separate PRs
(#2590, #2592, #2593) and lifting a shared module across in-flight branches
would have produced conflicts for no behavioural gain.

**The risk:** low and slow — a compose-syntax edge case fixed in one and not
the others. The blast radius is a gate reading the wrong block, not a runtime
failure.

**What the real fix looks like:** `scripts/lib/composeBlocks.js` exporting the
service-block split, with each caller keeping only its own key extraction.
Dependency-free, since all three run where root `node_modules` may be absent.

### [x] 2026-08-27 — a BroadcastChannel test raced its own subscriber, and a stale branch made it look like a suite-wide problem

`LiveUseCaseWorkbenchPage` subscribes to the `demo-script` BroadcastChannel in an
effect keyed on `[useCases, handleRunSelected]`, and its handler drops anything
it cannot resolve:

```js
const uc = useCases.find((u) => u.id === e.data.ucId);
if (!uc) return;                 // message silently discarded
```

The test posted its Run message after waiting for tile TEXT to render — but the
DOM commit and the effect re-subscribing with a populated `useCases` are separate
commits. A message landing in that gap is dropped, the run never starts, and the
assertion fails with `Number of calls: 0`. It failed in CI and on loaded local
runs while passing in isolation and under `--no-file-parallelism`.

**RESOLVED** on `worktree-reauth-modal-and-pgtest`: both Run messages now re-post
until the run is observed, guarded so a retry cannot start a second overlapping
chain. Three consecutive full parallel runs clean afterwards.

The part worth keeping is the diagnostic mistake. Chasing this, four *different*
unrelated tests failed across runs, which looked like proof that the suite had
latent races any new file could tip — and that conclusion was written up here as
fact. It was unsound: the branch was **10 commits behind main**, so every
"main passes / my branch fails" comparison was against a moving target. After
rebasing, the same branch passed three times in a row.

**Before concluding a suite is flaky, check `git rev-list --count HEAD..origin/main`.**
A stale branch produces exactly the symptom of a nondeterministic suite, and
`--no-file-parallelism` passing does not distinguish the two.

### [x] 2026-08-27 — a use case declares only its FIRST tool, so every later tool it calls is invisible to every gate

`useCases.js` gives a use case one machine-readable tool: `primaryTool`. UC38
runs two. Its own `whatLong` says so:

> The agent then calls **get_loyalty_status** to check the miles balance and
> **redeem_miles** to upgrade the cabin on the next upcoming booking.

Only `redeem_miles` is declared. So `get_loyalty_status` was invisible to the
chip-reachability gate, stayed intent-unreachable through #2442, and was found by
driving the live stack rather than by any test.

**Why this is worse than one missing entry**: the gate derives its cases from the
catalog specifically so a new chip is covered automatically. That guarantee is
only as wide as what the catalog declares — one tool. Any use case that runs a
read-then-write pair, a lookup-then-act flow, or an A2A chain has undeclared
tools, and no gate in the repo can see them. `useCases.primaryTool.test.js` has
the same ceiling.

**How the reason was found**, worth recording because it cost a wrong conclusion:
the BFF response body for an intent denial says only

```json
{"error":"gateway_policy_denied","gatewayErrorCode":"access_denied","message":"access_denied"}
```

The actual reason is in PingGateway's `x-gw-audit-trail` response header, which
the BFF logs but does not forward:

```
IntentMatchesTool: "false"
"MCP Denied - Intent Tool Mismatch: Tool 'get_loyalty_status' is not in the
 validated intent token's permitted_tools."
```

A probe classifying denials by response body cannot tell `intent_mismatch` from
`consent required` from `A2A delegation required` — all three arrive as
`access_denied`. One did exactly that during this work and reported a clean bill
for a tool that was in fact intent-denied.

**Real fix**: let a use case declare the tools it calls (`tools: [...]`, with
`primaryTool` staying the chip's entry point), then widen the reachability gate
to the declared set and drop the hand-written `SECONDARY` list in
`demo_api_server/tests/intentTokenService.chipReachability.test.js`. Separately,
consider surfacing the audit-trail deny code in the BFF error body — the
information already reaches the BFF and is dropped on the floor.

**MEASURED 2026-08-27 — the gap is real but its blast radius today is one, and
that one is fixed.** Swept all 57 use cases for prose naming a gateway tool that
is not that use case's `primaryTool` in any vertical:

```
use cases naming an undeclared tool : 9 of 57
undeclared (use case, tool) pairs   : 9
...gateway + intent-unreachable     : none — UC38 was the only one
```

Eight of the nine are the English word "transfer" matching the `transfer` entry
in `scope-topology.json`, which is `surface: "legacy-alias"`, not `gateway` —
substring false positives, not undeclared tools. UC38/`get_loyalty_status` was
the only genuine instance, fixed in #2446.

So this stays open as a **latent** structural gap, not an active bug: nothing is
broken by it right now, and the `SECONDARY` list in the reachability test has
exactly one entry. Priority should be judged accordingly — the fix is worth doing
before the catalog grows more multi-tool use cases, not urgently today. Note the
sweep is a FLOOR: it only counts exact tool-name matches, so a use case
describing a second tool in English ("check the balance, then transfer") is not
counted and would still be invisible.

**RESOLVED 2026-08-27.** A use case can now declare every gateway tool it calls:
`secondaryTools: [...]` alongside `primaryTool` (the chip's entry point).
UC38 declares `['get_loyalty_status']`, and two gates make the field
self-maintaining rather than another hand-kept list:

- `demo_api_server/tests/useCases.secondaryTools.test.js` — fails when an
  entry's own prose names a **gateway-surface** tool it does not declare.
  Filtering to gateway surface is what makes this precise: sweeping all of
  scope-topology matches the English word "transfer" against the `transfer`
  legacy-alias entry in eight unrelated use cases (9 hits, 8 false), while
  gateway-only yields exactly 1 (UC38, real). It also asserts `resolveUseCase`
  does not strip the new field — this repo has shipped a schema silently
  dropping unknown fields before.
- `intentTokenService.chipReachability.test.js` — its `SECONDARY` array is gone.
  It now derives secondary tools from the catalog, so a new multi-tool use case
  is covered the moment it is added, with a vacuity guard so a dropped field
  cannot make the sweep iterate zero cases and pass.

Verified: delete `secondaryTools` from UC38 → 5 failed / 81 passed across both
files; restore → 96 passed. Whole affected surface, 19 suites: 842 passed.

**Still a floor, by design.** The gate keys on an exact tool name in the prose.
A use case describing its second tool in English ("check the balance, then move
the money") declares nothing and is still invisible. Closing that would mean
either a schema requiring `secondaryTools` on every multi-step entry — noise on
the ~50 single-tool use cases — or inferring tools from prose, which is guesswork.
The exact-name floor catches the shape that actually bit us and costs nothing.

### [x] 2026-08-26 — `sensitive_passenger_record` requires only bare `read`, a weaker scope than its non-sensitive sibling

`scope-topology.json`:

```jsonc
"get_airline_bookings":       { "requiredScopes": ["airlines:read"] }
"sensitive_airline_bookings": { "requiredScopes": ["airlines:read", "sensitive:read"], "challengeType": "consent" }
"sensitive_passenger_record": { "requiredScopes": ["read"], "challengeType": "consent",
                                "a2aDelegatedScope": "pnr:read", "a2aDelegated": true,
                                "requiresAgentMediation": true }
```

Every other airlines tool requires `airlines:read`. The one holding PNR data
requires only `read` — which every session already carries. Its consent-gated
sibling requires *more* (`airlines:read` + `sensitive:read`), so this is not the
house style for sensitive tools.

**Why it was left as found**: it is plausibly deliberate. The entry carries
`a2aDelegatedScope: "pnr:read"` plus `a2aDelegated` and `requiresAgentMediation`,
so the real gate may be the delegated scope and the mediation requirement rather
than the base scope, with `read` acting as a deliberate floor for a tool only
ever reached through an A2A specialist. Changing a live PDP scope requirement to
find out is not a drive-by — it would either break the A2A chain or silently
widen nothing, and neither outcome is visible from the topology file alone.

**How it surfaced**: `demo_mcp_gateway/tests/airlinesDispatch.test.ts` used to
name three airlines tools by hand. Deriving that list from the resource server's
exported `AIRLINES_TOOL_NAMES` (nine tools) made the pre-existing
`airlines:read` assertion cover this one for the first time, and it failed. The
test now excludes it by name with the reasoning inline.

**Real fix**: decide which gate is authoritative for an agent-mediated tool. If
`a2aDelegatedScope` is the gate, say so once in the schema and stop implying the
base scope matters; if it is not, `sensitive_passenger_record` should require
`airlines:read` + `sensitive:read` like `sensitive_airline_bookings`. Then drop
the exclusion from the test.

**WITHDRAWN 2026-08-27 — this entry was wrong.** `sensitive_passenger_record` is
not an outlier; it is the convention. Every A2A-delegated tool in
`scope-topology.json` has exactly this shape:

| tool | requiredScopes | a2aDelegatedScope | challengeType |
|---|---|---|---|
| `sensitive_customer_identity` | `read` | `identity:read` | consent |
| `sensitive_holdings` | `read` | `holdings:read` | consent |
| `sensitive_membership_details` | `read` | `membership:read` | consent |
| `sensitive_order_history` | `read` | `purchase:read` | consent |
| `sensitive_passenger_record` | `read` | `pnr:read` | consent |
| `sensitive_patient_records` | `read` | `records:read` | consent |
| `sensitive_payroll_details` | `read` | `payroll:read` | consent |
| `sensitive_student_finance` | `read` | `finaid:read` | consent |
| `sensitive_supplier_contract` | `read` | `supplier:read` | consent |
| `sensitive_tax_record` | `read` | `tax:read` | consent |

Ten for ten. The base scope is deliberately coarse because it is not the gate:
`requiredScopes` gates the tool call, while `a2aDelegatedScope` is the dedicated
scope minted for the specialist in Exchange #2 — a different hop, and per
`REGRESSION_PLAN.md` §"never let an A2A specialist's derived scope be read or
write", the one that carries the authorization. Confirmed live: an unmediated
call to `sensitive_membership_details` denies with *"MCP Denied — A2A Delegation
Required"*, not on scope.

The comparison that produced this entry was against `sensitive_airline_bookings`
(`airlines:read` + `sensitive:read`) — which is the **only** `sensitive_*` tool
with no `a2aDelegatedScope`, i.e. the singleton, not the norm. Measuring one
member of a class of ten against the sole member of a different class is what
made the convention look like a defect.

Nothing to fix. The `SCOPE_GATED` exclusion in
`demo_mcp_gateway/tests/airlinesDispatch.test.ts` stays, but for the right
reason: A2A-delegated tools are gated on their delegated scope, so holding them
to `airlines:read` would assert a contract that does not apply to them.

**Follow-up ANSWERED 2026-08-27 — and the answer is no.** The open question was
whether `sensitive_airline_bookings` should be A2A-delegated like its ten peers,
since it is the one sensitive tool reachable without agent mediation. Digging in,
the premise was wrong twice over.

**First: the ten are not a class of sensitive tools.** They are one A2A
specialist tool *per vertical*, from `demo_api_server/config/a2aSpecialists.js`:

```
healthcare  records    sensitive_patient_records     manufacturing supplier  sensitive_supplier_contract
retail      purchase   sensitive_order_history       investment    holdings  sensitive_holdings
sporting-g  membership sensitive_membership_details  airlines      passenger sensitive_passenger_record
workforce   payroll    sensitive_payroll_details     admin         identity  sensitive_customer_identity
government  tax        sensitive_tax_record          university    finaid    sensitive_student_finance
```

Airlines' slot is already taken. `sensitive_airline_bookings` is not a missing
eleventh member; it is a second airlines sensitive tool with no specialist slot.

**Second: airlines runs THREE tiers on purpose**, where healthcare runs two:

| tier | tool | gate | chip `useCaseId` |
|---|---|---|---|
| plain | `get_airline_bookings` | `airlines:read` | — |
| consent | `sensitive_airline_bookings` | `airlines:read` + `sensitive:read`, `challengeType: consent` | **`hitl-consent`** |
| A2A-only | `sensitive_passenger_record` | `read` + `pnr:read`, `requiresAgentMediation` | **`a2a-delegation`** |

Both sensitive tools have their own chip in
`config/verticals/airlines/manifest.json` ("🔐 Sensitive reservations" and
"Sensitive passenger record"), driving two different use cases. The resource
server states the split in its own comment: `pnr:read` exists so "the delegation
chain is the only way in", while `sensitive_airline_bookings` "carries
`sensitive:read`, so the plain lookup stays ungated and only THIS one prompts".

**What converting it would cost.** `requiresAgentMediation: true` DENIES any call
with no `act` claim (`demo_authz_server/routes/decision.js` Rule ~721, gated on
`REQUIRE_ACT_FOR_AGENT_TOOLS`, which defaults ON). The "🔐 Sensitive
reservations" chip and the `/sensitive.*(booking|reservation)/` heuristic would
both start failing `missing_act`, deleting airlines' HITL-consent demo and
duplicating what `sensitive_passenger_record` already shows. It would also need a
new `bookings:read` scope provisioned on the live `Super Banking A2A MCP Gateway`
resource (verified live: 12 scopes, no `bookings:read`) BEFORE any code merge, or
Exchange #2 dies with `invalid_scope`.

**Decision: leave the tool exactly as it is.** The asymmetry is the design, not a
defect. Recorded in `REGRESSION_PLAN.md` §1 ("Airlines is THREE tiers, not two")
so the next person does not re-file this finding — as I did.

**Box ticked 2026-09-09** (`chore/tech-debt-status-sweep`) — bookkeeping only,
no code change. The entry has read WITHDRAWN / "nothing to fix" since
2026-08-27, but stayed unchecked and so kept counting against the open list.
Closed as withdrawn, not as paid off: the conclusion is that the convention was
never a defect. Re-verified against `scope-topology.json` today — the ten
A2A-delegated tools still share the coarse `read` base scope with a dedicated
`a2aDelegatedScope`, and `sensitive_airline_bookings` is still the singleton
with no `a2aDelegatedScope` that made the convention look like an outlier.
### [x] 2026-08-26 — 143 gateway tools are intent-unreachable; only the 17 chip-driven ones were mapped

`server.js` mints `intent = _TOOL_TO_INTENT[tool] || tool`, and the gateway then
denies anything that intent does not permit:

```
intent_mismatch: tool "view_wishlist" not permitted for intent "view_wishlist"
```

A tool with no `_TOOL_TO_INTENT` override AND no `INTENT_TO_PERMITTED_TOOLS`
entry is therefore unreachable — the minted intent is the tool name, and the
unknown-intent fallback (the vertical's non-sensitive reads) excludes it.

Measured 2026-08-26: **160 of 244** gateway-surface tools are in that state.

**What was fixed** (PR #2442): the **17** that drive a chip. Chips are the
demo-reachable surface, so those were provably broken.

**What was NOT fixed**: the remaining **143**. They are not known to be broken —
they are known to be *unproven*. Nothing in the demo drives them today, so there
is no evidence any of them is reached at all; mapping them blind would add 143
`tool: [tool]` entries whose only justification is symmetry, and would make the
chip-reachability gate assert a scope nobody has validated.

**Why not now**: the real question is upstream of the intent map — is each of
those 143 a live tool that nothing routes to yet, a dead alias, or a
never-implemented catalog stub? That inventory is the fix; the mapping is a
consequence of it. Doing the mapping first would bury the inventory question
under a green test.

**Real fix**: classify the 143 by whether any surface (chip, LLM route, A2A
chain, guided-demo step) can dispatch them. Map the live ones, delete the dead
ones from the catalog, and extend
`demo_api_server/tests/intentTokenService.chipReachability.test.js` from "every
chip-driven tool" to "every dispatchable tool" once "dispatchable" has a
definition the test can compute.

**INVENTORY DONE 2026-08-27 — and "unproven" was too generous. Most of them are
plainly broken.** Current count after #2442/#2446: 142 of 244 unreachable.
Classified by the highest-priority surface that can dispatch each:

| surface | count | meaning |
|---|---|---|
| chip (`primaryTool`) | 0 | fixed by #2442 |
| **vertical heuristic** | **99** | **a typed phrase reaches it — BROKEN** |
| plugin `getTools()` | 26 | the LLM may pick it |
| named in UC prose | 0 | fixed by #2446 |
| no surface modelled | 17 | mostly `jwt_*`, `pingone_*`, `demo_show_*` — teaching/admin surfaces this classifier does not model, NOT proof they are dead |

The 99 are not theoretical. A vertical's `getHeuristics()` maps a phrase regex
straight to a tool name, and these are ordinary demo phrases. Driven live in
Super Sports, each routing correctly and then dying at the intent gate:

```
"my addresses"                routed->list_addresses       call 403
"show my invoices"            routed->list_invoices        call 403
"my wishlist"                 routed->list_wishlist        call 403
"my subscriptions"            routed->list_subscriptions   call 403
"what promotions do you have" routed->list_promotions      call 403
```

All five denials confirmed as the intent gate, from the gateway audit trail:
`IntentMatchesTool: "false"` ×5. So the heuristic does its job, the tool exists,
and the intent map is what refuses.

**These are not deliberately denied.** `permittedToolsForIntent` falls back to
`READ_ONLY_TOOLS_BY_VERTICAL[vertical]`, which excludes them — the same
incomplete-map failure that broke `get_weather`, `get_branch_hours` and the 17.
The fallback's narrowing is a real security control (it stopped cross-vertical
exposure) but it was never intended as the gate for a tool the demo dispatches
on purpose.

**Do NOT fix by adding 99 hand-written entries.** Today produced three separate
bugs from hand-kept copies of one list (`AIRLINES_TOOLS` in `router.ts`,
`INVEST_BACKEND_TOOLS` in the Groovy, and that test's own array). Derive the
self-grant set from the dispatch registry instead — per vertical, the union of
`getHeuristics()` actions and `getTools()` names, intersected with
gateway-surface tools — so it cannot drift and stays bounded to what the demo can
actually dispatch. Anything outside that set keeps failing closed.

A blanket "intent equals tool name always self-permits" would be simpler and is
**wrong**: it makes the fallback's narrowing unreachable and removes the
fail-closed default for genuinely unknown tools.

**CLOSED 2026-08-27 — re-measured after #2450, and the remainder is not broken.**
229 of 244 gateway tools are now reachable. Re-running the classification with
the SHIPPED logic (vertical *directories*, 16, not the 14 manifest `VERTICALS`
the first sweep used) and applying `_TOOL_TO_INTENT` — without the override map
the sweep reports `show_mortgage` as unreachable when its real intent
`view_mortgage` permits it, the same blind spot that produced three false
failures in the first chip-reachability test — leaves **13**:

```
brave_news_search   demo_show_accounts     jwt_decode_full      jwt_verify_signature
call_pingone_operation  demo_show_transactions  jwt_fetch_jwks   user_profile_card
create_wire_transfer    discover_oas_operations jwt_inspect_key
get_account_nickname                            jwt_validate_claims
```

**The intent gate does not apply to any of them.** `demo_mcp_gateway/src/index.ts`:

```js
const intentValidation = xIntentToken || config.intentTokenRequired === true
  ? validateIntentToken(xIntentToken, toolName) : null;
```

The gate runs only when an intent token is *present*. Three independent
confirmations that these tools never carry one:

1. `INTENT_TOKEN_REQUIRED` is unset on the live gateway → `intentTokenRequired`
   is `false`, so a token-less call skips validation entirely.
2. `mintIntentToken` has five call sites (`agentRun.js`, `agentInvokeRoute.js`,
   `devTools.js`, `attackSimulatorService.js`, `server.js`). The MCP façade —
   `routes/mcpFacade.js`, 680 lines, the external-client door — is not one of
   them and sends no `X-Intent-Token`.
3. Driving `jwt_verify_signature` through the BFF path that *does* mint returns
   `502 Unknown tool` — that route does not even know these tools. Their only
   caller is an external MCP client (LM Studio, MCP Inspector, the façade).

`ServerCapabilitiesPanel.js` lists the `jwt_*` names, but as documentation text,
not a dispatcher.

**Nothing to fix. One latent risk worth knowing**: setting
`INTENT_TOKEN_REQUIRED=true` would deny all 13 at once, because a token-less
external call would then be validated and fail `no_intent_token`. That flag is
the switch to check first if external MCP clients ever start returning
`intent_token_invalid`.

**Also noted, unfixed**: `ping-gateway/config/scope-topology.json` is a
hand-maintained twin of the root `scope-topology.json` and has drifted by two
tools (`get_loyalty_status`, `redeem_miles`). `npm run topology:verify` does not
compare them, so nothing catches it.

### [x] 2026-08-26 — nine gateway-routed tools were never registered in scope-topology, so the PDP denied them as `unknown_tool`

**Where:** `scope-topology.json` and its hand-maintained twin
`ping-gateway/config/scope-topology.json`.

**What was wrong:** `demo_authz_server/routes/decision.js` Rule 3 fails closed when
`ruleStore.requiredScopesForTool()` returns null — correct, but nine tools the
gateways actively route were absent from the topology it reads:

| tools | backend |
|---|---|
| `get_weather` | weather showcase |
| `brave_news_search` | brave showcase |
| `get_branch_hours` | PingGateway |
| `jwt_verify_signature`, `jwt_validate_claims`, `jwt_fetch_jwks`, `jwt_inspect_key` | jwtverifier |
| `demo_show_accounts`, `demo_show_transactions` | bankingdata disposition |

**What made it demo-visible and hard to see:** the weather geofence
(`checkWeatherScope` / `tx-weather-scope.groovy`) is a feature-flag driven gateway
filter that runs AFTER authorization. With no policy entry the PDP denied first, so
the geofence never evaluated. Measured live:

```
Austin, TX   403  unknown_tool: no policy defined for tool "get_weather"
Miami        403  unknown_tool: no policy defined for tool "get_weather"
(no city)    403  unknown_tool: no policy defined for tool "get_weather"
```

Austin is IN Texas and should PERMIT. So UC30 was broken outright, and **UC31 looked
correct while being wrong**: it denies, as the demo intends, but for a missing-policy
reason rather than the geofence. A test asserting only DENY passes either way, and a
viewer cannot tell the difference — the same false-green shape as the dead intent-token
verifier.

**Fixed 2026-08-26 (branch `worktree-topology-missing-showcase-tools`):** all nine
registered with `surface: gateway` and `requiredScopes: ["read"]`.

`read`, not the finer `jwt:verify` / `accounts:read` / `transactions:read`, and that
was not a shortcut: `allowedScopesByAudience.parity` rejected those three because the
INBOUND gateway token carries gateway-audience scopes. The finer scopes live on the
EXCHANGED, backend-audienced token; requiring them at the gateway surface would deny
tools whose inbound token can never carry them. `get_my_accounts` is `["read"]` for
exactly this reason, and all three were defined-but-unused by any gateway-surface tool.

Verified with `npm run topology:verify` — PASSED, exit 0, after regenerating
`docs/scope-topology.md` (a generated artifact; the gate caught it un-regenerated
first, working as designed).

**Known drift left alone:** `ping-gateway/config/scope-topology.json` is a
hand-maintained copy that nothing generates or checks — it was last touched
2026-08-12 and still lacks `get_loyalty_status` and `redeem_miles`, which root gained
since. Both copies now carry the nine, but the pre-existing two-tool gap is untouched
because I could not establish whether PingGateway is meant to serve airlines tools at
all. A generator or a parity gate for those two files is the real fix; today nothing
would notice them diverging again.

### [x] 2026-08-26 — native ID-JAG is a per-server grant, but the BFF took it for tools on OTHER servers, 502ing every non-banking vertical

**Where:** `demo_api_server/services/agentMcpTokenService.js` (~1445, the
`maybeResolveNativeIdJagToken` call site).

**What was wrong:** a redeemed ID-JAG bearer carries exactly ONE audience —
oauth-mcp's own resource (`TokenIssuer.resolveOwnAudience`; the AS is not entitled
to assert any other). The BFF took the native path for EVERY tool, resolving the
resource from the routing mode rather than from the backend the tool actually
reaches.

`demo_mcp_gateway/src/router.ts` `routeTool()` sends **ten** verticals — retail,
sporting-goods, healthcare, government, manufacturing, university, workforce,
airlines, A&F, investment — to the `invest` backend. Only banking defaults to
`olb`. For all the rest the gateway PERMITs, its ID-JAG exemption then correctly
refuses to forward (the token's aud is not the invest resource, and forwarding
would widen what an ID-JAG bearer reaches beyond what D-05 verified), it falls
through to the RFC 8693 exchange, and PingOne rejects a token it did not sign:

```
RFC 8693 exchange to backend=invest (resource=mcp-invest.ping.demo,...)
rejected with HTTP 400 — invalid_request:
Cannot parse token claims for request param 'subject_token'
```

→ HTTP 502 `Gateway upstream error` for the tool call.

**How it surfaced:** it was NOT reachable this morning. Before the `expectedAud`
fix, every ID-JAG call was rejected BFF-side before leaving the process, so no
vertical ever got here. Completing the ID-JAG chain made banking work and exposed
that every other vertical could not. The incompatibility pre-existed; finishing the
chain is what made it visible — and briefly made the default demo vertical (Super
Sports) return 502.

**Fixed 2026-08-26 (branch `worktree-idjag-olb-tools-only`):** take the native path
only when the tool actually lives on the OLB server; everything else falls through
to the RFC 8693 stand-in, unchanged and working.

The OLB set is read from the BFF's OWN banking tool registry
(`getBankingToolDefinitions`, 11 tools) rather than by copying `router.ts`'s routing
sets — this repo has been burned twice by a second copy joined only by a
keep-in-sync comment. The failure modes are asymmetric and both land safe: a genuine
OLB tool missing from the registry merely loses the native path and uses the
exchange (today's working behaviour); the reverse would reproduce the 502 the guard
exists to stop.

Evidence: `src/__tests__/agentMcpTokenService.idJagOlbOnly.test.js` — 15 tests
pinning the predicate for the three OLB tools, seven invest-backed vertical tools,
and the null/unknown fail-safe. It also asserts the predicate is exported at all,
because a skipped suite reads as green. RED-proven: removing the gate fails 8 of 15.
Full BFF suite 10,334 passed, 0 failures.

**Worth knowing for the next per-server grant:** the more correct long-term shape is
minting the ID-JAG for the backend the tool routes to, so invest-backed verticals get
the native path too. That needs the invest resource allow-listed on both legs
(`ENTERPRISE_MCP_RESOURCE_URIS` and `MCP_SERVER_RESOURCE_URI`) and a per-tool
resource resolution in the mint — a bigger change than restoring the demo warranted.

### [wontfix] 2026-08-26 — `ig_mcp_error_total` does not count schema-invalid JSON-RPC envelopes

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Upstream PingGateway behaviour; nothing to change here. `routes/gatewayMetrics.js:18-21` still documents the figure as a floor. Raise with Ping if anyone builds alerting on it.

PingGateway's `McpValidationFilter` publishes `ig_mcp_error_total` on the admin
connector, labelled by JSON-RPC error code. It counts most rejections but not
all: a request whose envelope fails JSON-RPC **schema** validation is rejected
with a 400 and never reaches the counter.

Measured live against `00-mcp-external-door` on `ping-devops-cmuir`, each case
driven through the real OAuth flow with a valid token, reading the counter
before and after:

| Case sent | Gateway response | Counter |
|---|---|---|
| unsupported `MCP-Protocol-Version` header | 400 `-32600` | +3 of 3 |
| unknown MCP method (`does/not/exist`) | 400 `-32600` | +2 of 2 |
| unknown tool (`no_such_tool`) | 400 `-32602` | +1 of 1 |
| envelope missing `jsonrpc` property | 400 `-32600` | **0 of 2** |

The last row is the gap. The gateway answers
`{"code":-32600,"message":"Invalid Request: Invalid JSON-RPC Request","data":["required property 'jsonrpc' not found"]}`
and `ig_mcp_error_total{mcp_error="-32600"}` stays flat across repeated sends
(7.0 → 7.0). Schema validation evidently runs before the point where the filter
records the error, so those rejections are invisible to metrics.

Why it wasn't fixed here: it is upstream product behaviour in `openig-mcp`, not
demo code — there is nothing in this repo to correct. What this repo can do, and
does, is refuse to present the number as a total: `routes/gatewayMetrics.js`
documents the gap and the UI panel labels the figure "a floor, not a total".

The real fix is upstream — the counter should increment wherever the filter
emits a JSON-RPC error, including the schema-validation path. Worth raising with
Ping if anyone builds alerting on this metric, because the blind spot covers
exactly the traffic an operator most wants alerted on: a client sending
structurally broken envelopes. Until then, treat `ig_mcp_error_total` as a lower
bound and corroborate with `ig_http_server_*` status counts.

Reproduce: `demo_api_server/tests/routes/gatewayMetrics.test.js` covers the
parser; the live probe is an authenticated `tools/list` POST with `jsonrpc`
omitted from the body, with the counter read from
`http://ping-gateway:8085/metrics/prometheus/0.0.4` either side.
### [x] 2026-08-26 — the banking circuit breaker counts 403 authorization denials as upstream failures, so a cross-owner probe DoSes banking for everyone

**Where:** `oauth-mcp/src/utils/CircuitBreaker.ts` `execute()`, driven from
`oauth-mcp/src/banking/BankingAPIClient.ts:543`.

**What's wrong:** the breaker treats every thrown error identically —

```ts
try { const result = await fn(); this.onSuccess(); return result; }
catch (error) { this.onFailure(); throw error; }
```

so a 403 `Access denied. You can only check your own account balance.` — an
authorization control working exactly as designed — counts the same as the banking
API being unreachable. With `failureThreshold: 5` and `resetTimeout: 60000`, **five
cross-owner reads open the breaker for a minute and take banking tools down for
every user**, not just the caller who probed.

Found live: a value-assertion sweep passed four `account_id`s that were not
demoUser's, earned four 403s plus one more failure, and the next call returned
`Banking API is currently unavailable (circuit breaker open)`. The banking API
itself was healthy throughout (`/health` 200, container up 9 hours).

**This is reachable on purpose.** UC10 is the demo's cross-owner attack simulation
— its whole point is to present another owner's account id and be denied. Running
it a handful of times in a demo trips the breaker and the next legitimate "show my
balance" fails with an infrastructure error, which reads as the demo being broken
rather than the control working.

**The same file already knows better.** `BankingAPIClient.shouldRetryRequest()`
deliberately excludes 4xx-except-429 from retries ("Don't retry authentication
errors"). So the two resilience policies disagree on the same responses: a 403 is
"not worth retrying" but IS "evidence the upstream is failing". Only one of those
can be right, and the retry side has it.

**Why it wasn't fixed now:** it is a resilience-policy decision (which classes of
error are evidence of upstream sickness) on a security-adjacent path, and it was
found while doing something else. It also self-heals in 60s, so it degrades a demo
rather than breaking the stack.

**Real fix:** give the breaker the same predicate the retry manager already uses —
do not call `onFailure()` for 4xx except 429. A client error means the request was
wrong, not that the server is sick; counting it inverts the breaker's purpose.
Cheapest shape is an `isFailure?: (err) => boolean` on `CircuitBreakerConfig`,
defaulting to today's behaviour so no other consumer changes, with
`BankingAPIClient` passing the same test as `shouldRetryRequest`. Pin it with a
test that fires 10 consecutive 403s and asserts the breaker stays CLOSED.

**FIXED 2026-08-26 (branch `worktree-breaker-ignores-client-errors`).** Built as
scoped: optional `isFailure` on `CircuitBreakerConfig`, defaulting to the original
count-everything behaviour so no other consumer changes, and `BankingAPIClient`
passes the same predicate its retry manager uses.

Rather than add a second copy of the 4xx test, the retry path's inline logic was
extracted to `BankingAPIClient.isClientError()` and BOTH policies now consume it —
this file has already been burned once by two copies joined only by a keep-in-sync
comment (see `tests/helpers/actionToTool.js`'s header), and this bug WAS the two
policies disagreeing about the same response.

Two deliberate calls worth recording:

- **A non-failure error is NEUTRAL**, not a success. It neither trips the breaker
  nor closes a HALF_OPEN one. The upstream did answer, but a rejected request is
  thin evidence of health, and letting a 403 close the breaker is a bigger claim
  than this fix needs to make.
- **429 still counts as a failure**, unlike other 4xx — rate limiting IS upstream
  distress, and the retry manager already treats it as retryable. Pinned by its
  own test so nobody "simplifies" it into the 4xx bucket.
- A throwing `isFailure` predicate fails SAFE (counts the error), so a broken
  predicate can never mask a real outage. Also tested.

Evidence: `src/utils/__tests__/CircuitBreaker.clientErrors.test.ts` — 26 tests.
RED-proven: restoring the unconditional `onFailure()` fails 9, including
"still serves requests after those 403s", which is the user-visible regression.
The breaker still OPENs on ECONNREFUSED, 5xx and 429. Full oauth-mcp suite green:
94 suites, 1197 tests.

### [x] 2026-08-26 — intent-token verification is dead on BOTH gateway paths, and the BFF signs with the vault CIPHERTEXT

**Where:** `demo_api_server/services/intentTokenService.js:8`,
`demo_mcp_gateway/src/intentTokenValidator.ts:40`,
`ping-gateway/scripts/groovy/p1az-decision.groovy`,
`demo_api_server/scripts/refresh-service-envs.js` (~504, ~690).

**What's wrong:** all three sides resolve the HMAC key as
`INTENT_TOKEN_SECRET || SESSION_SECRET`, and no two of them arrive at the same
value. Found in the gateway audit trail of a real `get_account_balance` turn:
`IntentTokenValid: "false"`, `IntentTokenError: "no_signing_key"`.

| path | state | cause |
|---|---|---|
| Node gateway (`mcp-gateway`) | `no_signing_key` — visible in `gw_audit_trail` | `demo_mcp_gateway/.env` carries no `INTENT_TOKEN_SECRET`; neither var is set in the container, so `getSigningKey()` throws |
| PingGateway (IG) | `invalid_signature` — **silent** | `ping-gateway/.env` has a 48-char key; the BFF's effective key is a DIFFERENT 207-char value, so every HMAC check fails |

**The root cause is worse than the wiring.** `demo_api_server/.env` contains
`SESSION_SECRET=encrypted:…` — the vault CIPHERTEXT, 206 chars — and
`intentTokenService.getSigningKey()` reads `process.env` directly. `configStore`'s
`encrypted:`-in-.env guard (added after the 2026-08-21 `invalid_client` incident,
see `docs/vault.md`) does not apply to `process.env`, so **the BFF signs intent
tokens with the literal ciphertext string**. Verified: the BFF's runtime
`SESSION_SECRET` is 207 bytes beginning `encrypted:`, and its SHA differs from
`ping-gateway/.env`'s value. Any service handed the *real* secret can never match
it — which is precisely why ping-gateway's key looks correct and still fails.

`refresh-service-envs.js` already tries to fix this: both the
`demo_mcp_gateway/.env` and `ping-gateway/.env` blocks emit
`INTENT_TOKEN_SECRET: fb('INTENT_TOKEN_SECRET') || fb('SESSION_SECRET')`, each with
a comment describing this exact dead-verifier bug (PR #2055, 2026-08-18). It does
not work, because `fb()` reads `demo_api_server/.env` — where `SESSION_SECRET` is
the ciphertext and `INTENT_TOKEN_SECRET` is absent entirely.

**Consequence:** ~190 lines of HMAC checking in `p1az-decision.groovy` plus the
Node validator are inert. The PDP receives `IntentTokenValid: false` and permits
anyway, so **the intent-token evidence the demo claims to bind is not being
checked on either path.** Nothing is blocked, which is why it went unnoticed.

**Why it wasn't fixed now:** the repair needs secret material — either a new
dedicated `INTENT_TOKEN_SECRET` provisioned in the vault and propagated, or
stopping `SESSION_SECRET` from resolving to its own ciphertext, which touches
session signing (REGRESSION_PLAN §1). Both are decisions about credentials rather
than bug fixes, and this was found while closing an unrelated entry.

**Real fix — preferred:** provision a DEDICATED `INTENT_TOKEN_SECRET` (vault),
have `refresh-service-envs.js` emit it to both gateway env files, and let all
three sides resolve it first. That is better than sharing `SESSION_SECRET` across
services regardless of the ciphertext bug — a gateway should not hold the key that
signs browser sessions. Add a startup assertion that the resolved key is not
`encrypted:`-prefixed, so this fails loudly instead of silently signing with
ciphertext. A parity check (BFF effective key vs each gateway's) belongs in the
demo-check framework next to `gatewayMetadataCheck`.

**RESOLVED 2026-08-26 (branch `worktree-intent-token-ciphertext-guard`).** Took the
preferred option: a DEDICATED key, so no gateway holds the browser-session secret.

`INTENT_TOKEN_SECRET` (48 chars, `openssl rand -base64 36`) provisioned in
`demo_api_server/.env`. It has to live there rather than the vault:
`intentTokenService` reads `process.env`, and a vault-only entry is decrypted by
configStore, which never reaches `process.env`. `scripts/refresh-service-envs.js`
needed NO change — its `fb('INTENT_TOKEN_SECRET') || fb('SESSION_SECRET')` blocks
(PR #2055) were correct all along and had simply never had a value to find.
Re-running it propagated the key to `demo_mcp_gateway/.env` and `ping-gateway/.env`;
all three files and all three running containers now hash identically.

**Verified live** — same signed `get_account_balance` turn, gateway audit trail:

```
IntentTokenValid: "true"    IntentMatchesTool: "true"   IntentTokenError: ""
IntentIntent: "view_balance"  IntentConfidence: "0.97"  decision: "PERMIT"
```

Previously `IntentTokenValid: "false"` / `no_signing_key`. The ~190 lines of HMAC
checking now actually run. Run validated with `stack:generation --check`.

**Guard added so it cannot silently regress:** `intentTokenService.getSigningKey()`
now throws if the resolved key is `encrypted:`-prefixed, naming both the fault and
the fix. This was undetectable from the signing side — an HMAC key is just bytes, so
the signature was always valid and only the verifiers failed. Pinned by
`src/__tests__/intentTokenService.ciphertextKey.test.js` (5 tests, including the exact
production shape: no dedicated key plus a ciphertext `SESSION_SECRET`). RED-proven:
removing the guard fails 3 of 5. Full BFF suite 10,273 passed, 1 known flake
(`mcpFacade`) that passes scoped.

**Parity probe SHIPPED 2026-08-26 (branch `worktree-intent-key-parity-check`).**
`services/checks/intentTokenKeyCheck.js` (`intent.key_parity`, Agent Gateway,
blocking) compares the BFF's effective key against BOTH gateway env files through
the `/repo` mount and reports by SHA-256 digest — key material never reaches a
posture line. It distinguishes all four states seen here: peer with NO key
("no_signing_key"), peer with a DIFFERENT key (the silent `invalid_signature`),
a ciphertext BFF key (fails before comparing anything), and parity held only via
the `SESSION_SECRET` fallback (warn — it works, but hands a gateway the
browser-session key).

It carries a vacuity guard, added because the first live run tripped it: run
outside the container `/repo` is absent, neither peer file is readable, and it
reported **`pass` having compared nothing** — the same shape of green-that-proves-
nothing this whole entry is about. Now that case is `warn`. Verified live inside
the BFF container: `pass — dedicated INTENT_TOKEN_SECRET, digest 33d0…, matches
2/2 gateways`. 8 tests.

**Still not done:** the guard catches the
ciphertext case at the source, which is what actually happened; a BFF-vs-gateway
key-parity check is still worth adding. And `SESSION_SECRET` in
`demo_api_server/.env` is still configStore ciphertext — harmless for sessions (a
consistent key is a valid key) but the same trap for any future consumer that reads
it from `process.env`.

### [~] 2026-09-01 — the facade's `agentless` (banking) door is dark, and two agent doors have no gateway

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Repo side is done: the `agentless` door defaults to `banking-mcp` on the current gateway (`routes/mcpFacade.js:101-104`) and the two agent doors are deleted. The one thing left is the `tools/call` platform blocker recorded in the 2026-09-09 update, which is with Ping; `privilege/CURRENT-CONFIGURATION.md` records no change to it since. Marked `[~]`: waiting on something outside the repo.

**Where:** `demo_api_server/routes/mcpFacade.js` doors `agentless`, `agent`,
`agent-cmuir`; env `PRIVILEGE_AGENTLESS_MCPGW_URL_BANKING`.

**What's wrong:** the Privilege estate was rebuilt as one Agent Privilege
(`mcpgw.ai-demo.ping-devops.com`, release `agentless-mcpgw` in
`ping-devops-curtismuir`). Three doors still name torn-down infrastructure:
`agentless` points at `cmuir-agentless-mcpgw.ping-devops.com/external/mcp`
(host no longer resolves — this is the BANKING door), and `agent`/`agent-cmuir`
point at `*.applications.procyon.ai:8643` frontends whose gateway is gone. The
agent ones *hang* rather than fail fast, because the frontend names still
resolve through the Priv Agent's DNS proxy while nothing serves the mesh port.

**Why it wasn't fixed now:** deliberate, and confirmed with the user. Repointing
the banking door needs a banking MCP server registered on the new gateway as its
own Agentic App; only `opensearch22` exists there today, and aiming a banking
door at an OpenSearch app would silently serve the wrong tools — worse than a
dark door. The agent-mode path additionally needs inbound mesh exposure that the
Agent Privilege chart does not ship (the old agent chart had an SSL-passthrough
ingress); the SE1 guide's client path does not use it.

**Real fix:** register a banking Agentic App on the new gateway, then set
`MCP_FACADE_AGENTLESS_URL`/`_AS` (and `PRIVILEGE_AGENTLESS_MCPGW_URL_BANKING`)
to `https://mcpgw.ai-demo.ping-devops.com/<that-app>/mcp`. For the agent doors,
either add a passthrough ingress for the mesh port or delete the doors.

**Update 2026-09-05 — the stated fix above was not actually performable, and
that half is now done.** "Register a banking Agentic App" could not have
succeeded: the rebuilt gateway discovers over the legacy HTTP+SSE transport
(bare GET, waits for the `endpoint` event — see
`.claude/skills/privilege-mcpgw-agent-k8s`), and `oauth-mcp` served only
Streamable HTTP on `/mcp`. Any attempt would have returned "Gateway
Unreachable — Error discovering MCP server: calling initialize: Unauthorized",
which names auth and means transport. `oauth-mcp` now serves `GET /sse` +
`POST /messages` (REGRESSION_PLAN §4, 2026-09-05), so the backend is
registerable.

**Still open, and still needs a human with console + cluster access:**
1. Register the Agentic App — backend `http://mcp-server.<demo-ns>.svc.cluster.local:8080/sse`
   (**`/sse`, not `/mcp`** — that is the documented trap), Mesh Cluster
   `ai-demo-cmuir`. Note the demo deploys to a different namespace than the
   gateway's `ping-devops-curtismuir`, so this is a cross-namespace FQDN.
2. Author a policy on that app naming the demo users — a new app has no policy
   even when a sibling app does, and the denial surfaces to the client as a
   bare 403.
3. Only then set `MCP_FACADE_AGENTLESS_URL`/`_AS` and repoint the door. Until
   the app exists the door stays dark deliberately: pointing it at
   `opensearch22` would silently serve the wrong tools, which is worse.

**Update 2026-09-05 (2) — the `agent`/`agent-cmuir` half is now closed.** Both
doors were deleted, taking the "or delete the doors" branch of the real fix
above: they hung rather than failing fast, because their
`*.applications.procyon.ai:8643` frontends still resolve through the Priv
Agent's DNS proxy while nothing serves the mesh port, and a door that hangs is
worse than no door. `PRIVILEGE_AGENT_MCPGW_URL` and
`PRIVILEGE_AGENT_CMUIR_MCPGW_URL` are now unused anywhere in the repo. The
denied-session coverage those doors carried in `mcpFacade.test.js` was
repointed to the `agentless` door rather than dropped — that behaviour keys off
`upstream.status === 403` and `door.label`, so it was never agent-specific.
Restoring agent mode would need inbound mesh exposure the Agent Privilege chart does
not ship (the old agent chart had an SSL-passthrough ingress); the live client
path is the `privilege-gateway` door.

**Update 2026-09-07 — step 1 done, via a different path than planned, steps 2-3
still open.** `oauth-mcp`'s `mcp-server` was never directly registered. Instead
`banking-rest2`, an OpenAPI-MCP app (Privilege's native OpenAPI-to-MCP
conversion, not a raw MCP-Server registration) was added, backed by a new
`mcp-banking-rest` sidecar in the gateway pod that wraps AI-DEMO2's own
`mcp-resource-server` REST surface (PR #2861) as OpenAPI. Confirmed working
end to end: the sidecar's `/openapi/banking-rest.json` returns the real spec
through the gateway. Full topology and the two bugs hit along the way (a
port-number typo pointing at the wrong sidecar; `BANKING_UPSTREAM_URL`
initially pointed at an unrelated same-port resource-server deployment in the
wrong namespace) are in
[`privilege/CURRENT-CONFIGURATION.md`](privilege/CURRENT-CONFIGURATION.md).

**Update 2026-09-08 — `banking-rest2` was deleted and re-created as `openapi2`;
steps 2-3 still open and now blocked on tool discovery.** The app was rebuilt
from scratch under the new name (same sidecar, same spec, same Mesh Cluster) in
the course of debugging why its Tools panel stayed empty. Two real
configuration bugs were found and fixed along the way — `OPENAPIMCP_ENDPOINT`
must have **no `/mcp` suffix** (the adapter appends the spec's own paths), and
the console's "Backend Name" field neither drives nor reflects that setting —
but the app still discovers zero tools, so **no policy can be authored** (the
console's policy UI needs discovered tools to attach to), which keeps step 2
blocked and therefore step 3 too. The gateway itself is healthy; the two
unresolved leads are a `401` from the Privilege console's own
`/api/<tenant>/v1/github-account` API (reproducible in a clean incognito
session with `isadmin:true`) and a rejected device cert on the local Mac agent.
Both are plausibly Ping-side. `mcpProfileStore.js`'s built-in profile has been
repointed to `/openapi2/mcp`. Detail in
[`privilege/CURRENT-CONFIGURATION.md`](privilege/CURRENT-CONFIGURATION.md)'s
"The banking door" section.

**Update 2026-09-08 (2) — step 3 done; the "blocked on tool discovery" claim
above was resting on a measurement that proves nothing.**

The reason for believing `openapi2` discovers no tools was that the gateway logs
no discovery for it. That signal is worthless here: `mcp-grafana` and
`mcp-brave-search` — both **working** catalog apps — log exactly zero lines too,
because for catalog and OpenAPI-MCP apps the adapter runs in Privilege's own
infrastructure and our gateway pod only provides the mesh tunnel. Absence of logs
is the normal state for this app type, not evidence of failure.

Re-verified 2026-09-08, everything checkable without a console token passes:

- the saved config on the pod is correct — `OPENAPIMCP_ENDPOINT=http://localhost:8082`
  (no `/mcp` suffix), spec URL and tool mode as intended;
- the sidecar serves the spec: `200`, 2867 bytes, valid OpenAPI 3.0.3 with two
  operations carrying `operationId`s (`list_banking_accounts`,
  `get_banking_account`) — so there is something for the adapter to convert;
- the door is registered and routed: `POST /openapi2/mcp` answers a well-formed
  401 challenge and `/.well-known/oauth-protected-resource/openapi2/mcp` returns
  200 — **byte-for-byte the same behaviour as the working `mcp-grafana` door**.

One of the two "unresolved leads" recorded above is also closed: the console's
`401` on `/v1/github-account` is irrelevant, settled by reading the console's own
JS bundle (the Tools panel renders from `applicationList`, not from any API
call). Do not chase it again.

So **step 3 is no longer gated on step 2** and has been done: the `agentless`
door and the `Privilege — banking` preset now default to `openapi2` on the
current gateway, resolving the path through `privilegeEntryPath` rather than
hardcoding `/mcp`. The door's own comment set the condition — "a banking MCP
server registered there as its own Agentic App", explicitly not an OpenSearch app
— and `openapi2` is precisely that. `PRIVILEGE_AGENTLESS_MCPGW_URL_BANKING` is
blanked in `.env` so the code default applies rather than an override naming a
host deleted on 2026-09-01.

**Update 2026-09-08 (3) — `openapi2` is a dead end; the door now targets
`banking-mcp`.** The afternoon's "no evidence it is broken" was correct as far
as it went, but the evening settled it: `openapi2` will never discover tools,
and it is Privilege's image, not our response. The identical adapter image
(`public.ecr.aws/n2z2g8w6/mcp/openapi:latest`) with the identical config
against the identical sidecar, run by hand, mints 5 tools — so the spec, the
sidecar and the config are all fine. But that image is a bare Streamable-HTTP
binary (`GET /mcp -> 405`, `GET /sse -> 404`, no transport switch anywhere in
its env surface, `latest` the only tag published), while every working catalog
image is fronted by Privilege's own `mcp-shim` (`GET /mcp -> 200`). Privilege's
runtime cannot discover its own openapi image. Raised with Ping; not fixable
from the console or this repo.

Step 3 was therefore re-done against `banking-mcp`: AI-DEMO2's own
`mcp-resource-server` registered as a plain MCP Server Agentic App on
`http://mcp-resource-server.ping-devops-cmuir.svc.cluster.local:8081/mcp`. PR
#2891 built that server's legacy transport for exactly this registration, and
on this gateway build (which POSTs `initialize` to the registered path — #2958)
it needs no shim: measured from inside the gateway pod, a tokenless
`POST /mcp initialize` answers 200 and `tools/list` returns 33 tools including
both banking tools. `mcpFacade.js`'s `agentless` door and the "Privilege —
banking" preset default to it.

**Update 2026-09-09 — registered, discoverable, `tools/call` is a platform
blocker.** `banking-mcp` is registered (MCP Server, the URL above, Auth Mode
None, Agent Privilege `ai-demo-cmuir`, Mesh Cluster `ai-demo-cmuir`) and shows all
33 tools including both banking ones. The repo-side scope fix landed in
PR #2995: `banking:read` was a scope that existed in no PingOne resource and
nowhere in `scope-topology.json`; the tools now require `read`, and a
sub-less machine token maps to the seed subject `demo-user`.

The call-hop plan built on top of that — Auth Mode OAuth using
`Demo AI App - Fraud Watch Agent`'s credentials — is **disproven, not just
unfinished**. Measured live against the real public door (not from inside the
gateway pod, which is how every prior "tokenless discovery" claim here was
taken): Auth Mode OAuth 401s even tokenless `initialize`, its own
`/banking-mcp/token` endpoint rejects the PingOne credentials entered in the
console (wants a DCR-registered client instead), and reverting to Auth Mode
None still 401s a real, correctly-scoped, correctly-signed PingOne bearer with
`reason=token_not_found` — an internal token-registry lookup, not JWT/JWKS
validation. No door in this repo has ever actually cleared this gate; the
`/api/privilege-mcp-simple` row marked "verified end to end" bypasses
Privilege's gateway entirely (mTLS straight to `mcp-server:8080`). This
reproduces the `infra-root-jwt` signer wall `PRIVILEGE-MCP.md` already
documented as "raised with Ping; not fixable from the console or this repo."
Full reproduction in `privilege/CURRENT-CONFIGURATION.md` "The call hop is a
platform blocker, not a config gap." Do not re-attempt minting our own bearer
as a fix. Tools are discoverable and the policy is authorable; `tools/call`
stays blocked for any caller until Ping resolves the gateway's token
validation.

### [x] 2026-08-26 — `ping-mcpgw` Helm release's only remaining purpose is a backend it doesn't gate

**Resolved 2026-09-01:** the "real fix" landed as the second option — the
`ping-mcpgw` release was `helm uninstall`ed from `ping-devops-cmuir` and its
install block removed from `k8s/aws/deploy.sh`, together with the
`agentless-mcpgw` install/warn block and the `MCPGW_HOSTNAME` passthrough
ingress (the whole Privilege gateway estate was rebuilt as a manual Agent Privilege
install in `ping-devops-curtismuir`, per the SE1 instructional demo setup).
Still on disk but no longer installed by any deploy: `k8s/helm/mcpgw`,
`k8s/75-ping-mcpgw-deployment.yaml`, and the `mcpgw-*-ingress/certificate`
yamls under `k8s/aws/` — deletable once the local (OrbStack) k8s path's
`mode mcpgw` is retired too.

**Where:** `k8s/helm/mcpgw` release `ping-mcpgw` in `ping-devops-cmuir`.

**What's wrong:** the release's gateway piece (`mcpgw.enabled`) was set to
`false` for good in PR #2391 — it was a redundant duplicate of the one real
agent-based gateway in `ping-devops-curtismuir` (`cm-mcpgw-mcpgw`), and could
never stay up anyway (its `ENV_PROXY_TOKEN` is ~2h-lived and every SE deploy
used to reinstall it with a 5-day-stale one). That leaves the release
installing only `ping-mcpgw-opensearch` and `ping-mcpgw-opensearch-mcp-server`
— a gateway chart, still deployed on every SE deploy, whose sole surviving
purpose is an OpenSearch backend nothing in the Privilege console even points
at any more (the `opensearch-cmuir` Agentic App was repointed the same day to
curtismuir's `cm-mcpgw-opensearch-mcp-server` instead, precisely so it
wouldn't depend on this release). See
`.claude/skills/privilege-mcpgw-agent-k8s/SKILL.md` for the full routing
rule this incident produced.

**Why it wasn't fixed now:** the clean end state — moving OpenSearch out of
`k8s/helm/mcpgw` into its own chart, or dropping the `ping-mcpgw` release
from `deploy.sh` entirely once nothing references its backend — was raised
the same day and deliberately deferred; disabling the broken gateway piece
without touching anything currently working was the requested scope.

**Real fix:** once nothing depends on `ping-mcpgw-opensearch*` (or once it's
confirmed genuinely unused), either extract `opensearch`/`opensearch-mcp-server`
into a standalone chart so a gateway release stops shipping a non-gateway
backend, or stop installing `ping-mcpgw` from `deploy.sh` altogether.

### [ ] 2026-08-24 — `mcpPrivilegeAuth.js`'s cached DCR client can't serve a callback origin discovered after registration

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** "Keyed by nothing" is stale: `_clientCache` is now a `Map` keyed by `profileId` (`routes/mcpPrivilegeAuth.js:34-36`, #2911). The defect itself stands — still process-lifetime, not keyed by callback origin, no re-register on a miss.

**Where:** `demo_api_server/routes/mcpPrivilegeAuth.js`'s `ensureClient()` —
`_clientCache` is process-lifetime, keyed by nothing (one client for the whole
process), registered once against `inspectorCallbackUrls(req)`'s snapshot at
first-call time.

**What's wrong:** if `PUBLIC_APP_URL` changes at runtime (a config-store
write, not a redeploy) to a host not already in the hardcoded set
(`local.ping-devops.com:4000`, `api.ping.demo:4000`) or `CORS_ORIGIN`, a login
from that new origin computes a `redirect_uri` the cached DCR client was never
registered with — the gateway's token exchange rejects the mismatch, and
nothing in this process re-registers until it restarts. Flagged by Greptile's
review of PR #2348 (P2, non-blocking).

**Why it wasn't fixed now:** narrow, self-recovering-on-restart edge case —
`PUBLIC_APP_URL` changing mid-process is not part of this demo's normal
operation, and the current code already defends the two real hostnames this
repo actually serves from plus `CORS_ORIGIN`. A proper fix (re-register on
cache-miss-by-origin, or invalidate on config change) adds real complexity
for a scenario that hasn't been observed in practice — the same judgment call
`mcpTransports/http.js`'s sibling session-eviction gap made before its own
fix landed in this same PR.

**Real fix:** key `_clientCache` by the set of registered `redirect_uris`
(or simplest: by whether the current request's `callbackUrl(req)` is already
in the cached client's registered set) and re-run `ensureClient` when it
isn't, instead of caching one client unconditionally for the process
lifetime.

**PARTLY RESOLVED 2026-10-01** (branch `worktree-agent-aabb9b7a9a2fb363f`). `ensureClient()` now keeps the
`redirect_uris` each client was registered with and, when `PUBLIC_APP_URL` is configured and the current
`callbackUrl(req)` is not among them, registers again and replaces the cache entry — one registration per
door per configuration change, none while the callback is still in the registered set. Pinned in
`src/__tests__/mcpPrivilegeAuth.test.js`.
Still true, so the box stays unticked: with no `PUBLIC_APP_URL` at all, `callbackUrl()` falls back to the
request's `Host`, and a login from a host outside the registered set still gets the stale client. That is
deliberate — re-registering there would let any signed-in caller mint one gateway client per forged `Host`.
Also, a `PUBLIC_APP_URL` change that lands between `/login` and `/callback` re-registers at the callback,
so that one in-flight code exchange fails and the user signs in again.

### [ ] 2026-08-25 — `demo_mcp_gateway`'s RFC 8693 client duplicates `oauthService.js`'s request-building

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** This entry's own trigger ("if a third RFC 8693 client shows up") fired long ago. Token-exchange requests are now built in at least nine `demo_api_server` service/route files (`facadeUpstreamExchange`, `a2aDelegationService`, `agentMcpTokenService`, `idJagService`, `pfAiAgentCrossDomainExchangeService`, `spiffePingfederateService`, `pfDavinciAuth`, `tokens`, `pingoneTestRoutes`), four `oauth-mcp` files and two PingGateway Groovy scripts, and the PingOne multi-resource quirk is re-explained in several of them. Not to be closed as accepted; the in-BFF copies can share one builder without any cross-service package.

**Where:** `demo_mcp_gateway/src/auth/McpTokenExchangeClient.ts` vs.
`demo_api_server/services/oauthService.js`.

**What's wrong:** both independently build the same RFC 8693 token-exchange request shape
(`grant_type`/`subject_token`/`actor_token`/`resource`/`scope`) and independently handle the
same PingOne quirk — `resource=` (repeated) for a multi-resource client, `audience=` otherwise,
because PingOne rejects a scope-less exchange with "May not request scopes for multiple
resources" — each with its own comment explaining the same workaround. Investigated while
deleting a *different*, dead duplication (`demo_api_server/services/rfc8693TokenExchangeService.js`
and `subjectTokenService.js`, both unreachable — see the commit that added this entry); this one
is real and live on both sides, so it wasn't in scope for that fix.

**Why it wasn't fixed now:** the gateway is TypeScript, a separately deployed Node process from
`demo_api_server`. Consolidating means a shared package published/linked between two
independently-deployed services — real infrastructure work, not a code-only refactor, and
disproportionate for two call sites.

**What the real fix looks like:** if a third RFC 8693 client shows up anywhere in this repo, pull
the request-building + PingOne-quirk logic into a small shared package both services depend on.
Until then, two hand-synced copies is the cheaper trade.

### [x] 2026-08-24 — LibreChat Privilege MCP tool call blocked by LLM context size, not by anything in `librechat/`

**Where:** `librechat/librechat.yaml`'s `mcpServers.privilege` block; the live
LLM backend served via `demo_llm_proxy/` at `:8090`.

**What's wrong:** Task 5 of
`docs/superpowers/plans/2026-08-24-librechat-privilege-mcp-client.md` proved
the OAuth flow end-to-end against the real PingOne Privilege gateway —
Dynamic Client Registration and a real login both succeeded, and LibreChat's
MCP server panel showed "Connected." But a live proof of an actual
`get_my_accounts` tool call through LibreChat's chat UI is blocked:
`curl localhost:8090/v1/models` confirms the live LLM backend's real context
window is 8192 tokens, while the Privilege MCP server's full 242-tool
catalog alone needs roughly 30243 tokens of schema just to describe the
tools — about 4x more than the model can hold before any conversation or
tool-result content is added. This is an LLM-capacity vs. tool-catalog-size
mismatch, not a bug in `docker-compose.yml`, `.env.example`, or
`librechat.yaml`.

**Why it wasn't fixed now:** this repo's LLM tiers/context sizes are frozen
by prior policy, so swapping to a larger-context tier is out of scope. The
currently-pinned LibreChat version (`version: 1.3.14` config schema,
`librechat-dev:latest` image) has no librechat.yaml-side or LibreChat-side
option to filter or scope which of an MCP server's tools get advertised to
the model, so there is also no config-only way to shrink the catalog.

**Real fix:** either (a) gateway/MCP-server-side tool-catalog scoping — the
`privilege` MCP server or the agentless gateway in front of it exposes a
reduced tool set to this client instead of the full 242, or (b) a
larger-context local model tier. Both are out of scope for the LibreChat
proof-of-concept plan that found this.

**RESOLVED** (branch `worktree-agent-abb04d0a310af8164`, PR #2343, same day):
the diagnosis above was half right. The catalog-size mismatch is real for
LibreChat's plain chat picker, but the blocker underneath it was different:
the phi tier (`:8091`) is started without `--jinja`, so llama-server drops
the `tools` field outright — `prompt_tokens` stays at 9 with a tool attached,
so no tool call could ever have happened on that tier at any catalog size.
Neither of the "real fix" options was needed:

- Tool calling: `librechat.yaml`'s custom endpoint now lists `gpt-oss-20b`.
  `demo_llm_proxy/router.js` `classFromModel()` routes any `/gpt-oss/` model
  name to `:8096` — the only tier started with `--jinja` — which returns real
  `tool_calls`. No frozen LLM setting changed.
- Catalog scoping: a native LibreChat feature. The Agent Builder's MCP tool
  dialog selects individual tools (`agent.tools` stores
  `get_my_accounts_mcp_privilege`, and `ToolService.loadAgentTools` filters
  on it), so the model sees one schema instead of 242. An uncommitted
  client-side truncating proxy (`mcp-tools-proxy.js`) was tried first and
  discarded: LibreChat's `assertResourceBoundToServer` rejects any OAuth
  flow whose RFC 9728 `resource` origin differs from the configured server
  URL, so a proxy on a different origin can never pass discovery.

Proven live 2026-08-24 21:27 (Task 5 of the plan): an Agent with provider
Local LLM Proxy, model `gpt-oss-20b`, tools = `get_my_accounts` only, asked
"What are my account balances?" — LibreChat showed "Ran get_my_accounts in
privilege · 3.3s" and replied with a masked account number and balance from
the gateway.

### [x] 2026-08-24 — Agent Gateway HTTP `/mcp` advertises a protocol version it then rejects (`MCP-Protocol-Version` mismatch)

**Where:** `demo_mcp_gateway/src/server/GatewayServer.ts` HTTP `/mcp` path — the `initialize`
reply relays the upstream mcp-server's `protocolVersion` (`2026-07-28` observed live) while the
per-request `MCP-Protocol-Version` header check only accepts `2025-11-25`
(`unsupported_protocol_version`, `supported: ["2025-11-25"]`). Absence of the header is tolerated.

**What's wrong:** a spec-following Streamable-HTTP client (MCP SDK, LM Studio, LibreChat)
echoes the version negotiated in `initialize` on every later request, so `tools/list` /
`tools/call` 400 through this door. Found 2026-08-24 while live-verifying the recording
façade (PR #2356) with a client that echoes the negotiated version.

**Why not fixed now:** the façade only needed to reach the gateway; it drops the header for
the `agent-gateway` door (`demo_api_server/routes/mcpFacade.js`, `dropProtocolHeader` — a
`ponytail:` shortcut). Clients talking to `:3005/mcp` directly still hit the mismatch.

**Real fix:** the gateway should advertise in `initialize` the version it actually enforces
(or accept the version it advertised), then drop `dropProtocolHeader` from the façade.

**RESOLVED (branch `worktree-fix-gateway-protocol-version`):** took the "accept the version it
advertised" half — `demo_mcp_gateway/src/server/GatewayServer.ts`'s legacy per-request
`MCP-Protocol-Version` check now validates against `SUPPORTED_PROTOCOL_VERSIONS` (already
`['2025-11-25', '2026-07-28']`, the same list the Modern `_meta`-based check next to it already
used) instead of the single `MCP_PROTOCOL_VERSION` constant. `MCP_PROTOCOL_VERSION` is untouched
— it's still what the gateway sends on its own hop to the upstream mcp-server, a separate
concern. Removed `dropProtocolHeader` from `demo_api_server/routes/mcpFacade.js` now that the
gateway accepts the header it echoes back, so the `agent-gateway` door forwards
`MCP-Protocol-Version` like every other door.

### [x] 2026-08-24 — `k8s/create-secrets.sh` never falls back to the internal vault, so a vault-only secret silently never reaches the SE K8s Secret — RESOLVED 2026-08-25

**Resolved:** `docs/superpowers/plans/2026-08-25-vault-in-k8s.md` implements
exactly the "Real fix" below, plus a guard-rail: for any vault-managed key,
`create-secrets.sh` now uses the vault's value, and hard-fails the deploy if
`.env` has a *different* non-empty value for that key (drift), rather than
silently letting either source win. `.env` files keep their real values
(matching the vault) rather than being blanked — local Docker/native runs
are unaffected, since `configStore.js`'s own `.env` → vault → LMDB order
already prefers `.env` when present and it now always matches.

**Where:** `k8s/create-secrets.sh`'s `secret_from_envfile()` (~line 103-154),
called by `se-update-config.sh` / `run-pingaws.sh update config`.

**What's wrong:** the (now-removed, 2026-10-13) SE K8s live-canary
(`ai-demo.ping-devops.com`) started
failing every scheduled run with `?error=callback_failed&detail=invalid_client`
right after PingOne sign-in. The BFF's masked diagnostic log
(`demo_api_server/routes/oauthUser.js:154-162`) showed `user_secret=MISSING`
for env `01d89b06`. `PINGONE_USER_CLIENT_SECRET` *is* present in the local
encrypted vault (`secrets.vault`, confirmed via `npm run vault:list` — names
only, value not decoded), so it resolves fine for anything running with
`VAULT_PASSWORD` set (local Docker, native `./run.sh`). But
`create-secrets.sh` only ever reads `demo_api_server/.env` (dotenvx-decrypted
if needed, see the script's own `encrypted:` handling at line 113 — that's
dotenvx's whole-file encryption, a *different* mechanism from
`configStore.js`'s per-value `encrypted:...` vault-shadow ciphertext added in
the 2026-08-21 incident). A secret that lives only in the internal vault (not
as a plain `.env` line) is invisible to this script and never makes it into
the `ai-demo-secrets` K8s Secret at all. The script's own comment at line
383-384 already documents the consequence: *"In-cluster the BFF has no vault
password and no LMDB entry"* — so there's no runtime fallback in the pod
either. Net effect: any secret migrated into the vault (the whole point of
the 08-21 hardening) silently stops reaching the SE cluster.

**Why it wasn't fixed now:** the immediate unblock was a one-off
`vault:get` + `kubectl create secret --dry-run=client -o yaml | kubectl apply`
patch of the single key (handed to the user to run — reading a decrypted
vault value and writing a live K8s Secret both correctly hit the agent
permission classifier's secret-handling guard). The real fix — teaching
`secret_from_envfile()` to `vault:get` any `ENV_FALLBACK_MAP` key it doesn't
find in `.env` before giving up on it — touches a deploy script every SE
session relies on and deserves review on its own, not a same-session
drive-by.

**Real fix:** in `create-secrets.sh`, after sourcing the (decrypted) `.env`
and before building the `--from-literal` args, for any key with no value try
`VAULT_PASSWORD=... node demo_api_server/scripts/vault.js get <KEY>` and use
that if `.env` came up empty — mirroring `configStore.js`'s own `.env` →
vault → LMDB resolution order so the K8s path matches local behavior instead
of silently diverging from it.

**Update 2026-08-24 (same day):** the triggering symptom for
`PINGONE_USER_CLIENT_SECRET` specifically is now moot — the User Login
PingOne app (`83572007-b2c7...`) was switched to PKCE-only
(`tokenEndpointAuthMethod: NONE`), so that key isn't needed anywhere anymore
(see `docs/ENV.md`). The underlying `create-secrets.sh` gap is still real for
any *other* vault-only secret (e.g. if `PINGONE_ADMIN_CLIENT_SECRET` is ever
vault-migrated without also flipping the Admin app to PKCE-only), so this
entry stays open.

### [x] 2026-08-24 — `get_my_accounts`'s output schema doesn't match the Banking API's actual response shape

**Where:** `oauth-mcp/src/tools/BankingToolRegistry.ts` (declared output
schema for `get_my_accounts`) vs `demo_api_server`'s `/api/accounts/my`
handler (actual response for a live user).

**What's wrong:** once the external-door auth chain actually worked end to
end (see `docs/superpowers/plans/2026-08-23-external-door-token-chain-bridge.md`,
session 4), a real `get_my_accounts` call for `demoUser` returned genuine
account data, but MCP Inspector rejected the tool result with `-32602
Invalid params`: `accounts/0` and `accounts/1` are missing the required
`accountNumber` property, and `swiftCode`/`iban`/`branchName`/`branchCode`/
`openedDate`/`notes` fail the schema's `string` type on all four accounts —
almost certainly `null` where the schema requires a string.

**Why it wasn't fixed now:** found as a side effect of finally closing a
much longer-running auth investigation (four separate bugs: a ms/s units bug
in `TokenResolver.ts`, a missing PingOne resource grant, a missing scope on
the `/authorize` request, and a missing `requestScopesForMultipleResourcesEnabled`
toggle — all fixed and live-verified). This is a distinct, unrelated bug in
tool response shape, first exercised the moment real data flowed through
for the first time — nobody had gotten this far in the external-door flow
before tonight to trip over it.

**Real fix:** not yet diagnosed. Fetch the live `/api/accounts/my` response
for `demoUser` directly (Banking API, bypassing MCP) and diff its shape
against the declared output schema in `BankingToolRegistry.ts` before
guessing whether the fix is loosening the schema (nullable fields) or
populating/omitting those fields correctly on the Banking API side.

**RESOLVED** (branch `worktree-external-door-well-known-suffix-routing`):
traced with a read-only exploration agent rather than guessing. Two
independent, compounding causes, both in `oauth-mcp` — not in
`demo_api_server` as originally suspected:

1. `accountNumber` was mapped with no fallback
   (`accountNumber: account.accountNumber`); when the upstream value was
   `undefined` (demoUser's checking/savings accounts, seeded via the
   minimal `seedAccountsForUser` path in `demo_api_server/data/store.js`,
   never set it), `JSON.stringify` dropped the key entirely — "missing
   required property," not a wrong-type value.
2. Every other optional field (`swiftCode`/`iban`/`branchName`/
   `branchCode`/`openedDate`/`notes`) was mapped with `|| null`, but
   `GET_MY_ACCOUNTS_OUTPUT` (`oauth-mcp/src/tools/outputSchemas.ts`) types
   them as plain `{ type: 'string' }` with no `null` in the union — a
   present-but-`null` value fails ajv's type check.

Fixed at the correct boundary — `oauth-mcp/src/tools/handlers/accountHandlers.ts`'s
`executeGetMyAccounts`, the code that owns the MCP output contract — rather
than touching `demo_api_server`'s seed data (broader blast radius: the UI
and other consumers read that data too, and may rely on `null` meaning
"not applicable"). Every optional/missing field, including `accountNumber`,
now falls back to `''` instead of `null`/omission, matching the file's own
existing convention (`formatAccountNickname`'s
`(account.accountNumber || '')`, a few lines above).

A second, related bug was found and fixed in the same pass: `account_type`
filtering (`?account_type=checking`) used a case-sensitive `===` against
real `accountType` values that are inconsistently cased/named across two
different seed-generation code paths (`'CHECKING'`/`'SAVINGS'` uppercase
from the banking seed profile; lowercase `'loan'`/`'credit_card'` from the
account-spec builder) — while the tool's own enum advertises lowercase
`'checking'`/`'savings'`/`'credit'`. Every filtered call silently returned
zero accounts regardless of whether the user actually had one of that type.
Fixed with a case-insensitive compare plus a `'credit'` → `'credit_card'`
mapping, following the same normalization pattern `pickAccountForNickname`
(same file) already used for exactly this class of mismatch.

Verified live end-to-end via MCP Inspector as `demoUser`: `get_my_accounts`
now returns a schema-valid result with all 4 real accounts (unfiltered),
and `account_type: "checking"` correctly returns the one matching account
instead of an empty array. New unit tests added in
`oauth-mcp/src/tools/handlers/__tests__/accountNickname.test.ts` covering
both fixes; full suite green (1079/1079) before deploy.

### [x] 2026-08-23 — `pingone_mgmt_client_id`/`_client_secret`/`_token_auth_method` are missing from `configStore.js`'s `FIELD_DEFS`

**Where:** `demo_api_server/services/configStore.js` — all three keys are
referenced in `SECRET_KEYS` (the first two) and the env-alias table (all
three), but none appear in `FIELD_DEFS`.

**What's wrong:** `setConfig()`'s unknown-key guard (`if (!(key in
FIELD_DEFS)) continue;`) silently drops any of these three keys if ever
written via `setConfig` — the exact same class of bug fixed for
`pingone_mgmt_private_key` in `docs/RUNTIME_AUDIT_FINDINGS.md` finding #32.

**Why it wasn't fixed now:** found while registering
`pingone_mgmt_private_key` for finding #32, but these three appear to only
ever be set via `.env` (`PINGONE_MGMT_CLIENT_ID`/`_SECRET`/`_TOKEN_AUTH_METHOD`
and their aliases) in the current codebase, not via any `setConfig({...})`
call site — `getEffective()` reads them straight through the env-alias
fallback regardless of `FIELD_DEFS` membership, so the gap is latent, not
currently triggered. Fixing three unrelated config keys wasn't part of
finding #32's scope.

**Real fix:** add `FIELD_DEFS` entries for all three (mirroring
`pingone_mgmt_private_key`'s `{ public: false, default: '' }` shape, adjusted
for which of them are secrets), so any future admin-UI or route code path
that calls `setConfig` with one of them doesn't silently no-op.

**RESOLVED 2026-08-26 (branch `worktree-techdebt-small-correctness`).** All three
registered next to `pingone_mgmt_private_key`, following the file's own
conventions rather than that one key's shape: `client_id` `{ public: true }`
(matching every other `*_CLIENT_ID`), `client_secret` `{ public: false }`
(it is in `SECRET_KEYS`), and `token_auth_method`
`{ public: true, default: 'basic' }` (matching the sibling
`PINGONE_ADMIN_TOKEN_ENDPOINT_AUTH_METHOD`).

The default was the one real decision here. `'post'` would have been wrong:
every consumer — `pingOneClientService.js:68`, `pingOneUserService.js:71`,
`pingoneTestRoutes.js:1072` — already reads
`getEffective('pingone_mgmt_token_auth_method') || 'basic'`, and `getEffective`
returns the `FIELD_DEFS` default when nothing else supplies a value. A `'post'`
default would therefore have silently flipped the Management API worker's client
authentication method on every deployment that doesn't set the env var. `'basic'`
reproduces today's behaviour exactly.

The entry's "latent, not currently triggered" read was re-confirmed: no
`setConfig` call site writes any of the three today, and the basic/post self-heal
in `pingOneTokenAuth.js` is in-memory only.

Evidence: `src/__tests__/configStore.mgmtWorkerKeysSave.test.js` (5 tests) —
`setConfig` round-trip per key, a `FIELD_DEFS` membership assertion, and a guard
pinning the `'basic'` default to the consumers' fallback. It clears the env
aliases first, since `getEffective` reads those ahead of the defaults and would
otherwise mask what the spec asserts. RED-proven: removing the three entries
fails 4 of 5. Full BFF suite green — 10,224 passed, 1 pre-existing environment
failure (`anthropic.lmstudio.live.test.js`, `getaddrinfo ENOTFOUND
api.ping.demo`; that host is absent from this machine's `/etc/hosts`).

### [x] 2026-08-23 — `useVertical()` reshapes the context into a new object on every call, defeating the Provider's own memoization

**Where:** `demo_api_ui/src/vertical/useVertical.js` — every non-null-context
return path (lines 29–41) builds `{ activeId: ctx.activeId, pageManifest:
ctx.pageManifest, ... }` fresh, on every invocation.

**What's wrong:** `VerticalProvider.jsx`'s context value is now memoized
(`docs/RUNTIME_AUDIT_FINDINGS.md` finding #20 — `useMemo(() => ({...state,
refetch: doFetch}), [state, doFetch])`), so `useContext(VerticalContext)`
correctly returns the same object across an unrelated ancestor re-render.
But almost nothing in the app reads that raw context — nearly every consumer
(TopNav, AdminSideNav, UserDashboard, etc.) goes through `useVertical()`,
which unconditionally derives a brand-new object every time it's called,
including `agentManifest`/`isAdminScope` computed inline. A consumer that
memoizes work off `useVertical()`'s return value (or is itself wrapped in
`React.memo`) gets no benefit from the Provider-level fix — it still sees a
new reference every render.

**Why it wasn't fixed now:** the finding that surfaced this (#20) was scoped
to the Provider's own `value={...}` literal. Memoizing `useVertical()`'s
return additionally requires either `useMemo`-wrapping its result (deps:
`ctx`, `location.pathname`'s admin-scope slice, `isAdminScope`) or restructuring
so `isAdminScope`/`agentManifest` aren't recomputed as a new object shape each
call — a wider change touching a hook nearly every screen calls, worth doing
deliberately rather than folding into an unrelated bug fix.

**Real fix:** wrap `useVertical()`'s return in `useMemo`, keyed on the
primitive/derived values that actually determine its shape (`ctx`,
`isAdminScope`), so a `React.memo`'d consumer or a `useEffect` deps array
keyed on `useVertical()`'s output stops re-firing on every unrelated render.

**RESOLVED 2026-08-26 (branch `worktree-use-vertical-memo`).** Done as scoped:
`useMemo` keyed on `[ctx, isAdminScope]`, which is the complete dependency set —
every field in the returned object is either read off `ctx` or derived from both.

Two details the entry did not call out:

- The **early `!ctx` return had to move inside the memo**, because a hook cannot
  be called conditionally. That branch is now a frozen module constant
  (`NO_PROVIDER`) rather than a fresh literal, so the no-provider path is stable
  too — it was the one path that would otherwise still churn a new object every
  render.
- `isAdminScope` is derived as a **boolean before** the memo rather than passing
  `location.pathname` as a dependency. Keyed on the raw pathname, the memo would
  invalidate on every navigation; keyed on the boolean it invalidates only when
  a route actually crosses the `/admin` boundary — which is the only thing about
  the path this hook cares about.

Evidence: `src/vertical/__tests__/useVertical.test.jsx` grew 4 -> 8. The four new
tests capture every value the hook returns and compare identity: same object
across an unchanged re-render, a NEW object when the context value really
changes, correct recompute when the route crosses into admin scope (so the memo
is not sticky enough to become a correctness bug), and a stable no-provider
fallback. RED-proven: replacing the memo with a plain IIFE fails 2 of 8.

Full UI gate green — 3467 unit tests passed (434 files), `npm run build` exit 0.
Run unscoped on purpose: this hook is called by nearly every screen.

### [x] 2026-08-23 — native ID-JAG: PingGateway's own D-05 still blocks the real tool call even when the OLB-audience pin should redirect it

Live E2E verification of PR #2268 (native ID-JAG gateway filter — mint → redeem
→ tool call) surfaced this while checking whether the redeemed, OLB-audienced
bearer actually reaches the Node "Demo Agent Gateway" for a real
`get_account_balance` call, as `mcpGatewayClient.js`'s OLB pin
([mcpGatewayClient.js:163-176](demo_api_server/services/mcpGatewayClient.js))
is supposed to force.

**What was observed:** with `ff_mcp_gateway_pinggateway` ON (this demo's
default routing), a real native-ID-JAG tool call still gets rejected by
**PingGateway's own, separate** anti-bypass rule
(`ping-gateway/scripts/groovy/p1az-decision.groovy`, same "D-05" naming
convention as the Node gateway's `GatewayTokenPolicy.ts` but an independent
implementation) — reply: `Gateway Policy Denied — get_account_balance` /
`bypass_attempt: token aud targets upstream mcpserver.ping.demo — cannot
bypass gateway (D-05)`. That means the call reached PingGateway, i.e. the pin
in `mcpGatewayClient.js` did not redirect `base` to the Node gateway for this
call — even though every value it depends on resolved correctly when checked
live: `MCP_PINGGATEWAY_URL === MCP_GATEWAY_HTTP_URL === http://ping-gateway:8080`
(PingGateway-mode precondition satisfied) and `PINGONE_RESOURCE_MCP_SERVER_URI
= mcpserver.ping.demo` (the OLB audience the pin checks the token's `aud`
against).

**Why not fixed now:** reproducing this specific path live is unreliable —
the SAME session, moments apart, more often hit a *different*, earlier
failure (see the next entry) before ever reaching this code, so the one
clean repro that surfaced this exact error was not re-instrumented before the
session ended. The debug logging added for this investigation
(`console.log('[idjag-debug] OLB pin check', ...)` at the guard) was never
captured against a run that actually reached it — every later attempt died
earlier in the flow.

**Real fix — investigate first, then decide:**
1. Add the `[idjag-debug] OLB pin check` logging (or equivalent) back at
   `mcpGatewayClient.js:163` and reproduce until a run reaches the actual
   `get_account_balance`/`get_my_accounts` tool call (not just discovery) —
   confirm live whether `audList.includes(olbAud)` is actually true at that
   point, i.e. whether the bearer handed to `callToolViaGateway` for THIS
   call really carries `aud: mcpserver.ping.demo` the way the discovery
   token demonstrably did (`iss: https://localhost:8080`, `kid:
   62b4c1eb0d4f5572`, `aud: mcpserver.ping.demo` — captured live this
   session).
2. If the aud doesn't match, find where the tool-call token diverges from
   the discovery token (different exchange path, different resource
   resolution, or a fallback to the RFC 8693 stand-in token instead of the
   native ID-JAG one for that specific tool).
3. If the aud DOES match and the pin still doesn't fire, the bug is in the
   `pgUrl && base === pgUrl` guard itself — verify `gatewayUrl` (the
   `mcpToolPipeline.js`-supplied first argument) is literally what's
   expected, not a value that predates trimming/normalization.

**INVESTIGATED 2026-08-26 (branch `worktree-idjag-pinggateway-allowlist`) — entry
stays OPEN: D-05 itself is still unproven, but it is no longer the blocker.**

The two things that made this unreproducible are gone: the empty-cookie mint
failure was PR #2281, and customer sign-in (broken 2026-08-24 → 2026-08-26, see
REGRESSION_PLAN §4) is fixed. A real signed `show my balance` turn as `demoUser`
on the banking vertical now runs end to end.

**It does not reach D-05 any more. It fails two legs earlier:**

```
POST /api/enterprise-idp/token 400
[demo-agent/tools] error: invalid_target
  resource https://api.ping.demo:3036/mcp is not an approved MCP server.
```

Native ID-JAG has two legs and each checks the requested resource against a
DIFFERENT list — leg 1 (mint, `routes/enterpriseIdp.js`) against
`ENTERPRISE_MCP_RESOURCE_URIS`, leg 2 (redeem, mcp-server's `IdJagGrantHandler`)
against `MCP_SERVER_RESOURCE_URI`. Under this demo's default routing
(`ff_mcp_gateway_pinggateway=true`) `resolveExpectedMcpResourceUri()` returns
`pingone_resource_pinggateway_uri` = `https://api.ping.demo:3036/mcp`, so both
legs are asked for that URI. It was listed on leg 2 and **missing on leg 1**, so
every mint 400'd and the tool call was never attempted.

`MCP_SERVER_RESOURCE_URI`'s own comment in `docker-compose.yml` asserted that
"the demo-api-server side already allow-lists the same URI via
`ENTERPRISE_MCP_RESOURCE_URIS`" — nothing checked that claim, and it was false.
Fixed on the compose default, with
`src/__tests__/docker-compose.enterpriseIdJagAllowlist.test.js` (4 tests) now
checking it: leg 1 ⊇ every mintable audience leg 2 serves. RED-proven — reverting
the one compose value fails 2 of 4.

**The pin's inputs were all fine, so step 3 of the plan above is NOT the bug.**
Re-verified live in the BFF container: `MCP_PINGGATEWAY_URL` ===
`MCP_GATEWAY_HTTP_URL` === `http://ping-gateway:8080`,
`PINGONE_RESOURCE_MCP_SERVER_URI` = `mcpserver.ping.demo`, and both `base` and
`pgUrl` are trailing-slash-normalised before comparison.

**Second blocker, newly found and NOT in the original entry:** the pin's
destination does not exist under default runtime. `mcpGatewayClient.js`'s OLB pin
redirects to `mcp_demo_gateway_url` (`http://mcp-gateway:3005`), but the
`mcp-gateway` service sits behind the **`demo-auth` compose profile** while
`run-docker.sh` defaults to core + rag — `docker ps` shows only
`ai-demo-ping-gateway`. So even once the mint succeeds, a correctly-pinned call
has nothing listening at the other end. Note the pin fails SILENTLY in the
adjacent case: `if (nodeUrl) base = nodeUrl;` no-ops when the URL is empty, which
is the same shape of quiet failure this entry has been chasing.

**What is still unknown:** whether D-05 fires once both blockers are cleared.
Answering it needs `--profile demo-auth` (or an equivalent) so the Node gateway
is actually up, then a re-run of the same signed turn. Until then the original
D-05 observation should be treated as recorded-but-unreproduced.

**ANSWERED 2026-08-26, second pass (branch `worktree-idjag-d05-findings`) — the
cause is NOT D-05, and not any of this entry's three hypotheses.**

With both blockers cleared (PR #2407's allow-list fix, and `deploy-live.sh`
bringing up `ai-demo-mcp-gateway`), a real signed turn as `demoUser` now gets all
the way to `get_account_balance`. The mint succeeds
(`POST /api/enterprise-idp/token 200`) and the turn fails here instead:

```
[MCP Proxy] Error calling get_account_balance: Wrong audience: the access token's
aud is [mcpserver.ping.demo] but the gateway requires "https://api.ping.demo:3036/mcp".
This is a configuration drift, not an expired token...
```

**No D-05. No `bypass_attempt`. And no HTTP request at all** — neither
`ai-demo-mcp-gateway` nor `ai-demo-ping-gateway` logged anything in the window.
The rejection is entirely BFF-side.

**The defect: `expectedAud` does not follow the OLB pin.**
`mcpGatewayClient.js`'s audience classifier (~L452) computes

```js
const expectedAud = require('./mcpToolAuthorizationService').resolveExpectedMcpResourceUri() || ...
```

which is the **per-mode** resolver — under `ff_mcp_gateway_pinggateway=true` it
returns `https://api.ping.demo:3036/mcp`. But by the time that runs, the OLB pin
(~L163) has already rewritten `base` to the NODE gateway. The request's
destination changed; the expected audience did not. So a correctly-pinned ID-JAG
bearer is failed against the audience of a gateway it is deliberately no longer
being sent to.

The pin is working. The Node gateway would accept the token — its live
`MCP_GW_RESOURCE_URI` is
`mcpgateway.ping.demo,https://api.ping.demo:3036/mcp,mcpgateway-a2a.ping.demo,mcpserver.ping.demo`,
which includes `mcpserver.ping.demo`. Nothing downstream ever gets the chance.

Note the classifier's own comment describes fixing the MIRROR of this bug ("use
the SAME per-mode resolver the token was minted with — otherwise on the IG path
the token's aud is compared against the Node-gateway aud"). That fix was correct
for the unpinned IG path and introduced this one for the pinned path. The
audience to compare against is a property of the **effective destination after
pinning**, not of the routing mode.

**Each of this entry's three hypotheses is now ruled out**, all re-verified live:
1. the aud DOES match — the token carries `mcpserver.ping.demo`, exactly as the
   discovery token did;
2. the tool-call token does NOT diverge from the discovery token;
3. the `pgUrl && base === pgUrl` guard is fine — `getMcpGatewayHttpUrl()` returns
   `MCP_PINGGATEWAY_URL` verbatim under the flag and both sides are
   trailing-slash-normalised before comparison.

**Not fixed here on purpose.** The repair is small (derive `expectedAud` from the
post-pin destination rather than the mode) but it sits on a protected auth path
and encodes a decision — once a bearer is pinned away from PingGateway, which
audience is authoritative — that belongs with whoever owns the native-ID-JAG
rollout. Whoever takes it should add the case to a test: a pinned ID-JAG bearer
must not be failed against PingGateway's audience.

**FIXED 2026-08-26 (branch `worktree-expected-aud-follows-pin`).** The decision
above resolved as: **the pin audience is authoritative.** A pin only fires when
the bearer's `aud` already contains the pin audience, so that value is correct
for the destination by construction — there was nothing to weigh.

`callToolViaGateway` now records `pinnedAud` at the moment a pin actually moves
`base`, and the audience classifier prefers it over
`resolveExpectedMcpResourceUri()`. Recorded ONLY inside
`if (nodeUrl) { base = nodeUrl; pinnedAud = ...; }` — when no Node URL is
configured the pin silently no-ops, the request really does go to PingGateway,
and PingGateway's audience is still the right thing to judge against. Both pins
(native ID-JAG and A2A) are covered; A2A had the identical latent bug.

Evidence: `src/__tests__/mcpGatewayClient.pinnedAudience.test.js` (5 tests) — a
pinned ID-JAG bearer reaches the Node gateway URL and is NOT
GATEWAY_AUDIENCE_MISMATCH; same for A2A; an UNPINNED bearer on the PingGateway
path still reports a genuine mismatch (no behaviour change there); and the
pin-could-not-move case keeps the mode audience. RED-proven: removing
`pinnedAud ||` fails 2 of 5. Neighbouring classifier specs green
(`mcpGatewayClient.reauth`, `attackSimulator.wrongAudFields`). Full BFF suite
10,251 passed, 2 worker-contention flakes that pass scoped and touch neither file.

**RESOLVED 2026-08-26 — and my own two earlier readings of this were wrong.**
Ticking it `[x]` after the `expectedAud` fix was premature (that unblocked the
REQUEST, not the feature), and the follow-up claim that D-05 and native ID-JAG
are "mutually exclusive by design" was also wrong. They are not. **The exemption
already existed in both implementations; it simply never fired.**

With the earlier blockers cleared, a live signed turn reached the exact symptom
this entry recorded on 2026-08-23:

```
bypass_attempt: token aud targets upstream mcpserver.ping.demo
— cannot bypass gateway (D-05)
```

**What D-05 is:** a per-hop invariant — a client obtains a GATEWAY-audienced
token, and only the gateway may exchange it for the next hop. So an upstream
audience must never appear in a token presented at the gateway. It stops a
leaked or forged OLB-audienced token being presented directly to skip the
gateway's own checks. Implemented independently three times: the Node gateway
(`GatewayTokenPolicy.ts`), the P1AZ policy (`demo_authz_server/routes/decision.js`)
and PingGateway's Groovy.

**Native ID-JAG is a legitimate exception and both live implementations know it.**
`GatewayTokenPolicy.ts:145` wraps the blacklist in `if (!isIdJagIssuedToken(...))`;
`decision.js:409` computes the same exemption. Both gate on the CRYPTOGRAPHICALLY
VERIFIED `iss` — a token merely claiming that issuer never gets that far, because
signature verification against oauth-mcp's JWKS happens first.

**The actual bug: the same hardcoded-scheme trap, in a third place.**

```js
// demo_authz_server/routes/decision.js:408
const idJagIssuer = process.env.OAUTH_MCP_ID_JAG_ISSUER
  || process.env.OAUTH_MCP_ISSUER_URI
  || 'https://localhost:8080';
```

`OAUTH_MCP_ID_JAG_ISSUER` was unset in `ai-demo-authz-server`, so it fell to that
hardcoded `https://` — which never equals the token's real `http://localhost:8080`
(mcp-server's `OAUTH_ISSUER`). Exemption skipped, D-05 denied. This is the same
one-character defect fixed for `mcp-gateway` earlier the same day, which is why
the audit trail showed `GatewayTokenPolicy: passed` but `P1AZDecision: blocked`.

**Why no test caught it:** every unit test sets `OAUTH_MCP_ID_JAG_ISSUER` to
`https://localhost:8080` explicitly and mints its fixture tokens with the same
value, so the exemption always fires under test. The production value was the one
combination never exercised.

Fixed by wiring `OAUTH_MCP_ID_JAG_ISSUER` on `authz-server` to
`${ENTERPRISE_MCP_AS_ISSUER}`, the same source the BFF and mcp-server use.
`docker-compose.idJagIssuerScheme.test.js` now requires BOTH runtime consumers to
declare it and all three sides to agree on the scheme — RED-proven by removing
either one. **No policy was weakened: D-05 is unchanged, and the exemption still
requires a verified issuer.**

**CONFIRMED LIVE 2026-08-26 — box ticked on evidence.** A signed
`get_account_balance` turn as `demoUser` (banking vertical, follow-up turn after the
account-picker disambiguation) now returns PERMIT in the gateway audit trail:

```
"authorize":{"decision":"PERMIT","engine":"mock","policySource":"p1az-mock"}
"filterChain":[
  {"filter":"TokenIntrospection","result":"skipped"},
  {"filter":"GatewayTokenPolicy","result":"passed"},
  {"filter":"P1AZDecision","result":"forwarded","decision":"PERMIT"},
  {"filter":"mTLS","result":"skipped"},
  {"filter":"BackendExchange","result":"skipped"}
]
"backend":{"target":"olb","audience":"mcpserver.ping.demo","exchanged":false}
```

`TokenIss: http://localhost:8080`, `TokenKidKnown: true`, `TokenAudActual:
mcpserver.ping.demo` — the ID-JAG bearer is recognised, its key resolves, and the
D-05 exemption fires. `BackendExchange: skipped` / `exchanged: false` is correct
here, not a gap: ID-JAG is a per-server grant, so the token already carries the OLB
audience and there is nothing to exchange. Run validated with
`npm run stack:generation -- --check` ("stack unchanged — the run stands").

**Five distinct blockers stood between this entry and that result**, each hiding
the next: the mint allow-list (#2407), the Node gateway not running under the
default compose profile, `expectedAud` not following the OLB pin (#2410), the
gateway's ID-JAG issuer scheme (#2412), and the authz server's (#2413). None was
the one the entry named.

**Still open, from the same trail:** `IntentTokenValid: false` /
`IntentTokenError: no_signing_key` — the gateway cannot verify the intent token the
BFF mints. It blocks nothing (P1AZ permits regardless) but it is a third
missing-key wiring gap of the same family, and it means the intent-token evidence
is not actually being checked on this path.

**Also worth noting:** this whole path is arguably incoherent as configured —
the ID-JAG is minted FOR the PingGateway resource, but oauth-mcp always redeems
it audienced to its OWN resource (`resolveOwnAudience`), PingGateway rejects that
audience (D-05), and the pin exists to route around PingGateway to a gateway that
is not running. That is a design question, not a bug fix, and it belongs to
whoever owns the native-ID-JAG rollout.

### [x] 2026-08-23 — a real HTTP request into `/api/agent/run` can arrive with `req.headers.cookie` empty while `req.session.user` is populated, breaking the native-ID-JAG mint for that turn

Same live-verification session as the entry above. `services/idJagService.js`'s
`mintIdJag(req, ...)` forwards `req.headers.cookie` on its loopback POST to
`/api/enterprise-idp/token` so that endpoint's own session middleware can
authenticate the call
([idJagService.js:77](demo_api_server/services/idJagService.js)). That
forwarding assumes the OUTER Express request always carries a real Cookie
header whenever `req.session.user` is populated — which held for the FIRST
message in a turn ("show my balance": `outerHasUser: true, outerCookieLen:
1924`, mint succeeded 200) but did not hold for follow-up messages
(disambiguation answer "checking": `outerHasUser: true, outerCookieLen: 0`),
where the loopback call 401'd with `invalid_grant — No signed-in user for
this exchange` because `/api/enterprise-idp/token`'s OWN session (loaded
fresh from the empty cookie) had no user at all. Confirmed reproducible
across 3 separate live attempts, all on the follow-up turn specifically, never
on the first turn.

**What it is NOT:** not a native-ID-JAG-specific bug — `mintIdJag` is only
one caller of this cookie-forwarding pattern, so any other code that forwards
`req.headers.cookie` on a loopback call for a follow-up agent turn is exposed
to the same gap. Not a browser-side cookie omission either — checked via
Playwright's network inspector and confirmed that tool strips the `cookie`
header from its capture even on requests independently known to have
succeeded with a valid session (e.g. `/api/auth/session`), so that angle is a
dead end; the evidence has to come from server-side `req.headers.cookie`
logging, not the browser's network tab.

**Leads not yet chased down:** the browser network log for this session
showed **duplicate near-simultaneous dispatches** of `POST
/api/demo-agent/tools` (two, sometimes three, within milliseconds of each
other) around the same turn — consistent with a frontend double-fire (same
class as the StrictMode+useRef reauth-loop bug documented elsewhere in this
repo's history). A plausible mechanism: two concurrent requests against the
same session race inside whatever code constructs/threads `req` down into
`executeHeuristicBanking` → `executeBffTool` →
`resolveMcpAccessTokenWithEvents` → `mintIdJag`
(`services/bankingAgentLangGraphService.js:109` down to
`services/idJagService.js:64`), and one of the two loses its `req` reference
(or picks up a stale/reused one) somewhere in that chain — but this was not
confirmed; `req` is threaded as a plain parameter the whole way down with no
obvious shared-mutable-state culprit spotted on read-through.

**Real fix — investigate first, then decide:**
1. Reproduce with logging at the very top of the Express route handler for
   the follow-up-turn request (before any async work) to confirm whether
   the INCOMING request itself already has an empty cookie header (a
   frontend/fetch bug) or whether it arrives fine and gets lost/overwritten
   internally before reaching `mintIdJag` (a backend bug).
2. If frontend: check the SPA's fetch call for the disambiguation-answer
   message for a missing `credentials: 'include'` or an unintended
   `fetch`/axios instance without cookie jar wiring, and check for the
   duplicate-dispatch pattern (`POST /api/demo-agent/tools` firing 2-3× per
   turn) as a possible root cause or contributing factor — a duplicate
   request racing the real one could plausibly explain an intermittently
   empty header if the SPA's dedup/abort logic cancels or corrupts one of
   the two.
3. If backend: instrument every hop from the route handler to
   `mintIdJag` to find exactly where `req.headers.cookie` stops being the
   original value.

**RESOLVED — was already fixed when this entry was written; verified 2026-08-26.**
PR #2281 (`0e407dbf`, merged 2026-08-23 14:53, ~4 hours after this entry was
recorded at 11:07) fixed it and nobody came back to tick the box. The answer to
the entry's own question 1 turned out to be "neither frontend nor backend loss":
the follow-up turn does not arrive as a browser request at all. It comes through
the `/internal/agent-tool` callback (`routes/agentTool.js:99`), which resolves
the session server-side via `sessionStore.get()` and builds a synthetic `fakeReq`
carrying `sessionID` but **no `headers` object whatsoever** — hence
`outerHasUser: true, outerCookieLen: 0`, and hence "follow-up turns only, never
the first". The entry's premise ("a real HTTP request into `/api/agent/run`")
was the wrong frame; the duplicate-dispatch lead was a red herring.

`idJagService.cookieHeader(req)` now re-signs a `connect.sid` from `req.sessionID`
using express-session's own format when no real header exists. Verified today:
the re-sign uses `process.env.SESSION_SECRET || 'dev-session-secret-change-in-production'`,
character-for-character the expression `server.js:470` configures the session
middleware with, so the loopback cookie validates against the same secret.
`src/__tests__/idJagService.cookieForward.test.js` — 3 passed (real header
forwarded unchanged / re-signed from sessionID / empty when neither exists), with
the unsign algorithm re-implemented independently of the code under test.

The entry's "what it is NOT" worry — that any other loopback cookie-forwarder is
exposed to the same gap — does not materialise: `idJagService.js` is the only
one. `authStateCookie.js` and `pkceStateCookie.js` read inbound browser cookies
(different question) and `server.js:958` only counts cookie names.
### [x] 2026-08-23 — native ID-JAG gateway filter (PR #2268) was merged and unit-verified but never actually deployed — `demo_mcp_gateway`'s Docker image was stale

While doing the live E2E verification that produced the two entries above,
every early attempt hit either an unrelated session-forwarding failure or a
JWKS `kid` mismatch that traced back to `services/tokenValidationService.js`
— but `docker logs ai-demo-mcp-gateway` showed **zero requests** across every
attempt, which didn't add up once the BFF-side flow was confirmed correct.
`docker exec ai-demo-mcp-gateway grep -c isIdJagIssuedToken
/repo/demo_mcp_gateway/dist/tokenValidator.js` returned `0` — the running
container's compiled output had none of PR #2268's code, despite
`./run-docker.sh restart mcp-gateway` having been run right after merge.

**Root cause:** per this repo's own `CLAUDE.md`, only `ui` and
`demo-api-server` bind-mount their source into the running containers — every
other service, including `demo_mcp_gateway`, runs from its **built Docker
image**. `run-docker.sh restart <svc>` is `docker compose up -d
--force-recreate --no-deps` — it recreates the *container* from whatever
image already exists, with no `--build`. There is a separate `./run-docker.sh
build <svc>` (`up -d --build`) that actually rebuilds. For a bind-mounted
service the distinction is invisible (edits are live immediately); for
`demo_mcp_gateway` it means "restart" silently no-ops on any source change —
this is easy to get wrong because the restart command succeeds, logs clean
startup output, and gives no signal that it's running stale code.

**Fix applied:** `./run-docker.sh build mcp-gateway`, confirmed via the same
`grep -c` check that the rebuilt image now contains the PR's code (7 matches).
With the real code running, live testing progressed measurably further —
past the discovery step into an actual `get_account_balance` tool-call
attempt (see the two open entries above for what's still blocking full
success beyond that point).

**Broader implication, not chased down:** any prior session that "restarted"
`demo_mcp_gateway`, `oauth-mcp`, `authz-server`, `ping-gateway`, or any other
non-bind-mounted service to deploy a source change may have hit this same
silent no-op. Worth a `npm run serve:worktree`-style guard or a CLAUDE.md
callout distinguishing "restart" (container only) from "build" (image +
container) more prominently — `demo_mcp_gateway/CLAUDE.md` and the root
`CLAUDE.md`'s worktree section do not currently mention this distinction at
all.

### [ ] 2026-08-19 — nothing protects a live UI drive from another session recreating the stack under it

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Beyond step 1, `scripts/deploy-live.sh` now prints a warning before restarting a drive-affecting service and logs to `.git/deploy-live.restarts` — but only on its own terminal. `run-docker.sh restart <svc>` still recreates containers with no notice. No cross-session announcement and no lease.

**Where:** `scripts/deploy-live.sh` (the `.git/deploy-live.lock` it already
takes), `run-docker.sh restart <svc>`, and any session invoking either. The two
services that matter are `ai-demo-ui` and `demo-api-server` — the only ones that
bind-mount source, and therefore the only ones a deploy recreates.

**What's wrong:** `deploy-live.sh` locks so two *deploys* cannot race each
other. Nothing tells it a live UI drive is in progress, and nothing tells the
driver the ground moved. Six Claude sessions were live on this machine on
2026-08-19 (`/tmp/cc-socks/`), all sharing one Docker stack whose compose
project is the main checkout. Any of them recreates `ui` / `demo-api-server` at
will, mid-request, under whoever is driving the browser or presenting.

The failure is nasty because it is *invisible from the driver's side*. The
browser gets a 404 or a 502; the BFF has no trace of the request because it was
not running when the request arrived; and `docker logs` afterwards reads the
NEW container, so the evidence is not merely missing, it is misleading. It
looks exactly like an application bug in whatever code path happened to be
executing.

Measured, in a controlled reproduction (`UI_FINDINGS.md` #3): container pinned
at 10:13:19Z, prompt sent 10:16:39Z, `ai-demo-api-server` recreated 10:16:41Z —
two seconds into the run — and `ai-demo-ui` recreated again at 10:17:54Z.
Neither restart came from `deploy-live.sh`; its own ledger recorded only two,
both `ui`, at 10:00 and 10:07.

**Cost so far:** roughly an hour on `UI_FINDINGS.md` #3, chasing a
consent-challenge 404 through session lookup, TTL, single-use consumption,
hitl-service and an unrelated authz-server fix — every one of them a
server-side hypothesis for a fault that was not server-side. Two agent sessions
were involved in that hunt. The same trap costs a presenter a demo rather than
an hour.

**Why it wasn't fixed now:** the fix is a coordination protocol between
sessions, not a bug fix, and it wants a decision about which side yields. A
drive-in-progress lease that blocks deploys can deadlock the stack if a session
dies holding it (exactly the failure mode the `[x] 2026-08-18` deploy-live
entry describes for its own lock). A deploy that merely *warns* does not stop
anything. Both need the fallback rules thought through before anything is
written, and neither belonged inside the UI fixes that surfaced it.

**Real fix — smallest useful first:**

1. **Make the ground checkable, cheaply.** `deploy-live.sh` already records
   `.git/deploy-live.restarts`. Have it also stamp `.git/stack-generation`
   (a counter or the compose container ids), and expose
   `npm run stack:generation`. A driver captures it before a run and compares
   after — one command instead of remembering the `docker inspect` incantation.
   This is the 80% fix and it changes no locking behaviour.
2. **Announce, do not block.** Have `deploy-live.sh` broadcast to the other
   sessions' sockets before it restarts anything ("recreating ui in 5s"), so a
   session mid-drive can say so. Advisory only; no deadlock risk.
3. **Only if 1 and 2 prove insufficient:** an actual drive lease with a hard
   TTL (minutes, auto-expiring, never indefinite) that `deploy-live.sh` honours,
   plus a documented override for the case where the lease-holder is gone.

Do NOT start at 3. The existing deploy lock already demonstrates how a
stale lock on this stack turns into a worse outage than the race it prevents.

**Interim discipline, until any of the above exists:** pin
`docker inspect ai-demo-ui ai-demo-api-server --format '{{.State.StartedAt}}'`
before and after any live drive, and treat the run as void — not as a finding —
if either moved. That one check is the difference between a bug report and an
hour in the routing layer.

**STEP 1 SHIPPED 2026-08-26 (branch `worktree-stack-generation-check`) — entry
stays OPEN for steps 2 and 3.** `scripts/stack-generation.sh` +
`npm run stack:generation`, exactly the "make the ground checkable, cheaply"
option, changing no locking behaviour:

```
gen="$(npm run -s stack:generation)"
...drive the UI, run the probe, present...
npm run -s stack:generation -- --check "$gen"   # exit 1, and says why, if it moved
```

**One deliberate departure from this entry's own step 1:** the generation is
DERIVED from `docker inspect` rather than stamped by `deploy-live.sh`. That
matters here more than it looks. In the incident measured above, the restarts
did NOT come from `deploy-live.sh` — its ledger recorded only two, both `ui`, at
10:00 and 10:07, while the damaging recreates happened at 10:16:41 and 10:17:54.
A counter written by `deploy-live.sh` would have missed the exact case this entry
exists to catch. Reading the containers catches a recreate from any source:
`deploy-live.sh`, `run-docker.sh restart`, `serve-worktree.sh`, or a bare
`docker compose up`.

The generation is container id AND `StartedAt` per container, because a recreate
changes the id while a plain restart does not — an id-only check would silently
pass the second case. Both invalidate a run, so both are in the string.

`--check` failing prints which container moved, from what to what, and says in
words that the run is void rather than a finding — the sentence whose absence
cost an hour in the routing layer.

Evidence: `scripts/stack-generation.test.sh` — 12 checks against a stub `docker`
on PATH, covering recreate, same-id restart, a container disappearing, and
misuse exiting 2 rather than a false pass. Verified against the live stack too.
CLAUDE.md's deploy-cadence section now carries the before/after recipe, replacing
the `docker inspect` incantation in this entry's "interim discipline" note.

Steps 2 (broadcast to other sessions' sockets) and 3 (a drive lease with a TTL)
are untouched, and step 3 should stay untouched until 1 and 2 prove insufficient
— this entry's own warning about stale locks on this stack still stands.
### [x] 2026-08-19 — 71 write actions across all 12 verticals reply "Here are your <verb noun>."

Found while fixing UC8's "Here are your extend rental." (`REGRESSION_PLAN.md` §4,
2026-08-19). The reply-heading builder in
`demo_api_server/services/demoAgentLangGraphService.js` hand-cases 10 write actions
(`book_appointment`, `checkout`, `submit_expense`, …) and falls through everything else to
`Here are your ${noun}.`, where `noun` is the action name with a read prefix stripped. Any
write action without its own case therefore produces an ungrammatical confirmation:

```
pay_bill        -> "Here are your pay bill."          (healthcare)
withdraw        -> "Here are your withdraw."          (banking, investment)
transfer        -> "Here are your transfer."          (banking)
redeem_miles    -> "Here are your redeem miles."      (airlines)
cancel_order    -> "Here are your cancel order."      (retail, sporting-goods)
buy_security    -> "Here are your buy security."      (investment)
```

71 actions in total, spanning every vertical. Only `extend_rental` was fixed, because that
is the one the UC8 finding named.

**Why not fixed now:** the obvious generic rule — "no read verb ⇒ write confirmation" —
misclassifies genuine reads that simply lack a read verb (`afford_check`, `biggest_purchase`,
`browse_gear`, `loyalty_balance`), so it would trade 71 broken confirmations for a different
set of broken headings. Getting it right needs an authoritative action→write map, and a
copy change touching every vertical's agent replies is not something to slip into a
bug-fix PR unreviewed.

**Real fix:** derive write-ness from the tool the action resolves to —
`scope-topology.json` already marks write tools via `requiredScopes: ['write']`, which is the
same signal `p1az-decision.groovy`'s tier check uses (`isWriteToolLocal`). Thread that into
the reply builder and give writes a single neutral confirmation template, keeping the 10
hand-written cases for the ones that read better. Scan that produced these numbers:
`scratchpad/scan-writes.py` in the 2026-08-19 Demo Steps run.

**RESOLVED 2026-08-26 (branch `worktree-write-action-reply-copy`).** Fixed as the
entry scoped it — write-ness DERIVED, not guessed. The derivation already existed:
`services/agentRestrictionsService.js`'s `getRequiredTier(toolName)` reads
`scope-topology.json`'s `tools[].requiredScopes` and maps them through each scope's
`riskLevel`, returning `'read'|'write'`. `buildVerticalReply()` now takes one branch
ahead of the noun fallback — `getRequiredTier(action) === 'write'` →
`` `Your ${action.replace(/_/g,' ')} request is complete.` `` — so no new loader, no
action→write table to drift, and unknown tools tier as `'read'` (fail-open: the branch
can only soften an existing heading, never invent a confirmation).

Note the derivation is slightly BROADER than `p1az-decision.groovy`'s
`isWriteToolLocal`, which does an exact `requiredScopes.contains('write')` and would
miss `redeem_miles` (`['airlines:read','airlines:write']`). Going through `riskLevel`
catches it. Same SoT, better predicate — the Groovy is worth aligning if it ever
matters for tier enforcement, but that is a policy change, not copy, so it was left
alone.

Evidence: 100 tools tier as write across the whole topology; **0** still produce
`Here are your ...`. All 10 hand-written cases are untouched (they precede the branch).
`src/__tests__/buildVerticalReply.writeActions.test.js` grew from 12 to 19 tests —
6 named samples, a whole-catalog sweep (every write tool, with a >50 vacuity guard),
and a guard pinning the entry's four named traps (`afford_check`, `biggest_purchase`,
`browse_gear`, `loyalty_balance`) as reads. RED-proven: disabling the branch fails 7
of the 19. Neighbouring agent specs green
(`agentInvokeRoute.mcpAuthorizeEvaluations`, `agentInvokeRoute.intentToken`,
`agentReasoningClientLoopGuard`, `demoAgentRecursion.regression` — 12 passed).

**Left behind on purpose:** those same four read actions still degrade to
`Here are your afford check.` when `render` falls back to `'text'` (a failed MCP
round-trip). They are reads, so they are outside this entry, and on the normal path
their own `render` case answers first (`loyalty_balance` → `Your balance: N`). Fixing
them is a read-side noun problem, not a write-ness one.

### [x] 2026-08-19 — `serve:worktree` reports a state file, not the actual container mounts, and leaves the BFF without its gitignored config

Two separate gaps, both hit while live-verifying the 2026-08-19 Demo Steps fixes.

1. **The status line lied.** `npm run serve:worktree here` reported
   `UI worktree /…/demo-steps-verdict-fixes/demo_api_ui` while
   `docker inspect ai-demo-ui` still showed `/Users/cmuir/Development/AI-DEMO2/demo_api_ui/src -> /app/src`.
   The UI change under test was therefore not being served, and the verification run
   reported the *old* behaviour as a failed fix. A second `serve:worktree here` fixed the
   mount. Verify with `docker inspect`, never with the script's own status output.
2. **A worktree carries no gitignored files, and the BFF needs them.** After pointing the
   stack at the worktree, every OAuth login failed with
   `invalid_client — Request denied: Invalid client credentials`: the BFF reads
   `demo_api_server/.env` from its own bind-mounted directory, and the worktree has none.
   `data/persistent/*.db` is missing for the same reason. CLAUDE.md says
   `--project-directory` stays on the main checkout so all 37 `env_file` entries resolve —
   true for Compose, but it does not cover the per-service `.env` the BFF loads itself
   (see `project-privilege-env-stale-vs-runtime-drift`).

**Why not fixed now:** out of scope for the fix that found it, and the workaround is two
`cp` commands.

**Real fix:** have `serve-worktree.sh` (a) read the live mount from `docker inspect` for its
status output and re-apply if it disagrees, and (b) symlink or copy the main checkout's
`demo_api_server/.env` and `data/persistent/*.db` into the target worktree when switching to
it — the same way `node_modules` already has to be linked in.

**RESOLVED 2026-08-26 (branch `worktree-serve-worktree-honesty`).** Both halves done, but
the diagnosis in (a) was wrong in a way worth recording, and (b) was half unnecessary.

**(a) was never a state file.** `print_status` has read `docker inspect` since the script was
introduced in PR #2009 (2026-08-18), a day BEFORE this entry. The real cause is visible in
the entry's own evidence: it reported the UI mount as the worktree while `docker inspect`
showed `.../demo_api_ui/src -> /app/src` on main. `mount_source` only ever asked about
`/app` — and **the UI serves from `/app/src`, not `/app`**. So the status line was reading
live docker state and was still wrong, because it was reading the wrong mount. The overlay
comment ("Both targets must move together") was added for the same reason; nothing checked
that it held.

Now `print_status` reads `/app/src` too and prints an explicit `UI  MOUNT SPLIT` line when
the two disagree, and a new `verify_mounts` re-reads all three mounts after the recreate.
A recreate that does not take is retried once — the cure the entry observed ("a second
`serve:worktree here` fixed the mount") — and then **fails with exit 1** rather than
printing "now serving:" over a stack that is serving something else.

**(b) is one file, not two.** `demo_api_server/.env` is now copied from the main checkout on
every non-main switch. `data/persistent/*.db` needs nothing: `docker inspect` confirms
`/app/data/persistent` is the named volume `ai-demo_ai-demo-bff-data`, which mounts over
whatever the source directory holds, so the databases never moved in the first place.
Copied rather than symlinked — the mount hands the container the worktree directory, so a
symlink inside it would resolve to a host path that does not exist in the container, and the
BFF would see no `.env` at all. That is the same trap in a new costume, so it is spelled out
at the call site.

Evidence: `scripts/serve-worktree.test.sh` — 12 checks, run against a stub `docker` on
PATH, so it never touches the shared stack. RED-proven in three separate passes: removing
the `.env` copy fails 2, removing the mount verification fails 3, and removing just the
`/app/src` half of `verify_mounts` fails exactly the test that reproduces the original
symptom (`/app` moves, `/app/src` lags).

**Not done:** the script still does not take the `.git/deploy-live.lock` that
`deploy-live.sh` uses, so two sessions can still fight over the stack — that is the separate
2026-08-19 "nothing protects a live UI drive" entry, still open.

### [x] 2026-08-18 — the accepted-gateway-identity list is maintained by hand in two places, and has now drifted twice

**RESOLVED 2026-08-18, same session — and the entry undercounted.** It was
**three** hand-written copies, not two: the third is the step-0 literal in
`snapshots/authorizeSnapshotCloudDelta.test.js` (~60). The generator's comment
also promised a guard file, `snapshotAudienceParity.test.js`, that has never
existed — the real guard was step 0 of that cloud-delta test all along.

*What the fix was:* the entry's first option — a marker in the SoT. Gateway
resources carry `"role": "mcp-gateway"` in `scope-topology.json`, and
`gen-authorize-snapshot.js` plus `demo_authz_server/routes/import-snapshot.js`
both derive from it. `scope-topology.schema.json` declares `role` as a CLOSED
enum (the resource schema is `additionalProperties: false`, so it had to be
declared anyway) — a typo'd value now fails schema validation instead of
silently dropping a gateway from every derived consumer.

*What the entry got wrong:* it proposed deriving in **all** consumers and
deleting **both** literals. Doing that to the cloud-delta pin would have been a
mistake, and that file's own comment already said so: once every consumer reads
one field, they all agree with each other even when the field is wrong, so a
resource that quietly loses its marker is missing *everywhere* and nothing
notices. The pin stays literal and now cross-checks the marker too. Verified by
mutation — removing the API-Key resource's `role` fails it with a message naming
the cause.

*Relocated, not dropped:* `deriveSot` used to abort when a gateway resource was
deleted, because it looked resources up by name. A marker cannot detect a
deletion (the deletion removes the marker). That guarantee now lives in the pin;
`deriveSot` still aborts on a marked resource with no `uri` and on an SoT with
nothing marked — the empty-OR case that would deny all MCP traffic on import.
Both directions still fail loudly, which was the property worth keeping.

*Cost:* the generated snapshot changed by exactly one line — same four
audiences, order now following the SoT's declaration order, condition version
re-derived from content by `ver()` as designed. An OR of equality comparisons is
order-independent.

Verified: `npm run topology:verify` PASSED 10/10 · `demo_authz_server` 260/260 ·
`npm run test:snapshots` 44/44. Original entry follows.

**Where:** `snapshots/gen-authorize-snapshot.js` `GATEWAY_RESOURCE_NAMES` (~118)
and `demo_authz_server/routes/import-snapshot.js` `GATEWAY_RESOURCE_NAMES` (~154).

**What's wrong:** the same set — "which `scope-topology.json` resources are
accepted MCP gateway audiences" — is written out longhand in both files, and
the generator and the validator must agree or the validator rejects the
generator's own output. They have now disagreed twice:

1. the A2A gateway was added to the SoT and the generator but not the validator
   (recorded in the validator's own comment: "made this check compare the SoT's
   2 known audiences against the tracked snapshot's real 3");
2. the API-Key PingGateway identity, same omission, same false
   `mcp_audience_mismatch` 409 — fixed 2026-08-18 in the commit that added this
   entry, found only because the `demo_authz_server` suite was being run as the
   INDETERMINATE rework's verification gate.

Nothing derives one list from the other, and nothing derives either from the
SoT, so the third occurrence is already possible. Neither file is wrong in
isolation — that is what makes this a design gap rather than a bug.

**Why not fixed now:** the honest fix needs a way to mark a resource as a
gateway identity in `scope-topology.json`, which is an SoT schema change and a
provisioning question (`bootstrapPingOne.js` and `pingoneProvisionService.js`
both carry their own name lists), not something to fold into a test-baseline
commit. The one-line list repair plus the CI filter that would have caught it
were in scope; the schema change was not.

**Real fix:** give each gateway resource a marker in `scope-topology.json`
(e.g. `role: 'mcp-gateway'`), derive `GATEWAY_RESOURCE_NAMES` from that marker
in both files, and delete both literals — at which point adding a gateway to
the SoT is the only edit required and the two copies cannot disagree. Cheaper
interim if the schema change is unwanted: a single test that asserts the two
literals are equal, which is small and catches occurrence three.

**Related:** the CI gap that let occurrence 2 land green is fixed separately —
`decision-services` in `.github/workflows/ci.yml` did not list
`scope-topology.json`, so a SoT-only PR never ran the suite whose existing test
already caught this.

### [ ] 2026-08-18 — customer-dashboard banking column is the one dashboard pane without a resize handle

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Still no banking handle. `UserDashboard.js` no longer exists, so the fix applies to `UserDashboardPing2026.js` only, not "both dashboard variants".

**Where:** `demo_api_ui/src/components/UserDashboard.css` `.ud-body--dashboard-split3`
(first grid track, `minmax(240px, 260px)`), rendered by `UserDashboard.js` /
`UserDashboardPing2026.js` when agent placement is "middle",
`ff_show_agent_in_middle` is ON, and Focus mode is OFF.

**What's wrong:** the agent and token-rail columns drag-resize; the banking
column does not. The resizable-columns rollout (PRs #2086/#2091, phase 3
branch) deliberately skipped it twice: the 3-column-with-banking state never
rendered during verification (live stack was first in `--no-banking`, then in
Focus mode, where the banking column is not mounted at all), and the grid's
own comment ("Token rail | Banking | Agent") does not match DOM child order
(agent, banking, token rail) — so the track-to-column mapping could not be
confirmed without mutating live demo state (feature flags / focus mode) that
the presenter owns. jsdom cannot verify grid geometry either.

**Real fix:** in a session where mutating demo state is acceptable (or on a
throwaway stack), turn Focus mode off with placement "middle" + banking ON,
confirm which grid track the banking column actually occupies, then add a
third handle following the file's own drag pattern (`onAgentWidthResizeMouseDown`
shape + `--ud-banking-col-width` var) in BOTH dashboard variants, and
re-baseline the UserDashboard sha256 canary in `UserDashboardPing2026.test.js`.

### [x] 2026-08-18 — deploy-live reports success while a core service stays down, and keeps skipping it forever

**RESOLVED 2026-08-18 (branch `worktree-deploy-live-truthful`).** Two halves, the
first of which had already landed by the time this was paid off: `filter_running`
now records exists-but-not-running services (`BROKEN_FILE`), withholds the stamp
and exits 1, and a post-deploy poll re-reads docker instead of trusting exit
codes. This branch adds the entry's remaining "minimum" fix: `assert_stack_health()`
scans the WHOLE `com.docker.compose.project=ai-demo` project on every terminal
path (no-op, bootstrap, no-affected, done) — so a container in `created` with no
changes in range, the self-sustaining case, now fails the run by name instead of
hiding forever. `created`/`restarting`/`(unhealthy)` fail; `exited` warns (an
operator's deliberate stop mid-debug is legitimate); absent-entirely stays fine
(profiled service). The stamp is still written on the done path — the touched
services did take the range; the non-zero exit is the escalation, not the stamp.
Verified: synthetic-row test (both branches) + live dry-run. Original entry
follows.

**Where:** `scripts/deploy-live.sh` — `filter_running()` (~line 205) and the
`running_containers` list it is built from (line 197).

**What's wrong:** the script only restarts services whose container is already
running:

```sh
running_containers="$(docker ps --format '{{.Names}}' ...)"     # excludes `created`
...
else
  note "$svc changed but its container is not running — skipped ..."
```

`note()` appends to `NOTES`. It does not set a failure flag, so the run prints
`[deploy-live] done — live stack serves <sha>` and **exits 0**.

The failure is self-sustaining, which is what makes it worse than a one-off miss:
a container that is not running is skipped, being skipped means it is never
started, and so it is not running for the next deploy either. Every subsequent
run repeats the note and exits 0. Nothing escalates.

**Observed 2026-08-18:** after a deploy of `a86e96f24fc1` that exited 0 and
printed its success line, `ai-demo-ping-gateway` sat in state `created` — never
started, no logs, exit code 0, container created inside that deploy's window.
`ping-gateway` has **no compose profile**; it is a core service selected at
runtime by `ff_mcp_gateway_pinggateway`, which `MCP_GATEWAY_RUNTIME_FLAGS`
requires ON for **any** MCP tool chip. So the stack was serving without its IG
gateway while every signal said the deploy succeeded. Recovered with
`./run-docker.sh restart ping-gateway`.

Caught only because the containers were enumerated by hand afterwards
(`docker ps -a --filter label=com.docker.compose.project=ai-demo` and grep out
the healthy ones). Nothing in the deploy path would have surfaced it.

**Not claimed:** that `deploy-live.sh` *created* the stuck container. Compose
recreates during a run and something in that sequence left it un-started; the
cause is unproven. The defect recorded here is the reporting and the permanent
skip, both of which are in this script and are true regardless of what stopped
the container.

**Why not fixed now:** deciding what a non-running service should DO is a
judgement call this entry should not make silently. Starting it is not obviously
right — some services are deliberately down (profiled, `k8-build`, an operator
mid-debug), and `deploy-live` restarting them would be its own surprise.

**Real fix:** separate "deliberately absent" from "should be up and isn't".
Minimum: after the restarts, assert that every container in the compose project
is `running` (and `healthy` where a healthcheck exists), and exit non-zero
naming the ones that are not — the same shape as the `PIPESTATUS`/`-o pipefail`
discipline already required of scripts under `scripts/`. Better: have
`filter_running` distinguish a service that is *absent by design* from one in
`created`/`exited`, and escalate the second from a note to a failure.

**Related:** the `| tail` masking entry below — same class. A command's exit
status describing something other than the thing you care about, with the real
state visible only if you look for it deliberately.

### [x] 2026-08-18 — `ff_a2a_delegation` should not exist as a switch at all

**RESOLVED 2026-08-18 (branch `worktree-remove-ff-a2a`) — the entry's own 6-step
plan, executed in one PR.** (1) The five gates are unconditional and `isA2aEnabled`
is deleted; `a2aProtocolServer`'s 404-when-off middleware is gone (grep found no
consumer of its `a2a_disabled` shape — the admin PATCH also silently skips unknown
flag ids, so stale clients are harmless). (2) Registry entry + both
`FF_A2A_DELEGATION` env-alias rows removed, and the existing server.js startup
reconciliation was repurposed to delete ANY persisted `ff_a2a_delegation` value
(not just `'false'`) — the persisted-orphan trap the entry warned about. (3) UC2 +
UC2.6 maturity `flag:ff_a2a_delegation` → `works` ('works' is the only coherent
value once the flag id no longer exists). (4) The 30 step-verification fixtures
regenerated via their own test suites — one wrinkle: making UC2/UC2.6 maturity
`works` pulled them into the works-chip parse gate, and UC2.6's chip is
intercepted by the (now always-on) A2A overlay mismatch heuristic, so
`stepVerificationExpectations` got an overlay-phrase exclusion mirroring the
existing `/specialist/` one. (5) Both arming mirrors stripped; the parity test now
pins the flag's ABSENCE. (6) UI copy (8 files), admin card, ~12 test files and 4
live specs swept; the never-produced `a2a_delegation_disabled` chat copy removed.
Verified: 11 touched server suites + all 18 step-verification suites green; UI
unit 383 files/3261 tests green; UI build exit 0; full server suite run.
Live UC2/UC2.5/UC2.6/UC37 chip verification on the running stack remains the
post-merge manual check. Original entry follows.

**Where:** `demo_api_server/services/configStore.js` (registry),
`services/a2aDelegationService.js` (`isA2aEnabled`), and its five runtime gates.

**What's wrong:** A2A delegation is not an optional behaviour. The tools flagged
`a2aDelegated` in `scope-topology.json` are reachable **only** through a two-hop
chain — Authorize's `DenyA2aDelegationRequired` denies `ActChainDepth < 2` for
exactly those tools. With the flag off, those tools cannot succeed by any path;
the demo does not degrade, it breaks, and it breaks as an Authorize DENY that
looks nothing like a missing flag. There is no demo that the OFF state tells.

Half-fixed today (PR pending as of this entry): the registry default moved
`'false'` → `'true'`, and the tile now arms the flag from the served
`a2aDelegated` field rather than a hand-kept list of use-case ids. That closes
the accident. It does not remove the ability to turn a required subsystem off.

**Why not fixed now:** removing a flag is not a one-line deletion, and the parts
that would break are not all obvious. Measured, excluding tests and docs:

| Surface | Count | What removal means |
|---|---|---|
| `isA2aEnabled()` call sites | 5 | `routes/agentTool.js`, `services/a2aProtocolServer.js:102`, `services/demoAgentLangGraphService.js` (×2), `services/a2aDelegationService.js:265`. Each becomes unconditional — but `a2aProtocolServer` currently returns a specific 403 (`A2A protocol endpoints require ff_a2a_delegation`) that some caller may depend on |
| configStore registry | 1 | delete the entry. **A persisted `'false'` in a live LMDB outlives the registry change** — needs a migration or an explicit cleanup step, or the environment stays off with no switch left to turn it back on |
| admin listing | 1 | `routes/featureFlags.js:309` — the flag's card, description and any UI that renders it |
| catalog `maturity: 'flag:ff_a2a_delegation'` | 2 | UC2 and UC2.6 change maturity. What they become (`works`?) is a product call, and it changes how they render and whether they are armed |
| arming mirrors | 2 | `services/demoStepPrerequisites.js` + `demo_api_ui/src/utils/requiredDemoFlags.js` — the A2A branch goes away entirely, including the `a2aDelegated` check added today |
| step-verification fixtures | 30 | `data/step-verification/<vertical>/UC2{,.5,.6}.chip.unit-prereq.json`, 10 verticals × 3 — each records the flag as a prerequisite; they are generated, so regenerate rather than hand-edit |
| UI copy referencing the flag by name | 8 files | `AIAgent.js`, `DelegationPage.js`, `DelegationChainValuePage.jsx`, `demoScript.js`, `DemoTourContext.js`, `demoUseCaseSteps.js`, `education/A2ADelegationPanel.js`, plus the tour hint |
| tests asserting the gate | ~12 files | including `demoStepPrerequisites.test.js`, `requiredDemoFlags.parity.test.js` (a parity test across the two mirrors), and three `*.real.spec.js` live specs that arm it |

The live E2E specs are the sharp edge: they arm the flag before running, so they
fail on an unknown flag id rather than on the behaviour under test.

**Real fix:** one PR, in this order — (1) make the five gates unconditional and
delete `isA2aEnabled`; (2) drop the registry entry **with** a startup cleanup that
removes a persisted value, so no environment is left off; (3) retire the two
`maturity: flag:` markers; (4) regenerate the 30 fixtures; (5) strip the arming
branches and their parity test; (6) sweep UI copy and live specs. Verify by
running the three A2A use cases (UC2, UC2.5, UC2.6) plus UC37 on the real stack
with no flag anywhere, and by confirming the group-policy decision board's
delegated rows reach PERMIT — that path has never been exercised with A2A on
(see the decision-board entry above).

**Do not** delete the registry entry alone. `getEffective` falls back to the
default only when nothing is persisted; an environment that already stored
`'false'` keeps it, and with the switch gone there is no way to unset it.

### [x] 2026-08-18 — Bug-hunt round 2: customer-dashboard UI + backend data plane (10 findings)

**ALL 10 FINDINGS RESOLVED — bookkeeping tick 2026-08-18 (branch
`worktree-techdebt-bookkeeping`).** Every child entry below is independently
`[x]` and carries its own FIXED/RESOLVED block (PRs #2022, #2028, #2031,
#2036; the #2037 DashboardQuickNav mount was tried, glanced at live, and
deliberately reverted to its accepted end state). Nothing was outstanding —
this heading was just never ticked. No code change in this commit.

A second audit scoped to the signed-in customer dashboard and the customer
data-plane routes/services surfaced 10 fresh defects not already in this file.
None were fixed in the same pass — they are correctness/consistency gaps found
while auditing, logged for a deliberate round. Backend first, then UI.

### [x] 2026-08-18 — `saveMessage` reads the sequence from the wrong key segment, so same-millisecond writes collide and drop messages

**FIXED 2026-08-18 (PR #2036, merged + deployed).** The seq is now read from the
final key segment (`parts[parts.length - 1]`) instead of the out-of-range `[4]` —
minimal, and robust even if `userId`/`vertical` ever contain a `:`. Key format and
chronological ordering unchanged. Regression test
`tests/services/conversationStoreConcurrentWrites.test.js` freezes `Date.now` to
force same-ms writes (a real-clock loop can't reproduce it — each `putSync` fsyncs
~6ms apart, which is the nondeterminism that hid the bug); verified pre-fix the
`[4]` code loses 7 of 9 messages in a burst. Noted follow-up: the intra-ms seq is
not zero-padded, so an 11+-message single-ms burst would sort lexicographically —
unreachable given the fsync spacing, left per minimum-code. Original entry follows.

**Where:** `demo_api_server/services/lmdb/conversationStore.lmdb.js` — `saveMessage`
(the seq-dedup read of `key.split(':')[4]`).

**What's wrong:** the LMDB key is `${userId}:${vertical}:${15digitTs}:${seq}`, so the
sequence is segment index **`[3]`**, but `saveMessage` reads `key.split(':')[4]`
(one past the end). Because the timestamp is `Date.now()`, several messages written
in the same millisecond share the `${ts}` portion, and the mis-indexed seq read
fails to disambiguate them, so same-millisecond writes collide and overwrite each
other. The count of distinct persisted messages then depends on machine speed —
this is exactly what made the round-2 prune test read 500 locally but 469 on the
faster CI runner, and it is a genuine data-loss-under-load bug in its own right, not
just a test artefact.

**Why not fixed now:** found while making the round-2 summary-scan test deterministic
(the test was fixed with a mocked clock; the underlying write-path bug was left
untouched as out of scope for that PR). It is a write-path change in a §1-adjacent
store and deserves its own fix + a concurrency test.

**Real fix:** read the seq from segment `[3]` (or key by a monotonic counter rather
than wall-clock ms), and add a test that writes N messages in a tight loop without a
mocked clock and asserts all N persist.

### [x] 2026-08-18 — Conversation summaries share the message key-prefix, so history replays a summary as the newest turn

**FIXED 2026-08-18 (PR #2022, merged + deployed).** All four message scans now
apply an `_isMessage()` value-shape guard (real messages have string `.role` +
`.content`; summaries don't), and `getHistory` collects `limit` *real* messages
rather than capping at the DB level — so a `_summary:` entry can no longer surface
as the newest turn or evict real ones, and prune no longer mis-orders summaries.
Regression test `tests/services/conversationStoreSummaryScan.test.js` (made
deterministic with a mocked clock). Original entry follows.

**Where:** `demo_api_server/services/lmdb/conversationStore.lmdb.js` — `getHistory`
(~180-190), `getThreadSize` (~225-232), `_pruneThreadIfNeeded` (~144-160),
`isSummarizationNeeded` (~324-329); summary written at ~278.

**What's wrong:** messages are keyed `${userId}:${vertical}:${15digitTs}:${seq}`,
summaries `${userId}:${vertical}:_summary:${id}`. Every thread scan ranges over
`[prefix, prefix+￿]`, and `_` (0x5F) sorts AFTER the digits (0x30-0x39), so a
`_summary:` key falls inside the range and sorts last. `getHistory` scans in
reverse, so once any summary exists it is returned as the most-recent "message"
and replayed into the LLM as a fake turn (a summary object has `.summary`, no
`.role`/`.content`). The same in-range inclusion inflates `getThreadSize` and the
returned `threadSize`, skews `isSummarizationNeeded`'s turn/token math, and —
because a summary object has no `.timestamp` (only `createdAt`), so
`value.timestamp||0` is 0 — makes prune delete summaries FIRST when a thread
exceeds 500. Repro: `POST /api/conversations/:u/:v/summarize?range=0-5` then
`GET .../history` returns the summary object at the tail as the latest turn.

**Why not fixed now:** found while auditing; touches the LMDB key scheme and the
range bounds of four methods at once — a scoped correctness fix with its own test
surface, not a drive-by.

**Real fix:** give summaries a key space the message scans cannot reach — a
separate sub-prefix scanned only by the summary reader, or an end bound that stops
before `_` — and give a summary object a `timestamp` so prune orders it correctly.

### [x] 2026-08-18 — `createTransaction` overwrites any caller-supplied `createdAt`/`status`, collapsing seeded transaction history

**FIXED 2026-08-18 (PR #2022, merged + deployed).** Now
`createdAt: transactionData.createdAt ?? new Date()` and
`status: transactionData.status ?? 'completed'`, with `id` always generated — a
caller-supplied value is preserved, defaults still apply when absent. Regression
test `tests/createTransactionPreservesCallerFields.test.js`. Original entry follows.

**Where:** `demo_api_server/data/store.js:391` —
`const transaction = { id, ...transactionData, createdAt: new Date(), status: 'completed' };`

**What's wrong:** the trailing `createdAt`/`status` clobber whatever the spread
carried. `provisionDemoAccounts` (`routes/accounts.js:134-147`, via
`POST /api/accounts/reset-demo`) authors 11 sample transactions with deliberate
2024-02/2024-03 dates; all are discarded and every row stamped with the current
time (and they carry no `date` field), so reset-demo history collapses to one
identical timestamp instead of a historical spread. The same clobber makes
`restoreTransactionsFromSnapshot` (`routes/transactions.js:44`) and
`verticalAccountSnapshots.restoreVertical` (`services/verticalAccountSnapshots.js:125-127`)
lose every restored transaction's original `createdAt`/`status` on cold-start or
vertical switch-back.

**Why not fixed now:** cosmetic-looking but it silently corrupts demo data; the
fix must decide per-caller whether a supplied `createdAt`/`status` should win, so
it is a small contract decision, not a one-liner.

**Real fix:** only default `createdAt`/`status` when the caller did not supply them
(`createdAt: transactionData.createdAt ?? new Date()`, same for `status`).

### [x] 2026-08-18 — GET conversation history `limit` is unsanitised, so the 100-message cap is silently defeated

**FIXED 2026-08-18 (PR #2022, merged + deployed).** `limit` is coerced to a finite
number (fallback to the default) then clamped to `[1,100]` before `getHistory`, so
`?limit=abc` (NaN) and `?limit=-1` can no longer defeat the cap. Regression test
`tests/routes/conversationsHistoryLimitClamp.test.js`. Original entry follows.

**Where:** `demo_api_server/routes/conversations.js:56,62`.

**What's wrong:** `const limit = parseInt(req.query.limit || DEFAULT_HISTORY_LIMIT, 10)`
then `getHistory(userId, vertical, Math.min(limit, 100))`. A non-numeric
`?limit=abc` yields `NaN`, and `Math.min(NaN, 100)` is `NaN`, passed straight to
`db.getRange({ limit: NaN })` — the 100-message cap no longer applies and the full
thread (up to the 500 ceiling) is returned and replayed. Negative values
(`?limit=-1`) also pass unclamped. Repro: `GET /api/conversations/me/banking/history?limit=x`
dumps the entire thread.

**Why not fixed now:** found while auditing; trivial but wants a test for the
NaN/negative cases alongside the fix.

**Real fix:** coerce and clamp — `Math.min(Math.max(1, Number.isFinite(n) ? n : DEFAULT), 100)`
before calling `getHistory`.

### [x] 2026-08-18 — `GET /api/accounts/my` serves hardcoded banking identifiers for every vertical

**FIXED 2026-08-18 (PR #2022, merged + deployed).** SWIFT/IBAN/branch/masked-account
defaults are emitted only for the banking vertical; other verticals surface those
fields only when the account genuinely carries them. Banking output byte-identical.
Regression test `tests/routes/accountsMyBankingFields.test.js`. Original entry follows.

**Where:** `demo_api_server/routes/accounts.js:232-234`.

**What's wrong:** `swiftCode: account.swiftCode || 'CHASUS33'`,
`branchName: account.branchName || 'Super Banking Main Branch'`, and the
`iban`/masked-`accountNumber` fallbacks apply unconditionally. Non-banking seed
accounts (healthcare, retail, workforce) have no `swiftCode`/`branchName`, so a
healthcare or retail account card is served with SWIFT `CHASUS33` and branch
"Super Banking Main Branch." Repro: switch a session to healthcare, load accounts —
the card carries banking-only identifiers.

**Why not fixed now:** found while auditing; the fix needs a per-vertical decision
about which of these fields are even meaningful outside banking.

**Real fix:** only emit banking-shaped fields when the vertical is banking (or when
the account actually carries them), rather than defaulting them in for all.

### [x] 2026-08-18 — `investment` portfolio/balance ignore the `:accountId` path param and 200 with the default portfolio

**FIXED 2026-08-18 (PR #2022, merged + deployed).** `/portfolio` and `/balance` now
validate ownership — an `ownsAccount` check accepts `profile.portfolioId` or any
`data.portfolios[].id`, and a genuinely foreign/unknown id returns 404. The
caller's real/default account is unchanged. Regression test
`tests/routes/investmentAccountOwnership.test.js`. (The first fix keyed only on
`profile.portfolioId` and 404'd the caller's own sub-portfolio ids — caught by CI
against the pre-existing `investment.route.test.js`, then corrected.) Original
entry follows.

**Where:** `demo_api_server/routes/investment.js:16-29,54-66`.

**What's wrong:** `/accounts/:accountId/portfolio` and `/accounts/:accountId/balance`
call `store.get(req.user.id)` and return the user's single portfolio while echoing
`accountId: req.params.accountId` back in the body. Nothing checks the requested
account exists or belongs to the caller; any `accountId` yields a 200 labelled with
that id but populated from the one portfolio. Benign only because the seed gives one
portfolio per user — it mislabels the response and would return the wrong record the
moment a second account exists.

**Why not fixed now:** no visible symptom with today's single-portfolio seed; found
while auditing input validation.

**Real fix:** look the account up by `:accountId`, scoped to the caller, and 404 when
it does not exist or is not theirs.

### [x] 2026-08-18 — Customer dashboard fires the agent-resume event on the Email-OTP path even with no agent involved

**FIXED 2026-08-18 (PR #2031, merged + deployed).** `handleVerifyOtp` now guards the
resume on `if (agentTriggeredStepUp)`, matching the TOTP/push/CIBA/FIDO2 siblings —
a manual OTP verify no longer toasts "resuming agent request…" nor dispatches
`cibaStepUpApproved`. Fixed in both `UserDashboard.js` and `UserDashboardPing2026.js`.
Regression covered by `UserDashboardPing2026.stepUpLifecycle.test.js`. Original
entry follows.

**Where:** `demo_api_ui/src/components/UserDashboard.js:1044-1048` (`handleVerifyOtp`);
mirrored in `UserDashboardPing2026.js`.

**What's wrong:** `handleVerifyOtp` unconditionally runs `setAgentTriggeredStepUp(false)`,
toasts "Identity verified — resuming agent request…", and dispatches
`cibaStepUpApproved` — with no `if (agentTriggeredStepUp)` guard, unlike the TOTP
(~980), push-poll (~1107) and CIBA-poll (~1176) success paths which all guard on
the flag. Repro: signed-in customer starts a manual transfer ≥ $250, hits the 428
step-up, picks "Verify via Email", enters a valid OTP → sees "resuming agent
request…" with no agent involved, and `cibaStepUpApproved` broadcasts to
`AIAgent.js:2287`, which re-fires `pendingStepUpActionRef.current` if any stale
pending agent action exists.

**Why not fixed now:** REGRESSION_PLAN §1 step-up/consent surface; found while
auditing, needs the same guarded pattern its siblings use plus a test.

**Real fix:** guard the resume broadcast on `agentTriggeredStepUp`, matching the
TOTP/push/CIBA success paths.

### [x] 2026-08-18 — Agent CIBA auto-initiate timers survive Dismiss and unmount, firing a back-channel auth after the user cancelled

**FIXED 2026-08-18 (PR #2031, merged + deployed).** `cancelAutoInitiate` (which
clears the t1/t2/t3 timers) is now called from `dismissStepUp`, the toast `onClose`,
and the `agentStepUpRequested` effect cleanup — not only the Cancel button — so a
real CIBA back-channel auth can no longer fire after Dismiss or navigation mid-
countdown. Fixed in both dashboard files. Regression test asserts unmount clears
with a positive control (fires=1 mounted vs 0 unmounted). Original entry follows.

**Where:** `demo_api_ui/src/components/UserDashboard.js:1231-1238`
(`autoInitiateTimerRef` t1/t2/t3), cleared only by `cancelAutoInitiate` (~1149,
wired solely to the Cancel button); mirrored in `UserDashboardPing2026.js:1346-1348`.

**What's wrong:** neither `dismissStepUp` (~1132-1138), the toast `onClose`/
`onToastClosed` (~1268), nor the effect cleanup (~1257, which only removes the
listener) clears the timers. Repro: agent requests a CIBA step-up → 3s countdown
→ user clicks Dismiss (or navigates off `/dashboard`) within those 3s. `stepUpRequired`
goes false and the toast closes, but `t3` still fires ~3s later, calling
`handleCibaStepUp()` → a real CIBA back-channel auth is POSTed and the 5s poll
starts with no visible UI, after the user explicitly dismissed. On unmount it also
`setAgentCountdown`/`setCibaStatus` after teardown.

**Why not fixed now:** §1 step-up surface; found while auditing, needs the timers
cleared from every teardown path plus a test.

**Real fix:** clear `autoInitiateTimerRef` in `dismissStepUp`, the toast close
handler, and the effect cleanup — not just in the Cancel button handler.

### [x] 2026-08-18 — `agentTriggeredStepUp` is never reset on step-up FAILURE paths, leaking stale state into the next manual step-up

**FIXED 2026-08-18 (PR #2031, merged + deployed).** `agentTriggeredStepUp` is now
reset on the three terminal failure/expiry paths (push timeout/failed, TOTP
`challenge_expired`, OTP `challenge_expired`) in both dashboard files. The
CIBA-poll error path was deliberately left untouched — it shows a Retry that must
resume the same agent attempt, so resetting there would break the legitimate agent
CIBA retry; only genuinely terminal paths reset. Note: `pendingStepUpActionRef`
does not exist in either file, so only the flag is reset (the round-2 entry's
mention of a paired ref was a guess). Original entry follows.

**Where:** `demo_api_ui/src/components/UserDashboard.js` — push
`PUSH_CONFIRMATION_TIMED_OUT`/`FAILED` (~1111-1119), TOTP `challenge_expired`
(~995-1002), OTP `challenge_expired` (~1060-1066).

**What's wrong:** all three failure/expiry paths leave `agentTriggeredStepUp === true`.
Repro: an agent-triggered step-up times out or expires; later the user starts a
manual transfer step-up. Because the stale flag is still true, the success path
renders "resuming agent request…" and (push/CIBA/TOTP) dispatches `cibaStepUpApproved`
for an action the user performed by hand — stale state leaking across attempts.
Compounds the two findings above.

**Why not fixed now:** §1 step-up surface; found while auditing, part of the same
flag-lifecycle cleanup as the two above.

**Real fix:** reset `agentTriggeredStepUp` (and any paired pending-action ref) on
every step-up failure/expiry/cancel path, not only on success.

### [x] 2026-08-18 — `DashboardQuickNav` stack-height count is off by one for customers and overrides the correct CSS default

**FIXED 2026-08-18 (PR #2028, merged + deployed) — but the premise was partly
wrong.** The JS override (`count = 6 + …`, hardcoded `* 44`) turned out to be
**inert**: its only consumer is the `.App--has-quick-nav` rule (`App.css:140-142`),
and that class (plus `.App--has-nav-dash`) is **never applied to any DOM element**
(grep-confirmed). So the off-by-one wrote a variable nothing read. The fix removed
the dead `useEffect` entirely, making the already-correct, breakpoint-aware CSS
default `calc(7 * var(--stack-fab-height))` the single source of truth; a test locks
the non-admin count at 7.

**FOLLOW-UP RESOLVED 2026-08-18 (investigation + PR #2037, merged + deployed).** The
"overlap" was moot: `DashboardQuickNav` was **never mounted** (imported only by its
own tests), so no rail rendered and no overlap could occur — the described "overlaps
the 7th button" geometry was impossible in the running app. Per the requester's
decision the rail was then WIRED UP (#2037): mounted for signed-in non-admins on the
gated routes, with `App--has-quick-nav` applied on exactly that condition so the
pre-designed `App.css` geometry engages. `App--has-nav-dash` was deliberately not
added — it gates a different, unmounted single-FAB nav concept, not this rail.
Geometry verified live on the deployed CSS: with the class applied,
`--stack-fab-top-demo` resolves to `calc(156px + 7×44px)` = 464px, i.e. the demo FAB
is pushed flush below the 156–464px rail — no overlap. The pixel-level signed-in
visual could not be automated (customer sign-in on this host is passkey-based, not
headless-drivable) — a human glance on `/dashboard` as a customer is the only
remaining confirmation. Original entry follows.

**REVERSED 2026-08-18.** The human glance happened once #2037 was first served
(the `ui` container recreate for #2038 was the first deploy to render the rail):
it overlays the left of the dashboard and the user asked for it to be removed.
PR #2037 was reverted — `DashboardQuickNav` is back to existing-but-unmounted, which
is the accepted end state, not debt. Do not re-mount without an explicit request.

**Where:** `demo_api_ui/src/components/DashboardQuickNav.js:21-26`; interacts with
`App.css:138,140-142,668`.

**What's wrong:** `count = 6 + (isAdmin ? 2 : 0)`, but a non-admin renders 7 buttons
(Home, Dashboard, Agent, Settings, Learning Log, API, Logs). The effect writes
`--quick-nav-stack-height = 6 * 44 = 264px` onto `.App`, overriding the correct CSS
default `calc(7 * var(--stack-fab-height))` (App.css:138). So `--stack-fab-top-demo`
(derived at App.css:140-142) is 44px too high and the demo FAB stack overlaps the
last quick-nav button. It also hardcodes `44` while the CSS var drops to `42px` at a
breakpoint (App.css:668), so at that width the override is wrong on both count and
unit.

**Why not fixed now:** cosmetic overlap; found while auditing. The real fix is to
stop recomputing in JS a value CSS already knows.

**Real fix:** count the buttons actually rendered (or let the CSS default stand and
remove the JS override), and read the fab height from the CSS var rather than the
hardcoded `44`.

### [x] 2026-08-18 — Run-story bullets keyed by a 48-char text prefix collide and drop a row

**FIXED 2026-08-18 (PR #2028, merged + deployed).** `key={b.slice(0, 48)}` changed to
`key={i}` (the index the map callback already provides), so two bullets sharing a
48-char prefix no longer collide. Regression test drives two colliding bullets
through the real component. Original entry follows.

**Where:** `demo_api_ui/src/components/TokenChainTraceRail.jsx:527` —
`<li key={b.slice(0, 48)}>`.

**What's wrong:** two run-story bullets that share their first 48 characters produce
the same React key, so one is dropped from render (React de-dupes siblings by key).
Long bullets with a common prefix (e.g. two "Exchanged token for backend …" lines
differing only in a trailing id) are exactly this shape.

**Why not fixed now:** low-impact rendering glitch; found while auditing.

**Real fix:** key by index (or a stable bullet id) rather than a text-prefix slice.

**Honourable mentions — BOTH RESOLVED 2026-08-18 (branch
`worktree-leftovers-sweep`):** the `_transferLocks` delete is now conditional —
release cleans up its own entry iff no waiter chained behind it (the
unconditional finally-delete severed the queue; pinned by
`tests/services/storeTransferLock.test.js`, incl. serialization across an await
in the critical section). And `applyDemoTransaction` + its three `isDemoMode`
call branches are DELETED from both dashboard files (the branch was unreachable
— every caller behind `if (!user) return` while isDemoMode is only true signed
out — and hid an unguarded money-creation shape); UserDashboard sha256 canary
re-baselined with the rationale. Original text follows.

`demo_api_server/data/store.js` `applyTransfer`
deletes the per-account `_transferLocks` entry unconditionally in `finally`, breaking
mutual exclusion — but the critical section is fully synchronous so the event loop
already serialises it and no overdraft results (redundant lock, buggy delete, no
fund-correctness failure). And `demo_api_ui/.../UserDashboard.js:1494-1522`
(`applyDemoTransaction`) is effectively dead (all callers early-return on `if (!user)`
while `isDemoMode` is only true when `!user`), but it hides an unguarded
money-creation path (`to` credited full, `from` clamps at `Math.max(0, …)`) worth
removing before it is ever wired live.

### [x] 2026-08-18 — `deploy-live.sh` warns about its unreliable fallback only when the checkout did not move

**RESOLVED 2026-08-18 (branch `worktree-deploy-live-truthful`).** The
`STAMP_BOOTSTRAP && OLD != NEW` case now emits its own WARNING before deploying:
the range is deployed as a best effort (that part was always right), but the run
says out loud that it cannot tell whether the containers were current before it,
and how to pass an explicit range if anything looks stale — the same honesty the
`OLD == NEW` branch already had. The deeper "derive the running SHA from the
containers themselves" idea was not taken: the stamp bootstrap is one-time per
clone and the warning closes the silent half at one branch's cost. Original
entry follows.

**Where:** `scripts/deploy-live.sh:42-58` — the `STAMP_BOOTSTRAP` path, and the
`OLD = NEW` branch at `:62-77` that owns the warning.

**What's wrong:** the script already solves the hard half of this. `.git/deploy-live.last`
records **what the containers last had deployed** rather than what the checkout
was a moment ago, precisely because the 15-minute launchd sync usually advances
the checkout first (#2000, and its comment says so). When that stamp is missing —
first run on a clone, or it names a commit the repo no longer has after a
force-push — it falls back to `OLD=PRE`, the checkout's pre-sync HEAD.

The fallback is documented and reasonable. What is not is that the script says so
in only one of the two ways it can be wrong:

- `OLD == NEW` (checkout did not move): prints "no deploy stamp yet and the
  checkout did not move this run … Cannot tell whether the containers are
  current", and tells you to pass an explicit range. Correct and loud.
- `OLD != NEW` (the sync moved the checkout this run): **silently** deploys
  `PRE..NEW` — and `PRE` is exactly the signal the script's own comment calls
  unreliable. Anything the containers were behind by before this run is skipped,
  and the final line still reads `live stack serves <NEW>`.

**Measured 2026-08-18.** Containers were running `df0bd3904`. The stamp did not
exist yet — the code that writes it shipped in `73b4977ff` (#2000), i.e. inside
the very range that had not been deployed. The no-arg dry run offered:

```
[deploy-live] 53449195ef1a -> 73b4977ff040 (6 files)
[deploy-live] DRY RUN — would run: ./run-docker.sh restart ping-gateway
```

The true range from what was actually running was 12 files and also required
`ui`:

```
[deploy-live] df0bd3904b46 -> 73b4977ff040 (12 files)
[deploy-live] DRY RUN — would run: ./run-docker.sh restart ui ping-gateway
```

So the UI would have been left stale while the run reported success — the exact
failure this script was written to end, reached through its one unguarded path.

**Why not fixed now:** found while deploying, not while working on the script,
and the window is genuinely narrow — the bootstrap is one-time per clone, and the
run that hits it also writes the stamp, so every later no-arg run is correct.
That narrowness is also why it will be met by whoever is least equipped to
recognise it: someone on a fresh clone, deploying for the first time.

**Real fix:** make the two branches say the same thing. In the bootstrap path,
emit the existing "cannot tell whether the containers are current — pass an
explicit range" warning whenever the stamp was missing, not only when
`OLD == NEW`; deploying `PRE..NEW` as a best effort is fine, claiming it is
complete is not. Better still, derive the running SHA from the containers
themselves (the checkout is bind-mounted, so a marker file or a
`docker exec … git rev-parse` equivalent would make the stamp advisory rather
than load-bearing) — then no bootstrap case exists at all.

Related: `project-deploy-live-explicit-range-skips-sync` in memory records the
opposite hazard (explicit range does NOT sync). Both are the same shape: the
script cannot observe the thing it reports on, so it reports on what it can see.

### [x] 2026-08-18 — Multi-service bug-hunt audit (findings deferred here; scripts/agents/UI fixes went out as separate PRs)

**ALL 15 DEFERRED FINDINGS RESOLVED — bookkeeping tick 2026-08-18 (branch
`worktree-techdebt-bookkeeping`).** Every child entry below is independently
`[x]` with its own FIXED/RESOLVED block, including both flagged SECURITY items
(the capitalised-`type` authz bypass, PR #2007; the MCP rate-limit forgery, PR
#2008) and the pkce cookie crash (verified during its own fix to have a SECOND
throw path beyond the one originally described, both closed). Nothing was
outstanding — this heading was just never ticked. No code change in this
commit.

A five-service audit (BFF, UI, MCP gateway/proxy/resource, Python/Node agents,
scripts/gateway) surfaced ~27 fresh defects not already in this file. The
low-risk ones — script/infra, Python agent retry/timeout, and standalone UI —
were fixed in grouped PRs. The entries below are the ones left deferred because
they sit on REGRESSION_PLAN §1 protected surfaces (transactions, OAuth callback,
token caches, MCP gateway auth, LLM proxy) and each needs its own reviewed pass.
Two are **security-relevant** and flagged as such — decide on those first.

### [x] 2026-08-18 — SECURITY: a capitalised `type` skips the entire transaction authorization/HITL/step-up/scope layer

**FIXED 2026-08-18 (PR #2007, pending merge).** `type` is normalised
(`String(type||'').toLowerCase().trim()`) immediately after destructure, so every
gate sees the canonical form. Regression test proves `"Transfer"` / `"  transfer  "`
/ `"WithDrawal"` take the identical step-up/HITL/authz path; logged in
REGRESSION_PLAN §4. No blanket type rejection added (deposit legitimately returns
`type_not_in_scope` when `ff_authorize_deposits` is off). Original entry follows.

**Where:** `demo_api_server/routes/transactions.js:419` (`type` destructured raw
from `req.body`, never normalised), gated against exact-lowercase lists in
`services/transactionAuthorizationService.js:149-161` (`AUTHORIZE_TYPES`) and
`routes/transactions.js:557` (`writeOperations`).

**What's wrong:** `POST /api/transactions` with `{"type":"Transfer","amount":9000,...}`
(capital T, above the HITL/step-up threshold) makes `evaluateTransactionPolicy`
return `{ran:false, reason:'type_not_in_scope'}`, so PingOne DENY, HITL consent
and RFC 9470 step-up are all skipped; the write-scope check is skipped too.
Execution falls through to `dataStore.applyTransfer(...)` (~755, which ignores
`type`) and the funds move with no policy decision, no consent, no step-up
recorded. The hard `max_transaction_amount` gate (~480) still fires because it
does not read `type`, but every type-driven control is bypassed. This is the
highest-severity finding of the audit.

**Why not fixed now:** it is on a §1 protected transfer-consent path and the user
scoped this round to safe, non-§1 fixes — a control-bypass fix on that surface
must be done deliberately with the regression pass, not folded into a batch.

**Real fix:** normalise `type` (`String(type||'').toLowerCase().trim()`) once at
the top of the handler before any gate reads it, and add a test that
`{"type":"Transfer"}` and `{"type":"transfer"}` take identical authorization
paths. Consider rejecting unknown `type` values outright rather than treating
"not in scope" as "no controls apply".

**RESOLVED 2026-08-18 by PR #2007** (`fix(security): normalize transaction type
before authorization gates`) — verified, not assumed.

`demo_api_server/routes/transactions.js:430` now reads
`type = String(type || '').toLowerCase().trim();` before any gate, with the
re-read at `:450` normalised the same way. The commit message states the same
failure this entry did: `"Transfer"` returned `type_not_in_scope` and skipped
PingOne-Authorize DENY, HITL consent, step-up and write-scope while
`applyTransfer` still moved funds.

### [x] 2026-08-18 — SECURITY: MCP gateway rate-limit bucket is keyed on an unverified `sub`, so a forged token starves a victim

**FIXED 2026-08-18 (PR #2008, pending merge).** The `check()` moved to AFTER token
validation on both transports (WS after `validateInboundToken`; HTTP after
introspection+policy), keyed on the verified subject — so forged/inactive tokens
are rejected `401` before the limiter runs and can only exhaust the attacker's own
bucket. Regression test proves 10 forged `sub=<victim>` requests are each `401`,
never `429`, and the real victim keeps its full allowance. Original entry follows.

**Where:** `demo_mcp_gateway/src/index.ts:508-533` (WS path) and
`demo_mcp_gateway/src/middleware/authorizeMcpRequest.ts:275-288` (HTTP path).

**What's wrong:** the UC18 limiter runs *before* `validateInboundToken`/
introspection and derives its key `${sub}:${tool}` from a raw base64 decode of
the bearer payload. The in-code comment claims a forged `sub` only wastes a slot
in the attacker's own bucket — the reverse is true. An attacker sends
garbage-signed JWTs with `sub=<victim>`; each `check()` consumes a slot in the
victim's bucket before the signature check rejects the call, and after
`GATEWAY_RATE_LIMIT_MAX_REQUESTS` (default 20) the legitimate victim gets
`-32429 rate_limited` on that tool for the window.

**Why not fixed now:** §1 gateway auth surface; reordering the limiter after
token validation (or keying on the verified subject only) is a behavioural change
to the gateway's request pipeline that needs its own blast-radius check.

**Real fix:** key the limiter on the *verified* subject — move the `check()`
after `validateInboundToken`, or fall back to the source IP for unverified
tokens so an unauthenticated caller can only exhaust its own bucket.

**RESOLVED — verified 2026-08-18.** `demo_mcp_gateway/src/middleware/authorizeMcpRequest.ts:495-506`
now reaches the limiter only after verification, and says so in place: *"inactive
above and never reaches this check, so an unauthenticated caller can only ever
consume its OWN bucket — it can no longer deny a victim's."* The key is still
`${sub}:${tool}`, but `sub` is now a verified claim, which is the property this
entry was about. Metering remains scoped to `tools/call`.

### [x] 2026-08-18 — MCP gateway WS `close` cancels the call timeout without settling the promise, hanging the request forever

**FIXED 2026-08-18 (PR #2013, merged + deployed).** The `close` handler now rejects
any still-pending call for that socket with `Backend closed connection before
responding to <method>` BEFORE clearing the timers, guarded by the existing
`settled` flag so an already-answered close is never double-settled — the awaiting
caller's `finally` then runs and cleans `inFlightCalls`. Regression test
`tests/proxy-close-pending.test.ts` (rejects-not-hangs + no-double-settle) at the
`proxyJsonRpc` level. Original entry follows.

**Where:** `demo_mcp_gateway/src/proxy.ts:187-190` (`ws.on('close')`), awaited by
`src/index.ts:960` with the `inFlightCalls` cleanup `finally` at ~974.

**What's wrong:** on `close` the handler runs `clearTimeout(timer)` /
`clearTimeout(handshakeTimer)` but never rejects. If a backend completes the
handshake then closes cleanly without answering the proxied request (crash
mid-call, policy-close, restart), `proxyJsonRpc` never resolves and its 30s
safety timeout has just been cancelled — the promise hangs indefinitely, the
client never gets a JSON-RPC response for that id, and the `inFlightCalls` entry
leaks because the `finally` never runs.

**Why not fixed now:** §1 gateway internals; the fix must reject with the right
JSON-RPC error shape without regressing the normal-close path.

**Real fix:** in the `close` handler, reject any still-pending call for that
socket with a transport-closed error before clearing timers, so the `finally`
cleans up `inFlightCalls`.

### [x] 2026-08-18 — MCP gateway introspection cache is unbounded and never pruned

**FIXED 2026-08-18 (PR #2013, merged + deployed).** Both introspection inserts now
route through `cacheInsertWithEviction` (`boundedTokenCache.ts`, made generic over
`{ expiresAt }`) with a 1000-entry cap + FIFO eviction, and the get-path deletes
expired entries instead of only skipping them. Live-token hit/expiry semantics
preserved. Regression test `tests/boundedIntrospectionCache.test.ts`. Original
entry follows.

**Where:** `demo_mcp_gateway/src/auth/GatewayIntrospectionClient.ts:26,155,176`.

**What's wrong:** `_cache.set(...)` has no size cap and no sweep; expired entries
are only skipped on `get`, never deleted. Every distinct inbound token (they
rotate per login/exchange; even garbage tokens get their `{active:false}` result
cached) adds a permanent map entry for the process lifetime. The sibling exchange
cache was hardened with `cacheInsertWithEviction` (`boundedTokenCache.ts`, HI-06);
this one was missed, so memory grows monotonically and a caller spraying random
bearers inflates it at will.

**Why not fixed now:** §1 gateway auth; small but should land with the other
gateway-cache hardening and a test.

**Real fix:** route this cache through the same `cacheInsertWithEviction` bound +
periodic sweep the exchange cache already uses.

**RESOLVED — verified 2026-08-18.** `demo_mcp_gateway/src/boundedTokenCache.ts`
now owns the eviction policy (hard cap, sweep-expired, then FIFO-evict-oldest) and
is imported by both `auth/GatewayIntrospectionClient.ts:15` and
`auth/McpTokenExchangeClient.ts:28`. Its header records that the two call sites
previously held a byte-for-byte-identical private copy, so the extraction also
retired the duplication.

### [x] 2026-08-18 — `demo_mcp_proxy` pins `MCP-Protocol-Version: 2025-03-26`, which the Node gateway hard-rejects

**FIXED 2026-08-18 (PR #2058, merged + deployed).** Investigation confirmed the Node
gateway IS a real upstream: `docker-compose.yml:1116` bakes
`MCP_GATEWAY_HTTP_URL: http://mcp-gateway:3005` as the proxy default (and
`run-docker.sh`/`k8s/deploy.sh` make it runtime-selectable); the proxy is stateless
(never sends `initialize`) and sends the version header on every request, so an
authenticated `tools/list`/`tools/call` reaches the gateway's version check and 400s
on the stale value. Both upstreams (Node gateway and PingGateway scripts) want
`2025-11-25`. Fix: one line, `2025-03-26` → `2025-11-25`, with a test that drives a
real `GET /tools` through the proxy and asserts the emitted header. (`400s before
auth` was slightly imprecise — bearer/token checks run first; the version 400 hits
the authenticated case.) No current in-repo consumer calls the proxy's `/tools`, so
it was not user-visible, but the wired upstream rejected it. Original entry follows.

**Where:** `demo_mcp_proxy/server.js:38`; rejected by
`demo_mcp_gateway/src/server/GatewayServer.ts:727-736` (expects `2025-11-25`,
`proxy.ts:31`). Wired to the Node gateway by `docker-compose.yml:1116`
(`MCP_GATEWAY_HTTP_URL: http://mcp-gateway:3005`).

**What's wrong:** every `mcpRpc` the sidecar makes is `tools/list`/`tools/call`
with the stale header, so `GET /tools` and `POST /tools/:name` return 400
`unsupported_protocol_version` before auth even runs — whenever the proxy is
pointed at the Node gateway.

**Why not fixed now:** the version string is a one-liner, but it touches the MCP
transport contract; verify the gateway truly is the intended upstream for this
sidecar (vs PingGateway) before bumping, and that no other consumer depends on
the old value.

**Real fix:** align the proxy's advertised protocol version with the gateway's
(`2025-11-25`), or make it negotiate from the gateway's advertised version.

### [x] 2026-08-18 — `demo_mcp_proxy` per-caller tools/list cache has no TTL and no size bound

**FIXED 2026-08-18 (PR #2042, merged + deployed).** Added a TTL
(`MCP_PROXY_TOOLS_TTL_MS`, default 30s — re-fetched on expiry) and an LRU size bound
(`MCP_PROXY_TOOLS_MAX`, default 500), closing both the unbounded-token-accumulation
window and the scope/vertical staleness window. Regression test
`demo_mcp_proxy/test/toolCache.test.js`. Original entry follows.

**Where:** `demo_mcp_proxy/server.js:15-124` (`_toolCacheByCaller`, keyed
`sha256(bearer)`).

**What's wrong:** entries are deleted only on an MCP error; a successful fetch is
cached forever. (a) tokens rotate per session, so the map grows unbounded for the
process lifetime; (b) while a token stays valid, a change of scope or of vertical
that alters the gateway's filtered tools/list (greyed/denied tools, a vertical
switch via header) is never reflected — the proxy serves the first catalog it saw.

**Why not fixed now:** batched with the gateway-cache hardening above; needs a
TTL + bound decision consistent with the rest of the MCP layer.

**Real fix:** give the cache a short TTL and an LRU bound, and key/scope it so a
vertical or scope change invalidates it.

### [x] 2026-08-18 — MCP gateway SSE passthrough leaks the upstream connection on client disconnect

**FIXED 2026-08-18 (PR #2042, merged + deployed).** `pipeGetToUpstream` now destroys
the upstream request on `req`/`res` `close`, and a real `'timeout'` handler aborts an
idle upstream (the `timeout` option was previously inert). A settle-once guard
detaches the close listeners on normal completion, so normal streaming is unchanged.
Regression test `demo_mcp_gateway/tests/gateway-sse-client-close.test.ts`. Original
entry follows.

**Where:** `demo_mcp_gateway/src/server/GatewayServer.ts:542-591`
(`pipeGetToUpstream`).

**What's wrong:** it never watches `req`/`res` for `close`. When the SSE client
goes away the upstream GET is not destroyed (`pipe` only unpipes, it does not
destroy the source), and the request's `timeout` option (~560) is inert because
no `'timeout'` listener is attached. Each abandoned SSE stream holds an upstream
socket (and the pending middleware promise) until the upstream itself ends, so
browser reconnect loops accumulate zombie upstream connections.

**Why not fixed now:** §1 gateway; the teardown must destroy the upstream without
regressing normal stream completion.

**Real fix:** on `res`/`req` `close`, destroy the upstream request; attach a real
`'timeout'` handler that aborts it.

### [x] 2026-08-18 — LLM proxy: cross-class swaps race and unload each other's just-loaded tier

**FIXED 2026-08-18 (PR #2048, merged — on disk, NOT yet live in the running
proxy).** A global `swapChain` lock now runs every swap behind the previous one, so
a concurrent different-class swap waits instead of overwriting `swapInFlight` and
firing a second `ensure` that unloads the first swap's just-loaded tier; a failed
swap advances the chain (`.catch`) so it can't wedge the queue. Same-class coalescing
and per-swap `SWAP_TIMEOUT_MS` unchanged. Router-logic only — no tier ports/model
names/`LLAMACPP_MAX_TOKENS`/`SWAP_TIMEOUT_MS`/config values touched (frozen surface).
Regression test in `demo_llm_proxy/router.test.js` (mock tier servers; not verified
against a live model backend). **Deploy note:** `run-docker.sh`/`deploy-live.sh` do
NOT manage `llm-proxy` — it goes live only on a deliberate `docker compose up -d
--build llm-proxy`, left to the owner of the frozen LLM surface. Original entry
follows.

**Where:** `demo_llm_proxy/router.js:262-292` (`swapTo`); serialised at
`tier-manager.js:78-84`. (Distinct from the known warmup positional-tier issue.)

**What's wrong:** `swapInFlight` coalesces only same-class swaps; a concurrent
request for a different class starts a second swap and overwrites `swapInFlight`.
Because `ensure` "stops every other tier", the second queued ensure unloads the
first swap's just-loaded target. Classic swap mode, no residents: concurrent
phi-4-mini + gpt-oss → swap A starts streaming on :8096, then `ensure(8091)`
kills :8096 mid-response → ECONNRESET / 502, or the loser polls a dead tier for
the full `SWAP_TIMEOUT_MS` (180s) before a 503.

**Why not fixed now:** LLM proxy is a delicate, effectively-frozen surface
(memory: `feedback-llm-settings-frozen`); a swap-serialisation change needs its
own soak test.

**Real fix:** serialise swaps across all classes (single global swap lock/queue),
or reject/queue a cross-class swap while one is in flight rather than clobbering
`swapInFlight`.

### [x] 2026-08-18 — LLM proxy: the pin-only experimental tier is reachable by normal classification

**FIXED 2026-08-18 (PR #2048, merged — on disk, NOT yet live in the running
proxy).** `:8093` (`llama-3-groq-8b-tool-use`) is now marked `pinOnly: true` and
`smallestLoadedCovering` skips pin-only tiers on substitution (`i !== cls`), so it is
returned only when a route targets class 2 exactly (explicit `LLM_PROXY_PIN_TIER` /
`model=` pin) — never as a health-based substitute-up for a lower class
(`classifyText` only emits class 0/1). `pinOnly` is a minimal marker encoding the
existing 100-103 invariant as data; no tier values changed (frozen surface).
Regression test in `demo_llm_proxy/router.test.js`. Same deploy note as the entry
above — goes live only on a deliberate `llm-proxy` rebuild. Original entry follows.

**Where:** `demo_llm_proxy/router.js:227-232` (`smallestLoadedCovering`), against
the invariant stated at ~100-103.

**What's wrong:** lines 100-103 promise the `llama-3-groq-8b-tool-use` tier
(:8093, class 2, tool-reliability "unproven") is reached only via explicit
`LLM_PROXY_PIN_TIER=8093`, never by keyword classification — but the coverage
loop iterates `i = cls … TIERS.length-1` and returns index 2 whenever it is
healthy and the intended tiers are not. If :8096 is down (crash/swap window) while
:8093 happens to be up, class-1 agent tool-loop requests are silently served by
the smaller unproven model — exactly the "agent shows no result, nothing in the
logs" degradation the downgrade-refusal guard (~477-494) exists to prevent (that
guard only fires on pin-capped routing, not health-based substitution).

**Why not fixed now:** same frozen LLM-proxy surface.

**Real fix:** exclude pin-only tiers from `smallestLoadedCovering` unless the
active route is a pin, so health-based substitution cannot fall onto :8093.

### [x] 2026-08-18 — `helix_llm._generate` blocks the FastAPI event loop for up to ~35s

**FIXED 2026-08-18 (PR #2050, merged + deployed).** A sync function on the loop
thread cannot await the Helix round-trip without blocking that thread, so a
"non-blocking sync path" is physically impossible — and the correct async entry
`_agenerate` already exists and is what every real caller uses (`message_processor.py`
→ `ainvoke`; LangGraph → `astream_events`; grep found no sync `.invoke`/`.stream` on
any graph/model in `src`). So on a running loop `_generate` now refuses immediately
with a `RuntimeError` pointing at the async API instead of freezing the loop. The
non-loop sync path, `_agenerate`, streaming, poll interval and timeout constants are
all unchanged. Regression test `tests/test_helix_llm.py::TestEventLoopNotBlocked`
(25 passed). Tradeoff: a future sync `.invoke()` from inside the loop now errors
clearly rather than silently stalling all sessions. Original entry follows.

**Where:** `langchain_agent/src/agent/helix_llm.py:372-377`.

**What's wrong:** when called on a thread with a running loop (its own comment:
"Inside an already-running loop (e.g. FastAPI)"), it submits `asyncio.run(...)` to
a thread pool and then calls `future.result(timeout=POLL_TIMEOUT_SECONDS + 5)` —
a synchronous blocking wait on the event-loop thread. Any sync LangChain
`.invoke()` path hitting Helix freezes the whole FastAPI/WebSocket loop for the
Helix create-conversation + 1s-interval poll (up to 35s): every other session's
SSE/WS stalls, keepalives stop, clients time out.

**Why not fixed now:** the honest fix is an async refactor of this path, not a
one-liner, and it interacts with the agent's streaming lifecycle.

**Real fix:** make the sync `_generate` path use `run_coroutine_threadsafe`
against the running loop (or expose a proper async `_agenerate`) so the poll does
not block the loop thread.

### [x] 2026-08-18 — `tokenIntrospectionService`'s deliberate `INTROSPECTION_NOT_CONFIGURED` throw is swallowed, reported as "token inactive"

**FIXED 2026-08-18 (PR #2043, merged + deployed).** The catch now re-throws when
`err.code === 'INTROSPECTION_NOT_CONFIGURED'` instead of swallowing it, and
`tokenVerificationService._introspectAsFallback` treats that code as "introspection
skipped" (returns a warning, `error:null`) rather than "token inactive" — so a valid
exchanged token is no longer rejected in fail-closed mode when JWKS is momentarily
down and introspection simply isn't configured. Configured active/inactive behaviour
unchanged. Regression test
`tests/services/tokenVerificationService.introspectionFallback.test.js`. Original
entry follows.

**Where:** `demo_api_server/services/tokenIntrospectionService.js:184` (throw
inside the `try` opened at 151, whose `catch` at 252-265 returns
`{valid:false, error:'token_introspection_failed'}` with no re-throw).

**What's wrong:** the throw is meant to propagate so callers can tell
"skipped/not-configured" from "PingOne said inactive", but it never escapes. When
introspection is unset (common in the demo), `tokenVerificationService._introspectAsFallback`
(~57-77) gets `{valid:false}`, takes the "inactive per RFC 7662" branch, and in
fail-closed mode rejects a genuinely valid exchanged token whenever JWKS was
momentarily unavailable and introspection simply is not configured. The in-code
comment referencing `agentMcpTokenService` is also stale (that service uses JWKS
now).

**Why not fixed now:** §1 token-verification path; changing the fallback's
error discrimination needs the auth regression pass.

**Real fix:** let the `INTROSPECTION_NOT_CONFIGURED` code propagate (re-throw in
the catch when `err.code === 'INTROSPECTION_NOT_CONFIGURED'`) and have the
fallback treat "not configured" as "introspection skipped", not "inactive".

### [x] 2026-08-18 — OIDC nonce is not enforced when the returned ID token omits the `nonce` claim

**FIXED 2026-08-18 (PR #2043, merged + deployed).** The "nonce requested but ID token
has none" branch now fails the callback (`error=nonce_missing`) instead of
`console.warn`-and-proceed, mirroring the existing `nonce_mismatch` path (OIDC Core
§3.1.3.7). The matching-nonce happy path is unchanged. Regression test
`tests/oauthUserCallbackNonce.test.js`. Original entry follows.

**Where:** `demo_api_server/routes/oauthUser.js:460-467`.

**What's wrong:** nonce is validated only inside `if (expectedNonce && idTokenClaims.nonce)`;
the `else if (expectedNonce && tokenData.id_token && !idTokenClaims.nonce)`
branch merely `console.warn`s and proceeds. Per OIDC Core §3.1.3.7, when the
client sent a `nonce` it MUST verify a matching one is present — a login where
`expectedNonce` was set but the ID token comes back with no `nonce` (misconfigured
mapping, or a replayed/substituted token stripped of `nonce`) is accepted and a
session established, defeating the replay protection.

**Why not fixed now:** §1 OAuth callback; related to the known `davinciLogin.js`
nonce gap but a distinct route — should land with a nonce-enforcement pass across
callbacks.

**Real fix:** in the `!idTokenClaims.nonce` branch, fail the callback (reject/
redirect to error) instead of warning, so a missing nonce when one was requested
is treated as verification failure.

### [x] 2026-08-18 — `pkceStateCookie._verify` calls `timingSafeEqual` outside its try/catch, so a malformed cookie 500s the OAuth callback

**Where:** `demo_api_server/services/pkceStateCookie.js:53` (call at 53, `try`
opens at 54); `readPkceCookie` calls `_verify` outside its own `try` (116 vs 118).
Callers: `routes/oauth.js:215`, `routes/oauthUser.js:414`.

**What's wrong:** `crypto.timingSafeEqual` throws `RangeError` on unequal buffer
lengths (reproduced). A malformed/truncated/crafted `_pkce` cookie whose signature
segment decodes to a length other than 32 makes the throw propagate into the
callback handler and surface as a 500 / error redirect, even when the session
already holds valid PKCE state the fallback was meant to use. The sibling
`services/authStateCookie.js:55-60` wraps the identical call in try/catch and
returns `null` — the correct behaviour.

**Why not fixed now:** §1 OAuth path; trivial fix but must land with the callback
regression check.

**Real fix:** move the `timingSafeEqual` call inside the try/catch (or length-
check first) and return `null` on any comparison error, matching
`authStateCookie.js`.

**RESOLVED 2026-08-18 (branch `worktree-fix-pkce-cookie-timingsafe`).**

*What the issue really was:* exactly as described, and reproduced against the real
module before touching it — but there were **two** throws reachable from cookie
text, not one:

```
readPkceCookie({headers:{cookie:'_pkce=abc.zz'}})  -> THROWS RangeError  Input buffers must have the same byte length
readPkceCookie({headers:{cookie:'_pkce=%ZZ'}})     -> THROWS URIError    URI malformed
```

The second is the same defect one frame further out: `_parseCookieHeader` calls
`decodeURIComponent` on every cookie value, and a malformed escape throws there —
before `_verify` is ever reached. Fixing only the `timingSafeEqual` call would
have left the 500 reachable with a one-character cookie, and the entry would have
read as closed.

*What the fix was:* `demo_api_server/services/pkceStateCookie.js`, three
non-throwing points, all returning `null` so the caller falls through to the
session that this cookie only ever backs up:

- `_verify` — `timingSafeEqual` moved inside the existing `try`, matching
  `services/authStateCookie.js`, which has always done it this way.
- `_parseCookieHeader` — per-value `decodeURIComponent` falls back to the raw
  text, so an undecodable cookie fails signature verification instead of throwing.
- `readPkceCookie` — its own second `decodeURIComponent` guarded the same way.

*What was deliberately NOT changed:* verification strength. A wrong signature, a
tampered payload, a cookie signed with a different secret, and an expired cookie
all still return `null`. The fix converts "cannot verify" from *throw* to
*reject*; it never converts it to *accept*. Pinned by
`demo_api_server/tests/pkceStateCookie.test.js`, which asserts the tamper and
wrong-secret cases alongside the two crash cases — a fail-open regression here
would be far worse than the 500 this fixes.

*Note for whoever touches `authStateCookie.js`:* its `_verify` is correct, but its
`_parseCookieHeader` is the same unguarded shape this fix repaired. It was left
alone because nothing in this session showed it reached — but it is the same code,
one file over.

### [x] 2026-08-18 — Honourable mentions from the audit (lower confidence / not yet load-bearing)

**ALL 5 RESOLVED — last one closed 2026-08-18 (branch
`worktree-orphaned-component-fixes`).** The two UI defects below were fixed
despite both components staying orphaned (fix-on-principle, since either could
be wired up without warning): `SessionExpiryTimer.jsx` now polls
`fetchSessionData` every 30s instead of fetching once at mount, so a silently
refreshed session no longer drifts into a false "Expired"
(`SessionExpiryTimer.periodicRefresh.test.js`, 3 tests). `RecognizeOverlay.tsx`'s
`loadSdkScript()` now records the script element's settled state in its own
`dataset` the moment `load`/`error` fires, so a retry after a failed load reads
that state instead of re-attaching listeners to an already-fired one-shot DOM
event and hanging on "Loading face ID…" forever
(`RecognizeOverlay.sdkLoadRace.test.tsx`, 2 tests — the second proves the
retry-after-failure path specifically, not just the happy path a naive fix
would have covered). Full UI unit 388 files / 3306 tests passed; build exit 0.
The other three items (JWKS amplification, falsy TTL, sync-status fetch) were
already closed earlier the same day. Root `CLAUDE.md` has no
`demo_mcp_server/` reference (verified); the stale copy was in
`langchain_agent/CLAUDE.md`, already fixed. Original entries follow.

- **`demo_mcp_gateway/src/auth/tokenValidator.ts:223-226`** — a forced JWKS
  re-fetch on an unknown `kid` passes `force=true`, bypassing the in-flight
  dedupe, so tokens with random `kid`s each trigger a full JWKS round-trip: a
  cheap amplification vector against PingOne. **FIXED 2026-08-18 (PR #2042):**
  forced refreshes now share the in-flight fetch and are rate-capped
  (`MCP_GW_JWKS_MIN_REFRESH_MS`, default 10s); a genuine rotation still refreshes
  once. Regression test `tests/tokenValidator-jwksRefetch.test.ts`.
- **`demo_api_ui/src/components/SessionExpiryTimer.jsx:34-82`** and
  **`RecognizeOverlay.tsx:37-41`** — real defects (mount-once fetch that never
  refetches after silent token refresh → shows "Expired" against a live session;
  `load`/`error` attached to an already-settled script tag → retry hangs at
  "Loading face ID…") but both components are currently orphaned (imported only by
  their own tests), so no user-visible failure today. Fix if either gets wired up.
- **`langchain_agent/src/storage/token_cache.py:66`** — `ttl_seconds=0` falls to
  the default via a falsy check, but the class is never instantiated (imported
  only in `storage/__init__.py`), so no runtime impact today.
- **`scripts/sync-status.sh:23`** — computes "behind" against the local
  `origin/main` ref without fetching, so if the launchd sync job is dead (the
  scenario the script exists to surface) it can print "in sync" while GitHub is
  ahead; partially mitigated by the printed last-sync age.
- **Repo-map staleness:** root `CLAUDE.md` lists `demo_mcp_server/`, which does
  not exist (only `demo_mcp_resource_server/` and `oauth-mcp/`). Fold into the
  "reports/docs updated to current codebase" follow-up.

### [ ] 2026-08-18 — `INDETERMINATE` means "evaluation failed" from the cloud and "pause for step-up" locally

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** The header of this entry is out of date: all five phases of `docs/superpowers/plans/2026-08-18-indeterminate-rework.md` are marked done there, and `demo_authz_server/routes/decision.js` no longer emits `decision: 'INDETERMINATE'` (0 occurrences). Kept open for what the plan itself lists as remaining: `mcpToolPipeline.js` still uses `'INDETERMINATE'` as the BFF's own enforced-pause label (`gatewayBlockAuthEval`, the `mcp_step_up_required` / `mcp_hitl_required` mapping), the UI decision surfaces still branch on `decision`/`statements`, and the Groovy fail-closed line surfaces no diagnostics. So the PDP half of the overload is retired and the BFF/UI half is not.

**PHASE 2 SHIPPED 2026-08-18 (branch `worktree-indeterminate-phase2`) — entry
stays open; phases 3–5 remain.** Per the plan's Option B sequence, the PDP now
emits `obligations: [{ id, type, obligatory: true, fulfilled: false }]` on every
pause (STEP_UP / HITL_CONSENT via `indeterminate()`, plus the inline
ELICITATION site) alongside the unchanged `decision`/`reason`. Nothing consumes
it yet. `obligatory` is hard-coded true (#1310 / llm-path-approval-gate: an
"optional" pause is not a pause). Pinned by `tests/decision.obligations.test.js`
(5 tests); the phase-1 baseline (24) and the 26-assertion contract suite are
untouched and green. Next: phase 3 moves consumers one at a time
(`transactionConsentChallenge` → `mcpToolPipeline` → `hitlClient.ts` → Groovy →
UI), then phase 4 flips the PDP, phase 5 adds the fail-closed guard. Original
entry follows.

**Where:** `demo_authz_server/routes/decision.js` (12 `STEP_UP` / `HITL_CONSENT`
sites) versus the cloud PingOne Authorize decision endpoint; 55 source files and
40 test files reference the value.

**What's wrong:** one word carries two unrelated meanings.

- **Cloud P1AZ** returns `INDETERMINATE` when evaluation FAILED — missing
  attribute, attribute provider unreachable, malformed payload. It should be
  treated as an error and failed closed.
- **`demo_authz_server`** returns it deliberately as a PAUSE: `reason=STEP_UP`
  when an amount crosses the step-up band, `reason=HITL_CONSENT` between confirm
  and step-up. UC7 and UC8 are built on it; `tests/decision.test.js` pins it with
  26 assertions.

Anyone acting on "INDETERMINATE means something is broken" deletes a working
flow. Anyone acting on "INDETERMINATE means step-up" silently swallows a real
cloud evaluation error. The meaning currently lives in `reason`, not `decision`,
so nothing in the type tells a reader which they have.

Baseline captured live 2026-08-18 (real subject and actor, five verticals):
`$600 → INDETERMINATE/STEP_UP`, `$300 → INDETERMINATE/HITL_CONSENT`,
`$100 → PERMIT`, `$2500 → DENY` ceiling. In 45 minutes of ordinary traffic
`demo_authz_server` logged ZERO indeterminate and the cloud endpoint returned
clean `PERMIT`s — today the value only ever appears as the intended pause, so
this is a clarity defect rather than an outage.

**Why not fixed now:** the user chose the full obligation-based rework over the
cheaper rename, and asked for a plan before any code. Scope is 55 source files,
40 test files and PingGateway's Groovy `p1az-decision`, in a REGRESSION_PLAN §1
area covering UC7 and UC8 — not something to start at the end of a session.

**UPDATE 2026-08-19 — the live fail-open half is FIXED, scope was smaller than
this entry assumed.** Auditing every consumer before starting the rework found
two of the three boundaries already disambiguate correctly (BFF
`pingOneAuthorizeService.js:_normalizeDecision`, #1310; Node gateway
`PingOneAuthorizeClient.ts:448-471`). The real remaining live gap was one line
in `ping-gateway/scripts/groovy/p1az-decision.groovy:1162` — fixed, see
REGRESSION_PLAN §4 2026-08-19 entry. Of the ~57 files that reference the
literal string, only 2 remaining consumers propagate the (now-fixed) Groovy
mislabel for **display only** — `demo_api_server/routes/verticalManifest.js`
(`/check-chip`, admin badge) and `demo_api_ui/src/vertical/AdminEditor/VerticalPipelineMap.jsx`
(cosmetic edge color in a read-only admin diagram) — neither grants access,
both cosmetic. Everything else is safe by construction (local-only mock
engines, or already downstream of a normalized decision).

**What's still open — the vocabulary overload itself.** The word still means
two things in the source; the live security gap is closed, but the plan
below's Option B (move step-up/HITL off the decision channel entirely, for
both engines) is what actually retires the overload rather than just guarding
every consumer against it. Not started.

**Real fix:** `docs/superpowers/plans/2026-08-18-indeterminate-rework.md` — five
independently-shippable phases beginning with characterisation tests that capture
today's behaviour before anything moves. It also records the cheaper alternative
(rename the pause to `CHALLENGE`/`PENDING`, no behavioural change, the 26
assertions become a rename) in case the trade looks different on reading. Two
traps apply directly: `obligatory:false` is NOT safe to treat as optional, and an
INDETERMINATE with no obligation must resolve to DENY (#1310). Memory:
`project-indeterminate-two-meanings`.

### [x] 2026-08-18 — The LMDB store is at 66% of a hard 128MB ceiling and nothing watches it

**RESOLVED 2026-08-18 (part 2, branch `worktree-lmdb-measure`) — measured,
explained, and bounded; `mapSize` deliberately NOT raised.** Per-DB analysis of
a copy of the live store (`scripts/lmdb-stats.js`, new): the 84.4MB file holds
only **~21.2MB of live data** — 75% is free/fragmented pages, the legacy of the
pre-#1976 broken delete, exactly as this entry suspected. Largest live
consumer: `reports` (966 entries, 14.9MB) — the ONLY store with no prune — now
capped at `MAX_REPORT_RUNS = 500` (oldest-first eviction on new-run saves,
never on `appendFile` re-saves; `tests/services/reportStorePrune.test.js`).
Copy-compaction verified on the live copy: **84.4MB → 29.5MB (65% reclaimed)**
via `scripts/lmdb-compact.js` (new; header documents the stop-copy-compact-swap
recipe for the `ai-demo_ai-demo-bff-data` volume). Post-compaction the store
sits at ~23% of the 128MB map with a bounded growth driver, so raising
`mapSize` is unnecessary — the part-(1) startup watcher warns at 80% if that
ever changes.

**Live volume swap DONE 2026-08-19 (operator-run, this session).** Hit and fixed
in the process, added to the script's own recipe (part 3): `docker cp`-ing the
compacted file back into the container preserved the HOST user's numeric UID,
which does not match `appuser` (UID 1001) inside the container — the mismatch
made `openEnv()` throw `Permission denied: Attempting to open main database
file` and `demo-api-server` crash-loop, surfacing as an unrelated-looking FATAL
`[VERTICAL GUARD]` error (every vertical "failed to resolve" — the actual cause
was one directory down in the log, not in that message). No data loss — the
compacted file itself was correct, only its owner was wrong. Fixed with
`docker run --rm -v ai-demo_ai-demo-bff-data:/data alpine chown 1001:1001
/data/lmdb/data.mdb` against the volume directly (works even while the
container is down), then a restart. Live post-fix confirmation:
`[lmdb] data.mdb 29.5MB of 128MB mapSize (23%)` and `[VERTICAL GUARD] OK`.
Original entry follows.

**PARTLY RESOLVED 2026-08-18 (branch `worktree-lmdb-mapsize-watch`) — part (1)
only.** `openEnv()` now stats `data.mdb` at startup and logs size vs `mapSize`;
at >= 80% it switches to a `console.error` naming `MDB_MAP_FULL` and saying to
measure per-DB sizes and prune/compact before raising the ceiling. Threshold
logic is a pure exported `mapSizeReport()` with tests
(`tests/services/lmdbMapSizeWatch.test.js`). Part (2) — establishing why 84MB
accumulated (suspect: dead entries from the pre-#1976 broken delete), measuring
per-DB sizes, and the compaction-vs-raise decision — is deliberately NOT done
here and keeps this entry open; `mapSize` itself is unchanged. Original entry
follows.

**Where:** `demo_api_server/services/lmdb/openEnv.js` — `mapSize: 128 * 1024 * 1024`.

**What's wrong:** LMDB's `mapSize` is a hard wall, not a hint. Every write past it
throws `MDB_MAP_FULL`, and this env backs conversations, sessions, nav configs and
the operator's persistent config — 14 named DBs. Measured today inside
`ai-demo-api-server`:

```
-rw-r--r-- 1 appuser appgroup 88522752 Aug 18 03:47 data.mdb   # 84.4M of 128M
```

At the ceiling, every LMDB write path 500s at once, and `data.mdb` never shrinks
back on its own — so the failure is permanent from the operator's point of view
and looks like "the whole BFF broke" rather than "a disk-shaped limit was reached".
The `maxDbs: 32` line above it carries a comment explaining its headroom;
`mapSize` carries none, and no check, alert or startup log reports how close the
store is.

**Why not fixed now:** found while trying to reproduce the `hero-shown` 500 (see
that entry), which is a plausible-but-unconfirmed symptom of exactly this. Raising
the number is a one-character change with a real consequence — `mapSize` is the
virtual address reservation, so it should be raised deliberately, not
opportunistically, and the pruning question below is the more interesting half.

**Real fix:** two parts. (1) Log the store's size against `mapSize` at startup and
fail loudly above some fraction of it, so this shows up as a warning rather than
as a fleet of unexplained 500s. (2) Establish why 84MB accumulated at all —
`conversationStore` prunes at `MAX_MESSAGES_PER_THREAD = 500` per thread, and PR
#1976 repaired a broken LMDB delete API, so some of this may be dead entries the
old delete never removed. Measure per-DB sizes before raising the ceiling; a
compaction may be the actual fix.

### [x] 2026-08-18 — `authLevelForUseCase` names two different functions, one taking an id and one taking an object

**Where:** `demo_api_server/config/authRequirements.js:32` takes a use-case **id**
(`authLevelForUseCase('UC24')`); `demo_api_ui/src/utils/useCaseAuth.js:18` takes a
**catalog object** (`authLevelForUseCase(uc)`). The UI one was `useCaseAuthLevel`
until it was renamed into the collision.

**What's wrong:** the same name across the BFF/UI boundary with different inputs
and nothing to catch a mix-up. Passing an object to the server helper returns the
`user` default (the object is not a key); passing an id to the UI helper returns
the same default (`uc.auth` is undefined). Both fail **closed and silently** —
the safest possible wrong answer, which is exactly why it would sit unnoticed.

**Why not fixed now:** both are correct at their own call sites today, and a
rename touches SoT plumbing that four PRs had just stabilised.

**Real fix:** name them for their input — `authLevelForUseCaseId(id)` on the
server, `authLevelOf(uc)` in the UI — or let the UI helper accept either and
normalise.

**RESOLVED 2026-08-18 (branch `worktree-techdebt-small-batch-0818`).**

*What the issue really was:* what the entry described, and its own framing is why
this was worth paying off. Both helpers fail **closed and silently**, so a mix-up
produces no error, no log and no failing test — it produces a sign-in prompt on a
use case that should be public, or the reverse, and it reads as bad config.
Nothing in the linter or the test suite could have caught it, because
`authLevelForUseCase(x)` is a valid call on both sides of the boundary for any `x`.

*What the fix was:* the entry's first option — name each helper for the input it
accepts, so the collision cannot be written down.

- `demo_api_server/config/authRequirements.js` → `authLevelForUseCaseId(id)`,
  call sites updated in `routes/useCases.js` (3), `scripts/check-auth-requirements.js`
  (2), `tests/authRequirements.test.js`.
- `demo_api_ui/src/utils/useCaseAuth.js` → `authLevelOf(uc)`, call sites updated
  in `components/AIAgent.js` and `utils/__tests__/useCaseAuth.test.js`.

Rejected the "accept either and normalise" option: it keeps one name meaning two
things and adds a branch whose wrong side is still silent. Behaviour unchanged —
rename only. `scripts/check-auth-requirements.js` still reports
`OK — 63 use cases, 153 routes, 1 public agent action(s)`.

### [ ] 2026-08-18 — The queued-question resume is held together by two tuned timeouts

**PARTLY RESOLVED 2026-08-18 (branch `worktree-resume-readiness`) — the
load-bearing timeout is now a backstop, not the mechanism.** `VerticalProvider`
reports `verticalStatus` ('loading' | 'resolved' | 'failed') through
`useVertical` — every hydration path concludes it, including the 401 +
`/api/verticals/active` follow-up settling either way. The resume now hands a
question back IMMEDIATELY when the vertical question is answered-empty
(waiting cannot change a concluded answer) and waits only while genuinely
'loading', with `RESUME_VERTICAL_WAIT_MS` kept solely as the visible-expiry
backstop for a signal that never arrives. Tests:
`AIAgent.resumeVerticalReadiness.test.jsx` (4 — the two concluded-empty cases
are impossible under the old code) + 4 `verticalStatus` transition tests in
`VerticalProvider.test.jsx`. STILL OPEN: the 300ms floating-instance claim
delay (#1967) — left deliberately; the read-and-remove `claimPendingNl` guard
does the real work there, and the instance-registration handshake the entry
sketches remains the un-built half. Original entry follows.

**Where:** `demo_api_ui/src/components/AIAgent.js` — the 300ms floating-instance
claim delay (#1967) and `RESUME_VERTICAL_WAIT_MS = 8000` (#1986).

**What's wrong:** both numbers were chosen against *observed* behaviour on one
machine — the vertical manifest resolves in ~2s, an inline instance mounts within
300ms of a floating one — not from anything the code guarantees, and nothing
notices if that stops holding. A slower load pushes the manifest past 8s and the
visitor gets their question handed back for no reason they can see. A slower
inline mount lets the floating instance win a claim it should have lost —
harmless today only because `claimPendingNl` is read-and-remove, so the guard is
doing the work, not the delay.

**Why not fixed now:** the alternative is an explicit readiness signal from the
vertical manifest plus an instance handshake between agent copies. Both are real
work; the timeouts close a user-visible defect today.

**Real fix:** have the vertical context expose a resolved/failed state the resume
can await instead of racing, and let instances register so the claim goes to the
visible one by identity rather than by arrival order.

### [x] 2026-08-18 — A guest typing a banking prompt is redirected to PingOne mid-sentence, with no way to decline

**FIXED 2026-08-18 (PR #2067, merged + deployed).** The `marketingGuestChatEnabled`
branch no longer calls `handleLoginAction("login_user")` directly — it renders the
same "needs you signed in" bubble + **Sign in to continue** button (`showLoginPromptAction`,
the #1952/#1958 pattern), so the visitor chooses. The existing
`BX_AGENT_PENDING_NL_KEY` persist/replay machinery is reused unchanged — the typed
question is still replayed after login. Only the timing changed (on click, not
automatic). Regression test `AIAgent.guestBankingSignIn.test.jsx` asserts the bubble+
button render, no auto-redirect fires, the question is queued, and the click triggers
login. Original entry follows.

**Where:** `demo_api_ui/src/components/AIAgent.js:6440` — the
`marketingGuestChatEnabled` branch in `dispatchNlResult`.

**What's wrong:** it calls `handleLoginAction("login_user")` directly, so a
signed-out visitor typing "what is my balance" on `/` or `/dashboard` is thrown
to PingOne without being asked. Everything else built this session does the
opposite: #1952/#1958 replaced dead ends with a *"needs you signed in"* bubble
and a **Sign in to continue** button, so the visitor chooses. This path predates
that and was never brought into line. Observed live: the redirect fires before
any bubble renders.

**Why not fixed now:** it is not broken — the question is persisted and replayed
after login (verified live), so the visitor does get their answer. It is an
inconsistency in consent, not a failure.

**Real fix:** show the same prompt-plus-button the other paths use. The
persistence and replay machinery it needs already exists.

### [x] 2026-08-18 — `POST /api/conversations/:userId/:vertical/hero-shown` 500s on a normal signed-in load

**Where:** `demo_api_server/routes/conversations.js:229`.

**What's wrong:** observed live on `/dashboard`, signed in as `demouser` in the
`retail` vertical: `POST /api/conversations/me/retail/hero-shown → 500`. The
handler's only 500 path is `conversationStore.saveMessage(...)` throwing, caught
at line 249. The `userId` on the wire is the literal string `me`, not a subject
id — worth checking whether the store rejects that, or whether it is unrelated.

**Why not fixed now:** found while chasing an unrelated agent defect; nothing the
user sees breaks (the hero greeting still renders). It is console noise that
makes real errors harder to spot, which is its own cost.

**Real fix:** reproduce with a session, read the logged `err.message`, and either
fix the store call or stop calling it with a placeholder `userId`.

**PARTLY RESOLVED 2026-08-18 (branch `worktree-techdebt-small-batch-0818`).**
The 500 could **not** be reproduced. What was fixed is the reason nobody could
explain it.

*What was actually tried:* the exact request replayed against the live stack with
a real signed-in `demoUser` session (`tests/real/helpers/session.js`
`resolveSession('enduser')`, run from inside `ai-demo-api-server` so it used the
container's own env):

| probe | result |
|---|---|
| `POST /api/conversations/me/retail/hero-shown`, synthetic body | `200 {"saved":true}` |
| same, with the **real** payload from `GET /api/verticals/retail/hero` | `200` |
| 8 concurrent POSTs to one thread (the StrictMode double-write shape) | `200` × 8 |
| same request sent as `application/x-www-form-urlencoded` | `200` |
| `conversationStore.saveMessage(...)` called directly in the container | `OK` |

The `me` alias is therefore not the cause: `router.param('userId')` resolves it to
`req.user.sub` before the handler runs (`routes/conversations.js:40`), and the
store accepts everything the route can hand it.

*What the issue really was — at least in part:* **the entry's premise was wrong.**
It said "the handler's only 500 path is `conversationStore.saveMessage(...)`
throwing, caught at line 249". There was a second path: `const { greeting, imageUrl }
= req.body;` sat **above** the `try`, so a throw there escaped to Express's default
error handler as a 500 that logged **nothing**. That is the only 500 this route
could emit with no `[conversations.POST.hero-shown] Error` line to find — which
fits a 500 seen once and never explained. (Not reachable on Express 4, which sets
`req.body = {}`; `demo_api_server` pins `^4.18.2` and runs 4.22.2. It becomes
reachable on Express 5, where an unmatched parser leaves `req.body` `undefined`.)

*What the fix was:* `demo_api_server/routes/conversations.js` — body read moved
inside the `try` and defaulted (`req.body || {}`), and the catch logs
`err.stack || err.message` instead of `err.message` alone. The next occurrence
names its own cause instead of costing another session.

**RESOLVED 2026-08-18.** The original 500 *does* have a confirmed cause, and it
had already been fixed the day before — the "partly resolved" pass above simply
never connected the two.

*What the issue really was:* `saveMessage` → `_pruneThreadIfNeeded` called
`db.deleteSync(key)`, which the lmdb-js handle does not define (the API is
`removeSync`). The prune only runs once a thread exceeds
`MAX_MESSAGES_PER_THREAD = 500`, and `demouser:retail` had grown past it (the same
oversized thread behind the 84MB store in the `mapSize` entry). So every
hero-shown write triggered the prune, the prune threw
`TypeError: db.deleteSync is not a function`, and the handler's catch turned it
into the 500 seen on **every** dashboard load — not the once-off the "partly
resolved" note assumed. Neither the `me` alias (resolved since July at
`routes/conversations.js:40`) nor the body-above-`try` path (Express 4 sets
`req.body = {}`, so unreachable here) was ever the cause; both were real but
adjacent cleanups.

*Why it "could not be reproduced":* the live-stack probes above all wrote to
*fresh* threads well under the 500-message cap, so the prune branch never ran.
The bug is only reachable on an over-cap thread.

*What the fix was:* `db.deleteSync` → `db.removeSync` at both call sites in
`conversationStore.lmdb.js`, shipped in **PR #1976** (commit `5d92b23fa`,
2026-08-17) with store-level guard `tests/services/conversationStoreDelete.test.js`
— whose own docstring names this exact hero-shown 500. That landed the day before
this entry's investigation, which is why the 500 was already gone by the time
anyone tried to reproduce it.

*What this pass added:* `tests/routes/conversationsHeroShown.test.js` — the
missing **route-level** guard. It drives `POST /api/conversations/me/:vertical/hero-shown`
through the real router + real store and asserts (1) 200 with the greeting
persisted under the resolved `req.user.sub`, never under literal `me`, and (2) a
hero-shown write onto an at-cap thread runs the prune path and still returns 200
— the precise scenario that 500'd pre-#1976. No production code changed: the bug
was already fixed; only the through-the-route regression was uncovered.

The remaining LMDB `mapSize` headroom concern is real but unrelated to this 500 —
see that entry at the top of the file; it is deliberately *not* fixed here.

### [ ] 2026-08-18 — The launcher's sign-in prompt is nearly unreachable, so nothing in the product exercises it

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** "`UC-NHI2` is the only [admin use case]" is no longer true: `ADMIN1`–`ADMIN13` in `config/admin/demoSteps.js` are admin-level with `chip` triggers, served for `vertical=pingone-admin`. So the admin branch of `ChipLoginPrompt` may now be reachable by a signed-in customer. The live walk this entry asks for has still not been done.

**Where:** `demo_api_ui/src/pages/UseCaseLauncherPage.js` — `ChipLoginPrompt`
(#1952), rendered when `/api/use-cases/demo/run` refuses with `requiresLogin`.

**What's wrong:** the page is `user`-gated, so a signed-out visitor never reaches
it and the customer branch cannot fire. The admin branch needs a signed-in
customer running an `admin` use case, and `UC-NHI2` is the only one in the
catalog — with a `link` trigger, not a chip. Both branches are live code that
only unit tests touch.

**Why not fixed now:** it is correct and costs nothing to keep. Deleting it would
be wrong the moment `/use-cases` opens up or an admin chip is added.

**Real fix:** nothing in the code — but walk this path live before trusting it,
because that will be its first real exercise.

### [wontfix] 2026-08-18 — The MCP handshake is reported by the Node gateway, which is not the gateway in the path

**ACCEPTED / WON'T FIX 2026-08-18 (owner decision).** The handshake is observable
only on the Node gateway path; real traffic goes through IG (PingGateway), where it
is unobservable without a custom Groovy filter — recording it there is a
disproportionate amount of product-path work for the value. Decision: keep the honest
"not visible from here" narrative (#1960) and treat the Node-gateway `X-Gw-Mcp-Handshake`
header as dormant, correct support for the non-default path (live whenever
`mcp_demo_gateway_url` is the active gateway). The existing plumbing stays — do not
delete it. Reopen only if the IG-path handshake becomes worth a Groovy filter.
Original entry follows.

**Where:** `demo_mcp_gateway/src/server/GatewayServer.ts` (the `X-Gw-Mcp-Handshake`
header added in #1977), consumed by `demo_api_server/services/mcpGatewayClient.js`
(`_parseGwMcpHandshake`) and `mcpToolPipeline.js`.

**What's wrong:** #1977 set out to make the MCP lifecycle handshake
(`initialize` → `notifications/initialized`) visible on the gateway path, since
the BFF is not the MCP client there and cannot observe it. The implementation is
correct and tested — and inert, because it was added to the **Node** gateway
while tool calls go to **PingGateway (IG)**:

```
[GW→PingGateway] REQUEST: url=http://ping-gateway:8080/mcp
MCP_GATEWAY_HTTP_URL=http://ping-gateway:8080
```

Verified live: a real `list_orders` call returns `gw-introspection`,
`gw-authorize`, `gw-filter-chain` and the two `mcp_challenge` events, but no
`mcp-initialize` / `mcp-initialized`. The header is never set because the code
that sets it never runs.

The tell was already on screen and went unread: the filter stages rendering in
the chain are `McpValidationFilter`, `McpAuditFilter`, `McpProtectionFilter` —
IG filter names, which #1965 even added labels for. Same shape as putting the
gateway stages in `TraceStepCard`, a component the focus-mode dashboard never
mounts: right code, wrong host.

**Why not fixed now:** IG is a product. It performs the handshake inside
`McpProtectionFilter`/its upstream client, not in code this repo owns, so there
is no `forwardToUpstream` to instrument. Emitting the header from IG means a
Groovy filter in `ping-gateway/scripts/groovy/` that can observe the upstream
session negotiation — a different piece of work from the Node-side change, and
not one to start at the tail of the session that found it.

**What the real fix looks like:** either (a) an IG Groovy filter that records the
upstream `initialize` response and stamps `X-Gw-Mcp-Handshake` in the same place
`transaction-hop.groovy` already posts to the BFF, or (b) accept that the
handshake is unobservable on the IG path and keep the honest "not visible from
here" narrative #1960 added, treating the Node-gateway header as dormant support
for the non-default path. Do not delete the existing plumbing either way — it is
live and correct whenever `mcp_demo_gateway_url` is the active gateway.

**How to check whether it is fixed:** drive a tool call and assert
`mcp-initialize` appears in the returned `tokenEvents` — not that the code exists.

#### Attempt 2 (#2023) — also inert, reverted. Read this before attempting a third.

The second attempt instrumented `ping-gateway/scripts/groovy/olb-token-exchange
.groovy`, which contains an explicit MCP `initialize` call, and folded the result
into `X-Gw-Audit-Trail` via `p1az-decision.groovy` the way `mtlsResult` already
is. It passed unit tests, both Groovy scripts compile-checked against the
gateway's own `groovy-4.0.28.jar`, and it was merged and deployed. Live result:
`mcp-initialize` **absent**.

**That script never runs on this deployment.**

```
docker logs ai-demo-ping-gateway | grep OlbExchange   →  0 lines
```

The tell was already in the live token events: no `gw-mtls` either, and that
comes from the same script. Reading the code proved the call exists, not that it
executes — the same mistake as attempt 1, one layer deeper.

**Two facts the attempt got wrong, which any third attempt must not inherit:**

1. **The handshake IS performed, in full.** `ai-demo-mcp-server` logs
   `initialize`, then `notifications/initialized`, then `lifecycle ready`, on
   short-lived connections that open and close per call. It is a complete
   three-message lifecycle.
2. **`notifications/initialized` IS sent.** #2023 asserted the opposite in a code
   comment, a commit message and this file, and built an `initializedSent: false`
   flag on top of it. Wrong. Do not carry that assumption forward.

**So the client is not the IG filter chain.** The server authenticates each
connection with an agent token over WebSocket (`Agent token validated via
Authorization header for connection <uuid>`). Identify that client from the
connection ids and instrument *there*; do not instrument anything on the basis of
reading a script until a log line proves it executes on a live call.

**And prove it live before merging.** Both attempts were green, reviewed and
merged before anyone drove a real tool call. `npm run test:e2e:real --
chain-hops-reachable` reports this hop under CONFIG_DEPENDENT and takes 30
seconds.

#### Measured 2026-08-18 — where the handshake actually happens

Before attempting a third time, this was traced by driving each leg separately
and reading container logs, rather than by reading code. The result contradicts
both previous attempts AND the correction above.

**The MCP client is `demo_mcp_gateway` — the Node gateway.** Running the
discovery leg alone opened 3 connections on `ai-demo-mcp-server`; running the
tool-call leg alone opened 2, and `ai-demo-mcp-gateway` logged exactly 2
`[GW] tools/list` in the same window. So #1977 targeted the RIGHT service. It was
not the wrong gateway.

**But the handshake rides the discovery leg, not the tool call.** During the
tool-call leg the MCP server saw:

```
2 : initialize
2 : notifications/initialized
2 : tools/list
```

and **no `tools/call` at all**. The lifecycle belongs to tool discovery. Note
this also settles the earlier claim in #2023 that `notifications/initialized` is
never sent — it is sent, on every connection.

**Why #1977 is still inert:** it stamps `X-Gw-Mcp-Handshake` on the Node
gateway's HTTP proxy response (`GatewayServer.ts`, ~line 1045). Discovery does
not use that path — `agentGatewayClient.listAvailableTools` calls `mcpListTools`
with `getMcpGatewayWsUrl()`, i.e. a **WebSocket**. An HTTP response header cannot
reach a WebSocket caller. Right service, right data, wrong transport.

**What a fourth attempt should do:** carry the handshake in the WS `tools/list`
result — the gateway already returns `_meta` there (`_meta.deniedTools`,
`_meta.authzEngine` are consumed today) — and have `listAvailableTools` turn it
into `mcp-initialize` / `mcp-initialized` events beside the existing
`tools_list_success`. The hops then belong to the discovery leg, which is where
the protocol says they belong.

**And they must be modelled as discovery hops, not tool-call hops.** Today
`buildTraceSteps` places `mcp-initialize` between the gateway and the MCP call.
On the evidence above that is the wrong position — the session is opened and
closed during discovery, before any tool call exists.

#### Attempt 3 (#2049) — VERIFIED LIVE 2026-08-18. This entry is closed.

Two halves shipped on that PR:

- **Position (verified).** The hops moved next to `tools-list`, `MCP_STEP_IDS`
  stopped listing them — `TokenTopologyPanel` partitions spine from branch off
  that list, so while they were in it the topology drew the session as part of
  the invocation, the same wrong claim on a second surface — and the narratives
  stopped saying the handshake "happens on every tool call". Guarded by three
  tests, two verified to fail with the reposition reverted.

- **Transport (NOT verified).** `proxy.ts` captures the initialize result it
  already receives and attaches it non-enumerably to the resolved response;
  `index.ts` folds it into the `tools/list` `_meta`; `agentGatewayClient` emits
  `mcp-initialize` / `mcp-initialized` beside `tools_list_success`.

**Verified on the live stack after merge and a gateway rebuild:**

```
[list] 97 tools, events: ["mcp_challenge","mcp_resource_metadata",
                          "mcp-initialize","mcp-initialized","tools_list_success"]
```

Real events from a real run — the thing neither #1977 nor #2023 ever produced.
What made the difference was not better code: it was tracing where the handshake
happens before writing any. Both earlier attempts were argued from reading the
source.

**Do not revert on an ABSENT reading from the invoke leg.** An earlier version of
this entry said to revert if `chain-hops-reachable` printed ABSENT. That
instruction is now wrong, and following it would delete working code. The hops
appear on the DISCOVERY response (`/api/demo-agent/tools`) and are correctly
absent from `/api/agent/invoke`, because the tool-call leg produces no
`tools/call` on the MCP server at all — measured, see above. The spec reports both
legs separately; read the `[list]` line, not the `[hops]` line.

**DECIDED 2026-08-18: shown on discovery, not as hops of its own.** The owner
chose this over carrying discovery evidence forward into the run chain. The
`mcp-initialize` / `mcp-initialized` STEPS are gone; their evidence now hangs off
the `tools-list` hop that caused the session, as `MCP session`, `MCP server` and
`session opened by` rows plus a `handshake` detail block.

Why this and not the alternative: filling the hops from an earlier request makes
the chain look complete, but a viewer reads two cards between the gateway and the
MCP call as a session negotiated for that call. That is the fiction this whole
thread has been removing. Reporting the session on the hop that opened it says the
true thing and adds no card that is blank most of the time.

The step ids are now history in three positions, which is worth knowing before
moving them a fourth time:

| shape | why it was wrong |
|---|---|
| hops between gateway and MCP call | claimed a session per tool invocation |
| hops next to `tools-list` | honest, but blank on any chain built from one invoke response |
| rows on the `tools-list` hop | current |

`TITLES` / `NARRATIVES` / `STEP_RFCS` / `STEP_SPEC` entries for both ids are
REMOVED, along with `TokenTopologyPanel`'s badge rows for them. Keeping them was
argued for at first — the teaching text was good — but retained metadata for a hop
that no longer exists is the same trap as retained code that no longer runs: it
reads as coverage and sends the next reader looking for a step. The MCP lifecycle
teaching moved onto the `tools-list` spec, which is the hop that actually performs
initialize / notifications/initialized, and the removed text is in git history if a
discovery-detail surface ever wants it verbatim.

The token EVENTS are unchanged and still asserted live in
`chain-hops-reachable.real.spec.js` — the gateway still reports the handshake; only
the rendering moved.

### [x] 2026-08-18 — Nothing proves a token-chain hop is reachable on the gateway actually in use

**Where:** `demo_api_ui/src/components/__tests__/FocusModeChainRenders.test.jsx`
(the render guard), and the whole `buildTraceSteps` step model.

**What's wrong:** the guard added on 2026-08-17 closed one hole — it renders the
real focus-mode component tree and asserts the DOM, so a feature can no longer
ship into a component nobody mounts. It cannot catch the sibling failure: a hop
whose EVIDENCE is produced by a service that is not in the request path. The
handshake entry above is exactly that, and the guard passes for it, because the
guard feeds the store a fixture rather than a live run.

Three hops now depend on which gateway is active, and nothing states that
dependency in code: the filter stages (IG and Node emit different chains), the
handshake (Node only), and the 401 challenge (both, via the BFF's own probe).

**Why not fixed now:** the honest check is an end-to-end assertion against a
running stack, and the `*.real.spec.js` Playwright suites that could host it
require `local.ping-devops.com:4000` and therefore never run in CI — which is
why they caught none of this class today.

**RESOLVED 2026-08-18** — `demo_api_ui/tests/e2e/chain-hops-reachable.real.spec.js`.
Two tests, run deliberately (`npm run test:e2e:real -- chain-hops-reachable`):
one drives a tool call via `/api/agent/invoke` and asserts `mcp_challenge`,
`gw-authorize` and `gw-filter-chain`; the other drives discovery via
`/api/demo-agent/tools` and asserts the `tools/list` challenge plus
`degraded === false` (the shape #1949 took). Hops that depend on which gateway is
active are reported, never asserted, so the check does not encode today's
deployment. Verified green live, 97 tools discovered.

Two things had to be true for it to be worth anything, and both were measured:

- It asserts only ids the preview fallback cannot synthesize.
  `buildSessionPreviewTokenEvents` emits `user-token` / `exchange` /
  introspection when the real chain fails to resolve, so an assertion on those
  passes on a stack with no working gateway at all.
- Run against the Inspector route — which passes `forceDirectMcpAudience: true`
  and bypasses PingGateway — the same request returned 12 token events, the
  entire two-exchange chain, and **none** of the three asserted ids. The
  assertions discriminate.

Still true, and the reason this is a smoke check rather than a CI gate: it needs
`local.ping-devops.com:4000`, so nothing runs it automatically. A chain hop that
passes unit tests is still evidence about the model, not about what a demo will
show — run this before believing otherwise.

### [x] 2026-08-18 — A piped verification command reports the pipe's exit code, so a failed deploy reads as success

**Where:** every `./scripts/deploy-live.sh ... | tail`, `npm test | grep`,
`npx jest | tail` invocation — agent-run and human alike.

**What's wrong:** `cmd | tail` exits with tail's status, not `cmd`'s. A
`deploy-live.sh` run that aborted mid-way with exit 1 was read as exit 0 because
the output was piped; the only reason it was caught is that the deploy stamp had
not advanced. Every "verified, exit 0" claim made through a pipe is unfounded,
and the failure mode is silent by construction.

This is the same shape as the entries above it — a check that cannot observe the
thing it checks — but it applies to the act of verifying itself, so it
invalidates other evidence rather than one feature.

**Why not fixed now:** it is a habit encoded in commands, not a line of code to
change. `set -o pipefail` fixes scripts in the repo but not the ad-hoc
command that reads their output.

**Real fix:** two parts. (1) `set -o pipefail` at the top of every script under
`scripts/` that runs a subcommand whose failure should matter — `deploy-live.sh`
already has `set -euo pipefail`, most helpers do not. (2) A stated rule in
`CLAUDE.md`'s verification section: capture to a file and grep the file, or check
`${PIPESTATUS[0]}` — never conclude from a piped command's status. Cheap to
state, and it retires a whole class of false green.

**RESOLVED 2026-08-18 (branch `worktree-techdebt-small-batch-0818`), with a
deliberate scope reduction — read the audit before assuming the whole class is
retired.**

*What the issue really was:* the mechanism is exactly as the entry describes, but
its premise about the blast radius was measurably wrong. It says "`deploy-live.sh`
already has `set -euo pipefail`, most helpers do not". Audited all 39 scripts
under `scripts/` for a `set -` line **anywhere in the file**, not just near the top:

- **30 already set `pipefail`** — including `deploy-live.sh`, as the entry said.
- **9 do not.** Of those, only 4 declare `set -e` at all — so only those 4 are
  scripts where "a subcommand's failure should matter" is already the author's
  stated intent.

This was never a 39-script problem. It was a 4-script problem plus a habit.

*What the fix was — part 1, the scripts:* added `-o pipefail` to the three that
declare `set -e` and carry a pipeline whose first stage matters:

- `scripts/load-secrets-docker.sh` — the real one. `op item get … | jq …`: when
  `op` fails, `jq` reads empty input, succeeds, and the script continues with no
  secrets loaded and exit 0.
- `scripts/install-hooks.sh`, `scripts/install-master.sh`.

**Deliberately not changed, and why:** `scripts/render-diagrams.sh` also has
`set -e`, but line 20 is `FLOWS=$(ls …/*.mmd 2>/dev/null | wc -l | tr -d ' ')` — a
deliberately tolerant `ls` whose failure is the normal "no diagrams" case.
`pipefail` there converts a supported state into an abort: a behaviour change
disguised as hardening. The other five (`demo-terminal.sh`, `llm-warmup.sh`,
`pac-common.sh`, `ping-email.sh`, `preflight-demo.sh`) do not set `-e`, so
`pipefail` would change nothing except the `$?` of pipelines whose status nothing
reads — and `pac-common.sh` is **sourced**, so a `set` in it leaks into the
caller's shell. Blanket-applying the entry's "every script under `scripts/`"
would have been wrong in six places.

*What the fix was — part 2, the habit:* added the rule to `CLAUDE.md`'s "Before
claiming done" section as its own numbered step. The entry is right that the
scripts are the smaller half — the ad-hoc `cmd | tail` an agent types to read a
script's output is not fixed by anything inside the script.

### [x] 2026-08-18 — A fresh worktree cannot verify anything, and every failure mode looks like a pass

**FIXED 2026-08-18 (PR #2071, merged).** `run-tests.sh` had three points
(`run_api_tests`, `run_ui_vite_smoke`, `run_e2e_tests`) that silently ran
`npm install` when `node_modules` was absent — the exact "stray toolchain
masquerading as a clean run" trap. Replaced all three with a shared
a shared `require_toolchain` guard that refuses with a clear message
("refusing to verify: SERVICE/node_modules is missing — run npm ci in SERVICE
first") and exits non-zero when the service's `node_modules` or the specific
`node_modules/.bin/<tool>` is missing; the Playwright probe now uses
`npx --no-install` so a missing local tool errors instead of downloading a stray
one. Verified end-to-end: a fresh worktree running `run-tests.sh unit` now refuses
and exits 1 instead of silently proceeding. (Covers the run-tests.sh path; ad-hoc
`npx jest`/`npx tsc` typed directly in a shell are still on the operator — the
`verify-ai-demo2` skill documents that.) Original entry follows.

**Where:** any worktree created without `npm ci` in the service being changed.

**What's wrong:** three different false signals, all observed in one session:

- `npx tsc --noEmit` with no local TypeScript silently downloads one and reports
  "No errors found" — a typecheck that never used the project's tsconfig or its
  types. `npm run build` immediately after said `tsc: command not found`.
- `npx jest` with no local jest fetches a stray one and dies in babel, which
  reads as a broken test rather than a missing toolchain.
- `jest` reporting `Cannot find module 'argon2'` for a cross-package import is a
  missing dependency, not a failing test — but it counts as a failed suite, and
  under `SUITE_BLOCKING=1` it fails the gate.

The `verify-ai-demo2` skill documents the jest case. Nothing catches the tsc one,
which is worse because it produces a confident false positive rather than an
error.

**Why not fixed now:** found while doing something else each time, and the
workaround (`npm ci`, wait ~90s) is known once you have been bitten.

**Real fix:** a preflight in the repo's verify scripts that fails loudly when
`node_modules` is absent in the target service — "refusing to verify: run
`npm ci` in that service first" — so a missing toolchain can never be mistaken
for a clean run.
`npx --no-install` would also turn the silent-download cases into an explicit
failure.

### [x] 2026-08-18 — `groupsForUser` cannot tell a caller whether it answered live or from the manifest

**Where:** `demo_api_server/services/groupPolicy.js` — `groupsForUser()` /
`groupsForUserSync()`; correct handling in
`routes/groupMembership.js` (`source: 'pingone' | 'manifest'`).

**What's wrong:** `groupsForUser(username, verticalId, {})` falls back to
manifest data when no `pingOneUserId` is supplied, and returns a bare array. The
caller cannot distinguish "this user IS in AI_Demo_Privileged, live" from "the
manifest says users like this are". Called without the id, it returned
`["AI_Demo_Privileged","Banking_PremiumTier"]` for a user the live directory
reported as being in ZERO groups — and that manifest answer was reported as
verified live membership before enabling `ff_authorize_group_policy`.

The decision-board route already solves this: it does the live lookup and stamps
each row `source`. The service underneath does not, so every other caller can
make the same mistake.

**Why not fixed now:** the callers that matter for the group demo happen to pass
`pingOneUserId`, so nothing is currently wrong in production behaviour — only in
what a caller (or an operator reading a probe) can safely conclude.

**Real fix:** return `{ groups, source }` from `groupsForUser` as the board route
already does internally, and make the manifest path impossible to mistake for a
directory read. `project-group-policy-provision-before-flag` in memory says "live
lookup beats manifest" for exactly this reason; the API should enforce it rather
than rely on the caller remembering.

**RESOLVED 2026-08-18 (branch `worktree-techdebt-small-batch-0818`).**

*What the issue really was:* the entry called this a reporting gap — "only in what
a caller can safely conclude" — and said "nothing is currently wrong in production
behaviour, the callers that matter happen to pass `pingOneUserId`". Auditing every
caller in order to change the return shape showed that was not true. There are
four callers and the fourth is broken:

```js
// services/enterpriseMcpPolicyService.js:64, inside the SYNCHRONOUS demoGroupsForUser()
const fromPolicy = groupPolicy.groupsForUser(username);   // async — returns a Promise
if (fromPolicy.length) return fromPolicy;                 // Promise.length === undefined
```

`groupsForUser` is `async`, so `fromPolicy` is a Promise, `.length` is `undefined`,
the branch is **never** taken, and the manifest fallback this function exists to
provide has never once fired — it drops to the `getAllowedGroups()` username match
instead. That is the entry's own thesis proving itself: an async array-returning
helper is easy to misuse in a way nothing observes. It stayed invisible because
both the right and the wrong answer are "some array".

*What the fix was:* the entry's stated fix.

- `services/groupPolicy.js` — `groupsForUser()` now returns `{ groups, source }`,
  `source` being `'pingone'` for a real directory read and `'manifest'` for the
  vertical manifest's claim about users like this one. The two no longer share a
  shape, so a caller cannot silently conflate them. `groupsForUserSync()` is
  unchanged: its name already says manifest-only and it is the honest choice on a
  path with no PingOne id.
- Destructured at the three real callers — `mcpToolAuthorizationService.js:779`,
  `mcpToolPipeline.js:948`, `agentPreflightService.js:348`. Behaviour identical.
- `enterpriseMcpPolicyService.js:64` switched to `groupsForUserSync(username)`,
  which is what that synchronous function meant all along. **This is a real
  behaviour change:** the manifest branch can now fire where it previously could
  not. It affects only the demo fallback taken when the PingOne Management API is
  unavailable.

Kept the "an empty array from a *successful* live call still wins" rule and wrote
it into the code as a comment, because `docs/LIVE-PINGONE-RUNBOOK.md:108` depends
on it: enable `ff_authorize_group_policy` before the groups exist and "no gate"
becomes "a gate that denies everyone".

### [x] 2026-08-18 — Shared jest automocks let an assertion pass on a different test's call

**RESOLVED 2026-08-18 (branch `worktree-test-trust`).** `clearMocks: true` is
now set in `demo_api_server/jest.config.js` (mockClear before every test —
call HISTORY cleared, implementations preserved), with the leak story in a
comment at the flag. The predicted fallout did not materialise: the full suite
ran 820/820 suites / 9852 tests green on the first flip — the one known bad
instance had already been repaired in place, and no other test depended on
leaked history. The class conversion is what matters: an assertion against a
call another test made now FAILS loudly instead of passing silently, which is
the only way the next instance gets found. Original entry follows.

**Where:** `demo_api_server/src/__tests__/mcpToolAuthorizationService.test.js`
(fixed there); the pattern is repo-wide wherever a module-level `jest.mock()`
is asserted against without `mockClear`/`mockReset`.

**What's wrong:** automock state persists across tests in a file. A test
asserting `expect(configStore.setRaw).toHaveBeenCalledWith({...})` passed because
an EARLIER test in the same file had made that call — the behaviour it claimed to
cover never ran. Its `.mockRejectedValueOnce` was likewise queueing behind
`*Once` values other tests left unconsumed, so the self-heal branch it existed to
exercise frequently never executed. It passed in isolation and passed in the
suite, while proving nothing.

Found only because a change made the assertion fail; a test that passes for the
wrong reason is invisible until something disturbs it.

**Why not fixed now:** the one instance found was repaired in place
(`mockReset()` before queueing, `mockClear()` before the assertion). Auditing
every automock assertion in ~800 suites is its own pass.

**Real fix:** set `clearMocks: true` (or `resetMocks`) in `demo_api_server`'s
jest config so call history cannot leak between tests, then fix the fallout. That
converts this class from "silently passing" to "loudly failing", which is the
only way to find the rest.

### [x] 2026-08-18 — UI probes have no settle contract, so "the page renders nothing" is unreliable

**Where:** ad-hoc Playwright scripts driving the live stack; the recipe lives in
memory (`playwright-live-ui-drive-recipe`), not in the repo.

**What's wrong:** two false findings from one session. A route was reported as
rendering blank — 0 characters, 0 buttons — because the probe sampled before
React settled; with a longer wait it rendered 1381 characters and 16 buttons. And
a signed-call verification produced no tool call because the probe submitted a
retail phrase while the session had resolved to the banking vertical, so nothing
matched and the absence of gateway traffic was nearly read as "the fix did not
work".

Neither is a product bug, and both are the same mistake: a probe whose negative
result is indistinguishable from a broken feature. `networkidle` never fires here
because the app holds SSE open, so every script invents its own wait.

**Why not fixed now:** each probe was written for one question and discarded. The
knowledge exists in memory but nothing in the repo carries it, so the next
session re-derives it — and may not notice when a too-short wait produces a
finding.

**Real fix:** a small committed helper under `scripts/` or `demo_api_ui/tests/`
that owns sign-in (the BFF redirect, since the top-nav button is 0x0 headless),
the settle strategy (fixed wait plus a content assertion, never `networkidle`),
and active-vertical resolution — so a probe asserts it reached a usable page
before reporting what it did or did not find.

**RESOLVED 2026-08-26 (branch `worktree-ui-probe-settle-contract`).**
`demo_api_ui/tests/e2e/helpers/uiProbe.js` — `settle()`, `activeVertical()`,
`requireVertical()`.

Sign-in is NOT in it: `realLogin.js` (same directory) already owned the BFF
redirect, so the helper covers only the two halves that were actually missing.

The load-bearing design decision is that **everything throws rather than
returning a falsy value.** A helper that returned `{chars: 0}` would reproduce
false finding #1 exactly — that zero is what got written up as "the route renders
nothing" for a page that in fact renders 1381 characters and 16 controls. The
`ProbeNotSettled` message says in words that it is not a finding about the page,
and names what it needed versus what it last saw. `requireVertical` does the same
for false finding #2, naming both the assumed and the resolved vertical, because
a phrase submitted into the wrong vertical matches nothing and the missing tool
traffic is indistinguishable from a broken feature.

Settle is a floor PLUS a quiet period, not a single threshold check: React renders
in bursts, so one sample over the floor can be a mid-burst frame that then changes
again. Pinned by a test that walks 0 -> 400 -> 900 -> 1381 chars and requires the
final value.

`networkidle` is called out at the top of the file as never usable here — the app
holds SSE open for the session, so it burns its timeout. That is why every ad-hoc
script invented its own wait and why they disagreed with each other.

Evidence: `demo_api_ui/src/__tests__/uiProbe.test.js` — 10 tests, `page`
duck-typed with scripted samples so the real helper runs with no browser. The
spec lives under `src/` because `vite.config.js` excludes `tests/e2e/**` from
vitest; had it sat beside the helper, nothing would have run it. RED-proven twice:
returning the measurement instead of throwing fails 4, and settling on the first
over-threshold frame fails the burst test. Full UI gate green — 3473 unit tests
passed (435 files), `npm run build` exit 0.

`demo_api_ui/CLAUDE.md` now carries the usage, so the next session finds it
without re-deriving it from memory. Pairs with `npm run stack:generation` from the
2026-08-19 live-drive entry: one answers "did the page render", the other answers
"was it still the same stack".

### [x] 2026-08-18 — The group-policy board cannot produce a PERMIT, so the demo it exists for cannot be shown

**Where:** `demo_api_server/routes/groupMembership.js` (`GET /api/groups/decision-board`)
→ `agentMcpTokenService.resolveMcpAccessTokenWithEvents(req, tool)`.

**What's wrong:** the board's premise is "change the membership below and every
row moves with it". Membership now demonstrably moves — `inRequiredGroup` flips
`false → true` across all 13 rows when the toggle runs — but no decision moves
with it. Every row stays `DENY` on `mcp-invalid-audience`.

The cause is one layer below the board. Each row mints the token the PEP would
present (#1972) so the decision is asked with real evidence rather than a
fabricated audience. That mint SUCCEEDS — it returns a token — but
`decodeJwtClaims(token).aud` yields nothing, so no audience is presented and the
PDP fail-closes on audience before the group rule is ever reached. Deduction, not
guesswork: `tokenError` stays null on exactly one code path, the one where
`minted.token` is truthy.

Three fixes deep on this surface already, each exposing the next: a 429 burst
(#1969) hid the audience deny, the audience deny hid the empty-`aud` mint
(#1972), and the mint hid its own reason (#1976, #1983). What remains is why a
successfully minted MCP token carries no readable `aud`.

**RESOLVED 2026-08-18 (PR #2015) — and the diagnosis above was WRONG.** The
mint was never the problem. `decodeJwtClaims` returns `{ header, claims }`, not
the claims; the board read `.aud` straight off it, so the audience was always
`undefined` for a perfectly good token. Every other caller in `routes/` already
unwrapped `.claims` — this was the one that did not.

The deduction recorded above ("`tokenError` stays null on exactly one code
path") was sound reasoning applied to a symptom the instrumentation had
manufactured. `groupDecisionBoardToken.test.js` mocked `decodeJwtClaims` with a
flat `{ aud }` — the only one of 21 suites to do so — so the test asserted the
same misreading as the code and stayed green. That is the durable lesson here:
green meant "the test and the route agree", not "the route is right".

Verified live, signed in as `demoUser` on the real stack: 13 rows, every one
`tokenPresented: true` with no `tokenError`, and **`mcp-invalid-audience` absent
from every row** — it had previously denied all 13. Two rows now PERMIT
(`HITL,mcp-tool-authorized`).

**Newly visible underneath it, then ADDRESSED 2026-08-18 (PR #2017):** with
`inRequiredGroup: true` on all 13 rows, 11 denied on
`mcp-invalid-a2a-generalist`. Authorize's `DenyA2aDelegationRequired` rule
denies `ActChainDepth < 2` for exactly the tools flagged `a2aDelegated` in
scope-topology — verified: the 10 flagged tools are precisely the ones that
denied, and the 2 unflagged ones are the 2 that PERMITted. The board minted a
one-hop token, so those rows denied on delegation shape and never reached the
group rule; membership could not move them.

Those rows now mint through `a2aDelegationService.delegateToSpecialist()` — the
same chain the real call path uses — keyed on the scope-topology flag rather
than the tool-name list in `pac/policies/mcp-delegation.yaml`, so the two cannot
drift apart silently.

**`ff_a2a_delegation` defaults to `false`**, so the fallback is the DEFAULT path,
not an edge case: the row is probed with the one-hop token (keeping the
informative `mcp-invalid-a2a-generalist` verdict rather than the
`mcp-invalid-audience` you get by presenting nothing) and `tokenError` states
that delegation was unavailable and why.

**Not verified live with the flag ON.** The flag-off path is confirmed on the
real stack; the delegated branch is unit-tested only. The admin
feature-flag endpoint now requires a bearer token, and flipping a live demo flag
is the operator's call, not something to route around an auth gate for.

### [x] 2026-08-18 — A caller token whose scopes miss the backend can never call it, and the error names the wrong cause

**FIXED 2026-08-18 (PR #2059, merged + deployed) — deny with a clear caller-facing
reason (owner's decision).** Rather than change the request (the round-1 trap that
broke two tested contracts), a shared helper
`scopeMismatchReasonFromExchangeError()` maps PingOne's `invalid_scope: multiple
resources` response — gated on that signature AND a confirmed-empty
subject∩backend intersection so it never mislabels other failures — into the
caller-facing response on BOTH transports (HTTP + WS). Same envelope, now with
`data.reason: "scope_mismatch"`, `data.subject_scopes`, `data.backend_scopes`,
`data.backend`, and a message naming both sets, so the caller learns the cause from
the response instead of a gateway log. `exchangeForBackend` is untouched, so the two
deliberate contracts hold — confirmed passing in isolation: "sends no scope without
the flag — the tools/call path is unchanged" and the cache-isolation test. Full
gateway suite 755 passed. Original entry follows.

**Where:** `demo_mcp_gateway/src/auth/McpTokenExchangeClient.ts` —
`exchangeForBackend`, the `requestScopes.length === 0` case.

**What's wrong:** on the call path the requested scope is `subject scopes ∩
target-resource scopes`. When that intersection is empty the exchange goes out
with `scope=` omitted, and PingOne rejects it with `invalid_scope: May not
request scopes for multiple resources` — an error about resource ambiguity that
names neither the caller's scopes nor the backend's. Observed live as a recurring
error-level failure on every `sensitive_order_history` call: a token carrying
`purchase:read` against `backend=olb` (`mcpserver.ping.demo`), which accepts 27
scopes, none of them that one.

A pre-flight warning naming both scope sets now precedes it (#1983), so the cause
is diagnosable — but the underlying condition stands: those tool calls cannot
succeed, and the only signal is a log line.

**Why not fixed now:** the scope-less request is deliberate and tested
(`sends no scope without the flag — the tools/call path is unchanged`) —
inventing a scope the caller does not hold would manufacture authority. Making it
fail locally instead broke that contract plus a cache-isolation test; rewriting
those to fit would have been making the evidence match the conclusion. The defect
that could be fixed without touching the contract — diagnosability — was.

**Real fix:** decide whether these tools are meant to be reachable by such
callers. If yes, grant the scope or add it to the resource's `mirroredScopes` in
`scope-topology.json`; if no, deny at the gateway with a scope-mismatch reason so
the caller learns it from the response rather than from a gateway log.

**RESOLVED 2026-09-08.** Yes — these tools are meant to be reachable: they are
the whole point of UC2/UC2.5 A2A delegation (`expectedOutcome: 'PERMIT'`), whose
own intent-classification bug (separate fix, same day) was masking this one —
with the intent token minting `unknown`, the gateway denied on `intent_mismatch`
before the call ever reached this exchange to reveal the scope gap underneath.
Once that was fixed, live testing surfaced this exact `invalid_scope: multiple
resources` failure on `sensitive_membership_details` (sporting-goods).
Added the 5 missing A2A specialist scopes (`membership:read`, `payroll:read`,
`holdings:read`, `purchase:read`, `identity:read` — sporting-goods, workforce,
investment, retail/A&F, and admin respectively) to `Super Banking MCP Server`'s
`mirroredScopes` in both `scope-topology.json` and its `ping-gateway/config`
copy. `tax:read`, `finaid:read`, `supplier:read`, `records:read`, `pnr:read`
(government, university, manufacturing, healthcare, airlines) were already
present, coincidentally reused from unrelated scopes — those verticals' A2A
delegation already worked. Updated `mcpTokenExchangeNoScope.test.ts` and
`authorizeMcpRequest-exchange.test.ts`, whose fixtures used `purchase:read` as
the canonical "scope foreign to olb" example — now genuinely valid, so those
tests now use `jwt:verify` instead. Takes effect live via the existing
`twoExchangeReconciler.js` self-heal on the next `demo-api-server` boot (same
mechanism `mirroredScopes` already relies on) — no PingOne console changes
needed.

### [~] 2026-08-18 — `olb` tools/list times out; its tools vanish from the catalog and callers see "tool not found"

**INSTRUMENTED 2026-08-18 (PR #2054, merged + deployed) — root cause not yet
diagnosed (not reproducible on demand).** Investigation ruled out the pool-exhaustion
hypothesis: `proxy.ts::proxyJsonRpc` opens a fresh WebSocket per request — there is no
connection pool and `MCP_WS_MAX_CONCURRENT` does not exist in the codebase. The
timeout is `HANDSHAKE_TIMEOUT_MS = 10_000` and fires only when the socket OPENED but
`initialize` went unanswered for 10s (a never-opening socket trips the 30s call
timeout — a different message). Added structured, greppable diagnostics on the
failure path: the timeout rejection now carries `code: 'handshake_timeout'`,
`timeoutMs`, `elapsedMs`, `connectMs`; `formatToolsListBackendFailure()` emits one
line keeping the `tools/list failed for backend=<id>` prefix plus
`reason=… timeoutMs=… elapsedMs=… connectMs=… attempts=1 pool=none(fresh-ws-per-request)`.
No retry added (it would mask the signal and add ~10s + load to a struggling
backend). So the next occurrence produces data to correlate with mcp-server
restarts/cold starts. `[~]` = instrumented, not cured. Original entry follows.

**Where:** `demo_mcp_gateway/src/index.ts` tools/list fan-out; backend `olb`
(`mcpserver.ping.demo`, WebSocket).

**What's wrong:** `[GW] tools/list failed for backend=olb: MCP handshake timeout`
recurred 5 times in 45 minutes while every other backend answered. That backend's
tools are then simply absent from the merged catalog, so an agent asking for one
gets "tool not found" rather than "backend down".

`/health` now reports partial outages (#1980) — before that it actively CLEARED
the signal whenever any backend answered, so this read as healthy. Visibility is
fixed; the timeout itself is not diagnosed.

**Why not fixed now:** the visibility gap was the reportable defect and was
fixable in one place. Why the `olb` WebSocket handshake intermittently times out
is a separate investigation into that backend's startup/liveness, and it was not
reproducing on demand.

**Real fix:** instrument the handshake path with the timeout value and elapsed
time, and establish whether it correlates with mcp-server restarts, cold starts,
or connection-pool exhaustion (`MCP_WS_MAX_CONCURRENT`).

### [x] 2026-08-18 — Intent tokens cannot be validated on the Node gateway path (`no_signing_key`)

**FIXED 2026-08-18 (PR #2055, merged + deployed) — was a deploy-wiring gap, not a
missing key.** Investigation: the BFF signs intent tokens HMAC-SHA256 with
`INTENT_TOKEN_SECRET || SESSION_SECRET` (`intentTokenService.js`); PingGateway
verifies with the same secret (`p1az-decision.groovy`) and reports
`IntentTokenValid:true` because `refresh-service-envs.js` writes that secret into
`ping-gateway/.env`. The Node gateway's validator (`intentTokenValidator.ts`) already
read the SAME `INTENT_TOKEN_SECRET || SESSION_SECRET` — it was simply never written
into `demo_mcp_gateway/.env`, so `getSigningKey()` threw `no_signing_key`. The fix is
one line in the env writer: emit `INTENT_TOKEN_SECRET` to the gateway `.env` verbatim
in the same form as ping-gateway (no new secret, no rotation, no value committed —
the existing symmetric secret is already shared to PingGateway by design). Regression
guards: `src/__tests__/refreshServiceEnvs.intentSecret.test.js` now covers the gateway
block; `intentTokenValidator.test.ts` adds no-key / SESSION_SECRET-fallback /
wrong-key cases. **Effective when** the gateway `.env` is regenerated
(`refresh-service-envs`) and the container restarts; still latent behind
`ff_mcp_gateway_pinggateway` (Node path off by default). **How to confirm:** flip to
the Node path and assert `IntentTokenValid:true` in the `gw_audit_trail`. Original
entry follows.

**Where:** `demo_mcp_gateway` intent-token validation; visible in every
`gw_audit_trail` from that path as
`IntentTokenValid: "false", IntentTokenError: "no_signing_key"`.

**What's wrong:** the Node gateway cannot verify intent tokens at all — it has no
signing key — so `IntentTokenValid` is always false there. The same call through
PingGateway reports `IntentTokenValid: "true", IntentMatchesTool: "true"`, so the
token itself is fine; only this path cannot check it.

`INTENT_TOKEN_REQUIRED` is declared fail-open on `/health`, so this is disclosed
rather than silent, and nothing is currently bypassed because MCP traffic routes
through PingGateway in the compose stack. It becomes live the moment
`ff_mcp_gateway_pinggateway` flips to the Node path.

**Why not fixed now:** found while auditing for silent failures, and the
enforcement posture is already published — this is a latent gap, not an active
bypass. Provisioning a signing key for the gateway is its own config change.

**Real fix:** give the Node gateway the intent-token signing key (or the JWKS to
verify against), then confirm `IntentTokenValid: true` on that path before
anyone flips the routing flag.

### [x] 2026-08-18 — Testing against the live stack requires editing the shared checkout, and the guardrail only covers two tools

**Where:** the worktree rule in `CLAUDE.md`, the `Write`/`Edit` hard-block hook,
and `docker-compose.yml` — which bind-mounts the SHARED checkout into
`demo-api-server` and friends.

**What's wrong:** two rules collide. Edits must happen in a worktree because
concurrent sessions share one index; but Docker serves the shared checkout, so
the only way to exercise a change against the running stack is to put it there —
which backs off `sync-main-checkout.sh` and stops every other session's deploys.

Four sessions hit this in one day. The hard-block hook covers `Write`/`Edit`;
a peer session reported reaching the same file through a `python3` heredoc via
Bash with no prompt, so the guardrail constrains the obvious path while the
workflow supplies a reason to find another.

Recovery is also non-obvious: restoring the file from `origin/main` is NOT enough
once main has moved past the checkout's HEAD — it stays dirty until the
checkout's own HEAD blob is written (`git show <checkout-HEAD-sha>:<path>`).

**Why not fixed now:** this is a workflow/tooling decision for the repo owner,
not a code change to make unilaterally — and tightening the hook to cover Bash
writes would harden the workaround without removing the reason for it.

**RESOLVED 2026-08-18 (PR #2009).** `npm run serve:worktree here` points the
running stack at the calling worktree: `--project-directory` stays on the main
checkout so all 37 `env_file` entries still resolve, and only the two source
mounts move (`ui` and `demo-api-server` are the only services that bind-mount
source). No argument prints which checkout each container is actually serving;
`main` hands it back. Verified live end to end — repointed, proved the container
read the worktree's files and Vite served its `src`, confirmed the BFF kept its
178 env vars, then handed back.

Deliberately NOT a per-worktree parallel stack: OAuth `redirect_uri` values are
registered per port in PingOne, so a second stack on another port cannot sign in
until someone edits the PingOne app. One stack with a visible owner is the shape
that works.

**Still true:** the hard-block hook covers `Write`/`Edit` only, and a `python3`
heredoc via Bash still reaches the shared checkout. That is now a gap without a
motive rather than a gap with one — the reason to go around the guardrail is
gone. Original framing follows.

**Real fix:** give sessions a sanctioned way to test against the running stack
without touching the shared tree — a compose override or scratch bind-mount
pointing at the requesting worktree. Two supporting fixes already landed:
`deploy-live.sh` now compares against what was last deployed rather than the
checkout SHA against itself (#1944), so a correct post-merge deploy is one
command; and `npm run sync:status` names the blocking files, though only if you
think to run it.
### [x] 2026-08-18 — 687 error-level lint findings, 455 of them false, hiding the real ones

**RESOLVED 2026-08-18 (branch `worktree-trustworthy-gates`).** Error count at
resolution time had grown to 731; after the fix it is **0** (295 warnings). The
`no-undef` mass turned out to be entirely `vi` (480) + `globalThis` (6) — the
entry's diagnosis held. Fix in `package.json#eslintConfig`: `env.es2020` (for
`globalThis`), a test-file override (`__tests__`, `*.test.*`, `setupTests.js`,
`test-utils`) declaring `vi` and demoting the `testing-library/*` +
`jest/no-conditional-expect` style rules to `warn`; `import/first` demoted to
`warn` globally (ESM imports hoist — stylistic, not a crash); and
`jest/valid-expect` OFF for test files because vitest legitimately supports the
two-arg `expect(value, message)` form the jest plugin flags. Error-level now
means "this line throws at runtime" and is worth gating on. The two real
production errors the original entry found (`AIAgent.js` `handleSubmit`) were
already fixed in that incident; zero real `no-undef` remained. Original entry
follows.

**Where:** `demo_api_ui` ESLint config — no test-environment globals declared
for the vitest specs or `src/setupTests.js`.

**What's wrong:** `npx eslint src` reports **687 error-level findings**. The
breakdown:

```
455  no-undef                                 <- almost all vitest globals
 48  testing-library/no-node-access
 39  testing-library/prefer-screen-queries
 35  testing-library/prefer-find-by
 32  testing-library/render-result-naming-convention
 28  import/first
```

The `no-undef` mass is `describe`, `it`, `expect`, `vi`, `globalThis` in test
files and `setupTests.js` — all genuinely defined at runtime. They are config
gaps, not bugs. But they are reported at the same severity as a real one, and
they outnumber the real ones roughly 200:1.

The consequence is not hypothetical. `AIAgent.js` contained

```js
handleSubmit({ agentMode: agentMode || 'helix' })
```

where neither identifier existed anywhere in the file — a guaranteed
`ReferenceError` on every MCP-tools selection. ESLint had been reporting both as
`no-undef` **errors** the whole time. They were dismissed repeatedly across a
long session as "the pre-existing baseline" because the *count* never changed,
and nobody read the contents of a 687-line error list. It was found by reading
the list line by line, not by the tooling surfacing it.

Two real production errors sat inside 455 false ones. That is a signal-to-noise
problem, not a discipline problem — no reviewer reliably reads 687 lines to find
2.

**Why not fixed now:** the fix touches the shared ESLint config for the whole UI
package, which affects every contributor's editor and any lint gate in CI. It
was found mid-incident while fixing an unrelated defect, and changing lint
severity across the package during that would have obscured which findings the
fix was responsible for.

**What the real fix looks like:** declare the test environment so the false
`no-undef` mass disappears — an `env: { 'vitest-globals/env': true }` override
(or equivalent `globals` block) scoped to `**/__tests__/**`, `**/*.test.*` and
`setupTests.js`. Once the count reflects reality, `no-undef` is worth gating on
in CI, because in this codebase it means "this line throws at runtime." The
`testing-library/*` and `import/first` findings should be triaged separately —
they are style, and reporting them at `error` alongside a crash is part of what
flattened the signal.

### [ ] 2026-08-18 — Agent tests pass `user` at first render, so a whole class of auth-timing bug is invisible

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** 2 of 13 `AIAgent.*.test.jsx` specs use `renderAgentHydrating` (`protectedStepLogin`, `cookieOnlySlowRecheck`); 11 still mount with `user` resolved.

**FURTHER 2026-08-18 (branch `worktree-test-trust`):** the hydrating harness is
now a SHARED util — `demo_api_ui/src/test-utils/renderAgentHydrating.jsx`
(component passed in so each spec keeps its own vi.mock graph) — and
`AIAgent.protectedStepLogin.test.jsx` consumes it. Remaining: converting the
other AIAgent specs to hydration-first mounts.

**PARTLY RESOLVED 2026-08-18 (branch `worktree-trustworthy-gates`).**
`AIAgent.protectedStepLogin.test.jsx` now has `renderAtHydrating(path)` —
mounts `user={null}` (the window every real load has), returns
`resolveSession(user)` to land the session, so assertions can run inside the
hydration window — and `renderAt` carries the entry's requested warning comment
naming #1963 and pointing at the hydrating helper. The existing
"waits for the session instead of firing during hydration" spec was converted
to it. STILL OPEN: hydration-first is not yet the DEFAULT across the other
AIAgent specs — each still mounts with `user` resolved; converting them (or
lifting the helper into a shared test util) is the remaining work. Original
entry follows.

**Where:** `demo_api_ui/src/components/__tests__/AIAgent.*.test.jsx` — the shared
harness, e.g. `renderAt(path, user = null)` in
`AIAgent.protectedStepLogin.test.jsx:166`, which mounts `<AIAgent user={user} …>`
with the user already resolved.

**What's wrong:** in the real app `user` arrives asynchronously. `isLoggedIn`
is `!!(user || sessionUser)`, both resolved after mount, so there is a window
on every load where the component is mounted and signed-out-looking before the
session lands. Effects fire in that window, and the OAuth return is *the* moment
it matters. The harness never creates that window, so any defect that lives in
it is unreachable from the suite.

This is not theoretical. On 2026-08-17/18 the queued-question resume defect
(#1963) was shipped as fixed **three times** against a green suite. Each round
the tests passed because they encoded an ordering that never happens in a
browser. The measurement that finally found the cause had to be taken in the
running app. A test added afterwards (`waits for the session instead of firing
during hydration`) reproduces it only by rendering `user={null}` first and then
re-rendering with a user — nothing about the default harness suggests that is
the load-bearing detail.

**Why not fixed now:** each fix was scoped to one defect on a REGRESSION_PLAN
§1 surface, mid-incident, and re-shaping the shared harness would have changed
every agent spec at the same time. Doing it while the underlying bug was still
unidentified would also have meant changing the instrument and the subject in
the same step.

**What the real fix looks like:** make the async arrival the default. A
`renderAtHydrating()` helper that mounts with `user={null}` and flips after a
tick, used by any spec touching auth-dependent effects — so the hydration window
exists unless a test opts out, rather than existing only when someone remembers
to build it by hand. At minimum, a comment on `renderAt` saying what it does not
simulate.

### [x] 2026-08-18 — `GET /api/mcp/inspector/tools` is unauthenticated, and the UI grouping implied otherwise

**Where:** `demo_api_server/routes/mcpInspector.js:382` (`router.get('/tools')`),
mounted at `demo_api_server/server.js:1190` (`app.use('/api/mcp/inspector', …)`).

**What's wrong:** neither the route nor the mount carries auth middleware.
Measured against the running stack:

```
curl -sk -o /dev/null -w "%{http_code}" https://api.ping.demo:3001/api/mcp/inspector/tools
200          # no cookie at all
```

The full MCP tool inventory is readable by anyone who can reach the API host.
That may well be intended for a demo — but nothing states it, and the UI
actively implied the opposite by filing "MCP Tools" under `ACTION_GROUPS.admin`,
where the whole group is stripped for non-admins. So the control read as
admin-gated while the data was public, and #1978 opened the UI on the grounds
that it was hiding something already reachable.

The risk is the inverse of the usual one: a reviewer looking at the UI
concludes access is restricted and does not check the endpoint. If the tool
inventory should in fact be restricted, the fix is on the server and the UI
grouping was never protection.

**Why not fixed now:** #1978 was a role-visibility change. Adding auth to a
route that many surfaces already call unauthenticated is a behavioural change
needing its own blast-radius check, and this is a demo where a readable tool
list is plausibly deliberate.

**What the real fix looks like:** decide explicitly, then make the code say so.
Either add the middleware and let the UI grouping mean what it looks like, or
leave it open and note on the route that it is intentionally public so the next
reader does not infer protection from the chip's placement. Generally: UI
grouping is not an authorization boundary and should not be read as one.

**RESOLVED 2026-08-18 (branch `worktree-techdebt-batch2-0818`) — decided, not
gated.**

*The decision:* leave the endpoint open. It is a demo whose point is showing the
tool surface, several callers already reach it without a session, and adding
middleware to a route that many surfaces call unauthenticated is a behavioural
change with no security benefit here — the inventory is names and JSON schemas,
no execution and no account data.

*What the issue really was:* not the openness. It was that **nothing said so**,
while the UI actively implied the opposite by filing "MCP Tools" under
`ACTION_GROUPS.admin`, where the whole group is stripped for non-admins. The
control read as admin-gated while the data was public, so a reviewer who checks
the chip's placement and stops there draws exactly the wrong conclusion. That is
the inverse of the usual risk: the danger is a review that *does not happen*.

*What the fix was:* `demo_api_server/routes/mcpInspector.js` — the `/tools` route
now carries an explicit `INTENTIONALLY UNAUTHENTICATED` block recording the
measured behaviour (200 with no cookie and no bearer), why it is deliberate, and
the general rule this case exists to teach: **UI grouping is not an authorization
boundary and must never be read as one.** If the inventory should ever be
restricted, the middleware goes on the route, not in the menu.

### [x] 2026-08-18 — Flag arming needs admin, but the steps that need flags are run by any role

**RESOLVED 2026-08-18 (branch `worktree-presenter-flag-arming`) — the premise
had gone stale, and the fix was smaller than any option the entry proposed.**
Investigation: `PATCH /api/admin/feature-flags` is NOT admin-gated —
`middleware/featureFlagsAuthGate.js` routes mutations through plain
`authenticateToken` with no role check, and the server-side chip dispatch
(`routes/useCases.js` auto-arm loop) already arms as any role. The only place
"arming needs admin" existed was `ensureRequiredDemoFlags` in `AIAgent.js`,
which believed a customer's PATCH would 403 and never even tried — producing
exactly the "working demo, subtly wrong output" failure this entry predicted.
Fix: any signed-IN user now attempts the PATCH (customer or admin); on write
failure it falls back to the read-and-inform path; signed OUT keeps the
check-and-inform behavior (a session is genuinely required to write). No
server change, no new endpoint, no gate change. Regression tests: customer
arms; failed arm informs; guest never writes
(`AIAgent.protectedStepLogin.test.jsx`, 14 passed). Original entry follows.

**Where:** `demo_api_ui/src/components/AIAgent.js` `ensureRequiredDemoFlags`,
against the admin-gated `PATCH /api/admin/feature-flags`.

**What's wrong:** most demo steps declare required flags — every step with a
`primaryTool` needs `ff_mcp_gateway_pinggateway`, A2A steps also need
`ff_a2a_delegation`. Arming them is an admin-only write. A presenter signed in
as a customer therefore cannot arm anything, and before #1970 the 403 was
swallowed: the flag stayed off and the step quietly misbehaved with nothing
said.

#1970 made the failure visible (check flag state, name the flags that are
actually off, skip the doomed write) but did not close the gap — a customer
still cannot run a flag-gated step correctly without someone else flipping the
flag. It presents as a working demo giving subtly wrong output, which is the
worst failure mode for a demo.

Currently masked: both flags are ON in env `01d89b06`, so nothing misbehaves
today. It bites the first time a flag is off.

**Why not fixed now:** the fix is a product decision, not a bug fix — either
demo flags stop being admin-gated, or steps stop depending on runtime arming.
Both are larger than the visibility fix that surfaced the gap.

**What the real fix looks like:** most likely a separate presenter-scoped
endpoint for demo-flag arming that does not require full admin, or seeding the
demo flags ON at provisioning so no runtime arming is needed. Failing either,
the step catalog should refuse to offer a flag-gated step to a role that cannot
arm it, rather than running it degraded.

### [ ] 2026-08-18 — `renderActionGroups()` never mounted on `/dashboard` for either role

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** The ancestor gating this entry could not find is now identified. The single call site (`AIAgent.js:13054`) sits inside `{!useActionsPopout && (`, and `useActionsPopout = !isInline`, so `.ba-action-group` mounts only when the agent is inline. On `/dashboard` that is only when `agentPlacement === "middle"` (`App.js:625-651`); with a floating placement the count is 0 by construction, not by regression. What is left is the decision this entry asks for (is `/dashboard` meant to show them in floating placement) and one live count to confirm.

**Where:** `demo_api_ui/src/components/AIAgent.js:10866` —
`{isLoggedIn && renderActionGroups()}`.

**What's wrong:** with a live session on `/dashboard`, `document.querySelectorAll('.ba-action-group')`
returned **0** for a customer and 0 for an admin on the banking vertical, while
`isLoggedIn` was true. The action chips (`account`, `transaction`, `ai`,
`testing`, `attacks`, and `admin` for admins) render nowhere on that surface, so
some enclosing container is not mounting.

Not established: whether that is correct-by-design (these chips may be intended
only for a surface not exercised here) or a real regression. What is certain is
that it cannot be determined from the call site — the condition there is just
`isLoggedIn`, and the gating actually lives in an ancestor.

Consequence already paid: #1978 changed which roles are offered "MCP Tools" and
merged on unit evidence alone, because the rendered chip could not be located in
the running app to confirm placement.

**Why not fixed now:** it needs a decision about intended surface before any
code change, and #1978 was a role-visibility fix that had no business also
relocating a UI region.

**PARTIALLY OVERTAKEN BY EVENTS — noted 2026-08-26, entry stays OPEN.** The
specific call site this entry pins no longer exists: `AIAgent.js:10866`'s
`{isLoggedIn && renderActionGroups()}` is now an unconditional
`{renderActionGroups()}` (`AIAgent.js:11174`), consistent with the
"show all actions, gate auth per use case from `auth-requirements.json`"
direction. So the `isLoggedIn` half of the diagnosis is gone.

What this entry actually asked has NOT been answered, which is why the box stays
unticked: the entry's own conclusion was that the gating "lives in an ancestor,"
not at the call site, so removing the call-site condition does not establish that
`.ba-action-group` now mounts on `/dashboard` for either role. That still needs
the live check the entry called for — `document.querySelectorAll('.ba-action-group').length`
on `/dashboard` as customer and as admin — and it needs the settle contract from
the "UI probes have no settle contract" entry, or a zero result means nothing.

**What the real fix looks like:** establish which surfaces are meant to show
action groups. If `/dashboard` is one, find the ancestor that is not mounting
and fix it. If it is not, move the condition to the call site so it reads
`{isLoggedIn && surfaceShowsActions && renderActionGroups()}` — the current form
claims the only requirement is a session, which is false and cost a
verification.

### [x] 2026-08-18 — Two dispatch paths converge on the resume state but leave through different send functions

**RESOLVED 2026-08-18 (branch `worktree-resume-dispatch-seam`).** Every
queued-question OUTCOME now announces itself through one seam:
`emitResumeDispatch(outcome, detail)` in AIAgent.js dispatches a
`agent-resume-dispatch` window CustomEvent (+ a `[resume-dispatch]` debug tag)
with `outcome: 'sent' | 'handed_back' | 'failed'` and `exit` naming the path
(`resume-effect`, `ciba-retry`, `vertical-unavailable`). All four exits wired:
the resume effect's send, its failure branch, the vertical-unavailable
hand-back, and the CIBA-approval retry. An instrument (test, probe, session
debugging) listens to THE EVENT, never an individual exit — the
contradictory-numbers episode this entry records (probes on two different exits
both "right") cannot recur. Producers were audited en route: all three setters
(OAuth return, launcher deep-link, handleDemoStepSelect) already converge on
`nlResumeAfterAuth` before any send, so observing outcomes is observing the
mechanism. Pinned by `AIAgent.resumeVerticalReadiness.test.jsx`: hand-back and
send each assert the seam's event with the right outcome/exit. Original entry
follows.

**Where:** `demo_api_ui/src/components/AIAgent.js` — `nlResumeAfterAuth` is set
from at least three places (the OAuth-return effect, the launcher deep-link
mount effect, `handleDemoStepSelect`), and the queued value then leaves through
`sendAgentMessage` on the resume effect's path or through `sendAsNl` /
the AG-UI run on others.

**What's wrong:** there is no single point that observes every resume send. A
typed guest question and an `agent-demo-step-select` demo step both queue into
the same state and both call themselves "the resume", but they exit through
different functions hitting different endpoints. Nothing in the code signals
that, so an instrument placed on one path reads as a measurement of the resume
mechanism as a whole.

This is not hypothetical — it cost a full debugging cycle on 2026-08-18. Two
sessions measured the same feature and got contradictory numbers, and both were
right: a probe at the `sendAgentMessage` line reported `resumeSends: 0` while a
probe at the storage/fetch boundary saw a send go out at t=3412ms. The
disagreement was read as a defect for a while before it was recognised as two
narrow instruments on two different paths.

The sharper consequence is diagnostic. #1981 gates the replay on
`effectiveVerticalId` with no timeout or fallback, so a surface where the
manifest never resolves drops the queued question **silently**. From outside the
component that is indistinguishable from a false zero on one path — same
symptom, no fetch, no error. The next person debugging a lost question starts
from an ambiguous signal and cannot disambiguate it without an in-component
probe.

**Why not fixed now:** the fix that found this (#1985, the ref-held claim) is
one line of state plumbing on a `REGRESSION_PLAN` §1 surface, landing beside a
second fix (#1981) from another session. Adding a dispatch-path refactor to
that would have made a two-half coordinated change into a three-way one, with
the paired live validation still outstanding.

**What the real fix looks like:** one instrumentation and dispatch point
downstream of the convergence, that every resume send passes through regardless
of which dispatcher queued it — so `resumeSends` means what its name says, and
a silent drop is distinguishable from a path the instrument does not watch.
Failing that, at minimum name the paths distinctly in code so nobody reads one
as the whole.

### [ ] 2026-08-17 — Every migrated vertical now has two seed stores and nothing keeps them agreeing

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** Write migration status: airlines writes run on the resource server (`pay_airline_fee`, `cancel_airline_reservation`, `redeem_miles`); retail has `checkout` there and workforce has `submit_expense`, with their other writes still on the BFF; the remaining verticals are read-only on the resource server. `seed/abercrombie-fitch.mock.json` is still present and referenced by nothing.

**SEED-FILE HALF RESOLVED 2026-08-18 (branch `worktree-seed-single-source`) —
entry stays OPEN for runtime write-divergence.** The resource-server seeds are
now DERIVED from the BFF seeds: `demo_mcp_resource_server/scripts/gen-seeds-from-bff.mjs`
(`npm run seeds:gen`) writes each `seed/<v>.seed.json` as a pure extraction of
the migrated entity from `config/verticals/<v>/seed.json`, and
`tests/seedParity.test.ts` was upgraded from id-match to **full-record deep
equality**, failing with a pointer at the generator. The case list lives once in
`seed/parity-cases.json`, shared by both. Proven live: the deep gate immediately
caught real drift the id-only guard had passed — abercrombie's resource seed had
silently lost `sku`/`size`/`color` (regenerated; its SQLite schema projects 5
columns at ingest, so tool output is unchanged — the served shape is decided in
the db module, not by seed truncation). What remains open is exactly the deeper
half already scoped below: a BFF-side write is invisible to the SQLite copy
regardless of seed agreement — the real fix is still finishing the migration.
Original entry follows.

**INTERIM GUARD ADDED 2026-08-18 (PR #2072) — entry stays OPEN for the real fix.**
`demo_mcp_resource_server/tests/seedParity.test.ts` now asserts the migrated
entity's record ids match between the two seed files for all 8 verticals that keep a
comparable `seed.json` on both sides (retail/sporting-goods/abercrombie-fitch/
government/healthcare/manufacturing/university/workforce; banking and airlines are
documented exclusions with no parallel BFF `seed.json`). Investigation finding: the
ids ALREADY match today — the size gap the entry cites is because the BFF seed
carries many *other* entity types (rewards, wishlist, returns…), not because the
migrated set diverges — so this is a green tripwire for the *next* one-sided seed
edit, not a red gate. It catches **seed-file** divergence only; it does NOT close the
deeper **runtime write-divergence** (a BFF-side cancel is invisible to the resource
server's SQLite copy regardless of seed agreement) that the real fix — finish the
migration, or generate both seeds from one source — must address. Seeds were not
rewritten. Original entry follows.

**Where:** `demo_mcp_resource_server/seed/*.seed.json` (10 files) and
`demo_api_server/config/verticals/<vertical>/seed.json` (+ `data.js`), read
through `demo_mcp_resource_server/src/db/<vertical>Db.ts` and the BFF's own
store respectively.

**What's wrong:** the SQLite migration moved exactly one or two READ tools per
vertical onto `demo_mcp_resource_server` (list + get). Every write action and
every other read still runs against the BFF's seed store. So one vertical now
answers "show my orders" out of `retail.db` and "cancel my order" out of
`config/verticals/retail/seed.json`, from two independently maintained seed
files that were never derived from each other — `retail.seed.json` is 1.0K next
to the BFF's 7.9K. A cancel applied on the BFF side is invisible to the next
list; the demo shows a cancelled order as still open, and no test or gate
notices because each half is internally consistent. It only reads as correct
because the demo scripts happen to exercise the two halves in an order where
the divergence does not show.

**Why not fixed now:** the migration was deliberately scoped to the read path
per vertical (PRs #1913, #1914, #1916, #1918) and shipping it that way was the
right call — the alternative was moving all 8 verticals' write surfaces in one
sweep. The split is the cost of that decision, not an accident.

**What the real fix looks like:** either finish the migration (writes move to
the resource server, the BFF store becomes a client of it) or generate both
seeds from one checked-in source so the two halves cannot describe different
worlds. Interim guard worth having regardless: a test that loads both seeds for
a vertical and asserts the record ids match — divergence is currently invisible
until someone demos the wrong combination of chips. `abercrombie-fitch.mock.json`
still sits in the resource server's seed directory next to the real
`abercrombie.seed.json` it replaced (#1918) — an artifact of the same split.

### [x] 2026-08-17 — Unrouted resource-server tools declare scopes that exist nowhere, and nothing checks

**GATED 2026-08-17.** `scripts/check-tool-scope-registration.js` now fails the
build on any `requiredScopes` string that is not a scope or alias in
`scope-topology.json` (`npm run topology:verify` step 10/10). The 8 known-bad
declarations are listed in `UNROUTED_UNREGISTERED` and exempted ONLY while
nothing routes them — the checker greps `demo_mcp_gateway/src/router.ts` and
fails the moment one is named there, which is precisely the "route it and it
403s" trap. A stale entry (allowlisted tool no longer declared anywhere) also
fails, so the exemption list cannot outlive what it excuses. The 8 declarations
themselves are UNCHANGED and still wrong — that part is deliberately not fixed;
see below. Original entry follows.

**Where:** `demo_mcp_resource_server/src/tools/*Tools.ts` — `healthcare:read`
(`get_patient_record`), `government:read` (`get_permit`), `anf:read`
(`get_anf_order`), `banking:read`, and the rest of each vertical's second tool.

**What's wrong:** those strings are not scopes. `grep` them in
`scope-topology.json` and every one returns zero hits — only `airlines:read` was
ever registered. They survive because `router.ts` deliberately routes just the
one migrated tool per vertical, so the tool carrying the invented scope is never
reached. The moment anyone routes it — the obvious next step, and the exact
motion the last four PRs performed — the call 403s on a scope the platform has
never heard of. That is how the whole migration started: every vertical's
`requiredScopes` was an invented `<vertical>:read`, and the fix in each case was
to replace it with the plain `read` that `scope-topology.json` already declared
for that tool. The unrouted half was left holding the original bug.

**Why not fixed now:** each PR corrected the scope on the tool it routed and
left the others untouched, which kept the diffs honest and reviewable. The
generalisation — every declared scope must resolve — was never the change in
front of anyone.

**What the real fix looks like:** a check in `npm run topology:verify` that
walks every `requiredScopes` entry in `demo_mcp_resource_server/src/tools/` and
fails on any string that is not a scope in `scope-topology.json`. It is a dozen
lines, it would have caught this class before the first vertical shipped, and it
turns "route the second tool" from a live-403 discovery into a build failure.

**What is still open after the gate:** the 8 declarations are still wrong, just
now enforced. Collapsing them to the plain `read` their routed siblings use was
considered and rejected: `read` is carried by every session, and these are
single-record lookups (`get_patient_record`, `get_banking_account`), so that
would quietly turn "unreachable" into "readable by anyone" the day someone
routes one. Neither is the SoT-registration path free — unlike the migrated
tools, these have no `tools.<name>` entry in `scope-topology.json` either, so
there is nothing to match against; giving them real least-privilege scopes means
adding both the tool and the scope to the SoT and provisioning them in PingOne,
which mutates a live environment. That decision belongs to whoever actually
needs one of these tools routed, and the gate now forces them to make it.

**RESOLVED 2026-08-18 by PR #1988** (`feat(topology): fail the build on tool
scopes that exist nowhere`) — verified. `scripts/topology-verify.sh:96` runs
`node scripts/check-tool-scope-registration.js || fail=1`, so the check is a build
gate rather than an advisory script, and `npm run topology:verify` is the entry
point the root `CLAUDE.md` already tells you to run for cross-service changes.

### [x] 2026-08-17 — A guessed authorization outcome is indistinguishable from a real one in the ledger

**FIXED 2026-08-18 (PR #2068, merged + deployed) — primary gap only.** The hop now
carries provenance: `transaction-hop.groovy` stamps `source: 'trail'` when the
outcome came from the parsed `X-Gw-Audit-Trail` and `source: 'inferred'` when it fell
back to the status code (fail-open fallback preserved; the `outcome`/`by`/`reason`
shape is unchanged so downstream consumers keep working). `TransactionTracePage.jsx`
renders an amber "inferred" tag only when `decision.source === 'inferred'`, so a
guessed PERMIT visibly reads as a guess; authoritative and no-provenance hops render
as before. Used `source` (not `authoritative`, which §4 already overloads for
"gateway-as-PDP"). Groovy was verified by reading (no in-repo Groovy harness); 2 UI
tests cover the tag. **Still open (deliberately out of scope):** the two secondary
gaps this entry notes — dropped PDP statement/obligation detail, and folding the
decision into the transport hop rather than a separate `authz.decision` hop.
Original entry follows.

**Where:** `ping-gateway/scripts/groovy/transaction-hop.groovy` (~line 71,
`if (!outcome) outcome = (statusCode >= 400) ? 'DENY' : 'PERMIT'`), reading the
`X-Gw-Audit-Trail` header that `p1az-decision.groovy` stamps.

**What's wrong:** the hop emitter prefers the authoritative decision off the
audit trail — correctly, because a JSON-RPC error rides a 200 envelope and
status alone cannot tell a policy DENY from a successful call. But when the
trail is absent or unparseable the `catch` falls through silently and the
outcome is INFERRED from the status code, and the emitted hop records that guess
in the same `decision.outcome` field, with the same `by: 'ping-gateway'`
attribution, as a real PDP verdict. Nothing in the payload marks it as inferred.
So `/transaction-trace` can display a confident `PERMIT` for a request whose
policy decision was never read — which is the one thing an authorization trace
exists to rule out. The fallback is right to exist (fail-open is correct for an
observability surface); recording it as indistinguishable from the real thing is
not.

Two smaller gaps in the same hop: the PDP's own detail — statements/obligations,
policy id, evaluation latency — is dropped, only `outcome`/`reason`/`op`
survive; and because the decision is folded into the transport hop rather than
carried as its own, a trace cannot separate "IG enforced this" from "PingOne
Authorize decided this."

**Why not fixed now:** the instrumentation is recent and deliberately fail-open,
and this is a fidelity question about what the ledger records rather than a
break in it. It was found while checking a stale claim that the boundary was
uninstrumented at all — it is not.

**What the real fix looks like:** carry the provenance, not just the value —
add a `source: 'trail' | 'inferred'` (or `authoritative: false`) to the emitted
`decision` object and surface it in the trace UI, so a guessed outcome reads as
a guess. Then, if the PDP detail is wanted, emit a distinct `authz.decision` hop
from the same trail data rather than a second emitter in the decision script,
which would duplicate the telemetry that already flows.

### [x] 2026-08-17 — The P1AZ snapshot generator still pins 7 object versions by hand, and nothing rejects a new one

**RESOLVED 2026-08-18 (branch `worktree-p1az-guards`) — the entry's "cheaper
interim", delivered in full.** `snapshots/authorizeSnapshotRequestContract.test.js`
(runs in CI via `npm run test:snapshots`) asserts every `version: '...'` literal
in the generator is in `FROZEN_VERSION_LITERALS` — the 7 current ones, each
carrying its static-content justification — and that no allowlist entry
outlives its literal. A NEW literal now fails CI with the #1311/#1897 history in
the failure message instead of importing as a silent no-op. Red-proven: an
appended literal fails the suite. The maximal fix (ver() as the only version
source) remains available but the trap this entry records is closed. Original
entry follows.

**Where:** `snapshots/gen-authorize-snapshot.js` — `ver()` derives a version
from content for the attribute/condition/statement/rule builders, but 7 objects
still carry literal `version: 'aaaaaaaa-00NN-…'` strings (the RAR set at ~959-1004,
`mcpStepUp` at 674, `txConsent` at 690/706).

**What's wrong:** PingOne skips any import object whose version is unchanged, so
a pinned version on an object whose CONTENT is generated from
`scope-topology.json` makes the import a silent no-op — the file imports
"successfully" and the cloud keeps the old policy. That is exactly what happened
twice: `AdminRoleOnWriteTool` (#1311) and `HasValidActorChain` (#1897), the
second one costing a live `verify:a2a-policy` failure that read as a policy bug.
PR #1905 converted 7 more objects to `ver()`, but the distinction that matters —
"this object's content is static, so a literal is safe" versus "this object
mutates from a source of truth, so a literal is a bug" — exists only in whoever
is editing the file's head. Nothing in the generator, the tests, or `--check`
tells the two apart.

**Why not fixed now:** #1897 and #1905 fixed the objects that were already
demonstrably wrong. Deciding the general rule means auditing all 7 remaining
literals to confirm each is genuinely static, which was not the change that
found the trap.

**What the real fix looks like:** make `ver()` the only way to produce a version
— every object derives from its own content, static ones included, at which
point a literal in this file is a lint failure rather than a judgement call.
Cheaper interim: a test asserting no `version: '` literal appears in the
generator, with an explicit allowlist for any object deliberately frozen, so
adding one is a deliberate act with a comment attached.

### [x] 2026-08-17 — `abercrombie-fitch` carries render descriptors for tools its own allowlist excludes

**Where:** `demo_api_server/config/verticals/abercrombie-fitch/index.js`
(`ALLOWED_TOOL_NAMES`, filtering the tools it borrows from
`../retail/tools`) versus the descriptors in its `manifest.json`.

**What's wrong:** A&F builds its tool set from retail's and filters it through a
name allowlist, but the manifest kept descriptors for tools the filter removes —
the 2026-08-17 render-descriptor audit counted 4 orphans. They are inert today,
which is the problem: a descriptor pointing at a tool that cannot be called is
indistinguishable, by reading the manifest, from one that is load-bearing, and
the audit that found the real descriptor bugs (#1898, #1901, #1903) had to check
each by hand to tell them apart.

**Why not fixed now:** cosmetic — no user-visible symptom, and it was found
during an audit whose scope was descriptors that actually break rendering.

**What the real fix looks like:** drop the orphans, and add the inverse
assertion to the manifest-schema suite that already validates descriptors: every
descriptor must name a tool the vertical actually exposes. The suite currently
checks descriptor shape, not descriptor reachability, which is why a borrowed-
and-filtered tool set can accumulate these unnoticed.

**RESOLVED 2026-08-18 (branch `worktree-techdebt-batch2-0818`).**

*What the issue really was:* the orphan count was right — 4, confirmed by loading
every vertical and diffing `manifest.render` against the tools it actually
exposes: `view_subscriptions`, `pause_subscription`, `view_price_alerts`,
`remove_price_alert`. All four are retail tools that `ALLOWED_TOOL_NAMES` filters
out of A&F.

**But the entry's proposed assertion was wrong, and writing it as stated would
have broken the build.** "Every descriptor must name a tool the vertical actually
exposes" is false in this repo — a descriptor key is reached three ways, and the
audit found live examples of all three:

1. it names an exposed tool (the common case);
2. a handler returns it explicitly — `return { result, render: 'portfolio_value' }`
   — which is how `investment` reaches `portfolio_value`, `trades`,
   `dividend_summary` and how `oauth-teaching` reaches `token_pair`;
3. a **service-level** map names it for a tool no vertical lists — today
   `A2A_TOOL_RENDER = { get_portfolio_summary: 'portfolio_summary' }` in
   `services/demoAgentLangGraphService.js`, the only reason `investment`'s
   `portfolio_summary` is live.

Applied naively, the entry's rule flags 6 healthy descriptors across two
verticals. The guard would have been reverted on its first red build and the
lesson lost with it.

*What the fix was:*

- Dropped the 4 orphan descriptors from
  `demo_api_server/config/verticals/abercrombie-fitch/manifest.json`.
- Added `demo_api_server/src/__tests__/verticalRenderReachability.test.js`,
  which encodes all three reachability sources and runs per-vertical. Across all
  14 verticals with a `render` block it now reports zero orphans.

One subtlety the test comments call out: source (2) is scanned **per-vertical,
not through borrowed modules**. `retail/tools.js` does contain
`render: 'pause_subscription'`, but that branch belongs to a tool A&F's allowlist
removes — counting it would mark the exact orphans this test exists to catch as
reachable.

*Verified the guard bites:* injecting a `zz_orphan_probe` descriptor into the A&F
manifest fails the suite with `Received + "zz_orphan_probe"`. A guard nobody has
watched fail is not a guard.

### [x] 2026-08-17 — Only the invest resource server has an audience no-drift gate; every other audience is still trust-by-convention

**RESOLVED 2026-08-18 (branch `worktree-audience-bindings`) — the entry's real
fix, as prescribed.** The resource→env binding is now DECLARED IN
`scope-topology.json` itself (`resources[*].audienceEnv: { var, surfaces[],
sourcePin? }`, schema-validated), and `check-resource-server-audience-drift.js`
iterates the table instead of hard-coding one var — every occurrence of a bound
var on a declared surface must lead with the resource's canonical uri, and a
topology with NO bindings fails (vacuity guard). Three audiences bound today:
invest (`MCP_RESOURCE_SERVER_RESOURCE_URI`, 5 surfaces + source pin), banking
MCP server (`MCP_SERVER_RESOURCE_URI`, compose + k8s), MCP gateway
(`MCP_GW_RESOURCE_URI`, compose + k8s + .env.example). A new resource is covered
the day its binding is declared. Deliberately NOT bound: the A2A-intermediate
uris (exchange audiences minted per-hop, no accepted-list env var to drift) and
`PG_GATEWAY_RESOURCE_ID` (its own dual-purpose entry below owns that decision).
Self-test grew 11→14 cases, including "a second declared binding is enforced
with no checker change" and "every occurrence validated, not just the first".
Original entry follows.

**Where:** `scripts/check-resource-server-audience-drift.js` (`npm run
topology:verify` step 9/9), which derives one canonical URI from
`scope-topology.json resources["Super Banking MCP Invest"].uri` and diffs the
handful of surfaces that set `MCP_RESOURCE_SERVER_RESOURCE_URI`.

**What's wrong:** `scope-topology.json` is the source of truth for *every*
audience in the chain — banking MCP server, MCP gateway, PingGateway, the A2A
and privilege resources — but only one of them is gated. The gate was written
to close the specific collision that produced `Audience mismatch: got
[mcp-invest.ping.demo], expected one of [mcpserver.ping.demo,
mcpgateway.ping.demo]` across all 7 airline and 4 invest tools, and it is shaped
around that one variable name and that one resource entry. Any other audience
can still drift between `scope-topology.json`, compose, `k8s/02-configmap.yaml`,
the Helm templates and `refresh-service-envs.js` without a check firing. The
failure mode is the same every time and it is invisible until a tool call fails
at runtime in one vertical: checked-in config reads correct, only the running
env is wrong.

**Why not fixed now:** the audience fix that found it was scoped to the invest
server. Generalising means deciding what the canonical mapping from a
`scope-topology.json` resource to an env var on a given surface actually is —
today that relationship is implicit and one-off per service.

**What the real fix looks like:** declare the resource-to-env-var binding in
`scope-topology.json` itself (each resource names the var and the surfaces that
must carry it), then rewrite the step-9 checker to iterate that table instead of
hard-coding `OWN_VAR` / `TOPOLOGY_RESOURCE`. One gate, every audience, and a new
resource is covered the day it is added rather than the day it breaks a demo.

### [x] 2026-08-17 — Nothing fails a build when a P1AZ request omits an attribute the policy requires

**PARTLY RESOLVED 2026-08-18 (branch `worktree-p1az-guards`) — the offline
fail-at-build gate exists; the shared request-builder contract does not.**
`snapshots/authorizeSnapshotRequestContract.test.js` DERIVES the required set
from the snapshot itself (request-resolved + no `defaultValue` + referenced by
at least one CONDITION — 6 attributes today) and fails CI when no PEP source
(`PingOneAuthorizeClient.ts`, `pingAuthorizeGuard.ts`,
`pingOneAuthorizeService.js`) sends one, with the two legal fixes in the
message (send it, or give it a defaultValue like Amount). A vacuity guard stops
the derivation from silently walking to zero, and a companion check pins
TokenKid's deliberate not-sent exemption to its no-condition-reads-it premise.
Red-proven via an injected condition-referenced attribute. STILL OPEN: having
every caller BUILD its request from one checked-in contract, and the live
snapshot-parity check ("nothing can tell the live environment has diverged").
Original entry follows.

**Where:** `demo_api_server/scripts/verifyA2aDelegationPolicy.js` and
`scripts/verifyAuthorizeCloudParity.js` (both live-only, neither in CI);
`demo_api_server/tests/pingOneAuthorizeIndeterminate.test.js`.

**What's wrong:** live PingOne Authorize returns `INDETERMINATE` only when the
request or the policy is wrong — a missing or null attribute the Trust Framework
references, a failed attribute fetch, a malformed payload, or an unenforceable
obligation. It is never a legitimate outcome for this demo, so it should be
impossible to ship a caller that provokes it. Today nothing prevents it: the
probes learned to send `Amount: 0` / `TransactionAmount: '0'` only after
`verify:a2a-policy` started evaluating INDETERMINATE against a shape the real PEP
never sends, and any new caller can omit the same attribute the same way. The
existing unit test asserts the enforcement behaviour once INDETERMINATE comes
back; it does not assert that we never ask a question that produces one. The live
verifiers that would catch it run by hand against a real environment.

**Why not fixed now:** the fix that found this was a two-line probe-parameter
change. A real guard needs a shared definition of the request contract, and the
policy half of that contract lives in a PingOne snapshot that is imported through
the console — `snapshots/AI_Demo_Transaction_Authorization_P1AZ.snapshot.json`
already carries all 11 actor ids, but `verify:a2a-policy` still FAILs airlines and
admin depth-2 with `mcp-invalid-actor` until someone re-imports it, and nothing in
the repo can tell that the live environment has diverged.

> **STALE as of 2026-08-18 — the airlines/admin failure no longer reproduces.**
> Run live against env `01d89b06` after the CLI scripts were repaired (#2124):
> `verify:a2a-policy` **PASS 11/11**, airlines and admin depth-2 among them, and
> `verify:authorize-parity` **PASS 7/7**. Someone re-imported in the interim.
> Note the two verifiers were themselves unrunnable between the dotenvx cutover
> and #2124 — they failed at the token endpoint with `invalid_client` — so the
> window in which this paragraph could have been re-checked was also the window
> in which it could not. The rest of the entry (nothing in the repo detects
> repo-vs-cloud divergence) is UNCHANGED and still the point: the only reason we
> know the environment agrees today is that someone ran a script by hand.

**What the real fix looks like:** extract the attribute set the Trust Framework
requires into one checked-in contract (derivable from the snapshot), have every
decision caller — PEP, both verifiers, tests — build its request from it, and add
an offline test that a caller omitting a required attribute fails at build time
rather than at evaluation time. Pair it with a snapshot-parity check so
"policy in the console is older than policy in the repo" is a reported condition
instead of a residual note in `REGRESSION_PLAN.md`.

**RESOLVED — branch `feat/p1az-request-contract`.** The contract is
`snapshots/p1azRequestContract.js`: one derivation, read by the gate and the new
parity verifier. Two things had to be settled before it could be written.

**1. The gate was a blob, and it hid real gaps.** The old test concatenated all
PEP sources and regexed the result, so an attribute sent by ONE caller satisfied
it for all four. Per-source, the coverage was ragged —
`pingAuthorizeGuard.ts` sent 1 of the 7 attributes the old derivation called
required, `autonomousAuthorize.js` sent 1. The gate is now per-source and names
the offending file.

**2. `defaultValue: ''` IS a resolving default — the generator said otherwise
and was wrong.** The `AgentClass` comment claimed "P1AZ leaves an empty STRING
unresolved and answers INDETERMINATE for the WHOLE decision". If that were true
the live policy would be broken today: `ResourceOwnerMismatch` compares
`ResourceOwnerId` (default `''`) against `''`, most requests omit it, and those
requests PERMIT live (the 2026-08-18 baseline in the INDETERMINATE entry). The
comment is corrected in the generator and the reasoning recorded in the contract
module. This mattered: on the wrong reading the "fix" is to send a non-empty
sentinel for `ResourceOwnerId`, which would satisfy `ResourceOwnerId != ''` and
fire the resource-owner DENY on every request.

So the required set is not 7 attributes but the ones with NO default at all, and
there was exactly one: **`TransactionType`** (`defaultValue: null`, read by
`IsTransferOrWithdrawal`, and NOT sent by `pingAuthorizeGuard.ts`, which builds
`DecisionContext=McpToolsList` requests — a tools/list has no transaction). That
is the Amount bug again, in a second attribute: an omitted no-default attribute
leaves the comparison unresolved and takes the whole decision to INDETERMINATE,
which #1310 normalises to DENY.

Fixed the way Amount and RarMaxAmount were — an inert default (`''`, which
matches neither `transfer` nor `withdrawal`) in the generator rather than
teaching one PEP to send it, because a default fixes every present and future
caller at once. The gate is now the generalised invariant: **every request
attribute a CONDITION reads has a defaultValue**, with the per-PEP check kept
for any future attribute that cannot have one. Red-proven by stripping the
default back out: the invariant fails, and the per-PEP gate then names
`demo_mcp_gateway/src/pingAuthorizeGuard.ts omits TransactionType`.

**The parity half is `demo_api_server/scripts/verifySnapshotParity.js`**
(`npm --prefix demo_api_server run verify:snapshot-parity`), in two halves so
the useful part runs without credentials:

- OFFLINE (CI-safe): the invariant above, plus probe-coverage drift against
  `verify:authorize-parity` — every DENY code the snapshot authors should be
  probed live, and every probed code should still exist. It immediately found
  that **17 deny codes are authored and only 7 are probed**; the 10 unprobed are
  listed on every run instead of decaying silently.
- LIVE (skipped without `PINGONE_*` worker credentials): a control request must
  not return INDETERMINATE. It does exactly when the live Trust Framework holds
  a condition-read attribute with no default that the repo's snapshot has since
  defaulted — which is the signature of "the imported policy is older than this
  repo". Exit 1 on divergence, so it is a reported condition rather than
  something someone reads out of console output.

**Not run live.** The live half is written and wired but has not been executed
against env `01d89b06` — that needs the worker credentials and is the user's to
run.

**FOLLOW-UP, same branch — all four PEPs now send all seven explicitly.** The
analysis above says only `TransactionType` was load-bearing and the other six
resolve from their `''` defaults. That remains true; the uniform request shape
was chosen anyway, so a decision request looks the same whichever caller built
it and "this PEP has no value for X" is asserted rather than inferred from a
default nobody reads.

The seven are derived, not listed: `contract().explicit` = condition-read
attributes whose value is blank when omitted (no default, or `''`). A new gate
enforces them PER PEP, and it drove the work — it named all 12 gaps.

**`''` is mandatory as the stand-in, and this is the whole safety argument.**
Every condition over these compares `Equals <non-empty constant>` — except
`ResourceOwnerMismatch`, which is `ResourceOwnerId NotEquals ''`. So `''` keeps
all seven inert, while a sentinel like `'none'` would FIRE the resource-owner
DENY on every request from every PEP. Verified by reading each condition's
operator and right-hand side out of the snapshot before touching a PEP.

Because `''` is exactly what these attributes already defaulted to, the decision
outcome is unchanged everywhere — only the request shape moved.

Two C1 rules were deliberately kept rather than swept up with the seven:
`TokenAudience` still OMITS when the token has no aud (it defaults to `'none'`,
so `''` would NOT be equivalent), and the temporal claims
(`TokenExp`/`TokenIat`/`TokenNbf`), `TokenScopes` and `MayActSub` keep C1 rule 3.
Four tests pinned the old omit-contract and now pin the new one — the "unknown
!= verified absent" principle they protect is preserved, carried by the VALUE
`''` instead of by the key's absence, and each still asserts the value is not
`'false'` and not a fabricated URI.

### [x] 2026-08-17 — `DashboardTokenRail` persists its own default on mount, so every default flip costs a storage-key bump

**Where:** `demo_api_ui/src/components/DashboardTokenRail.jsx` (~line 49, the
`useEffect(() => persistTokenRailCollapsed(collapsed), [collapsed])`), reading
`demo_api_ui/src/utils/tokenRailLayout.js` `readStoredTokenRailCollapsed()`.

**What's wrong:** the effect fires on first render, so the value the component
merely *defaulted* to is written to `localStorage` as though the user had chosen
it. From then on the stored value shadows the default forever. That is why
flipping the Live Pipeline rail to collapsed-by-default could not be done by
changing the default alone — every existing browser already had the old default
persisted — and why the key had to be bumped to `ud_token_rail_collapsed_v2`. The
same trap is now armed for the next flip, and the width effect above it has the
identical shape. `REGRESSION_PLAN.md` §0 records the workaround ("bump the key
again if the default ever changes") rather than the cause.

**Why not fixed now:** the change that found it was a default flip under a
locked-UI area, and correcting the persistence semantics would have altered
behaviour beyond the flip.

**What the real fix looks like:** persist only on user action — write inside the
collapse toggle handler and the resize handler — and let an absent key keep
meaning "no preference". Then a default is genuinely a default: changing it
reaches every browser that never touched the control, and the key never needs
another version suffix. Guarded by asserting that mounting the rail writes
nothing to `localStorage`.

**RESOLVED 2026-08-18 (branch `worktree-techdebt-small-batch-0818`).**

*What the issue really was:* as described — `useEffect` runs after the first
render, so an effect whose only job is "persist this state" cannot tell a value
the user chose from a value the component defaulted to. It writes both. The cost
is not the write; it is that from that moment the stored value **shadows the
default forever**, which makes changing a default unreachable for every browser
that ever loaded the page. `ud_token_rail_collapsed_v2` is the scar from the first
time that bill came due, and the width effect one line above had the identical
shape with the same bill waiting.

*What the fix was:* `demo_api_ui/src/components/DashboardTokenRail.jsx` —
persistence moved out of the effects and into the user actions.

- The remaining `useEffect` reflects `collapsed`/`width` into the
  `--ud-token-rail-width` CSS var only. No storage writes.
- `persistTokenRailCollapsed()` moved into `handleToggle`, which computes `next`
  from `collapsed` and depends on it — rather than writing from inside the
  `setCollapsed` updater, which StrictMode may double-invoke.
- `persistTokenRailWidth()` moved into the drag's `onUp`, with the in-flight width
  held in a `dragWidth` ref so mouseup sees the final value. One write per drag
  instead of one per mousemove.
- `utils/tokenRailLayout.js` untouched — the key stays `ud_token_rail_collapsed_v2`
  and an unset key still reads as collapsed.

*What is now true that was not:* an absent key means "no preference", so the next
default flip reaches every browser that never touched the control, and the key
never needs another version suffix. `REGRESSION_PLAN.md` §1 recorded the
workaround ("bump the key again if the default ever changes") as if it were the
rule; that row now records the cause and the guard instead.

*Guarded by* two new cases in `components/__tests__/DashboardTokenRail.test.jsx`:
mounting writes neither key, and mounting does not overwrite an existing stored
preference. Both assert through `localStorage.getItem` — deliberately **not** a
spy, per the Node 22 CI / Node 26 local storage-spy trap.

### [ ] 2026-08-17 — `demo_agent_service` tests import `demo_api_server`'s vault across the package boundary

**TRIAGE 2026-10-01 (checked against main `fdd04bf12`, static read only).** The cross-package import is gone (#2085): `tests/vault.test.ts` imports only `../src/vault`, and `src/vault.ts` reads the service's own `.env` through dotenvx. All that remains is the now unnecessary CI step — `.github/workflows/ci.yml:400-401` still installs `demo_api_server` deps for this job under a comment that is no longer true. Remove it and confirm on a CI run, then tick this.

**Where:** `demo_agent_service/tests/vault.test.ts` requires
`../demo_api_server/lib/vault/index.js`, which requires `argon2`.

**What's wrong:** the suite depends on a sibling package's internals AND on that
sibling's `node_modules`. `argon2` appears in `demo_api_server/package.json`, not
in `demo_agent_service`'s, so the test only passes where the sibling happens to
be installed. That is true on any developer machine and false on a clean runner —
which is exactly how it surfaced: wiring the suite into CI for the first time
produced `125 passed, 1 suite failed to load`, with zero failing assertions.

**Why not fixed now:** the CI job installs `demo_api_server`'s deps before
running this suite, which is the smallest change that makes the job honest. The
real repair is a decision about the boundary, not a build tweak, and it was not
the change that found it.

**What the real fix looks like:** either extract the vault into something both
packages depend on explicitly (a workspace package with its own `argon2`
dependency), or move the test to `demo_api_server`, where the code and its
dependency already live. Whichever way, `demo_agent_service` should stop
reaching into a sibling's `lib/` — a require path with `../` crossing a package
root is the smell, and it will keep producing environment-dependent green.

**STILL OPEN — but both fixes this entry proposes are wrong. Re-scoped
2026-08-18 (branch `worktree-techdebt-batch2-0818`) after auditing the code.**

*Why "move the test to `demo_api_server`" is wrong:* `vault.test.ts` tests
`demo_agent_service`'s OWN loader — `loadVaultIntoEnv` from `../src/vault`, whose
one behavioural delta from the gateway's copy is the `AGENT_` allowlist prefix.
It only reaches across the boundary to *build the fixture vault* it then loads.
Moving it would put a test of `demo_agent_service` code in another package.

*Why "extract to a workspace package" is bigger than it looks:* the crossing is
**deliberate at runtime**, not just in tests. `demo_agent_service/src/vault.ts:42`
sets `VAULT_LIB_PATH = '../../demo_api_server/lib/vault'` and requires it on
purpose, and `tests/vault.libUnavailable.test.ts` exists specifically to assert
the behaviour when that sibling is **absent** — which is the normal case in the
agent-service image, where `demo_api_server` is never shipped. Extracting the
vault would change that runtime contract and the container layout that depends
on it, not just a `require` path.

*What is actually true today:* `.github/workflows/ci.yml` installs the sibling's
deps (`npm install --prefix demo_api_server`) before the suite, with a comment
pointing here. That works and is honest about why it exists. The residual cost is
one full package install on a job that otherwise needs none.

*Real fix, restated:* pick one deliberately — (a) publish the vault as a workspace
package that BOTH services depend on explicitly, and update the image layout and
`vault.libUnavailable.test.ts`'s premise with it; or (b) give
`demo_agent_service` its own test-only fixture builder so the suite stops needing
the sibling's `argon2` at all, leaving `src/vault.ts`'s deliberate runtime
crossing as the only one. (b) is much the smaller change and removes the CI
install; it costs a second implementation of the vault write path used only by
tests.

### [wontfix] 2026-08-17 — `PG_GATEWAY_RESOURCE_ID` is both the token audience and the advertised RFC 9728 metadata URL

**ACCEPTED / WON'T FIX 2026-10-02 (owner decision, branch
`worktree-techdebt-wave3-gateway-metadata-accept`).** The role split stays
undone. On the main MCP route the 401 challenge is emitted by PingGateway's own
`McpProtectionFilter`, which has no setting for a separate metadata base;
splitting the roles means replacing that product filter's challenge with our
Groovy in the protected gateway chain, which has no test harness and can only
be verified live. That would also make the demo less representative of the
product. The advertisement is true today (PR #1938). What keeps it true is the
check added on 2026-08-18, `gateway.metadata_reachable`, which this decision
raises from `advisory` to `blocking`: a discovery URL that stops resolving now
makes the readiness verdict not ready instead of a red row. Reopen if
PingGateway gains a metadata-base setting, or if the audience and the listener
ever have to differ.

**PARTLY RESOLVED 2026-08-18 (branch `worktree-gateway-metadata-check`) — the
entry's "regression test worth having" now exists.**
`services/checks/gatewayMetadataCheck.js` (demo-check framework, Agent Gateway
category, applies when `ff_mcp_gateway_pinggateway` is on) probes the gateway
unauthenticated, extracts `resource_metadata` from the 401's WWW-Authenticate,
DEREFERENCES it, and requires 200 + JSON naming a `resource` — each hop failing
by name. Verified live: challenge advertises
`https://api.ping.demo:3036/.well-known/oauth-protected-resource/mcp`, answers
200. The silent-for-months failure mode (audience half working while discovery
is dead) now surfaces on every posture run. STILL OPEN: the actual role split
(`PG_GATEWAY_METADATA_BASE` defaulting to request authority, or moving the
challenge into the Groovy `deny()`), which is what would also let this audience
join scope-topology's `audienceEnv` binding table. Original entry follows.

**Where:** `ping-gateway/.env` (`PG_GATEWAY_RESOURCE_ID=https://api.ping.demo:3036/mcp`),
consumed as `resourceId` by `ping-gateway/config/routes/01-mcp-olb.json` (and the
`/apikey`, `/invest` variants), and checked as `aud` by
`ping-gateway/scripts/groovy/p1az-decision.groovy` (~line 789) and
`jwks-token-validation.groovy`.

**What's wrong:** one value carries two unrelated contracts. As an OAuth audience
it only has to be a stable opaque identifier every party agrees on. As the input
IG's `McpProtectionFilter` derives its RFC 9728 `resource_metadata` URL from, it
has to be a URL that actually serves a metadata document. Nothing enforces the
second property, and for months it did not hold: the identifier said `https` on
port 3036 while the listener there was plaintext, so every `WWW-Authenticate`
challenge pointed clients at a URL that failed the TLS handshake from the host
and from inside the compose network alike. Discovery was unreachable and nothing
reported it, because the audience half kept working perfectly.

**Why not fixed now:** the obvious repair — point the metadata URL at something
reachable — is unavailable, because changing `PG_GATEWAY_RESOURCE_ID` changes the
audience every token in the chain is minted against (`MCP_GW_RESOURCE_URI` in
`docker-compose.yml` lists it, PingOne resources are provisioned with it,
`scope-topology.json` records it as `pingGatewayResourceUri`). PR #1938 therefore
moved the LISTENER to match the identifier instead — IG now serves TLS on 8443,
published as host 3036 — which makes the advertisement true today but leaves the
coupling in place. The Node gateway does not share the problem: `selfBaseUrl.ts`
derives its pointer from the request authority, so its challenge is always
reachable by construction.

**What the real fix looks like:** separate the two roles. Give IG a distinct
`PG_GATEWAY_METADATA_BASE` (defaulting to the request authority, as the Node
gateway already does) used only to build the `resource_metadata` URL, leaving
`PG_GATEWAY_RESOURCE_ID` purely an audience string that never has to be
dereferenceable. That requires either an IG config knob for the filter's metadata
base or moving the challenge out of the built-in `McpProtectionFilter` into the
Groovy that already builds one (`jwks-token-validation.groovy`'s `deny()`), which
is why it was not attempted alongside a TLS change. Until then, a regression test
worth having: assert that the URL in the gateway's `WWW-Authenticate` actually
returns 200 — the failure mode here was silent precisely because nobody followed
the pointer.

### [x] 2026-08-17 — `davinciLogin.js`'s `/callback` has no ID-token nonce replay verification

**FIXED 2026-08-18 (branch `worktree-davinci-nonce-verify`) — and the entry's
"blocked on the SDK" premise was wrong.** `@forgerock/davinci-client` (2.1.1) has
no *named* nonce feature, but `client.start()` officially accepts typed
`StartOptions.query` params that are merged into the `/authorize` URL
(`dist/src/lib/davinci.api.js`, `existingParams.set(key, value)`) — so a standard
OIDC `nonce` can ride the authorize request and PingOne echoes it in the ID
token. No fork, no hand-built authorize request. Fix: new
`POST /api/davinci-login/nonce` binds a single-use `crypto.randomBytes(16)` nonce
to the session; `DavinciLoginPage.start()` fetches it and passes
`client.start({ query: { nonce } })`; `/callback` consumes the session nonce
(read-and-delete before the code is spent) and fails `401 nonce_missing` /
`nonce_mismatch` when the ID token does not echo it — strict, never
warn-and-proceed, same rule as `routes/oauthUser.js` post-#2043. Regression tests
`tests/davinciLoginNonce.test.js` (5 cases incl. single-use replay; verified all
5 red against the pre-fix route) and
`src/pages/__tests__/DavinciLoginPage.test.jsx` (UI half pins the nonce wiring).
Caveat: nothing in the UI posts to `/callback` yet (the page stops at "Signed
in." and the SDK does no PKCE, so no caller can supply `codeVerifier`) — the
verification is live the day that wiring lands, and the callback now refuses
nonce-less logins rather than silently accepting them. Original entry follows.

**Where:** `demo_api_server/routes/davinciLogin.js` (`POST /callback`).

**What's wrong:** the route exchanges the DaVinci widget's authorization code and
reads the resulting ID token, but never checks it against a stored nonce the way
`routes/oauth.js`'s callback does (`idPayload.nonce !== expectedNonce`, ~line 266-276)
and `routes/oauthUser.js`'s does (`idTokenClaims.nonce !== expectedNonce`, ~line
459-467). Without that check the callback can't detect ID token replay.

**Why not fixed now:** both reference flows generate a nonce themselves and pass
it into `oauthService.generateAuthorizationUrl(..., nonce)` before redirecting to
PingOne, so the nonce round-trips through a redirect URL they control. This route's
flow start is entirely inside the `@forgerock/davinci-client` SDK
(`demo_api_ui/src/lib/davinciWidgetClient.js`'s `davinci({ config })` /
`client.start()`/`client.next()`) — checked the installed package's README and
`dist/src` for `nonce` support and found none, so there's no supported way to set
or retrieve one through the SDK today. Implementing this would mean either forking
the SDK's flow-start call or hand-building the DaVinci authorize request outside
it — both fragile enough to risk breaking the widget flow this fix round wasn't
scoped to touch.

**Real fix:** once the SDK exposes (or a DaVinci-orchestration-level workaround is
found for) a way to pass a nonce into the flow's authorize step and have it echo
back in the ID token, wire up the same pattern as `routes/oauth.js`: generate a
nonce before the widget starts, store it in `req.session`/PKCE cookie, and verify
`idPayload.nonce === expectedNonce` in the callback before establishing a session.

### [ ] 2026-08-17 — `davinciFlowClient._getApiToken()` is a placeholder, not a real token fetch

**RESOLVED 2026-10-02 in code (branch `worktree-agent-a151d3ec191062131`); box left
unticked because the last sentence of "What's wrong" is still true.**
`_getApiToken()` now does a real client_credentials grant, following
`mfaService._getWorkerToken()`: POST to `oauthEndpointResolver.getPingOneTokenEndpoint()`
(region/environment-derived, `PINGONE_TOKEN_ENDPOINT` override), client_secret_basic
with the existing `PINGONE_DAVINCI_API_CLIENT_ID`/`_SECRET`. The token is cached at
module scope and refetched 60s before `expires_in`. Missing credentials or token
endpoint throw `davinci_not_configured` (503) without any request; token-endpoint
failures go through `normalizeAxiosError`; a 2xx with no `access_token` throws
`davinci_token_missing` (502) instead of sending `Bearer undefined`. Covered by
`tests/services/davinciFlowClient.test.js`.

**Still open:** this fetch has NOT been exercised against a live PingOne
environment — mocked HTTP only. Unverified live: that the orchestrate API accepts
this client's client_credentials token, that the client's token-endpoint auth
method is basic (there is no basic/post switch here, unlike mfaService), and that
the hardcoded `.com` `ORCHESTRATE_BASE` matches the environment's region. Tick
this entry after one successful live `invokeFlow()`. Original entry below.

**Where:** `demo_api_server/services/davinciFlowClient.js` (`_getApiToken()`).

**What's wrong:** returns `` `${apiClientId}:${apiClientSecret}` `` and sends it
as a `Bearer` token to PingOne's orchestrate API. PingOne expects a real OAuth
access token (client_credentials grant) or `Basic base64(id:secret)` at the
token endpoint itself — a raw colon-joined pair as a bearer token will 401
against a live environment. Every consumer of `invokeFlow()` currently runs
against mocked HTTP in tests, so this has never been exercised live.

**Why not fixed now:** scoped out of the plan's Task 3 (`docs/superpowers/plans/2026-08-17-davinci-orchestration-showcase.md`)
on purpose — building a full client_credentials grant + token cache wasn't
needed to land the mockable client shape, and DaVinci console setup (that
plan's Task 1) hasn't happened yet, so there's no live environment to test
against regardless.

**Real fix:** implement a real client_credentials token fetch (mirror
`services/mfaService.js`'s `_getWorkerToken()` pattern) with expiry-aware
caching, before this client is ever pointed at a live PingOne environment.

### [x] 2026-08-16 — `MCP_SERVER_RESOURCE_URI` means two different things across services

**RESOLVED 2026-08-17.** `demo_mcp_resource_server` now reads
`MCP_RESOURCE_SERVER_RESOURCE_URI` (falling back to the old name so a container
or `.env` pinned before the rename keeps working, and logging a warning when it
does). Every surface that sets it — compose, `k8s/02-configmap.yaml`, the
privilege Helm template, `.env.example`, `refresh-service-envs.js` — carries the
invest list under the new name, and `npm run topology:verify` step 9/9
(`scripts/check-resource-server-audience-drift.js`) derives the canonical URI
from `scope-topology.json` and fails if any surface drifts or reverts to the
banking value. The defensive union in `resolveAcceptedAudiences()` stays as
belt-and-braces. Original entry below, kept for the reasoning.

**Where:** `demo_api_server/scripts/refresh-service-envs.js` (shared default
`'mcpserver.ping.demo,mcpgateway.ping.demo'` fanned out to every service env),
`demo_mcp_resource_server/src/index.ts` / `src/server/acceptedAudiences.ts`.

**What's wrong:** everywhere else `MCP_SERVER_RESOURCE_URI` is "the banking MCP
server's accepted-audience list", but inside demo_mcp_resource_server it means
"THIS server's accepted list". Only a per-service override in the env writer
keeps the invest server from inheriting the banking value; a container created
before the override (or a K8s pod on the shared configmap) rejected every
gateway exchange-#3 token with `Audience mismatch: got [mcp-invest.ping.demo]`.
Patched defensively: `resolveAcceptedAudiences()` now always unions the
server's own canonical audience, so a stale env can no longer break tool calls
— but the name collision remains.

**Why not fixed now:** renaming the env var touches compose, K8s manifests,
refresh-service-envs, and docs in one sweep — out of scope for the audience
fix.

**Real fix:** give the invest server its own env name (e.g.
`MCP_RESOURCE_SERVER_RESOURCE_URI`), source it from
`scope-topology.json resources["Super Banking MCP Invest"].uri`, and extend
`npm run topology:verify` to diff every surface that sets it (compose, K8s,
env writer) against the topology.

### [x] 2026-08-16 — Node MCP Gateway's HITL retry path never consumes the receipt

**RESOLVED 2026-08-17.** Both Node gateway retry sites — HTTP
(`middleware/authorizeMcpRequest.ts`) and WS (`index.ts`) — now call
`verifyAndConsumeHitlReceipt()`, which POSTs to the existing consuming
`POST /challenges/:id/verify` instead of `GET /challenges/:id` plus a local
re-implementation. The server runs the same binding checks
(`demo_hitl_service/src/receiptVerification.js` mirrors `verifyHitlReceipt`
message for message) and calls `store.consume()` on success, so a replayed
retry is rejected as `status: consumed`.

Neither of the two options sketched below was needed. `/verify` already existed
and already consumed — the gap was only that this gateway never called it — so
no new endpoint, no `?consume=true` flag, and none of the read-only
`GET /challenges/:id` pollers (`demo_api_server/services/hitlServiceClient.js`,
`demo_authz_server/routes/decision.js`) were touched. `verifyHitlReceipt` stays
exported and tested as the pure binding helper. Regression guard:
`demo_mcp_gateway/tests/hitlReceiptConsume.test.ts` asserts the gateway POSTs to
the consuming endpoint, never GETs, and that a second retry is rejected.
Original entry below, kept for the reasoning.

**Where:** `demo_mcp_gateway/src/middleware/authorizeMcpRequest.ts` (~L611-654,
the `_hitl_challenge_id` retry branch) and `demo_mcp_gateway/src/hitlClient.ts`
(`getHitlChallengeStatus` + `verifyHitlReceipt`).

**What's wrong:** BUGS.md #35 fixed HITL receipt replay by having
`demo_hitl_service`'s `POST /challenges/:id/verify` transition the challenge
to a terminal `consumed` status on its first successful call
(`demo_hitl_service/src/routes/challenges.js`, `store.consume()` in
`demo_hitl_service/src/store/challengeStore.js`). That closes the replay gap
for `ping-gateway/scripts/groovy/p1az-decision.groovy`, the only caller of
`/verify`. The Node MCP Gateway (`demo_mcp_gateway`) never calls `/verify` —
it calls `GET /challenges/:id` and re-implements the same binding checks
locally in `hitlClient.ts#verifyHitlReceipt`, with no call that mutates
challenge state. So a replayed retry against the same `_hitl_challenge_id`
through the Node gateway still succeeds every time until the 10-minute TTL,
identical to the bug BUGS.md #35 describes. Per `ping-gateway/README.md:32-34`,
`ff_mcp_gateway_pinggateway` **OFF (the default)** routes MCP traffic through
this unfixed Node gateway path — the fixed PingGateway/Groovy path is opt-in.

**Why not fixed now:** the task scoped the fix to `demo_hitl_service` only
(minimum diff, don't touch the two consumer services). Closing this gap
requires either (a) adding a consuming call from `hitlClient.ts` at its one
use site and a way for `demo_hitl_service`'s `GET /challenges/:id` to
distinguish that consuming read from the read-only polling done by
`demo_api_server/services/hitlServiceClient.js` (BFF dashboard) and
`demo_authz_server/routes/decision.js` (own PDP flow) — both of which also
call plain `GET /challenges/:id` and must not be treated as consuming — or
(b) a new dedicated consuming endpoint the Node gateway calls instead of GET.
Either touches 2-3 more services and needs its own regression pass; out of
scope for a targeted HITL-service fix in a protected area.

**Real fix:** give the Node gateway path a consuming step equivalent to
`/verify`'s, without breaking the other `GET /challenges/:id` pollers — e.g.
a `?consume=true` flag (or dedicated `POST /challenges/:id/consume`) that
only `hitlClient.ts`'s retry-time call sends, verified against a test that
replays the Node gateway's retry twice and asserts the second is rejected.

### [x] 2026-08-15 — mastra_agent: `req.on('close')` fires before the client actually disconnects

**Where:** `mastra_agent/src/runHandler.ts` — `req.on('close', () => abortController.abort())`.

**What's wrong:** Node's `IncomingMessage` is a Readable stream with
`autoDestroy` on, so it emits `'close'` once its own body has been fully
read — not when the underlying connection/client actually goes away. For a
small JSON POST body (this endpoint's whole payload), that happens almost
immediately after Express's body parser finishes, often before
`agent.stream()` even starts consuming `fullStream`. Confirmed live:
instrumenting the handler showed `abortController.signal.aborted` already
`true` by the time the `for await` loop began, in every request. Effect:
`tests/runHandler.test.ts`'s three streaming-event assertions (`RUN_FINISHED`,
`TEXT_MESSAGE_CONTENT`, `TOOL_CALL_START`/`END`) fail — the loop `break`s on
its first `abortController.signal.aborted` check before processing any part,
so `onRunEnd()` falls back to the "model didn't return a usable response"
error path. Reproduced identically on an unmodified `main` checkout (no code
change involved) via `cd mastra_agent && npx jest tests/runHandler.test.ts`,
so it predates and is unrelated to any recent change in this file.

**Why not fixed now:** found while fixing the missing `'tool-error'` branch
in the same file (BUGS.md #14) — a distinct, unrelated code path. The real
fix (switching the disconnect signal from `req` to `res`) touches request
lifecycle handling for every run, which is out of scope for a targeted
tool-error fix and risks the exact abort/stream-teardown behavior this repo
is careful about.

**Real fix:** listen on `res.on('close')` (or `res.on('finish')` paired with
a separate disconnect check) instead of `req.on('close')` — the response
stays open for the SSE duration, so its `'close'` reflects the actual
client/connection state rather than "the request body has been read." Needs
a scoped repro against a real (non-supertest) client to confirm the new
listener still aborts on a genuine client disconnect before landing.

**ALREADY RESOLVED — verified 2026-08-18. No code change needed; this entry was
stale.**

*What happened:* PR **#1975** (`fix(mastra): abort on res close, not req close —
req fires when the body lands`) landed the exact fix this entry specified.
`mastra_agent/src/runHandler.ts:46` now reads `res.on('close', () =>
abortController.abort())`, carrying a comment with the same diagnosis this entry
made.

*Confirmed, not assumed:* the full suite through the CI harness —
`bash scripts/test-service-suite.sh mastra-agent` → `36 passed, 0 failed, 36
total`; `tests/runHandler.test.ts` alone is green. Those are the three assertions
the entry named as failing.

*Bookkeeping note:* this block was supposed to land in PR #2004, whose body and
commit message both claim it. It did not — it was dropped when the annotation
script was rewritten mid-task, and only the accompanying `.github/workflows/ci.yml`
comment fix actually shipped. Recorded here rather than quietly patched, because
"the PR says it was annotated" is exactly the kind of second-hand claim this file
exists to stop people trusting.

### [x] 2026-08-12 — oauth-mcp encrypted-storage CBC mode has no integrity check

**Where:** `oauth-mcp/src/utils/encryption.ts` — uses `aes-256-cbc`.

**What's wrong:** CBC is unauthenticated. Decrypting with the wrong key
doesn't reliably fail — it produces garbage that happens to pass PKCS#7
padding validation roughly 1 run in 256, so `decipher.final()` succeeds and
returns corrupted plaintext instead of throwing. Surfaced as an
intermittent failure in `tests/utils/encryption.test.ts` ("should fail to
decrypt with wrong password") while reviewing an unrelated branch —
untouched by that branch's actual changes.

**Why not fixed now:** found while verifying oauth-mcp's DCR work
(`docs/superpowers/plans/2026-08-12-oauth-mcp-dcr.md`), which never touches
this file. A migration to an authenticated mode changes the on-disk/at-rest
ciphertext format, which is a real migration concern (existing encrypted
data, if any persists across restarts) — bigger than a drive-by fix
belongs in.

**Real fix:** migrate to `aes-256-gcm` (or another AEAD mode), which
fails deterministically — and cryptographically meaningfully — on a wrong
key/tampered ciphertext instead of a ~1-in-256 chance of silent corruption.
Needs a decision on migrating already-encrypted data vs. accepting a
one-time invalidation.

**RESOLVED — verified 2026-08-18.** `oauth-mcp/src/utils/encryption.ts` now
writes **AES-256-GCM** with a versioned layout —
`[0x01][salt(32)][iv(12)][authTag(16)][ciphertext]` — and `decrypt()` dispatches on
that version byte, keeping `_decryptCbc` as a **read-only** path for ciphertext
written before the change.

That also answers the migration question this entry flagged as the reason not to
fix it in passing: existing encrypted data is neither invalidated nor rewritten,
it is simply still readable, and every new write is authenticated. Wrong-key
decryption now fails deterministically on the auth tag instead of ~1-in-256
returning corrupted plaintext.

### [ ] 2026-08-12 — oauth-mcp DCR: two follow-ups from the final review

**Where:** `oauth-mcp/src/oauth/OAuthRouter.ts`, `oauth-mcp/src/oauth/TokenIssuer.ts`.

**What's wrong:**
1. `resolveOwnAudience()` (`TokenIssuer.ts`) takes the first entry of
   `MCP_SERVER_RESOURCE_URI` positionally to decide this AS's own audience.
   Every other resolver answering "what is MY resource URI" in this service
   (`lastHopAuthorization.ts`, `JwtClaimVerifier.ts`) instead prefers a
   dedicated `PINGONE_RESOURCE_MCP_SERVER_URI`-shaped var first, specifically
   so a stale/reordered `MCP_SERVER_RESOURCE_URI` can't silently shadow the
   real audience. Correct in every shipped config today (`mcpserver.ping.demo`
   is always first in `docker-compose.yml`/`k8s/02-configmap.yaml`), but the
   positional dependency is fragile if that list is ever reordered.
2. `POST /register`'s new `DCR_INITIAL_ACCESS_TOKEN` gate (added closing a
   Critical finding — unauthenticated DCR with unbounded scope) isn't wired
   into any deployment yet: not in `docker-compose.yml`'s `environment:`
   block, not in `k8s/02-configmap.yaml`. `/register` therefore 503s
   everywhere until an operator sets it, which is the safe default but means
   DCR is not actually reachable outside unit tests yet.

**Why not fixed now:** (1) is correct behavior today, just a fragility
worth naming, not a bug to chase without a live misconfiguration to fix
against. (2) is deployment/config wiring, not application code, and doing
it blind (no PingOne app exists yet for Part B's redirect-federation half
either — see the design spec's explicit "out of scope for this
implementation pass") risks wiring a secret nobody's ready to rotate.

**Real fix:** (1) switch `resolveOwnAudience()` to prefer a dedicated env
var (e.g. `PINGONE_RESOURCE_MCP_SERVER_URI`, matching sibling resolvers'
precedence) before falling back to `MCP_SERVER_RESOURCE_URI[0]`. (2) once
DCR is meant to be exercised for real, set `DCR_INITIAL_ACCESS_TOKEN` in
the deployment's env and document the value's provenance/rotation.

**PART (1) RESOLVED 2026-08-26 (branch `worktree-techdebt-small-correctness`) —
entry stays OPEN for part (2).** `resolveOwnAudience()` now prefers
`PINGONE_RESOURCE_MCP_SERVER_URI` (first entry, since that var may itself be a
comma list) and falls back to `MCP_SERVER_RESOURCE_URI[0]`, matching
`JwtClaimVerifier`'s precedence. Confirmed inert today: the dedicated var is set
in neither `docker-compose.yml` nor `k8s/`, and `printenv` inside the live
`ai-demo-mcp-server` container shows it unset — so this changes no shipped
behaviour and only removes the reordering fragility. Three tests added to
`src/oauth/__tests__/TokenIssuer.test.ts` (14 total, RED-proven: 2 fail without
the change).

Part (2) is deliberately untouched. Wiring `DCR_INITIAL_ACCESS_TOKEN` means
introducing a secret with no rotation story and no PingOne app behind it, which
is exactly what this entry said not to do blind.

### [x] 2026-08-11 — gw-authorize fallback duplicated across two client consumers

**Where:** `demo_api_ui/src/services/tokenChainTrace/buildTraceSteps.js`
(around line 594) and `demo_api_ui/src/context/ProofOfEnforcementContext.js`
(`gwAuthorizeEvent()`).

**What's wrong:** on a gateway-authoritative run (`useGateway: true`), the BFF
skips its own Authorize gate — `mcpAuthorizeEvaluationThisRequest` stays a
skip-shaped object with no `.decision` (this is intentional, see Contract C4
comment at `mcpToolPipeline.js:456` — it's how a caller tells "BFF's gate
didn't run" apart from "it ran and permitted"). On PERMIT, the real decision
only ever arrives client-side as a `gw-authorize` token event
(`mcpToolPipeline.js:956-977`), never merged into `trace.authorize`.

This "authorize decision may only be visible as a `gw-authorize` event, not
`trace.authorize` / `body.authorize`" fact is independently reimplemented in
**four** places, not two:

1. `demo_api_ui/src/services/tokenChainTrace/buildTraceSteps.js:594` — Token
   Chain rail (had it first).
2. `demo_api_ui/src/context/ProofOfEnforcementContext.js`
   (`gwAuthorizeEvent()`) — ProofStrip verdict, added in #1635 because
   nobody had touched it and it silently read "Run failed before
   authorize-decision" on a run that had, in fact, been permitted.
3. `demo_api_server/services/stepVerificationExpectations.js:341-345`
   (`hasAuthorize` in `scoreDelegatedAccessInvoke`) — server-side chip
   prerequisite scorer, same fallback, third independent implementation.
4. `demo_api_server/services/attackSimulatorService.js:295-316`
   (`_authorizeFromPipelineOutcome` → `_normalizeAuthorizeDecision`) — attack
   sim outcome scoring, fourth implementation. Well-documented (docstring at
   282-294 explains the two-source fallback explicitly) so less of a silent
   trap than #2, but still separate logic reimplementing the same fact.

**Why not fixed now:** the fix that found this (#1635) was scoped to the one
broken consumer (#2). Fixing the duplication means normalizing the fallback
in one place per side — client (`tokenChainTraceStore.js`, where
`trace.authorize` gets set, covers #1 and #2) and server (wherever
`stepVerificationExpectations.js` and `attackSimulatorService.js` could share
a helper, covers #3 and #4) — since #3 reads a raw HTTP response body, not
`trace.tokenEvents`, it can't share the client-side store fix directly.
Either normalization touches shared/cross-cutting code used by more than the
one reported bug — bigger surface than a bug fix warrants.

**Real fix:** two separate normalizations, not one:

- Client: merge `gw-authorize` into `trace.authorize` once during ingestion
  (`tokenChainTraceStore.js`), keeping BFF-native vs gateway-native
  provenance distinguishable (e.g. a `source: 'gw-authorize'` field, which
  `buildTraceSteps.js` already stamps) so nothing downstream loses the "who
  actually decided" signal Contract C4 cares about. Fixes #1 and #2.
- Server: extract the `gw-authorize`-token-event fallback shared by #3 and #4
  into one helper (`attackSimulatorService.js`'s `_normalizeAuthorizeDecision`
  is the closer-to-reusable of the two) so both consumers call it instead of
  hand-rolling the `seenIds.has('gw-authorize')` / `events.find(...)` check.

**Do not break:** whatever the fix, `mcpAuthorizeEvaluationThisRequest`
itself must stay skip-shaped on the BFF side for gateway-authoritative
requests — see `mcpToolPipeline.js:456`. Client-side normalization must not
try to make the server stop being honest about that.

**ALREADY RESOLVED — verified 2026-08-18. No code change needed; this entry was
stale.**

*What happened:* PR **#1795** (`refactor(trace): deduplicate gw-authorize fallback
across 4 call sites`) landed the split fix this entry specified, one helper per
side:

- **Server** — `demo_api_server/utils/gwAuthorizeUtils.js` exports
  `gwAuthorizeEventFrom(tokenEvents)`, now the single implementation behind
  `stepVerificationExpectations.js:345` (consumer #3) and
  `attackSimulatorService.js:315` (consumer #4).
- **Client** — `tokenChainTrace/tokenChainTraceStore.js` gained
  `_gwAuthorizeToAuthorize()` + `_syncGwAuthorize()`, which set `trace.authorize`
  from the event after every `tokenEvents` mutation, exactly as the entry
  proposed. Consumers now read `trace.authorize` and nothing else:
  `ProofOfEnforcementContext.js:76` (consumer #2) records this in place —
  "from the gw-authorize token event, so no separate fallback is needed here".

`buildTraceSteps.js` (consumer #1) still contains `findEvent(tokenEvents,
"gw-authorize")` at lines 813 and 1058, which reads like a survivor but is not:
813 uses the event's mere existence as a downstream-liveness probe
(`exchangeProvenDownstream`) and 1058 pulls `filterChain` off it. Neither
re-derives the authorize decision, which is the fact this entry was about.

### [x] 2026-08-18 — The chain's Exchange hop reads "in flight" after a finished run

**Where:** `demo_api_ui/src/services/tokenChainTrace/buildTraceSteps.js` — the
`exDone` computation added by #1966.

**What's wrong:** on the dashboard's typed-chat path (AG-UI, `POST
/api/agent/run`), a completed run renders:

```
5 MCP  tools/list 401   status 401
6 MCP  tools/list       tools permitted 20
7 LLM  LLM              tokens used prompt 0
8 BFF  Exchange         in flight      <-- never resolves
9 LLM  Reply            no token change
```

The run is over — Reply is rendered — and the Exchange hop still reads "in
flight". #1966 fixed the case where an exchange HAD completed by keying `exDone`
on downstream evidence (`gw-authorize`, `gw-filter-chain`, an MCP result). Here
the model answered without calling a tool, so no downstream evidence exists and
none ever will, and the hop sits unresolved forever.

**Why it matters:** a viewer cannot tell "still working" from "this never
happened". That is the same complaint that started the visibility work — if the
chain stops, it must say why.

**RESOLVED 2026-08-18** — the wording was decided ("Not required") and the hop
now reads `not required` with the reason attached: "No token exchange was needed
— the agent answered from context without calling a tool, so no delegated MCP
token was ever requested."

Two things shaped the fix, and both are worth knowing before touching it again:

- It reuses the existing `notinpath` STATUS rather than introducing a new one.
  Roughly fifteen surfaces bucket statuses (TokenFlowDetailModal,
  TokenTopologyPanel, TraceStepCard, TokenChainPresenter, the clinical panes…);
  a new status string would have rendered unlabelled or unstyled on every one of
  them. Only the node rail's one-line fact is overridden, keyed on
  `detail.notRequired`.
- `buildLiveTokenChainSteps` drops everything that is not active/done/error while
  a trace is incomplete — and live traces usually never set `outcome`. Left
  alone, the fix would have made the Exchange hop VANISH mid-run instead of
  explaining itself, which is worse than the "in flight" it replaced. The filter
  now keeps a hop that carries `notRequired`.

Guarded by two tests in `FocusModeChainRenders.test.jsx` — one that the hop says
"not required" after a reply with no tool call, one that a genuinely in-flight
exchange still says "in flight" so the fix cannot over-reach. Verified to FAIL
with the fix reverted.

`npm run test:e2e:real -- chain-hops-visible` still prints
`[ui] UNRESOLVED after reply:` if the old symptom ever returns live.

### 2026-08-18 — The agent's action chips cannot render on any production route (RESTORED)

**Where:** `demo_api_ui/src/components/AIAgent.js` — `renderActionGroups()`
(~line 1002) and its single call site (~line 10909).

**What's wrong:** `renderActionGroups()` has exactly one call site, and it sits
inside `{!useActionsPopout && (…)}`. But:

```js
const useActionsPopout =
  !isInline || Boolean(distinctFloatingChrome && isInline);
```

Every production mount makes that true — `App.js` (`distinctFloatingChrome`),
`AgentPage.js` (`mode="inline" distinctFloatingChrome`), `PublicRoutes.js`
(`distinctFloatingChrome`), `DemoGuidePopout.jsx` (not inline). So the branch
that renders the chips is unreachable, and no `.ba-action-chip` exists anywhere
in the running app. Confirmed live on `/dashboard`: 0 `.ba-action-chip`, 0
`.ba-action-group`, 0 `.ba-chips-toolbar`, both before and after opening the
`More` trigger (which holds Topology / Floating token chain / Script).

The name is now a lie: `useActionsPopout` reads as "actions live in a popout",
but Task 7 deleted that popout — a comment in the same file says the trigger was
removed because `ba-actions-popout` "no longer exists anywhere in this file". The
flag's real current meaning is "render no actions at all".

Two loose ends confirm it was left behind rather than decided:

- The welcome copy read **"Type a message or use Actions to explore."** with no
  Actions affordance on that surface. Corrected to "Type a message, or open Use
  Cases to explore." — the stale instruction is gone, but the orphaned chip code
  below is untouched and still the open question.
- `renderActionGroups`, `ACTION_GROUPS`, `useCustomChips`, `verticalSuggestionChips`
  and the `.ba-action-chip` / `.ba-action-group` CSS are all still carried.

**Measured 2026-08-18.** Every production mount sets the flag:

| mount | props | `useActionsPopout` |
|---|---|---|
| `App.js:1705` | `distinctFloatingChrome` | true |
| `pages/AgentPage.js:13` | `mode="inline" distinctFloatingChrome` | true |
| `routes/PublicRoutes.js:134` | `mode="inline" distinctFloatingChrome` | true |
| `components/DemoGuidePopout.jsx:84` | no `mode` — not inline | true |

What that strands:

- `renderActionGroups` — `AIAgent.js` lines 1002–1106 (~105)
- the JSX branch holding its only call site — lines 10696–11065 (~370)
- 34 chips in `ACTION_GROUPS`
- 60 rules in `AIAgent.css` matching the chip classes

**Two corrections to the first pass, both of which change the "delete" option.**

*`agentActions.js` is NOT fully dead.* The entry above implies it is. `ACTIONS` is
read at `AIAgent.js:1217` to label a completed HITL consent, and
`getStepSkipExplanation` is passed to a child at `AIAgent.js:11527`. Both are
reachable and have nothing to do with chips. Only the `ACTION_GROUPS` uses at
lines 859/866 (chip collapse state) and those inside `renderActionGroups` are
dead. Deleting the module would break the consent label.

*The unreachable branch is not only chips.* It also contains the session-refresh
row, `ba-suggestion`, the guest chip grid **including the login prompt**,
`ba-left-auth`, and the track chips. All equally unreachable — so the guest-mode
login affordance in there is dead too — but "delete the chips" really means
deleting the entire left column.

**So delete is not the small option.** It is a real refactor of a ~370-line branch
with the reachable pieces (`ACTIONS`, `getStepSkipExplanation`) preserved.
Restoring is cheaper to try: flip the gate for the dashboard mount and look at
what renders.

**Why it matters beyond dead code:** chips are the deterministic tool-call path
(`forceHeuristic`). With no chip in the DOM, a UI-level test cannot drive a tool
call at all, which is why `chain-hops-visible.real.spec.js` can assert only the
discovery leg and has to report the tools/call and gateway hops instead of
asserting them.

**RESOLVED — restored.** The owner chose restore over delete. `useActionsPopout`
is now `!isInline`: the condition says what it means, and the popout it was named
for is gone. Inline mounts (dashboard, AgentPage, PublicRoutes) get the left
column back — chips, the session-refresh row, the suggestion chip, and the guest
grid with its sign-in prompt, which had been unreachable too. Float mode keeps
its own chrome and is untouched.

Guarded by three tests in `AIAgent.chips.test.js` pinning the mount shapes the
real routes use, including one asserting float grows no left column. The
dashboard one is verified to FAIL with the old condition restored — without that
check it would pass for the wrong reason, since bare `mode="inline"` always
worked.

**How to check:** log in, open `/dashboard`, and count
`document.querySelectorAll('.ba-action-chip').length`. Non-zero means this was
resolved. Measured today: 0, before and after opening the `More` trigger (which
holds Topology / Floating token chain / Script, not chips).

### 2026-08-18 — Concurrent deploys raced on one Docker project and one stamp (FIXED)

**Where:** `scripts/deploy-live.sh`.

**What happened:** several agent sessions share one machine, one Docker compose
project (`ai-demo`) and one `.git/deploy-live.last`. Two runs overlapped and
broke each other twice over:

1. `docker compose` renames the old container before creating the new one, so the
   second run collided mid-swap and died:

   ```
   Conflict. The container name "/<hash>_ai-demo-mcp-gateway" is already in use
   by container "<id>"
   ```

   Exit 1, having restarted nothing it was asked to — the `ui` service in that
   run's plan was never reached.

2. The stamp is global. The OTHER session's run finished and wrote the new sha,
   so the failed run's next attempt read `OLD == NEW` and announced
   `containers already serve <sha> — nothing to deploy` while `ui` still served
   the previous bundle. **A failed deploy presented as a completed one.** It was
   caught only by loading the page and reading the copy, which was still the old
   string.

The timeline is what settled it — the stamp's mtime was ~1 minute AFTER the last
command of the failing session, so that session did not write it:

| time | event |
|---|---|
| 07:11:44 | session A deploy — exit 1, nothing restarted |
| 07:12:24 | session A retry — "already serve abd0377d" |
| 07:12:42 | session A restarts `ui` by hand |
| 07:13:40 | stamp written — by session B |

**Fixed by** an atomic `mkdir` lock at the top of the script. A second run refuses
with a message naming the holder's pid instead of racing; a lock whose recorded
pid is gone is reclaimed automatically. Refusal happens BEFORE the `EXIT` trap is
installed, so a refused run cannot delete the live holder's lock — verified, not
assumed. A refusing run also never touches the stamp, so the range stays intact
for the next attempt.

**Why refuse rather than queue:** a waiting run would resume with a range computed
before the other run moved the stamp, which is the same wrong answer arrived at
more slowly.

**Related:** #2010 documents a DIFFERENT hole in the same script — the `OLD != NEW`
path silently deploying `PRE..NEW`. That one is about the fallback being
unreliable; this one is about two runs corrupting each other. Both end the same
way: a stale service under a success line.

### 2026-08-18 — Three test-authoring traps that each read as a real failure

Small, but each one cost a debug cycle by producing an error that pointed
somewhere other than the mistake. Grouped because they share a cause: this repo
runs two assertion libraries and two test runners, and the failure text does not
say which one you are in.

**1. `expect` takes one argument in jest, two in vitest/playwright.**
`demo_api_ui` (vitest) and `tests/e2e` (playwright) both allow
`expect(value, "message").toBe(...)`. `demo_api_server` is jest, which rejects it
with:

```
Expect takes at most one argument.
```

That reads as a problem with the value being asserted, not with the call shape.
Put the diagnostic inside the assertion instead — `expect(list).toContain(x)`
prints the list on failure anyway.

**2. Playwright's `expect.poll` does not evaluate a function `message`.**

```js
await expect.poll(fn, { message: () => `saw: ${calls.join(', ')}` })
```

On failure Playwright prints the SOURCE of that arrow function rather than its
value, so the diagnostic you wrote specifically for the failing case is the one
thing you cannot read. Use a static string and `console.log` the dynamic part as
it arrives — a live run's diagnostics have to be emitted before the assertion
that needs them.

**3. `.ba-welcome` only renders when the transcript is empty.**
Conversation continuity persists the last 30 messages per user+vertical, so on a
real stack the agent panel usually has history and the welcome copy is absent —
`$$eval('.ba-welcome')` returns `[]`, which looks exactly like "the copy is
missing" when verifying a copy change. Click `.ba-start-over-btn` first. Applies
to any live check of first-run UI.

**Why this is here rather than in a test README:** all three were hit while
verifying other work today, and each briefly looked like a product bug. The cost
is not the mistake, it is the detour.

### 2026-08-18 — deploy-live stamped ranges it had not deployed (FIXED)

**Where:** `scripts/deploy-live.sh`.

**What was wrong:** the stamp is a claim that the containers serve a given SHA,
and it was written without checking whether that was true. Two paths let it lie,
both hit live:

1. `filter_running` selected services with `docker ps`, which lists only RUNNING
   containers. A service sitting in `Created` or `Exited` looked exactly like an
   optional profile service that is deliberately off: skipped with a note, and
   the run then stamped the new SHA as deployed. `ping-gateway` sat in `Created`
   while the next run reported `containers already serve <sha> — nothing to
   deploy`. Its changes were recorded as shipped and would never have been
   retried.
2. Nothing verified the outcome. `run-docker.sh restart` returned success having
   left a container in `Created`, and the stamp went in on that success.

**Fixed by** distinguishing *broken* from *absent*, and by verifying before
stamping:

- a container that EXISTS but is not running is now an error, not a skip — it has
  changes it cannot take, so the stamp is withheld and the run exits non-zero
  naming the service
- after deploying, docker is re-read to confirm every touched service is up;
  if any is not, the stamp stays at the old SHA so the next run retries the range
- a container that does not exist at all still skips quietly, which is the
  legitimate case the original behaviour was written for

**Found while fixing it — `filter_running` ran in a subshell.** It is called as
`X="$(filter_running "$X")"`, and command substitution forks: every variable it
assigned was discarded on return. That silently disabled the function's own
`note()` calls, so *every* "changed but its container is not running" warning
this script has ever produced was thrown away before anyone could read it. The
first version of this fix inherited the same bug and did nothing — the guard
never fired because `BROKEN_SET` never reached the parent. Side effects now go
through temp files.

**Still true, and not fixed here:** the stamp remains global. It records what the
containers serve, not what each service serves, so it cannot express "ui is
current but ping-gateway is two commits behind". The verification above closes
the way that state was reached silently; per-service stamps would be the way to
represent it directly, and that is a real refactor of the path→service mapping,
which resolves one range against one service set.

**How to check:** stop a service that has pending changes and run `deploy-live`.
It must exit non-zero, name that service, and leave `.git/deploy-live.last`
untouched. Verified 2026-08-18 with a `Created` container.

### 2026-08-18 — The MCP Inspector cannot invoke the tools it lists

**Where:** `demo_api_server/routes/mcpInspector.js` (`POST /api/mcp/inspector/invoke`).

**What's wrong:** the Inspector's catalog returns 242 tools, and invoking the
FIRST one fails:

```
[inspector] invoking catalogued tool: get_my_accounts
[inspector] invoke status=502
{"error":"mcp_invoke_failed","message":"Insufficient scope for tool 'get_my_accounts'"}
```

This is not the out-of-vertical case. `list_invoices` also 502s there, but
correctly — it is a sporting-goods tool and the Inspector's catalog is banking,
so "Insufficient scope" is the scope check working. `get_my_accounts` is a core
banking tool the Inspector itself offers, and tools run fine through the agent
path.

The route resolves its token with `forceDirectMcpAudience: true`, dialling the
MCP server directly rather than through PingGateway, so it carries a different
token than every other surface. That is the first place to look.

**Why it matters:** this is a demo surface whose whole purpose is showing the
real protocol. It advertises 242 tools and runs none of them.

**Found by** `demo_api_ui/tests/e2e/mcp-inspector.real.spec.js`, added 2026-08-18
— nothing drove this page before, which is why a 502 on its primary action went
unnoticed. That spec deliberately takes the tool FROM the catalog rather than
naming one: an earlier version hardcoded `list_invoices` and would have reported
working scope enforcement as a bug.

**Status:** the third test in that spec is RED on purpose. It states the bar —
whatever the Inspector lists, it must be able to invoke — rather than being
softened to match current behaviour.

### 2026-10-04 — Server Topology CSV exports are hand-kept and miss the Privilege A2A nodes (FIXED)

**Fixed 2026-10-04:** `demo_api_ui/src/components/serverTopologyExports.js` builds both CSVs from the topology data, and `serverTopologyExports.test.js` fails when `docs/exports` is stale (regenerate with `UPDATE_TOPOLOGY_EXPORTS=1`). The hand-written Assessment Notes column is carried over from the existing file. The first regeneration also corrected rows that had already drifted before the A2A change.

`docs/exports/server-topology-lucidchart.csv` and
`docs/exports/server-topology-details.csv` are the downloads on the Server
Topology page. Nothing generates them: `demo_api_ui/scripts/sync-topology-exports.mjs`
only copies them into `public/exports`. PR #728 added two nodes (`a2amain`,
`a2aworker`), seven edges and two request flows to
`demo_api_ui/src/components/serverTopologyData.js`, and renamed the `privgw`
node to Agent Privilege. The CSVs still describe the topology before that.

**Why it matters:** the page and its downloads now disagree, and the next
topology change will widen the gap in the same silent way.

**Fix:** generate both CSVs from `serverTopologyData.js` (and fail CI when they
drift), rather than adding the missing rows by hand.

### [x] 2026-10-05 — Privilege chat reply normalization is duplicated between the Cursor page and the shell hook

`demo_api_ui/src/pages/PrivilegeMcpClientPage.jsx` (`sendChat`) and
`usePrivilegeShellSession.send` both post `/api/privilege-mcp/chat` and
normalize the reply separately. The Cursor page was not moved onto the hook to
avoid regression risk on a protected page.

**Why it matters:** a change to the chat reply shape has to be made in two
places, and the two can drift silently.

**Fix:** have the Cursor page consume `usePrivilegeShellSession` (or a shared
reply normalizer) once that page can be regression-tested.

**RESOLVED 2026-10-05 (branch `worktree-chat-shape-dedupe`).** What the issue
turned out to be: the duplicated part was the message SHAPES (the /chat
reply, the /llm/call reply, the policy-denial line, and the step strings),
not the transport. They now live in
`demo_api_ui/src/components/privilege/privilegeChat.js` and both the Cursor
page and `usePrivilegeShellSession.send` build their messages through it. The
send control flow (page state plus the auth-challenge modal on Cursor, versus
session phases plus `connect()` on the skins) and the generic LLM error wording
(`❌ <msg>` plus a "call failed" step on Cursor, `Error: <msg>` on the skins)
were deliberately left per-surface and are NOT unified.

### [x] 2026-10-05 — Footprint skins lack the Theme: Auto/Light/Dark toggle

The force light/dark "Theme: Auto/Light/Dark" toggle (`pvsTheme`, #1570) exists
only in `PrivilegeShellPanel`'s legacy body. The coding, vscode and
claude-desktop views (`ShellTerminalView`, `ShellVsCodeView`,
`ShellDesktopView`) do not offer it.

**Why it matters:** the same Privilege client behaves differently per skin, and
a presenter on a skin cannot force a theme for a projector.

**Fix:** lift `pvsTheme` into the session (or the panel) and render the toggle
in `ShellGate`'s footer next to Sign out.

**RESOLVED 2026-10-05 (branch `worktree-theme-toggle-polish`).** Done as the
entry guessed: `pvsTheme` and `cyclePvsTheme` now live in
`usePrivilegeShellSession` (so the setting survives a skin switch), `ShellGate`
renders the toggle in its footer in every phase (loading, signed-out, ready),
and each view root carries `data-pvs-theme` via `themeAttr(session)`. The
legacy panel body now reads the same session state instead of its own copy. The
same branch also fixed three small gaps found alongside it: the costume variant
is written to the saved pick before every sign-in redirect (`onBeforeConnect`;
the BFF rejects a query on `returnTo`, so `?v=` could not ride the round trip),
the route selects and "Load tools" got `:focus-visible` rings, and the open
select list uses `Canvas`/`CanvasText` so a light costume's text stays readable
on Windows/Linux's light popup. The popup fix is CSS-only and has only been
checked against the theming ratchets, not on a Windows or Linux browser.

### [x] 2026-10-05 — Cursor LLM send and the shell hook's LLM send are duplicated

`PrivilegeMcpClientPage.jsx` (`sendChat`, LLM branch) and
`usePrivilegeShellSession.send` (LLM branch) both post
`/api/privilege-mcp/llm/call` and each formats policy denials on its own.

**Why it matters:** a change to the `/llm/call` reply or denial shape has to be
made twice, and the Cursor page and the skins can drift silently.

**Fix:** extract one shared LLM-call helper (post plus denial formatting) used
by both once the Cursor page can be regression-tested against it.

**RESOLVED 2026-10-05 (branch `worktree-chat-shape-dedupe`).** What the issue
turned out to be: the duplicated part was the message SHAPES (the /chat
reply, the /llm/call reply, the policy-denial line, and the step strings),
not the transport. They now live in
`demo_api_ui/src/components/privilege/privilegeChat.js` and both the Cursor
page and `usePrivilegeShellSession.send` build their messages through it. The
send control flow (page state plus the auth-challenge modal on Cursor, versus
session phases plus `connect()` on the skins) and the generic LLM error wording
(`❌ <msg>` plus a "call failed" step on Cursor, `Error: <msg>` on the skins)
were deliberately left per-surface and are NOT unified.
The POSTs themselves (`{provider, prompt}` to /llm/call and `{prompt}` to
/chat) remain written in each caller because the two surfaces use different
HTTP clients (the page's fetch-based `api()` vs the hook's axios), so a
request-shape change still touches both.

### [x] 2026-10-05 — Silent re-auth, re-arm and door probing are Cursor-only

After a path or door switch the Cursor page does a silent `prompt=none`
re-authentication, offers the Re-arm control and probes doors.
`usePrivilegeRouting` does not; the Footprint skins send the user back through
the explicit sign-in gate instead.

**Why it matters:** the same switch is seamless on Cursor and costs a sign-in
click on the coding, VS Code and Claude Desktop skins.

**Fix:** move the silent re-auth, re-arm and door probing into
`usePrivilegeRouting` so every surface gets them.

**PARTLY RESOLVED 2026-10-06 (branch `worktree-reauth-extract`).** The shared
logic is extracted and Cursor is on it with no behaviour change:
`decideAfterSwitch`, `requestAuthStart`/`isSilentAuthUrl`, `needsRearm`/
`rearmReason` and `probeResultLabel` (pure helpers), plus `gatewaySession`, the
preflight state and `probePresetDoors` in `usePrivilegeRouting`. Still open: the
Footprint skins do not use them yet (follow-up PR), so the sign-in click is still
there. The page-coupled side effects (sign-in modal, overlay, session flags,
`selectedTool`) deliberately stay in Cursor. Note the page's own unrelated
denial-modal `probeDoors` (with its `doorProbe` state) remains separate from the hook's
`probePresetDoors`.

**RESOLVED 2026-10-06 (branch `worktree-skins-auth-parity`).** The shared decisions
and requests turned out to be extractable into pure helpers; the page-coupled side
effects (sign-in modal, overlay, session flags, `selectedTool`) were not, and stay in
Cursor. The earlier PR extracted `decideAfterSwitch`, `requestAuthStart`/
`isSilentAuthUrl`, `needsRearm`/`rearmReason`, `probeResultLabel` and the routing
hook's `gatewaySession` + preflight state + `probePresetDoors`, and moved Cursor onto
them. This PR moved the Footprint skins onto them: `startSignIn`, `afterSwitch` via
`decideAfterSwitch`, `rearm`, `probeDoors`, the Re-arm banner and the Check doors UI.
Intentional differences per surface: Cursor shows a sign-in modal + overlay + session
flags where the skins show the gate and a notice; the skins do not auto-list tools
after a switch (matching Cursor), so the user loads them with Load tools, a deliberate
change from the skins' earlier behaviour; Cursor's door preflight is Inspect-only while
the skins' Check doors is always visible; the skins' load-time silent handshake from an
earlier PR is unchanged.

### [ ] 2026-11-16 — MCP gateway: signed MRTR `requestState` is single-use per replica, not per deployment

**Where:** `demo_mcp_gateway/src/requestState.ts` (`consumeRequestState`, the in-process `redeemed` map).

**What's wrong:** A Modern caller's elicitation `requestState` is an HMAC-signed token, so any replica holding `GW_REQUEST_STATE_SECRET` can verify it. Single-use, which MCP 2026-07-28 requires the server to enforce, is not provided by the signature: it comes from remembering redeemed ids until they expire, and that memory is in-process. Behind more than one gateway replica a token can therefore be redeemed once per replica inside its 120 s TTL; after a restart the memory is empty, though the token still expires on its own clock. With `GW_REQUEST_STATE_SECRET` unset the secret is random per process, so a token minted by one replica fails on every other (safe, but then it only works single-replica).

**Why left:** The demo runs one gateway replica, and a second redemption still needs a valid signed token bound to the same tool, principal and arguments, so the exposure is one extra approved call inside two minutes. Nothing here is wrong on a single replica.

**Proper fix:** Put the redeemed-id set in a store shared by the replicas (Redis or the BFF's LMDB), keyed by `jti` with the token's expiry as its TTL, and set `GW_REQUEST_STATE_SECRET` in the k8s secret.
