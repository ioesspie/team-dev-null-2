#!/usr/bin/env bash
set -euo pipefail

# One-command production deploy for TideWatch to Oracle Cloud VM.
# Usage: ./scripts/deploy-oracle.sh [--skip-push-check] [--skip-backend]

DEPLOY_HOST="${DEPLOY_HOST:-oracle}"
REPO_URL="https://github.com/ioesspie/team-dev-null-2.git"
SITE_URL="https://tidewatch.iancujelea.com"

SKIP_PUSH_CHECK=0
SKIP_BACKEND=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-push-check)
      SKIP_PUSH_CHECK=1
      ;;
    --skip-backend)
      SKIP_BACKEND=1
      ;;
    -h|--help)
      cat <<'EOF'
Usage: deploy-oracle.sh [--skip-push-check] [--skip-backend]

Deploys pushed `main` of ioesspie/team-dev-null-2 to https://tidewatch.iancujelea.com/
on the Oracle Cloud VM via SSH.

Options:
  --skip-push-check   Skip checking local git cleanliness / origin/main sync.
  --skip-backend      Skip rebuilding the Rust backend (reuse current binary).
  -h, --help          Show this help message.
EOF
      exit 0
      ;;
    *)
      printf 'ERROR: Unknown option: %s\n' "$1" >&2
      exit 2
      ;;
  esac
  shift
done

step() {
  printf '\n==> %s\n' "$1"
}

die() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

if [[ "${SKIP_PUSH_CHECK}" -eq 0 ]]; then
  step "Local pre-flight checks"
  if [[ -n "$(git status --porcelain)" ]]; then
    git status --short >&2
    die "Local working tree has uncommitted changes. Commit & push to main first (or pass --skip-push-check)."
  fi
  git fetch origin main
  LOCAL_MAIN="$(git rev-parse --verify refs/heads/main)"
  ORIGIN_MAIN="$(git rev-parse --verify refs/remotes/origin/main)"
  if [[ "${LOCAL_MAIN}" != "${ORIGIN_MAIN}" ]]; then
    die "Local main (${LOCAL_MAIN:0:7}) does not match origin/main (${ORIGIN_MAIN:0:7}). Run 'git push origin main' first."
  fi
  printf 'Local main matches origin/main (%s).\n' "${LOCAL_MAIN:0:7}"
fi

step "Deploying TideWatch on ${DEPLOY_HOST}"

ssh "${DEPLOY_HOST}" bash -s -- "${REPO_URL}" "${SITE_URL}" "${SKIP_BACKEND}" <<'REMOTE_EOF'
set -euo pipefail

REPO_URL="$1"
SITE_URL="$2"
SKIP_BACKEND="$3"

BASE_DIR="/opt/tidewatch"
REPO_DIR="${BASE_DIR}/repo"
RELEASES_DIR="${BASE_DIR}/releases"
CARGO_TARGET="${BASE_DIR}/.cargo-target"
export PATH="${HOME}/.cargo/bin:${PATH}"

step() {
  printf '\n==> [oracle] %s\n' "$1"
}

step "Syncing /opt/tidewatch/repo from ${REPO_URL}"
cd "${REPO_DIR}"
git remote set-url origin "${REPO_URL}"
git fetch origin main
git checkout main
git reset --hard origin/main

SHA="$(git rev-parse --short HEAD)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RELEASE_DIR="${RELEASES_DIR}/release-${STAMP}-${SHA}"

printf 'Preparing release: %s\n' "${RELEASE_DIR}"
mkdir -p "${RELEASE_DIR}/bin" "${RELEASE_DIR}/www/dashboard" "${RELEASE_DIR}/www/sim" "${RELEASE_DIR}/www/live"

if [[ "${SKIP_BACKEND}" -eq 0 ]]; then
  step "Building Rust backend (release)"
  CARGO_TARGET_DIR="${CARGO_TARGET}" cargo build --release --manifest-path "${REPO_DIR}/backend/Cargo.toml"
  install -m 0755 "${CARGO_TARGET}/release/hackstage-backend" "${RELEASE_DIR}/bin/hackstage-backend"
else
  step "Reusing existing Rust backend binary (--skip-backend)"
  install -m 0755 "${BASE_DIR}/current/bin/hackstage-backend" "${RELEASE_DIR}/bin/hackstage-backend"
fi

step "Building Dashboard (/)"
cd "${REPO_DIR}/dashboard"
npm ci --no-audit --no-fund >/dev/null 2>&1 || npm install --no-audit --no-fund
VITE_DATA_MODE=live \
VITE_API_BASE_URL="${SITE_URL}" \
VITE_SIMULATOR_URL="/sim/?embed=true" \
npm run build
cp -a dist/. "${RELEASE_DIR}/www/dashboard/"

step "Building Simulator (/sim/)"
cd "${REPO_DIR}/frontend"
npm ci --no-audit --no-fund >/dev/null 2>&1 || npm install --no-audit --no-fund
VITE_WS_URL="wss://tidewatch.iancujelea.com/ws/sim" \
npx vite build --base=/sim/
cp -a dist/. "${RELEASE_DIR}/www/sim/"

step "Building Live Ops (/live/)"
cd "${REPO_DIR}/live"
npm ci --no-audit --no-fund >/dev/null 2>&1 || npm install --no-audit --no-fund
VITE_DATA_MODE=live \
VITE_LIVE_API_BASE_URL="${SITE_URL}" \
VITE_SIMULATOR_URL="${SITE_URL}/sim/" \
npx vite build --base=/live/
cp -a dist/. "${RELEASE_DIR}/www/live/"

step "Switching /opt/tidewatch/current -> ${RELEASE_DIR}"
ln -sfn "${RELEASE_DIR}" "${BASE_DIR}/current.next"
mv -Tf "${BASE_DIR}/current.next" "${BASE_DIR}/current"

step "Restarting tidewatch.service"
sudo -n systemctl restart tidewatch.service

step "Verifying backend health"
for i in $(seq 1 15); do
  if HEALTH="$(curl -fsS --max-time 3 http://127.0.0.1:3001/api/health 2>/dev/null)"; then
    printf 'Backend healthy (attempt %d/15): %s\n' "${i}" "${HEALTH}"
    break
  fi
  if [[ "${i}" -eq 15 ]]; then
    echo "ERROR: Backend failed health check!" >&2
    sudo -n journalctl -u tidewatch.service -n 30 --no-pager >&2
    exit 1
  fi
  sleep 1
done

step "Pruning old releases (keeping latest 3)"
cd "${RELEASES_DIR}"
ls -1dt release-* 2>/dev/null | tail -n +4 | xargs -r rm -rf

printf '\nDone! Live release: %s\n' "$(readlink -f "${BASE_DIR}/current")"
REMOTE_EOF

step "Verifying public site (${SITE_URL})"
curl -fsS --max-time 5 "${SITE_URL}/api/health" && printf '\n'
curl -fsS --max-time 5 -o /dev/null -w 'robots.txt: HTTP %{http_code}\n' "${SITE_URL}/robots.txt"
curl -fsS --max-time 5 -o /dev/null -w 'sitemap.xml: HTTP %{http_code}\n' "${SITE_URL}/sitemap.xml"
printf '\nTideWatch deployed successfully to %s\n' "${SITE_URL}"
