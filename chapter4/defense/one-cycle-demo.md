# One-cycle live demo (about 10 minutes)

Use the UAT or a local stack seeded with `npm run seed:demo` (Backend). Never real CICC data. Accounts: `demo-accounts.template.md` (copy to an untracked file, fill from `docs/guides/ROLES.md`). Use two browser profiles so you can switch roles without logging out; **log in once per account** (a second login signs the first session out: that is a security feature, `tokenVersion`).

| # | Role | Do this | Point out to the panel |
|---|---|---|---|
| 1 | Employee | Catalogue → New requisition → submit | Request number, status **Pending supervisor**, 24-hour SLA shown (FR-2, FR-3, FR-10) |
| 2 | Employee | Open the timeline | Who it is routed to and why (section, else division) (FR-4) |
| 3 | Supervisor | Approvals → open → Approve with a comment | Only this role sees the Approve button; employee gets a notification (FR-1, FR-6) |
| 4 | Asset Custodian | Fulfillment → pick the unit → fulfil | Asset moves to **Issued** to the requester; **PAR/ICS** form generated with a running number (FR-5, FR-9) |
| 5 | Asset Custodian | Asset page → QR code → QR scanner | Same record opens from the QR (Obtain/Build) |
| 6 | Employee | My assigned assets | The issued item now shows; request status **Fulfilled** |
| 7 | Employee | Print copy | Numbered paper copy with verification code (Module 8) |
| 8 | System Admin | Audit log, filter by the requisition | Every step above is there: who, role, action, IP, time; no edit or delete exists (append-only, DB trigger) |
| 9 | Management | Dashboard + Reports & Forms | Read-only; KPIs and the form archive reflect the new record |
| 10 | Employee | Try to open an Administrator URL | 403: the server refuses, not only the menu |

If something fails live: say so, show the audit trail anyway, and move on. Do not claim a feature that is in `chapter4/qa/DEFECT-LOG.md` as working (token still valid after logout, utilization report, replacement/disposal review screens).
