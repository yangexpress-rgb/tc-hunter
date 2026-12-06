#!/usr/bin/env bash
# One-time setup of TC Hunter on this Mac (docs/mac.md). Safe to run again: it keeps an existing .env.
#   1. writes deploy/mac/.env with fresh database passwords
#   2. makes the backup key (~/tc-hunter-backup.key) and the backup folder
#   3. builds the app image and starts the database
# Then run import-from-railway.sh (or, for an empty TC Hunter, `./setup.sh --fresh` makes new keys).
set -euo pipefail
cd "$(dirname "$0")"
DC=(docker compose -f compose.yaml)
umask 077

docker info >/dev/null 2>&1 || { echo "Docker isn't running. Open Docker Desktop, then run this again."; exit 1; }

set_var() {  # set_var NAME VALUE: replace or add NAME=VALUE in .env (values may hold / + =)
  local name="$1" value="$2"
  NAME="$name" VALUE="$value" awk 'BEGIN{n=ENVIRON["NAME"]; v=ENVIRON["VALUE"]; done=0}
    index($0, n"=")==1 {print n"="v; done=1; next} {print} END{if(!done) print n"="v}' .env > .env.tmp
  mv .env.tmp .env
}
get_var() { grep -E "^$1=" .env | head -1 | cut -d= -f2-; }

if [ ! -f .env ]; then
  cp .env.example .env
  set_var DB_OWNER_PASSWORD "$(openssl rand -hex 32)"
  set_var DB_APP_PASSWORD "$(openssl rand -hex 32)"
  set_var TC_BACKUP_FOLDER "$HOME/TC-Hunter-Backups"
  echo "Wrote deploy/mac/.env"
fi
if [ "${1:-}" = "--fresh" ] && [ -z "$(get_var TC_MASTER_KEY)" ]; then
  set_var TC_MASTER_KEY "$(openssl rand -base64 32)"
  set_var TC_VAULT_KEY "$(openssl rand -base64 32)"
  echo "Made new TC_MASTER_KEY and TC_VAULT_KEY: save both in your password manager."
fi

backup_folder="$(get_var TC_BACKUP_FOLDER)"; backup_folder="${backup_folder:-$HOME/TC-Hunter-Backups}"
mkdir -p "$backup_folder"

echo "Building TC Hunter (a few minutes the first time)…"
"${DC[@]}" build app

if [ -z "$(get_var BACKUP_AGE_RECIPIENT)" ]; then
  key="$HOME/tc-hunter-backup.key"
  if [ ! -f "$key" ]; then
    docker run --rm --entrypoint age-keygen tc-hunter-mac-app > "$key" 2>/dev/null
    chmod 600 "$key"
    echo "Made the backup key $key: save a copy in your password manager. Without it nobody can open the backups."
  fi
  set_var BACKUP_AGE_RECIPIENT "$(grep -o 'age1[0-9a-z]*' "$key" | head -1)"
fi

"${DC[@]}" up -d db
echo "Ready. Next: ./import-from-railway.sh (copies your data), or '${DC[*]} up -d' for an empty TC Hunter."
