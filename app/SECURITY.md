# Security Policy

## Scope & Guarantees
- **Read-Only Control Plane (v1)**: Agent Deck v1 performs zero write/mutate operations against OpenCode queues, sessions, or host files.
- **No External Calls or Telemetry**: No outbound network requests, analytics beacons, or third-party tracking scripts.
- **Zero Secrets in Client**: Never store API keys or tokens in client-side code or browser storage.
- **Search Engine Exclusion**: Serves `noindex, nofollow` metadata and `X-Robots-Tag` headers.

## Reporting a Vulnerability
If you discover a security issue, please open a private security advisory in the repository or contact the maintainers directly without publishing exploit details publicly until a patch is released.
