# Security Policy

## Model
Agent Deck is local-first and read-only by default. The collector binds 127.0.0.1 (or your Tailscale interface if you configure it), reads agent databases with SQLite `query_only`, and never sends telemetry or card/report text anywhere.

## Rules the code must keep
- Never bind 0.0.0.0 without explicit user configuration and an auth token.
- Never display, log, or export API keys, passwords, env values, or session secrets; secret patterns are redacted in all text surfaces.
- Demo/mock data is fictional; screenshots and fixtures must never contain real project data.
- Control actions (v2) require explicit confirmation and write an audit log entry.

## Reporting a vulnerability
Do not open a public issue for security problems. Contact the maintainer privately through the repository's security advisory flow. Include: version, adapter, reproduction steps with fictional data, and impact. We aim to acknowledge within a few days and ship a fix with a regression test before public disclosure.

## Supported versions
The latest release receives security fixes. Older versions: upgrade.
