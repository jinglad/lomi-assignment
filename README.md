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

Older versions are in the version picker. Reviews go to the latest *extracted* version, in the API and the UI alike: while a newer one is running or has failed, that is an older version. Every other version is read-only.

## Checks

Local commands need Node 24. Run `pnpm install` first.

- `pnpm build`, `pnpm test`, `pnpm lint`: the model is mocked, no key needed
- `pnpm test:integration`, `pnpm db:check`: need the stack running
- `pnpm scenarios`: restarts, kills and `FLUSHALL` against the running stack, with a fake model (about 3 minutes; development data only)
- `pnpm e2e`: clicks through the UI in an installed Chrome, on a throwaway stack with the fake model (a few minutes; needs Docker)

## Layout

One repo: pnpm workspaces and Turborepo, which builds a package's dependencies before building or testing it.

| Path | What it holds |
|---|---|
| `apps/api` | NestJS: the HTTP API, and the reconciler that recovers stuck extractions |
| `apps/worker` | takes jobs off the queue, parses the PDF, calls the model, saves the result. Plain TypeScript: one processor needs no framework |
| `apps/web` | Vite and React, served by nginx, which proxies `/api` |
| `packages/core` | the rules, as pure functions: prompt, reply validation, evidence check, carry-over, review state |
| `packages/db` | Prisma schema, migrations, seed and `lifecycle.ts` |
| `packages/shared` | zod schemas, types and named values used by all of the above |
| `fixtures` | a copy of the brief's sample documents and expected fields, here so the Docker build can read them |
| `scripts` | integration test runner, failure scenarios, UI click-through |

Dependencies point one way: `shared` ← `core` ← `db` ← `api` and `worker`. `web` imports only `shared`. The API tells it each value's review state and which version can be reviewed, so those rules exist once.

Why it is split this way:

- **`core` has no database and no network.** The logic most likely to be subtly wrong (is this quote really in the text? does this review carry over?) is tested by `pnpm test`, with no Docker and no API key.
- **Every status change and every review goes through `packages/db/src/lifecycle.ts`.** The API and the worker change the same rows, so the guards that keep them out of each other's way are in one file. Add new transitions there, guarded. (Outside it, only the seed writes: it inserts new `queued` versions.) The guards are conditional updates and row locks, which only a real database can test: that is `pnpm test:integration`.
- **The worker is its own process.** It can be killed or restarted without taking the API down.

## Schema

```
Document                 type, title
└─ DocumentVersion       one per uploaded PDF: the file, its parsed text, status, error
   ├─ ExtractionAttempt  one per claim by a worker: prompt, raw reply, error
   └─ ExtractedValue     one per expected field: a value and its quote, or a gap and its reason
      └─ Review          one per decision: approved or corrected, with an optional note
```

Two links cross versions: `ExtractedValue.previousValueId` points at the same field in the previous extracted version, and `Review.carriedFromReviewId` at the review that a carried-over one was copied from.

- **A value belongs to one version, a review to one value.** A new upload adds a version; earlier values and reviews are never edited or deleted. A carried-over review is a copy on the new value, not a shared row, so each version reads on its own.
- **Each version keeps its parsed text.** Its quotes are checked against exactly what the model was sent, even after newer versions exist.
- **Corrections are new rows, never overwrites.** `ExtractedValue.value` stays what the model read. A correction is a `Review` with a `correctedValue`, and the latest review wins.
- **Review state is derived, not stored.** No review means pending; a latest review that was copied means carried over; otherwise it is approved or corrected. There is no state column to drift out of step with the rows.

The database refuses bad rows even if the code has a bug:

| Constraint | What it stops |
|---|---|
| unique `(documentId, versionNumber)` | two uploads becoming the same version |
| unique `(versionId, field)` | a second run of a version duplicating values |
| primary key `(versionId, attempt)` on `ExtractionAttempt` | two records for one claim |
| check `value_or_gap` | a value without a quote, a gap without a reason or with a quote |
| check `correction_has_value` | a correction without a value, an approval with one |
| check `extracting_has_claim` | `extracting` without a `claimedAt`, which could never be detected as stuck |

Prisma's schema cannot express checks, so those three are hand-written SQL at the end of the init migration. Run `pnpm db:check` after any migration.

**PDFs are in Postgres** as a column of their version row. A file is saved with its version or not at all, there is one thing to back up, and the API and worker need no shared disk. The cost is a database that grows with every upload (each file is capped at 10 MB).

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

The worker parses the PDF (`unpdf`), stores that version's text, and asks the model for the type's expected fields with structured output. A value is kept only if its quote appears in that version's text (whitespace aside); otherwise it is a gap with a reason.

Measured with `claude-haiku-5-5` on the samples: about 5s per extraction (2 to 6s from claim to saved), and about $0.0015 to extract all four PDFs (7.3k tokens in, 1.6k out).

## Redis and Postgres

Postgres holds everything that matters: PDFs, text, statuses, errors, prompts, raw replies, values and reviews. Redis only wakes the worker. A job is a version id with an empty payload.

1. **Commit, then enqueue.** The API saves the version as `queued`, then adds the job without waiting for it, so an upload waits for neither Redis nor the model. A failed add is logged. Enqueuing before the commit could hand the worker a version that does not exist yet.
2. **Claim.** The worker moves `queued` to `extracting` in one conditional `UPDATE`, which sets `claimedAt` and adds one to `attempts`. A second delivery of the same version finds nothing to claim.
3. **Attempt fence.** `attempts` is never reset, so the number names the claim. Saving the text, the result or a failure requires `extracting` with that same number: a worker that was superseded, or presumed dead and replaced, cannot write. The check also runs right before the paid model call.
4. **Commit.** Values, carried reviews and the new status are written in one transaction, under a lock on the document row that reviews and new versions also take.

The **reconciler** (in the API, on boot and every 30s) makes Redis match Postgres. An `extracting` claim older than `STALE_AFTER_MS` (default two minutes, longer than the 90s cap on the model call) goes back to `queued`, or to `failed` once it has had `maxAttempts` (3). Then every `queued` version is enqueued again; the job id is the version id, so one already in the queue is not added twice. BullMQ's own retries are off: only Postgres decides what runs again. To watch a recovery sooner, put `STALE_AFTER_MS=20000` in `.env` and run `docker compose up -d`; keep it longer than one extraction takes, or live runs are treated as dead.

| If | Then |
|---|---|
| Redis is down | uploads still work; versions wait as `queued` until it is back |
| Redis is flushed | nothing is lost; the reconciler enqueues what is `queued` again |
| the worker dies | its claim goes stale and the version is requeued |
| Postgres goes away mid-extraction | the result cannot be saved; the claim goes stale and the version runs again |

**Errors are either terminal or transient.**

- **Terminal:** the document or the model is at fault (unreadable PDF, no text, refusal, cut-off or malformed reply, or an API error or timeout that outlasts the SDK's own retries). The version is `failed` with the reason, and a person retries. Retrying automatically would mostly repeat the failure, at a cost each time.
- **Transient:** our own side is at fault, as in the last two rows. The version is not failed for it; the reconciler runs it again, up to `maxAttempts`. So a database that keeps failing can cost up to `maxAttempts` paid calls, which is accepted.

`maxAttempts` limits only this crash recovery. A manual retry grants three more.

## Open decisions

- **A new version supersedes one still queued or extracting.** The older file is out of date, so rejecting the upload or finishing the old run first would only add waiting. The old version is marked `superseded` and any result is discarded.
- **Corrections are annotations, not replacements,** so the history stays and carry-over can compare with what was really extracted.
- **Polling, not SSE.** A status changes by itself only while something is queued or extracting, so the page polls every 2s then, with no open connection and no channel from worker to API. An idle page shows other people's uploads and retries only after a reload or a return to the tab.
- **`claude-haiku-5-5`.** One-page documents with five or six fields, each checked by a person. It has not been compared with a larger model.
- **Unknown document types are rejected at upload,** since there is no field list for them.

### What carries over

A field keeps its review when the new reading equals the previously *extracted* value (compared by type, so `$5,230.29` equals `5230.29`) **and** the previously reviewed quote is still in the new text. "Previous" is the latest earlier version that was extracted.

- **Both, because either alone can pass a real change:** the words around a number can change, and an old line can survive beside a new amendment.
- **The old quote is compared with the new text,** so it does not matter how the model quotes each time.
- **Whole lines stay whole.** If the reviewed quote was one or more complete lines, it must still be, so `Total Due: $5,230.29` does not carry to `Total Due: $5,230.29 CAD`. The cost: a paragraph that re-wraps can send an unchanged sentence back.
- **The extracted value, not the correction,** or every corrected field would come back each time.
- **Long quotes are deliberate.** The model is asked for the whole line or sentence that states a value, so some quotes are whole clauses, and two fields can share one. Any edit inside a reviewed quote sends the field back to review, even if its value did not change. Too strict costs an extra review now and then; too loose lets a changed value slip through as approved.
- **Gaps never carry over.** A gap has no quote, so nothing shows that the relevant text is unchanged. A value typed into a gap has to be entered again; the old one is shown beside it.

## Known issues

- A real quote attached to a wrong value passes the evidence check. The reviewer is the check for that.
- A quote taken from inside a line (a sentence in a paragraph, say) is matched wherever it appears, so words added next to it do not send the field back. On the samples, 4 of 15 quotes were like this.
- An extraction interrupted by a crash or restart keeps showing `extracting` until it is recovered: with the defaults, up to about 2.5 minutes.
- With Redis down, the worker's graceful shutdown hangs. Docker kills it after its 10s grace period, and the reconciler recovers any extraction that was in flight.

## Cut, and what next

Cut: deployment, authentication (so a review does not record who made it), highlighting the quote within the document, and OCR.

Next:

- **Highlighting.** Each version's text and each value's quote are already stored. The API still has to send the text, and the UI to find the quote in it (the match ignores whitespace, so positions must be mapped back).
- **OCR.** A scanned PDF fails today. OCR brings a new risk: a misread character is in the parsed text too, so the evidence check passes it. The reviewer would need to see the page, which the app does not show.

## At 10,000 documents

- **Pagination,** the first thing to hurt. `GET /documents` returns every document and reads the values behind each one's progress, and every open list polls it while anything is in progress. "Needs review first" is sorted in the browser, so with pages it has to move into the query, probably with a stored pending count.
- **SSE with Redis pub/sub** instead of polling. Whatever changes a status publishes it, and the API passes it on. Pub/sub drops what nobody hears, so a page refetches when it reconnects; Postgres stays the truth.
- **More workers.** They hold no state, and the claim already keeps two off one version. The model's rate limit becomes the ceiling. A limit that outlasts the SDK's retries fails the version today, so it would need a delayed retry instead.
- **PDFs in S3,** with the key on the version row. That gives up "saved with its version or not at all": upload the file, then insert the row, and sweep files that never got one.
- **A prompt version on each attempt, not the whole request.** The request can be rebuilt from it and the version's stored text; today every attempt stores that text again.
- **Prompt caching** for the instructions and schema, the parts that repeat. The field list would move ahead of the document text. The gain is small at one page each (10,000 extractions cost about $4), so measure before counting on it.
