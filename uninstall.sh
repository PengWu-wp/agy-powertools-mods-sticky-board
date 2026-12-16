#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
if command -v node >/dev/null 2>&1 && [ -f "$SCRIPT_DIR/scripts/uninstall.mjs" ]; then
  exec node "$SCRIPT_DIR/scripts/uninstall.mjs" "$@"
fi

PLUGIN_ID="agy-powertools-mods-sticky-board"
TARGET_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_ID}"
DATA_DIR="${HOME}/.gemini/antigravity/plugin_data/${PLUGIN_ID}"

if [ -d "${TARGET_DIR}" ]; then
  rm -rf "${TARGET_DIR}"
  printf 'Removed plugin directory: %s\n' "${TARGET_DIR}"
else
  printf 'Plugin directory not found: %s\n' "${TARGET_DIR}"
fi

if [ "${1:-}" = "--purge-data" ] && [ -d "${DATA_DIR}" ]; then
  rm -rf "${DATA_DIR}"
  printf 'Removed plugin data directory: %s\n' "${DATA_DIR}"
else
  printf 'Kept board data at %s (pass --purge-data to delete it too).\n' "${DATA_DIR}"
fi
