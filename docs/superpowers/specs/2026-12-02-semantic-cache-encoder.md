# Encoder for the Privilege gateway's semantic cache

**Status:** built, not deployed. **Owner:** Curtis (go-ahead needed before anything touches the cluster or console).

## Goal

Let the gateway's per-key semantic cache work in the lab. Today every call is `bypass` / `CacheReason: encoder`
because the key's embedding URL points at an OpenAI-style service and the gateway speaks its own protocol.
This is **our stand-in encoder**, not Ping's. What it proves is how the gateway behaves with these embeddings.

## What the gateway expects (read from the binary, not documented by Ping)

| Call | Shape | Confidence |
|---|---|---|
| `GET <url>/info` | `{"artifact_sha256": "<hex>"}` | message `/info reports no artifact_sha256` |
| `POST <url>/embed` request | `{"units": ["text", ...]}` | JSON tag `units`; the element type is a **guess** |
| `POST <url>/embed` reply | `{"artifact_sha256": "<hex>", "vectors": [[...]]}` | JSON tags `vectors`, `artifact_sha256` |

If the request guess is wrong the adapter answers 400 and logs the field names and types it received, never the text.

## Design

`privilege/semantic-cache/encoder.mjs` (Node, no dependencies) translates to the existing `embeddings` service
(llama.cpp, nomic-embed-text-v1.5). Deployed as `privilege-semantic-cache-encoder` in `ping-devops-cmuir` beside the
cache Redis: ClusterIP only, no Ingress, official Node image pinned by digest, code from a ConfigMap.
The key's embedding URL becomes `http://privilege-semantic-cache-encoder:8080` (full service DNS name).

The `intent-encoder` already in `ping-devops-curtismuir` is left alone: it belongs to the intent lab and speaks a
different protocol (KServe v2).

`artifact_sha256` is a hash of a model description string, not of a model file. It only has to be stable, and to
change when the model changes, because the gateway keys its cache by it.

## Acceptance

1. `node --test privilege/semantic-cache/encoder.test.mjs` passes.
2. After deploy: the same question twice returns `x-llmgw-cache` other than `bypass` on the second call, and cache
   Redis is no longer empty. Record exactly what the header says.
3. "capital of France" then "capital of Spain" is **not** answered from the cache.
4. The adapter's log contains no prompt text.

## Unhappy paths

| Case | Result |
|---|---|
| Embeddings service down or slow | adapter 502 after 10 s; the gateway's own message says it then serves uncached (unverified) |
| Request shape differs from the guess | 400 and a log line with field names and types; fix and redeploy |
| Empty, non-string, too many or oversized units | 400 with the count and longest length logged, nothing sent upstream |
| Body over 256 KB, or deeply nested | 413 or 400; the process stays up |
| Upstream returns the wrong number of vectors or non-numbers | 502 |
| Opposite requests that read alike | **cache returns the wrong answer**, see below |
| Rollback | set the key's embedding URL back, or turn the key's Semantic cache switch off; delete the Deployment |

## Known limit: opposite requests can share an answer

Cosine similarity measured against the live embeddings service on 2026-12-02 (no prefix):

| Pair | Score |
|---|---|
| capital of France / which city is the capital of France | 0.977 |
| refund policy, asked two ways | 0.921 |
| capital of France / capital of Spain | 0.738 |
| transfer checking to savings / transfer savings to checking | **0.990** |
| enable MFA / disable MFA | 0.859 |

At the saved 0.95 threshold the reversed transfer is a hit. A stricter threshold does not fix it. The demo must
present caching as suitable for informational questions only, and can show this case on purpose.

## Protected

Redis, the gateway, the shared `embeddings` service (read only, one small extra call per prompt) and the Privilege
key's limits are not changed.

## Out of scope

Authentication between gateway and encoder (the gateway rejects credentials in the URL; the namespace
NetworkPolicy admits this namespace and the two ingress-nginx controllers, and there is no Ingress), TLS inside the
namespace, intent detection, non-English text, a trained or Ping encoder.

## Go-ahead needed for

1. `kubectl apply` of the ConfigMap, Deployment and Service in `ping-devops-cmuir`.
2. Changing the embedding model URL on `lab-semantic-cache-llm-key` in the console.
