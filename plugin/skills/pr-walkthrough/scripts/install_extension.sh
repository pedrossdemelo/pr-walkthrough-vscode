#!/usr/bin/env bash
# Install the PR Walkthrough VS Code extension, or update it when it's older than this
# skill needs. It comes from the VS Code Marketplace, or else from the GitHub release.
# After an install the open window must run "Developer: Reload Window": "Restart
# Extension Host" keeps the old version.
set -euo pipefail

ID="pedrossdemelo.pr-walkthrough"
NEEDS="0.5.0"
MAC="/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
CODE="$(command -v code || true)"
if [ -z "$CODE" ] && [ -x "$MAC" ]; then CODE="$MAC"; fi
if [ -z "$CODE" ]; then
  echo "VS Code's 'code' command was not found. Install it, then run this again." >&2
  exit 1
fi

installed() { "$CODE" --list-extensions --show-versions 2>/dev/null | sed -n "s/^$ID@//p"; }

HAVE="$(installed)"
if [ -n "$HAVE" ] && [ "$(printf '%s\n%s\n' "$HAVE" "$NEEDS" | sort -V | tail -1)" = "$HAVE" ]; then
  echo "pr-walkthrough $HAVE already installed"
  exit 0
fi

"$CODE" --install-extension "$ID" --force >/dev/null 2>&1 || true
NOW="$(installed)"
if [ -z "$NOW" ] || [ "$NOW" = "$HAVE" ]; then
  DIR="$(mktemp -d)"
  trap 'rm -rf "$DIR"' EXIT
  curl -fsSL -o "$DIR/pr-walkthrough.vsix" \
    "https://github.com/pedrossdemelo/pr-walkthrough-vscode/releases/download/v$NEEDS/pr-walkthrough-$NEEDS.vsix"
  "$CODE" --install-extension "$DIR/pr-walkthrough.vsix" --force >/dev/null 2>&1
  NOW="$(installed)"
fi
echo "installed pr-walkthrough ${NOW:-?} (was: ${HAVE:-none}). The user must run 'Developer: Reload Window'."
