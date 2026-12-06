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
# --apply restarts one node at a time (the Deployments use Recreate) and waits for each, so two of the
# three keep serving; the load balancer holds a restarted node out for about 10 minutes unless it is
# promoted with `health up` (doc section E.3). A node scaled to 0 is skipped, never scaled back up.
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
# running <ns> <release>: present AND running. An upgrade would scale a Deployment someone set to 0
# back up to 1 (the overlays say replicaCount: 1).
running() {
  helm --kube-context "$CTX" -n "$1" status "$2" >/dev/null 2>&1 || return 1
  [[ "$(kubectl --context "$CTX" -n "$1" get deploy "$2" -o jsonpath='{.spec.replicas}' 2>/dev/null)" != 0 ]]
}
gw3_installed() { running "$GW1_NS" "$GW3_REL"; }
SECRETS=(brave-secrets banking-rest-secrets pingone-mcp-secrets mcp-grafana-secrets ghcr-pull-secret ghcr-pull-curtismu7)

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

# upgrade_one <ns> <release> <extra helm args...>: dry-run, check the render, optionally apply.
upgrade_one() {
  local ns="$1" rel="$2"; shift 2
  local args=(upgrade "$rel" "$CHART" --kube-context "$CTX" -n "$ns" --reuse-values
              -f "$AG/sidecars.values.yaml" "$@")
  local render name missing=()
  render="$(helm "${args[@]}" --dry-run 2>&1)" || { echo "$render" >&2; echo "FAIL $rel: dry-run errored" >&2; return 1; }
  # `helm get values` reports values a stale template never consumed; only the render is proof.
  while read -r name; do
    grep -q "name: $name\$" <<<"$render" || missing+=("$name")
  done < <(sidecar_names)
  if [[ ${#missing[@]} -gt 0 ]]; then
    echo "FAIL $rel: render is missing sidecar(s): ${missing[*]} — upgrading would drop them" >&2
    return 1
  fi
  echo "OK   $rel ($ns): render contains all $(sidecar_names | wc -l | tr -d ' ') sidecars"
  # --wait: a node that does not come up stops the run before the next one restarts.
  if [[ "$APPLY" == 1 ]]; then helm "${args[@]}" --wait --timeout 10m; fi
}

cmd_upgrade() {
  APPLY=0; [[ "${1:-}" == "--apply" ]] && APPLY=1
  # Every render is checked before anything is applied, so one broken overlay stops the run untouched.
  local nodes=() pair name node ns rel overlay saved
  if gw3_installed; then nodes+=("$GW1_NS $GW3_REL gateway3.values.yaml"); fi
  for pair in "$POOL2_NS pool2" "$POOL1_NS pool1"; do
    read -r ns name <<<"$pair"
    if running "$ns" "$POOL_REL"; then nodes+=("$ns $POOL_REL $name.values.yaml")
    else echo "SKIP $name ($POOL_REL in $ns): not installed or scaled to 0"; fi
  done
  # new1 last: its release also owns the load balancer, so the other nodes are back before it restarts.
  nodes+=("$GW1_NS $GW1_REL gateway1-lb.values.yaml")
  saved="$APPLY"; APPLY=0
  for node in "${nodes[@]}"; do read -r ns rel overlay <<<"$node"; upgrade_one "$ns" "$rel" -f "$AG/$overlay"; done
  APPLY="$saved"
  if [[ $APPLY -eq 1 ]]; then
    for node in "${nodes[@]}"; do read -r ns rel overlay <<<"$node"; upgrade_one "$ns" "$rel" -f "$AG/$overlay"; done
  fi
  [[ $APPLY -eq 1 ]] || echo "Dry run only. Re-run with --apply to upgrade."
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
