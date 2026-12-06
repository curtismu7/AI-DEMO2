# PMA agent transient rate-limit retry spec

**Status:** built locally; red-green regression verified; local gate, review, PR/merge and owner-approved live verification pending  **Owner:** Curtis Muir  **Tier:** 2

## Goal
Stop one transient Privilege LLM-gateway 429 from breaking the Model Armor lab's Real Demo agent. The observed path is lab → `pma-agent-json/1` adapter → real Anthropic lane; the key currently exposes a 60-RPM cap and the adapter immediately converts an upstream 429 to a 502.

## Acceptance criteria
1. The extracted, unmodified adapter is driven by a Node test with two upstream answers: the first 429 with `retry-after: 1`, then a valid 200 tool reply. It waits once, returns the real 200 reply, and sends exactly two upstream requests; the test fails against the pre-fix adapter.
2. A repeated 429 returns the existing explicit 502 error after no more than two attempts. A 401/403 and a successful first answer make one request only. No fabricated assistant text or tool call is accepted on a failed response.
3. The manifest documents this bounded behavior without claiming an RPM/token cap changed or that the inspector/Gemini adapters are real vendor services.
4. After owner-approved merge and deployment, sequential fresh-workspace Real agent requests through `https://local.ping-devops.com:8443/privilege-model-armor-lab/` use `pma-agent-json/1`, return actual model replies and validated tools, and record Real model evidence. A final failed-upstream fixture still reports its error without Mock substitution.

## Unhappy paths
- Both attempts rate-limited: preserve the named upstream error; do not loop or use Mock.
- Long or absent `Retry-After`: cap the wait at two seconds; no unbounded sleep.
- Timeout: preserve the existing timeout/failure behavior; no extra transport-retry scope.
- Wrong/revoked key or denied model: no retry; the original named failure remains visible.
- Concurrent users: each request has at most two attempts; no queue, shared model cache, key change, or background retry.

## Out of scope
Tenant limits/credentials/names, lab UI and code changes, Mock behavior, Inspector and Gemini Live contracts, generic retry for other statuses or network failures, and remote deployment without a new explicit owner approval.

## Protected / must not break
Existing request/response protocol, five-tool allowlist and lab validation, lane authentication, 15-second attempt timeout, bounded bodies, credentials server-side, no Mock fallback, and unrelated ConfigMap contents.

## Verification plan
Run the dependency-free regression test locally (owner: no MacBook Air for this remaining work), manifest parse/diff check, `npm run ci:local`, independent diff review, and PR CI. Ask the owner before merging or applying this to the remote `ping-devops-cmuir` namespace. If approved, apply only `k8s/58-pma-lanes.yaml` with explicit `--context us`, roll the ConfigMap consumers, verify the served script and health, then exercise the Real lane in a real browser through the lab proxy and capture masked success/refusal evidence.

## Local evidence
- Before the fix, the real ConfigMap adapter returned 502 with one attempt for 429 → 200 and repeated 429; after it, all four focused tests pass, including explicit two-attempt failure and bounded/missing/invalid `Retry-After` handling.
- Independent review of the current source found no correctness defects; its absent-header fallback finding was corrected and covered before the successful hygiene run.
- `npm run ci:local` passed hygiene (including the corrected retry suite), regression:paths, topology:verify, use-cases:check, authz-server, mcp-gateway, mcp-server and snapshots. Its API job had one unrelated red test, `privilegeUserApiKeys.test.js` UUID-null validation. That suite passes alone (55/55) with `CI=true`; the full API suite with four workers and no ignore overrides is recorded in `pma-api-full.log` in the session scratch directory.
- The local gate rewrote 649 generated data files. Those changes are not part of this repair and were preserved separately as `scratch/ci-usecase-output-20261206` at 3fa689854 before restoring the repair worktree.
