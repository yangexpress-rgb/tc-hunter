# Running TC Hunter on Yong's Mac

Yong, 2026-12-06: TC Hunter moves back from Railway to Yong's Mac, and Railway is removed once the
Mac copy has been used for a few days. It runs the **same one-container image Railway ran**
(`deploy/railway/Dockerfile`: web app, worker, applying browser, outbound gates, nightly backup) plus
its own Postgres 18, under Docker Desktop. Files: `deploy/mac/`.

| | |
| --- | --- |
| Address | **http://localhost:3310** (port 3000 is Trading Magician's) |
| Who can open it | Only this Mac (the port listens on 127.0.0.1). Yong chose "just me for now": Leo's account and data are kept, with no way in until one is added (see below). |
| Settings | `deploy/mac/.env`, made by `setup.sh`, never committed |
| Data | Docker volumes `tc-hunter-mac_db` (database) and `tc-hunter-mac_data` (vault, welcome video) |
| Backups | every night at 03:15 UTC, encrypted to `~/tc-hunter-backup.key`, 30 days kept, into `TC_BACKUP_FOLDER`. On Yong's Mac that is an iCloud Drive folder (`~/Library/Mobile Documents/com~apple~CloudDocs/TC-Hunter-Backups`), so a copy lives off the Mac; the files are age-encrypted before iCloud sees them. |
| Desktop app | 0.3.0 and later open http://localhost:3310 |

The Mac must be on and awake for scheduled searches, email checks and applying. When it sleeps, they
wait and run when it wakes. Docker Desktop must be set to start when you log in (Docker Desktop ›
Settings › General › *Start Docker Desktop when you sign in*); the two containers restart by themselves.

Workday's security check was aimed at Railway's address. From the Mac the server reads Workday boards
directly too; the desktop app's reader still runs as before.

## One-time setup

From a clone outside iCloud-synced folders (e.g. `~/tc-hunter`):

```sh
cd ~/tc-hunter && git pull
deploy/mac/setup.sh                # .env with new database passwords, backup key, builds the image
deploy/mac/import-from-railway.sh  # keys + database + vault from Railway, then starts on :3310
```

`setup.sh` makes `~/tc-hunter-backup.key`. Save a copy in your password manager, together with
`TC_MASTER_KEY` and `TC_VAULT_KEY` from `deploy/mac/.env`. Without the two keys the personal fields and
vault can't be read; without the backup key the backups can't be opened.

### Switching over from Railway

1. Run `deploy/mac/import-from-railway.sh` while Railway's app is still running: it dumps the database
   from *inside* that app (the database never gets a public address) and copies the vault and welcome
   video out of the app's volume, so the app must be up. The dump is one consistent snapshot.
2. Straight after, stop Railway's app so it doesn't keep searching or applying: `railway down --service
   tc-hunter --yes` (undo: `railway redeploy --service tc-hunter`). Railway's database stays as it is.
   Anything Railway did in the minute between the two steps (at most a few scanned jobs) isn't copied.
3. Open http://localhost:3310 and sign in as before. Passkeys and "remember this device" are tied to the
   address, so add them again if you use them.
4. Stop the old pre-Railway stack if it's still running: `docker compose -p tc-hunter stop` (its
   volumes stay until you remove them).
5. After a few days of use, and only with Yong's OK, delete the Railway project.

TC Hunter stays on **No AI** (Yong, 2026-12-06): the import doesn't copy Railway's Anthropic key, and
nothing on the Mac needs an AI key to start.

## Day to day

- **Updates:** `cd ~/tc-hunter && git pull && docker compose -f deploy/mac/compose.yaml up -d --build`.
  Migrations run at every start.
- **Logs:** `docker compose -f deploy/mac/compose.yaml logs --tail 100 app`
- **Stop / start:** `docker compose -f deploy/mac/compose.yaml stop` / `up -d`
- **Applying for you off:** set `TC_APPLY_BROWSER=off` in `deploy/mac/.env`, then `up -d`.
- **Backup now:** `docker compose -f deploy/mac/compose.yaml exec app env VAULT_DIR=/data/vault BACKUP_DIR=/backups bash /usr/local/bin/backup.sh`
- **Restore:** `deploy/backup/restore.sh <file.tar.age> ~/tc-hunter-backup.key <empty db url> <vault dir>`,
  run inside the app image, then start with the same two keys (see "Restore drill" in `deploy.md`).

## Giving Leo a way in later

Two ways, both without opening anything on the router:

- **Tailscale** (from anywhere): install Tailscale on the Mac and Leo's device, run
  `tailscale serve --bg 3310`, set `TC_PUBLIC_ORIGIN` to the `https://<mac>.<tailnet>.ts.net` address and
  `TC_INSECURE_COOKIES=false`, then `up -d`.
- **Home Wi-Fi only:** publish the port on the network (`"3310:3000"` in `compose.yaml`) and use the Mac's
  local address. The sign-in then travels without HTTPS on the home network, so Tailscale is preferred.

## Why the sign-in cookie isn't HTTPS-only here

`http://localhost` has no HTTPS, so `TC_INSECURE_COOKIES=true` in `.env`. Only this Mac can reach the
port. Turn it back to `false` when TC Hunter is opened over HTTPS.
