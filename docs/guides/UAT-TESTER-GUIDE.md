# AIMRS test guide for CICC officers

This guide helps you try out AIMRS, the Asset Inventory Management and Requisition System. No technical knowledge is needed.
Page 1 is for everyone. After that, **each role has its own page**: read the page for your role only.
Pictures of the flow are in `SYSTEM-FLOW.md` (paste into https://mermaid.live to see them).

---

## Page 1: Start here (everyone)

**What it is.** AIMRS replaces paper and spreadsheets for CICC's equipment. Staff ask for items, officers approve, custodians
hand items out and take them back, and every step is recorded and the official forms are made automatically.

**This is a test site.** Everything in it is practice data. Nothing you do affects real records. Try things, and tell us what
confused you.

**How to open it**
1. Open the link: **[ ______________________ ]** (your coordinator fills this in)
2. A page asks for the **access password**: **[ ______________________ ]** (your coordinator fills this in)
3. You then see the AIMRS sign-in page. Sign in with the login on your role's page.

**Four rules**
- **One person per login at a time.** If two people use the same login, they keep signing each other out.
- **Use only the link above**, not any other address you may have seen.
- **Nothing is deleted.** Every action is kept in a history (the Audit Log) for COA. That is on purpose.
- **Stuck or confused? That is useful.** Write down what you clicked and what you expected, and tell us.

**The story in five steps**
1. An **Employee** asks for an item (a requisition).
2. The **Approving Officer** says yes or no.
3. The **Custodian** hands the item over. Forms are made automatically.
4. The employee later **returns** it, or reports it **broken, lost or stolen**.
5. The **Custodian** deals with that, and **Management** and the **Admin** can see the whole history.

**Keep a paper copy (everyone)**
CICC asked for a printed proof after every step. You can print a copy of any **requisition**, **return or incident report** and **repair** that you can see.
- Right after you save a step (send a request, approve, reject, hand over, close a repair), a box asks **"Keep a paper copy?"**. Press **Print copy**, or **Not now**: it never blocks your work.
- Or open the record any time and use the **Paper copy** box at the bottom: **Print copy** makes a new copy, and **Open** shows an earlier one again. The box lists each copy with its number and code, so you can match a paper to the system.
- The copy opens in a new tab as a PDF. Print it from there. If nothing opens, allow pop-ups for this site; the file is downloaded instead.
- Each copy has its own number (like **PR-2026-0001**), the story so far step by step, a **verification code**, and lines to sign. A later copy of the same record says **REPRINT: copy 2**.
- Paper copies are not official COA forms, so they are **not** in the Forms Archive. They are found on the record itself.

---

## Page 2: Employee

**You are:** a staff member who needs equipment and looks after the items given to you.

**You can:** ask for items, track your requests, see what you hold, and report a return, repair, damage, loss or theft.
**You cannot:** approve anything, see other people's records, or change settings.

| Menu | What it does |
|---|---|
| Dashboard | A quick summary: what you hold, what is waiting |
| My Requisitions | Your requests and where each one is (waiting for approval, approved, issued). **New requisition** is here: describe what you need and why |
| My Assigned Assets | The items you hold. Start a return, repair, damage, loss or theft report from here |
| Returns & Incidents | Your reports and what the custodian decided |
| Notifications | Messages when something needs you or has changed |

**Where your work goes next:** a requisition goes to your **Approving Officer**, then to a **Custodian**. A return or incident report goes straight to a **Custodian**.

**Logins** (each tester takes one; the password is the same style for all)

| Tester | Email | Password | What this account already has |
|---|---|---|---|
| Employee 1 | uat.employee1@cicc.gov.ph | Employee1@CICC2026! | A laptop and a monitor. Nothing pending. **Try:** report a return or a repair |
| Employee 2 | uat.employee2@cicc.gov.ph | Employee2@CICC2026! | A monitor and a chair. A **return request is already filed** (AR-2026-0021). **Try:** open Returns & Incidents and follow it |
| Employee 3 | uat.employee3@cicc.gov.ph | Employee3@CICC2026! | A filing cabinet. A **requisition is waiting for approval** (REQ-2026-0054). **Try:** follow it in My Requisitions |
| Employee 4 | uat.employee4@cicc.gov.ph | Employee4@CICC2026! | An air conditioner. A **damage report is filed** (AR-2026-0022). **Try:** follow it, then see the repair |
| Employee 5 | uat.employee5@cicc.gov.ph | Employee5@CICC2026! | A chair. A requisition for a laptop is **approved and waiting for the Asset Custodian** (REQ-2026-0055). **Try:** watch it get issued |
| Employee (older account) | employee@cicc.gov.ph | Employee@CICC2026! | Many items and past requests (27 items, 48 requisitions): good for seeing a full history |

**Try this:** open **New requisition**, describe what you need and why, then follow it in My Requisitions as the other roles act on it. The form opens with Furniture / office equipment selected and a list of names below it. Change Category to Office supplies to see its list. Search or select a name, then edit the description as needed. Check that stock counts and availability are hidden. For Computer / IT equipment, type the description directly. The custodian matches your request to an item. When you send it, the **"Keep a paper copy?"** box appears: print it and check the number, the steps and the signature lines. Open the same request later and use **Paper copy** to print a second one: it says **REPRINT**.

---

## Page 3: Approving Officer

**You are:** the supervisor who decides whether a staff request goes ahead.

**You can:** approve or reject requests from your section (with a comment), see your decisions, and ask for your own items like anyone else.
**You cannot:** hand out assets or change accounts.

| Menu | What it does |
|---|---|
| Dashboard | How many requests are waiting and how fast you answer |
| Approval Queue | The requests waiting for you. Open one to **Approve** or **Reject** (a reason is required to reject) |
| Approval History | Every decision you made and how long it took |
| My Requisitions, My Assigned Assets | Your own requests and items, like any employee |
| Notifications | New requests for you, and reminders after 12 hours |

**The 24-hour target:** a request should be answered within 24 hours. After 12 hours you get a reminder, and after 24 hours the Admin and Management are alerted.

**Where your work goes next:** an approved request goes to the **Custodian**. A rejected one goes back to the employee with your reason.

| Login | Email | Password | Covers |
|---|---|---|---|
| Approving Officer | supervisor@cicc.gov.ph | Supervisor@CICC2026! | Operations / Field Operations (the demo employees above) |
| Approving Officer (Property & Supply) | psm.approver@cicc.gov.ph | PSMApprover@2026! | Property and Supply Management staff |

**Try this:** sign in as supervisor@, open the Approval Queue, and approve or reject **REQ-2026-0054** (Employee 3's request). After you decide, the **"Keep a paper copy?"** box offers a printed proof of your decision.

---

## Page 4: Asset Custodian

**You are:** the keeper of **every kind of equipment** — computers and ICT gear, furniture and fixed assets, and office supplies. (This used to be two separate roles, IT Asset Custodian and Property Custodian; they were merged into one on 2026-11-25 because CICC wants one person handling everything.)

**You can:** register assets, hand them out and take them back, fulfil approved requests of any kind, handle returns and incident reports, run repairs, manage supply stock, make official forms and reports.
**You cannot:** approve or fulfil **your own** requests — another custodian, or the Admin, does that.

| Menu | What it does |
|---|---|
| Dashboard | Stock, waiting requests, low-stock alerts |
| IT Assets / Fixed Assets / Supplies | Every asset, by kind, with its history. Add new ones here |
| Fulfillment | Approved requests waiting for you. **Fulfil** (and pick the unit to issue) or put **on hold** if out of stock |
| Custody & Issuance | Who holds what. Issue, transfer or take back an item |
| Maintenance | Items being repaired. Update progress, lend a spare, close as repaired or not repairable |
| Barcode Scanner | Scan an asset's QR label to open its record |
| Physical Count | The count sheet: what the system expects to find in each location |
| Disposal | Record the authorized official’s decision. After approval, record the date, method, and document reference for completed disposal. |
| Reports & Forms | Make the official forms (PAR, ICS, PTR and others) and see the archive |
| Management Reports | Master list, issuance, returns and repair reports (PDF or Excel) |

Where a queue offers **View** and **Manage**, View shows the record details. Open Manage for the history, documents, and any actions your role can take.

**Where your work goes next:** the employee is notified. Forms appear in the archive for Management.

**Not in the menu above, but reachable directly:** `/asset-custodian/returns-incidents` is your inbox for employees' return, repair, damage, loss and theft reports — **approve**, then **mark received**. Type that address after the site's address if the menu doesn't show it for you.

| Login | Email | Password |
|---|---|---|
| Asset Custodian | property.custodian@cicc.gov.ph | PropertyCustodian@2026! |

**Try this:** open `/asset-custodian/returns-incidents`. **AR-2026-0021** (a chair return) and **AR-2026-0022** (an air conditioner damage report) are waiting. Approve one, mark it received, and see what happens next (a repair record opens for the damage). Then open Fulfillment and fulfil **REQ-2026-0055** (Employee 5's laptop), and open Reports & Forms and make a form. Each step you finish (fulfil, hold, approve or complete a return or incident report, close a repair, lend a spare) offers a **paper copy**; the **Paper copy** box on every record has the earlier ones.

---

## Page 5: System Admin (System Administrator)

**You are:** the person who looks after accounts, settings and the full history.

**You can:** create and lock accounts, change roles, change settings, read the full Audit Log, and step in as the decider for a **custodian's own requests**.
**You cannot:** register or edit assets, or file requisitions yourself.

| Menu | What it does |
|---|---|
| Dashboard | What is waiting for **your decision** (requests a custodian filed for themselves, each with an Open link), system health, the background checks that send alerts, and the latest audit entries |
| Users & Accounts | Create, search, deactivate, unlock or sign out accounts; reset a password |
| Roles & Permissions | Change which of the five roles an account has |
| System Settings | Limits such as the approval time target, the repeat-repair limit, sign-in attempts, and the name and fund cluster printed on forms |
| Audit Log | Every action: who, what, when, from where. Filter and export it |
| Returns & Incidents, Repairs, Fulfillment | Only the requests a custodian filed for themselves |

| Login | Email | Password |
|---|---|---|
| System Admin | admin@cicc.gov.ph | Admin@CICC2026! |

**Try this:** on the Dashboard, the **Needs your decision** card and the amber lines above it show what custodians filed for themselves; press **Open** to go to it. Then open Users & Accounts and look at the demo accounts, then open the Audit Log and find the actions you saw other testers do. Every paper copy printed shows there too (**form generated**, with the copy number and who printed it).

---

## Page 6: Management

**You are:** a viewer who checks how the system is doing. **Read-only: you cannot change anything.**

| Menu | What it does |
|---|---|
| Dashboard | Key figures: requests, approvals and how fast they are, asset status |
| Disposal Review | Open a flagged asset and record the committee’s recommendation, proposed method, review date, and minutes reference. A recommendation to proceed moves the case to Pending approval. |
| Asset Reports, Requisition Reports, Repair & Disposal, Physical Count | Make reports as PDF or Excel |
| Audit Log | The full history, read-only |
| Forms Archive | Every official form made so far |

| Login | Email | Password |
|---|---|---|
| Management | management@cicc.gov.ph | Management@CICC2026! |

**Try this:** make an Asset Master List PDF, open the Forms Archive, and check the Audit Log shows what the other testers did. You can also open any record you are shown and print a **paper copy** of it from its **Paper copy** box (paper copies are not in the Forms Archive).
