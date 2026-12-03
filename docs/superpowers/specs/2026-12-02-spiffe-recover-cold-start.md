# SPIFFE recovery: handle a stranded agent

## Problem

After the stack is stopped long enough for the agent's SVID to expire, `ai-demo-spire-agent` restart-loops:

- its cached CA bundle has rotated out, so it rejects the server (`certificate signed by unknown authority`);
- `scripts/spiffe-recover.sh` keeps that cache, so a new join token does not help;
- with no live agent, `entries.sh` fails (`a parent ID is required`) and the script stops with the agent down;
- the `spiffe-helper` containers stop retrying and stay stale after the agent returns.

## For whom

Anyone running the `spiffe` compose profile locally. One command: `scripts/spiffe-recover.sh`.

## Behaviour

1. Server unhealthy: exit 1 and change nothing.
2. Agent healthy (asked directly with `spire-agent healthcheck`): keep its identity, re-register the entries,
   restart whichever of the two helpers exist.
3. Agent unhealthy: restart it with its cache. If it comes back, do step 2.
4. Still unhealthy, or `--force`: stop it, rename `agent-data.json` and `keys.json` to `*.bak`, run registration for a
   new join token (its exit status is ignored, see below), start the agent, wait for it, then do step 2's work.
   If it does not come up, rename the files back, start it again and exit 1.

The first registration pass fails by design when no live agent exists, after the token is written. If the token was not
written, the agent does not become healthy and the script prints that pass's output.

## Acceptance

- A stranded agent (stale cache, no live agent) ends healthy with entries registered and helpers restarted.
- A healthy agent is never stopped and its files are never moved without `--force`.
- A failed cold start leaves the cached files where they were.
- `scripts/spiffe-recover.test.sh` fails on the old script, passes on the new one, and runs in `hygiene:check`.

## Unhappy paths

| Case | Result |
|---|---|
| Server down | exit 1, nothing changed |
| Agent stopped, or in restart backoff, with a good cache | restarted, identity kept |
| Cold start fails | exit 1, registration and agent output shown, cached files put back, helpers untouched |
| Agent answers but the server no longer knows it | registration fails; the message names `--force` |
| Other registration failure | exit 1, output shown; rerunning retries it |
| No helper containers | succeeds and says none were restarted |
| Fresh volume, no cached files | recovers normally |

## Out of scope

`entries.sh`, SVID lifetimes, node attestation type, Kubernetes deployments, running recovery automatically.
