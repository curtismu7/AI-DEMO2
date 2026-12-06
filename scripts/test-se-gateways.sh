#!/bin/bash
# Runnable check for scripts/se-gateways.sh. Run: bash scripts/test-se-gateways.sh
# helm and kubectl are stubbed on PATH, so nothing here can reach a cluster; the
# assertions are about what WOULD have been called.

BASEDIR="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0
STUB="$(mktemp -d)"; LOG="$STUB/calls.log"; export LOG RENDER_DROP=""
trap 'rm -rf "$STUB"' EXIT

# helm stub: --dry-run prints every sidecar name except $RENDER_DROP (only for a call matching
# $RENDER_DROP_IF, when set); a real upgrade is logged. Pool releases count as installed unless
# $POOLS_ABSENT is set.
cat > "$STUB/helm" <<'EOF'
#!/bin/bash
case " $* " in
  *" --dry-run "*) drop="${RENDER_DROP:-NONE}"
      if [ -n "${RENDER_DROP_IF:-}" ] && [[ " $* " != *"$RENDER_DROP_IF"* ]]; then drop=NONE; fi
      awk '/^extraContainers:/{on=1;next} on&&/^  - name: /{print $3}' \
      "$BASEDIR/pingone-privgateway-helm-main/agentless/sidecars.values.yaml" \
      | grep -v "^${drop}\$" | sed 's/^/- name: /' ;;
  *" status agentless-mcpgw3 "*) [ -n "${GW3_INSTALLED:-}" ] ;;   # is gateway 3's release installed?
  *" status agentless-mcpgw-pingid "*) [ -z "${POOLS_ABSENT:-}" ] ;;
  *) echo "helm $*" >> "$LOG" ;;
esac
EOF
# kubectl stub: the source namespace has every secret but mcp-grafana-secrets; the
# destination already has brave-secrets.
cat > "$STUB/kubectl" <<'EOF'
#!/bin/bash
echo "kubectl $*" >> "$LOG"
case "$*" in
  *" apply "*) cat >/dev/null ;;
  *"get deploy agentless-mcpgw-pingid"*) [ -n "${POOL1_SCALED_0:-}" ] && [[ "$*" == *"-n ping-devops-cmuir "* ]] && echo 0 || echo 1 ;;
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

# 1. No --apply: render is checked, nothing is upgraded.
: > "$LOG"; "$BASEDIR/scripts/se-gateways.sh" upgrade >/dev/null 2>&1
check "dry run exits 0" 0 $?
check "dry run upgrades nothing" 0 "$(upgrades)"

# 2. --apply with a complete render upgrades the three nodes (gateway 2 was uninstalled 2026-12-05):
# pool2, pool1, then new1 last, each with sidecars.values.yaml and its own overlay.
: > "$LOG"; "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "--apply exits 0" 0 $?
check "--apply upgrades the three nodes" 3 "$(upgrades)"
check "--apply never touches the uninstalled gateway 2" 0 "$(grep -c 'agentless-mcpgw2' "$LOG")"
check "each upgrade waits for its pods" 3 "$(grep -c '^helm upgrade .*--wait' "$LOG")"
check "pool1 gets sidecars + its overlay in its namespace" 1 \
  "$(grep -c '^helm upgrade agentless-mcpgw-pingid .*-n ping-devops-cmuir .*sidecars.values.yaml.*pool1.values.yaml' "$LOG")"
check "pool2 gets sidecars + its overlay in its namespace" 1 \
  "$(grep -c '^helm upgrade agentless-mcpgw-pingid .*-n ping-devops-curtismuir .*sidecars.values.yaml.*pool2.values.yaml' "$LOG")"
check "new1 is upgraded last" "gateway1-lb.values.yaml" "$(grep '^helm upgrade' "$LOG" | tail -1 | grep -o 'gateway1-lb.values.yaml')"

# 2b. Gateway 3 (same namespace as gateway 1) is upgraded only once its release exists.
: > "$LOG"; GW3_INSTALLED=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "--apply with gateway 3 installed upgrades four" 4 "$(upgrades)"
check "gateway 3 gets its own overlay" 1 "$(grep -c 'agentless-mcpgw3.*gateway3.values.yaml' "$LOG")"

# 2c. A pool that is not installed, or was scaled to 0, is skipped and never scaled back up.
: > "$LOG"; out="$(POOLS_ABSENT=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply 2>&1)"
check "absent pools: only new1 upgraded" 1 "$(upgrades)"
check "absent pools are reported" 2 "$(grep -c '^SKIP pool' <<<"$out")"
: > "$LOG"; POOL1_SCALED_0=1 "$BASEDIR/scripts/se-gateways.sh" upgrade --apply >/dev/null 2>&1
check "pool1 at 0 replicas is not upgraded" 0 "$(grep -c '^helm upgrade .*pool1.values.yaml' "$LOG")"
check "pool1 at 0: the other two still are" 2 "$(upgrades)"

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
