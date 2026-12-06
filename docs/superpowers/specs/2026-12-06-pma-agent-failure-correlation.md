# PMA Agent failure correlation

**Tier:** 2  **Owner:** Curtis Muir  **Status:** draft; read-only diagnosis complete, implementation and deployment not authorized by this note.

## Problem / what records actually contain
The prior canonical Real Agent turn, `/privilege-model-armor-lab/api/agent`, returned PMA HTTP 502 with a non-JSON body message `The lab answered HTTP 502 without a JSON body`. An Inspector turn later returned 200; other Agent turns also returned 200, so a persistent total outage was not observed.

Checked paths:
- Canonical PMA proxy does make the Agent request and returns 502; its log carries only generic upstream-error text. A Docker DNS resolution failure would be a different diagnostic and is not established here.
- `server/src/realLanes.js` `agent()` catches remote JSON `upstream_error` and rethrows `agent_provider_error`. `server/src/app.js` retains an upstream `observed` status and bounded scrubbed text in its body response handling.
- `server/src/realTransport.js` returns only parsed bounded JSON to that caller, not response headers. It does not log transport results.
- `k8s/58-pma-lanes.yaml` `agent.mjs`, already deployed (baseline for the later adapter changes explicitly labelled in worktree history), creates a request ID but only sends success's `x-request-id`. Its three upstream 502 branches can represent a non-2xx gateway outcome, invalid gateway JSON, or a gateway fetch timeout/other transport error; the unconfigured case also returns 502 without reaching an upstream. Runtime logging is only `pma-agent on 8082`.
- `kubectl --context us -n ping-devops-cmuir logs deployment/pma-lanes -c agent --since-time=2026-12-06T14:20:00Z --timestamps=true` has no request-specific record. Exactly one existing pod remains `pma-lanes-6f85c69b5c-782tv`, 3/3 Running with 0 restarts. Default kubectl context remained `orbstack`; all remote inspection pinned `us`.

The 502's remote branch and upstream HTTP status/timeout details are not provable from accumulated evidence. It is not proof of tenant accounting, quota or throttling, and it is not fixed by a retry or Mock result.

## Acceptance criteria (future implementation)
1. `agent.mjs` has one bounded correlation ID in logs and `X-Request-Id` for BOTH successful and failing adapter POST responses. Branches use a categorical reason (`upstream_http`, `transport_timeout`, `transport_failure`, `invalid_upstream_json`, `upstream_unconfigured`), an allowlisted upstream HTTP status when received, and elapsed milliseconds only.
2. PMA's Real transport returns a sanitized correlation ID as metadata plus parsed JSON/status/error to `realLanes.agent()`. Neither credential-bearing headers nor arbitrary response/request bodies cross into logging.
3. PMA returns its sanitized correlation ID with the JSON error body (header if appropriate), maintainer documentation states which actor produced each ID, and its terminal outcome log has only `request`, `result`, `outcome`, `upstreamStatus`/`failure`, `elapsedMs` and correlation ID. No `message`/`prompt`/context/scenario payload, authorization, cookie, secret, trace body, session/full workspace, unbounded arbitrary text or raw error appended.
4. Adapter logs never incorporate untrusted raw headers/message bodies/stack errors; patterned validation tests feed hostile control/newline strings, a secret-shaped string, limit exceedance, HTTP 502/429, transport timeout and success. Outcomes never change and no new retries are introduced.
5. Existing retry fixture remains disabled/absent; remote secrets are neither exposed nor regenerated; only read-only diagnosis is completed until the exact reviewed deploy gate is reopened.

## Unhappy paths
- Malformed caller JSON, missing bearer, wrong protocol/method, missing upstream secret, gateway HTTP 429 (after existing one bounded 429 attempt)/other HTTP error, invalid gateway JSON, timed-out or refused gateway, incomplete answer all keep deterministic outcome mappings and prepared JSON errors. Header control chars are omitted—not escaped into a log line or unsafely echoed.
- Correlation is not guaranteed with another LLM gateway request ID without its own response ID. `upstreamStatus=unknown` is preferable to invented causation. Make failure provenance explicit, not a "real provider logs" claim.

## Out of scope
Changing model/provider behavior, new pings/probes/leaked secrets, API version/schema changes to successful `assistantText/toolCalls`, retries, container/replica autoscaling, frontend assertion weakening, interpreting the already failed request, and any remote writes. Do not apply the local uncommitted retry fixture again.

## Verification plan
- Test actual extracted agent script in the retry harness: 200 plus status-specific 502s and timeout/transport failures yield the same body and no third attempts; assert allowlisted log fields, sanitization and redaction. Extend fixture-consumption tests unchanged.
- Server-side PMA unit-loopback test for transport ID capture/log-only JSON redaction: corroborate upstream 429 text interpretation stays; no raw values leave with the structured error.
- Independent reviewer mutating header/no-header/logging-entry paths proves tests fail without the changes, then reviews the exact committable diffs separately.
- A later controlled deploy: image/config no surprise, no overlap/repeated fixtures, compare executed ConfigMap hash/one ready pod; one wireless Real turn matches local Agent response metadata and terminal logs to the remote request ID; the end-to-end upstream branch can fail or succeed but must be named. Deploy only per owner current conversation approval.
