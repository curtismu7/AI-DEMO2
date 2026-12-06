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
# --apply first checks every node's render, that every Secret the sidecars need exists in each node's
# namespace, and that both load-balancer pods answer. Then, one node at a time: park it in every
# mcpgw-lb pod, `helm upgrade --wait --rollback-on-failure` (the Deployments use Recreate), mark it
# ready and `health up`, and wait until every LB pod reports it UP before touching the next node; new1
# goes last. Two nodes keep serving throughout. If a step fails the run stops, says which nodes are
# done, and leaves the failed node parked. A pool node or gateway 3 that is not installed or is scaled
# to 0 is skipped and never scaled back up; any other helm or kubectl error stops the run.
# Env: SE_KUBE_CONTEXT (default us), GW1_NS, SECRETS_NS (GW2_NS still accepted), GW1_RELEASE,
# GW3_RELEASE, POOL_RELEASE, POOL1_NS, POOL2_NS. Another node (release agentless-mcpgw3 in gateway 1's
# namespace, gateway3.values.yaml) is upgraded and reported too once it is installed.

set -euo pipefail

BASEDIR="$(cd "$(dirname "$0")/.." && pwd)"
AG="$BASEDIR/pingone-privgateway-helm-main/agentless"
CHART="$AG/agentless-mcpgw"   # the source dir, never the .tgz: the packaged chart goes stale
CTX="${SE_KUBE_CONTEXT:-us}"
GW1_NS="${GW1_NS:-ping-devops-curtismuir}"; GW1_REL="${GW1_RELEASE:-agentless-mcpgw}"
SECRETS_NS="${SECRETS_NS:-${GW2_NS:-ping-devops-cmuir}}"
# Gateway 3 shares gateway 1's namespace (chart nameOverride); it is handled only if installed.
GW3_REL="${GW3_RELEASE:-agentless-mcpgw3}"
POOL_REL="${POOL_RELEASE:-agentless-mcpgw-pingid}"
POOL1_NS="${POOL1_NS:-ping-devops-cmuir}"; POOL2_NS="${POOL2_NS:-ping-devops-curtismuir}"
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
lb_pods() {  # running, not terminating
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
lb_wait_up() {  # lb_wait_up <node>: every LB pod reports it UP, within about 2 minutes
  local node="$1" pod pods st ok
  for _ in $(seq 1 "${LB_WAIT_TRIES:-24}"); do
    ok=1; pods="$(lb_pods)" || return 1
    for pod in $pods; do
      st="$(lb_node_status "$pod" "$node")" || return 1
      [[ "$st" == UP* ]] || ok=0
    done
    [[ -n "$pods" && $ok -eq 1 ]] && return 0
    sleep "${LB_WAIT_SLEEP:-5}"
  done
  echo "FAIL $node is not UP in every $LB_DEPLOY pod" >&2; return 1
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

# apply_one <ns> <release> <overlay> <lb node or ->: park, upgrade, unpark, wait for UP. Errors are
# checked one by one: this runs inside an `if`, where `set -e` does not apply.
apply_one() {
  local ns="$1" rel="$2" overlay="$3" node="$4"
  if [[ "$node" != - ]]; then lb_set "$node" "state maint" || return 1; echo "     parked $node"; fi
  helm upgrade "$rel" "$CHART" --kube-context "$CTX" -n "$ns" --reuse-values \
    -f "$AG/sidecars.values.yaml" -f "$AG/$overlay" --wait --timeout 10m --rollback-on-failure || return 1
  if [[ "$node" != - ]]; then
    # new1's release owns the load balancer: let its pods finish rolling before talking to them.
    if [[ "$rel" == "$GW1_REL" && "$ns" == "$GW1_NS" ]]; then
      kubectl --context "$CTX" -n "$GW1_NS" rollout status "deploy/$LB_DEPLOY" --timeout=5m || return 1
    fi
    lb_set "$node" "state ready" "health up" || return 1
    lb_wait_up "$node" || return 1
    echo "     $node is UP in every $LB_DEPLOY pod"
  fi
}

cmd_upgrade() {
  local apply=0 nodes=() skipped=() done_nodes=() pair ns name node rel overlay lbn st
  [[ "${1:-}" == "--apply" ]] && apply=1
  # Gateway 3 is no load-balancer peer (parked and scaled to 0 since 2026-10), so it is never parked here.
  st="$(node_state "$GW1_NS" "$GW3_REL")"
  if [[ "$st" == running ]]; then nodes+=("$GW1_NS $GW3_REL gateway3.values.yaml -"); fi
  for pair in "$POOL2_NS pool2 mcpgw-ct-pool2" "$POOL1_NS pool1 mcpgw-cm-pool1"; do
    read -r ns name lbn <<<"$pair"
    st="$(node_state "$ns" "$POOL_REL")"
    if [[ "$st" == running ]]; then nodes+=("$ns $POOL_REL $name.values.yaml $lbn")
    else echo "SKIP $name ($POOL_REL in $ns): $([[ $st == absent ]] && echo not installed || echo scaled to 0)"; skipped+=("$name"); fi
  done
  # new1 last: its release also owns the load balancer. It is always upgraded (it carries the LB).
  nodes+=("$GW1_NS $GW1_REL gateway1-lb.values.yaml mcpgw-ct-new1")

  # Every check before the first change, so one broken overlay or missing Secret stops the run untouched.
  for node in "${nodes[@]}"; do read -r ns rel overlay lbn <<<"$node"; check_one "$ns" "$rel" "$overlay"; done
  if [[ $apply -eq 0 ]]; then
    echo "Dry run only. Re-run with --apply to upgrade."
    [[ ${#skipped[@]} -eq 0 ]] || echo "WARNING skipped: ${skipped[*]}"
    return 0
  fi
  for ns in $(for node in "${nodes[@]}"; do echo "${node%% *}"; done | sort -u); do check_secrets "$ns"; done
  for node in "${nodes[@]}"; do
    read -r ns rel overlay lbn <<<"$node"
    if [[ "$lbn" != - ]]; then
      [[ -n "$(lb_pods)" ]] || { echo "FAIL no running $LB_DEPLOY pod" >&2; return 1; }
      for pod in $(lb_pods); do
        [[ -n "$(lb_node_status "$pod" "$lbn")" ]] || { echo "FAIL $pod does not know node $lbn" >&2; return 1; }
      done
    fi
  done
  echo "OK   every $LB_DEPLOY pod answers and knows each node"

  for node in "${nodes[@]}"; do
    read -r ns rel overlay lbn <<<"$node"
    echo "---- upgrading $rel ($ns)"
    if ! apply_one "$ns" "$rel" "$overlay" "$lbn"; then
      echo "STOPPED at $rel ($ns). Upgraded: ${done_nodes[*]:-none}." >&2
      [[ "$lbn" == - ]] || echo "$lbn may still be parked; once it is healthy, in each $LB_DEPLOY pod:" \
        "set server gateways/$lbn state ready, then health up (doc section E.3)." >&2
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
    helm --kube-context "$CTX" -n "$ns" list -f "^${rel}\$" 2>&1 | tail -n +2
    kubectl --context "$CTX" -n "$ns" get pods -l app="$app" --no-headers 2>&1 || true
  done
}

case "${1:-}" in
  secrets) shift; cmd_secrets "$@" ;;
  upgrade) shift; cmd_upgrade "$@" ;;
  status)  cmd_status ;;
  *) sed -n 2,25p "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
