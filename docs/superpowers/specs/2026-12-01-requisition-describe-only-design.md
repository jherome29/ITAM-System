# Requisitions without a stock catalogue — design

**Date:** 2026-12-01 · **Status:** approved (option 1 + scope B) · **Size:** small change

## Intent

CICC asked that requesters stop seeing what is in stock. Today an employee opens the
Asset Catalogue (or the picker inside the requisition form) and sees every available item
with a count. That is more than a requester needs (least privilege, RA 10173 / NPC
2023-06 data minimisation applied to operational data), and it tells anyone with an
account exactly what equipment CICC holds. After this change a requester **describes what
they need and why**; the Asset Custodian, who already sees the registry, matches it to stock.

## Goals

- Employees and Supervisors (Approving Officers) cannot see available stock: not on a
  screen, not through the API, not through a hint on their own requisition.
- One requisition form for every requester: category, what you need (free text),
  quantity, date needed, reason.
- The custodian's fulfilment flow keeps working, matching a described line to a real unit.

## Non-goals

- No change to who sees inventory on the custodian, System Admin or Management side.
- No change to approval routing, SLA, replacement flow, Returns & Incidents.
- No schema change. `requisition_items.catalogue_brand` and `in_inventory` stay (old rows use them).

## Anti-goals (a failure even if it "works")

- Hidden in the UI but still served by the API.
- The requester can still infer stock from their own requisition (a "Not in inventory" chip,
  `inInventory` in a JSON response, a quantity cap equal to the stock count).
- The custodian is forced to issue the exact item an employee happened to type.

## Approaches considered

1. **Make the existing free-text mode the only mode** (chosen). The form already has a
   "Can't find it? Describe the item" path, and fulfilment already handles described lines
   (manual inventory search in `FulfillmentHandover`, backend skips catalogue matching).
   Smallest change; one form.
2. A second, separate form for non-custodians. Duplicates submit and validation logic;
   the two drift.
3. Hide the catalogue in the UI only. Rejected: the API would still answer.

**Scope B** (chosen over "Employees only"): the catalogue is closed to every requester who
is not a custodian, because a supervisor's job (approve or reject) does not need stock
levels, and a single rule is easier to keep right than a per-role switch.

## Design

**Form (`RequisitionForm`, used by Employee, Approving Officer and Asset Custodian):**
describe-only. Fields: Category (plain words mapped to `assetType`: "Computer / IT
equipment" = ICT, "Furniture / office equipment" = Fixed, "Office supplies" = Supplies),
What you need (text, required), Quantity (1 to `MAX_REQUEST_QUANTITY`), Date needed,
Reason (min 20 characters). Request type stays derived (`supply` for Office supplies,
else `new`). No stock wording anywhere on it.

**Screens removed for requesters:** the Asset Catalogue page and menu item, the dashboard
"Browse catalogue" quick link, the "Asset catalogue" group in the dashboard search, the
catalogue modal. `/employee/catalogue` redirects to `/employee/requisitions/new` so old
links and bookmarks still land somewhere useful.

**API:**
- `GET /assets/catalogue` and `GET /assets/catalogue/items`: Employee and Supervisor are
  removed from `@Roles`; they now answer 403 for them. Asset Custodian keeps access.
- Requisition responses drop `items[].inInventory` unless the caller is an Asset Custodian,
  the System Administrator or Management. Applies to every requisition read a requester
  or approver can make (list, mine, decided, one, and the create / approve / reject answers).
  The "Not in inventory" chip then disappears for them with no frontend role check.
- `inInventory` is still computed at submission as a hint for the custodian.

**Fulfilment:** a described line (no `catalogueBrand`) never forces an exact match, even if
`inInventory` is true. The handover shows exact matches first as suggestions and lets the
custodian choose any available, serviceable unit of the same type. Lines picked from the old
catalogue (`catalogueBrand` set, historical rows) keep the strict match.

**Accepted signal:** a custodian putting a requisition on hold still tells the requester the
item is not in stock (that is the hold's purpose). That is one answer about their own
request, not a browsable list, and is kept.

## Calls made by Claude (check these)

- Asset Custodians also lose the picker in their own requisition form (one form for
  everyone, no role switch). They still have the full registry, so nothing is lost.
- The catalogue endpoints stay (custodian-only) rather than being deleted, so the existing
  service code and its tests keep working; the picker component and catalogue page are deleted.
- The quantity cap no longer follows stock (it would reveal the count).

## Left to the builder

- Exact copy and helper text on the form.
- Where the stock-hint redaction helper lives inside the requisitions module.
