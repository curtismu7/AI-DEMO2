# Semantic cache on the Privilege LLM gateway: what it needs and what we run (2026-12-03)

**Status:** working on the SE cluster (`us` context, namespace `ping-devops-cmuir`) since 2026-12-03, with **our own stand-in encoder**, not Ping's. The key is created and edited by hand in the console (the Real Provider Key and the Redis URL are typed by the owner, never by an agent).

**Ping does not document this.** What follows is what the console form showed on 2026-12-01 and what gateway `v1.261127` did on 2026-12-03.

## Live results, 2026-12-03

Through `lab-semantic-cache-llm-key` (match strictness 0.95), model `claude-sonnet-5-5`:

| Case | Second call |
|---|---|
| Same question again | `x-llmgw-cache: hit`, `x-llmgw-cache-similarity: 1.0000` |
| Reworded ("capital of Spain" / "which city is the capital of Spain") | `hit`, `0.9766` |
| Different country (Japan / Brazil) | `miss` |
| **Opposite request ("checking to savings" / "savings to checking")** | **`hit`, `0.9928`: the wrong answer was returned** |

- On a hit the gateway's request record says `Cache: hit`, `CostUSD: 0`, and 27 ms; the miss before it was 1473 ms and 0.000792 USD.
- Miss responses carry `x-llmgw-cache: miss`. The first call after the encoder restarted was `bypass` / `CacheReason: encoder`.
- **Use the cache for informational questions only.** A stricter threshold does not separate the opposite pair (about 0.99). Show it in the demo on purpose, or keep action requests off a cached key.
- The console API returns the key's Redis URL, password included, in plain text on read. Anyone with console API access can read the Redis password. The console audit feed stores whole changed objects (`GATEWAY-LOGGING-WITH-ELASTICSEARCH.md`), so it, and any SIEM index fed from it, probably holds the URL too (inferred, not checked).

## The encoder the gateway needs

The gateway does **not** speak the OpenAI embeddings API. It calls `GET <url>/info` (expects `artifact_sha256`) and `POST <url>/embed` with `{"texts": [...]}` (expects `artifact_sha256` and `vectors`). Pointing the key at the llama.cpp `embeddings` service gives `bypass` / `CacheReason: encoder` on every call (2026-12-02). `semantic-cache/encoder.mjs` translates between the two. Design and limits: `docs/superpowers/specs/2026-12-02-semantic-cache-encoder.md`.

## What the key form asks for

Agent Registry > Add Agent > step 2 "Gateway & Apps", on an `llm`-scoped key with a provider chosen, has a **Semantic cache** switch. With it on:

| Field | Our value |
|---|---|
| Match strictness | 0.95 (the form's default; "lower values can reuse the wrong answer") |
| Keep answers for | 1 hour (default) |
| Share answers between users of this key | form default off (each user gets only answers to their own questions); our key reads back scope `key` |
| Embedding model URL (required) | `http://privilege-semantic-cache-encoder.ping-devops-cmuir.svc.cluster.local:8080` (the encoder above, no path) |
| Redis URL (required, stored encrypted) | `redis://:<password>@privilege-semantic-cache-redis.ping-devops-cmuir.svc.cluster.local:6379` |

The form's own note: English text only; not used for tool calls, images or prompts flagged by AI Guard; each key names its own embedding model and its own vector-supported Redis (Redis 8 or Redis Stack). "Model fallback" on the same page is OpenAI endpoint only; the cache is offered for Anthropic too.

## What we run

- **Redis:** `privilege/semantic-cache/redis.yaml`, Deployment and Service `privilege-semantic-cache-redis`, official `redis:8.12.0` digest-pinned, no persistence, 256 MB cap with least-recently-used eviction, password in the Secret of the same name (key `password`). It loads the search module itself with `--loadmodule`: the image's entrypoint does that, but this manifest starts `redis-server` directly, and without the flag the cluster showed only `vectorset` and `FT.CREATE` was an unknown command (found 2026-12-01). It is **not** `privilege-redis`, the token store both gateways need; never point the cache at that one.
- **Encoder:** `privilege/semantic-cache/encoder.yaml` and `encoder.mjs`, Deployment and Service `privilege-semantic-cache-encoder`, ClusterIP only, code from a ConfigMap (apply commands in the yaml's header). It logs counts and timings, never text.
- **Embeddings:** the existing `embeddings` Service (llama.cpp, nomic-embed-text-v1.5, OpenAI-compatible `/v1/embeddings`). It is shared with the RAG demos; the encoder calls it once per prompt (and once more with four texts when the gateway first sets the encoder up).
- Redis and the encoder are reachable from the gateway pod `agentless-mcpgw-pingid`. Vectors have 768 dimensions; the gateway names its index `llmgw:scv:768`.
- **Only gateways inside `ping-devops-cmuir` can use these two URLs.** The namespace's `ai-demo-internal` NetworkPolicy admits ingress from its own namespace and ingress-nginx only. A key served through a gateway elsewhere needs its own Redis and encoder, or a policy change.

## Apply and check

```bash
kubectl --context us -n ping-devops-cmuir create secret generic privilege-semantic-cache-redis \
  --from-literal=password="$(openssl rand -base64 24 | tr -d '/+=')"
kubectl --context us -n ping-devops-cmuir apply -f privilege/semantic-cache/redis.yaml
# vector search is on:
kubectl --context us -n ping-devops-cmuir exec deploy/privilege-semantic-cache-redis -- sh -c \
  'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning MODULE LIST'     # must list search
```

The password also goes in Bitwarden: item `Privilege - semantic cache Redis (SE cluster)`, note: namespace `ping-devops-cmuir`, Secret `privilege-semantic-cache-redis`, key `password`.

## The key

`lab-semantic-cache-llm-key` (see `NAMING-CONVENTION.md` section 3): scope `llm`, provider Anthropic, custodian the demo user, semantic cache on as above, limits as saved on 2026-12-02: 2,000 tokens a minute, 20 requests a minute, 5 USD a month. The real Anthropic key and the Redis URL are typed into the form by the owner. The virtual key it returns is shown once on the review step; it goes in the lab's `.env` (`PSC_LLM_VIRTUAL_KEY` in privilege-semantic-cache-LAB) and in Bitwarden.

## Not verified

- What the gateway does when the encoder is down in the middle of traffic (its messages say it serves uncached).
- What the four texts in the first `/embed` call are for.
- Expiry after the configured hour, and sharing between users (our key reads back scope `key`).
- Behaviour with streaming, tool calls or non-English text.
- Cache entries are lost when the Redis pod restarts (by design). So is any search index in it; whether the gateway recreates its index without being restarted is unknown.
