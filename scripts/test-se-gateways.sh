#!/bin/bash
# Runnable check for scripts/se-gateways.sh. Run: bash scripts/test-se-gateways.sh
# helm and kubectl are stubbed on PATH, so nothing here can reach a cluster; the
# assertions are about what WOULD have been called.

BASEDIR="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0
STUB="$(mktemp -d)"; LOG="$STUB/calls.log"; export LOG RENDER_DROP=""
trap 'rm -rf "$STUB"' EXIT

# helm stub: --dry-run prints every sidecar name except $RENDER_DROP (only for a call matching
# $RENDER_DROP_IF, when set) and is logged as "dryrun"; a real upgrade is logged. Pool releases count as
# installed unless $POOLS_ABSENT; $HELM_STATUS_ERR makes every status call fail with an API error.
cat > "$STUB/helm" <<'EOF'
#!/bin/bash
if [[ " $* " == *" status "* && -n "${HELM_STATUS_ERR:-}" ]]; then echo "Error: Kubernetes cluster unreachable"; exit 1; fi
if [[ "$1" == version ]]; then [ -n "${HELM3:-}" ] && echo v3.14.4 || echo v4.2.3+g43e8b7f; exit 0; fi
# HELM_FAIL_NEW1: new1's first (config-parked) upgrade fails, as a --wait timeout would.
if [[ -n "${HELM_FAIL_NEW1:-}" && " $* " == *" upgrade agentless-mcpgw "* && " $* " == *"ownParked=true"* && " $* " != *" --dry-run "* ]]; then
  echo "helm $*" >> "$LOG"; echo "Error: context deadline exceeded" >&2; exit 1; fi
case " $* " in
  *" --dry-run "*) echo "dryrun $*" >> "$LOG"; drop="${RENDER_DROP:-NONE}"
      if [ -n "${RENDER_DROP_IF:-}" ] && [[ " $* " != *"$RENDER_DROP_IF"* ]]; then drop=NONE; fi
      awk '/^extraContainers:/{on=1;next} on&&/^  - name: /{print $3}' \
      "$BASEDIR/pingone-privgateway-helm-main/agentless/sidecars.values.yaml" \
      | grep -v "^${drop}\$" | sed 's/^/- name: /' ;;
  *" status agentless-mcpgw3 "*) [ -n "${GW3_INSTALLED:-}" ] || { echo "Error: release: not found"; exit 1; } ;;
  *" status agentless-mcpgw-pingid "*) [ -z "${POOLS_ABSENT:-}" ] || { echo "Error: release: not found"; exit 1; } ;;
  *" status "*) exit 0 ;;
  *) echo "helm $*" >> "$LOG" ;;
esac
EOF
# kubectl stub: the source namespace has every secret but mcp-grafana-secrets; the
# destination already has brave-secrets. Two load-balancer pods know the three nodes, all UP.
# Knobs: POOL1_SCALED_0, GW3_ZERO, DEPLOY_ERR (get deploy fails), MISSING_SECRET=<ns>:<name> (absent from
# the pre-apply secret check), LB_EXEC_FAIL (exec into the LB fails), LB_STUCK_DOWN=<node> (DOWN once upgraded),
# LB_PARKED=<node> (MAINT, parked by an operator), LB_DOWN=<node> (DOWN from the start), LB_REPLICAS (how
# many pods the LB Deployment wants; 2 run), NEW1_DOWN_LATE (new1 DOWN after its second upgrade). A pool that is
# absent (POOLS_ABSENT) or at 0 (POOL1_SCALED_0) reads DOWN, as the real LB shows a peer with no pod.
cat > "$STUB/kubectl" <<'EOF'
#!/bin/bash
echo "kubectl $*" >> "$LOG"
case "$*" in
  *" apply "*) cat >/dev/null ;;
  *"get deploy/mcpgw-lb "*) echo "${LB_REPLICAS:-2}" ;;   # the LB Deployment wants 2 pods unless LB_REPLICAS
  *"get deploy "*) [ -n "${DEPLOY_ERR:-}" ] && exit 1
      [ -n "${POOL1_SCALED_0:-}" ] && [[ "$*" == *"-n ping-devops-cmuir "*"agentless-mcpgw-pingid"* ]] && { echo 0; exit 0; }
      [ -n "${GW3_ZERO:-}" ] && [[ "$*" == *"get deploy agentless-mcpgw3 "* ]] && { echo 0; exit 0; }
      echo 1 ;;
  *"get secret --ignore-not-found -o name "*)
      ns="$(sed -E 's/.* -n ([^ ]+) .*/\1/' <<<"$*")"
      for s in ${*#*-o name }; do [ "${MISSING_SECRET:-}" = "$ns:$s" ] || echo "secret/$s"; done ;;
  *"get pods -l app=mcpgw-lb"*) echo '{"items":[{"metadata":{"name":"lb-a"},"status":{"phase":"Running"}},{"metadata":{"name":"lb-b"},"status":{"phase":"Running"}},{"metadata":{"name":"lb-old","deletionTimestamp":"x"},"status":{"phase":"Running"}}]}' ;;
  *" rollout status "*) exit 0 ;;
  *" exec "*) [ -n "${LB_EXEC_FAIL:-}" ] && exit 1
      [[ "$*" == *"exec lb-old "* ]] && { echo "exec into a terminating pod" >&2; exit 1; }
      if [[ "$*" == *"show stat"* ]]; then
        for n in mcpgw-ct-new1 mcpgw-cm-pool1 mcpgw-ct-pool2; do
          st=UP; [ "${LB_DOWN:-}" = "$n" ] && st=DOWN
          # LB_STUCK_DOWN: UP until its upgrade has run, then never UP again
          [ "${LB_STUCK_DOWN:-}" = "$n" ] && grep -q '^helm upgrade' "$LOG" && st=DOWN
          [ "${LB_PARKED:-}" = "$n" ] && st=MAINT
          [ -n "${POOLS_ABSENT:-}" ] && [ "$n" != mcpgw-ct-new1 ] && st=DOWN
          [ -n "${POOL1_SCALED_0:-}" ] && [ "$n" = mcpgw-cm-pool1 ] && st=DOWN
          [ "${LB_FAILING:-}" = "$n" ] && st="UP 1/2"     # failed one check, on its way DOWN
          # NEW1_DOWN_LATE: new1 fails its checks only after its second (config-unparked) upgrade
          [ -n "${NEW1_DOWN_LATE:-}" ] && [ "$n" = mcpgw-ct-new1 ] \
            && grep '^helm upgrade agentless-mcpgw ' "$LOG" | grep -qv ownParked=true && st=DOWN
          # LB_FLAKY_EXEC: the first exec after an upgrade fails, as a just-rolled LB pod can
          if [ -n "${LB_FLAKY_EXEC:-}" ] && grep -q '^helm upgrade' "$LOG" && [ ! -e "$LOG.flaked" ]; then : > "$LOG.flaked"; exit 1; fi
          echo "gateways,$n,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,$st"
        done
      fi ;;
  *"-n ping-devops-curtismuir get secret mcp-grafana-secrets"*) exit 1 ;;
  *"-n ping-devops-curtismuir get secret"*"-o json"*) echo '{"metadata":{"name":"x","uid":"u"},"data":{}}' ;;
  *"-n ping-devops-cmuir get secret brave-secrets"*) exit 0 ;;
  *"-n ping-devops-cmuir get secret"*) exit 1 ;;
esac
EOF
chmod +x "$STUB/helm" "$STUB/kubectl"
export BASEDIR PATH="$STUB:$PATH"

check() { [ "$2" = "$3" ] || { echo "FAIL: $1 — expected '$2', got '$3'"; FAIL=1; }; }
upgrades() { grep -c '^helm upgrade' "$LOG"; }
export LB_WAIT_TRIES=2 LB_WAIT_SLEEP=0 LB_SETTLE=0

# 1. No --apply: render is checked, nothing is upgraded.
: > "$LOG"; "$BASEDIR/scripts/se-gateways.sh" upgrade >/dev/null 2>&1
check "dry run exits 0" 0 $?
check "dry run upgrades nothing" 0 "$(upgrades)"

# 2. --apply with a complete render upgrades the three nodes (gateway 2 was uninstalled 2026-12-05):
# pool2, pool1, then new1 last, each with sidecars.values.yaml and its own overlay.
: > "$LOG"; "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "--apply exits 0" 0 $?
check "--apply upgrades the three nodes (new1 twice)" 4 "$(upgrades)"
check "--apply never touches the uninstalled gateway 2" 0 "$(grep -c 'agentless-mcpgw2' "$LOG")"
check "each upgrade waits for its pods" 4 "$(grep -c '^helm upgrade .*--wait' "$LOG")"
check "every upgrade but new1's config-parked one rolls back on failure" "3 0" \
  "$(grep -c '^helm upgrade .*--rollback-on-failure' "$LOG") $(grep '^helm upgrade .*ownParked=true' "$LOG" | grep -c 'rollback-on-failure')"
check "new1: first upgrade parks it in the LB config, the second restores it" \
  "loadBalancer.ownParked=true,-," "$(grep '^helm upgrade agentless-mcpgw ' "$LOG" | awk '{ print (index($0, "--set loadBalancer.ownParked=true") ? "loadBalancer.ownParked=true" : "-") }' | tr '\n' ',')"
check "each render is checked once" 3 "$(grep -c '^dryrun' "$LOG")"
check "each node is parked in both LB pods" 6 "$(grep -c 'exec lb-[ab] .*state maint' "$LOG")"
check "each node is put back and promoted in both LB pods" 6 "$(grep -c 'exec lb-[ab] .*health up' "$LOG")"
check "a terminating LB pod is never used" 0 "$(grep -c 'exec lb-old' "$LOG")"
check "secrets checked in both namespaces" 2 "$(grep -c 'get secret --ignore-not-found -o name .*privilege-redis-url' "$LOG")"
order="$(grep -nE 'gateways/mcpgw-ct-pool2 state maint|^helm upgrade agentless-mcpgw-pingid .*pool2.values|gateways/mcpgw-ct-pool2 health up|gateways/mcpgw-cm-pool1 state maint' "$LOG" \
  | sed -E 's/.*(state maint|health up|^[0-9]+:helm upgrade).*/\1/; s/^[0-9]+://' | awk '!seen[$0]++' | tr '\n' ',')"
check "pool2: parked, upgraded, promoted, then pool1 parked" "state maint,helm upgrade,health up," "$order"
check "pool1 gets sidecars + its overlay in its namespace" 1 \
  "$(grep -c '^helm upgrade agentless-mcpgw-pingid .*-n ping-devops-cmuir .*sidecars.values.yaml.*pool1.values.yaml' "$LOG")"
check "pool2 gets sidecars + its overlay in its namespace" 1 \
  "$(grep -c '^helm upgrade agentless-mcpgw-pingid .*-n ping-devops-curtismuir .*sidecars.values.yaml.*pool2.values.yaml' "$LOG")"
check "new1 is upgraded last" "gateway1-lb.values.yaml" "$(grep '^helm upgrade' "$LOG" | tail -1 | grep -o 'gateway1-lb.values.yaml')"

# 2b. Gateway 3 (same namespace as gateway 1) is upgraded only once its release exists.
: > "$LOG"; GW3_INSTALLED=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "--apply with gateway 3 installed upgrades four nodes" 5 "$(upgrades)"
check "gateway 3 gets its own overlay" 1 "$(grep -c '^helm upgrade agentless-mcpgw3.*gateway3.values.yaml' "$LOG")"

# 2c. A pool that is not installed, or was scaled to 0, is skipped and never scaled back up; an API
# error is never taken for either.
: > "$LOG"; out="$(POOLS_ABSENT=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "absent pools are reported" 2 "$(grep -c '^SKIP pool' <<<"$out")"
check "no pool left: new1 is not upgraded (it would be the only node)" 0 "$(upgrades)"
check "no pool left: says to upgrade new1 by hand" 1 "$(grep -c 'no pool node is running' <<<"$out")"
: > "$LOG"; POOL1_SCALED_0=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "pool1 at 0 replicas is not upgraded" 0 "$(grep -c '^helm upgrade .*pool1.values.yaml' "$LOG")"
check "pool1 at 0 (DOWN in the LB): pool2 and new1 still are" 3 "$(upgrades)"
: > "$LOG"; HELM_STATUS_ERR=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "helm status error exits non-zero" 1 "$([ $? -ne 0 ] && echo 1 || echo 0)"
check "helm status error upgrades nothing" 0 "$(upgrades)"
: > "$LOG"; DEPLOY_ERR=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "replica read error exits non-zero" 1 "$([ $? -ne 0 ] && echo 1 || echo 0)"
check "replica read error upgrades nothing" 0 "$(upgrades)"

# 2e. Pre-apply checks: a Secret missing in one node's namespace, or an LB that cannot be reached,
# stops the run before any change.
: > "$LOG"; out="$(MISSING_SECRET=ping-devops-cmuir:privilege-redis-url "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "missing secret exits non-zero, upgrades nothing" "1 0" "$([ $? -ne 0 ] && echo 1 || echo 0) $(upgrades)"
check "missing secret is named" 1 "$(grep -c 'ping-devops-cmuir lacks secret(s): privilege-redis-url' <<<"$out")"
: > "$LOG"; LB_EXEC_FAIL=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "unreachable LB exits non-zero, upgrades nothing" "1 0" "$([ $? -ne 0 ] && echo 1 || echo 0) $(upgrades)"
: > "$LOG"; "$BASEDIR/scripts/se-gateways.sh" upgrade >/dev/null 2>&1
check "a dry run never touches the LB" 0 "$(grep -c ' exec ' "$LOG")"
: > "$LOG"; HELM3=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "Helm 3 stops before any change" "1 0 0" "$([ $? -ne 0 ] && echo 1 || echo 0) $(upgrades) $(grep -c 'state maint' "$LOG")"

# 2g. Before parking a node, another node is UP and none is unexpectedly DOWN.
: > "$LOG"; out="$(LB_DOWN=mcpgw-ct-new1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "a DOWN node stops the run before any park or upgrade" "1 0 0" "$([ $? -ne 0 ] && echo 1 || echo 0) $(upgrades) $(grep -c 'state maint' "$LOG")"
check "the DOWN node is named" 1 "$(grep -c "mcpgw-ct-new1 is 'DOWN'" <<<"$out")"

# 2g2. A node that drops out mid-run (here new1, after pool2's upgrade) stops the run before the next park.
: > "$LOG"; LB_STUCK_DOWN=mcpgw-ct-new1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "mid-run DOWN: exits non-zero after pool2 only, pool1 never parked" "1 1 0" \
  "$([ $? -ne 0 ] && echo 1 || echo 0) $(upgrades) $(grep -c 'gateways/mcpgw-cm-pool1 state maint' "$LOG")"

# 2g3. "UP 1/2" (failing its checks) is not UP; one failed exec while waiting is retried, not fatal.
: > "$LOG"; LB_FAILING=mcpgw-ct-new1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "a node at 'UP 1/2' stops the run before any change" "1 0" "$([ $? -ne 0 ] && echo 1 || echo 0) $(upgrades)"
: > "$LOG"; rm -f "$LOG.flaked"; LB_FLAKY_EXEC=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "a flaky exec while waiting for UP is retried" "0 4" "$? $(upgrades)"

# 2l. An LB pod that is not running yet (the Deployment wants more than run) would start from the config
# without a runtime park: stop before any change.
: > "$LOG"; out="$(LB_REPLICAS=3 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "LB short of pods stops the run before any park or upgrade" "1 0 0" \
  "$([ $? -ne 0 ] && echo 1 || echo 0) $(upgrades) $(grep -c 'state maint' "$LOG")"
check "the LB pod shortfall is named" 1 "$(grep -c 'mcpgw-lb has 2 running pod(s), wants 3' <<<"$out")"

# 2m. new1 fails after its second upgrade (its config no longer parks it): the run parks it in the config
# again, not only at runtime, which an LB pod restart would undo.
: > "$LOG"; out="$(NEW1_DOWN_LATE=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "late new1 failure exits non-zero" 1 "$([ $? -ne 0 ] && echo 1 || echo 0)"
check "late new1 failure: the last upgrade parks new1 in the config" 1 \
  "$(grep '^helm upgrade agentless-mcpgw ' "$LOG" | tail -1 | grep -c 'loadBalancer.ownParked=true')"
check "late new1 failure: three new1 upgrades (parked, restored, parked again)" 3 \
  "$(grep -c '^helm upgrade agentless-mcpgw ' "$LOG")"
check "late new1 failure: runtime park as well" "state maint" \
  "$(grep -E 'gateways/mcpgw-ct-new1 (state|health)' "$LOG" | tail -1 | grep -o 'state maint')"
check "late new1 failure: the config park is reported" 1 "$(grep -c 'parked in the LB config again' <<<"$out")"
: > "$LOG"; HELM_FAIL_NEW1=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "early new1 failure: no config re-park (its config still parks it)" 1 "$(grep -c '^helm upgrade agentless-mcpgw ' "$LOG")"

# 2k. The script's LB node names match gateway1-lb.values.yaml (ownName and peers), so a rename there
# cannot silently leave the script checking the wrong nodes.
LBV="$BASEDIR/pingone-privgateway-helm-main/agentless/gateway1-lb.values.yaml"
want="$( (awk '/^  ownName:/{print $2}' "$LBV"; awk '/^  peers:/{on=1;next} on&&/^  [a-zA-Z]/{on=0} on&&/^    - name:/{print $3}' "$LBV") | sort | tr '\n' ' ')"
have="$(sed -n 's/^LB_NODES=(\(.*\))$/\1/p' "$BASEDIR/scripts/se-gateways.sh" | tr ' ' '\n' | sort | tr '\n' ' ')"
check "LB_NODES matches gateway1-lb.values.yaml" "$want" "$have"
check "the pool names in cmd_upgrade are LB nodes" 2 "$(grep -oE '"\$POOL[12]_NS pool[12] (mcpgw-ct-pool2|mcpgw-cm-pool1)"' "$BASEDIR/scripts/se-gateways.sh" | wc -l | tr -d ' ')"

# 2h. A node an operator parked (MAINT) stops the run before any change: unpark it or scale it to 0.
: > "$LOG"; out="$(LB_PARKED=mcpgw-cm-pool1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "operator-parked node stops the run before any park or upgrade" "1 0 0" \
  "$([ $? -ne 0 ] && echo 1 || echo 0) $(upgrades) $(grep -c 'state maint' "$LOG")"
check "the parked node is named" 1 "$(grep -c "mcpgw-cm-pool1 is 'MAINT'" <<<"$out")"

# 2j. A failure after parking parks the node again (after any LB roll) and says so.
: > "$LOG"; out="$(LB_STUCK_DOWN=mcpgw-ct-pool2 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "stuck pool2 is parked again last" "state maint" "$(grep -E 'gateways/mcpgw-ct-pool2 (state|health)' "$LOG" | tail -1 | grep -o 'state maint')"
check "the re-park is reported" 1 "$(grep -c 'mcpgw-ct-pool2 is parked in every mcpgw-lb pod' <<<"$out")"
: > "$LOG"; out="$(HELM_FAIL_NEW1=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "new1 failure exits non-zero after pool2 and pool1" "1 3" "$([ $? -ne 0 ] && echo 1 || echo 0) $(upgrades)"
check "new1 failure: its config-parked upgrade had no rollback" 0 "$(grep '^helm upgrade .*ownParked=true' "$LOG" | grep -c 'rollback-on-failure')"
check "new1 failure: waits for the LB roll, then parks new1 again" 1 \
  "$(awk '/rollout status/{r=NR} /gateways\/mcpgw-ct-new1 state maint/{p=NR} END{print (p>r && r>0)?1:0}' "$LOG")"
check "new1 failure names the nodes done" 1 \
  "$(grep -c 'STOPPED at agentless-mcpgw (ping-devops-curtismuir). Upgraded: agentless-mcpgw-pingid(ping-devops-curtismuir) agentless-mcpgw-pingid(ping-devops-cmuir).' <<<"$out")"

# 2i. Gateway 3 scaled to 0 is reported as skipped; usage shows the Env lines.
out="$(GW3_INSTALLED=1 GW3_ZERO=1 "$BASEDIR/scripts/se-gateways.sh" upgrade 2>&1)"
check "gateway 3 at 0 is reported" 1 "$(grep -c '^SKIP gateway 3' <<<"$out")"
check "usage lists the env overrides" 1 "$("$BASEDIR/scripts/se-gateways.sh" 2>&1 | grep -c 'POOL_RELEASE, POOL1_NS, POOL2_NS')"

# 2f. A node that does not come back UP stops the run before the next node restarts.
: > "$LOG"; out="$(LB_STUCK_DOWN=mcpgw-ct-pool2 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "stuck node exits non-zero" 1 "$([ $? -ne 0 ] && echo 1 || echo 0)"
check "stuck node: only pool2 was upgraded" 1 "$(upgrades)"
check "stuck node: the stop is reported" 1 "$(grep -c 'STOPPED at agentless-mcpgw-pingid (ping-devops-curtismuir). Upgraded: none.' <<<"$out")"

# 2d. Every render is checked before the first upgrade: a broken render on new1 (the last node)
# must stop the run before pool2 and pool1 restart.
: > "$LOG"; RENDER_DROP=mcp-pingone RENDER_DROP_IF=gateway1-lb.values.yaml "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "broken new1 render exits non-zero" 1 "$([ $? -ne 0 ] && echo 1 || echo 0)"
check "broken new1 render upgrades no node" 0 "$(upgrades)"

# 3. A render that lost a sidecar aborts before any upgrade — the 2026-09-07 failure.
: > "$LOG"; RENDER_DROP=mcp-pingone "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "dropped sidecar exits non-zero" 1 "$([ $? -ne 0 ] && echo 1 || echo 0)"
check "dropped sidecar upgrades nothing" 0 "$(upgrades)"

# 4. secrets: copies missing ones, keeps existing, reports the one absent at the source.
: > "$LOG"; out="$("$BASEDIR/scripts/se-gateways.sh" secrets 2>&1)"; rc=$?
check "missing source secret exits non-zero" 1 "$([ $rc -ne 0 ] && echo 1 || echo 0)"
check "existing secret kept" 1 "$(grep -c '^kept     brave-secrets' <<<"$out")"
check "absent secret reported" 1 "$(grep -c 'MISSING in ping-devops-curtismuir: mcp-grafana-secrets' <<<"$out")"
check "banking secret copied" 1 "$(grep -c '^copied   banking-rest-secrets' <<<"$out")"

# 5. The private curtismu7 sidecar images need their own pull secret; without it a
# restart gets 403 and the pod never comes up (NYL, 2026-11-28).
VALUES="$BASEDIR/pingone-privgateway-helm-main/agentless/sidecars.values.yaml"
if grep -qE '^ +image: ghcr\.io/curtismu7/' "$VALUES"; then
  check "values list the curtismu7 pull secret" 1 \
    "$(awk '/^imagePullSecrets:/{on=1;next} /^[^ #]/{on=0} on && $0=="  - name: ghcr-pull-curtismu7"' "$VALUES" | wc -l | tr -d ' ')"
fi
check "values keep the rollback pull secret" 1 \
  "$(awk '/^imagePullSecrets:/{on=1;next} /^[^ #]/{on=0} on && $0=="  - name: ghcr-pull-secret"' "$VALUES" | wc -l | tr -d ' ')"
check "secrets copies the curtismu7 pull secret" 1 "$(grep -c '^copied   ghcr-pull-curtismu7' <<<"$out")"

# 6. The pool overlays hold no secrets (those come from --reuse-values) and keep each pool's own
# landing page and size, which sidecars.values.yaml would otherwise set to new1's.
for n in pool1 pool2; do
  f="$BASEDIR/pingone-privgateway-helm-main/agentless/$n.values.yaml"
  check "$n overlay exists" 1 "$([ -f "$f" ] && echo 1 || echo 0)"
  check "$n overlay holds no secret keys" 0 "$(grep -ciE '^ *(proxyToken|clientSecret|authSecret|password|authUrl|tokenUrl):' "$f")"
  check "$n overlay keeps the landing page off" 1 "$(awk '/^landingPage:/{on=1;next} /^[^ #]/{on=0} on && /^  enabled: false$/' "$f" | wc -l | tr -d ' ')"
  check "$n overlay states its own resources" 1 "$(grep -c '^resources:' "$f")"
done

[ $FAIL -eq 0 ] && echo "se-gateways: all checks passed"
exit $FAIL
