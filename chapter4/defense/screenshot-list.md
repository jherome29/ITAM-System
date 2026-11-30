# Screenshots the paper needs (figure → Table 4.1 row → appendix)

**Status 2026-11-29:** Figures 4.3.1–4.3.12 and the extra screens 4.3.13–4.3.25 were captured from a throwaway install on fictional demo data (`figures/screens/*.png`, web copies in `figures/web/`); the four diagrams (4.1.1, 4.2.1, 4.2.2, 4.2.3) are in `figures/*.png` (regenerate with `node chapter4/figures/build-diagrams.ts`); the stress chart is `qa/perf/results/response_vs_users.png`. Not yet done: the terminal/CI screenshots (4.4.x) and one generated PDF per official form (P-1…P-18), which need a screenshot or export by hand.

Take them from the UAT site with synthetic data. Name files `fig-4.3.N-<slug>.png`.

| Fig | Screen / output | SVC row (Table 4.1) | Appendix |
|---|---|---|---|
| 4.3.1 | Login page | Design & Transition | A |
| 4.3.2 | Employee dashboard | Engage | A |
| 4.3.3 | Catalogue | Engage | A |
| 4.3.4 | New requisition form | Engage | A |
| 4.3.5 | Requisition status timeline | Engage | A |
| 4.3.6 | Supervisor approvals queue + review drawer | Design & Transition | A |
| 4.3.7 | Approval history | Improve | A |
| 4.3.8 | Asset custodian dashboard | Deliver & Support | B |
| 4.3.9 | Register asset form (all fields; class shown) | Obtain/Build | B |
| 4.3.10 | Asset detail with lifecycle history and QR | Obtain/Build | B |
| 4.3.11 | QR scanner result | Obtain/Build | B |
| 4.3.12 | Fulfillment queue | Deliver & Support | B |
| 4.3.13 | Custody & Issuance (issue / transfer / return) | Deliver & Support | B |
| 4.3.14 | Returns & Incidents queue and drawer | Deliver & Support | B |
| 4.3.15 | Maintenance & Repair with loaner | Deliver & Support | B |
| 4.3.16 | Reports & Forms catalogue + archive | Obtain/Build | C |
| 4.3.17 | Management reports generation | Improve | C |
| 4.3.18 | Admin dashboard (Needs your decision, platform health) | Improve | D |
| 4.3.19 | User management + role assignment | Design & Transition | D |
| 4.3.20 | System settings (SLA, thresholds) | Plan | D |
| 4.3.21 | Audit log with filters | Improve | D |
| 4.3.22 | Management executive dashboard | Improve | D |
| 4.3.23 | Notifications inbox / bell | Engage | A |
| 4.4.1 | Terminal: Jest summary (993 passed, coverage table) | — | E (`qa/unit/jest-output.txt`) |
| 4.4.2 | Terminal: e2e + ASVS summary | — | E (`qa/security/*output.txt`) |
| 4.4.3 | `rbac-matrix.md` excerpt (262 of 262) | Design & Transition | E |
| 4.4.4 | CI run (GitHub Actions) green | — | E |
| 4.4.5 | JMeter report + `response_vs_users.png` | — | E (**pending**, not run) |
| P-1…P-18 | One generated PDF per official form (PAR, ICS, RIS, RPCI …) | Obtain/Build | F |
