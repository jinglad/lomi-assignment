# Document review

PDFs in, LLM-extracted values out, each one checked by a human. Work in progress.

## Run

```sh
docker compose up
```

Web: http://127.0.0.1:8080. API: http://127.0.0.1:3000. Copy `.env.example` to `.env` and add your `ANTHROPIC_API_KEY`.

## API

| Request | Notes |
|---|---|
| `GET /documents` | every document with status, current version and review progress |
| `POST /documents` | multipart `type` (`invoice`, `lease`, `market_report`) and `file` |
| `POST /documents/:id/versions` | multipart `file`; supersedes a version still queued or extracting |
| `GET /documents/:id` | latest version, or `?version=n` |
| `GET /documents/:id/progress` | pending / approved / corrected / carried over |
| `POST /documents/:id/retry` | latest version, only when `failed` |
| `POST /values/:id/review` | `{"action":"approve"}` or `{"action":"correct","value":"…","note":"…"}` |

## Crash recovery

A killed or restarted worker leaves its version `extracting` until the claim is `STALE_AFTER_MS` old (default 120000, two minutes). The reconciler runs every 30s and then requeues it. To watch this sooner, put `STALE_AFTER_MS=20000` in `.env` and run `docker compose up -d`. Keep it longer than one extraction takes, or live runs are treated as dead.

## Checks

Local commands need Node 24.

- `pnpm build`, `pnpm test`, `pnpm lint`
- `pnpm test:integration`, `pnpm db:check`: need the stack running
- `pnpm scenarios`: restarts, kills and `FLUSHALL` against the running stack (about 8 minutes)

## Known issues

- An extraction interrupted by a crash or restart keeps showing `extracting` until it is recovered: with the defaults, up to about 2.5 minutes.
- With Redis down, the worker's graceful shutdown hangs. Docker kills it after its 10s grace period, and the reconciler recovers any extraction that was in flight.
