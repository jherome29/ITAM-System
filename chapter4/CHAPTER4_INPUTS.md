# CHAPTER4_INPUTS — filled values and evidence, by Chapter 4 table

Prepared 2026-11-29 from branch `Update-UI-UX-SEPTEMBER-29-afdm-fix` (HEAD 392db51). The finished prose is `CHAPTER4_DRAFT.md` / `.html` (built by `build-chapter4.ts`); it was pasted at the end of the Google Doc between two yellow markers. Anything not measured is `PENDING – needs <what>`.

## Read first
1. The PDF `1. 4ISC_Group 3_Capstone 2_Chapters 1-5.pdf` and the Google Doc copy of it are the **Lucena City Portal** paper (other authors, other system). I used it only as a layout reference (Chapter 4 heading structure). **I did not have the AIMRS Chapters 1–3**, so claims about what "Chapter 3 says" come from `CHAPTER4_PLAN.md` and `QA_TESTING_INSTRUCTIONS.md`. Check each "paper correction" below against your real Chapter 3.
2. The Doc still contains the Lucena paper's own Chapter 4 earlier in the file. The AIMRS chapter was added **at the end, after References**, nothing deleted.
3. The Backend `package.json` coverage gate is 65%, not 70%.

| Table | Content | Filled values | Evidence |
|---|---|---|---|
| 4.1 | SVC → features | 6 of 6 activities implemented; 3 caveats (single approval level, no Utilization report, 3 of 5 lead-time stages) | `02-traceability.md` |
| 4.2 | Security controls | RBAC, authentication, audit, minimization, TLS, no app-level at-rest encryption | `03-security-controls.md`, `qa/security/security-results.md` |
| 4.3 | FR-1..FR-10 test results | 7 Implemented, 3 Partial (FR-4, FR-8, FR-10); each mapped to tests | `02-traceability.md`, `qa/unit/unit-results.md` |
| 4.4 | Unit tests | Baseline: 48 suites, 993 cases, 993 passed, 0 failed; 91.68% lines (17 measured files), 85.12% over all source. **After the fixes: 49 suites, 1,006 cases, all passed, 91.9% lines, 70% gate passes** | `qa/unit/jest-output.txt`, `jest-results.json`, `coverage-summary.json`, `table-4.4.md`, `jest-output-allsrc.txt` |
| 4.5 | Load / stress / soak | Load 50 users 15 min: avg 0.09 s, p90 0.32 s, 0.00% errors. Stress breaking point 400 users (p90 10.91 s), 0% errors, no restart, audit rows match exactly (34,613 submits, 3,809 approvals). Soak 60 min: drift 10 ms, memory flat, 0.06% errors (28, two bursts, cause not established). **Laptop environment, not CICC hardware** | `qa/perf/perf-results.md`, `results/*.jtl`, `results/response_vs_users.png`, `results/docker-stats-*.csv` |
| 4.6 | Security tests | First run 14 of 15 (fail = token valid after logout, D-1); **after the fix 15 of 15**; RBAC 262/262 blocked (85 routes); audit 7/7; IDOR 3/3 denied; lockout works. Repo e2e: 15 suites, 121/121 (re-run after the fix too) | `qa/security/security-results.md`, `rbac-matrix.md`, `results.json`, `asvs-output.txt`, `e2e-output.txt` |
| 4.7–4.10 | UAT | **PENDING – needs UAT responses from CICC participants** (kit ready; script verified on a fake file) | `uat/`, `compute-uat.ts` |
| 4.11 | KPIs | AIMRS side: **PENDING – needs UAT data** (script works, verified on throwaway DB; its output there is test data and must not be quoted). Manual side: **PENDING – needs CICC records** | `kpi/compute-kpis.ts`, `kpi/manual-baseline-template.md` |
| 4.12 | Summary per objective | Area-level table filled; **PENDING – needs the Chapter 1 objectives** to map | draft §4.5.2 |

Other counts (from code): 15 database tables; 18 of 18 COA forms generated (PDF); 7 of the paper's 8 reports built (+ Repair History) in PDF and Excel; 34 audit action types; bcrypt 12 rounds; lockout at 5 failed attempts; access token 8 h; refresh 7 days.

## Defect log (full: `qa/DEFECT-LOG.md`)
D-1 **Medium, FIXED** token accepted after logout · D-2 Low CI gate 65% vs 70% (FIXED) · D-3 Low coverage scope is 17 files · D-4 Info script text stored verbatim · D-5 Low lead-time stages · D-6 Low Utilization report missing · D-7 Medium Replacement Validation / Disposal Review lists unreachable (open: the team's own test asserts the redirects, so it is a product decision) · D-8 Low no app-level encryption at rest · D-9 Low backend accepts retired role values · P-1 performance run on a laptop, not staging · P-2 capacity limit info.
**Application changes made on 2026-11-29 (with your go-ahead):** the logout fix (`Backend/src/auth/auth.service.ts`, one line plus tests), the CI coverage gate raised to 70% (`Backend/package.json`), (I also tried re-mounting the Replacement Validation / Disposal Review screens, but a team test asserts their redirects, so I reverted it; D-7 stays an open product decision). New tests: `asset-classification.spec.ts` (11 cases) and 2 logout cases in `auth.service.spec.ts`. They are on a branch and PR, not merged.

## Criteria check (Chapter 3)
| Criterion | Status | Evidence |
|---|---|---|
| Unit: 100% critical-path pass, ≥70% line coverage | **Met** (993/993; 91.68% / 85.12%) | `qa/unit` |
| Security: roles blocked, sessions invalid after logout, bad input rejected, actions audited | **Met** (15 of 15 after D-1 fixed) | `qa/security` |
| Load nominal ≤2 s; peak 50 users ≤5 s and <1% errors | **Met** (laptop) | qa/perf |
| Stress: degrade without crash/data loss/audit corruption | **Met** (laptop) | qa/perf |
| Soak 60 min, no leak/slowdown | **Met** (laptop; 0.06% errors, cause open) | qa/perf |
| UAT mean ≥4.00, all scenarios completed, no open Critical/High | **Pending** (no Critical/High defect is open today; D-1 is Medium) | — |
| Approval within 24 h; inventory accuracy ≥98% | **Pending** (needs UAT data and a physical count) | — |

## Paper corrections (check against your real Chapters 1–3)
| Claim in the paper (as given in the plan) | What the code does | Suggested wording |
|---|---|---|
| "Microservices-oriented, independently deployable" | One NestJS app, one image, modules | "A modular monolith with service-oriented module boundaries that could later be split" |
| Four roles incl. IT Personnel | Five roles: Employee, Supervisor, Asset Custodian (IT + Property merged 2026-11-25), System Admin, Management | Update every role list and the use-case/RBAC tables |
| "Multi-level approval" | One supervisor level + alternate approver + admin override | "Supervisor approval with an alternate approver and administrator override" |
| 8 reports incl. Asset Utilization Summary | 7 of those 8 built; Repair History added instead | State the Utilization report as not delivered, or build it |
| 17 official forms | 18 form generators | "18 official forms" (the paper's own list names 18) |
| ≥70% coverage enforced in CI | CI gate is 65/55/55/65 | Raise the gate to 70 in `Backend/package.json`, or reword |
| Lead-time timestamps for submitted, reviewed, approved, issued, completed | submitted, decided (= reviewed and approved), fulfilled (= issued), SLA deadline | Say three recorded stages, or add the missing columns |
| Encryption at rest | None in the app; DB host provides it | "Provided by the database host; passwords and refresh tokens are hashed by the application" |
| Sessions invalid after logout | True since the D-1 fix (2026-11-29) | Keep the sentence |

## What I need from you to finish
1. The **AIMRS Chapters 1–3** (the PDF given is Lucena's) so Table 4.12 and the paper corrections can be exact.
2. **Staging URL, one dummy account per role, hosting specs**, and permission to install JMeter, for Table 4.5.
3. Approval to apply the one-line fix for D-1 (and to raise the coverage gate to 70).
4. CICC participants for UAT and the paper-process records for the KPI baseline.
5. ~~Screenshots and diagrams~~ done on 2026-11-29 for the 12 numbered UI figures, 13 extra screens and 4 diagrams (see `defense/screenshot-list.md`). Still by hand: the terminal/CI screenshots and the generated PDF per official form.
