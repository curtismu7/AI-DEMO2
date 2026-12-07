# Polaris OpenAI bridge (gateway sidecar) spec

**Status:** verified (2026-12-06)   **Owner:** curtismu7   **Tier:** 2 (runs on all three SE gateway nodes; carries a provider key)

## Goal
Lab chat agents call models through Privilege in OpenAI format. Polaris (`https://llm-gateway.polaris.pingidentity.com/v1`) speaks only Anthropic Messages. Add a small translator so an agent can call
`https://<gateway-host>/llm/custom/v1/chat/completions` with a Privilege virtual key and get its answer from a Polaris model, with Privilege's key checks, model allow list and guardrails applied on the way.

```
lab agent --OpenAI chat/completions + virtual key--> Privilege gateway (/llm/custom)
  --Bearer <Polaris key, injected by Privilege>--> polaris-bridge sidecar (localhost:8087)
  --Anthropic /v1/messages, x-api-key--> Polaris
```

## Design
- **Source:** `demo_polaris_bridge/` in AI-DEMO2. Node 26, no runtime dependencies (`node:http` and `fetch`), `node --test`.
- **Image:** `ghcr.io/curtismu7/ai-demo2-polaris-bridge:sha-<merge>`, built by CI only (`CI_ONLY_KEYS` in `se-update-code.sh`, like promptguard).
- **Sidecar:** `polaris-bridge` in `pingone-privgateway-helm-main/agentless/sidecars.values.yaml`, port **8087**. It binds to `127.0.0.1` only, with an exec readiness probe. Nothing outside the pod can reach it.
- **No secret in the sidecar.** Privilege keeps the Polaris key as the custom key's RealKey and sends it as `Authorization: Bearer`. The bridge forwards that bearer value as `x-api-key`. With no bearer, it returns 401 and makes no upstream call.
- **Privilege objects:** one OpenAI-Compatible (Custom) key, `lab-polaris-llm-key` (owner 2026-12-06). CustomUpstream BaseURL `http://localhost:8087` (no `/v1`: the gateway appends the path after `/llm/custom`, i.e. `/v1/chat/completions`, as the llama.cpp key's `.../llm-gw` base shows; the bridge also accepts `/chat/completions` in case a `/v1` base is entered), AuthType bearer, allowed models = the Polaris ids the labs use (for example `anthropic.Polaris.Model.Smart.Medium`). Added to `privilege/NAMING-CONVENTION.md` section 3 and the `tag-map-key-llm` regex in the same PR. The owner creates the key; the Polaris key is queued with `bw-queue`.

## Translation (request)
| OpenAI | Anthropic |
|---|---|
| `system` / `developer` messages | `system` (joined in order) |
| `user` / `assistant` text, text parts | `messages[].content` text blocks |
| `image_url` part (data: URL or https) | `image` block (`base64` or `url` source) |
| `assistant.tool_calls[]` | `tool_use` blocks (`arguments` JSON-parsed) |
| `role: tool` (consecutive ones merged) | one `user` message of `tool_result` blocks |
| `tools[].function` | `tools[]` (`parameters` → `input_schema`) |
| `tool_choice` auto / none / required / {function} | auto / none / any / {type: tool, name} |
| `max_completion_tokens` or `max_tokens` (default 4096) | `max_tokens` |
| `temperature`, `top_p`, `stop` (string or list) | same, `stop_sequences` |
| `stream`, `stream_options.include_usage` | `stream: true`, translated back (below) |
| `model` | passed through unchanged |
| `temperature` above 1 | clamped to 1 (Anthropic's range is 0 to 1) |
| `temperature` and `top_p` both set | `top_p` dropped (newer Claude models refuse both) |
| empty text parts | dropped (Anthropic refuses empty text blocks) |
| `response_format` json_object / json_schema | 400 (not translated) |
| `parallel_tool_calls: false` | `tool_choice.disable_parallel_tool_use: true` |

Sent with `anthropic-version: 2023-06-01`. No thinking is requested; any thinking blocks in the reply are dropped.

## Translation (response)
- Non-streaming: one `choice`, with `message.content` (text joined) and `message.tool_calls` (`id`, `function.name`, `function.arguments` as a JSON string). `finish_reason`: end_turn/stop_sequence → `stop`, max_tokens → `length`, tool_use → `tool_calls`, refusal → `content_filter`. `usage`: `prompt_tokens` = input + cache read + cache creation, `completion_tokens` = output.
- Streaming: Anthropic SSE becomes `chat.completion.chunk` events. The first chunk carries `role`. Text deltas become `delta.content`. Each tool_use block gets the next `tool_calls[i].index`: its start chunk carries `id` and `name`, and `input_json_delta` becomes `function.arguments` pieces. The final chunk carries `finish_reason`, then a usage chunk if asked for, then `data: [DONE]`.

## Acceptance criteria (runnable)
1. `node --test demo_polaris_bridge/test` passes. A fake Polaris on a random port checks each table row above: the exact Anthropic body sent and the exact OpenAI body returned.
2. Streaming: a fake upstream that sends text, then two tool_use blocks, then message_delta yields chunks whose concatenated content and arguments equal the non-streaming result, ending in `[DONE]`.
3. The Anthropic request carries `x-api-key` = the inbound bearer and `anthropic-version`, and **no** `authorization` header.
4. `docker build demo_polaris_bridge` runs as a non-root user on a read-only root filesystem. `GET /health` returns 200 `{"ok":true}`.
5. Live, after deploy (owner go). Include one conversation that starts with an assistant greeting (`[system, assistant, user]`), which the bridge sends as is: `curl https://<gateway-host>/llm/custom/v1/chat/completions -H "Authorization: Bearer <virtual key>"` with a tiny prompt returns 200 with a Polaris answer, on **each** of new1, pool1 and pool2 (park the other nodes, or exec in each pod).
6. Live: the same key with a model not on its list returns the gateway's model refusal, and Polaris is never called (bridge log shows no line).

## Unhappy paths (each has a test)
- No `Authorization` bearer → 401 in OpenAI error shape, no upstream call.
- Bad JSON, missing `messages`, `n > 1`, body > 10 MB → 400 / 413, no upstream call.
- Polaris answers with an error (401/403/429/400/5xx) → same status, body mapped to `{"error":{"message","type","code"}}`, `retry-after` passed through on 429.
- Polaris unreachable → 502. Polaris slow → 504 after `UPSTREAM_TIMEOUT_MS` (default 120000). The client disconnects mid-stream → the upstream fetch is aborted.
- Upstream stream breaks mid-way → an OpenAI-style error event, then the connection closes (no `[DONE]`).
- Unknown path or method → 404 / 405.
- Malformed `tool_calls[].function.arguments` (not JSON), unknown content part type, unknown role → 400, no upstream call.
- Upstream silent for `UPSTREAM_TIMEOUT_MS` between stream events → stream ends with an error event (idle timeout, so long answers are not cut off).
- Logging: one line per call with status, model, stream flag, latency and token counts. Never the key, never prompt or answer text (a test greps the log output for the key and the prompt).

## Out of scope
- Wiring individual labs to the new key (one follow-up PR per lab, Mock unchanged).
- `/v1/models`, embeddings, legacy `completions`, the Responses API, audio, `n > 1`, `logprobs`.
- Requesting or exposing thinking.
- Prompt caching hints (`cache_control`).

## Protected / must not break
- The seven existing sidecars and their ports (8080 to 8086). The rolling `se-gateways.sh upgrade --apply` order (pool2, pool1, new1, each parked first).
- Existing keys, including the two llama.cpp `custom` keys: CustomUpstream is per key, so they are untouched.
- Namespace `ping-devops-cjmuir` is not the owner's: never touched.

## Open questions for the owner
1. ~~Is Polaris reachable from the SE cluster?~~ **Answered 2026-12-06:** a keyless GET to `/v1/messages` from the gateway container of new1, pool1 and pool2 returned 405 (54.205.204.51), so it is reachable. new1 and pool1 took about 5.5 s on the DNS lookup (pool2 12 ms), which looks like a resolver search-path or AAAA timeout. Node's built-in fetch keeps an idle connection open only about 4 s, so calls further apart than that may each pay the lookup (review finding, 2026-12-06). Live check 5 times a second call made after more than 5 s idle on new1 and pool1. If it pays 5.5 s again, fix it with a caching keep-alive agent in the bridge or a resolver change (ndots / AAAA) in the pod. (A trailing-dot name was rejected: it would change the Host header Polaris routes on.) **Measured 2026-12-06:** the second call after 7 s idle took 0.37 s on all three nodes, so no fix is needed now.
2. ~~Key name~~ **Decided 2026-12-06:** `lab-polaris-llm-key`.
3. Which Polaris key does Privilege hold: your personal OpenCode key, or a separate service key? Rate limits and audit at Polaris will show that key's owner.

## Verification plan
Tests and image build on the Air (`air-test`). Independent `/code-review` of the diff. `npm run ci:local` gate pasted. CI builds the image. Then, on the owner's go: pin the sha, run `se-gateways.sh upgrade --apply`, create the key, and run live checks 5 and 6.

## Evidence (2026-12-06)

| Criterion | Result |
| --- | --- |
| 1-3 | `node --test demo_polaris_bridge/test`: 30 pass (#3762; CI step "Polaris bridge sidecar — own tests") |
| 4 | Image `ai-demo2-polaris-bridge:sha-26f6f80` built by CI; runs as `node`, read-only root; `/health` 200 `{"ok":true}` in every gateway pod |
| Deploy | Pinned in `sidecars.values.yaml` (#3764), rolled with `se-gateways.sh upgrade --apply`; every node UP in both `mcpgw-lb` pods |
| 5 | From inside each node's gateway container (`https://<public host>` resolved to 127.0.0.1:443), `[system, assistant, user]` with `anthropic.Polaris.Model.Smart.Medium`: 200 `pong` on new1 (1.02 s), pool1 (0.48 s), pool2 (0.50 s); second call after 7 s idle 0.37 s on each. Public URL, `stream: true`: 200 `text/event-stream`, `pong`, `[DONE]` |
| 6 | Same key, model `gpt-4o`: 403 `model "gpt-4o" not allowed for this key` on all three nodes; the bridge logged no line for it |

The gateway listens on 443 (TLS, routed by SNI), not 8623, so an in-pod check needs `--resolve <host>:443:127.0.0.1`.
