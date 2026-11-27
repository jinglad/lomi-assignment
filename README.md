# Document review

PDFs in, LLM-extracted values out, each one checked by a human.

## Run

```sh
docker compose up
```

First copy `.env.example` to `.env` and add your `ANTHROPIC_API_KEY`. Web: http://127.0.0.1:8080. API: http://127.0.0.1:3000.

Without a key everything starts, and each extraction ends `failed` saying so: add the key, run `docker compose up -d`, then retry. The model is `EXTRACTION_MODEL` (default `claude-haiku-5-5`).

## What to click first

1. Open http://127.0.0.1:8080. Documents with values to review are listed first.
2. Open the invoice. Approve each value, or correct it with an optional note.
3. Back on the list, upload `fixtures/documents/invoice-001.v2.pdf` as a new version of the invoice.
4. Open it again: only the due date and total amount need review, each beside its previous value. The rest are carried over.

The page polls only while something is queued or extracting. Older versions are in the version picker. Reviews go to the latest *extracted* version, in the API and the UI alike: while a newer one is running or has failed, that is an older version. Every other version is read-only.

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

## Extraction

The worker parses the PDF (`unpdf`), stores that version's text, and asks the model for the type's expected fields with structured output. Each claim leaves an `ExtractionAttempt` row with the prompt, the raw reply and any error.

- A value is kept only if its quote appears in that version's text (whitespace aside). Otherwise it is a gap with a reason.
- A refusal, a cut-off or malformed reply, or a PDF with no text fails the whole version. Retry is manual.
- **Carry-over:** a field keeps its review when the new reading equals the previously *extracted* value (compared by type, so `$5,230.29` equals `5230.29`) **and** the previously reviewed quote is still in the new text. Comparing the old quote with the new text means it does not matter how the model quotes each time.

### Long quotes are deliberate

The model is asked for the whole line or sentence that states a value, so some quotes are whole clauses, and two fields can share one. Any edit inside a reviewed quote sends the field back to review, even if its value did not change. That is the intended trade: too strict costs an extra review now and then; too loose lets a changed value slip through as approved.

## Crash recovery

A killed or restarted worker leaves its version `extracting` until the claim is `STALE_AFTER_MS` old (default 120000, two minutes). The reconciler runs every 30s and then requeues it. To watch this sooner, put `STALE_AFTER_MS=20000` in `.env` and run `docker compose up -d`. Keep it longer than one extraction takes, or live runs are treated as dead.

## Checks

Local commands need Node 24.

- `pnpm build`, `pnpm test`, `pnpm lint`: the model is mocked, no key needed
- `pnpm test:integration`, `pnpm db:check`: need the stack running
- `pnpm scenarios`: restarts, kills and `FLUSHALL` against the running stack, with a fake model (about 3 minutes; development data only)

## Known issues

- A real quote attached to a wrong value passes the evidence check. The reviewer is the check for that.
- Scanned PDFs without a text layer fail: there is no OCR.
- An extraction interrupted by a crash or restart keeps showing `extracting` until it is recovered: with the defaults, up to about 2.5 minutes.
- With Redis down, the worker's graceful shutdown hangs. Docker kills it after its 10s grace period, and the reconciler recovers any extraction that was in flight.
