#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
root="$PWD"
export NEXT_TELEMETRY_DISABLED=1

npm run typecheck --prefix booking-frontend
for suite in homepage properties property-detail; do
  npm run "test:$suite" --prefix booking-frontend
done
(
  cd frontend
  ./node_modules/.bin/vitest run --cache=false src/lib/guestSiteInquiryProperty.test.ts src/lib/guestSitePropertyEditor.test.ts
)
(
  cd backend
  ./node_modules/.bin/tsc --noEmit --incremental false
  for name in contact_messages property_merchandising stay_policies; do
    env -i PATH="$PATH" HOME="$HOME" CI=true node -r ts-node/register/transpile-only "scripts/tests/test_guest_site_${name}.ts"
  done
)

# Validate the standard migrator's source guards without loading its hosted DB configuration.
node --input-type=module <<'JS'
import fs from 'node:fs';
import assert from 'node:assert/strict';
const runner = fs.readFileSync('scripts/dev-preview-db.mjs', 'utf8');
const sql = fs.readFileSync('backend/scripts/migrations/20261202_guest_site_first_publication.sql', 'utf8');
const transaction = runner.match(/if \(!\/(.*)\/([a-z]*)\.test\(sql\)\) throw new Error\('migration must own an explicit transaction'\)/);
const marker = runner.match(/const markerMatch = sql\.match\(\/(.*)\/([a-z]*)\)/);
assert(transaction && marker, 'Could not locate the standard migration parser guards');
assert(new RegExp(transaction[1], transaction[2]).test(sql), 'Standard migrator rejects the transaction');
assert.equal(sql.match(new RegExp(marker[1], marker[2]))?.[1], '20261202_guest_site_first_publication');
JS

# Always initialize a new empty cluster, accessible only through its private socket.
pg_bin="${GUEST_SITE_PG_BIN:-$(pg_config --bindir)}"
"$pg_bin/initdb" --version | grep -Eq ' 16([.]|$)'
tmp="$(mktemp -d /tmp/mzguest-ci.XXXXXX)"
pg_env() { env -i PATH="$PATH" HOME="$HOME" LC_ALL=C "$@"; }
cleanup() {
  if [[ -s "$tmp/data/postmaster.pid" ]]; then
    pg_env "$pg_bin/pg_ctl" -D "$tmp/data" -w -m fast stop
  fi
}
trap cleanup EXIT
pg_env "$pg_bin/initdb" -D "$tmp/data" -A trust --no-locale
pg_env "$pg_bin/pg_ctl" -D "$tmp/data" -l "$tmp/postgres.log" -o "-c listen_addresses='' -k $tmp" -w start
pg_env "$pg_bin/psql" -X -h "$tmp" -d postgres -v ON_ERROR_STOP=1 -f "$root/backend/scripts/tests/test_guest_site_first_publication.sql"

# Separate private fixture; never use DATABASE_URL or hosted credentials.
pg_env "$pg_bin/createdb" -h "$tmp" guest_site_editorial_test
pg_env "$pg_bin/psql" -X -h "$tmp" -d guest_site_editorial_test -v ON_ERROR_STOP=1 \
  -c 'CREATE TABLE schema_migrations (version text PRIMARY KEY);' \
  -f "$root/backend/scripts/migrations/20261001_guest_site_public_content_schema.sql"
(
  cd backend
  pg_env node -r ts-node/register/transpile-only scripts/tests/test_guest_site_editorial.cjs "$tmp"
)
