#!/usr/bin/env bash
# Copy a BuildFlow env profile into the monorepo working tree.
# Secrets live outside git: $HOME/secrets/buildflow/<profile>/
# Usage:
#   ./scripts/use-env.sh saas
#   ./scripts/use-env.sh im-sreevijayasales
#   ./scripts/use-env.sh --list
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Prefer explicit override, then Windows home (WSL), then Linux ~/secrets.
if [[ -n "${BUILDFLOW_SECRETS_DIR:-}" ]]; then
  SECRETS_ROOT="$BUILDFLOW_SECRETS_DIR"
elif [[ -d /mnt/c/Users/vlaks/secrets/buildflow ]]; then
  SECRETS_ROOT="/mnt/c/Users/vlaks/secrets/buildflow"
elif [[ -d "$HOME/secrets/buildflow" ]]; then
  SECRETS_ROOT="$HOME/secrets/buildflow"
else
  SECRETS_ROOT="$HOME/secrets/buildflow"
fi

usage() {
  cat <<EOF
Usage: $(basename "$0") <profile>
       $(basename "$0") --list

Copies profile files into:
  $ROOT/.env
  $ROOT/apps/backend/.env
  $ROOT/apps/mobile/.env   (only if mobile.env exists in the profile)

Profiles directory: $SECRETS_ROOT/<profile>/
  Required: root.env, backend.env
  Optional: mobile.env

Override secrets root with BUILDFLOW_SECRETS_DIR.
Does not touch apps/backend/.env.test.
EOF
}

list_profiles() {
  if [[ ! -d "$SECRETS_ROOT" ]]; then
    echo "No profiles yet. Create: $SECRETS_ROOT/<profile>/{root.env,backend.env}"
    return 0
  fi
  local found=0
  for d in "$SECRETS_ROOT"/*/; do
    [[ -d "$d" ]] || continue
    found=1
    basename "$d"
  done
  if [[ "$found" -eq 0 ]]; then
    echo "No profiles under $SECRETS_ROOT"
  fi
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

if [[ "${1:-}" == "--list" || "${1:-}" == "-l" ]]; then
  list_profiles
  exit 0
fi

PROFILE="${1:-}"
if [[ -z "$PROFILE" ]]; then
  usage >&2
  exit 1
fi

# Reject path traversal and absolute paths.
if [[ "$PROFILE" == *"/"* || "$PROFILE" == *".."* || "$PROFILE" == .* ]]; then
  echo "error: invalid profile name: $PROFILE" >&2
  exit 1
fi

SRC="$SECRETS_ROOT/$PROFILE"
if [[ ! -d "$SRC" ]]; then
  echo "error: profile not found: $SRC" >&2
  echo "hint: mkdir -p \"$SRC\" && copy root.env + backend.env there (see scripts/ENV_PROFILES.md)" >&2
  exit 1
fi

ROOT_ENV="$SRC/root.env"
BACKEND_ENV="$SRC/backend.env"
MOBILE_ENV="$SRC/mobile.env"

if [[ ! -f "$ROOT_ENV" ]]; then
  echo "error: missing $ROOT_ENV" >&2
  exit 1
fi
if [[ ! -f "$BACKEND_ENV" ]]; then
  echo "error: missing $BACKEND_ENV" >&2
  exit 1
fi

cp "$ROOT_ENV" "$ROOT/.env"
cp "$BACKEND_ENV" "$ROOT/apps/backend/.env"
echo "Applied profile: $PROFILE"
echo "  -> $ROOT/.env"
echo "  -> $ROOT/apps/backend/.env"

if [[ -f "$MOBILE_ENV" ]]; then
  mkdir -p "$ROOT/apps/mobile"
  cp "$MOBILE_ENV" "$ROOT/apps/mobile/.env"
  echo "  -> $ROOT/apps/mobile/.env"
else
  echo "  (no mobile.env in profile — skipped apps/mobile/.env)"
fi

echo "Restart backend and Expo so they reload env."
