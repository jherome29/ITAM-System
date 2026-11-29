# Manual-process baseline (the team must collect this; nothing here is pre-filled)

The AIMRS side of Table 4.11 comes from `compute-kpis.ts` on the UAT database. The **old process** side must come from CICC's real paper and spreadsheet records. Do not estimate. Note the source of every row.

## 1. Requisition lead time (paper → issuance)
Take a sample of past paper requisitions (aim for at least 20; write down how you picked them, e.g. "last 20 completed in 2026-Q3").

| # | Request date (paper) | Item | Approved on | Issued on | Hours, request → approval | Hours, request → issuance | Source document |
|---|---|---|---|---|---|---|---|
| 1 | | | | | | | |

Use working hours or calendar hours, but the **same unit for AIMRS and manual**. State which. Report average and median. Count the share approved within 24 hours.

## 2. Report preparation time
For each of: asset master list, issuance record, requisition history, physical count summary. Ask the staff who prepare it to **time one real preparation** with a stopwatch (start: open the files; stop: report ready to hand over). Record 3 timings per report if possible.

| Report | Prepared by (role) | Date | Minutes | Notes (files used, copy-paste, etc.) |
|---|---|---|---|---|

On AIMRS the same four reports are generated in one click; time them with `API_URL` and `API_TOKEN` set in `compute-kpis.ts`, or with a stopwatch from the Reports screen.

## 3. Inventory accuracy (target ≥ 98%)
Pick a sample of assets (at least 50, state how chosen). A person physically locates each one and compares with the record:
accuracy % = (records that match the physical item on **location, custodian and condition**) ÷ (records checked) × 100.
Do it once against the **old record (spreadsheet)** and once against **AIMRS**. Log mismatches by type.

| Asset / property no. | Recorded location | Found location | Recorded custodian | Found custodian | Condition match | Match? |
|---|---|---|---|---|---|---|

## 4. Efficiency gain
gain % = (T_manual − T_AIMRS) ÷ T_manual × 100, using the same unit and the same measure (average with average, median with median). Show N for both sides next to the figure.

## 5. Other Table 4.11 rows
Approval traceability, audit completeness, access control enforcement: manual side is "not recorded" for a paper process unless CICC can show signed trails; say what you found, do not assume. Request-status visibility: ask in the evaluation form (`service_improvement_3`).
