# Semantic cache on the Privilege LLM gateway: what it needs and what we run (2026-12-01)

**Status:** the infrastructure is deployed on the SE cluster (`us` context, namespace `ping-devops-cmuir`). The key that uses it is created by hand in the console (the Real Provider Key and the Redis URL are typed by the owner, never by an agent). Nothing here has been proven to produce a cache hit yet: see "Not verified".

**Ping claim, UNVERIFIED on our tenant** for everything about how the cache behaves. What follows is what the console form showed on 2026-12-01.

## Live state, 2026-12-02

- The key `lab-semantic-cache-llm-key` exists and the gateway accepts its virtual key. Responses carry an `x-llmgw-cache` header.
- Calls through the key succeed (2026-12-02, after the Real Provider Key was re-entered): two similar questions both returned 200.
- **The cache does not work yet.** Both responses were `x-llmgw-cache: bypass`; the gateway's request record says `Cache: bypass`, `CacheReason: encoder`, and the cache Redis is empty.
- **Why: the gateway does not speak the OpenAI embeddings API.** Strings in the gateway binary (`/procyon/bin/mcpgw`) show it uses its intent-encoder client: `GET <url>/info` and `POST <url>/embed`, both answers carrying `artifact_sha256`, vectors in `vectors`. The llama.cpp `embeddings` service has no such `/info`. The request field names are not confirmed. We run no encoder of that kind, and have not found one to deploy.
- The console API returns the key's Redis URL, password included, in plain text on read. Anyone with console API access can read the Redis password. The console audit feed stores whole changed objects (`GATEWAY-LOGGING-WITH-ELASTICSEARCH.md`), so it, and any SIEM index fed from it, probably holds the URL too (inferred, not checked).
- The tag apply on this date reported `orphan 0`.

## What the key form asks for

Agent Registry > Add Agent > step 2 "Gateway & Apps", on an `llm`-scoped key with a provider chosen, has a **Semantic cache** switch. With it on:

| Field | Our value |
|---|---|
| Match strictness | 0.95 (the form's default; "lower values can reuse the wrong answer") |
| Keep answers for | 1 hour (default) |
| Share answers between users of this key | form default off (each user gets only answers to their own questions); our key reads back scope `key` |
| Embedding model URL (required) | `http://embeddings.ping-devops-cmuir.svc.cluster.local:8080` |
| Redis URL (required, stored encrypted) | `redis://:<password>@privilege-semantic-cache-redis.ping-devops-cmuir.svc.cluster.local:6379` |

The form's own note: English text only; not used for tool calls, images or prompts flagged by AI Guard; each key names its own embedding model and its own vector-supported Redis (Redis 8 or Redis Stack). "Model fallback" on the same page is OpenAI endpoint only; the cache is offered for Anthropic too.

## What we run

- **Redis:** `privilege/semantic-cache/redis.yaml`, Deployment and Service `privilege-semantic-cache-redis`, official `redis:8.12.0` digest-pinned, no persistence, 256 MB cap with least-recently-used eviction, password in the Secret of the same name (key `password`). It loads the search module itself with `--loadmodule`: the image's entrypoint does that, but this manifest starts `redis-server` directly, and without the flag the cluster showed only `vectorset` and `FT.CREATE` was an unknown command (found 2026-12-01). It is **not** `privilege-redis`, the token store both gateways need; never point the cache at that one.
- **Embeddings:** the existing `embeddings` Service (llama.cpp, nomic-embed-text-v1.5, OpenAI-compatible `/v1/embeddings`). It is shared with the RAG demos; the cache adds one small call per prompt.
- Both are reachable from the gateway pod `agentless-mcpgw-pingid` (checked 2026-12-01: Redis accepts a connection; `/v1/embeddings` returns HTTP 200 and a 768-dimension vector).
- **Only gateways inside `ping-devops-cmuir` can use these two URLs.** The namespace's `ai-demo-internal` NetworkPolicy admits ingress from its own namespace and ingress-nginx only. A key served through a gateway elsewhere needs its own Redis and embedding service, or a policy change.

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

- The exact encoder request format (see Live state). The form's example URL is `http://127.0.0.1:8771`. Our OpenAI-compatible service is **not** accepted.
- That a similar prompt is answered from the cache at all, and what the gateway says on a hit (the semantic-cache lab's Real panel shows the gateway's headers and never claims a hit it was not told about).
- Cache entries are lost when the Redis pod restarts (by design). So is any search index in it; whether the gateway recreates its index without being restarted is unknown.
