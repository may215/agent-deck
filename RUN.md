# Run Agent Deck locally
```bash
# terminal 1: collector (read-only)
AGENT_DECK_QUEUE_DIR=/path/to/queue node collector/src/server.js
# terminal 2: app
cd app && npm install --legacy-peer-deps && npm run build && NODE_ENV=production PORT=4321 npx tsx server.ts
# open http://127.0.0.1:4321  (Hebrew RTL default; demo fallback if collector is down)
```
Tests: `cd collector && npm test` and `cd app && npm test`.
