# UAT scenarios (Chapter 3.6.3.2)

Use the UAT site and the **UAT test accounts in `docs/guides/UAT-TESTER-GUIDE.md`** (do not copy passwords here). Each step: do it, compare with the expected result, tick **Pass** or **Fail**, and write a note for any Fail. One scenario per tester role. A scenario is *completed* only when every step is Pass. Record the tester, date and start/stop time on the sheet.

## Scenario E — Employee
| # | Step | Expected result | Pass | Fail |
|---|---|---|:-:|:-:|
| E1 | Log in as the Employee | Employee dashboard shows; menu has only Employee items | ☐ | ☐ |
| E2 | Open **Catalogue**, search for an item type | Matching items listed | ☐ | ☐ |
| E3 | **New requisition**: pick an item, quantity, justification, required date; submit | Requisition number shown; status **Pending supervisor** | ☐ | ☐ |
| E4 | Open **My requisitions** and the new one | Timeline shows Submitted; the approver is named; 24-hour SLA shown | ☐ | ☐ |
| E5 | After the supervisor approves, open it again | Timeline shows Approved, then **Pending fulfillment** | ☐ | ☐ |
| E6 | After the custodian fulfils, check the requisition and **My assigned assets** | Status Fulfilled; the issued item appears in My assigned assets | ☐ | ☐ |
| E7 | Click **Print copy** on the requisition | A numbered paper copy opens (PR-YYYY-NNNN) | ☐ | ☐ |

## Scenario C — Asset Custodian (the old "IT Personnel")
| # | Step | Expected result | Pass | Fail |
|---|---|---|:-:|:-:|
| C1 | Log in as the Asset Custodian | Custodian dashboard with inventory cards | ☐ | ☐ |
| C2 | **Register** a new asset (all required fields) | Saved; class shown automatically (PPE ≥ ₱50,000, SEP below) | ☐ | ☐ |
| C3 | Open the asset, **Generate QR code** | QR label shown and can be printed | ☐ | ☐ |
| C4 | Open **QR scanner** and scan that QR (or type the code) | The same asset record opens | ☐ | ☐ |
| C5 | Open **Fulfillment**, pick the approved requisition, choose a unit, fulfil | Requisition Fulfilled; asset becomes Issued to the requester; PAR or ICS generated | ☐ | ☐ |
| C6 | Open **Management reports**, generate *Asset Master List* as PDF | A PDF downloads and lists the asset | ☐ | ☐ |
| C7 | Open **Reports & Forms**, check the archive | The generated form is listed with its document number | ☐ | ☐ |

## Scenario S — Supervisor (Approving Officer)
| # | Step | Expected result | Pass | Fail |
|---|---|---|:-:|:-:|
| S1 | Log in as the Supervisor | Dashboard with pending approvals | ☐ | ☐ |
| S2 | Open **Approvals**, open the employee's requisition | Details, justification and SLA shown | ☐ | ☐ |
| S3 | **Approve** with a comment | Moves to Pending fulfillment; employee is notified | ☐ | ☐ |
| S4 | Open another requisition and **Reject** with a reason | Status Rejected; reason is required and shown to the employee | ☐ | ☐ |
| S5 | Open **Approval history** | Both decisions listed with time taken | ☐ | ☐ |

## Scenario A — System Administrator
| # | Step | Expected result | Pass | Fail |
|---|---|---|:-:|:-:|
| A1 | Log in as the Administrator | Administration overview | ☐ | ☐ |
| A2 | **Users → Create user** with a strong password | User is listed; weak password is refused with a clear message | ☐ | ☐ |
| A3 | **Roles & assignment**: change that user's role | Role changes; shows in the list | ☐ | ☐ |
| A4 | Open **Audit log**, filter by the action just done | Entries for the user creation and role change show who, what, when, IP | ☐ | ☐ |
| A5 | Export the audit report (PDF or Excel) | File downloads | ☐ | ☐ |

After each scenario, give the tester the evaluation form (`evaluation-instrument.md`) and enter the answers into a copy of `responses-template.csv`.
