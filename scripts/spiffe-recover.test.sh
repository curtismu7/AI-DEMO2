#!/usr/bin/env bash
# Unit-style test for scripts/spiffe-recover.sh using a stubbed docker (no daemon needed).
# The stub models the failure that stranded the real agent: it cannot attest while its old cache is
# on disk, and registration fails while no live agent exists.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUT="${SPIFFE_RECOVER_SUT:-$HERE/spiffe-recover.sh}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
export STUB_STATE="$TMP/state"
PASS=0; FAIL=0

cat > "$TMP/bin/docker" <<'STUB'
#!/usr/bin/env bash
S="$STUB_STATE"
echo "$*" >> "$S/calls"
case "$*" in
  "exec ai-demo-spire-server "*healthcheck*) [ ! -e "$S/server_down" ] ;;
  "exec ai-demo-spire-agent "*healthcheck*)  [ -e "$S/agent_up" ] ;;
  "exec ai-demo-api-server "*)               [ -e "$S/agent_up" ] ;;
  "inspect ai-demo-spiffe-helper-"*)         [ ! -e "$S/no_helpers" ] ;;
  *" stop spire-agent") rm -f "$S/agent_up" ;;
  *" run "*"--entrypoint /bin/sh spire-agent -c "*)
    script="${!#}"
    /bin/sh -c "${script//\/opt\/spire\/data\/agent/$S/data}" ;;
  *" run "*" spire-registration")
    [ -e "$S/token_fails" ] && { echo "Error: server socket unavailable"; exit 1; }
    : > "$S/token"
    # A healthy agent the server no longer knows is not a live parent either.
    if [ ! -e "$S/agent_up" ] || [ -e "$S/unknown_to_server" ]; then echo "Error: a parent ID is required"; exit 1; fi
    [ -e "$S/second_pass_fails" ] && { echo "Error: entry update refused"; exit 1; }
    echo registered >> "$S/registered" ;;
  *" up -d --no-deps spire-agent")
    # A good cache starts. A stale one does not (and the agent writes new keys trying). With no cache
    # the agent needs a token.
    if [ -e "$S/data/agent-data.json" ]; then
      if grep -q valid "$S/data/agent-data.json"; then : > "$S/agent_up"; else echo new-keys > "$S/data/keys.json"; fi
    elif [ -e "$S/token" ]; then
      : > "$S/agent_up"; rm -f "$S/unknown_to_server"; echo valid-new > "$S/data/agent-data.json"
    fi ;;
  *" restart "*spiffe-helper-*) : > "$S/helpers_restarted" ;;
  *" logs "*) echo "stub agent log" ;;
  *) echo "unexpected docker call: $*" >&2; exit 64 ;;
esac
STUB
printf '#!/bin/sh\nexit 0\n' > "$TMP/bin/sleep"
chmod +x "$TMP/bin/docker" "$TMP/bin/sleep"

# reset healthy|stopped|stranded|fresh
reset() {
  rm -rf "$STUB_STATE"; mkdir -p "$STUB_STATE/data"; : > "$STUB_STATE/calls"
  case "$1" in
    healthy|stopped) echo valid > "$STUB_STATE/data/agent-data.json"; echo keys > "$STUB_STATE/data/keys.json" ;;
    stranded)        echo stale > "$STUB_STATE/data/agent-data.json"; echo keys > "$STUB_STATE/data/keys.json" ;;
  esac
  if [ "$1" = "healthy" ]; then : > "$STUB_STATE/agent_up"; fi
}
run_sut() { PATH="$TMP/bin:$PATH" bash "$SUT" "$@" > "$TMP/out" 2>&1; RC=$?; }

check() { # check <description> <command...>
  local what="$1"; shift
  if "$@" >/dev/null 2>&1; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); echo "FAIL: $what"; sed 's/^/    /' "$TMP/out"; fi
}
exists()  { [ -e "$STUB_STATE/$1" ]; }
absent()  { [ ! -e "$STUB_STATE/$1" ]; }
called()  { grep -q -- "$1" "$STUB_STATE/calls"; }
uncalled(){ ! grep -q -- "$1" "$STUB_STATE/calls"; }
rc_is()   { [ "$RC" -eq "$1" ]; }
times()   { [ "$(grep -c -- "$1" "$STUB_STATE/calls")" -eq "$2" ]; }
holds()   { [ "$(cat "$STUB_STATE/data/$1")" = "$2" ]; }
says()    { grep -q -- "$1" "$TMP/out"; }

reset stranded; run_sut
check "stranded: exits 0"                 rc_is 0
check "stranded: agent ends healthy"      exists agent_up
check "stranded: cache kept as backup"    exists data/agent-data.json.bak
check "stranded: keys kept as backup"     exists data/keys.json.bak
check "stranded: registration ran twice"  times " spire-registration" 2
check "stranded: entries registered"      exists registered
check "stranded: helpers restarted"       exists helpers_restarted

reset healthy; run_sut
check "healthy: exits 0"                  rc_is 0
check "healthy: agent not stopped"        uncalled " stop spire-agent"
check "healthy: cache untouched"          exists data/agent-data.json
check "healthy: no backup made"           absent data/agent-data.json.bak
check "healthy: entries re-registered"    times " spire-registration" 1
check "healthy: helpers restarted"        exists helpers_restarted

reset healthy; run_sut --force
check "force: exits 0"                    rc_is 0
check "force: agent stopped"              called " stop spire-agent"
check "force: cache set aside"            exists data/agent-data.json.bak
check "force: agent ends healthy"         exists agent_up

reset stopped; run_sut
check "stopped agent: exits 0"            rc_is 0
check "stopped agent: ends healthy"       exists agent_up
check "stopped agent: cache untouched"    holds agent-data.json valid
check "stopped agent: no backup made"     absent data/agent-data.json.bak

reset fresh; run_sut
check "fresh volume: exits 0"             rc_is 0
check "fresh volume: agent ends healthy"  exists agent_up

reset stranded; : > "$STUB_STATE/server_down"; run_sut
check "server down: exits 1"              rc_is 1
check "server down: agent not stopped"    uncalled " stop spire-agent"
check "server down: cache untouched"      exists data/agent-data.json
check "server down: nothing run"          uncalled " run "

reset stranded; : > "$STUB_STATE/token_fails"; run_sut
check "no token: exits 1"                 rc_is 1
check "no token: shows registration error" says "server socket unavailable"
check "no token: cache put back"          holds agent-data.json stale
check "no token: no backup left over"     absent data/agent-data.json.bak
check "no token: helpers untouched"       absent helpers_restarted

reset healthy; : > "$STUB_STATE/token_fails"; run_sut --force
check "failed force: exits 1"             rc_is 1
check "failed force: identity put back"   holds agent-data.json valid
check "failed force: keys put back"       holds keys.json keys
check "failed force: agent healthy again" exists agent_up

# A backup from an earlier run must not be "restored" over a volume that had no cache.
reset fresh; echo old > "$STUB_STATE/data/agent-data.json.bak"; : > "$STUB_STATE/token_fails"; run_sut
check "old backup: not restored"          absent data/agent-data.json

reset healthy; : > "$STUB_STATE/unknown_to_server"; run_sut
check "unknown to server: exits 1"        rc_is 1
check "unknown to server: names --force"  says "spiffe-recover.sh --force"
check "unknown to server: cache untouched" holds agent-data.json valid

reset healthy; : > "$STUB_STATE/second_pass_fails"; run_sut
check "registration fails: exits 1"       rc_is 1
check "registration fails: shows error"   says "entry update refused"
check "registration fails: helpers untouched" absent helpers_restarted

reset healthy; : > "$STUB_STATE/no_helpers"; run_sut
check "no helpers: exits 0"               rc_is 0
check "no helpers: none restarted"        absent helpers_restarted
check "no helpers: says so"               says "No spiffe-helper containers exist"

echo "spiffe-recover: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
