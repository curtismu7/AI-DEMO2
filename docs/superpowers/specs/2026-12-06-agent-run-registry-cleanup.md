# Agent-run cleanup storage failure boundary

**Tier:** 2  **Owner:** Curtis Muir  **Status:** red/green, neighboring tests and independent review verified; full serial gate timed out non-green

## Goal
Stop the periodic agent-run expiry task from terminating the process when the LMDB environment has already closed. Address the concrete stack from the full API run without assigning unrelated CIBA or RFC 9728 failures to this cause.

## Reproduction
`startRun()` installs a five-minute unref'd real timer. Jest teardown closes its tracked LMDB environment directly; `openEnv.closeEnv()` is not required. Advancing fake time to the cleanup then throws `Can not renew a transaction from a closed database` from `db.getRange()`.

## Acceptance criteria
1. A focused test starts a run, closes the actual test LMDB environment and advances to the cleanup. Without the fix it fails with the closed-database error; with the fix it passes.
2. A cleanup with an open database still removes only expired runs; existing active-run identity/tool/user/sorting contracts stay green.
3. The timer remains unref'd and single-start. LMDB cleanup is best-effort, like existing `startRun()`/`endRun()` writes; it does not stop future cleanup or change `listActiveRuns()` semantics.
4. `agentRunRegistry` and its focused callers/tests pass after the edit; report full-suite evidence separately rather than claiming all flaky failures are resolved.

## Evidence
- The first test using real timers failed to drive the five-minute callback and passed vacuously; with fresh module isolation and fake time installed **before** `startRun`, unmodified production code failed exactly `Can not renew a transaction from a closed database` at `db.getRange()` (agentRunRegistry.js:19). A standalone real-LMDB callback reproducer confirmed the same library stack after direct `env.close()`.
- The only product change encloses the callback's existing read/expiry-write loop in best-effort `try/catch`, retaining the unref'd one-time interval. Add a separate open-store expired-run vs retained-current-run case; do not accept an always-suppress test.
- `CI=true ./node_modules/.bin/jest tests/agentRunRegistry.test.js tests/bffMcpToolExecutor.runRegistry.test.js tests/adminActiveRuns.test.js --runInBand --forceExit`: **3/3 suites, 10/10 tests passed**, 3.397s.
- The CIBA and RFC 9728 failures remain separate; no change to their product or test code.
- The subsequent complete serial command timed out after 20 minutes with no Jest totals (`api-full-after-cleanup-guard.log`). It recorded four unrelated failures: `privilegeMcpClient.clientProfile`, `idJagPlaygroundPreflight`, `mcpGatewayConfig`, and `accounts.route`; isolated reruns passed 11/11, 30/30, 16/16 and 25/25 tests. Their cause is not established. Both CIBA manager-approval and RFC 9728 verification suites passed before timeout, and no LMDB closed-database exception recurred. The interrupted run is neither a complete green gate nor proof that those suites are globally reliable. Repository-wide `ci:gates` also retains its pre-existing mock-drift failure; this change does not hide or alter it.

- Independent review found no blocking defect: timer interval/unref/single-start unchanged, iterator and expiry writes correctly inside the best-effort boundary, `listActiveRuns()` still surfaces storage errors, isolated fresh registry and fake time before `startRun()` validly reproduce the closure, and the open-store test detects unconditional suppression. Suppressing other cleanup storage errors is an accepted observability tradeoff; active-read behavior does not silently succeed on a closed store. Review was static; focused tests were supplied evidence rather than rerun by the reviewer.

## Unhappy paths
- Closed store during cleanup: contain the synchronous storage error; retain the interval.
- Open store during cleanup: preserve expiry writes and non-expired entries.
- `startRun()` storage failure remains `null`; `endRun()` remains a safe no-op.

## Out of scope
No auth, session, CIBA, RFC 9728 route, UI, deployment, timer-interval, or generated-data changes. Do not suppress assertions or replace test failures with skip/pass behavior.

## Protected / must not break
Kill-switch active-run records, expiry under normal storage, per-agent filtering, and no additional outbound calls or application retries.

## Verification plan
Red test against unmodified registry; minimal callback try/catch; green focused test and neighboring kill-switch registry tests; independent review of exact diff. Run the complete serial API gate afterward as evidence, not as proof that unrelated flake causes were fixed. No deploy or merge without the remaining Tier 2 gates and owner approval.
