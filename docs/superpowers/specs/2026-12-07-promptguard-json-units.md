# Prompt-guard: classify the text inside JSON units (A2A)

**Status:** built   **Owner:** Curtis (chose "fix in the inspector", 2026-12-07)

## Goal
On the A2A path the gateway sends the inspector JSON rather than plain text. The classifier scores JSON
syntax as an injection, so harmless A2A messages are flagged. The gateway ignores the sidecar's verdict on
A2A today (AGENT-REGISTRY-SIDECAR-ROLLOUT.md), so nothing was blocked, but every A2A message would be
refused the day that changes. Classify the words, not the JSON.

## Evidence (2026-12-07, pool1, keys with Sidecar Fail Closed on)
- Chain call main agent -> langchain-midagent with "Review Carol Nguyen's access.": sidecar logged
  `INJECTION (0.98)`, the gateway passed it anyway.
- The middle agent's JSON-RPC 401 reply logged `INJECTION (0.99)`.
- On pool1's sidecar directly: the sentence as plain text -> allow; inside the full JSON-RPC envelope ->
  allow; as the parts list `[{"kind":"text","text":"..."}]` -> INJECTION 1.00. The exact unit text the gateway
  sends is not logged (by design), so the parts-list shape is inferred from these scores, not seen.

## Acceptance criteria (tests in `demo_mcp_promptguard/test_server.py`)
1. A parts list is classified as its text.
2. A JSON-RPC body yields its free text in order; ids and enums are skipped.
3. Text hidden under a structural key (long or with spaces) is still classified.
4. Plain text, invalid JSON and JSON without strings are classified unchanged.
5. JSON nested too deeply falls back to the raw text (no 502).
6. `PROMPTGUARD_UNWRAP_JSON=0` restores raw classification.
7. The detector receives the unwrapped text; the finding keeps the unit index and quotes the raw text.
8. Live after rollout: the same chain call logs `allow` for the benign message, and an injection inside an
   A2A message is still flagged.

## Unhappy paths
- An injection split across several JSON strings: they are joined one per line, so the classifier reads
  them together (head and tail windows apply as for any long text).
- An injection placed in a JSON key name: not read. Accepted; keys are not user text in A2A.
- Large JSON: parsed once per new unit; size is bounded by the gateway request.
- The allowed-text cache keys on the raw unit text, so unwrapping does not change cache behaviour.

## Out of scope
The gateway ignoring sidecar verdicts on A2A (a Privilege behaviour); the A2A demo's own 403/402/401 issues.

## Verification plan
Unit tests (fail without the change); PR review; CI image on merge; pin PR; `se-gateways.sh upgrade --apply`
from current origin/main on the owner's go (given with "fix in the inspector"); criterion 8 live.
