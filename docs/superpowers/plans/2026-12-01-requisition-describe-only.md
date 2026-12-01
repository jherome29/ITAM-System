# Requisitions Without a Stock Catalogue — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Employees and Supervisors file a requisition by describing what they need and why, and can no longer see available stock through any screen or API response.

**Architecture:** Backend first: a single `seesStock(role)` rule decides who may see stock; the catalogue endpoints and the `inInventory` hint on requisition responses follow it, and fulfilment stops forcing an exact match on described lines. Frontend then drops the catalogue (page, menu, dashboard link and search, picker) and makes the shared `RequisitionForm` describe-only; the custodian's handover lists suggested matches first but allows any available unit of the type.

**Tech Stack:** NestJS 11 + TypeORM + Jest (backend), Next.js 16 / React 19 + Vitest + Testing Library (frontend), shared types in `packages/shared`.

**Spec:** `docs/superpowers/specs/2026-12-01-requisition-describe-only-design.md`

## Global Constraints

- Roles that **see stock**: `asset_custodian`, legacy `it_personnel`, legacy `property_custodian`, retired `property_officer`, `system_admin`, `management`. Everyone else (`employee`, `supervisor`) does not.
- No schema change. `requisition_items.catalogue_brand` and `in_inventory` stay; `inInventory` is still computed at submission.
- Category labels, exact copy: `Computer / IT equipment` → `ICT`, `Furniture / office equipment` → `Fixed`, `Office supplies` → `Supplies`.
- Request type stays derived: `Supplies` → `supply`, anything else → `new`.
- Reason (justification) minimum 20 characters; quantity 1 to `MAX_REQUEST_QUANTITY` (never a stock count).
- `/employee/catalogue` (with or without `?q=`) redirects to `/employee/requisitions/new`.
- UI must use the kit (`Field`, `controlClass`/`inputClass`, `DateField`, `Notice`, `PrimaryButton`); `Frontend/lib/ui-consistency.spec.ts` must stay green. Wording: "Fulfillment", "Could not …", `…`.
- Commit on branch `feature/requisition-describe-only` (already created from `origin/develop`). Push with `git push -u origin feature/requisition-describe-only` (the branch currently tracks `origin/develop`; do not push to it).
- Windows: run npm/npx through the PowerShell tool, not Bash.

## Review Focus

1. An employee types a description that exactly equals a stock item → `inInventory` is `true` in the DB but absent from every response they receive, and the custodian can still issue a different unit of the same type. (Task 1 test `hides inInventory from an employee even when it is true`; Task 2 test `fulfils a described line with a non-matching unit`.)
2. A supervisor's approval queue (`GET /requisitions`, paginated) carries no `inInventory` on any item. (Task 1 test `strips inInventory inside a paginated list`; Task 2 e2e.)
3. A legacy `it_personnel` / `property_custodian` account still sees the hint and the catalogue. (Task 1 `it.each` over all stock roles.)
4. An employee crafts a `POST /requisitions` with `catalogueBrand` to force the strict match → the brand is dropped for non-stock roles. (Task 1 test `drops catalogueBrand sent by a requester who cannot see stock`.)
5. An old bookmark `/employee/catalogue?q=laptop` lands on the new-requisition screen, not a 404. (Task 4 test.)

---

### Task 1: Stock-visibility rule and redaction of `inInventory`

**Files:**
- Create: `Backend/src/requisitions/stock-visibility.ts`
- Create: `Backend/src/requisitions/stock-visibility.spec.ts`
- Modify: `Backend/src/requisitions/requisitions.controller.ts` (`findAll` ~58, `findMine` ~107, `findDecided` ~124, `findOne` ~199, `create` ~309, `approve` ~330, `reject` ~353)
- Modify: `Backend/src/requisitions/requisitions.service.ts:883-899` (create: drop `catalogueBrand` for non-stock roles)
- Test: `Backend/src/requisitions/requisitions.controller.spec.ts`, `Backend/src/requisitions/requisitions.service.spec.ts`

**Interfaces:**
- Produces: `seesStock(role: UserRole): boolean` and `withoutStockHints<T>(payload: T, role: UserRole): T` exported from `stock-visibility.ts`. `withoutStockHints` handles a requisition (`{ items: [...] }`), a paginated result (`{ data: requisition[] }`) and a plain array; returns the input untouched when `seesStock(role)`; otherwise returns copies with `inInventory` deleted from each item. Never mutates its input.

- [ ] **Step 1: Write the failing tests** in `stock-visibility.spec.ts`:
  - `it.each([ASSET_CUSTODIAN, IT_PERSONNEL, PROPERTY_CUSTODIAN, PROPERTY_OFFICER, SYSTEM_ADMIN, MANAGEMENT])('%s sees stock')` → `seesStock(role) === true`; `it.each([EMPLOYEE, SUPERVISOR])` → `false`.
  - `hides inInventory from an employee even when it is true`: `withoutStockHints({ id: 'r', items: [{ id: 'i', inInventory: true, itemDescription: 'x' }] }, EMPLOYEE).items[0]` has no `inInventory` key (`expect('inInventory' in item).toBe(false)`) and keeps `itemDescription`.
  - `strips inInventory inside a paginated list`: `{ data: [req, req], total: 2 }` for `SUPERVISOR` → every item of every `data[n].items` lacks the key; `total` is still 2.
  - `leaves the payload untouched for a custodian`: result `toBe` the same object for `ASSET_CUSTODIAN`.
  - `does not mutate the input`: after redacting for `EMPLOYEE`, the original item still has `inInventory: true`.

- [ ] **Step 2: Run** `cd Backend; npx jest src/requisitions/stock-visibility.spec.ts` → FAIL (module not found).

- [ ] **Step 3: Implement** `seesStock` and `withoutStockHints` in `stock-visibility.ts` (a `Set<UserRole>` of the six stock roles; comment `// SVC: Design & Transition — least privilege: requesters never see stock`).

- [ ] **Step 4: Run** the same command → PASS.

- [ ] **Step 5: Wire the controller.** Wrap the `data` of `findAll`, `findMine`, `findDecided`, `findOne`, `create`, `approve`, `reject` in `withoutStockHints(result, req.user.role)`. Add to `requisitions.controller.spec.ts`: `findOne returns no inInventory to an employee` (service mock returns an item with `inInventory: false`; response `data.items[0]` lacks the key) and `findAll keeps inInventory for an asset custodian`.

- [ ] **Step 6: Drop a requester's `catalogueBrand`.** In `RequisitionsService.create`, when `!seesStock(role)`, treat `item.catalogueBrand` as `undefined` both for `isInCatalogue(...)` and for the saved line. Add to `requisitions.service.spec.ts`: `drops catalogueBrand sent by a requester who cannot see stock` (employee DTO with `catalogueBrand: 'Dell'` → saved item `catalogueBrand` is `null`, `isInCatalogue` called with `undefined` as the 4th argument) and `keeps catalogueBrand for an asset custodian`.

- [ ] **Step 7: Run** `cd Backend; npx jest src/requisitions` → PASS.

- [ ] **Step 8: Commit** `feat(requisitions): hide stock hints from requesters who cannot see stock`.

---

### Task 2: Catalogue endpoints custodian-only; described lines not forced to an exact match

**Files:**
- Modify: `Backend/src/assets/assets.controller.ts:94-119` (both `@Roles` lists)
- Modify: `Backend/src/requisitions/requisitions.service.ts:1371` and `:1564`
- Test: `Backend/src/requisitions/requisitions.service.spec.ts`, `Backend/test/property-requisitions.e2e-spec.ts`

**Interfaces:**
- Consumes: `withoutStockHints` (Task 1) is already applied to responses.
- Produces: `GET /api/v1/assets/catalogue` and `/catalogue/items` → `@Roles(UserRole.ASSET_CUSTODIAN)` only (RolesGuard already treats the legacy custodian values as the same role). Strict match rule = `line.catalogueBrand != null` (was `catalogueBrand != null || inInventory`).

- [ ] **Step 1: Write the failing unit test** in `requisitions.service.spec.ts`: `fulfils a described line with a non-matching unit` — line `{ itemDescription: 'Dell Latitude 5440', assetType: ICT, catalogueBrand: null, inInventory: true }`, handover pick is an available serviceable ICT asset described `'Lenovo ThinkPad T14'` → fulfil resolves (no `'Select a matching inventory record'`). Keep/confirm the existing case where `catalogueBrand: 'Dell'` with a non-matching unit is still a 400. Update any existing case that expects the 400 for an `inInventory: true`, `catalogueBrand: null` line.

- [ ] **Step 2: Run** `cd Backend; npx jest src/requisitions/requisitions.service.spec.ts -t "described line"` → FAIL (400).

- [ ] **Step 3: Implement** the two condition changes at `:1371` and `:1564`.

- [ ] **Step 4: Run** `cd Backend; npx jest src/requisitions src/assets` → PASS.

- [ ] **Step 5: e2e.** In `property-requisitions.e2e-spec.ts`, add `describe('stock is hidden from requesters')`:
  - `it.each(['EMP', 'APPROVER'])('%s cannot read the catalogue (403)')` on both `/api/v1/assets/catalogue/items` and `/api/v1/assets/catalogue`.
  - Keep the existing `the Property Custodian can read the catalogue…` case (expects 200).
  - `an employee's own requisition carries no inInventory`: `EMP` files a line, `GET /requisitions/:id` as `EMP` → no item has an `inInventory` key; same id as `PC`/`IT1` (whichever is in scope) → the key is present.
  - `the approver's queue carries no inInventory`: `GET /requisitions` as `APPROVER` → no item in `data.data[*].items` has the key.

- [ ] **Step 6: Run** `cd Backend; npm run test:e2e:local -- property-requisitions` (Docker must be running) → PASS. Then `npm run test:e2e:local -- requisition-workflow` → PASS (its line 244 still sends `catalogueBrand` as a custodian-style pick; if it files as an employee, change that test to expect the brand dropped, per Task 1).

- [ ] **Step 7: Commit** `feat(assets): restrict the stock catalogue to custodians; allow any unit for a described line`.

---

### Task 3: Describe-only `RequisitionForm`

**Files:**
- Modify: `Frontend/components/requisitions/RequisitionForm.tsx` (whole component)
- Modify: `Frontend/components/prototype/WorkflowPage.tsx:816` and `Frontend/components/employee/EmployeeWorkspace.tsx:153` (drop the `defaultItem` prop if passed)
- Test: `Frontend/__tests__/requisition-form.test.ts`; Create: `Frontend/components/requisitions/RequisitionForm.spec.tsx`

**Interfaces:**
- Produces (from `RequisitionForm.tsx`):
  - `REQUEST_CATEGORIES: ReadonlyArray<{ value: 'ICT' | 'Fixed' | 'Supplies'; label: string }>` with the three exact labels from Global Constraints.
  - `deriveRequisitionType(assetType: string): 'new' | 'supply'` (signature changes from taking a catalogue item).
  - `RequisitionFormValues = { justification; requiredDate; itemDescription; quantity; assetType }` (all `string`); `buildCreateRequisitionDto(v)` → `{ requisitionType: deriveRequisitionType(v.assetType), justification, requiredDate, items: [{ itemDescription, quantity: Number(quantity), assetType, justification }] }` — no `assetClass`, no `catalogueBrand`.
  - `RequisitionForm({ onSubmit })` — `defaultItem` removed.

- [ ] **Step 1: Rewrite the failing tests** in `requisition-form.test.ts`:
  - `deriveRequisitionType('Supplies') === 'supply'`; `'ICT'` and `'Fixed'` → `'new'`.
  - `buildCreateRequisitionDto` output item has exactly the keys `itemDescription, quantity, assetType, justification` (`Object.keys(...).sort()`), `quantity` is a number, `requisitionType` is derived.
  - `REQUEST_CATEGORIES` equals the three `{ value, label }` pairs exactly.
  Remove the old catalogue-brand case.

- [ ] **Step 2: Write** `RequisitionForm.spec.tsx` (mock `@/lib/api/requisitions`): renders a "Category" select whose option texts are the three labels; a "What do you need?" text input; no text matching `/in stock|available|inventory|catalogue/i` anywhere in the rendered form; submitting calls `requisitionsApi.create` with a DTO whose item has no `assetClass`/`catalogueBrand`.

- [ ] **Step 3: Run** `cd Frontend; npx vitest run __tests__/requisition-form.test.ts components/requisitions/RequisitionForm.spec.tsx` → FAIL.

- [ ] **Step 4: Implement** the form: fields in order Category (`select`, default `ICT`), What do you need? (`input`, required, placeholder `e.g. 27-inch monitor, USB-C docking station`), Quantity (`min 1`, `max MAX_REQUEST_QUANTITY`), Date needed (`DateField`, `min={localToday()}`), Reason (`textarea`, `minLength={20}`, placeholder `Explain what you need it for.`). Keep the "Request type" chip and the routing note, reworded to: `Your Approving Officer reviews this first. The custodian then finds a matching item and issues it, or tells you if it has to be sourced.` Remove the amber "not in inventory" box, the picker, the manual toggle and `CatalogueItemPicker` import.

- [ ] **Step 5: Run** step 3's command plus `npx vitest run lib/ui-consistency.spec.ts` → PASS.

- [ ] **Step 6: Commit** `feat(requisitions): describe-only requisition form`.

---

### Task 4: Remove the catalogue from the requester screens

**Files:**
- Delete: `Frontend/components/requisitions/CatalogueItemPicker.tsx`
- Modify: `Frontend/app/employee/catalogue/page.tsx` → `redirect('/employee/requisitions/new')` from `next/navigation`
- Modify: `Frontend/components/employee/EmployeeWorkspace.tsx` (remove `'catalogue'` from `EmployeeSlug`, the `catalogueQuery` prop, `EmployeeCatalogue`, `CATALOGUE_FILTERS`, `CATALOGUE_LIMIT` and their imports)
- Modify: `Frontend/components/employee/EmployeeDashboard.tsx:114` (remove the "Browse catalogue" quick link; replace with `{ href: '/employee/requisitions/new', label: 'New requisition', icon: … }` only if no such link exists already)
- Modify: `Frontend/components/employee/EmployeeDashboardSearch.tsx` (remove the "Asset catalogue" group and its fetch; `loading`/`incomplete` depend on history only)
- Modify: `Frontend/lib/roles/role-navigation.ts:43` (remove the "Asset Catalogue" item)
- Modify: `Frontend/lib/api/assets.ts` (remove `catalogue`, `catalogueItems`, `CatalogueItem`)
- Modify: `Frontend/lib/requisitions/catalogue-items.ts` (remove `maxRequestQuantity`, `formatAvailability`; keep `MAX_REQUEST_QUANTITY`, `requisitionItemsLabel`)
- Test: `Frontend/__tests__/role-prototype.test.ts:16`, `Frontend/__tests__/catalogue-items.test.ts`, `Frontend/__tests__/role-router-links.test.tsx`

**Interfaces:**
- Consumes: `RequisitionForm({ onSubmit })` from Task 3.

- [ ] **Step 1: Update the failing tests:** in `role-prototype.test.ts` the employee menu no longer contains `'Asset Catalogue'` (assert `not.toContain`); in `catalogue-items.test.ts` delete the `maxRequestQuantity`/`formatAvailability` cases; in `role-router-links.test.tsx` add `redirects the retired /employee/catalogue to the new requisition screen`, calling the page with `searchParams: Promise.resolve({ q: 'laptop' })` and asserting the redirect digest contains `/employee/requisitions/new` (same technique as its `routeDigest` helper).

- [ ] **Step 2: Run** `cd Frontend; npx vitest run __tests__/role-prototype.test.ts __tests__/role-router-links.test.tsx` → FAIL.

- [ ] **Step 3: Make the changes** listed under Files.

- [ ] **Step 4: Verify nothing still references the catalogue:** `cd Frontend; npx tsc --noEmit` → no errors; Grep `Frontend` (excluding `node_modules`) for `catalogueItems|CatalogueItemPicker|/employee/catalogue` → only the redirect page and its test.

- [ ] **Step 5: Run** `cd Frontend; npm run test; npm run lint` → PASS.

- [ ] **Step 6: Commit** `feat(employee): remove the asset catalogue from requester screens`.

---

### Task 5: Fulfillment handover — suggested matches first, any unit allowed for a described line

**Files:**
- Modify: `Frontend/components/requisitions/FulfillmentHandover.tsx` (lines 18-20, 22-45 automatic selection, 110-115 tag check, 157-168 choices)
- Create: `Frontend/lib/requisitions/unit-choices.ts`, `Frontend/lib/requisitions/unit-choices.spec.ts`

**Interfaces:**
- Produces: `isCataloguePicked(item: Pick<RequisitionItem, 'catalogueBrand'>): boolean` (`catalogueBrand != null`) and `unitChoices(item: RequisitionItem, units: Asset[]): { suggested: Asset[]; others: Asset[] }` — `units` is the available stock of the line's type; `suggested` = units that `matchesRequisitionCatalogueItem`; `others` = the rest when the line is described, `[]` when it is catalogue-picked.

- [ ] **Step 1: Write the failing tests** in `unit-choices.spec.ts`: a described line (`catalogueBrand: null, inInventory: true`) with units `[exact, other]` → `{ suggested: [exact], others: [other] }`; a catalogue-picked line (`catalogueBrand: 'Dell'`) → `{ suggested: [exact], others: [] }`; a described line with no exact match → `{ suggested: [], others: [all] }`.

- [ ] **Step 2: Run** `cd Frontend; npx vitest run lib/requisitions/unit-choices.spec.ts` → FAIL.

- [ ] **Step 3: Implement** `unit-choices.ts`, then use it in the handover: `automaticSelections` only auto-picks for catalogue-picked lines; for a described line the select shows an optgroup `Matches the description` (suggested) then `Other available units` (others, filtered by the existing ≥2-character search when there are many); the tag check rejects a non-matching unit only when `isCataloguePicked(item)`. Replace the `inInventory` checks at lines 113 and 159.

- [ ] **Step 4: Run** `cd Frontend; npm run test` → PASS.

- [ ] **Step 5: Drive it** (RUN-LOCAL.md §11, throwaway Postgres, never Supabase): as an employee file "Dell Latitude 5440" (an exact stock description) — the form shows no stock wording, the requisition detail shows no "Not in inventory" chip; approve as the Approving Officer; as the Asset Custodian open Fulfil and issue a *different* ICT unit → fulfilled. Run the overflow probe at 1440 and 1366 on the new form.

- [ ] **Step 6: Commit** `feat(fulfillment): suggest matching units but allow any unit for a described line`.

---

### Task 6: UAT smoke, documentation, full checks

**Files:**
- Modify: `Backend/test/uat-smoke.mjs:83,108-117`
- Modify docs: `CLAUDE.md` (§4 matrix row "Browse the asset catalogue" → Employee —, Supervisor —, Asset Custodian ✓; Module 2 screens and "Request type is derived" paragraph; §10 Employee pages: drop `/employee/catalogue`, note it redirects), `docs/guides/ROLES.md:57,84,232,262`, `docs/guides/UAT-TESTER-GUIDE.md:55,74`, `docs/guides/SYSTEM-FLOW.md:38,42,135`, `FEATURE-STATUS.md`, `README.md` (endpoint list, if it names the catalogue), `NEXT-TIME.md`

- [ ] **Step 1: Smoke script.** Section 2: replace the employee catalogue `expectOk` with `expectDenied('employee', 'GET', '/v1/assets/catalogue/items?limit=5', undefined, 'the stock catalogue')` and the same for `'supervisor'`. Section 4: file `{ requisitionType: 'new', …, items: [{ assetType: 'ICT', itemDescription: '[UAT-SMOKE] laptop for field work', quantity: 1 }] }` (no catalogue lookup), fulfil as `'it'`, and add `check('employee sees no stock hint', !(done.data?.items ?? []).some((i) => 'inInventory' in i))`.

- [ ] **Step 2: Docs** as listed; the UAT guide's "Try this" becomes: open **New requisition**, describe what you need and why, then follow it in My Requisitions.

- [ ] **Step 3: Full gate** per `CHECKS.md`, in order: backend `npm run lint`, `npm run test`, `npm run test:cov` (gate 70/55/55/70), `npm run test:e2e:local`; frontend `npm run lint`, `npm run type-check`, `npm run test`; root `npm run secretlint`, `npm run audit:check`. All zero errors.

- [ ] **Step 4: Commit** `docs: requesters describe what they need; stock catalogue is custodian-only`, push with `-u origin feature/requisition-describe-only`, open a PR to `develop`.
