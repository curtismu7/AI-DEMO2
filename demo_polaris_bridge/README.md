# polaris-bridge

A gateway sidecar that accepts OpenAI `chat/completions` and calls Polaris, which speaks only Anthropic Messages. With it, a Privilege **OpenAI-Compatible (Custom)** key can route lab chat agents to Polaris models.

Spec: `docs/superpowers/specs/2026-12-06-polaris-openai-bridge.md`.

```
lab agent --OpenAI format + virtual key--> Privilege gateway /llm/custom/v1/chat/completions
  --Bearer <Polaris key>--> polaris-bridge (localhost:8087, in the gateway pod)
  --x-api-key, /v1/messages--> https://llm-gateway.polaris.pingidentity.com
```

## Privilege key (`lab-polaris-llm-key`)

| Field | Value |
|---|---|
| Provider | OpenAI-Compatible (Custom) |
| Base URL | `http://localhost:8087` (the gateway appends `/v1/chat/completions`; a base ending in `/v1` also works) |
| Auth type | Bearer |
| Real key | the Polaris API key (kept in Privilege and Bitwarden, never in this sidecar) |
| Allowed models | the Polaris ids the labs call, e.g. `anthropic.Polaris.Model.Smart.Medium` |

This works only on gateway nodes that run the sidecar. All three SE nodes (new1, pool1, pool2) need it.

## Settings

| Env | Default | |
|---|---|---|
| `PORT` | `8087` | |
| `HOST` | `127.0.0.1` | Loopback only in the gateway pod. Compose sets `0.0.0.0` for local tries. |
| `POLARIS_BASE_URL` | `https://llm-gateway.polaris.pingidentity.com/v1` | `/messages` is appended |
| `UPSTREAM_TIMEOUT_MS` | `120000` | Time to the first answer. For streams, the longest silence between events. |
| `MAX_BODY_BYTES` | `10485760` | Larger requests get 413. |

## What it translates

Text, images (data: and https URLs), tools and tool calls, tool results, `tool_choice`, `parallel_tool_calls`, `max_tokens` / `max_completion_tokens` (default 4096), `temperature` (clamped to 1), `top_p` (dropped when `temperature` is set), `stop`, and streaming with `stream_options.include_usage`. Thinking blocks are dropped.

Refused with 400: `n > 1`, `response_format` json_object / json_schema, audio and other part types, the legacy `function` role, and tool arguments that are not a JSON object. Not served: `/v1/models`, embeddings, the Responses API.

## Logs

One JSON line per call: status, model, stream flag, latency, token counts and an error code. Never the key, the prompt or the answer.

## Test and try

```bash
node --test demo_polaris_bridge/test/        # fake Polaris on loopback, no install
docker compose up -d polaris-bridge          # local, 127.0.0.1:8087
```
