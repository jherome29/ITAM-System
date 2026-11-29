# Table 4.4 — Unit tests (Jest, backend), run 2026-11-29

Command: `cd Backend && node ../node_modules/jest/bin/jest.js --coverage` (same as `npm run test:cov`). Raw output: `jest-output.txt`; per-suite data: `jest-results.json`; coverage: `coverage-summary.json`, `coverage-all/coverage-summary.json`. Branch `Update-UI-UX-SEPTEMBER-29-afdm-fix`.

**Baseline (before any change): 48 suites, 993 tests, 993 passed, 0 failed.** Time 223 s.

| Module | Suites | Cases | Passed | Failed | Line coverage |
|---|---:|---:|---:|---:|---:|
| admin | 2 | 13 | 13 | 0 | 100.00% |
| asset-requests | 4 | 109 | 109 | 0 | 94.55% |
| assets | 5 | 221 | 221 | 0 | 87.65% |
| audit | 2 | 30 | 30 | 0 | 97.83% |
| auth (service + roles guard) | 3 | 31 | 31 | 0 | 78.86% |
| health | 1 | 2 | 2 | 0 | 100.00% |
| notifications | 1 | 5 | 5 | 0 | 100.00% |
| reports | 7 | 193 | 193 | 0 | 93.20% |
| requisitions | 4 | 162 | 162 | 0 | 91.25% |
| system-config | 2 | 31 | 31 | 0 | 98.71% |
| users | 3 | 90 | 90 | 0 | 97.82% |
| common (filters, utils, time zone) | 6 | 35 | 35 | 0 | not in coverage scope |
| scheduler (alerts) | 2 | 13 | 13 | 0 | not in coverage scope |
| demo-seed scenario | 5 | 57 | 57 | 0 | not in coverage scope |
| app.controller | 1 | 1 | 1 | 0 | not in coverage scope |
| **Total** | **48** | **993** | **993** | **0** | **91.68% (8,738 / 9,531 lines)** |

Overall (as Jest prints it): statements 91.67%, branches 86.0%, functions 91.33%, lines 91.67%.

**Added in this work:** `Backend/src/assets/asset-classification.spec.ts` — 11 cases for the ₱50,000 boundary (49,999.99 → SEP, 50,000 → PPE, 50,000.01 → PPE, supplies → IES, unusable cost refused). It passes on its own (11/11). It was written after the baseline run, so the totals above exclude it; the suite is now 49 suites / 1,004 tests.

## After the fixes (2026-11-29, same command, `jest-output-after-fix.txt`)
**49 suites, 1,006 cases, all 1,006 passed; 91.9% lines (8,764 / 9,536), 86.0% branches, 91.7% functions, statements 91.9%.** The Jest run exits 0 with the coverage gate raised to 70% statements / 70% lines. The 13 added cases are the 11 classification-boundary cases and 2 logout cases ("[critical] clears the refresh token AND bumps tokenVersion", "writes a user_logout audit entry"). The repo e2e suite was re-run: 15 suites, 121 of 121 passed (`../security/e2e-output-after-fix.txt`). The ASVS suite re-run: 15 of 15 passed.

## Criterion check (Chapter 3.6.1.1)
- 100% pass on critical-path tests: **met** (993 of 993 pass; no `.skip`/`.only` added).
- ≥70% line coverage on backend service code: **met**, 91.68% on the 17 files Jest is configured to measure. **Scope matters:** measured over *all* backend source (controllers, DTOs, entities, scheduler, main) the figure is **85.12% lines, 84.47% branches, 73.25% functions** (`jest-output-allsrc.txt`). Both clear 70%.
- The CI gate in `Backend/package.json` was 65 / 55 / 55 / 65 (statements / branches / functions / lines); it is now 70 / 55 / 55 / 70 as of 2026-11-29.

## Coverage exclusions (state these to the panel)
`jest.collectCoverageFrom` (`Backend/package.json`) lists only: `auth/auth.service.ts`, `auth/guards/roles.guard.ts`, `assets/assets.service.ts`, `assets/replacement-eligibility.ts`, `assets/asset-repairs.service.ts`, `requisitions/requisitions.service.ts`, `notifications/notifications.service.ts`, `audit/audit.service.ts`, `users/users.service.ts`, `reports/reports.service.ts`, `system-config/system-config.service.ts`, `health/health.controller.ts`, `admin/admin.service.ts`, `admin/admin.controller.ts`, `asset-requests/{asset-requests.service,asset-requests.controller,attachment-files}.ts`. Everything else is outside the headline number: the other controllers, `scheduler/*`, the 18 form generators (`reports/forms/*`, tested by 2 spec files), DTOs, entities, `main.ts`, modules, `common/*`. `auth.service.ts` is the weakest listed file (74.75%; uncovered lines 218-274, 280-300 = refresh rotation and logout).

## Critical-path areas and the suites that cover them
No suite carries a literal `[critical]` prefix (except the new classification spec). Mapping by area: approval routing and audit entry → `requisitions.service.spec`, `requisition-workflow.e2e-spec`; RBAC denial → `roles-guard.spec`, `security.e2e-spec`, ASVS matrix; lifecycle transitions → `assets.service.spec`; replacement validation → `replacement-eligibility.spec`; incident flagging → `asset-requests.service.spec`; alerts → `scheduler.service.spec`, `notifications.service.spec`; lead-time timestamps → `requisitions.service.spec`, ASVS cycle; QR generation → `assets.service.spec` (`generateQr`); audit writes → `audit.service.spec`.

## Repo e2e (real Postgres)
`node Backend/test/e2e-local.mjs`: **15 suites, 121 tests, 121 passed** in 95 s (`../security/e2e-output.txt`).
