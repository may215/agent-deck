# Contributing to Agent Deck

Thanks for helping make coding agents visible.

## Ground rules
- Read-only by default: adapters and collector never mutate agent state in v1. Control actions belong to the v2 control plane behind confirmation + audit log.
- No telemetry, no cloud calls, no secrets in code, logs, screenshots or fixtures. Demo data is fictional only.
- Every fix ships with a regression test that would catch the bug returning. No test, no merge.
- Numbers must reconcile: counts, token totals and costs derive from one source; a test asserts it.
- Hebrew RTL and English LTR both work; every new string lands in both locales. Contrast on glass at least 4.5:1 for body text.
- Design follows the design-system spec in docs: one 4px spacing scale, Liquid Glass tokens, reduced-motion/transparency respected.

## Workflow
1. Open an issue first for features/adapters; bugs can go straight to a PR with a failing test.
2. Fork, branch `feature/<short-name>` or `fix/<short-name>`, never commit to main.
3. `npm install && npm test && npm run build` must pass. Add E2E coverage for user-visible flows.
4. PR description: what changed, counts done/total if staged, screenshots (mock mode) for UI, test evidence.
5. One feature per PR. Small, verifiable, reviewable.

## Writing an adapter
See docs/adapters.md. An adapter is a small Node module that reads one tool read-only and emits the normalized snapshot contract. Include: detection, version handling, fixture data (fictional), tests, and a README section.

## Code style
TypeScript strict, lint + format enforced in CI, Node.js only (no Python), logical CSS properties for RTL, tabular numbers in tables.
