# Troubleshooting

- **Deck shows stale banner** — collector cannot reach the host/tool. Check the host is awake, OpenCode is running, and the collector URL/token in Settings. Stale data is labeled, never shown as live.
- **Queue empty but cards exist** — check projects allowlist and queue file path in Settings; STOP file presence pauses new cards by design.
- **Numbers look wrong** — totals derive from one snapshot source and are regression-tested; export CSV/JSON from Tokens and compare; file an issue with fictional reproduction data.
- **Hebrew/English mix** — switch language in Settings; every string exists in both locales (i18n completeness is tested). Report any untranslated string as a bug.
- **Glass too transparent / hard to read** — raise contrast in palette management, enable reduced transparency, or pick a higher-contrast preset; the checker warns below 4.5:1.
- **Animations heavy on weak device** — performance tiers downgrade particles automatically; reduced-motion turns flow into static arrows/labels.
