# Lomi Labs take-home: Senior Full Stack Engineer

## Brief

- [../take-home-assignment/README.md](../take-home-assignment/README.md) is the source of truth. That repo is read-only.
- [fixtures/](fixtures/) is our copy of the brief's fixtures (sample PDFs, `documents.json`, `expected-fields.json`). It lives here because `docker compose up` seeds from it and Docker can't read outside the build context.

## Stack

- Node 24
- pnpm + Turborepo
- TypeScript 5.9 (7 is outside what typescript-eslint supports), ESM everywhere, ESLint, exact version pins
- `apps/api`: NestJS (HTTP + reconciler)
- `apps/worker`: plain TypeScript BullMQ processor (no NestJS)
- `apps/web`: Vite + React + TanStack Query, served by nginx, which proxies `/api` to the API
- `packages/db`: Prisma 6.19.3, pinned (npm's `latest` is an 8.0 release candidate) + Postgres
- `packages/core`: pure logic, no I/O
- `packages/shared`: zod schemas, DTOs
- BullMQ 5 + Redis (BullMQ 6 needs a separately installed Redis client)
- `unpdf` 2.2.3 for PDF text. Needs Node 22+ (it crashes on Node 20).
- `@anthropic-ai/sdk` with structured output. `EXTRACTION_BASE_URL` points it elsewhere (the scenarios use a fake model). Model from `EXTRACTION_MODEL` (not `ANTHROPIC_MODEL`, which Claude Code uses), default `claude-haiku-5-5` (one-page docs with 5-6 fields don't need a big model).
- Vitest
- Images stay multi-arch: no `platform:` pins; reviewers will likely run x86.

## Out of scope

Deployment, auth, highlighting the quote inside the full document, S3-style storage.

## Design rules

### Storage and queue

- Postgres is the only source of truth; Redis only wakes workers. PDFs, parsed text, errors, prompts and raw LLM responses live in Postgres.
- BullMQ `jobId` = `versionId`, with `removeOnComplete` and `removeOnFail` (while a job exists, even a finished one, `add` with its id does nothing). No BullMQ retries.
- Enqueue only after the DB commit, without awaiting it in the request. Always catch and log the error; the reconciler is the safety net.
- Containers have a restart policy.
- Seeding is idempotent: upsert by the manifest's ids, version 1 only.

### Job lifecycle

- Statuses: `queued`, `extracting`, `extracted`, `failed`, `superseded` (never on a current version).
- The worker claims with a conditional `UPDATE` from `queued` only: sets `claimedAt`, increments `attempts`.
- `attempts` is never reset. Success and failure writes require `status = extracting` and the same `attempts`.
- The whole LLM call is capped at 90s. Stale = `extracting` with `claimedAt` older than `STALE_AFTER_MS` (default 2 minutes). No heartbeat.
- Right before the LLM call the worker re-checks its claim (`saveParsedText`) and bails if superseded or taken over.
- Reconciler (on boot and every 30s): stale -> `queued`, or `failed` if `attempts >= maxAttempts`; then re-enqueue every `queued` version.
- `maxAttempts` (default 3) only bounds recovery of stale (crashed) runs.
- No auto-retry for errors: crash -> reconciler; transient API errors -> SDK retries; everything else (broken PDF, refusal, bad reply) -> `failed` + manual retry. It would fail the same way again and cost money.
- Values + status are written in one transaction; `unique(versionId, field)` prevents duplicates.
- `GET /documents` lists every document with its current version, status and review progress.
- Retry: `POST /documents/:id/retry`, `failed` -> `queued`, latest version only; sets `maxAttempts = attempts + 3`.

### Extraction and evidence

- Parse in the worker, never during upload. Send the model exactly the stored parsed text, not the PDF.
- Parse error, empty text, refusal, truncated or malformed reply -> `failed` with `error`, never gaps. These are terminal.
- Our own infrastructure errors (database gone mid-write) are transient: they propagate, the claim goes stale and the reconciler retries it. Never mark a version `failed` for them. (A persistent DB error can cost up to `maxAttempts` paid calls; accepted.)
- Keep quotes long (the whole line or sentence). Deliberate: too strict means an extra review, too loose lets a changed value pass as approved.
- One row per expected field (from `fixtures/expected-fields.json`), not per item the model returns.
- Evidence must be non-empty and appear verbatim in that version's parsed text (whitespace-normalized), otherwise it's a gap with `value: null` + a reason. Never guess.
- Every claim creates an `ExtractionAttempt` row (`versionId`, `attempt`, `prompt`, `rawResponse`, `error`, `startedAt`, `finishedAt`). The worker fills it in even when its result is discarded. `DocumentVersion` holds no prompt or raw response.
- Known limit (say so in the README): a real quote with a wrong value passes; the reviewer catches it.

### Versions, reviews, carry-over

- A new version supersedes `queued` / `extracting` ones in the same transaction that creates it. Nothing is ever deleted, and old versions stay readable through the API.
- `unique(documentId, versionNumber)`.
- Upload, review and extraction commit all lock the `Document` row first.
- Reviews are allowed only on the latest `extracted` version. The rule is `reviewableVersion` in `packages/core`; the API enforces it, and views, progress and the UI follow it. Progress counts describe that version.
- Corrections are append-only `Review` rows; effective value = `corrected ?? extracted`.
- Carry-over is computed inside the commit, against the latest earlier `extracted` version (not necessarily N-1). A field is carried when both hold:
  - the new value equals the previous **extracted** value (never the correction), normalized by type (money, date, percent, number; strings ignore case);
  - the previous quote appears in the new parsed text (whitespace-normalized). If it was one or more whole lines of the previous text, it must still be whole lines.
- A carried row keeps the previous quote, and the previous latest review is copied with `carriedFromReviewId`.
- Each value links to the previous one with `previousValueId`.
- Unreviewed values stay pending; gaps never carry over (deliberate).
- With v1 fully reviewed, invoice v2 must leave exactly `due_date` and `total_amount` pending.

## Where things are

- All version status changes and reviews: `packages/db/src/lifecycle.ts`. Add new transitions there, guarded.
- Pure extraction rules (prompt, reply validation, evidence check, carry-over): `packages/core`. The model call: `apps/worker/src/llm.ts`.
- UI: `apps/web/src`. Ordering and wording live in `view-model.ts` (tested); two pages routed by URL hash; plain CSS, no component or router library.
- `pnpm test` (unit, mocked model), `pnpm test:integration` (needs the stack), `pnpm scenarios` (restart, kill and `FLUSHALL` with a fake model, about 3 minutes).
- `pnpm e2e`: UI click-through in installed Chrome on a throwaway stack with the fake model (`scripts/e2e/`, no npm dependencies, a few minutes).
- Never run tests or scenarios against the real API; real calls are deliberate and few.

## Working agreement

- Work in phases and stop after each one for my review.
- Keep business logic in `packages/core`, with tests.
- No new libraries or infrastructure without asking.
- Prefer simple and explainable over clever.
- No raw domain strings or unnamed numbers in source: values from `@lomi/shared`, `Prisma.SortOrder` for sorting, a named const for numbers. `pnpm lint` enforces it (`eslint.config.js`). Not covered: UI and error text, library syntax (routes, event names, JSON Schema), tests.
- Never print `.env` or its values (including via `docker compose config`): session logs get published.
- `pnpm db:check` re-runs the DB constraint checks against the compose Postgres. Run it after any migration.
