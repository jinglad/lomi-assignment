#!/bin/sh
# Applies the migrations to a scratch database on the compose Postgres and asserts the constraints.
# Needs `docker compose up` (or at least the postgres service) running.
set -eu
cd "$(dirname "$0")/../../.."

run_psql() {
  docker compose exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -qtA "$@"
}

run_psql -d postgres -c 'DROP DATABASE IF EXISTS constraint_checks' -c 'CREATE DATABASE constraint_checks'
cat packages/db/prisma/migrations/*/migration.sql packages/db/checks/constraints.sql | run_psql -d constraint_checks
run_psql -d postgres -c 'DROP DATABASE constraint_checks'
echo 'all constraint checks passed'
