#!/usr/bin/env bash
# se-gateways.sh — upgrade every gateway node with the one sidecar list, and copy the sidecar secrets.
#
# Three nodes run the same sidecar MCP servers (sidecars.values.yaml), each with its own overlay:
#   new1  release agentless-mcpgw         ns ping-devops-curtismuir  gateway1-lb.values.yaml (also the LB)
#   pool1 release agentless-mcpgw-pingid  ns ping-devops-cmuir       pool1.values.yaml
#   pool2 release agentless-mcpgw-pingid  ns ping-devops-curtismuir  pool2.values.yaml
# pool1 reads the sidecar secrets in ping-devops-cmuir, so `secrets` copies them there.
# Gateway 2 (release agentless-mcpgw2, ping-devops-cmuir) was uninstalled 2026-12-05.
# See privilege/GATEWAY-LOAD-BALANCER.md sections A and E.
#
# Usage:
#   scripts/se-gateways.sh secrets [--force]    copy sidecar secrets gateway 1 ns -> SECRETS_NS
#   scripts/se-gateways.sh upgrade [--apply]    render-check every node; --apply upgrades them in turn
#   scripts/se-gateways.sh status               release revisions and pod readiness
#
# Without --apply, `upgrade` only runs `helm upgrade --dry-run` and checks the render.
# `secrets` never overwrites an existing secret unless --force, and never prints a value.
# --apply needs Helm 4. Before any change it checks every node's render, that every Secret the sidecars
# need exists in each node's namespace, and that every node it will upgrade is UP in every mcpgw-lb pod
# (a parked or DOWN node stops the run: unpark it, or scale it to 0 to skip it), with at least one pool
# node among them so new1 is never the only one serving. Then, one node at a time (new1 last): check the
# others are still UP, park the node in every LB pod, `helm upgrade --wait --rollback-on-failure` (the
# Deployments use Recreate), mark it ready and `health up`, let 25 s of real LB health checks run, and
# require exactly UP in every LB pod. new1's release owns the LB, whose pods roll on a config change and
# forget a runtime park, so new1 is first upgraded with loadBalancer.ownParked=true (no rollback: a
# failure leaves it parked in the config) and then again without it once healthy. If a step fails the
# run stops, waits for any LB roll, parks the node again if the run had parked it, and says which nodes
# are done. A pool node or
# gateway 3 that is not installed or is scaled to 0 is skipped and never scaled back up; any other helm
# or kubectl error stops the run.
# Env: SE_KUBE_CONTEXT (default us), GW1_NS, SECRETS_NS (GW2_NS still accepted), GW1_RELEASE,
# GW3_RELEASE, POOL_RELEASE, POOL1_NS, POOL2_NS. Another node (release agentless-mcpgw3 in gateway 1's
# namespace, gateway3.values.yaml) is upgraded and reported too once it is installed.

set -euo pipefail

BASEDIR="$(cd "$(dirname "$0")/.." && pwd)"
AG="$BASEDIR/pingone-privgateway-helm-main/agentless"
CHART="$AG/agentless-mcpgw"   # the source dir, never the .tgz: the packaged chart goes stale
CTX="${SE_KUBE_CONTEXT:-us}"
GW1_NS="${GW1_NS:-ping-devops-curtismuir}"; GW1_REL="${GW1_RELEASE:-agentless-mcpgw}"
POOL1_NS="${POOL1_NS:-ping-devops-cmuir}"; POOL2_NS="${POOL2_NS:-ping-devops-curtismuir}"
# `secrets` copies gateway 1's sidecar secrets to pool1's namespace (pool2 shares gateway 1's).
SECRETS_NS="${SECRETS_NS:-${GW2_NS:-$POOL1_NS}}"
# Gateway 3 shares gateway 1's namespace (chart nameOverride); it is handled only if installed.
GW3_REL="${GW3_RELEASE:-agentless-mcpgw3}"
POOL_REL="${POOL_RELEASE:-agentless-mcpgw-pingid}"
# node_state <ns> <release>: prints running, absent (no such release) or zero (scaled to 0). Any other
# helm or kubectl error returns non-zero, so a flaky API call never passes for "skip" or "running"
# (an upgrade would scale a Deployment someone set to 0 back up: the overlays say replicaCount: 1).
node_state() {
  local out r
  if ! out="$(helm --kube-context "$CTX" -n "$1" status "$2" 2>&1)"; then
    if grep -q 'release: not found' <<<"$out"; then echo absent; return 0; fi
    echo "FAIL helm status $2 in $1: $(head -1 <<<"$out")" >&2; return 1
  fi
  if ! r="$(kubectl --context "$CTX" -n "$1" get deploy "$2" -o jsonpath='{.spec.replicas}')"; then
    echo "FAIL kubectl get deploy $2 in $1" >&2; return 1
  fi
  if [[ "$r" == 0 ]]; then echo zero
  elif [[ "$r" =~ ^[1-9][0-9]*$ ]]; then echo running
  else echo "FAIL deploy $2 in $1 reports replicas '$r'" >&2; return 1; fi
}
gw3_installed() { local st; st="$(node_state "$GW1_NS" "$GW3_REL" 2>/dev/null)" && [[ "$st" == running ]]; }
SECRETS=(brave-secrets banking-rest-secrets pingone-mcp-secrets mcp-grafana-secrets ghcr-pull-secret ghcr-pull-curtismu7)
# Every Secret a node's pod needs from sidecars.values.yaml (the sidecars, pull secrets and Redis). `secrets`
# copies the first six; privilege-redis-url is created per namespace (doc section D).
REQUIRED_SECRETS=("${SECRETS[@]}" privilege-redis-url)

# The load balancer (rendered by new1's release) and its runtime API on 127.0.0.1:9999 in each pod.
LB_DEPLOY="mcpgw-lb"
lb_pods() {  # every LB pod, running and not terminating; fails unless there are as many as the Deployment
  # wants, so a park or an UP check never quietly covers only some of them (a missing pod would start from
  # the config, without the runtime park)
  local want have
  want="$(kubectl --context "$CTX" -n "$GW1_NS" get "deploy/$LB_DEPLOY" -o jsonpath='{.spec.replicas}')" || return 1
  have="$(lb_running_pods)" || return 1
  [[ "$want" =~ ^[1-9][0-9]*$ && "$(wc -w <<<"$have" | tr -d ' ')" == "$want" ]] \
    || { echo "FAIL $LB_DEPLOY has $(wc -w <<<"$have" | tr -d ' ') running pod(s), wants ${want:-?}" >&2; return 1; }
  echo "$have"
}
lb_running_pods() {
  kubectl --context "$CTX" -n "$GW1_NS" get pods -l "app=$LB_DEPLOY" -o json | python3 -c '
import json, sys
for p in json.load(sys.stdin)["items"]:
    if p["status"].get("phase") == "Running" and not p["metadata"].get("deletionTimestamp"):
        print(p["metadata"]["name"])'
}
lb_cmd() {  # lb_cmd <pod> <runtime command>: prints the reply
  kubectl --context "$CTX" -n "$GW1_NS" exec "$1" -c haproxy -- sh -c "echo '$2' | nc 127.0.0.1 9999"
}
lb_node_status() {  # lb_node_status <pod> <node>: e.g. UP, DOWN, MAINT
  lb_cmd "$1" "show stat" | awk -F, -v n="$2" '$1=="gateways" && $2==n {print $18}'
}
lb_set() {  # lb_set <node> <runtime command...> in every LB pod; any reply is an error
  local node="$1" pod reply c pods; shift
  pods="$(lb_pods)" || return 1
  [[ -n "$pods" ]] || { echo "FAIL no running $LB_DEPLOY pod" >&2; return 1; }
  for pod in $pods; do
    for c in "$@"; do
      reply="$(lb_cmd "$pod" "set server gateways/$node $c")" || { echo "FAIL $pod: '$c' for $node" >&2; return 1; }
      reply="$(tr -d '[:space:]' <<<"$reply")"
      [[ -z "$reply" ]] || { echo "FAIL $pod: '$c' for $node: $reply" >&2; return 1; }
    done
  done
}
# The load balancer's three nodes (gateway1-lb.values.yaml: ownName and peers).
LB_NODES=(mcpgw-ct-new1 mcpgw-cm-pool1 mcpgw-ct-pool2)
SKIPPED_LB=" "; PARKED_BY_RUN=0; NEW1_CONFIG_UNPARKED=0
lb_all_up() {  # lb_all_up [except-node]: every node not skipped (and not the exception) is UP in every LB pod
  local except="${1:-}" pod pods n st
  pods="$(lb_pods)" || { echo "FAIL could not list $LB_DEPLOY pods" >&2; return 1; }
  [[ -n "$pods" ]] || { echo "FAIL no running $LB_DEPLOY pod" >&2; return 1; }
  for pod in $pods; do
    for n in "${LB_NODES[@]}"; do
      [[ "$n" == "$except" || "$SKIPPED_LB" == *" $n "* ]] && continue
      st="$(lb_node_status "$pod" "$n")" || { echo "FAIL $pod: could not read $n" >&2; return 1; }
      # Exactly UP: "UP 1/2" is a node that already failed a check on its way DOWN.
      [[ "$st" == UP ]] || { echo "FAIL $pod: $n is '${st:-unknown}'${except:+; not parking $except}" >&2; return 1; }
    done
  done
}
lb_wait_up() {  # lb_wait_up <node>: after `health up` forced it UP, let real checks run, then require
  # exactly UP in every LB pod. The LB checks every 10 s and marks a node DOWN after 2 failures (maxFails),
  # so a broken node shows "UP 1/2" or DOWN within LB_SETTLE (25 s). A failed list or exec is "not yet".
  local node="$1" pod pods st ok
  sleep "${LB_SETTLE:-25}"
  for _ in $(seq 1 "${LB_WAIT_TRIES:-12}"); do
    ok=1
    if pods="$(lb_pods)" && [[ -n "$pods" ]]; then
      for pod in $pods; do
        st="$(lb_node_status "$pod" "$node")" || st=""
        [[ "$st" == UP ]] || ok=0
      done
    else ok=0; fi
    [[ $ok -eq 1 ]] && return 0
    sleep "${LB_WAIT_SLEEP:-5}"
  done
  echo "FAIL $node is not steadily UP in every $LB_DEPLOY pod after its health checks ran" >&2; return 1
}

# Sidecar containers the render must contain: read from the values file, so adding one
# there needs no edit here.
sidecar_names() { awk '/^extraContainers:/{on=1; next} on && /^  - name: /{print $3}' "$AG/sidecars.values.yaml"; }

cmd_secrets() {
  local force=0 s n=0 skipped=0
  [[ "${1:-}" == "--force" ]] && force=1
  for s in "${SECRETS[@]}"; do
    if ! kubectl --context "$CTX" -n "$GW1_NS" get secret "$s" >/dev/null 2>&1; then
      echo "MISSING in $GW1_NS: $s (nothing to copy)" >&2; skipped=$((skipped+1)); continue
    fi
    if [[ $force -eq 0 ]] && kubectl --context "$CTX" -n "$SECRETS_NS" get secret "$s" >/dev/null 2>&1; then
      echo "kept     $s (already in $SECRETS_NS)"; continue
    fi
    # Strip server-set metadata so the object applies cleanly in the other namespace.
    kubectl --context "$CTX" -n "$GW1_NS" get secret "$s" -o json \
      | python3 -c 'import json,sys; o=json.load(sys.stdin); m=o["metadata"]; o["metadata"]={"name":m["name"],"namespace":sys.argv[1]}; print(json.dumps(o))' "$SECRETS_NS" \
      | kubectl --context "$CTX" apply -f - >/dev/null
    echo "copied   $s -> $SECRETS_NS"; n=$((n+1))
  done
  # A gateway reads these at pod start, so copying alone does not reach a running pod.
  [[ $n -gt 0 ]] && echo "Copied $n. Restart the pool gateway in $SECRETS_NS so its pod picks them up."
  [[ $skipped -eq 0 ]] || { echo "$skipped secret(s) missing in $GW1_NS" >&2; return 1; }
}

# check_one <ns> <release> <overlay>: dry-run and check the render has every sidecar.
check_one() {
  local ns="$1" rel="$2" overlay="$3" render name missing=()
  render="$(helm upgrade "$rel" "$CHART" --kube-context "$CTX" -n "$ns" --reuse-values \
      -f "$AG/sidecars.values.yaml" -f "$AG/$overlay" --dry-run 2>&1)" \
    || { echo "$render" >&2; echo "FAIL $rel ($ns): dry-run errored" >&2; return 1; }
  # `helm get values` reports values a stale template never consumed; only the render is proof.
  while read -r name; do
    grep -q "name: $name\$" <<<"$render" || missing+=("$name")
  done < <(sidecar_names)
  if [[ ${#missing[@]} -gt 0 ]]; then
    echo "FAIL $rel ($ns): render is missing sidecar(s): ${missing[*]} — upgrading would drop them" >&2
    return 1
  fi
  echo "OK   $rel ($ns): render contains all $(sidecar_names | wc -l | tr -d ' ') sidecars"
}

# check_secrets <ns>: every Secret a node needs exists there (names only, never values).
check_secrets() {
  local have s missing=()
  have="$(kubectl --context "$CTX" -n "$1" get secret --ignore-not-found -o name "${REQUIRED_SECRETS[@]}")" \
    || { echo "FAIL could not list secrets in $1" >&2; return 1; }
  for s in "${REQUIRED_SECRETS[@]}"; do grep -qx "secret/$s" <<<"$have" || missing+=("$s"); done
  if [[ ${#missing[@]} -gt 0 ]]; then
    echo "FAIL $1 lacks secret(s): ${missing[*]} (run \`$0 secrets\`; privilege-redis-url: doc section D)" >&2
    return 1
  fi
  echo "OK   $1: all ${#REQUIRED_SECRETS[@]} secrets the sidecars need are there"
}

helm_up() {  # helm_up <ns> <release> <overlay> [extra args]: the real upgrade, rolled back on failure
  local ns="$1" rel="$2" overlay="$3"; shift 3
  helm upgrade "$rel" "$CHART" --kube-context "$CTX" -n "$ns" --reuse-values \
    -f "$AG/sidecars.values.yaml" -f "$AG/$overlay" "$@" --wait --timeout 10m
}
lb_rolled() { kubectl --context "$CTX" -n "$GW1_NS" rollout status "deploy/$LB_DEPLOY" --timeout=5m; }

# apply_one <ns> <release> <overlay> <lb node or ->: park, upgrade, unpark, wait for UP. Errors are
# checked one by one: this runs inside an `if`, where `set -e` does not apply.
apply_one() {
  local ns="$1" rel="$2" overlay="$3" node="$4"
  PARKED_BY_RUN=0
  if [[ "$node" != - ]]; then
    lb_all_up "$node" || return 1
    PARKED_BY_RUN=1   # from here on a failure must park it again (set before: a partial park counts)
    lb_set "$node" "state maint" || return 1; echo "     parked $node"
  fi
  if [[ "$rel" == "$GW1_REL" && "$ns" == "$GW1_NS" ]]; then
    # The LB pods may roll in this upgrade, and new pods would route to new1 while it restarts: park it in
    # the config too, then restore the config (a second LB roll) once new1's pod is Ready. Ready is the
    # Kubernetes probe, not the LB's check: if new1 is Ready but failing, the new LB pods can send it
    # clients for up to about 20 s (2 checks) before the wait below fails and new1 is parked again.
    # No rollback on this first one: rolling back would restore a config without the park and route to
    # new1 while it is down. A failure leaves new1 parked in the config. The second one rolls back to this
    # parked revision, which is also safe.
    helm_up "$ns" "$rel" "$overlay" --set loadBalancer.ownParked=true || return 1
    lb_rolled || return 1
    helm_up "$ns" "$rel" "$overlay" --rollback-on-failure || return 1
    NEW1_CONFIG_UNPARKED=1   # from here a failure must park new1 in the config again (repark)
    lb_rolled || return 1
  else
    helm_up "$ns" "$rel" "$overlay" --rollback-on-failure || return 1
  fi
  [[ "$node" != - ]] || return 0
  lb_set "$node" "state ready" "health up" || return 1
  lb_wait_up "$node" || return 1
  echo "     $node is UP in every $LB_DEPLOY pod"
}

# repark <node>: after a failure, wait for any LB roll (a Helm rollback of new1 rolls it and drops a
# runtime park), then park the node again. Says plainly whether that worked.
repark() {
  lb_rolled >/dev/null 2>&1 || true
  # new1 after its second upgrade: the config no longer parks it, and a runtime park is lost when an LB pod
  # restarts. Park it in the config again (an LB-only change: new1's own pod does not restart).
  if [[ "$1" == mcpgw-ct-new1 && "$NEW1_CONFIG_UNPARKED" -eq 1 ]]; then
    if helm_up "$GW1_NS" "$GW1_REL" gateway1-lb.values.yaml --set loadBalancer.ownParked=true && lb_rolled; then
      echo "mcpgw-ct-new1 is parked in the LB config again (loadBalancer.ownParked=true); a later" \
        "se-gateways.sh upgrade restores the config." >&2
    else
      echo "WARNING could not park mcpgw-ct-new1 in the LB config again; a runtime park follows, which an LB pod" \
        "restart undoes." >&2
    fi
  fi
  if lb_set "$1" "state maint"; then
    echo "$1 is parked in every $LB_DEPLOY pod. Once it is healthy, in each pod: set server gateways/$1" \
      "state ready, then health up (doc section E.3)." >&2
  else
    echo "WARNING could not park $1 again: check it in each $LB_DEPLOY pod now (doc sections E.3 and F)." >&2
  fi
}

cmd_upgrade() {
  local apply=0 nodes=() skipped=() done_nodes=() pair ns name node rel overlay lbn st pools_in=0
  [[ "${1:-}" == "--apply" ]] && apply=1
  # Gateway 3 is no load-balancer peer (parked and scaled to 0 since 2026-10), so it is never parked here.
  st="$(node_state "$GW1_NS" "$GW3_REL")"
  if [[ "$st" == running ]]; then nodes+=("$GW1_NS $GW3_REL gateway3.values.yaml -")
  elif [[ "$st" == zero ]]; then echo "SKIP gateway 3 ($GW3_REL in $GW1_NS): scaled to 0"; skipped+=("gateway3"); fi
  for pair in "$POOL2_NS pool2 mcpgw-ct-pool2" "$POOL1_NS pool1 mcpgw-cm-pool1"; do
    read -r ns name lbn <<<"$pair"
    st="$(node_state "$ns" "$POOL_REL")"
    if [[ "$st" == running ]]; then nodes+=("$ns $POOL_REL $name.values.yaml $lbn"); pools_in=$((pools_in+1))
    else
      echo "SKIP $name ($POOL_REL in $ns): $([[ $st == absent ]] && echo not installed || echo scaled to 0)"
      skipped+=("$name"); SKIPPED_LB+="$lbn "
    fi
  done
  # new1 last: its release also owns the load balancer.
  nodes+=("$GW1_NS $GW1_REL gateway1-lb.values.yaml mcpgw-ct-new1")

  # Every check before the first change, so one broken overlay or missing Secret stops the run untouched.
  for node in "${nodes[@]}"; do read -r ns rel overlay lbn <<<"$node"; check_one "$ns" "$rel" "$overlay"; done
  if [[ $apply -eq 0 ]]; then
    echo "Dry run only. Re-run with --apply to upgrade."
    [[ ${#skipped[@]} -eq 0 ]] || echo "WARNING skipped: ${skipped[*]}"
    return 0
  fi
  [[ "$(helm version --short 2>/dev/null)" =~ ^v([4-9]|[1-9][0-9]) ]] \
    || { echo "FAIL --apply needs Helm 4 or later (--rollback-on-failure); found $(helm version --short 2>&1)" >&2; return 1; }
  [[ $pools_in -ge 1 ]] || { echo "FAIL no pool node is running, so parking new1 would leave the LB with no node." \
    "Upgrade new1 by hand in a quiet window (doc section E.1)." >&2; return 1; }
  for ns in $(for node in "${nodes[@]}"; do echo "${node%% *}"; done | sort -u); do check_secrets "$ns"; done
  lb_all_up || { echo "FAIL every node must be UP in every $LB_DEPLOY pod before --apply: unpark it, or scale it" \
    "to 0 to skip it (doc section E.3)." >&2; return 1; }
  echo "OK   every node is UP in every $LB_DEPLOY pod"

  for node in "${nodes[@]}"; do
    read -r ns rel overlay lbn <<<"$node"
    echo "---- upgrading $rel ($ns)"
    if ! apply_one "$ns" "$rel" "$overlay" "$lbn"; then
      echo "STOPPED at $rel ($ns). Upgraded: ${done_nodes[*]:-none}." >&2
      # Only a node this run parked: re-parking one it never touched would take a serving node out.
      [[ "$lbn" == - || "$PARKED_BY_RUN" -ne 1 ]] || repark "$lbn"
      return 1
    fi
    done_nodes+=("$rel($ns)")
  done
  echo "Upgraded: ${done_nodes[*]}"
  [[ ${#skipped[@]} -eq 0 ]] || echo "WARNING skipped: ${skipped[*]}"
}

cmd_status() {
  local ns rel app pair
  local pairs=("$GW1_NS $GW1_REL agentless-mcpgw" "$POOL1_NS $POOL_REL agentless-mcpgw-pingid"
               "$POOL2_NS $POOL_REL agentless-mcpgw-pingid")
  if gw3_installed; then pairs+=("$GW1_NS $GW3_REL agentless-mcpgw3"); fi
  for pair in "${pairs[@]}"; do
    read -r ns rel app <<<"$pair"
    helm --kube-context "$CTX" -n "$ns" list -f "^${rel}\$" 2>&1 | tail -n +2 || true
    kubectl --context "$CTX" -n "$ns" get pods -l app="$app" --no-headers 2>&1 || true
  done
}

case "${1:-}" in
  secrets) shift; cmd_secrets "$@" ;;
  upgrade) shift; cmd_upgrade "$@" ;;
  status)  cmd_status ;;
  *) awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"; exit 1 ;;
esac
