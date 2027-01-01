# WS ProxyWorker (Cloudflare Worker)

WebSocket-based dynamic API proxy that logs only to SBS v2 Terminal (never to `worklog`).

## Usage
Connect via WebSocket to `wss://<your-worker>.workers.dev/ws` and send JSON:

```json
{
  "id": "req-1",
  "url": "https://api.duckmail.sbs/domains",
  "method": "GET",
  "headers": {},
  "body": null
}
```

Response:
```json
{
  "id": "req-1",
  "ok": true,
  "status": 200,
  "contentType": "application/json",
  "body": { ... },
  "remaining": 44
}
```

When `remaining` reaches `0` (or `reconnect: true`), close and open a new WebSocket connection.
