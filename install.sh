#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_NAME="agy-prompt-enhancer"
TARGET_ROOT="${AGY_PLUGINS_DIR:-$HOME/.gemini/config/plugins}"
TARGET_DIR="$TARGET_ROOT/$PLUGIN_NAME"
MODE="copy"
[[ "${1:-}" == "--symlink" ]] && MODE="symlink"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22.5+ is required (node:sqlite / global WebSocket)." >&2
  exit 1
fi
NODE_BIN="$(command -v node)"
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)'; then
  echo "Node.js $(node -v) detected; 22.5+ is required." >&2
  exit 1
fi

mkdir -p "$TARGET_ROOT"
if [[ -e "$TARGET_DIR" || -L "$TARGET_DIR" ]]; then
  echo "Updating existing installation at $TARGET_DIR ..."
  rm -rf "$TARGET_DIR"
fi

if [[ "$MODE" == "symlink" ]]; then
  ln -s "$REPO_DIR" "$TARGET_DIR"
  echo "Installed (symlink): $TARGET_DIR -> $REPO_DIR"
else
  mkdir -p "$TARGET_DIR"
  for item in plugin.json README.md CHANGELOG.md LICENSE assets skills sidecars; do
    cp -R "$REPO_DIR/$item" "$TARGET_DIR/$item"
  done
  find "$TARGET_DIR" -name '*.test.mjs' -delete
  SIDECAR_JSON="$TARGET_DIR/sidecars/prompt-enhancer/sidecar.json"
  NODE_BIN="$NODE_BIN" SIDECAR_JSON="$SIDECAR_JSON" node -e '
    const fs=require("fs");const p=process.env.SIDECAR_JSON;
    const j=JSON.parse(fs.readFileSync(p,"utf8"));j.command=process.env.NODE_BIN;
    fs.writeFileSync(p,JSON.stringify(j,null,2)+"\n");'
  echo "Installed: $TARGET_DIR (Node: $NODE_BIN $(node -v))"
fi

echo
echo "Next steps:"
echo "  1. Antigravity -> Customizations: enable 'AGY Prompt Enhancer' (and its Sidecar)."
echo "  2. Click the sparkle 'Enhance' button next to Send (Alt+E), or type '/enhance <idea>'."
