# Document review

PDFs in, LLM-extracted values out, each one checked by a human. Work in progress.

## Run

```sh
docker compose up
```

Web: http://127.0.0.1:8080. API: http://127.0.0.1:3000. Copy `.env.example` to `.env` and add your `ANTHROPIC_API_KEY`.

## Known issues

- With Redis down, the worker's graceful shutdown hangs. Docker kills it after its 10s grace period, and the reconciler recovers any extraction that was in flight.
