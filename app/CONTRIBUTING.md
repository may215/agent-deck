# Contributing to Agent Deck for OpenCode

Thank you for helping improve Agent Deck for OpenCode!

## Principles
- **Node.js Ecosystem Only**: TypeScript, React, Vite, Tailwind CSS, Express. No Python tooling.
- **Read-Only v1**: Never add controls in v1 that mutate queues, sessions, or local files; mark future actions as `v2`.
- **No Telemetry / No Secrets**: Zero external analytics or hardcoded credentials.
- **Strict Snapshot Contract**: Do not invent fields outside `src/types/snapshot.ts`; missing values must render as `—`.
- **Accessibility & RTL**: Preserve logical CSS properties (`ms-*`, `me-*`, `start-*`, `end-*`), `>= 44px` touch targets, `>= 4.5:1` contrast, `prefers-reduced-motion`, and `prefers-reduced-transparency`.

## Workflow
1. Fork & create a feature branch.
2. Bump `APP_VERSION` in `src/config/version.ts` and `package.json`, and document changes in `CHANGELOG.md`.
3. Run `npm run lint` and `npm run build` before opening a pull request.
