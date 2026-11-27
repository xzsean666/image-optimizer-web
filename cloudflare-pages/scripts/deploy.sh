#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ROOT_DIR="$(cd "${APP_DIR}/.." && pwd)"

cd "${APP_DIR}"

if [[ -f ".env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source ".env"
  set +a
fi

PROJECT_NAME="${CF_PAGES_PROJECT:-image-optimizer-web}"
PRODUCTION_BRANCH="${CF_PAGES_PRODUCTION_BRANCH:-main}"
BRANCH="${CF_PAGES_BRANCH:-${PRODUCTION_BRANCH}}"
SKIP_BUILD=false
DRY_RUN=false

for arg in "$@"; do
  case "${arg}" in
    --skip-build) SKIP_BUILD=true ;;
    --dry-run) DRY_RUN=true ;;
    --help|-h)
      cat <<EOF
Usage: bash scripts/deploy.sh [options]

Options:
  --skip-build    Skip installing dependencies and running Vite build
  --dry-run       Build dist/ and verify output without deploying to Cloudflare
  -h, --help      Show this help message

Environment variables:
  CLOUDFLARE_API_TOKEN         Cloudflare API token with Cloudflare Pages Edit permission
  CLOUDFLARE_ACCOUNT_ID        Cloudflare account ID
  CF_PAGES_PROJECT             Pages project name (default: image-optimizer-web)
  CF_PAGES_PRODUCTION_BRANCH   Production branch name (default: main)
  CF_PAGES_BRANCH              Target deploy branch (default: \$CF_PAGES_PRODUCTION_BRANCH)
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: ${arg}" >&2
      exit 1
      ;;
  esac
done

# Pick package runner (prefer pnpm, fallback to npm)
if command -v pnpm >/dev/null 2>&1; then
  PKG_MGR="pnpm"
elif command -v npm >/dev/null 2>&1; then
  PKG_MGR="npm"
else
  echo "Error: neither pnpm nor npm is installed." >&2
  exit 1
fi

if [[ "${SKIP_BUILD}" == "false" ]]; then
  if [[ ! -f "${ROOT_DIR}/dist/index.js" || ! -f "${ROOT_DIR}/dist/worker.js" ]]; then
    echo ">>> Root SDK dist/ missing; building root image-optimizer-web..."
    (cd "${ROOT_DIR}" && "${PKG_MGR}" install && "${PKG_MGR}" run build)
  fi

  if [[ ! -d "${APP_DIR}/node_modules" ]]; then
    echo ">>> Installing cloudflare-pages dependencies via ${PKG_MGR}..."
    "${PKG_MGR}" install
  fi

  echo ">>> Typechecking and building Cloudflare Pages bundle..."
  "${PKG_MGR}" run build
fi

if [[ ! -f "${APP_DIR}/dist/index.html" ]]; then
  echo "Error: dist/index.html not found. Run build first." >&2
  exit 1
fi

echo ">>> Build artifacts ready in ${APP_DIR}/dist:"
ls -lh "${APP_DIR}/dist" "${APP_DIR}/dist/assets" 2>/dev/null || ls -lh "${APP_DIR}/dist"

if [[ "${DRY_RUN}" == "true" ]]; then
  echo ">>> Dry run requested; skipping Wrangler deploy."
  exit 0
fi

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  echo "Warning: CLOUDFLARE_API_TOKEN is not set; relying on existing wrangler OAuth session." >&2
fi

WRANGLER_BIN="${APP_DIR}/node_modules/.bin/wrangler"
if [[ ! -x "${WRANGLER_BIN}" ]]; then
  WRANGLER_BIN="npx --yes wrangler"
fi

echo ">>> Ensuring Cloudflare Pages project '${PROJECT_NAME}' exists..."
set +e
CREATE_OUT=$(${WRANGLER_BIN} pages project create "${PROJECT_NAME}" --production-branch "${PRODUCTION_BRANCH}" --force 2>&1)
CREATE_EXIT=$?
set -e
if [[ ${CREATE_EXIT} -ne 0 ]]; then
  if echo "${CREATE_OUT}" | grep -qiE "already exists|8000002"; then
    echo ">>> Pages project '${PROJECT_NAME}' already exists."
  else
    echo "${CREATE_OUT}" >&2
    exit ${CREATE_EXIT}
  fi
else
  echo "${CREATE_OUT}"
fi

echo ">>> Deploying dist/ to Cloudflare Pages project '${PROJECT_NAME}' (branch: ${BRANCH})..."
${WRANGLER_BIN} pages deploy "${APP_DIR}/dist" \
  --project-name "${PROJECT_NAME}" \
  --branch "${BRANCH}" \
  --commit-dirty=true
