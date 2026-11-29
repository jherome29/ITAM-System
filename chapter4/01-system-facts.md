# 01 — System facts (read from the code, 2026-11-29)

Branch checked: `Update-UI-UX-SEPTEMBER-29-afdm-fix` (HEAD 392db51). Every line names its source.

## Stack and versions
| Item | Value | Source |
|---|---|---|
| Frontend | Next.js 16.4.6, React 19.2.4, Tailwind ^4, TypeScript ^5 | `Frontend/package.json` |
| Backend | NestJS ^11.0.1, TypeORM ^1.0.0, pg ^8.21, bcrypt ^6, helmet ^8.2, passport-jwt, @nestjs/throttler, @nestjs/schedule, pdfkit ^0.19, exceljs ^4.4 | `Backend/package.json` |
| Tests | Jest ^30 + ts-jest (backend), supertest ^7 (e2e), vitest ^4 (frontend) | `Backend/package.json`, `Frontend/package.json` |
| Shared | npm workspace `packages/shared` (enums, constants, classification) | `package.json`, `packages/shared/src` |
| Database | PostgreSQL; Supabase in dev; `Database/schemas/001…022` (020 is a numbering gap) | `Database/schemas/`, `Backend/src/app.module.ts` |
| Auth | NestJS JWT (passport-jwt), NOT Supabase Auth. 8 h access token (`JWT_EXPIRES_IN` default `8h`), 7-day single-use refresh token in an httpOnly cookie, stored as a bcrypt hash | `app.module.ts:37`, `auth/auth.controller.ts`, `auth/auth.service.ts:193` |
| Hosting | `docker-compose.yml` (dev), `docker-compose.prod.yml` (CICC), Railway + Cloudflare for UAT (`.github/workflows/deploy.yml`, `uat-smoke.yml`) | repo root |
| CI | Yes: `.github/workflows/ci.yml` (shared-pkg, backend-ci incl. tsc + eslint + build + unit + coverage threshold, SonarCloud, frontend-ci, backend-e2e on a Postgres container, docker-build), `security.yml` (secret scan, CodeQL, dependency audit, OWASP DC) | `.github/workflows/` |

Coverage gate that CI enforces: statements 65 / branches 55 / functions 55 / lines 65 (`Backend/package.json` → `jest.coverageThreshold`). **Chapter 3 says 70%. The gate in CI is 65% for lines.** Real result is far above both (see `qa/unit`).

## Architecture — does the code support "microservices-oriented, independently deployable"?
**No, not literally.** It is one NestJS application (`Backend/src/app.module.ts`) built into one Docker image; Asset, Requisition, Auth, Audit, Notification and Report are **modules** inside it (`Backend/src/{assets,requisitions,auth,audit,notifications,reports}`), sharing one database, one process and one deploy. They have clear module boundaries (own controller, service, entities) so they *could* be split later. `CLAUDE.md` §3.2 says the same. Chapter 3 wording should become "modular monolith with service-oriented module boundaries".

## Roles (code truth differs from the Chapter 3 four-role list)
Five live roles: Employee, Supervisor (Approving Officer), **Asset Custodian**, System Administrator, Management. "IT Personnel" and "Property Custodian" were merged into Asset Custodian on 2026-11-25; the old enum values remain only for legacy audit rows (`packages/shared/src/enums/index.ts`, `Backend/src/auth/guards/roles.guard.ts` `normalizeRole`). Chapter 3's "IT Personnel" = today's Asset Custodian.

## Database tables (TypeORM entities, `@Entity(...)`)
`users`, `assets`, `asset_transactions`, `asset_repairs`, `asset_requests`, `asset_request_attachments`, `requisitions`, `requisition_items`, `requisition_approvals`, `audit_logs`, `notifications`, `generated_forms`, `generated_reports`, `document_counters`, `system_config` — 15 tables.

- **Asset fields** (`assets/entities/asset.entity.ts`): sapClassification, itemCode, itemDescription, brand, serialNumber, propertyNumber, components, acquisitionCost, acquisitionDate, accountableOfficer, division, officeOrSection, officeLocation, condition, supplier, dateOfDelivery, assetClass (PPE/SEP/IES), assetType (ICT/Fixed/Supplies), qrCode, barcodeValue, status, custodianId, quantity, reorderLevel, expectedReturnDate, device photo (bytea).
- **Asset status values:** registered, available, issued, returned, transferred, under_repair, flagged_for_disposal, disposed (`enums/index.ts` `AssetStatus`).
- **Requisition status values:** draft, pending_supervisor, pending_fulfillment, on_hold, fulfilled, rejected, cancelled.
- **Lead-time timestamps** (`requisitions/entities/requisition.entity.ts`): `submittedAt`, `supervisorDecidedAt`, `fulfilledAt`, `slaDeadline`, plus `createdAt/updatedAt`, `slaBreachNotifiedAt`, `alternateRoutedAt`. There is **no separate "reviewed" vs "approved" timestamp** and no "completed" distinct from `fulfilledAt` → FR-10 is **Partial** against Chapter 3's five-stage list (submitted, reviewed, approved, issued, completed); approval time = `supervisorDecidedAt`, issue = `fulfilledAt`.
- **Audit table** `audit_logs`: userId, userRole, action (34 `AuditAction` values), recordId, record type, ip address, metadata (jsonb), createdAt. Immutable by DB trigger `audit_log_immutability` (`Database/schemas/002_security_hardening.sql`) — BEFORE UPDATE/DELETE raises.
- **Classification:** `classifyRegisteredAsset()` (`packages/shared/src/utils/asset-classification.ts`): Supplies → IES; ICT/Fixed with unit cost ≥ `PPE_MINIMUM` → PPE else SEP; no/invalid cost → undefined (rejected at registration, `assets.service.ts:962`).

## Counts
- Controllers: 13 files; `@Roles(...)` guard lines in `qa/endpoints-raw.txt` (raw grep, 179 decorator lines).
- Official COA/CICC form generators: **18** (`OfficialFormType` has 18 form values + `RECORD_PRINT`, which is not a COA form). Files in `Backend/src/reports/forms/`.
- Management reports: **8** `ReportType` values (ASSET_MASTER_LIST, REQUISITION_HISTORY, ASSET_ISSUANCE, ASSET_RETURN, PHYSICAL_COUNT, REPAIR_HISTORY, DISPOSAL, AUDIT_TRAIL). Formats PDF and Excel (`reports.controller.ts`, `@IsIn(['PDF','Excel'])`). **Asset Utilization Summary is not built**; Repair History was added instead.
