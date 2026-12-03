#!/usr/bin/env bash
# scripts/spiffe-recover.sh
# Bring the local SPIRE agent, its registration entries and the spiffe-helpers back to working order.
# A join token is single-use and the agent's cached CA bundle rotates out, so an agent that stayed down
# past its SVID lifetime restart-loops. Recovering it means a cold start: set the cache aside, issue a
# new token, start the agent, then register the entries against it. Safe to run repeatedly: a healthy
# agent keeps its identity (entries are re-registered and the helpers restarted).
#
# Usage: scripts/spiffe-recover.sh [--force]
#   --force  cold-start the agent even if it is healthy
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE="docker compose --profile spiffe"
FORCE=0
[ "${1:-}" = "--force" ] && FORCE=1
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT

server_healthy() {
  docker exec ai-demo-spire-server /opt/spire/bin/spire-server healthcheck \
    -socketPath /run/spire/server/private/api.sock >/dev/null 2>&1
}

# Ask the agent itself: a socket file can outlive the process that served it.
agent_healthy() {
  docker exec ai-demo-spire-agent /usr/local/bin/spire-agent healthcheck \
    -socketPath /run/spire-agent/sockets/agent.sock >/dev/null 2>&1
}

wait_for_agent() { # wait_for_agent <tries>, two seconds apart
  local i
  for ((i = 0; i < $1; i++)); do
    agent_healthy && return 0
    sleep 2
  done
  return 1
}

register() { $COMPOSE run --rm --no-deps spire-registration >"$LOG" 2>&1; }

if ! server_healthy; then
  echo "ERROR: the SPIRE server is not healthy; nothing was changed." >&2
  echo "Start it first: docker compose --profile spiffe up -d spire-server" >&2
  exit 1
fi

if [ "$FORCE" -eq 0 ] && wait_for_agent 3; then
  echo "SPIRE agent is healthy; keeping its identity."
else
  echo "Cold-starting the SPIRE agent (cached identity is kept as *.bak)..."
  $COMPOSE stop spire-agent >/dev/null
  # shellcheck disable=SC2016 # $f expands in the container's shell
  $COMPOSE run --rm --no-deps --entrypoint /bin/sh spire-agent -c \
    'cd /opt/spire/data/agent && for f in agent-data.json keys.json; do if [ -e "$f" ]; then mv -f "$f" "$f.bak"; fi; done'
  # First pass: issues the join token. Its entry update fails when no live agent exists yet, so the
  # status is ignored; if no token was written the agent will not come up and the output is shown.
  register || true
  $COMPOSE up -d --no-deps spire-agent >/dev/null
  if ! wait_for_agent 30; then
    echo "ERROR: the SPIRE agent did not become healthy." >&2
    echo "--- first registration pass" >&2; cat "$LOG" >&2
    echo "--- agent log" >&2; $COMPOSE logs --tail 15 spire-agent >&2
    exit 1
  fi
fi

if ! register; then
  echo "ERROR: registering the entries failed; rerun this script once the cause is fixed." >&2
  cat "$LOG" >&2
  exit 1
fi

# The helpers stop retrying after a long agent outage, so they are restarted every time.
$COMPOSE restart --no-deps spiffe-helper-bff spiffe-helper-gateway >/dev/null
echo "Done: agent healthy, entries registered, spiffe-helpers restarted."
