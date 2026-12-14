# Supabase Pro and standard backup configuration: production proposal (T-11)

Status: **proposal only. Nothing was purchased, upgraded, enabled or changed.** Activation needs the owner's separate explicit approval. All prices and limits below are UNVERIFIED: they come from general knowledge of the vendor's model and must be checked on the Supabase pricing and docs pages and in the dashboard (Organization, Billing) before approval, because plans change.

## 1. What the owner's targets need

| Target (OWNER, proposed) | Meets it |
|---|---|
| RPO 24 h, daily backups | Pro plan daily platform backups (a restore point per day) |
| RTO 8 h | Restore into a new project and verify; to be measured by the drill |
| Retention 7 days | Standard Pro backup window (UNVERIFIED) |
| PITR deferred | Not enabled |

## 2. Proposed configuration (after approval)

1. **Plan:** move the **production** organisation or project to Pro. Keep the scratch and test projects on Free where possible (a Free project has no backups and may be paused after inactivity, UNVERIFIED), so the paid cost applies to production only.
2. **Compute:** keep the smallest compute that the paid plan includes (the plan includes a monthly compute credit that normally covers one small instance, UNVERIFIED). Do not enable any add-on.
3. **Backups:** confirm in Project, Database, Backups that daily backups are listed and the newest is under 24 hours old. Do not enable PITR.
4. **Spend cap:** leave the spend cap on (the default) so usage cannot exceed the plan silently (UNVERIFIED that it applies to the add-ons you use).
5. **Access:** restrict the organisation Owner and Administrator roles to two named people; require MFA on those accounts; remove unused members. These roles can restore or delete backups.
6. **Billing alert:** a billing email contact the owner reads.
7. **Hardening already on the register (D-13):** invite-only sign-up, password policy, captcha, SSL enforcement, network restrictions. Not part of this proposal, but they should be done before real data.
8. **Evidence after activation (for the owner's record):** a screenshot or export of the backups page, the plan name, and the date; stored with the incident log, no secrets.

## 3. Costs (UNVERIFIED, indicative)

| Item | Indicative cost | Notes |
|---|---|---|
| Pro plan | about 25 USD per month per organisation | Includes daily backups with 7-day retention and a compute credit |
| Extra compute above the included credit | from about 10 USD per month for the next sizes up | Only if the database outgrows the smallest instance |
| PITR add-on (deferred) | on the order of 100 USD per month for a 7-day window, and requires a compute size above the smallest | Several times the cost of daily backups; decide when RPO under 24 h is required |
| Independent encrypted dump (if approved) | storage only; a few cents to a few dollars per month for a small database | A different provider or account |
| Restore drill project | 0 on Free (delete afterwards); drills of platform backups need a paid project and their cost for the days it exists | Disposable |

Cost principle followed: use what the plan already includes, add nothing recurring without a stated RPO that requires it.

## 4. Technical limitations to accept or plan around

- **Daily backup, not continuous.** Up to 24 hours of data can be lost (the owner's RPO). The backup time of day is not chosen by us (UNVERIFIED).
- **A restore through the platform replaces the project's database** or creates a new project (UNVERIFIED which options the plan gives); either way new writes made after the restore point are lost.
- **Scope:** database backups do not include files in object storage, edge functions or the Auth configuration by themselves (UNVERIFIED); attachments storage is not built yet (open risk).
- **Auth users** live in Supabase's auth schema; recreating a project from a plain dump needs users re-invited (see the runbook, S5).
- **The 7-day window limits late discovery:** corruption found after eight days cannot be undone from platform backups. That is the cost of the owner's retention choice; a longer window or an independent dump is a decision.
- **Project pause or deletion** by the account owner or on non-payment removes access to backups (UNVERIFIED grace period). Keep billing current and the owner list short.
- **No managed backup for Free projects.** Never put real data in a Free project.

## 5. Security implications

- Backups contain every record, including personal and financial data, so access to the dashboard backup page is equivalent to access to all data: limit it, require MFA, review members quarterly.
- Backups are encrypted at rest by the provider (UNVERIFIED); the key is theirs, not ours. If the owner needs customer-held keys, that is a different design (the independent dump).
- Any dump we create must be encrypted before it leaves the machine, never stored in the repository or in a ticket, and deleted according to the 7-day rule.
- A restore must never be pointed at production without the owner's written approval; restores go to a new project first (runbook, section 1).
- Credentials used for a drill or a restore are temporary and rotated afterwards.

## 6. Approval needed
(a) Upgrade of the production project to Pro; (b) the spend cap and billing contact; (c) the two administrator names; (d) whether to add the independent dump. Each is a separate yes.
