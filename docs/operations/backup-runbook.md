# Production backup and restore (free-plan arrangement)

Neon free keeps 6 hours of history, so an independent daily dump covers the 24-hour recovery target (RPO). Restoring within 8 hours (RTO) is a manual procedure below.

## What runs

`.github/workflows/backup.yml` dumps the production database each day at 02:00 Oman time, encrypts it with AES-256 and keeps it for 30 days as a GitHub Actions artifact. The run fails (and GitHub emails the owner) when the dump fails. Scheduled workflows run from `main`, so this starts after the first release to `main`.

One-time setup by the owner (never paste these values in chat):

1. In Neon, create a read-only role on the production branch (e.g. `afe_backup`) and copy its connection string.
2. In GitHub, Settings, Secrets and variables, Actions: add `BACKUP_DATABASE_URL` (that string) and `BACKUP_PASSPHRASE` (a long random passphrase, also stored in your password manager: without it a backup cannot be opened).
3. Run the workflow once from the Actions tab and confirm it succeeds.

## Restore the database (never over production without the owner's written approval)

1. Download the newest `afe-db-backup` artifact and unzip it.
2. `gpg --output afe.dump --decrypt afe-<time>.dump.gpg` (enter the passphrase).
3. Create a new empty Neon branch or project and restore there: `pg_restore --no-owner --dbname="<new connection string>" afe.dump`.
4. Run `npm run verify-restore -w @artify/api` against the restored copy.
5. Point the application at the restored copy only after the owner approves.

## Documents

Production document storage does not exist yet. When it is created, add a daily copy of the bucket to an independent location and record the restore steps here. Until then there are no documents to lose.

## Gaps

Free-plan point-in-time recovery is 6 hours; paid Neon plans extend it. The dump lives in the same GitHub account as the code; add an off-GitHub copy when real data arrives.
