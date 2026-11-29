# Table 4.6 — Security tests (OWASP ASVS subset)

Run 2026-11-29 against a **throwaway Postgres 16 in Docker** (`docker-compose.e2e.yml`, tmpfs, torn down after), dummy users only, never Supabase or a CICC server. Raw output: `asvs-output.txt`, `e2e-output.txt`; structured results: `results.json`; spec: `asvs.e2e-spec.ts`. Run it again with `node chapter4/qa/security/run-asvs.ts` (Docker needed).

Result: **first run 14 of 15 passed; the 1 failure was a real defect (D-1, token valid after logout). D-1 was fixed the same day and the suite re-run: 15 of 15 passed.** The repo's own e2e suite (15 suites, 121 tests, includes `security.e2e-spec.ts`) also passed: `e2e-output.txt`.

| ASVS area | Test performed | Expected | Actual | Pass/Fail |
|---|---|---|---|---|
| V4 access control | Every route x every role, found from the live router (85 routes, 82 guarded). 262 unauthorized attempts (no token, and each role not listed) | 401 with no token, 403 for a role not permitted | **262 of 262 blocked**; 0 routes guarded but without `@Roles` | Pass |
| V4 IDOR | A second employee requests another employee's requisition by id: read, print, list prints | 403/404 | 403, 403, 403; the owner still gets 200 | Pass |
| V2 authentication | 5 wrong passwords on one account, then the correct password | Lockout | Attempts 1-4: 401; attempt 5: 403 (account locked); correct password afterwards: 403 | Pass |
| V2 authentication | Expired JWT | 401 | 401 | Pass |
| V3 session | Token issued before a newer login | Refused | 401 (login bumps `tokenVersion`, so one active session per user) | Pass |
| V3 session | Access token reused after logout | 401 | First run: 200 (token still accepted, defect D-1). After the fix: **401** | **Pass after fix** |
| V5 input | SQL-injection text in a requisition field (`'; DROP TABLE requisitions; --`) | Stored as inert data, table intact | 201, text stored verbatim, `requisitions` table still exists | Pass |
| V5 input | `<script>` / `onerror` payload | Rejected or stored safely | 201, stored verbatim, returned as `application/json`; the API does not sanitise, output escaping relies on React (D-4, Informational) | Pass (see note) |
| V5 input | 6 wrong-type / malformed requisition bodies (string date, non-array items, negative and non-numeric quantity, bad enum, empty items) | 400 each | 400 x 6 | Pass |
| V5 input | 500-character employee ID | 400 that names no table or column | 400 "employeeId must be shorter than or equal to 50 characters" | Pass |
| V5 input | 3 MB request body | 413, not processed | 413 | Pass |
| V5 input | Extra field `status: "fulfilled"` on a requisition (mass assignment) | 400 | 400 (`forbidNonWhitelisted`) | Pass |
| V7 logging | 7 state-changing actions performed (requisition submit, approve, reject; user create, edit, role assign, deactivate) | One audit row each, with user, role, IP, time | **7 of 7 logged = 100%**, each with userId, role, IP, timestamp | Pass |
| Cycle | Submit → approve → fulfil → issue → inventory → report | Each step succeeds in order; report lists the requisition | All pass: see timestamps below | Pass |

From the repo's existing `security.e2e-spec.ts` (all passed, `e2e-output.txt`): privilege escalation 403 (employee→audit log, employee→lifecycle, supervisor→user create); a JWT claiming `system_admin` for an employee row is still 403 (role read from the DB, not the token); tampered / garbage token 401; no credential fields in `/users` or login responses; login throttle config far below the global limit; no PUT/DELETE route for audit logs and a database trigger rejects UPDATE on `audit_logs`; unknown body field 400; SQL-injection login string 401.

## One full requisition cycle (lead-time timestamps, test DB, dummy users)

| Step | Actor | Timestamp (UTC) | Elapsed from submit |
|---|---|---|---|
| Submitted (`submittedAt`) | Employee | 2026-11-29T10:47:22.895Z | 0 |
| Approved (`supervisorDecidedAt`) | Supervisor | 2026-11-29T10:47:22.916Z | 21 ms |
| Fulfilled (`fulfilledAt`) | Asset Custodian | 2026-11-29T10:47:22.943Z | 48 ms |
| Issued | Asset Custodian | asset `status = issued`, `custodianId` = the requester | — |
| SLA deadline set at submit (`slaDeadline`) | system | 2026-11-30T10:47:22.895Z | +24 h |

Audit rows on the requisition: `requisition_submitted`, `requisition_approved`, `requisition_fulfilled`. The Requisition History Excel report generated afterwards contains the requisition number. These millisecond figures are a **machine speed with no human think time** and must not be used as a KPI: the KPI is measured by `chapter4/kpi/compute-kpis.ts` on UAT data. In this cycle the PAR/ICS form was not auto-generated because the issue was done through the separate lifecycle route; the existing `requisition-workflow.e2e-spec.ts` ("links custody to its paper record") covers the fulfil-and-issue-in-one-step path that does generate it.

## Honesty notes
- Audit-log timestamps read back 8 h earlier than the requisition timestamps in this run. Cause: the e2e database is built from the entities (`timestamp without time zone`), whereas production SQL (`Database/schemas/001_initial_schema.sql`) uses `TIMESTAMP WITH TIME ZONE`. Test-environment artefact, not a production defect, but it is why the audit time is not used for lead-time here.
- The RBAC matrix does not call permitted role/route pairs (that would run real handlers). Positive access is covered by the unit and e2e suites.
- Throttle: the global 60/min/IP limiter was raised to 1,000,000 for this run only (the RBAC matrix sends hundreds of requests from one IP). The login route's own 10/min limit was left unchanged.
