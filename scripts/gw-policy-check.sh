#!/usr/bin/env bash
# gw-policy-check.sh — show the MCP policies each SE gateway node actually enforces for a door.
#
# Each gateway node keeps its own copy of the tenant's policy graph and serves it on
# http://localhost:8090/plasma/<tenant-id>. The console shows what the tenant has; this shows
# what each node received. Wrong here = the policy or the sync; right here = look at the token,
# claims or app mapping. Read-only. (Method from CJ Muir, 2026-12-07.)
#
# Usage:
#   scripts/gw-policy-check.sh <door> [<door> ...]     e.g. lab-banking-full lab-banking-limited
#
# Prints one line per policy rule for the door on each node:
#   {"policy":...,"issuedTo":[...],"claims":{...},"tools":[...]}
# Expect: -full lists ".*", -limited the 7 read-only tools, -blocked nothing.
# Exit 0 when every node answered and all nodes agree; 1 when nodes differ, a node failed,
# or a door is unknown on every node; 2 on usage.
#
# The dump holds tenant key material (TenantRootKey): it is kept in a private temp dir,
# never printed, and deleted on exit.
#
# Env: SE_KUBE_CONTEXT (default us), PRIVILEGE_TENANT_ID (default 5bfb4e12-...),
#      GW_NODES (space-separated <name>:<namespace>:<release>; the container has the release's name).

set -euo pipefail

[[ $# -ge 1 && "$1" != -h && "$1" != --help ]] || { sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
command -v jq >/dev/null || { echo "jq is required" >&2; exit 2; }

CTX="${SE_KUBE_CONTEXT:-us}"
TENANT="${PRIVILEGE_TENANT_ID:-5bfb4e12-8d71-4b81-8ef8-940b91728c05}"
# Same three nodes as scripts/se-gateways.sh.
read -r -a NODES <<<"${GW_NODES:-new1:ping-devops-curtismuir:agentless-mcpgw pool1:ping-devops-cmuir:agentless-mcpgw-pingid pool2:ping-devops-curtismuir:agentless-mcpgw-pingid}"

TMP="$(umask 077; mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# The rules of every policy whose MCP PolicyRule points at the door's app ref.
# shellcheck disable=SC2016  # $app and $refid are jq variables
FILTER='( .apprefs // {} | to_entries[] | select(.value.ObjectMeta.Name == $app) | .key ) as $refid
  | ( .pacPolicy | if type == "object" then [ .[] ] else . end )[] as $p
  | ( $p.Spec.ActionMap.MCP.PolicyRule // [] )[] | select(.ObjectRef.RefID == $refid)
  | {policy: $p.ObjectMeta.Name, issuedTo: [ $p.IssuedTo.ObjectRef[]? | .RefKind ],
     claims: ((.RequiredClaims.Map // {}) | with_entries(.value = (.value.Elems // []))),
     tools: ((.Capabilities.Map.tools.Elems) // [])}'

rc=0; ok_nodes=()
for spec in "${NODES[@]}"; do
  IFS=: read -r name ns rel <<<"$spec"
  if kubectl --context "$CTX" -n "$ns" exec "deploy/$rel" -c "$rel" -- \
       curl -sf -m15 "http://localhost:8090/plasma/$TENANT" >"$TMP/$name.json" 2>"$TMP/$name.err" \
     && jq -e 'type == "object"' "$TMP/$name.json" >/dev/null 2>&1; then
    ok_nodes+=("$name")
  else
    echo "FAIL $name ($ns/$rel): could not read the policy dump: $(head -c 300 "$TMP/$name.err")" >&2
    rc=1
  fi
done
[[ ${#ok_nodes[@]} -gt 0 ]] || exit 1

for door in "$@"; do
  echo "== $door"
  known=0
  for name in "${ok_nodes[@]}"; do
    if jq -e --arg app "$door" 'any(.apprefs // {} | .[]; .ObjectMeta.Name == $app)' "$TMP/$name.json" >/dev/null; then
      known=1
      jq -c --arg app "$door" "$FILTER" "$TMP/$name.json" | sort >"$TMP/$name.$door.out"
    else
      echo "(door not on this node)" >"$TMP/$name.$door.out"
    fi
  done
  [[ $known -eq 1 ]] || { echo "  unknown door on every node (check the name)"; rc=1; continue; }

  first="${ok_nodes[0]}"; same=1
  for name in "${ok_nodes[@]:1}"; do
    cmp -s "$TMP/$first.$door.out" "$TMP/$name.$door.out" || same=0
  done
  if [[ $same -eq 1 ]]; then
    echo "  all nodes agree (${ok_nodes[*]}):"
    if [[ -s "$TMP/$first.$door.out" ]]; then sed 's/^/  /' "$TMP/$first.$door.out"; else echo "  (no policy)"; fi
  else
    rc=1
    for name in "${ok_nodes[@]}"; do
      echo "  -- $name"
      if [[ -s "$TMP/$name.$door.out" ]]; then sed 's/^/  /' "$TMP/$name.$door.out"; else echo "  (no policy)"; fi
    done
    echo "  NODES DIFFER: a node has not synced, or holds a stale copy" >&2
  fi
done
exit "$rc"
