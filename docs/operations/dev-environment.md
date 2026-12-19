# Development environment (develop branch)

Claude Code works only on `develop`. `main` is production and changes reach it through an approved pull request.

| | Development | Production |
|---|---|---|
| Git branch | `develop` | `main` |
| Database | Neon branch `dev` (project `afe-ecosystem`), role `afe_dev` | Neon branch `main` |
| File storage | Neon bucket `afe-dev-documents` on the `dev` branch | separate, not created yet |
| URL | dev-erp.artifysols.com (Vercel project `afe-dev`, Vercel login required) | erp.artifysols.com (Vercel project `afe`) |

Rules for Claude Code sessions:

- Branch from `develop`, open pull requests into `develop`, never push to `main`.
- `DATABASE_URL` must point at the Neon `dev` branch (role `afe_dev`) or `pglite://`. Never use the production branch's connection string, and never store any connection string in the repository.
- Use synthetic data only (`npm run seed -w @artify/api`).
- Run `npm run lint`, `npm test` and `npm run build` before every push.
- Releasing to production needs the owner's explicit approval and a backup check (Steps 9 and 11).
