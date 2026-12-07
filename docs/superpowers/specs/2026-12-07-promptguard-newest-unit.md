# Prompt-guard: check the newest request unit of each role

**Status:** built   **Owner:** Curtis (chose option C, 2026-12-07)

## Goal
The gateway sends every user turn of a conversation to the inspector on every LLM call, so inspection time
grows with the conversation (measured live 2026-12-06: 8 x 1 KB took 4.9 s, 8 x 10 KB 9.6 s). Long agent loops
overran the 5000 ms key timeout and passed uninspected. Check only what is new on each call, so every call
takes about one classifier pass per role.

## Evidence for the unit shape (2026-12-07)
A user/assistant/user call through `pgc-agent-llm` logged `2 unit(s)` (both user turns, not the assistant
turn), then `1 unit(s)` for the reply. An injection prompt logged `flagged INJECTION (1.00)` and the caller got
400 `request blocked by security policy: prompt_injection`.

## Acceptance criteria
1. Three user turns, injection in the oldest: no finding, and the detector is called once (newest only).
2. Injection in the newest turn: one finding, `location.index` points at that unit.
3. A system_prompt unit and user turns: the system prompt and the newest user turn are checked.
4. Every response unit is checked.
5. An empty newest unit: the last non-empty unit of that role is checked.
6. `PROMPTGUARD_CHECK_ALL_UNITS=1` checks every unit (the old behaviour).
7. The log line reads `promptguard: N unit(s), checked M -> <verdict>`, no prompt text.
8. Live, after rollout: an injection is still blocked, and a multi-turn call logs `checked 1`.

## Unhappy paths
- Fabricated history (a client sends turns it never sent before): the invented older turns are not checked
  by this sidecar. Accepted; the gateway's built-in detectors still read them, and the switch above restores
  the full check.
- Units without role or direction: they count as one role (None), treated as request units.
- Inspector error: unchanged, 502, and the key's Fail Closed decides.

## Out of scope
Fail Closed on the keys; NeMo truncation; the inspection lock (see TECH_DEBT.md, 2026-12-06 entry).

## Verification plan
`python3 demo_mcp_promptguard/test_server.py` (criteria 1-7, the tests fail without the change); review of the
PR; CI builds the image on merge; pin PR; `scripts/se-gateways.sh upgrade --apply` from current origin/main on
the owner's go (given with "do option C"); criterion 8 live with the same two calls.
