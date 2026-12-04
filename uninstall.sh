#!/usr/bin/env bash
set -euo pipefail
TARGET_DIR="${AGY_PLUGINS_DIR:-$HOME/.gemini/config/plugins}/agy-prompt-enhancer"
if [[ -e "$TARGET_DIR" || -L "$TARGET_DIR" ]]; then
  rm -rf "$TARGET_DIR"; echo "Removed $TARGET_DIR"
else
  echo "Not installed: $TARGET_DIR"
fi
if [[ "${1:-}" == "--purge" ]]; then
  rm -rf "$HOME/.gemini/config/plugin-data/agy-prompt-enhancer" && echo "Removed settings/history"
fi
