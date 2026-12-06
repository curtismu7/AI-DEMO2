# Model fallback setup (privilege-model-fallback-LAB Real mode)

**Status:** key created by the owner 2026-12-06. One bounded Real call through the lab that day: HTTP 200, `gpt-4o-mini-2024-07-18` answered, no `x-llmgw-model-fallback` header (the primary served). Fallback itself is not yet observed (see Not verified).

privilege-model-fallback-LAB's Real mode sends one bounded, non-streaming request to the AI Gateway's OpenAI lane (`/llm/openai/v1/chat/completions`) with a lab-owned LLM key, and shows only what came back: status, reply, usage and the `x-llmgw-model-fallback` / served-model headers. It never invents an internal gateway decision.

## The key: `lab-model-fallback-llm-key`

The name follows `NAMING-CONVENTION.md` section 3 (a lab-owned LLM key for one gateway feature). It is in the `tag-map-key-llm` regex.

Create it by hand in the Privilege console (Agent Registry, new agent key). The real provider key is typed by the owner, never by an agent.

| Field | Value |
|---|---|
| Name | `lab-model-fallback-llm-key` |
| Scope | `llm` |
| Provider | OpenAI. The console offers model fallback for the OpenAI endpoint only (seen on the semantic-cache form, 2026-12-01) |
| Custodian | the demo user, as for `lab-semantic-cache-llm-key` |
| Primary model | `gpt-4o-mini` (the lab's `PMF_LLM_MODEL`; change both together) |
| Model fallback | on. The form asks for a Fallback Provider (it defaults to Groq; seen 2026-12-06) and a Fallback Model. Pick a provider the gateway already holds a provider key for; OpenAI with a second model (for example `gpt-4o`) needs no extra key |
| Limits | as the semantic-cache key: 2,000 tokens a minute, 20 requests a minute, 5 USD a month |

The virtual key is shown once on the review step.

## Wire the lab

1. Paste the virtual key into `~/Development/AI-DEMO-Standalone/standalone/privilege-model-fallback-LAB/.env` as `PMF_LLM_VIRTUAL_KEY=` (the file is git-ignored, mode 600; `PMF_LLM_GATEWAY_URL` and `PMF_LLM_MODEL` are already set).
2. Save it in Bitwarden, with no value printed:
   ```
   export BW_SESSION=$(bw unlock --raw)
   bash ~/Development/bw-save-model-fallback-llm-key.sh
   ```
   This creates the item `Privilege - model fallback LLM gateway key (lab-model-fallback-llm-key)`.
3. Run the tag schema (`privilege/scripts/apply-tag-schema.mjs`, dry run first) and confirm `orphan 0`.
4. Rebuild the lab (`docker compose -p privilege-model-fallback-lab up -d --build` with that `.env`). Real is then offered in the header; with the key empty it stays locked and says why.

## Not verified

- Whether the gateway asks for the model named in the request body or the key's primary model.
- Which provider failures make it fall back on this gateway version, and whether it sends `x-llmgw-model-fallback` when it does. The lab's Mock follows the 2026-11-21 release notes (cascade on provider 404/408/429/500/503/529, never on 400/401/403/422 or a gateway/key 429). Its Real mode records only what it observes.
- How to make the primary fail on purpose for a live demo. The console's help text (2026-12-06) lists three triggers: the provider is down, it is overloaded, or this key has spent its budget. A spent budget is the one a presenter can cause; whether the fallback model then answers on the same budget is not verified. Until it is, a Real run shows the primary answering.
