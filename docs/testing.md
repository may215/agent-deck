# Testing Strategy — Everything Covered

Rule (Meir): everything is covered by tests. A feature, fix, adapter, or number without a test is not done.

## Layers
1. **Unit** — contract validation, token/cost arithmetic, count derivation, stuck detection rules, redaction, i18n completeness (every key in he + en), palette contrast calculation.
2. **Regression** — every bug fix lands with a test named after the bug that fails before the fix and passes after. Examples already in the project: queue column header counts vs visible cards across simulation steps; token totals reconcile hero/buckets/breakdown/overview/7-day; cost per completed card; reports summary counts without double-counting.
3. **Integration** — collector against fixture queue files/reports/status probe; adapter against fictional fixture databases (query-only proven: write attempt fails); snapshot schema validation; SSE reconnect; stale/offline transitions.
4. **E2E like a real user** — mock mode and live collector mode; Hebrew RTL + English LTR; light + dark; mobile + desktop; every screen; every alert state triggered on purpose (queue empty, STOP present, silent card, budget exceeded, unverified done, host offline, needs decision); drawer keyboard path (Esc, focus trap, focus return); simulate-live on/off restores exact base snapshot.
5. **Visual/design** — screenshot checks for Overview/Queue/Sessions/Tokens/Reports/Settings in he/en × light/dark; design-system spec check per screen (spacing scale, radius, contrast 4.5:1, touch targets 44px); reduced-motion and reduced-transparency modes.
6. **Performance** — snapshot size budget, first paint, 60fps scroll tier B, large history pagination, particle downgrade tiers.
7. **Security** — secret-pattern redaction tests, auth token required for non-localhost bind, no telemetry network calls, dependency audit in CI.

## Coverage gates
- CI runs unit + regression + integration on every PR; E2E on every release candidate.
- Coverage reported per PR; new code without tests blocks merge.
- Numbers on screen reconcile by construction and by test: counts, token totals, costs, verification rate.
- Release gate: full suite green, E2E green, checklist counts reported, maintainer sees it live.

## Fixtures
Fictional data only. Fixture databases and queue files live in tests/fixtures with invented projects, agents and cards. Never commit real card/report text, tokens, or screenshots with private data.
