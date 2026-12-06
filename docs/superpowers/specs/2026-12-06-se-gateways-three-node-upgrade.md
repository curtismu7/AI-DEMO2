# se-gateways.sh three-node upgrade spec

**Status:** built (tests pass; `--apply` not run, waiting for the owner's go)   **Owner:** curtismu7

## Goal
pool1 and pool2 have run new1's seven `localhost` sidecars since 2026-12-06 (#3752). Their settings lived
only in the live Helm values, and `scripts/se-gateways.sh` upgraded only new1. The next sidecar change
could skip the pools again, and a rebuild from the repo would lose them. PR #3756 puts each pool's own
settings in the repo, and makes the script upgrade all three nodes without taking the gateway pool
offline.

## Acceptance criteria
1. `pool1.values.yaml` and `pool2.values.yaml` hold no secrets. Applied with
   `--reuse-values -f sidecars.values.yaml -f poolN.values.yaml`, a server dry run against each live pool
   changes only what main already pins for new1: five sidecar images and the `ghcr-pull-curtismu7` pull
   secret. Each pool keeps its landing page off and its own size.
2. `se-gateways.sh upgrade` (no flag) renders every running node and checks that every sidecar is in
   the render. It changes nothing in the cluster: no upgrade, and no command to the LB.
3. `upgrade --apply` checks all of these before its first change, and stops untouched if any fails:
   - every render;
   - Helm 4;
   - every Secret the sidecars need, in each node's namespace;
   - every node it will upgrade is exactly `UP` in every `mcpgw-lb` pod, and as many LB pods are running
     as the Deployment wants (a pod still starting would come up from the config, without the park);
   - at least one pool node is running.
4. Then, one node at a time (pool2, pool1, new1 last):
   - check the others are exactly `UP`;
   - park the node in both LB pods;
   - upgrade it with `--wait`;
   - `state ready` + `health up`;
   - let 25 s of real health checks run;
   - require exactly `UP` in both pods.
5. new1 is upgraded first with `loadBalancer.ownParked=true` and no rollback, then again without it once
   its pod is Ready, so LB pods that roll during its restart never route to it. Ready is the Kubernetes
   probe, not the LB's check: a Ready but failing new1 can get clients for about 20 s (2 checks) before
   the wait fails and it is parked again.
6. The LB node names in the script match `gateway1-lb.values.yaml`.

## Unhappy paths
- A pool is not installed, or is scaled to 0: it is skipped with a `SKIP` line and never scaled back up.
  Gateway 3 at 0 is reported the same way.
- No pool node is running: `--apply` refuses, because parking new1 would leave no node.
- A helm or kubectl error while reading a node's state stops the run. It is never read as "skip" or
  "running".
- A Secret is missing in one namespace: the run stops before any change and names the Secret.
- A node is parked (`MAINT`), DOWN or `UP 1/2` before the run: it stops before any change. Unpark the
  node, or scale it to 0.
- A node drops out mid-run: the next park is refused. A node the run never touched is not parked.
- A node's upgrade fails, or it never comes back steadily `UP`: the run stops, names the nodes done,
  waits for any LB roll, and parks that node again if the run had parked it.
- new1's config-parked upgrade fails: there is no rollback, so it stays parked in the config. If its
  second upgrade fails, the rollback goes to the parked revision.
- new1 fails after its second upgrade (not steadily `UP`): the run upgrades it once more with
  `ownParked=true`, so the park survives an LB pod restart, then parks it at runtime too. A later
  `se-gateways.sh upgrade` restores the config.
- Fewer LB pods running than the Deployment wants: the park and every `UP` check refuse.
- One `kubectl exec` into an LB pod fails while waiting for `UP`: it is retried and does not end the run.
- Helm 3: refused before any change.

## Out of scope
Running `--apply` (owner's go), image upgrades of the gateway binary (doc E.2), installing a new node, and
the inspector fail-closed setting. Gateway 3's size: `gateway3.values.yaml` sets no `resources`, so it gets
new1's 2 CPU / 4Gi, which is what the live Deployment (scaled to 0) already has; changing it is a separate
decision.

## Protected / must not break
The 2026-09-07 rule that a render missing a sidecar never upgrades. `secrets` never overwrites without
`--force` and never prints a value. new1's LB config (`gateway1-lb.values.yaml`) is restored by its second
upgrade.

## Verification (evidence)
- Criterion 1: `--dry-run=server` diffed against `helm get manifest` for each pool (Secrets excluded).
  The only differences were the five images and the pull secret. Both namespaces have both pull secrets.
- Criterion 2: the real `scripts/se-gateways.sh upgrade` printed `OK` for pool2, pool1 and new1 (7
  sidecars each) and `WARNING skipped: gateway3`. Release revisions were unchanged (pool1 19, pool2 12,
  new1 117).
- Criteria 3 to 6 and the unhappy paths: `bash scripts/test-se-gateways.sh` passes 80 checks with stub
  helm and kubectl, and shellcheck is clean.
  - Each guard was removed in turn, and the suite failed every time: render-first, park, wait for UP,
    exact UP, retry on exec, the LB pod count, new1's config re-park, the others check, re-park only what was parked, no rollback on new1's parked
    upgrade, the Helm 4 check, the Secret check, the node-name sync, and the treatment of an API error
    as a skip.
  - The script's LB helpers, run read-only against the live LB, read all three nodes as `UP`.
- Reviews: `/code-review high`, five rounds. Every important finding was fixed, with a test.
- Go-ahead: the owner, in the conversation, before any `--apply`.
