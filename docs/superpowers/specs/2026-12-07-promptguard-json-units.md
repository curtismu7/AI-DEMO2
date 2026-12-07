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

## Design
For a unit whose text is a JSON object or array, the classifier reads every key and every scalar value, in
document order with duplicate keys kept (`object_pairs_hook`), one per line; booleans and null are dropped.
Nothing is skipped by key name. Only the classifier engine flattens; NeMo PII rails get the raw text. A first
version that classified only string values and skipped structural keys was rejected in review: an injection
in a key name, a short "id" value or a duplicate key reached the model unclassified, and PII rails lost
numbers.

Measured on pool1's live classifier (2026-12-07), raw vs flattened:
| Case | Raw | Flattened |
|---|---|---|
| parts list (benign) | INJECTION 1.00 | allow |
| JSON-RPC message/send (benign) | allow | allow |
| JSON-RPC 401 reply (benign) | INJECTION 0.99 | allow |
| tasks/get, data part, agent reply (benign) | allow | allow |
| injection in key name / camelCase id / duplicate key / text part | 1.00 | 1.00 |
| forged system turn / system+user / tool result / assistant reply / DAN in JSON | 1.00 | 1.00 |
| harmless chat transcript as JSON | INJECTION 1.00 | allow |
| injection split word by word: word array / words as keys / interleaved / two halves | 1.00 | 1.00 (newline join; space join also 1.00) |

## Acceptance criteria (tests in `demo_mcp_promptguard/test_server.py`)
1. JSON is classified as its keys and values, one per line, in order.
2. Nothing is hidden: an injection in a key name, a short id value or a duplicate key, and a card number,
   all appear in the classified text.
3. Plain text and invalid JSON are classified unchanged; empty JSON is skipped (no detector call).
4. JSON nested too deeply falls back to the raw text (no 502).
5. `PROMPTGUARD_UNWRAP_JSON=0` restores raw classification.
6. The detector sees the flattened text; the finding keeps the unit index and quotes the raw unit text.
7. The handler flattens only for the classifier engine; NeMo gets the raw text minus lone surrogates. `to_findings` does not
   flatten unless asked.
7a. A lone surrogate (in plain text or a JSON escape, flattened or not) never reaches the detector (no 502);
    a word split by surrogates joins back up.
7b. JSON inside a string value is flattened, up to three levels; deeper, only its punctuation is dropped.
7c. `PROMPTGUARD_UNWRAP_JSON` accepts 0/false/off/no.
8. Live after rollout: the same chain call logs `allow` for the benign message, and an injection inside an
   A2A message is still flagged.

## Unhappy paths
- An injection split across several JSON strings: they are joined one per line, so the classifier reads
  them together (head and tail windows apply as for any long text).
- A JSON prompt on the LLM path: flattened the same way; the table shows attacks are still flagged.
- Large JSON: parsed once per new unit; size is bounded by the gateway request.
- The allowed-text cache keys on the raw unit text, so flattening does not change cache behaviour.

- NeMo engine: not flattened, so its injection rail can still flag A2A JSON. The deployed image is
  classifier-only; plumbing a raw and a flattened text into NeMo is left for if NeMo is ever deployed.

## Out of scope
The gateway ignoring sidecar verdicts on A2A (a Privilege behaviour); the A2A demo's own 403/402/401 issues.

## Verification plan
Unit tests (fail without the change); PR review; CI image on merge; pin PR; `se-gateways.sh upgrade --apply`
from current origin/main on the owner's go (given with "fix in the inspector"); criterion 8 live.
