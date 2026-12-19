# Production release and rollback

Only the owner starts a release. Nothing reaches `erp.artifysols.com` or the production database without the owner's explicit approval, and only in the owner's maintenance window.

## Release steps

1. Finish work on `develop`; `npm run lint`, `npm test`, `npm run build` pass and CI is green.
2. Check the change on dev-erp.artifysols.com (Vercel login required) and review the diff.
3. List every new file in `apps/api/drizzle`. A migration is applied to production only with separate written approval (`npm run migrate -w @artify/api` against the production URL, run by the owner).
4. Confirm a backup exists: the latest `Production database backup` run succeeded (see `backup-runbook.md`).
5. Open a pull request from `develop` into `main` and wait for the required checks.
6. **Owner approves in writing** and names the maintenance window.
7. In the window, merge the pull request. Vercel deploys `main` to erp.artifysols.com.
8. Smoke test: sign in, dashboard, one transaction, one document upload and download.
9. Record the result. Done only when all four checks pass.

## If the release fails

1. Stop. Do not deploy anything else.
2. In Vercel, project `afe`, promote the previous Ready deployment (instant rollback of the web app).
3. If a migration was applied, assess it separately; never reset or restore the production database automatically.
4. Report to the owner and wait for instructions.

## Dry run (done 2026-12-19, nothing released)

Draft PR 46 (`develop` into `main`) exists only to register CI checks. It must stay unmerged.
