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

## Upgrade
Settings and history migrate automatically; migrations are tested. Backup/restore from Settings or by copying the data directory.
