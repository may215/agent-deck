# Agent Deck Collector
Local read-only Node collector. Zero dependencies, Node 20+.

```bash
AGENT_DECK_QUEUE_DIR=/path/to/queue npm start
# http://127.0.0.1:4311/health
# http://127.0.0.1:4311/api/snapshot
# http://127.0.0.1:4311/api/stream  (SSE, emits only on change)
npm test
```
Queue directory contract: `queue.json` ({cards:[{id,title,status,tokens,costUsd,verified,lastActivityAt,updatedAt}]}), optional `reports/`, optional `STOP` file. Optional `AGENT_DECK_STATUS_FILE` JSON with sessions. Binds 127.0.0.1; non-localhost requires `AGENT_DECK_TOKEN`. Secrets redacted. Never writes to the queue.
