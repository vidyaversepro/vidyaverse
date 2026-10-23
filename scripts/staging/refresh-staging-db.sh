#!/usr/bin/env bash
# Refresh the staging database from production, anonymised (H5).
#
# Real data never reaches a database the staging app serves: the dump is
# restored into <staging>_incoming, migrated, anonymised there, and only then
# renamed into place. The dump is streamed, never written to disk.
#
# Run on the VPS, from a checkout of the commit staging runs (so the
# anonymiser's policy matches the schema), with backend dependencies installed:
#
#   PROD_DATABASE_URL=postgresql://...@prod-db:5432/vidyaverse \
#   STAGING_ADMIN_URL=postgresql://...@staging-db:5432/postgres \
#   STAGING_DB=vidyaverse_staging \
#   STAGING_PASSWORD='<12+ chars, shared with the team>' \
#   KEEP_EMAILS='you@school.in,qa@school.in' \
#   scripts/staging/refresh-staging-db.sh
#
# Stop the staging backend before the swap step when asked (it holds
# connections to the old database); start it again afterwards. For an
# unattended run, stop it first and set SWAP_CONFIRMED=1.
set -euo pipefail

: "${PROD_DATABASE_URL:?set PROD_DATABASE_URL (read-only user is enough)}"
: "${STAGING_ADMIN_URL:?set STAGING_ADMIN_URL (a superuser URL on the staging server, database postgres)}"
: "${STAGING_DB:?set STAGING_DB (e.g. vidyaverse_staging)}"
: "${STAGING_PASSWORD:?set STAGING_PASSWORD}"

case "$STAGING_DB" in
  *staging*) ;;
  *) echo "refusing: STAGING_DB must contain 'staging'"; exit 1 ;;
esac

INCOMING="${STAGING_DB}_incoming"
OLD="${STAGING_DB}_old"
# Same server and credentials as the admin URL, another database.
db_url() { node -e 'const u=new URL(process.argv[1]); u.pathname="/"+process.argv[2]; console.log(u.toString())' "$STAGING_ADMIN_URL" "$1"; }
INCOMING_URL="$(db_url "$INCOMING")"

prod_host="$(node -e 'const u=new URL(process.argv[1]); console.log(u.hostname+":"+(u.port||5432)+u.pathname)' "$PROD_DATABASE_URL")"
staging_host="$(node -e 'const u=new URL(process.argv[1]); console.log(u.hostname+":"+(u.port||5432)+"/"+process.argv[2])' "$STAGING_ADMIN_URL" "$INCOMING")"
if [ "$prod_host" = "$staging_host" ]; then echo "refusing: incoming database is the production database"; exit 1; fi

psql_admin() { psql "$STAGING_ADMIN_URL" -v ON_ERROR_STOP=1 -qAt -c "$1"; }

echo "1/5 fresh $INCOMING"
psql_admin "DROP DATABASE IF EXISTS \"$INCOMING\" WITH (FORCE)"
psql_admin "CREATE DATABASE \"$INCOMING\""

echo "2/5 stream production into $INCOMING"
pg_dump --format=custom --no-owner --no-privileges "$PROD_DATABASE_URL" \
  | pg_restore --no-owner --no-privileges --exit-on-error -d "$INCOMING_URL"

cd "$(dirname "$0")/../../backend"

echo "3/5 migrate $INCOMING to this commit's schema"
DATABASE_URL="$INCOMING_URL" npx prisma migrate deploy

echo "4/5 anonymise $INCOMING"
STAGING_PASSWORD="$STAGING_PASSWORD" npx tsx src/scripts/anonymise-snapshot.ts \
  --target "$INCOMING_URL" --confirm "$INCOMING" --apply ${KEEP_EMAILS:+--keep-emails "$KEEP_EMAILS"}

echo "5/5 swap into $STAGING_DB"
if [ "${SWAP_CONFIRMED:-}" != "1" ]; then
  if ! read -r -p "Stop the staging backend now, then press Enter to swap... " _; then
    echo "No confirmation. $INCOMING is anonymised and ready; swap not done (rerun with SWAP_CONFIRMED=1 once the backend is stopped)."
    exit 1
  fi
fi
psql_admin "DROP DATABASE IF EXISTS \"$OLD\" WITH (FORCE)"
if [ "$(psql_admin "SELECT 1 FROM pg_database WHERE datname = '$STAGING_DB'")" = "1" ]; then
  psql_admin "ALTER DATABASE \"$STAGING_DB\" RENAME TO \"$OLD\""
fi
psql_admin "ALTER DATABASE \"$INCOMING\" RENAME TO \"$STAGING_DB\""
psql_admin "DROP DATABASE IF EXISTS \"$OLD\" WITH (FORCE)"
echo "Done. Start the staging backend. Sign in with a kept email (or any user) and STAGING_PASSWORD."
