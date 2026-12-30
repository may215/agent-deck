# Install Guide

## Demo mode (30 seconds)
Requirements: Node.js 20+.
```bash
npx agent-deck
```
Opens the deck with fictional data and the Simulate live toggle. Nothing is read from your machine.

## Connect OpenCode (read-only)
```bash
npx agent-deck --collect
```
The collector auto-detects your OpenCode install and database, opens it query-only, reads queue/report files if present, and binds 127.0.0.1 only. Configure projects allowlist, thresholds, language, palette and fonts in Settings. Minimum configuration: none required to start.

## Docker
```bash
docker compose up -d
```
Compose binds 127.0.0.1, runs as non-root, healthcheck on /health, data volume for history/settings.

## Services (optional)
- macOS: launchd plist template in deploy/macos (Sun-Thu hours configurable, Shabbat pause supported).
- Linux: systemd unit template in deploy/linux.
- Windows: service guide in deploy/windows.
Templates are documented, never auto-installed without your explicit action.

## Configuration
Env vars and config file are validated and documented in docs/api.md. UI settings persist locally and export/import as JSON. Palette and font settings export separately.

## Queue runner bridge (optional, write-enabled)
The collector is read-only; the optional generic queue runner executes cards from
`queue.json` / `queue-side.json` in two parallel lanes (`main` / `side`) and
publishes the outbox, state and report files the collector reads. Node.js 20+,
zero dependencies.

```bash
cp bridge/queue-runner.config.example.json bridge/config.json
# edit allowedDirectories, bridgeDir, base URL and limits in bridge/config.json
mkdir -p ~/.config/agent-deck-bridge
# write the OpenCode password to ~/.config/agent-deck-bridge/password (never commit it)
node bridge/queue-runner.mjs --config bridge/config.json
```

Environment overrides (full list in `bridge/README.md`):
`AGENT_DECK_BRIDGE_CONFIG`, `AGENT_DECK_BRIDGE_DIR`, `AGENT_DECK_BRIDGE_BASE`,
`AGENT_DECK_BRIDGE_PASSWORD_FILE`, `AGENT_DECK_BRIDGE_ALLOWED_DIRS`,
`AGENT_DECK_BRIDGE_SESSION_CONTEXT_CEILING` (max 100K),
`AGENT_DECK_BRIDGE_DEFAULT_CARD_TOKEN_BUDGET` (cumulative, independent of the
context ceiling), `AGENT_DECK_BRIDGE_POLL_MS`, `AGENT_DECK_BRIDGE_CARD_POLL_MS`,
`AGENT_DECK_BRIDGE_IDLE_GRACE_MS`.

STOP handling: `STOP` stops both lanes; `STOP-main` / `STOP-side` stops one
lane. STOP files are never deleted. Reports are written to
`reports/<lane>-<id>.json` (main also mirrors the legacy report name).
Console output and reports are filtered/redacted, and prompts are never logged
or stored in outbox/report files. Run the bridge regression tests with:

```bash
node --test bridge/queue-runner.test.mjs
```

See `bridge/README.md` for lane files, limits, filters and configuration.

## Upgrade
Settings and history migrate automatically; migrations are tested. Backup/restore from Settings or by copying the data directory.
