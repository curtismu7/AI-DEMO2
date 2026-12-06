# Prompt-guard inspector: real truncation, head and tail windows

**Status:** built (tests pass; image not rebuilt; not deployed, waiting for the owner's go)   **Owner:** curtismu7

## Goal
Eleven agent keys send every model call to the `mcp-promptguard` sidecar (`localhost:8086/inspect`) with a
1000 ms limit and Fail Closed off. Measured 2026-12-06 with the live image (2 CPU): a 1 KB prompt takes 0.63 s,
10 KB 6.5 s with a false `INJECTION` (0.98) on harmless text, and 40 KB needs over 3 GiB and is OOM-killed.
The cause: `ClassifierDetector` passes `truncation=True` when it builds the pipeline, and transformers 5.10
ignores it there, so the DeBERTa model reads the whole text (cost grows with the square of the length, far
past the 512 tokens it was trained on). Most calls already time out and pass uninspected. The owner chose
(2026-12-06) to make the inspector fast before any key fails closed, and to check the first and last 256
tokens of a long text.

## Acceptance criteria
1. The classifier is called with `truncation=True, max_length=512` on every call (test fails on main).
2. A text of at most 510 tokens is classified whole, in one window.
3. A longer text is classified as two windows: its first 254 and last 254 tokens (256 with the model's
   start and end tokens). It is blocked if either window crosses the threshold.
4. A text's windows go to the classifier in one call, one window at a time (`batch_size` 1): batching was
   measured slower on CPU, because a batch pads to its longest window (8 mixed texts: 6.9 s batched and
   sorted, 10 s batched, 5.1 s one by one). A result count that differs from the window count raises.
5. `server.py`, the wire contract, the demo override, the engine switch, the rails and the NeMo engine are
   unchanged: the existing `test_server.py` cases pass (one fake now takes the new call shape).
6. No `sidecars.values.yaml` change here. The memory limit (1536Mi, request 640Mi; idle 555Mi, peak 661Mi)
   and a CPU request ship in the same follow-up as the new image pin: under the limit, the old image's code
   (over 3 GiB at 40 KB) would be OOM-killed and take its gateway pod out of the load balancer (review).
7. Live check after deploy (owner's go): 1/10/40 KB probes on each node finish in about 1-2 s with SAFE, and an
   injection at the start or the end of a 40 KB prompt is flagged.
8. The image is rebuilt by hand (the CI build map has no promptguard entry; the live tag was pushed by hand on
   2026-11-21) and pinned in `sidecars.values.yaml` in a follow-up, after this merges.

## Unhappy paths
- An injection in the middle of a long text (outside both windows) is not seen. Accepted by the owner; covering
  it means scanning in chunks, much slower. It starts at 511 tokens (about 2 KB): 254 tokens of filler on each
  side of an injection hide it. Wider windows (510 tokens each) would cover texts up to about 1020 tokens fully,
  at about twice the cost on long texts; owner's call.
- Concurrent inspections queue behind one lock, so real latency is the per-call time times the queue depth.
- The classifier raises: `/inspect` still returns 502 and the gateway's Fail Closed setting decides.
- An empty or whitespace text is skipped, as before; a call with no checkable text never calls the model.
- A very long text: only tokenisation scales with its length; the model always sees at most 512 tokens.
- A conversation of many texts is still several seconds (about 3 ms per token on 2 CPUs); the keys'
  1000 ms timeout stays too short for those. Re-measure live, then decide the timeout (out of scope here).

## Out of scope
Fail Closed or TimeoutMS on the keys (a later owner decision, after re-measuring), the NeMo engine's own
truncation (opt-in, not in the deployed image; TECH_DEBT.md), a smaller or quantized model (int8 dynamic quantization fails
on these nodes: "unknown architecture").

## Protected / must not break
The gateway webhook contract, empty findings = allow, findings never carry more than 200 characters of text,
the demo override and control-panel origin checks.

## Verification (evidence)
- `python3 demo_mcp_promptguard/test_server.py` prints `ok`. The five new tests fail on main's code
  (truncation, windows, either-end injection, one call per text, result-count check).
- Benchmark pods (2026-12-06, live image, 2 CPU, the new limits): main's code took 6.5 s with a false
  `INJECTION` at 10 KB and was OOM-killed at 40 KB (3 GiB). This branch's `detectors.py` and `server.py`,
  mounted over the same image: 1 KB 0.63 s, 10/40/200 KB 1.9-2.0 s, all SAFE; an injection at the start or end
  of 40 KB flagged, in the middle not (accepted); an 8-text conversation 5.3 s with the right unit flagged;
  container memory peak 661 MiB.
- Independent review of the diff before merge; deploy only on the owner's go.
