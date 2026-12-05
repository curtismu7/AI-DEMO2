#!/usr/bin/env bash
# se-gateways.sh — keep the two Agent Privilege nodes on the same sidecar list.
#
# Gateway 1 (release agentless-mcpgw, ping-devops-curtismuir) and gateway 2 (release
# agentless-mcpgw2, ping-devops-cmuir) are two nodes of ONE mesh cluster, and a sidecar
# app's backend is `localhost` in whichever pod takes the call. So both releases need
# the same sidecars (sidecars.values.yaml) and the sidecars' secrets in both namespaces.
# See privilege/GATEWAY-LOAD-BALANCER.md section 00.
#
# Usage:
#   scripts/se-gateways.sh secrets [--force]    copy sidecar secrets gateway 1 ns -> gateway 2 ns
#   scripts/se-gateways.sh upgrade [--apply]    render-check both releases; --apply upgrades them
#   scripts/se-gateways.sh status               release revisions and pod readiness
#
# Without --apply, `upgrade` only runs `helm upgrade --dry-run` and checks the render.
# `secrets` never overwrites an existing secret unless --force, and never prints a value.
# Env: SE_KUBE_CONTEXT (default us), GW1_NS, GW2_NS, GW1_RELEASE, GW2_RELEASE, GW3_RELEASE.
# A third node (release agentless-mcpgw3 in gateway 1's namespace, gateway3.values.yaml) is
# upgraded and reported too once it is installed; before that it is simply absent.
# Gateway 2 was uninstalled 2026-12-05; like gateway 3 it is upgraded and reported only while
# its release exists. `secrets` still copies into GW2_NS, where pool1's sidecars read them.

set -euo pipefail

BASEDIR="$(cd "$(dirname "$0")/.." && pwd)"
AG="$BASEDIR/pingone-privgateway-helm-main/agentless"
CHART="$AG/agentless-mcpgw"   # the source dir, never the .tgz: the packaged chart goes stale
CTX="${SE_KUBE_CONTEXT:-us}"
GW1_NS="${GW1_NS:-ping-devops-curtismuir}"; GW1_REL="${GW1_RELEASE:-agentless-mcpgw}"
GW2_NS="${GW2_NS:-ping-devops-cmuir}";      GW2_REL="${GW2_RELEASE:-agentless-mcpgw2}"
# Gateway 3 shares gateway 1's namespace (chart nameOverride); it is handled only if installed.
GW3_REL="${GW3_RELEASE:-agentless-mcpgw3}"
# Present AND running: an upgrade would scale a Deployment someone set to 0 back up to 1.
gw3_installed() {
  helm --kube-context "$CTX" -n "$GW1_NS" status "$GW3_REL" >/dev/null 2>&1 || return 1
  [[ "$(kubectl --context "$CTX" -n "$GW1_NS" get deploy "$GW3_REL" -o jsonpath='{.spec.replicas}' 2>/dev/null)" != 0 ]]
}
# Gateway 2 is handled only while its release exists (uninstalled 2026-12-05).
gw2_installed() { helm --kube-context "$CTX" -n "$GW2_NS" status "$GW2_REL" >/dev/null 2>&1; }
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
    if [[ $force -eq 0 ]] && kubectl --context "$CTX" -n "$GW2_NS" get secret "$s" >/dev/null 2>&1; then
      echo "kept     $s (already in $GW2_NS)"; continue
    fi
    # Strip server-set metadata so the object applies cleanly in the other namespace.
    kubectl --context "$CTX" -n "$GW1_NS" get secret "$s" -o json \
      | python3 -c 'import json,sys; o=json.load(sys.stdin); m=o["metadata"]; o["metadata"]={"name":m["name"],"namespace":sys.argv[1]}; print(json.dumps(o))' "$GW2_NS" \
      | kubectl --context "$CTX" apply -f - >/dev/null
    echo "copied   $s -> $GW2_NS"; n=$((n+1))
  done
  # A gateway reads these at pod start, so copying alone does not reach a running pod.
  [[ $n -gt 0 ]] && echo "Copied $n. Run '$0 upgrade --apply' (or restart gateway 2) so its pod picks them up."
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
  # The extra nodes first: they are not carrying the apps while they restart.
  if gw3_installed; then upgrade_one "$GW1_NS" "$GW3_REL" -f "$AG/gateway3.values.yaml"; fi
  # No landingPage override: gateway 2 serves its own home page (sidecars.values.yaml enables it).
  if gw2_installed; then upgrade_one "$GW2_NS" "$GW2_REL" -f "$AG/gateway2-mesh.values.yaml"; fi
  upgrade_one "$GW1_NS" "$GW1_REL" -f "$AG/gateway1-lb.values.yaml"
  [[ $APPLY -eq 1 ]] || echo "Dry run only. Re-run with --apply to upgrade."
}

cmd_status() {
  local ns rel app pair
  local pairs=("$GW1_NS $GW1_REL agentless-mcpgw")
  if gw2_installed; then pairs+=("$GW2_NS $GW2_REL agentless-mcpgw"); fi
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
  *) sed -n 2,19p "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
