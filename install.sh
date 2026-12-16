#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"

find_node() {
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi
  for candidate in \
    "/Applications/Antigravity.app/Contents/Resources/app/bin/agy-node" \
    "$HOME/.local/bin/agy-node" \
    "/usr/local/bin/node" \
    "/opt/homebrew/bin/node"
  do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

if NODE_BIN="$(find_node)"; then
  exec "$NODE_BIN" "$SCRIPT_DIR/scripts/install.mjs" "$@"
fi

# Fallback POSIX copy installer if Node is not on PATH
PLUGIN_ID="agy-powertools-mods-sticky-board"
TARGET_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_ID}"
mkdir -p "${TARGET_DIR}/lib" "${TARGET_DIR}/docs" "${TARGET_DIR}/scripts" "${TARGET_DIR}/sidecars/sticky-board"

for rel in \
  plugin.json package.json LICENSE README.md README_EN.md \
  install.sh uninstall.sh install.ps1 uninstall.ps1 \
  docs/INSTALL_AGENT.md \
  lib/store.mjs lib/cdp-host.mjs lib/renderer.js \
  scripts/install.mjs scripts/uninstall.mjs \
  sidecars/sticky-board/sidecar.json sidecars/sticky-board/main.mjs
do
  if [ -f "${SCRIPT_DIR}/${rel}" ]; then
    cp "${SCRIPT_DIR}/${rel}" "${TARGET_DIR}/${rel}"
  fi
done
chmod +x "${TARGET_DIR}/install.sh" "${TARGET_DIR}/uninstall.sh"
printf 'Installed %s to %s\n' "$PLUGIN_ID" "$TARGET_DIR"
