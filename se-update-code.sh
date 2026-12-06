#!/usr/bin/env bash
# se-update-code.sh — Rebuild changed service(s) and redeploy to the SE cluster.
#
# Use this when you changed source code in any service.
#
# Usage:
#   ./se-update-code.sh               # rebuild ALL services + redeploy
#   ./se-update-code.sh bff           # rebuild only demo-api-server + redeploy
#   ./se-update-code.sh frontend      # rebuild only frontend + redeploy
#   ./se-update-code.sh mcp           # rebuild only mcp-server + redeploy
#   ./se-update-code.sh gateway       # rebuild only mcp-gateway + redeploy
#   ./se-update-code.sh agent         # rebuild only langchain-agent + redeploy
#   ./se-update-code.sh brave         # rebuild only mcp-brave + redeploy
#
# SERVICE shortcuts → docker-compose service → GHCR image → k8s deployment:
#   bff       demo_api_server     → ai-demo2-demo-api-server → demo-api-server
#   frontend  demo_api_ui         → ai-demo2-frontend           → frontend
#   mcp       oauth-mcp           → ai-demo2-mcp-server         → mcp-server
#   gateway   demo_mcp_gateway    → ai-demo2-mcp-gateway        → mcp-gateway
#   agent     langchain_agent     → ai-demo2-langchain-agent    → langchain-agent
#   agentsvc  demo_agent_service  → ai-demo2-agent-service      → agent-service
#   authz     demo_authz_server   → ai-demo2-authz-server       → mcp-gateway (sidecar)
#   hitl      demo_hitl_service   → ai-demo2-hitl-service       → hitl-service
#   invest    demo_mcp_resource_server     → ai-demo2-mcp-resource-server         → mcp-resource-server
#   mortgage  demo_api_resource_server → ai-demo2-api-resource-server → api-resource-server
#   llm       demo_llm_proxy      → ai-demo-llm-proxy          → llm-proxy
#   promptguard demo_mcp_promptguard → ai-demo2-promptguard (CI builds it; gateway sidecar, pinned by sha).
#     Not ai-demo2-mcp-promptguard: that older package was pushed by hand, has no
#     repo link, and CI gets 403 pushing to it. The gateways still pull it until
#     the pin moves; do not delete it before then.
#   polaris   demo_polaris_bridge → ai-demo2-polaris-bridge (CI builds it; gateway sidecar, pinned by sha)

set -euo pipefail

BASEDIR="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=scripts/ping-email.sh
source "$BASEDIR/scripts/ping-email.sh"
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; BLUE='\033[0;34m'; NC='\033[0m'
info()    { echo -e "${BLUE}[INFO]${NC} $1"; }
success() { echo -e "${GREEN}[OK]${NC} $1"; }
warn()    { echo -e "${YELLOW}[WARN]${NC} $1"; }
die()     { echo -e "${RED}[ERROR]${NC} $1" >&2; exit 1; }

# ── Service map lookup functions (bash 3.2 compatible — no declare -A) ────────
compose_svc() {
  case "$1" in
    bff)      echo "demo-api-server" ;;
    frontend) echo "ui" ;;
    mcp)      echo "mcp-server" ;;
    gateway)  echo "mcp-gateway" ;;
    agent)    echo "langchain-agent" ;;
    agentsvc) echo "agent-service" ;;
    authz)    echo "authz-server" ;;
    hitl)     echo "hitl-service" ;;
    invest)   echo "mcp-resource-server" ;;
    mortgage) echo "api-resource-server" ;;
    llm)      echo "llm-proxy" ;;
    brave)    echo "mcp-brave" ;;
    promptguard) echo "mcp-promptguard" ;;
    polaris)  echo "polaris-bridge" ;;
    *)        echo "" ;;
  esac
}

ghcr_img() {
  case "$1" in
    bff)      echo "ai-demo2-demo-api-server" ;;
    frontend) echo "ai-demo2-frontend" ;;
    mcp)      echo "ai-demo2-mcp-server" ;;
    gateway)  echo "ai-demo2-mcp-gateway" ;;
    agent)    echo "ai-demo2-langchain-agent" ;;
    agentsvc) echo "ai-demo2-agent-service" ;;
    authz)    echo "ai-demo2-authz-server" ;;
    hitl)     echo "ai-demo2-hitl-service" ;;
    invest)   echo "ai-demo2-mcp-resource-server" ;;
    mortgage) echo "ai-demo2-api-resource-server" ;;
    llm)      echo "ai-demo-llm-proxy" ;;
    brave)    echo "ai-demo2-mcp-brave" ;;
    promptguard) echo "ai-demo2-promptguard" ;;
    polaris)  echo "ai-demo2-polaris-bridge" ;;
    *)        echo "" ;;
  esac
}

# SE builds run under their own compose project (SE_COMPOSE_PROJECT) so the
# production-stage images they produce get tags like ai-demo-se-ui — NEVER the
# dev stack's ai-demo-* tags. Building prod images onto the dev tags broke the
# running dev stack: the next `docker compose up -d` recreated ai-demo-ui from
# the nginx (prod) image while the dev override still ran `npm start`, and the
# container crash-looped with exit 127 (npm: not found).
SE_COMPOSE_PROJECT="ai-demo-se"

local_img() {
  # Compose default image naming: <project>-<service>.
  #
  # EXCEPT for services that pin an explicit `image:` in docker-compose.yml —
  # Compose then ignores the project prefix entirely, so the derived name names
  # an image that was never built and `docker tag` fails with "No such image".
  # llm-proxy pins `image: ai-demo-llm-proxy:latest` (docker-compose.yml).
  # mcp-promptguard pins `image: ai-demo-mcp-promptguard:latest` the same way.
  case "$1" in
    llm) echo "ai-demo-llm-proxy"; return ;;
    promptguard) echo "ai-demo-mcp-promptguard"; return ;;
    polaris) echo "ai-demo-polaris-bridge"; return ;;
  esac
  local svc; svc="$(compose_svc "$1")"
  [[ -n "$svc" ]] && echo "${SE_COMPOSE_PROJECT}-${svc}" || echo ""
}

k8s_dep() {
  case "$1" in
    bff)      echo "demo-api-server" ;;
    frontend) echo "frontend" ;;
    mcp)      echo "mcp-server" ;;
    gateway)  echo "mcp-gateway" ;;
    agent)    echo "langchain-agent" ;;
    agentsvc) echo "agent-service" ;;
    authz)    echo "mcp-gateway" ;;
    hitl)     echo "hitl-service" ;;
    invest)   echo "mcp-resource-server" ;;
    mortgage) echo "api-resource-server" ;;
    llm)      echo "llm-proxy" ;;
    brave)    echo "mcp-brave" ;;
    promptguard) echo "mcp-promptguard" ;;
    polaris)  echo "polaris-bridge" ;;
    *)        echo "" ;;
  esac
}

# Source directory per service, for CI's path filter. A fifth map rather than a
# join against data/serverInventory.js because that join fails for exactly one
# service — the BFF is `demo-api-server` to Compose but `api-server` to
# serverInventory. A join that works for 13 of 14 and silently drops the most
# important one is worse than no join. check-service-map-complete.js
# cross-checks these values against serverInventory so the two cannot drift.
source_dir() {
  case "$1" in
    bff)      echo "demo_api_server" ;;
    frontend) echo "demo_api_ui" ;;
    mcp)      echo "oauth-mcp" ;;
    gateway)  echo "demo_mcp_gateway" ;;
    agent)    echo "langchain_agent" ;;
    agentsvc) echo "demo_agent_service" ;;
    authz)    echo "demo_authz_server" ;;
    hitl)     echo "demo_hitl_service" ;;
    invest)   echo "demo_mcp_resource_server" ;;
    mortgage) echo "demo_api_resource_server" ;;
    llm)      echo "demo_llm_proxy" ;;
    brave)    echo "demo_mcp_brave" ;;
    promptguard) echo "demo_mcp_promptguard" ;;
    polaris)  echo "demo_polaris_bridge" ;;
    *)        echo "" ;;
  esac
}

# Every key here must exist in local_img/ghcr_img/k8s_dep/compose_svc — the "build
# and push ALL" loop and the "roll every deployment" loop both iterate this list,
# so a key missing here is silently skipped by a full deploy while still working
# when named explicitly. agent-service was in all four maps but not this list.
ALL_KEYS="bff frontend mcp gateway agent agentsvc authz hitl invest mortgage llm brave"
# Built and pushed by CI only (--print-map feeds its matrix), never by this script: promptguard runs only as a
# sidecar in the gateway pods, pinned by sha in sidecars.values.yaml. The SE namespace has no deployment to
# roll, and CI builds it classifier-only (PROMPTGUARD_INSTALL_NEMO=0) where a local build would install NeMo.
# polaris (polaris-bridge) is the same kind: an OpenAI-to-Anthropic sidecar in the gateway pods, no SE deployment.
CI_ONLY_KEYS="promptguard polaris"
refuse_ci_only() {
  [[ " $CI_ONLY_KEYS " == *" $1 "* ]] || return 0
  die "'$1' is built by CI only (on merge); pin its sha-<commit> tag in pingone-privgateway-helm-main/agentless/sidecars.values.yaml and roll the gateways with scripts/se-gateways.sh"
}

# --print-map: emit the service map as JSON and exit. Must run BEFORE the
# GITHUB_OWNER and derive_ns() blocks below — CI has no .env, and derive_ns
# dies without one. Emits image NAMES, not URIs; the caller owns the registry
# prefix, so this command needs no GitHub owner and no network.
if [[ "${1:-}" == "--print-map" ]]; then
  printf '['
  sep=""
  for key in $ALL_KEYS $CI_ONLY_KEYS; do
    printf '%s{"key":"%s","sourceDir":"%s","composeService":"%s","ghcrImage":"%s","localImage":"%s","k8sDeployment":"%s"}' \
      "$sep" "$key" "$(source_dir "$key")" "$(compose_svc "$key")" \
      "$(ghcr_img "$key")" "$(local_img "$key")" "$(k8s_dep "$key")"
    sep=","
  done
  printf ']\n'
  exit 0
fi
# A CI-only key is refused before anything else runs (namespace, GHCR login, build).
if [[ -n "${1:-}" && "${1:-}" != --* ]]; then
  refuse_ci_only "$1"
fi

GITHUB_OWNER="${GITHUB_OWNER:-}"
if [[ -z "$GITHUB_OWNER" ]]; then
  GITHUB_OWNER="$(git -C "$BASEDIR" remote get-url origin 2>/dev/null | sed 's|.*github.com[:/]\([^/]*\)/.*|\1|' | tr '[:upper:]' '[:lower:]' || true)"
  [[ -z "$GITHUB_OWNER" ]] && die "Set GITHUB_OWNER (your GitHub username) — could not auto-detect from git remote"
fi
REGISTRY="ghcr.io/${GITHUB_OWNER}"
TAG="${IMAGE_TAG:-sha-$(git -C "$BASEDIR" rev-parse HEAD)}"

# Derive SE namespace (same logic as run-k8.sh)
derive_ns() {
  [[ -n "${SE_NAMESPACE:-}" ]] && echo "$SE_NAMESPACE" && return
  local email=""
  [[ -n "${PING_EMAIL:-}" ]] && email="$(sanitize_ping_email "$PING_EMAIL")"
  [[ -z "$email" && -f "$BASEDIR/demo_api_server/.env" ]] && \
    email="$(sanitize_ping_email "$(grep -E '^PING_EMAIL=' "$BASEDIR/demo_api_server/.env" 2>/dev/null | cut -d= -f2- || true)")"
  # The .env fallback above cannot work from a worktree — .env is gitignored, so
  # a worktree never has one. Say that, rather than sending the reader off to set
  # SE_NAMESPACE: that silences this error while leaving the REAL problem in
  # place, which is that BASEDIR is the worktree and its code is what would ship
  # to shared SE. See the guard below.
  if [[ -z "$email" && "$BASEDIR" == *"/.claude/worktrees/"* ]]; then
    die "Cannot derive namespace, and \$0 is running from a git worktree:
    $BASEDIR
  demo_api_server/.env is gitignored, so a worktree never has one and the
  PING_EMAIL fallback has nothing to read.
  Setting SE_NAMESPACE would silence this, but this script deploys the code in
  its OWN directory — you would ship the worktree's code to shared SE.
  Run it from the main checkout instead:
    cd \"\$(git -C '$BASEDIR' rev-parse --path-format=absolute --git-common-dir | xargs dirname)\" && $0 $*"
  fi
  [[ -z "$email" ]] && die "Cannot derive namespace — set SE_NAMESPACE=ping-devops-<you> or PING_EMAIL=you@pingidentity.com (@pingidentity.com only)"
  local slug; slug="$(echo "${email%%@*}" | tr -d '.' | tr '[:upper:]' '[:lower:]')"
  echo "ping-devops-${slug}"
}

NS="$(derive_ns)"

# Deploying a worktree to SHARED SE is almost always a mistake, and it is a silent
# one: this script ships whatever is in BASEDIR, so with SE_NAMESPACE set the
# namespace error disappears and the worktree's code goes to
# ai-demo.ping-devops.com looking like a normal deploy. Everyone else on the
# cluster then sees a branch nobody merged.
#
# Refused rather than warned, because the warning arrives in the same scroll as
# the deploy output and is read afterwards. SE_ALLOW_WORKTREE=1 for the genuine
# case of putting a branch on SE on purpose.
if [[ "$BASEDIR" == *"/.claude/worktrees/"* && "${SE_ALLOW_WORKTREE:-}" != "1" ]]; then
  die "Refusing to deploy to SE from a git worktree:
    $BASEDIR
  This script deploys the code in its own directory, so this would ship the
  worktree's code to shared SE ($NS) rather than main's.
  Run it from the main checkout, or set SE_ALLOW_WORKTREE=1 if a branch on SE is
  what you actually want."
fi

SERVICE="${1:-}"

# ── Promote a CI-built SHA to :latest and roll ───────────────────────────────
# CI pushes immutable sha-<commit> tags and never writes :latest, so nothing on
# SE moves until this runs. imagetools retags REGISTRY-SIDE: no pull, no
# rebuild, seconds instead of ~16 minutes, and it copies the manifest rather
# than re-resolving it — a pull/tag/push from an arm64 Mac would silently
# narrow a multi-arch image to one platform.
if [[ "$SERVICE" == "--promote" ]]; then
  SHA="${2:-}"
  [[ -n "$SHA" ]] || die "Usage: ./se-update-code.sh --promote <sha> [key...]"
  [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "Invalid SHA '$SHA' — CI tags the full 40-character commit SHA (git rev-parse origin/main), not a short one"
  shift 2
  KEYS="${*:-$ALL_KEYS}"

  # Validate every key before anything mutates (login, retag) — otherwise
  # `--promote <sha> llm notakey` would retag llm to :latest and only then
  # die on notakey, leaving the registry moved with exit 1 and nothing rolled.
  for key in $KEYS; do
    [[ -n "$(ghcr_img "$key")" ]] || die "Unknown service '$key'. Valid: ${ALL_KEYS}"
    refuse_ci_only "$key"
  done

  info "Logging in to GHCR..."
  docker logout ghcr.io >/dev/null 2>&1 || true
  gh auth token | docker login ghcr.io -u "$GITHUB_OWNER" --password-stdin \
    || die "GHCR login failed — run: gh auth login"

  promoted=""; skipped=""
  for key in $KEYS; do
    g_img="$(ghcr_img "$key")"
    src="${REGISTRY}/${g_img}:sha-${SHA}"
    if ! docker buildx imagetools inspect "$src" >/dev/null 2>&1; then
      skipped="${skipped} ${key}"
      continue
    fi
    info "Promoting ${g_img} sha-${SHA} → latest"
    docker buildx imagetools create -t "${REGISTRY}/${g_img}:latest" "$src" \
      || die "Retag failed for ${g_img}"
    promoted="${promoted} ${key}"
  done

  # A silent no-op is the failure mode this guards against: two separate ones
  # cost hours on 2026-08-27 (the demo-flag reset, and restart keeping stale
  # layers), both invisible in a long log.
  [[ -n "$promoted" ]] || die "No image carries tag sha-${SHA} — did CI build this commit?"
  [[ -n "$skipped" ]] && warn "No sha-${SHA} image for:${skipped}"

  # gateway and authz both map to the mcp-gateway deployment — dedupe so a
  # default promote doesn't roll it twice (same idiom as the force-restart
  # loop below).
  seen=""
  for key in $promoted; do
    dep="$(k8s_dep "$key")"
    case " $seen " in *" $dep "*) continue ;; esac
    seen="$seen $dep"
    info "Rolling deployment/${dep} in $NS..."
    kubectl rollout restart "deployment/${dep}" -n "$NS"
    # llm-proxy's rollout wait is known to time out while llama-tier5 loads
    # its model — warn, don't die, or a fully-promoted-and-rolled deploy
    # exits 1 and suppresses the success line below.
    kubectl rollout status "deployment/${dep}" -n "$NS" --timeout=180s \
      || warn "Rollout wait timed out for ${dep} — check with: kubectl rollout status deployment/${dep} -n ${NS}"
  done
  success "Promoted sha-${SHA}:${promoted}"
  exit 0
fi

# ── Build-input preflight ─────────────────────────────────────────────────────
# langchain_agent/repo-src/ is a GENERATED staging dir (gitignored) that the
# langchain-agent Dockerfile COPYs — a clean checkout has none and the build
# fails with "repo-src: not found". Generate it when missing.
if [[ -z "$SERVICE" || "$SERVICE" == "agent" ]] && [[ ! -d "$BASEDIR/langchain_agent/repo-src" ]]; then
  info "langchain_agent/repo-src missing — generating (build-codegraph.py --stage-src)..."
  python3 "$BASEDIR/scripts/build-codegraph.py" --stage-src "$BASEDIR/langchain_agent/repo-src" \
    || die "repo-src generation failed — run: python3 scripts/build-codegraph.py --stage-src langchain_agent/repo-src"
fi

# langchain_agent/codegraph.db is the bake input for /app/codegraph.db in the
# agent image. Dockerfile `touch`es an empty placeholder when this file is
# missing/empty → Code Explorer 503 "index not available". Build+copy if needed.
if [[ -z "$SERVICE" || "$SERVICE" == "agent" ]] && [[ ! -s "$BASEDIR/langchain_agent/codegraph.db" ]]; then
  info "langchain_agent/codegraph.db missing/empty — building CodeGraph index for image bake..."
  python3 "$BASEDIR/scripts/build-codegraph.py" \
    || die "CodeGraph index build failed — run: python3 scripts/build-codegraph.py"
  cp -f "$BASEDIR/.codegraph/demo-codegraph.db" "$BASEDIR/langchain_agent/codegraph.db" \
    || die "Failed to bake langchain_agent/codegraph.db"
  success "Baked langchain_agent/codegraph.db ($(wc -c < "$BASEDIR/langchain_agent/codegraph.db") bytes)"
fi

# ── GHCR login ────────────────────────────────────────────────────────────────
info "Logging in to GHCR..."
docker logout ghcr.io >/dev/null 2>&1 || true
gh auth token | docker login ghcr.io -u "$GITHUB_OWNER" --password-stdin \
  || die "GHCR login failed — run: gh auth login"

build_and_push() {
  local key="$1"
  local l_img; l_img="$(local_img "$key")"
  local g_img; g_img="$(ghcr_img "$key")"
  local svc;   svc="$(compose_svc "$key")"
  local uri="${REGISTRY}/${g_img}:${TAG}"

  info "Building ${svc}..."
  # --profile demo-auth: mcp-gateway and authz-server sit behind that compose
  # profile; without it their builds are silently skipped and the tag/push
  # step ships whatever stale local image happens to exist.
  docker compose -p "$SE_COMPOSE_PROJECT" -f "$BASEDIR/docker-compose.yml" --profile demo-auth build "$svc"
  info "Pushing → ${uri}"
  docker tag "${l_img}:latest" "$uri"
  docker push "$uri"
  success "Pushed ${g_img}"
}

roll_deployment() {
  local key="$1"
  local dep; dep="$(k8s_dep "$key")"
  info "Rolling deployment/${dep} in $NS..."
  kubectl rollout restart "deployment/${dep}" -n "$NS"
  kubectl rollout status  "deployment/${dep}" -n "$NS" --timeout=120s
  success "${dep} updated."
}

# ── Build + push ──────────────────────────────────────────────────────────────
if [[ -z "$SERVICE" ]]; then
  info "Building ALL services..."
  # --profile demo-auth: see build_and_push — profile-gated services must build
  # too or the loop below pushes stale local images for them.
  docker compose -p "$SE_COMPOSE_PROJECT" -f "$BASEDIR/docker-compose.yml" --profile demo-auth build
  for key in $ALL_KEYS; do
    l_img="$(local_img "$key")"
    g_img="$(ghcr_img "$key")"
    uri="${REGISTRY}/${g_img}:${TAG}"
    docker tag "${l_img}:latest" "$uri" 2>/dev/null || true
    docker push "$uri"
    info "  pushed ${g_img}"
  done
  success "All images pushed."
else
  [[ -n "$(ghcr_img "$SERVICE")" ]] || die "Unknown service '$SERVICE'. Valid: ${ALL_KEYS}"
  build_and_push "$SERVICE"
fi

# ── Re-deploy manifests (applies config + rolls pods) ────────────────────────
info "Re-deploying manifests to $NS..."
DEPLOY_START_EPOCH="$(date +%s)"
# deploy.sh's per-deployment rollout wait is known to time out on llm-proxy
# while llama-tier5 loads its model, aborting the script and leaving later
# deployments on pre-push images. Don't die here — the smoke checks below
# verify rollout completeness and pod freshness and fail loudly instead.
#
# FOCUS_DEPLOYMENTS: with a single service, only that deployment's image is
# rewritten (to TAG, which build_and_push just pushed). Without it, deploy.sh
# retags EVERY deployment to sha-<HEAD> — a tag that does not exist in GHCR
# for the services that were not built (local builds push only :latest; sha
# tags are CI's) — and 14 deployments go ImagePullBackOff (measured
# 2026-10-11). This is what makes a single-service update genuinely focused.
FOCUS_ENV=()
if [[ -n "$SERVICE" ]]; then
  FOCUS_ENV=("FOCUS_DEPLOYMENTS=$(k8s_dep "$SERVICE")")
fi
# Route through `env`: an assignment that arrives by expansion ("${FOCUS_ENV[@]}")
# is never parsed as a VAR=val prefix by bash — it becomes the command name
# ("FOCUS_DEPLOYMENTS=frontend: command not found", measured 2026-10-12) and
# deploy.sh never runs, leaving the deployment on the pre-push image. env takes
# it as a plain argument, which is exactly the semantics we want.
env ${FOCUS_ENV[@]+"${FOCUS_ENV[@]}"} \
  GITHUB_OWNER="$GITHUB_OWNER" \
  K8S_NAMESPACE="$NS" \
  PUBLIC_APP_URL="https://ai-demo.ping-devops.com" \
  bash "$BASEDIR/k8s/aws/deploy.sh" \
  || warn "deploy.sh exited nonzero (usually the llm-proxy rollout wait) — smoke checks will verify what actually landed"

# ── Force pod refresh for what we actually built ─────────────────────────────
# kubectl apply is a no-op when the k8s YAML is unchanged, which is the common
# case — only the image tag moved, under a mutable `:latest` tag. That leaves
# the deployment "successfully rolled out" (nothing to roll) while its pod
# still runs the pre-push image. Force a restart of exactly what we built so a
# fresh push always lands, regardless of whether the manifest also changed.
if [[ -n "$SERVICE" ]]; then
  roll_deployment "$SERVICE"
else
  info "Force-restarting deployments to pick up freshly pushed images..."
  seen=""
  for key in $ALL_KEYS; do
    dep="$(k8s_dep "$key")"
    case " $seen " in *" $dep "*) continue ;; esac
    seen="$seen $dep"
    roll_deployment "$key"
  done
fi

# ── Post-deploy smoke checks (fail at deploy time, not demo time) ─────────────
# A single-service push (-n "$SERVICE") only ever touches that one deployment —
# every other running pod legitimately predates it, so scope check 2/7's
# staleness scan to just what this run actually rolled (see roll_deployment
# calls above); the full (-z "$SERVICE") path leaves this empty and checks
# everything, same as before.
SMOKE_SCOPE=""
[ -n "$SERVICE" ] && SMOKE_SCOPE="$(k8s_dep "$SERVICE")"
info "Running post-deploy smoke checks..."
SE_NAMESPACE="$NS" DEPLOY_START_EPOCH="$DEPLOY_START_EPOCH" SMOKE_CHECK_DEPLOYMENTS="$SMOKE_SCOPE" \
  bash "$BASEDIR/k8s/smoke.sh" \
  || die "Smoke checks failed — see [FAIL] lines above for what is degraded and how to fix it."

success ""
echo -e "${GREEN}Update complete.${NC} App: https://ai-demo.ping-devops.com"
