#!/usr/bin/env bash
# Put the PR Walkthrough extension in Zed's extensions folder, or update it. Zed notices by
# itself. The extension then downloads its language server the first time a piece is opened.
set -euo pipefail

NEEDS="0.1.0"
case "$(uname -s)" in
  Darwin) DATA="$HOME/Library/Application Support/Zed" ;;
  *) DATA="${XDG_DATA_HOME:-$HOME/.local/share}/zed" ;;
esac
if [ ! -d "$DATA" ]; then
  echo "Zed's data folder was not found in $DATA. Open Zed once, then run this again." >&2
  exit 1
fi
EXT="$DATA/extensions/installed/pr-walkthrough"
if [ -L "$EXT" ]; then
  echo "pr-walkthrough is installed as a dev extension: left alone"
  exit 0
fi
HAVE="$(sed -n 's/^version = "\(.*\)"$/\1/p' "$EXT/extension.toml" 2>/dev/null || true)"
if [ -n "$HAVE" ] && [ "$(printf '%s\n%s\n' "$HAVE" "$NEEDS" | sort -V | tail -1)" = "$HAVE" ]; then
  echo "pr-walkthrough $HAVE already installed"
  exit 0
fi
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL "https://github.com/pedrossdemelo/pr-walkthrough-zed/releases/download/v$NEEDS/pr-walkthrough-zed-extension.tar.gz" | tar -xz -C "$TMP"
mkdir -p "$EXT"
cp -R "$TMP/pr-walkthrough/." "$EXT/"
echo "installed pr-walkthrough $NEEDS in Zed (was: ${HAVE:-none})"
