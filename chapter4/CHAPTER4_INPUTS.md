# CHAPTER4_INPUTS — filled values and evidence, by Chapter 4 table

Prepared 2026-11-29 from branch `Update-UI-UX-SEPTEMBER-29-afdm-fix` (HEAD 392db51). The finished prose is `CHAPTER4_DRAFT.md` / `.html` (built by `build-chapter4.ts`); it was pasted at the end of the Google Doc between two yellow markers. Anything not measured is `PENDING – needs <what>`.

## Read first
1. **The real AIMRS paper was found on 2026-11-30**: \`D:\Documents(D)\3rdYR-2nd\CAPSTONE\Copy of CAPSTONE PAPER-REVISE.docx.pdf\` (104 pages, April 2026 version; \`MANUSCRIPT_GROUP-9.pdf\` is the same text). The two PDFs sent earlier (Lucena City Portal; the restaurant system for Crpe Glazik) belong to other groups. Everything below that says "Chapter 3 says" now quotes that file with its section number. It contains Chapters 1 to 3 only.
2. The Google Doc is a copy of the **Lucena** paper, so the Lucena Chapter 4 is still earlier in the file. The AIMRS chapter is at the end, after References, between the two yellow markers; nothing was deleted.
3. The 70% coverage gate in Chapter 3 (3.6.1.1) is now also the CI gate (PR #123).

| Table | Content | Filled values | Evidence |
|---|---|---|---|
| 4.1 | SVC → features | 6 of 6 activities implemented; 3 caveats (single approval level, no Utilization report, 3 of 5 lead-time stages) | `02-traceability.md` |
| 4.2 | Security controls | RBAC, authentication, audit, minimization, TLS, no app-level at-rest encryption | `03-security-controls.md`, `qa/security/security-results.md` |
| 4.3 | FR-1..FR-8 test results (the eight FRs of Table 3.3.1.1) plus two added capabilities | 6 Implemented (FR-7 with one difference), 2 Partial (FR-4, FR-8); added: classification, lead-time; each mapped to tests | `02-traceability.md`, `qa/unit/unit-results.md` |
| 4.4 | Unit tests | Baseline: 48 suites, 993 cases, 993 passed, 0 failed; 91.68% lines (17 measured files), 85.12% over all source. **After the fixes: 49 suites, 1,006 cases, all passed, 91.9% lines, 70% gate passes** | `qa/unit/jest-output.txt`, `jest-results.json`, `coverage-summary.json`, `table-4.4.md`, `jest-output-allsrc.txt` |
| 4.5 | Load / stress / soak | Load 50 users 15 min: avg 0.09 s, p90 0.32 s, 0.00% errors. Stress breaking point 400 users (p90 10.91 s), 0% errors, no restart, audit rows match exactly (34,613 submits, 3,809 approvals). Soak 60 min: drift 10 ms, memory flat, 0.06% errors (28, two bursts, cause not established). **Laptop environment, not CICC hardware** | `qa/perf/perf-results.md`, `results/*.jtl`, `results/response_vs_users.png`, `results/docker-stats-*.csv` |
| 4.6 | Security tests | First run 14 of 15 (fail = token valid after logout, D-1); **after the fix 15 of 15**; RBAC 262/262 blocked (85 routes); audit 7/7; IDOR 3/3 denied; lockout works. Repo e2e: 15 suites, 121/121 (re-run after the fix too) | `qa/security/security-results.md`, `rbac-matrix.md`, `results.json`, `asvs-output.txt`, `e2e-output.txt` |
| 4.7–4.10 | UAT | **PENDING – needs UAT responses from CICC participants** (kit ready; script verified on a fake file) | `uat/`, `compute-uat.ts` |
| 4.11 | KPIs (the eight KPIs of objective 3) | Measured now: access control enforcement 262/262, audit completeness 7/7 and 34,613/34,613 under load, approval traceability 3,809/3,809 under load, report reliability 482/482. **PENDING**: processing time, inventory accuracy, satisfaction, manual side. Earlier note: AIMRS side (script works, verified on throwaway DB; its output there is test data and must not be quoted). Manual side: **PENDING – needs CICC records** | `kpi/compute-kpis.ts`, `kpi/manual-baseline-template.md` |
| 4.12 | Summary per objective | Filled against the three specific objectives of Chapter 1 (1.3.2): Design achieved; Develop achieved except one approval level and encryption provided by the deployment; Evaluate PENDING (UAT, CICC records). Area table kept as 4.12a | draft §4.5.2 |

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

## Paper corrections (checked against the real Chapters 1–3)

**Ready-to-apply text:** `chapter4/paper-corrections/AIMRS_Paper_Corrections.docx` (also `.md`): 11 Find → Replace corrections with exact quotes from the paper, plus the 9 action items from the May 6 defense panel with status and proposed wording (asset definition, general objective, depreciation, contribution, useful-life check, disposal, lead time, surveys). The table below is the summary.
Section numbers are those of the April 2026 file. "Suggested" is wording only; the decision is the team's.

| # | Where | The paper says | The system does | Suggested rewording |
|---|---|---|---|---|
| 1 | 3.5 Development Methodology (also the architecture sentence near 3.4.1) | "microservices-oriented architecture ... Each service is designed to be independently deployable" | One NestJS application, one Docker image, six modules sharing one database | "a modular monolith with service-oriented module boundaries that could be separated later" |
| 2 | 1.4.1 Scope (RBAC bullet), FR-1, 3.3.2 Usability, 3.6.3 | "four user types": Employee, Supervisor, IT Personnel, System Administrator | Five roles: Employee, Supervisor, **Asset Custodian** (IT Personnel merged with Property Custodian on 2026-11-25), System Administrator, **Management** (read-only) | Replace "IT Personnel" with "Asset Custodian" everywhere (Tables 3.3.4.1 and 3.3.4.2 audiences too); add Management |
| 3 | 1.3.2 objective 2, 1.4.1 (Online Requisition bullet), 3.3 | "multi-level approval workflow" | Approving officer of the requester's section, else division; alternate approver; administrator override. One level. Management does not approve (FR-4 says "supervisors or management") | "supervisor approval with an alternate approver and administrator override" (or build a second level) |
| 4 | 1.3.2 objective 2, 3.5 | "encrypted data handling" | TLS terminated by CICC's proxy; database TLS on; no application-level encryption at rest (host's job); passwords and refresh tokens hashed | "encrypted transmission, hashed credentials, and storage encryption provided by the CICC database infrastructure" |
| 5 | Table 3.3.4.1 and FR-8 | 8 reports including **Asset Utilization Summary** ("usage rates by category and department") and FR-8 "asset utilization rates" | 7 of 8 built; Repair History added; no utilization report | Move the Utilization Summary to Recommendations, or build it |
| 6 | FR-7 | "automatically flagging the items for repair and removing them from the available pool" | The asset leaves the pool when the custodian completes the request, not when the holder files it (loss/theft supersedes a pending request) | "flagged for repair or disposal through a custodian-confirmed request" |
| 7 | Table 3.3.1.1 | 8 functional requirements, FR-1 to FR-8 | Same eight. Asset classification (PPE/SEP/IES) and lead-time timestamps are extra capabilities | Optionally add them as FR-9 and FR-10 |
| 8 | 1.3.2 vs 1.4.1 and 3.2.1 | "five integrated activities: Plan and Engage, ..." (1.3.2) but "six activities" (1.4.1, 3.2.1, six subsections) | Chapter 4 uses six | Make 1.3.2 say six (the adviser asked: "Be consistent") |
| 9 | 3.6.1.1 | 70% coverage on newly developed backend service code; failing tests block merge | Met (91.9% on the 17 measured files, 85% over all source). CI gate was 65%, raised to 70% in PR #123 | Say which files are measured |
| 10 | 3.6.2.2 | Resource utilization (CPU, memory, network) recorded during stress | CPU and memory recorded; network not | Drop "network" or record it on the staging host |
| 11 | 3.6.3 | UAT in "a dedicated staging environment that mirrors production", formal sign-off by the adviser and CICC's point of contact | No staging server yet; UAT site is the temporary Railway deployment; no sign-off | Not a paper error: these are the two things to arrange before Table 4.7 to 4.10 can be filled |
| 12 | 3.6.3.2 vs 1.3.2 objective 3 | Instrument covers "functionality, usability, and perceived service improvement" (3.6.3.2) but "functionality, usability, ITIL 4 SVC alignment, and Security by Design compliance" (1.3.2) | Instrument built for all five | Align the two sentences |
| 13 | Forms (Table 3.3.4.2) | official CICC forms | 18 of 18 generate (the plan's "17" was a miscount) | Say 18 |
| 14 | 1.4.1 / adviser meeting 2026-05-03 | "focus strictly on IT assets ... other assets as bonus" | Registry covers ICT, Fixed and Supplies | Fine as scope: say ICT is the focus and Fixed/Supplies are included |

Also from the adviser notes: plot the five ITAM lifecycle stages (Planning, Acquisition, Operation and Monitoring, Maintenance, Disposal) inside the SVC activities (Table 4.1 now carries that column), and state the evaluation model (TAM or ISO 25010) in the objectives; the UAT instrument is not tied to either yet.

## What still needs people
1. **UAT with CICC staff** (Employee, Supervisor, Asset Custodian, Administrator; staging environment; adviser and CICC sign-off) → Tables 4.7 to 4.10 and the objective 3 row of Table 4.12.
2. **Paper-process records** (past requisitions, report preparation times, a physical count sample), ideally from the Phase 1 pilot where old and new run side by side (3.7) → manual side of Table 4.11.
3. **Staging server** for server-specific load figures.
4. A teammate's **review of PRs #123 and #124**.
5. Your decisions on D-7 (review screens), D-5 and D-6 (now that the paper's own wording is known: D-6 is Table 3.3.4.1's Utilization Summary; D-5 is optional because the paper has no five-stage lead-time requirement).
6. Terminal/CI screenshots and one generated PDF per form for the appendix.
