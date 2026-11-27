# Lomi Labs take-home: Senior Full Stack Engineer

## Brief

- [../take-home-assignment/README.md](../take-home-assignment/README.md) is the source of truth. That repo is read-only.
- [fixtures/](fixtures/) is our copy of the brief's fixtures (sample PDFs, `documents.json`, `expected-fields.json`). It lives here because `docker compose up` seeds from it and Docker can't read outside the build context.

## Stack

- pnpm + Turborepo
- `apps/api`: NestJS (HTTP + reconciler)
- `apps/worker`: NestJS, standalone BullMQ processor
- `apps/web`: Vite + React + TanStack Query
- `packages/db`: Prisma + Postgres
- `packages/core`: pure logic, no I/O
- `packages/shared`: zod schemas, DTOs
- BullMQ + Redis
- Anthropic SDK with structured output
- Vitest

## Design rules

- Postgres is the only source of truth; Redis only wakes workers.
- BullMQ `jobId` = `versionId`; enqueue only after the DB commit.
- A reconciler re-enqueues `queued` / stale-`extracting` versions on boot and every 30s (covers restarts, crashes, Redis `FLUSHALL`).
- The worker claims via a conditional `UPDATE` and writes values + status in one transaction; `unique(versionId, field)` prevents duplicates.
- Evidence must appear verbatim in that version's parsed text (whitespace-normalized), otherwise it's a gap with `value: null` + a reason. Never guess.
- Corrections are append-only `Review` rows; effective value = `corrected ?? extracted`.
- Carry-over: same field + same normalized evidence + same value -> `carried_over`. Invoice v2 must leave exactly `due_date` and `total_amount` pending.
- A new version uploaded mid-extraction supersedes the old one; nothing is ever deleted.

## Working agreement

- Work in phases and stop after each one for my review.
- Keep business logic in `packages/core`, with tests.
- No new libraries or infrastructure without asking.
- Prefer simple and explainable over clever.
