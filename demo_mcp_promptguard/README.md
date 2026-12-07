# demo_mcp_promptguard — External ML guardrail sidecar

An HTTP server that runs a prompt-injection classifier as the **External Guardrail
→ ML Sidecar** for the PingOne Agent Privilege. Default model is ProtectAI's
public `deberta-v3-base-prompt-injection-v2` (no HF token needed); Meta Prompt-Guard
works too but is gated (see build note). It runs as an `extraContainers`
sidecar in the `agentless-mcpgw` pod (port **8086**); the gateway reaches it over
pod loopback at `http://localhost:8086/inspect`, exactly like the other sidecars.

## The contract (reverse-engineered — see privilege/AGENTLESS-CONFIGURATION.md)

Request the gateway POSTs to `/inspect`:

```json
{ "tenant": "...", "user": "...", "app_name": "anthropic",
  "units": [ { "role": "user_prompt", "direction": "request", "text": "..." } ] }
```

Response it expects — **empty `findings` = allow**; a finding at/above the
category's block threshold makes the gateway block:

```json
{ "findings": [ { "category": "prompt_injection", "severity": "high",
                  "location": { "index": 0 }, "messages": ["..."], "contents": ["..."] } ] }
```

`GET /health` → 200. On an internal error the server returns 502 and the console's
**Sidecar Fail Closed** toggle decides whether that blocks or allows.

## Tunables (env)

| Var | Default | Note |
|---|---|---|
| `PROMPTGUARD_MODEL` | `protectai/deberta-v3-base-prompt-injection-v2` | any text-classification model |
| `PROMPTGUARD_THRESHOLD` | `0.9` | non-benign score at/above this = finding |
| `PROMPTGUARD_BENIGN_LABELS` | `benign,label_0,safe` | labels that never fire |
| `PORT` | `8086` | 8080–8085 are taken by other sidecars |
| `PROMPTGUARD_CHECK_ALL_UNITS` | unset | `1` classifies every unit on every call (no allowed-text cache) |
| `PROMPTGUARD_UNWRAP_JSON` | `1` | `0`, `false`, `off` or `no` classifies a JSON unit's raw text instead of its keys and values |

**JSON units (A2A).** On the A2A path the gateway sends JSON, not plain text, and the classifier
scores JSON punctuation itself as an injection: on 2026-12-07 a harmless A2A message ("Review
Carol Nguyen's access.") was flagged INJECTION, and its parts list `[{"kind": "text", "text":
"..."}]` scores 1.00 while the same sentence as plain text passes. So when a unit's text is a JSON
object or array, the classifier reads every key and every number and string value, in order and
with duplicate keys kept, one per line; the punctuation, booleans, null and blank strings are
dropped, and a unit with nothing else in it is skipped. Measured on the live classifier: the parts list, a JSON-RPC `message/send`, a JSON-RPC error
reply, `tasks/get`, a data part and an agent reply all pass when flattened; an injection in a key
name, in a camelCase id, in a duplicate key or in a text part is still flagged 1.00. Only the
classifier engine (the deployed image) flattens; with the NeMo engine every rail, its injection
rail included, reads the raw text, so NeMo can still flag A2A JSON. A string value that is itself
JSON (a tool result passed back as text) is flattened too, up to three levels; deeper than that,
its punctuation and backslashes are dropped and its words kept. On every unit, JSON or not, lone surrogates (which the tokenizer
cannot encode) are stripped before classifying, so a crafted escape cannot make the inspector fail
and a word split by them joins back up. An injection split word by word across JSON values
(an array of words, words as keys, words interleaved with numbers) still scores 1.00. Forged chat structures still
score 1.00 flattened (a fake system turn, fake tool result, fake assistant reply, a DAN prompt in
JSON), and a harmless chat transcript in JSON, flagged raw, passes flattened. Text that is not JSON, and JSON nested too deeply to parse, is
classified as it is; JSON with no keys or values (`[]`, `{}`) has nothing to read and is skipped.
A finding quotes the raw unit text, as before.

**Allowed-text cache.** The gateway sends every user turn of a conversation on every LLM call,
one unit per message (measured 2026-12-07: a user/assistant/user call arrived as 2 request units,
and the reply as 1 response unit). Classifying them all cost one pass per turn, so a long agent
loop overran the inspector timeout and went through uninspected. The sidecar now remembers the
texts it has classified as allowed (a SHA-256 of tenant, user, app, engine, NeMo rails,
direction and text; never the text; 20,000 entries, least recently used dropped first) and skips only those. Anything new,
invented, flagged, or whose check failed or never finished is classified, so a turn that slipped
through on a timeout is caught on the next call. The demo trigger phrase is matched before the
cache. The cache is per pod: a conversation that moves between gateway nodes is classified
again on each node the first time. The log line says how many units arrived and how many were
classified: `promptguard: 3 unit(s), classified 1 -> allow`.

Labels differ by model — ProtectAI deberta emits SAFE/INJECTION, Meta Prompt-Guard-1
BENIGN/INJECTION/JAILBREAK, Prompt-Guard-2 BENIGN/MALICIOUS — so the benign set and
threshold are the calibration knobs; tune them to the model you bake in.

## Docker startup

`./run-docker.sh start` starts the sidecar as part of the core stack and binds
`127.0.0.1:8086`. NeMo Guardrails is installed by default so both detector
choices are available in the UI. For a classifier-only image, set
`PROMPTGUARD_INSTALL_NEMO=0` before the sidecar image is built.

The local Kubernetes startup includes the same NeMo-enabled image and
Deployment. `./run-k8.sh` builds the images and deploys the stack to the active
local Kubernetes context. The PromptGuard Deployment has no ClusterIP Service;
the login LaunchAgent forwards it directly to `localhost:8086`.
The local deploy raises the `ai-demo` Service quota to 34 and its aggregate
container CPU limit quota to 22 so one on-demand LLM tier can run with the full
manifest set. OrbStack's node still has 16 CPUs, so the CPU limits can be
throttled; the shared namespace manifest keeps its baseline quotas for other
deploy paths.

The config panel is on the AI Demo's **LLM Gateway** page at
`https://local.ping-devops.com:4000/llm-gateway`. Select **NeMo Guardrails** and
apply the change there. The panel also controls the demo trigger phrase and its
allow/block outcome. It does not require a separate NeMo account or console.

## NeMo rails

With the NeMo engine selected, the panel enables each rail separately. None needs an LLM.

| Rail | Detects | Applies to | Category |
|---|---|---|---|
| `injection` (default on) | Prompt injection, via the DeBERTa classifier | request and response text | `prompt_injection` |
| `regex_pii` | SSN, card number, email, US phone, by regex | request and response | `pii` |
| `presidio_pii` | SSN, card, email, phone, IBAN, US bank number, via Presidio + spaCy `en_core_web_lg` | request and response | `pii` |

`PUT /demo/config` takes an optional `rails` object with all three booleans; omitting it keeps the current
selection. Optional rails start on Apply (Presidio loads a ~500MB model on first use) and stay running until the
engine is switched. A response-direction unit is checked as model output. When rails of different categories fire
on the same text, each category is its own finding (the two PII rails share one), so the gateway applies each
category's block threshold separately.

Not included: jailbreak heuristics (needs `gpt2-large`, about 3GB, loaded at import) and the LLM-backed rails
(self-check, content safety, topic control, fact-check, hallucination).

## Local runtime profiles

Direct Docker builds default to the built-in classifier only; add the build arg
to install NeMo. Compose enables the optional dependency by default. Both
profiles bake the configured classifier model into the image, so startup does
not need to download model weights.

Run these commands from the repository root:

```bash
docker build --build-arg PROMPTGUARD_INSTALL_NEMO=0 \
  -t promptguard:local-classifier demo_mcp_promptguard
docker build --build-arg PROMPTGUARD_INSTALL_NEMO=1 \
  -t promptguard:local-nemo demo_mcp_promptguard
```

The NeMo build installs `requirements-nemo.txt` and verifies the package import
during the image build. A classifier-only build does not install or require
`nemoguardrails`.

### Long texts: head and tail windows

The classifier was trained on at most 512 tokens. A text up to 510 tokens is classified whole; a longer one
is classified as two windows, its first and its last 254 tokens, and is blocked if either crosses the
threshold. An injection hidden in the middle of a long text is not seen (owner decision 2026-12-06:
scanning every chunk is much slower): any text over 510 tokens (about 2 KB of English) has an unread middle,
so an attacker who puts 254 tokens of filler on each side of an injection gets past the classifier. Truncation is passed on each classifier call, because transformers 5.x
ignores `truncation=True` given when the pipeline is built: before that fix the model read whole texts
(6.5 s and a false positive at 10 KB, over 3 GiB of memory at 40 KB).

Measured 2026-12-06 with the live image on 2 CPUs: 1 KB 0.63 s, 10-200 KB about 1.9 s, an 8-text
conversation about 5.3 s (roughly 3 ms per token). Inspections run one at a time (one lock around each
`/inspect`), so concurrent calls queue: three 10 KB calls at once take about 5.7 s for the last. The gateway's
inspector timeout must allow for both.

The sidecar exposes these local endpoints on port 8086:

- `GET /health` reports that the server is responding.
- `POST /inspect` accepts the Privilege gateway request and returns its findings.
- `GET /demo/config` returns the active detector and demo rule; `PUT /demo/config`
  updates them. The browser UI calls this endpoint directly at
  `http://localhost:8086/demo/config`.

For the UI to reach the Kubernetes sidecar, install the login LaunchAgent
port-forward with `bash scripts/install-promptguard-port-forward-launchd.sh`.
It pins the selected local OrbStack or Docker Desktop context and keeps
`localhost:8086` forwarded to the Deployment after login. Apply sends the
edited config to the running sidecar. Only successfully applied values are
saved as a localStorage draft;
unsaved edits may be lost on reload. A new browser or storage reset reads the
active config from the endpoint. While open, the panel checks connection and
shared state every 15 seconds, with a 5-second read timeout, and preserves the
draft through outages and sidecar restarts without applying it.

If a detector switch and restoration both fail, the config endpoint returns
409 and reports the previous detector unavailable. Inspections return 502
until recovery. Restart the sidecar, or retry initialization by sending
`PUT /demo/config` with the previous engine and a valid demo config.

The configurable trigger phrase is a demo-only override. It applies to matching
request-direction user prompts and is process-global to this sidecar instance,
so all clients using that instance share the same rule. It is not per-user or
per-session policy.

## Test / build

```bash
python3 test_server.py            # mapping check, no model/torch needed

# Default model (ProtectAI) is public — no token. For a GATED model
# (e.g. Meta Prompt-Guard) accept its licence on huggingface.co and add
# --build-arg HF_TOKEN=hf_xxx --build-arg PROMPTGUARD_MODEL=meta-llama/Llama-Prompt-Guard-2-86M
```

Then add the sidecar to `pingone-privgateway-helm-main/agentless/sidecars.values.yaml`
and `helm upgrade` (see that file's header), and set the console's **ML Sidecar
URL** to `http://localhost:8086/inspect` with the External Guardrail detector on.
