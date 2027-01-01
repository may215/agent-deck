#!/bin/zsh
# Install the Agent Deck self-healing watchdog LaunchAgent (local only, every 60s).
# Runs tests first; does not push, merge or deploy anything.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HERE="$ROOT/watchdog"
LABEL="com.meir.agent-deck-watchdog"
PLIST_DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
if [[ -z "$NODE_BIN" && -x "$HOME/.local/bin/node" ]]; then NODE_BIN="$HOME/.local/bin/node"; fi
if [[ -z "$NODE_BIN" ]]; then echo "node not found" >&2; exit 1; fi

echo "[1/4] Running watchdog tests..."
(cd "$HERE" && node --test watchdog.test.mjs >/tmp/agent-deck-watchdog-test.log 2>&1) || {
  echo "tests failed — tail:"; tail -n 20 /tmp/agent-deck-watchdog-test.log; exit 1;
}
tail -n 4 /tmp/agent-deck-watchdog-test.log

echo "[2/4] Rendering LaunchAgent..."
mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/logs"
TMP="$PLIST_DEST.tmp.$$"
sed -e "s|__NODE__|$NODE_BIN|g" -e "s|__ROOT__|$ROOT|g" "$HERE/launch/$LABEL.plist" > "$TMP"
if [[ -f "$PLIST_DEST" ]]; then cp "$PLIST_DEST" "$PLIST_DEST.bak-$(date +%Y%m%d-%H%M%S)"; fi
mv "$TMP" "$PLIST_DEST"

echo "[3/4] Loading LaunchAgent..."
launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$(id -u)" "$PLIST_DEST"
launchctl kickstart -k "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true

echo "[4/4] Status:"
sleep 1
launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -E "state =|last exit code|runs =|program =|path =" | head -8 || true
echo "Installed $LABEL (interval 60s). Undo: launchctl bootout gui/$(id -u)/$LABEL"
