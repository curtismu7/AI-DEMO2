# Prompt-guard: classify only texts not already allowed

**Status:** built   **Owner:** Curtis (chose option C, 2026-12-07)

## Goal
The gateway sends every user turn of a conversation to the inspector on every LLM call, so inspection time
grew with the conversation (measured live 2026-12-06: 8 x 1 KB took 4.9 s, 8 x 10 KB 9.6 s) and long agent
loops overran the 5000 ms key timeout and passed uninspected. Classify only what has not already been allowed,
so a call costs about one classifier pass per new text.

## Evidence for the unit shape (2026-12-07)
A user/assistant/user call through `pgc-agent-llm` logged `2 unit(s)` (both user turns, not the assistant
turn), then `1 unit(s)` for the reply. An injection prompt logged `flagged INJECTION (1.00)` and the caller got
400 `request blocked by security policy: prompt_injection`.

## Design
A per-pod LRU (20,000 entries) of SHA-256 over (tenant, user, app_name, engine, rails for NeMo only, direction, text) for texts the detector
allowed. A unit is skipped only if its key is in the cache. First version (newest unit per role) was dropped
in review: it missed several new units in one call and never re-checked a turn that slipped through.

## Acceptance criteria (tests in `demo_mcp_promptguard/test_server.py`)
1. Repeated allowed texts are not classified again; new ones are.
2. Several new units in one call are all classified (parallel tool results).
3. Invented history is classified (never allowed before).
4. A flagged text is never cached and blocks on every call.
5. A text whose check raised is classified again on the next call.
6. A different engine, rails or direction classifies again; so does a different tenant, user or app (no cross-caller timing signal).
7. The demo trigger phrase blocks even a cached text.
8. The cache is bounded and evicts the least recently used (a read refreshes a key).
9. The log line reads `N unit(s), classified M -> <verdict>`; `PROMPTGUARD_CHECK_ALL_UNITS=1` disables the cache.
10. Live, after rollout: an injection is still blocked; a repeated multi-turn call logs fewer classified units.

## Unhappy paths
- Gateway timeout while the sidecar is still classifying: if the text is flagged it is not cached, so the next
  call re-checks it and blocks; if allowed it is cached (correctly).
- Load balancing across three nodes: each pod has its own cache, so the first call on each node classifies the
  whole history again (the old cost, once per node).
- Sidecar restart: the cache is empty, same as above.
- Inspector error: unchanged, 502, and the key's Fail Closed decides; nothing is cached.
- Memory: a full cache is 3.8 MB (tracemalloc, 2026-12-07); well under the 1536Mi limit.
- Timing side channel: a cache hit answers faster. Keys include tenant, user and app, so a caller can only
  learn about texts it sent itself.

## Out of scope
Fail Closed on the keys; NeMo truncation; the inspection lock (TECH_DEBT.md, 2026-12-06 entry).

## Verification plan
`python3 demo_mcp_promptguard/test_server.py` (criteria 1-9; they fail without the change); review of the PR; CI
builds the image on merge; pin PR; `scripts/se-gateways.sh upgrade --apply` from current origin/main on the
owner's go (given with "do option C"); criterion 10 live with the same calls.
