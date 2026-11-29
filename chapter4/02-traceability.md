# 02 — Traceability (Tables 4.1 and 4.3, reports and forms)

Status key: **Implemented** = code exists and a test passed in the 2026-11-29 run; **Partial** = exists but short of what Chapter 3 says; **Missing**. "Tests" = suite names from `qa/unit` (993 passed) and `qa/security` (121 repo e2e + 14 of 15 ASVS passed).

## Table 4.1 — ITIL 4 SVC activity → implemented features

| SVC activity | Implemented feature | Code location | Status |
|---|---|---|---|
| **Plan** | Runtime-tunable settings (SLA hours, low-stock threshold, repeat-repair limit, entity name, fund cluster) with last-changed audit | `Backend/src/system-config/`, `Database/schemas/006_system_config.sql`; screen Master Admin → System Settings | Implemented |
| **Engage** | Requisition submission with request-type rules; status tracking timeline; return / repair / damage / loss / theft requests by the holder; notifications (bell + inbox, deep links) | `Backend/src/requisitions/`, `Backend/src/asset-requests/`, `Backend/src/notifications/`; `Frontend/app/employee/` | Implemented |
| **Design & Transition** | RBAC guards; supervisor approval routed by section then division; alternate approver; replacement-eligibility rules; asset-type scope for custodians; lifecycle state machine | `auth/guards/roles.guard.ts`, `requisitions.service.ts` (routing, `checkSlaBreaches`), `assets/replacement-eligibility.ts`, `common/utils/asset-type-scope.util.ts`, `assets.service.ts` (`updateLifecycle`) | Implemented. *Multi-level approval* is **single supervisor level** + alternate approver + administrator override, not a chain of levels → Partial against "multi-level" |
| **Obtain / Build** | Asset registration (all required CICC fields), QR + barcode generation, device photo, auto-classification PPE/SEP/IES, 18 COA/CICC form generators | `assets/assets.service.ts` (`generateQr`, `classifyRegisteredAsset`), `packages/shared/src/utils/asset-classification.ts`, `reports/forms/*.generator.ts` | Implemented |
| **Deliver & Support** | Issuance, return, transfer, repair with loaner, flag for disposal, fulfilment queue, returns & incidents, maintenance & repair, record printouts, event alerts (low stock, overdue return, pending approval nudge, SLA breach, overdue repair) | `assets/`, `asset-requests/`, `assets/asset-repairs.service.ts`, `scheduler/scheduler.service.ts` (hourly + daily 07:00 Asia/Manila), `reports/record-print.ts` | Implemented |
| **Improve** | Executive KPI dashboards, append-only audit trail with filters and export, management reports (7 of 8 paper reports + Repair History), physical-count sheet | `admin/`, `audit/`, `reports/`; `Frontend/app/management-audit/`, `master-admin/` | Implemented, except the Asset Utilization Summary report (Missing) |

## Table 4.3 — Functional requirements → code → status → tests

> The real Chapter 3 (Table 3.3.1.1) has eight FRs, FR-1 to FR-8. Classification and lead-time timestamps are capabilities added during development, listed after them.

| FR | Requirement | Code location | Status | Covering tests |
|---|---|---|---|---|
| FR-1 | Login and role access | `auth/auth.controller.ts`, `auth.service.ts`, `guards/jwt.strategy.ts`, `roles.guard.ts`; 5 live roles | Implemented | `auth.service.spec`, `roles-guard.spec`, `security.e2e-spec` (escalation, no token, tampered token), ASVS RBAC matrix 262/262 blocked, lockout test. Token refused after logout (D-1, fixed 2026-11-29) |
| FR-2 | Catalogue browsing | `assets.controller.ts` `GET assets/catalogue`, `catalogue/items`; `Frontend/app/employee/catalogue` | Implemented | `assets.service.spec` (catalogue), `property-requisitions.e2e-spec` |
| FR-3 | Asset requisitioning | `requisitions.controller.ts` `POST /requisitions`, `requisitions.service.ts`; request type derived from item | Implemented | `requisitions.service.spec` (162 cases in module), `requisition-workflow.e2e-spec` (3 tests), ASVS cycle |
| FR-4 | Approval workflow (multi-level, alternate approver) | `requisitions.service.ts` (routing, `approve`, `reject`, `checkSlaBreaches`, alternate routing), `users.service.ts` (availability) | **Partial** (single level + alternate approver) | `requisitions.service.spec`, `alternate-approver.e2e-spec`, ASVS cycle + audit completeness |
| FR-5 | Configuration and lifecycle tracking | `assets.service.ts` `updateLifecycle` (allowed-transition table), `asset_transactions` | Implemented | `assets.service.spec` (221 cases in module), `replacement-and-repair.e2e-spec`, `repairs.e2e-spec` |
| FR-6 | Event alerts (low stock, overdue return, SLA breach) | `scheduler/scheduler.service.ts` (`@Cron` hourly and daily 07:00), `requisitions.service.ts` `checkSlaBreaches` (24 h SLA), `assets.service.ts` low-stock and overdue checks, `notifications/` | Implemented | `scheduler.service.spec`, `notifications.service.spec`, `notifications-scheduler.e2e-spec` |
| FR-7 | Incident reporting (missing/damaged → flagged, removed from pool) | `asset-requests/` (loss/theft/damage → `flagged_for_disposal` or `under_repair`), `asset-repairs.service.ts` | Implemented | `asset-requests.service.spec` (109 cases in module), `replacement-and-repair.e2e-spec` |
| FR-8 | Service reporting | `reports/reports.service.ts`; PDF and Excel; 8 report types | **Partial** (7 of the paper's 8; Utilization Summary missing) | `reports.service.spec` (193 cases in module), `generate-form.dto.spec` |
| Added (not in Table 3.3.1.1) | Asset classification (PPE ≥ ₱50,000 / SEP < ₱50,000 / IES) | `packages/shared/src/utils/asset-classification.ts`, `assets.service.ts:948` | Implemented | **New** `asset-classification.spec.ts` (11 cases incl. 49,999.99 / 50,000 / 50,000.01) |
| Added (not in Table 3.3.1.1) | Lead-time timestamps | `requisition.entity.ts` `submittedAt`, `supervisorDecidedAt`, `fulfilledAt`, `slaDeadline` | **Partial** (no separate "reviewed" and "completed") | ASVS cycle (timestamps recorded and ordered), `requisitions.service.spec` |

## Reports and forms

**Reports (PDF and Excel, `ReportType`):** Asset Master List, Requisition History Log, Asset Issuance Record, Asset Return Record, Physical Count Summary, Disposal Documentation Report, Audit Trail Report, plus Repair History (not in the paper). Asset Utilization Summary: **not built**. → **7 of the paper's 8 reports built**, plus 1 extra (Repair History) = 8 report types in code.

**Official forms (PDF, `OfficialFormType`, generators in `Backend/src/reports/forms/`):** RIS, RSMI, RSPI, Receipt of Returned Property, Receipt of Returned SEP, Annex A.4, Move-In, Move-Out, Sticker Card, ICS, IAR, WMR, RPCI, PAR, RPCPPE, IIRUP, RLSDDP, PTR → **18 of 18 forms built**. (The paper's list of "17" names 18 forms; the code has all 18.) Forms are PDF only. Known fidelity differences from the official templates: `docs/guides/COA-FORMS-AUDIT.md`. Separately, `RECORD_PRINT` (numbered paper copy of a record) is not a COA form.
