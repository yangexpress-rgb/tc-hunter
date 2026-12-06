#!/usr/bin/env bash
# Copies TC Hunter's live data from Railway onto this Mac (docs/mac.md). Needs the Railway CLI,
# signed in (`railway login`), and setup.sh already run. Replaces whatever the Mac copy holds.
#   1. copies the two keys and sign-in settings from Railway into .env (never printed; no AI key: Yong 2026-12-06 stays on No AI)
#   2. dumps the Railway database from inside the Railway service (it never gets a public address)
#   3. copies the vault (Gmail app password, employer-site passwords) and the welcome video
#   4. loads all of it into the Mac copy and starts it on http://localhost:3310
# Railway's app must be running (the copy is made from inside it); stop it straight after (docs/mac.md).
set -euo pipefail
cd "$(dirname "$0")"
DC=(docker compose -f compose.yaml)
PROJECT="${RAILWAY_PROJECT_ID:-050cdcd3-1273-46d8-adda-46c6ddf4e80b}"
SERVICE="${RAILWAY_SERVICE:-tc-hunter}"
umask 077

[ -f .env ] || { echo "Run ./setup.sh first."; exit 1; }
command -v railway >/dev/null || { echo "Install the Railway CLI (brew install railway) and run 'railway login'."; exit 1; }
railway link --project "$PROJECT" --environment production --service "$SERVICE" >/dev/null

set_var() {
  NAME="$1" VALUE="$2" awk 'BEGIN{n=ENVIRON["NAME"]; v=ENVIRON["VALUE"]; done=0}
    index($0, n"=")==1 {print n"="v; done=1; next} {print} END{if(!done) print n"="v}' .env > .env.tmp
  mv .env.tmp .env
}
rssh() { railway ssh --project "$PROJECT" --environment production --service "$SERVICE" -- "$@"; }
# The database is read from inside Railway's Postgres service (it has pg_dump and psql; the app image may not).
DB_SERVICE="${RAILWAY_DB_SERVICE:-Postgres}"
dbssh() { railway ssh --project "$PROJECT" --environment production --service "$DB_SERVICE" -- "$@"; }

COUNTS_SQL="select 'user_account' t, count(*) from user_account union all select 'applicant', count(*) from applicant union all select 'job_posting', count(*) from job_posting union all select 'match', count(*) from match union all select 'application', count(*) from application union all select 'document', count(*) from document union all select 'answer_bank_item', count(*) from answer_bank_item union all select 'standing_answer', count(*) from standing_answer union all select 'resume_file', count(*) from resume_file union all select 'application_stage_event', count(*) from application_stage_event order by 1"
work="$(pwd)/import"
keep="$(grep -E '^TC_BACKUP_FOLDER=' .env | cut -d= -f2-)"; keep="${keep:-$HOME/TC-Hunter-Backups}/railway-final-$(date +%Y%m%d-%H%M%S)"
rm -rf "$work"; mkdir -p "$work"
trap 'rm -rf "$work"' EXIT

echo "1/4 Keys and settings from Railway…"
railway variables --service "$SERVICE" --environment production --json > "$work/vars.json"
for k in TC_MASTER_KEY TC_VAULT_KEY REMEMBER_DEVICE_DAYS REQUIRE_MFA TC_PROMPT_CACHE TC_REQ_BATCH; do
  v="$(K="$k" node -e 'const v=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[process.env.K]; process.stdout.write(v ?? "")' "$work/vars.json")"
  [ -n "$v" ] && set_var "$k" "$v"
done
rm -f "$work/vars.json"

echo "2/4 Database (dumped inside Railway)…"
# base64 keeps the binary dump intact through the terminal connection; \r and banner lines are dropped.
dbssh sh -c 'pg_dump --format=custom --no-owner -d "${PGDATABASE:-railway}" | base64 -w 76; echo "#END $(pg_dump --version)"' \
  | tr -d '\r' > "$work/db.b64"
grep -q '^#END ' "$work/db.b64" || { echo "The database copy didn't finish. Nothing on this Mac was changed."; exit 1; }
grep -E '^[A-Za-z0-9+/=]+$' "$work/db.b64" | base64 -D > "$work/db.dump"
echo "   $(wc -c < "$work/db.dump" | tr -d ' ') bytes"
# Keep the final Railway dump (and its checksum and row counts) beside the backups, off Railway for good.
mkdir -p "$keep"
cp "$work/db.dump" "$keep/railway.dump"
( cd "$keep" && shasum -a 256 railway.dump > railway.dump.sha256 && wc -c < railway.dump | tr -d ' ' > railway.dump.size )
dbssh sh -c "psql -d \"\${PGDATABASE:-railway}\" -At -F ' ' -c \"$COUNTS_SQL\"" | tr -d '\r' | grep -E '^[a-z_]+ [0-9]+$' > "$keep/counts-railway.txt" \
  || echo "   (couldn't read Railway's row counts; the dump is kept, carrying on)"
echo "   kept in $keep (sha256 $(cut -c1-16 "$keep/railway.dump.sha256")…)"

echo "3/4 Vault and welcome video…"
rssh sh -c 'cd /data && tar -czf - vault media | base64 -w 76; echo "#END $(find vault media -type f | wc -l)"' \
  | tr -d '\r' > "$work/files.b64"
want="$(grep '^#END ' "$work/files.b64" | awk '{print $2}')"
[ -n "$want" ] || { echo "The vault copy didn't finish. Nothing on this Mac was changed."; exit 1; }
grep -E '^[A-Za-z0-9+/=]+$' "$work/files.b64" | base64 -D > "$work/files.tgz"
got="$(tar -tzf "$work/files.tgz" | grep -vc '/$' || true)"
[ "$got" = "$want" ] || { echo "Vault copy incomplete ($got of $want files). Nothing on this Mac was changed."; exit 1; }
echo "   $got files"

echo "4/4 Loading into the Mac copy…"
"${DC[@]}" stop app >/dev/null 2>&1 || true
"${DC[@]}" up -d --wait db
"${DC[@]}" exec -T db psql -U tc_owner -d postgres -v ON_ERROR_STOP=1 -q \
  -c "DROP DATABASE IF EXISTS tc_hunter WITH (FORCE)" -c "CREATE DATABASE tc_hunter OWNER tc_owner" \
  -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tc_app') THEN CREATE ROLE tc_app NOLOGIN NOBYPASSRLS; END IF; END \$\$"
"${DC[@]}" exec -T db pg_restore -U tc_owner -d tc_hunter --no-owner --exit-on-error < "$work/db.dump"
"${DC[@]}" run --rm --no-deps -T --user root --entrypoint sh -v "$work:/import:ro" app \
  -c 'rm -rf /data/vault /data/media && tar -C /data -xzf /import/files.tgz && chown -R 1000:1000 /data'
"${DC[@]}" up -d app

printf "Starting"
for _ in $(seq 1 60); do
  if curl -fsS "http://localhost:${TC_PORT:-3310}/api/health" >/dev/null 2>&1; then
    "${DC[@]}" exec -T db psql -U tc_owner -d tc_hunter -At -F ' ' -c "$COUNTS_SQL" > "$keep/counts-mac.txt"
    if diff -q "$keep/counts-railway.txt" "$keep/counts-mac.txt" >/dev/null; then echo "Row counts match Railway."; else echo "ROW COUNTS DIFFER:"; diff "$keep/counts-railway.txt" "$keep/counts-mac.txt" || true; fi
    echo; echo "Done. Open http://localhost:${TC_PORT:-3310} and sign in as before."; exit 0
  fi
  printf "."; sleep 3
done
echo; echo "TC Hunter didn't answer yet. Look at: docker compose -f deploy/mac/compose.yaml logs --tail 80 app"; exit 1
