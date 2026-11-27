#!/bin/sh
# Integration tests, run inside the app image against the compose Postgres (scratch database) and Redis
# (private queues). Needs `docker compose up`.
set -eu
cd "$(dirname "$0")/.."

run_psql() {
  docker compose exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -q "$@"
}

run_psql -c 'DROP DATABASE IF EXISTS lomi_itest' -c 'CREATE DATABASE lomi_itest'
# One file at a time: they share the scratch database.
docker compose run --build --rm --no-deps -T \
  -e DATABASE_URL=postgresql://postgres:postgres@postgres:5432/lomi_itest \
  api sh -c 'cd packages/db && node_modules/.bin/prisma migrate deploy && cd /app &&
    node_modules/.bin/vitest run --dir . --no-file-parallelism itest'
run_psql -c 'DROP DATABASE lomi_itest'
