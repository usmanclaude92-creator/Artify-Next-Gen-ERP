# Incident log template (T-11)

Create one GitHub issue per incident, labelled `incident`, titled `INC-YYYYMMDD-nn short summary`. Never put secrets, connection strings or personal data in it.

| Field | Entry |
|---|---|
| Severity (definitions are a DECISION: proposal S1 total outage or data loss, S2 major function down, S3 degraded, S4 cosmetic) | |
| Detected (UTC) / by (alert, user, person) | |
| Acknowledged (UTC) / by | |
| Incident commander | |
| Systems (web, API, database, authentication) | |
| Request ids / deployment ids / audit log id range | |
| Customer impact and data window affected | |
| Mitigation steps with times | |
| Restore performed? (backup or recovery time, target project, verify-restore result) | |
| Resolved (UTC) | |
| Actual RTO / RPO | |
| Root cause | |
| Follow-up actions, owners, due dates | |
| Users and authorities notified (who, when) | |

Post-incident review within five working days (proposal): what was detected late or not at all, what the runbook got wrong, what to change in monitoring.
