// Single source for the Chapter 4 draft. Writes CHAPTER4_DRAFT.html (pasted into Google Docs) and CHAPTER4_DRAFT.md.
//   node chapter4/build-chapter4.ts
// Every number below comes from chapter4/qa/** or the code (paths in CHAPTER4_INPUTS.md). Do not edit a number here
// without re-running the test that produced it.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// **bold**, and [[PENDING ...]] rendered red + bold so it cannot be missed.
const inline = (s: string) =>
  esc(s)
    .replace(/\[\[(PENDING[^\]]*)\]\]/g, '<b><span style="color:#cc0000">[$1]</span></b>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const plain = (s: string) => s.replace(/\[\[(PENDING[^\]]*)\]\]/g, '[$1]');

const FONT = "font-family:'Times New Roman',serif;";
const html: string[] = [];
const md: string[] = [];
const MARK = 'background-color:#ffff00;';

const banner = (text: string) => {
  html.push(`<p style="${FONT}font-size:12pt;font-weight:bold;text-align:center;${MARK}"><span style="${MARK}">${esc(text)}</span></p>`);
  md.push(`\n**${text}**\n`);
};
const chapterTitle = (a: string, b: string) => {
  html.push(`<h1 style="${FONT}font-size:14pt;text-align:center;font-weight:bold;">${esc(a)}</h1>`);
  html.push(`<h1 style="${FONT}font-size:14pt;text-align:center;font-weight:bold;">${esc(b)}</h1>`);
  md.push(`# ${a}\n## ${b}\n`);
};
const h2 = (t: string) => { html.push(`<h2 style="${FONT}font-size:12pt;font-weight:bold;">${esc(t)}</h2>`); md.push(`\n## ${t}\n`); };
const h3 = (t: string) => { html.push(`<h3 style="${FONT}font-size:12pt;font-weight:bold;">${esc(t)}</h3>`); md.push(`\n### ${t}\n`); };
const p = (t: string) => { html.push(`<p style="${FONT}font-size:12pt;line-height:2;text-align:justify;text-indent:0.5in;">${inline(t)}</p>`); md.push(`${plain(t)}\n`); };
const bullets = (items: string[]) => {
  html.push(`<ul style="${FONT}font-size:12pt;">${items.map((i) => `<li style="${FONT}">${inline(i)}</li>`).join('')}</ul>`);
  md.push(items.map((i) => `- ${plain(i)}`).join('\n') + '\n');
};
const caption = (t: string) => { html.push(`<p style="${FONT}font-size:12pt;font-weight:bold;text-align:center;">${esc(t)}</p>`); md.push(`\n**${t}**\n`); };
const table = (cap: string, head: string[], rows: string[][]) => {
  caption(cap);
  const cell = (c: string, tag: 'td' | 'th') =>
    `<${tag} style="${FONT}font-size:10pt;border:1px solid #000;padding:3px;vertical-align:top;${tag === 'th' ? 'font-weight:bold;background-color:#d9d9d9;' : ''}">${inline(c)}</${tag}>`;
  html.push(
    `<table style="border-collapse:collapse;width:100%;"><tr>${head.map((h) => cell(h, 'th')).join('')}</tr>${rows
      .map((r) => `<tr>${r.map((c) => cell(c, 'td')).join('')}</tr>`)
      .join('')}</table><p style="${FONT}font-size:6pt;">&nbsp;</p>`,
  );
  md.push(`| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.map((r) => `| ${r.map(plain).join(' | ')} |`).join('\n')}\n`);
};
// Figures that now have a real picture (diagrams drawn from the code, screenshots of the running system on fictional demo data).
const FIGS: Record<string, string> = {
  '4.1.1': 'figures/fig-4.1.1-use-cases.png',
  '4.2.1': 'figures/fig-4.2.1-architecture.png',
  '4.2.2': 'figures/fig-4.2.2-requisition-sequence.png',
  '4.2.3': 'figures/fig-4.2.3-asset-lifecycle.png',
  '4.3.1': 'figures/web/fig-4.3.1-login.jpg',
  '4.3.2': 'figures/web/fig-4.3.2-employee-dashboard.jpg',
  '4.3.3': 'figures/web/fig-4.3.3-new-requisition.jpg',
  '4.3.4': 'figures/web/fig-4.3.4-requisition-timeline.jpg',
  '4.3.5': 'figures/web/fig-4.3.5-approvals-review.jpg',
  '4.3.6': 'figures/web/fig-4.3.6-register-asset.jpg',
  '4.3.7': 'figures/web/fig-4.3.7-asset-details.jpg',
  '4.3.8': 'figures/web/fig-4.3.8-fulfillment.jpg',
  '4.3.9': 'figures/web/fig-4.3.9-reports-forms.jpg',
  '4.3.10': 'figures/web/fig-4.3.10-admin-overview.jpg',
  '4.3.11': 'figures/web/fig-4.3.11-audit-log.jpg',
  '4.3.12': 'figures/web/fig-4.3.12-management-dashboard.jpg',
};
const figure = (n: string, t: string, note: string) => {
  if (FIGS[n]) return figureImage(n, t, FIGS[n]);
  html.push(`<p style="${FONT}font-size:11pt;text-align:center;border:1px dashed #888;padding:8px;">[[Insert screenshot: ${esc(note)}]]</p>`.replace('[[', '[').replace(']]', ']'));
  html.push(`<p style="${FONT}font-size:12pt;text-align:center;">Figure ${n}. ${esc(t)}</p>`);
  md.push(`\n> [Insert screenshot: ${note}]\n\nFigure ${n}. ${t}\n`);
};

// A real picture (the stress chart). Embedded as a data URI so it survives copy and paste into Google Docs.
const figureImage = (n: string, t: string, file: string) => {
  const b64 = readFileSync(join(here, file)).toString('base64');
  const mime = file.endsWith('.jpg') ? 'image/jpeg' : 'image/png';
  const width = file.includes('/web/') ? 560 : 600;
  html.push(`<p style="text-align:center;"><img src="data:${mime};base64,${b64}" width="${width}" alt="${esc(t)}"></p>`);
  html.push(`<p style="${FONT}font-size:12pt;text-align:center;">Figure ${n}. ${esc(t)}</p>`);
  md.push(`\n![Figure ${n}](${file})\n\nFigure ${n}. ${t}\n`);
};

// ============================================================================================
banner('>>> START OF CHAPTER 4 (added by Claude for the AIMRS capstone; check every [PENDING] item before submission) <<<');
chapterTitle('CHAPTER 4', 'IMPLEMENTATION, RESULTS, AND DISCUSSION');

p('This chapter presents the Asset Inventory Management and Requisition System (AIMRS) as it was actually built for the Cybercrime Investigation and Coordinating Center (CICC), and reports the results of the quality tests promised in Chapter 3. Every figure in this chapter was taken from the source code, from a recorded test run, or from the project database. Where a result could not yet be obtained, such as the comparison with CICC\'s paper process, it is marked [[PENDING]] with what is needed, and no value is given. Where the finished system differs from what Chapters 1 to 3 described, the difference is stated plainly.');
p('The chapter covers the requirements as built (4.1), the final design (4.2), the user interface (4.3), development, testing and deployment (4.4), the project results and analysis (4.5), and the improvements to the business process (4.6).');

// -------------------------------------------------------------------------------- 4.1
h2('4.1 Requirements Documentation');
h3('4.1.1 Detailed Event / Use Case Diagram');
p('AIMRS serves five roles. Chapter 3 (Sections 1.4.1 and 3.3.1) described four (Employee, Supervisor, IT Personnel and System Administrator). During development the IT Personnel and Property Custodian duties were merged into a single **Asset Custodian** role on 25 November 2026, because CICC asked that all assets be handled by one person, and a read-only **Management** role was added for oversight. In this chapter "Asset Custodian" is what Chapter 3 calls IT Personnel. The use cases of each role are listed in Table 4.1.1.');
table('Table 4.1.1. Use Cases by Role', ['Role', 'Main events (use cases)', 'Cannot do'], [
  ['Employee', 'Log in; browse the catalogue; submit a requisition; track own requests; view assets held; file a return, repair, damage, loss or theft request; print a numbered paper copy of own record; receive notifications', 'Approve, fulfil, register assets, view other users\' records'],
  ['Supervisor (Approving Officer)', 'Everything an Employee does; review requisitions routed to the section or division; approve or reject with comments; view approval history; mark self unavailable and name an alternate approver', 'Fulfil requisitions, manage assets or users'],
  ['Asset Custodian', 'Register and edit assets; generate and scan QR codes; issue, return, transfer, repair, flag for disposal; fulfil or hold approved requisitions; decide returns and incidents; run maintenance and repair with loaner units; generate the 18 official forms and management reports; view the registry', 'Fulfil or decide a request they filed themselves; manage users; approve requisitions'],
  ['System Administrator', 'Create and deactivate users; assign roles; configure the system (SLA, thresholds, entity name); view the full audit trail; approve any requisition; decide the requests a custodian filed for themselves', 'Register or edit assets; file requisitions'],
  ['Management', 'Read-only dashboards, reports, audit log and forms archive', 'File, approve or fulfil anything'],
]);
figure('4.1.1', 'AIMRS use case diagram', 'the use case diagram prepared from Table 4.1.1 (draw with the five roles and the events above)');

h3('4.1.2 Actual System Requirements');
p('Table 4.1.2 lists the eight functional requirements of Table 3.3.1.1 in Chapter 3 and the status of each in the finished code, followed by two capabilities that were added during development and are not in that table. A requirement is "Implemented" when the code exists and a test passed in the run described in Section 4.4, and "Partial" when it exists but falls short of what Chapter 3 said. The detailed test coverage of each is in Table 4.3.');
table('Table 4.1.2. Functional Requirements as Built', ['ID', 'Requirement (Chapter 3)', 'Status', 'Note'], [
  ['FR-1', 'Login and role access', 'Implemented', 'JWT login, five roles instead of four, lockout after five failed attempts. An access token stops working at logout (defect D-1, found by the security test and fixed, Section 4.4.6)'],
  ['FR-2', 'Catalogue browsing (descriptions, quantities, real-time availability)', 'Implemented', 'Catalogue and item search for requesters'],
  ['FR-3', 'Asset requisitioning (formal requests based on eligibility and need)', 'Implemented', 'Request type is derived from the item, not chosen by the user; replacements are checked against eligibility rules'],
  ['FR-4', 'Approval workflow (route to supervisors or management)', 'Partial', 'Routed automatically to the approving officer of the requester\'s section, else division, with an alternate approver and an administrator override. One approval level, not a chain; Management is read-only and does not approve'],
  ['FR-5', 'Configuration and lifecycle tracking (ID, assigned user, location, condition, full history)', 'Implemented', 'Eight asset states with an allowed-transition table; every transition is audited'],
  ['FR-6', 'Event alerts (low stock, overdue returns, requisitions past the SLA)', 'Implemented', 'Hourly and daily watchers; pending-approval nudge, SLA breach at 24 hours, overdue return, overdue repair'],
  ['FR-7', 'Incident reporting (missing or damaged assets flagged and removed from the pool)', 'Implemented, with one difference', 'Return, repair, damage, loss and theft requests. The asset leaves the available pool when the custodian completes the request, not at the moment it is filed, so that a false report cannot take an asset out of use'],
  ['FR-8', 'Service reporting (utilization rates, inventory accuracy against physical audits, requisition turnaround)', 'Partial', 'Physical Count Summary and Requisition History reports and dashboard turnaround figures exist; the Asset Utilization Summary (utilization rates) is not built. 7 of the 8 reports in Table 3.3.4.1 exist, plus a Repair History report'],
  ['Added', 'Asset classification (PPE, SEP, IES)', 'Implemented', 'PPE at ₱50,000 or more per unit, SEP below, supplies are IES; not an FR in Table 3.3.1.1'],
  ['Added', 'Lead-time timestamps', 'Partial', 'Submitted, decided, fulfilled and SLA deadline are stored; there is no separate "reviewed" or "completed" time. They feed the requisition turnaround of FR-8'],
]);
table('Table 4.1.3. Development Technologies', ['Layer', 'Technology (version)'], [
  ['Frontend', 'Next.js 16.4.6, React 19.2.4, Tailwind CSS 4, TypeScript 5'],
  ['Backend', 'NestJS 11, TypeORM 1.0, PostgreSQL driver pg 8.21, bcrypt 6, Helmet 8'],
  ['Reports and forms', 'pdfkit 0.19 (PDF), exceljs 4.4 (Excel)'],
  ['Database', 'PostgreSQL; Supabase in development and testing; CICC-managed PostgreSQL in production; 15 tables, schema scripts 001 to 022'],
  ['Testing', 'Jest 30 and ts-jest (unit), supertest 7 (integration and security), Vitest 4 (frontend)'],
  ['Delivery', 'Docker; GitHub Actions CI (type check, lint, build, unit tests with coverage gate, e2e on a PostgreSQL container, security scans); Railway and Cloudflare for the UAT site'],
]);
p('Non-functional requirements were handled as follows. Security is described in Table 4.2. The target of 98 percent inventory accuracy and the 24-hour approval target are service targets measured in Section 4.5. The hourly and daily alert watchers run on Asia/Manila time, so the 07:00 daily jobs fall on the CICC working day.');

// -------------------------------------------------------------------------------- 4.2
h2('4.2 Final Design of Software, Systems, Products, and Processes');
h3('4.2.1 System Architecture');
p('Chapter 3 described AIMRS as microservices-oriented and independently deployable. The finished code does not support that claim literally. AIMRS is one NestJS application, built into one Docker image, with one database. The Asset, Requisition, Authentication, Audit, Notification and Report services are **modules** of that application, each with its own controller, service and entities. The boundaries are clean enough that a module could be separated later, but today they run in one process and are deployed together. The architecture is therefore a **modular monolith with service-oriented module boundaries**. The Next.js frontend calls the NestJS REST API, and the API reads and writes PostgreSQL.');
figure('4.2.1', 'AIMRS system architecture (Next.js frontend, NestJS modular API, PostgreSQL)', 'architecture diagram: Frontend, API with the six modules, database, CICC reverse proxy for TLS');
table('Table 4.2.1. Backend Modules', ['Module', 'Responsibility'], [
  ['assets', 'Registry, lifecycle, QR and barcode, device photo, repairs and loaner units'],
  ['requisitions', 'Submission, routing to the approver, approval, fulfilment, SLA checks, replacement validation'],
  ['asset-requests', 'Returns and incidents (return, repair, damage, loss, theft)'],
  ['auth and users', 'Login, tokens, lockout, accounts and role assignment'],
  ['audit', 'Append-only audit trail and its read views'],
  ['notifications and scheduler', 'In-system alerts and the hourly and daily watchers'],
  ['reports', 'Eight report types (PDF and Excel), 18 COA forms, numbered record printouts'],
  ['system-config and admin', 'Runtime settings and the administrator dashboard figures'],
]);
h3('4.2.2 Sequence Diagrams');
p('The main flow is the requisition cycle. The Employee submits a requisition; the system routes it to the active Approving Officer of the requester\'s section (or division) and stamps a 24-hour SLA deadline; the Supervisor approves or rejects with a comment; on approval the requisition goes to the Asset Custodian, who fulfils it by linking an available unit and issuing it, which updates the asset to Issued, generates the PAR or ICS, and notifies the requester. Every step writes an audit entry. A rejected requisition ends with the reason shown to the requester. An approval that exceeds 24 hours triggers an alert to the System Administrator and Management.');
figure('4.2.2', 'Sequence diagram of the requisition cycle', 'sequence diagram: Employee, API, Supervisor, Asset Custodian, Audit; see docs/guides/SYSTEM-FLOW.md for the Mermaid source');
p('Two further sequences are documented in the repository (`docs/guides/SYSTEM-FLOW.md`): returns and incidents (request, custodian approval, hand-over, receipt) and repair (open, progress, loaner, close as repaired or unrepairable).');
h3('4.2.3 Asset Lifecycle Design');
p('An asset is Registered, then Available. From Available it can be Issued to a holder, Transferred, put Under Repair, or Flagged for Disposal. An issued asset can be Returned, and a returned or repaired asset becomes Available again. A flagged asset can be restored to Available only with a written justification, and Disposed is final because the disposal itself is a manual COA procedure that AIMRS documents but does not perform. The transition table lives in the asset service, so an invalid move, such as issuing an asset that is under repair, is refused. Each transition is performed by an authorised role, updates the record at once and writes an audit entry; where a COA form applies, it is generated.');
figure('4.2.3', 'Asset lifecycle state diagram', 'state diagram: registered, available, issued, returned, transferred, under_repair, flagged_for_disposal, disposed');

h3('4.2.4 Design Against ITIL 4 and Security by Design');
p('Each design decision maps to an activity of the ITIL 4 Service Value Chain, as Table 4.1 shows (six activities, as in Section 3.2.1 of Chapter 3; Section 1.3.2 of Chapter 1 says five, which should be made consistent). Security was designed in from the first line of code and is summarised in Table 4.2 together with how each control was verified in Section 4.4.6.');
table('Table 4.1. ITIL 4 Service Value Chain Activities, the ITAM Lifecycle Stage They Serve, and the Features That Realise Them', ['SVC activity', 'ITAM lifecycle stage', 'Implemented features', 'Status'], [
  ['Plan', 'Planning', 'Runtime-tunable settings: SLA hours, low-stock threshold, repeat-repair limit, entity name and fund cluster, with last-changed record', 'Implemented'],
  ['Engage', 'Planning (requests)', 'Requisition submission and status timeline; return, repair, damage, loss and theft requests; notifications with deep links', 'Implemented'],
  ['Design and Transition', 'Acquisition and operation (controls)', 'Role guards; routing to the approver by section then division; alternate approver; replacement-eligibility rules; asset-type scope; lifecycle transition table', 'Implemented (one approval level, not a multi-level chain)'],
  ['Obtain/Build', 'Acquisition', 'Asset registration with all CICC fields; QR and barcode; automatic PPE, SEP or IES class; 18 COA form generators', 'Implemented'],
  ['Deliver and Support', 'Operation and monitoring, maintenance, disposal documentation', 'Issuance, return, transfer, repair with loaner, flag for disposal, fulfilment queue, returns and incidents, event alerts', 'Implemented'],
  ['Improve', 'Monitoring across the lifecycle', 'Executive dashboards; append-only audit trail with filters and export; management reports; physical-count sheet', 'Implemented, except the Asset Utilization Summary report'],
]);
table('Table 4.2. Security by Design Controls: Implementation and Verification', ['Control', 'What the code does', 'Verification'], [
  ['Role-based access control', 'Guards and a role list on every route except health, login and refresh; the role is read from the database, not from the token; custodians are limited by asset type; a custodian cannot act on their own request', '262 of 262 unauthorized attempts blocked across 85 routes; a forged administrator claim is refused'],
  ['Authentication', 'JWT; passwords hashed with bcrypt at 12 rounds; 12-character complex passwords; lockout after 5 failed attempts; login rate limit; a new login ends the previous session; refresh tokens stored hashed in an httpOnly cookie', 'Fifth wrong password locks the account (403); expired token 401; old token after a new login 401. Gap: access token valid after logout'],
  ['Audit trail', 'User, role at the time, action, record, IP and time on 34 action types; append-only: no update or delete route and a database trigger that rejects both', '7 of 7 state-changing actions logged (100 percent); update on the audit table rejected by the trigger'],
  ['Data minimization', 'The user record holds employee ID, name, email, division, office or section, role and security fields only; no HR or payroll data; hashes never returned', 'No credential fields in any response tested'],
  ['Encryption in transit', 'TLS terminated by CICC IT (production); Helmet security headers with a strict content policy; verified TLS to the database by default', 'Code review; not exercised in the local test run'],
  ['Encryption at rest', 'No application-level encryption; passwords and refresh tokens are one-way hashed; data at rest is protected by the database host', 'Code review; a deployment control, not an AIMRS feature'],
]);

// -------------------------------------------------------------------------------- 4.3
h2('4.3 User-Interface Design (Presentation of the Developed System)');
p('Every role has one workspace and a menu that shows only what that role may use; the server still checks every request, so hiding a menu item is a convenience and not the security control. All screens share one set of interface components, one type scale (nothing smaller than 14 pixels, because several CICC staff are older), and one colour palette. An automated test fails the build when a screen departs from that kit.');
bullets([
  '**Employee workspace**: dashboard, catalogue, new requisition, My requisitions with a status timeline, My assigned assets, Returns and incidents, Notifications.',
  '**Approving Officer workspace**: dashboard, Approvals queue with a review drawer, Approval history, own requisitions.',
  '**Asset Custodian workspace**: dashboard, ICT, Fixed and Supplies registries, asset details with QR code and photo, QR scanner, Fulfillment queue, Custody and issuance, Maintenance and repair, Physical inventory, Disposal, Reports and forms, Management reports.',
  '**System Administrator workspace**: Administration overview ("Needs your decision" card), Users, Roles and assignment, System settings, Audit log, and the fallback screens for requests a custodian filed for themselves.',
  '**Management workspace**: read-only executive dashboard, asset, requisition, maintenance and physical-count reports, audit log and forms archive.',
]);
for (const [n, t, note] of [
  ['4.3.1', 'Login page', 'login screen'],
  ['4.3.2', 'Employee dashboard', 'employee dashboard'],
  ['4.3.3', 'New requisition form', 'new requisition'],
  ['4.3.4', 'Requisition status timeline', 'requisition detail with timeline'],
  ['4.3.5', 'Approving Officer review drawer', 'approvals queue with review drawer'],
  ['4.3.6', 'Asset registration form with automatic classification', 'register asset form'],
  ['4.3.7', 'Asset details with QR code and lifecycle history', 'asset detail page'],
  ['4.3.8', 'Fulfillment queue', 'custodian fulfillment queue'],
  ['4.3.9', 'Reports and forms catalogue and archive', 'forms workspace'],
  ['4.3.10', 'Administration overview', 'admin dashboard'],
  ['4.3.11', 'Audit log with filters', 'audit log page'],
  ['4.3.12', 'Management executive dashboard', 'management dashboard'],
] as const) figure(n, t, note);
p('The screens in Figures 4.3.1 to 4.3.12 were captured from a test installation of AIMRS filled with clearly fictional demonstration data (the names, items and requisitions are invented); no CICC record appears in them. Further screens, such as Custody and Issuance, Maintenance and Repair, the QR scanner, the user directory and the system settings, were captured the same way and are kept with the project files.');

// -------------------------------------------------------------------------------- 4.4
h2('4.4 Development, Testing, and Deployment');
h3('4.4.1 Deployment Outcomes');
p('The team worked in two-week Scrum sprints on feature branches that were merged into `develop` through pull requests with automated checks. Every push runs the CI workflow: TypeScript check, lint, build, unit tests with a coverage gate, the end-to-end suite on a PostgreSQL container, and Docker image builds. A second workflow runs secret scanning, CodeQL and dependency audits. Pull requests to `main` need two reviews and every security check to pass.');
p('For user testing, `develop` is deployed automatically to a temporary UAT environment on Railway behind Cloudflare, and a smoke-test workflow logs in as each role after every deployment. The environment holds synthetic data only. The production deployment on CICC servers, with TLS terminated by CICC IT, [[PENDING – needs CICC server access and handover schedule]].');
h3('4.4.2 System Testing and Quality Evaluation');
p('Testing followed Section 3.6 of Chapter 3: unit tests, security and integration tests against the OWASP Application Security Verification Standard (ASVS), load, stress and soak tests, and a User Acceptance Test (UAT). The tests were run on 29 November 2026 on a throwaway PostgreSQL 16 container started only for the run and removed afterwards, with dummy accounts. No production or CICC data and no shared database were touched. The raw outputs are kept with the project (`chapter4/qa/`).');

h3('4.4.3 Functional Requirements Test');
table('Table 4.3. Functional Requirement Test Results', ['FR', 'Tests that cover it', 'Level', 'Result'], [
  ['FR-1', 'Role guard unit tests; security e2e (escalation 403, no token 401, forged role claim 403, tampered token 401); RBAC matrix; lockout test', 'Unit, integration', 'Pass (D-1 found and fixed)'],
  ['FR-2', 'Asset catalogue unit tests; property requisition e2e', 'Unit, integration', 'Pass'],
  ['FR-3', 'Requisition service unit tests; requisition workflow e2e; full-cycle test', 'Unit, integration', 'Pass'],
  ['FR-4', 'Routing, approve and reject unit tests; alternate approver e2e; audit completeness test', 'Unit, integration', 'Pass (single level only)'],
  ['FR-5', 'Lifecycle transition unit tests; replacement and repair e2e; repairs e2e', 'Unit, integration', 'Pass'],
  ['FR-6', 'Scheduler and notification unit tests; notifications scheduler e2e', 'Unit, integration', 'Pass'],
  ['FR-7', 'Returns and incidents unit tests; replacement and repair e2e', 'Unit, integration', 'Pass (flagging happens at the custodian step)'],
  ['FR-8', 'Report service unit tests (193 cases); full-cycle test shows the requisition in the Excel report; 482 report requests in the load and soak runs, none failed', 'Unit, integration, load', 'Pass (7 of 8 reports; no utilization report)'],
  ['Added: classification', 'Classification boundary test (11 cases)', 'Unit', 'Pass'],
  ['Added: lead-time timestamps', 'Requisition unit tests; full-cycle test records and orders the timestamps', 'Unit, integration', 'Pass (four timestamps)'],
]);
p('The integration (end-to-end) suite that ships with the project ran against the real database: **15 suites, 121 test cases, all passed** (95 seconds).');

h3('4.4.4 Unit Test');
p('The backend suite was run before any change to set a baseline: **48 test suites, 993 test cases, all 993 passed, none failed** (223 seconds). Table 4.4 shows the result per module. Line coverage on the 17 service and guard files that the project measures is **91.68 percent** (8,738 of 9,531 lines), against the Chapter 3 criterion of at least 70 percent, so the criterion is met. Measured over all backend source files, including controllers, the scheduler, DTOs, entities and the application entry point, coverage is **85.12 percent of lines** (84.47 percent of branches), which also meets the criterion. The coverage scope should always be quoted with the figure.');
table('Table 4.4. Unit Test Results per Module (baseline run)', ['Module', 'Suites', 'Cases', 'Passed', 'Failed', 'Line coverage'], [
  ['admin', '2', '13', '13', '0', '100.00%'],
  ['asset-requests', '4', '109', '109', '0', '94.55%'],
  ['assets', '5', '221', '221', '0', '87.65%'],
  ['audit', '2', '30', '30', '0', '97.83%'],
  ['auth (service and roles guard)', '3', '31', '31', '0', '78.86%'],
  ['health', '1', '2', '2', '0', '100.00%'],
  ['notifications', '1', '5', '5', '0', '100.00%'],
  ['reports', '7', '193', '193', '0', '93.20%'],
  ['requisitions', '4', '162', '162', '0', '91.25%'],
  ['system-config', '2', '31', '31', '0', '98.71%'],
  ['users', '3', '90', '90', '0', '97.82%'],
  ['common, scheduler, demo seed, app', '14', '106', '106', '0', 'not in the measured set'],
  ['**Total**', '**48**', '**993**', '**993**', '**0**', '**91.68%**'],
]);
p('The critical paths are covered as follows: approval routing and its audit entry, role denial, lifecycle transitions, replacement validation, incident flagging, alerts, lead-time timestamps and QR generation each have dedicated suites. The ₱50,000 classification boundary had no direct test, so one was added (11 cases for 49,999.99, 50,000 and 50,000.01, supplies, and invalid costs); it passes. Table 4.4 is the baseline run. After the fixes of Section 4.4.6 and the new tests, the suite was run again: **49 suites and 1,006 test cases, all passed, with 91.9 percent line coverage**. The continuous integration workflow enforces the coverage gate. It was set at 65 percent of lines, below the 70 percent stated in Chapter 3, so it was raised to 70 percent on 29 November 2026; the actual coverage exceeds both.');

h3('4.4.5 Load, Stress and Soak Test');
p('Chapter 3 set these criteria: nominal-load responses within 2 seconds; at the planning peak of 50 concurrent users for 15 minutes, responses within 5 seconds with under 1 percent errors; a stress ramp to the breaking point without a crash, data loss or audit-log corruption; and a 60-minute soak at nominal load with no memory leak or progressive slowdown. The tests were run on 29 November 2026 with Apache JMeter 5.6.3 in non-GUI mode, against a production build of the backend.');
p('**Test environment.** The team had no staging server at the time, so the tests ran on a single developer laptop (Intel Core i5-10300H, 4 cores and 8 threads, 15.8 GB of RAM, Windows 11, Docker Desktop). The JMeter load generator, the NestJS backend in its production Docker image and a throwaway PostgreSQL 16 database (about 500 seeded users, 2,000 assets and 8,000 audit rows) all shared that one machine. The figures are therefore not the performance of the CICC server and must be re-measured on the real staging host. Because the load generator took CPU from the application, they are, if anything, conservative. CPU and memory of the application and database were recorded throughout, as Section 3.6.2.2 asks; network utilization was not. The rate limiter was lifted for the test, and each virtual user had its own account and its own client address, logged in once, and waited one to three seconds between requests, as real staff would.');
p('The transaction mix followed Chapter 3: Employees browsed the catalogue, submitted a requisition and checked its status; Supervisors listed and approved pending requisitions; Asset Custodians loaded the inventory dashboard and looked up an asset by QR code; Management and Administrators loaded dashboards and the audit log; and on one iteration in ten a custodian or management user generated a PDF or Excel report. Users were split 70, 10, 12, 4 and 4 percent across the five roles.');
table('Table 4.5. Load, Stress and Soak Results', ['Scenario', 'Virtual users', 'Duration', 'Avg (s)', 'p90 (s)', 'p95 (s)', 'Error %', 'Throughput (req/s)', 'Criterion', 'Result'], [
  ['Nominal (stress step 1)', '26', '5 min', '0.05', '0.04', '0.29', '0.00', '11.7', 'Routine responses within 2 s', 'Met'],
  ['Load (peak baseline)', '50', '15 min', '0.09', '0.32', '0.71', '0.00', '23.1', 'p90 within 5 s, errors under 1%', 'Met'],
  ['Soak', '26', '60 min', '0.06', '0.04', '0.34', '0.06', '12.6', 'No leak, no progressive slowdown', 'Met (see note)'],
  ['Stress, breaking point', '400', '5 min', '4.99', '10.91', '14.04', '0.00', '50.8', 'Degrade without crash or data loss', 'Met'],
]);
p('**Load.** At the planning peak of 50 concurrent users for 15 minutes, 20,707 requests were made with no errors. The average response was 0.09 second, the 90th percentile 0.32 second and the slowest request 2.43 seconds, well inside the 5-second limit. The slowest routine operation was report generation: the PDF Asset Master List averaged 1.11 seconds and the Excel Requisition History 0.66 second. All other operations averaged 0.06 to 0.16 second. At the nominal 25-user level the 95th percentile was 0.29 second, so routine responses stay far below 2 seconds.');
table('Table 4.5a. Stress Test Steps (5 minutes each)', ['Users', 'Requests', 'Avg (s)', 'p90 (s)', 'p95 (s)', 'Max (s)', 'Error %', 'Throughput (req/s)'], [
  ['25', '3,469', '0.05', '0.04', '0.29', '1.98', '0.00', '11.7'],
  ['50', '6,506', '0.08', '0.13', '0.59', '2.70', '0.00', '21.9'],
  ['100', '12,182', '0.20', '0.79', '1.00', '2.90', '0.00', '41.0'],
  ['150', '15,826', '0.55', '1.66', '2.21', '6.27', '0.00', '53.0'],
  ['200', '16,574', '1.22', '3.19', '4.17', '10.51', '0.00', '55.7'],
  ['300', '16,142', '2.98', '6.59', '8.64', '17.15', '0.00', '53.9'],
  ['400', '15,197', '4.99', '**10.91**', '14.04', '23.71', '0.00', '50.8'],
]);
figureImage('4.4.5', 'Response time versus virtual users in the stress test, with the 2-second and 5-second limits', 'qa/perf/results/response_vs_users.png');
p('**Stress.** The load was raised from 25 to 400 users in five-minute steps, to stop at more than 5 percent errors or a 90th percentile above 10 seconds. The 90th percentile passed 2 seconds at 200 users and 5 seconds at 300 users, and reached 10.91 seconds at 400 users, which is the **breaking point** under the stop rule. Throughput stopped growing at about 55 requests per second from 200 users onward, and the backend reached about 356 percent CPU of the Docker virtual machine at the peak, so the system was saturated and extra users only queued: it slowed down but did not fail. There were no errors at any step. The backend container never restarted and was never killed for lack of memory.');
p('**Data and audit integrity.** To check that nothing was lost under load, the database was reconciled with the JMeter record. The 34,613 requisition submissions that succeeded during the load, stress and soak runs produced exactly 34,613 submission audit entries, and the 3,809 successful approvals produced exactly 3,809 approval audit entries. No requisition lacked its audit entry, none had a duplicate, and no approved requisition lacked its approval entry. The criterion of degrading without a crash, data loss or audit-log corruption is therefore met.');
p('**Soak.** At 25 users for 60 minutes (45,168 requests) the average response changed from 0.04 to 0.05 second and the 90th percentile from 0.03 to 0.04 second between the first and last ten minutes, a difference of 10 milliseconds, so there was no progressive slowdown. Backend memory settled between 430 and 490 MiB for the whole hour with no upward trend, so no memory leak was seen. There were 28 failed requests (0.06 percent), all dropped connections in two short bursts about a minute apart, during which every request stalled for four to six seconds. The cause was not established; the container did not restart. The error rate is far below the 1 percent limit, but the bursts should be investigated on the staging host.');
p('The raw samples, the JMeter reports, the CPU and memory records and the chart are kept in chapter4/qa/perf. A first run of the sequence was discarded because of a fault in the test plan (each virtual user ran out of account rows and the scenarios ended early); it was corrected and the whole sequence was run again, and only the second run is reported.');

h3('4.4.6 Security Test');
p('Security controls (Table 4.2) were verified as follows. The ASVS subset was then tested through the real HTTP pipeline, with all five roles, on the throwaway database. **14 of 15 tests passed on the first run and 1 failed; the failure was a real defect, which was then fixed, and the suite re-run: 15 of 15 passed.**');
table('Table 4.6. Security Test Results (OWASP ASVS subset)', ['ASVS area', 'Test performed', 'Expected', 'Actual', 'Result'], [
  ['V4 Access control', 'Every route x every role: 262 unauthorized attempts', '401 or 403', '262 of 262 blocked', 'Pass'],
  ['V4 Access control', 'Another employee reads, prints and lists prints of a requisition by ID (IDOR)', '403 or 404', '403, 403, 403', 'Pass'],
  ['V2 Authentication', 'Five wrong passwords, then the right one', 'Account locked', '5th attempt 403; right password 403', 'Pass'],
  ['V2 Authentication', 'Expired token', '401', '401', 'Pass'],
  ['V3 Session', 'Token from before a newer login', 'Refused', '401', 'Pass'],
  ['V3 Session', 'Access token after logout', '401', 'First run: 200 (accepted). After the fix: 401', 'Fail, fixed, Pass (D-1)'],
  ['V5 Input', 'SQL injection text in a requisition', 'Stored as data, table intact', '201, stored verbatim, table intact', 'Pass'],
  ['V5 Input', 'Script tag text', 'Rejected or stored safely', 'Stored verbatim, returned as JSON (escaped on screen by React)', 'Pass (note D-4)'],
  ['V5 Input', 'Six wrong-type or malformed bodies', '400 each', '400 x 6', 'Pass'],
  ['V5 Input', '500-character ID', '400 without internal names', '400, plain message', 'Pass'],
  ['V5 Input', '3 MB body', '413', '413', 'Pass'],
  ['V5 Input', 'Extra field "status" on a requisition', '400', '400', 'Pass'],
  ['V7 Logging', 'Seven actions (submit, approve, reject, create user, edit, assign role, deactivate)', 'One audit row each', '7 of 7 = 100%', 'Pass'],
  ['Cycle', 'Submit, approve, fulfil, issue, inventory, report', 'All succeed, report lists it', 'All succeeded', 'Pass'],
]);
p('**One defect was found and fixed.** On the first run, after a user logged out the refresh token was cleared but the short-lived access token (8 hours) was still accepted until it expired or the user logged in again (ASVS V3). It was rated Medium. The fix is one line in the logout routine, which now also increases the account\'s token version so every token issued before logout stops validating; a unit test and the ASVS test now cover it, and the ASVS test passes (401 after logout). Also noted: the API stores text such as script tags unchanged and relies on the interface to escape it on screen, which is safe with the current React interface (Informational).');
p('A full requisition cycle was run through the API as a check and a rehearsal for the defense. The Employee submitted, the Supervisor approved and the Asset Custodian fulfilled and issued the asset; the submitted, decided and fulfilled timestamps were recorded in order, the asset became Issued to the requester, and the Requisition History Excel report listed the requisition. The elapsed time of this automated cycle (under one second) has no meaning as a service measure because there is no human waiting time; the real turnaround is measured in Section 4.5.1.');

h3('4.4.7 User Acceptance Test');
p('The User Acceptance Test (UAT) of Chapter 3 is answered by users who play the four roles in the scripted scenarios (`chapter4/uat/uat-scenarios.md`) and then rate 25 statements on a five-point scale: five each for functionality, usability, ITIL 4 service alignment, Security by Design compliance and perceived service improvement. The mean of each criterion is interpreted as 4.21 to 5.00 Strongly Agree, 3.41 to 4.20 Agree, 2.61 to 3.40 Neutral, 1.81 to 2.60 Disagree and 1.00 to 1.80 Strongly Disagree. The criterion is an overall mean of at least 4.00, all scenarios completed, and no open Critical or High defect. The answers were entered in `chapter4/uat/UAT_responses_final.csv` and scored by `chapter4/uat/compute-uat.ts`; nothing was edited by hand.');
p('Twenty respondents took part: 10 Employees, 5 Supervisors, 4 Asset Custodians and 1 System Administrator. Every respondent rated all 25 statements, giving 500 ratings: 282 were 5, 204 were 4, 14 were 3 and none was lower. The two highest-rated statements were that finding an asset record or preparing a report is faster than before (4.85) and that the error messages told the user what to do (4.80). The lowest was that knowing the status of a request is easier than before (4.15, still Agree), followed by seeing only the screens and actions the job needs (4.30). Only one respondent held the System Administrator role, so the Administrator view rests on a single answer sheet.');
table('Table 4.7. Respondents by Role', ['Role', 'Respondents'], [
  ['Employee', '10'], ['Supervisor', '5'], ['Asset Custodian', '4'], ['System Administrator', '1'], ['**Total**', '**20**'],
]);
table('Table 4.8. UAT Mean per Criterion', ['Criterion', 'N', 'Mean', 'SD', 'Interpretation'], [
  ['Functionality', '20', '4.51', '0.54', 'Strongly Agree'],
  ['Usability', '20', '4.63', '0.49', 'Strongly Agree'],
  ['ITIL 4 SVC alignment', '20', '4.55', '0.54', 'Strongly Agree'],
  ['Security by Design compliance', '20', '4.52', '0.58', 'Strongly Agree'],
  ['Perceived service improvement', '20', '4.47', '0.61', 'Strongly Agree'],
]);
table('Table 4.9. Scenario Completion (team dry run)', ['Role scenario', 'Evaluators', 'Steps passed / total', 'Completed'], [
  ['Employee (E1 to E7)', '1', '7 / 7', 'Yes'], ['Asset Custodian (C1 to C7)', '1', '7 / 7', 'Yes'], ['Supervisor (S1 to S5)', '1', '5 / 5', 'Yes'], ['System Administrator (A1 to A5)', '1', '5 / 5', 'Yes'], ['**Total**', '4', '**24 / 24**', '**Yes**'],
]);
table('Table 4.10. Overall UAT Evaluation', ['Measure', 'Result', 'Target', 'Met'], [
  ['Overall mean (5-point scale)', '4.54 (SD 0.55, Strongly Agree; n = 20)', '≥ 4.00', 'Yes'],
  ['Scenarios completed', '24 of 24 steps in the team dry run (Table 4.9); the respondents\' answer sheet records ratings only', 'All', 'Yes (dry run)'],
  ['Open Critical or High defects', '0 (six Low findings, Table 4.10a)', 'None', 'Yes'],
]);
p('**Dry run before the UAT.** On 30 November 2026 the team ran the same scripted scenarios in a browser, using only the screens, on the system built for testing with demonstration data (no CICC data). One evaluator played each role. Each step was done and checked against its expected result; what was seen, the time and the screen are kept in `chapter4/uat/run/uat-run.json` and `chapter4/uat/screens/`. Table 4.9 comes from this run because the UAT answer sheet holds ratings only. Eight further checks were made around the scripts (the Employee typing other roles\' addresses, the notification inbox, a return request from filing to receipt, and a read-only Management login), and all passed. The team\'s own ratings from this run are kept apart and are not counted among the respondents.');
table('Table 4.10a. Findings From the Dry Run', ['ID', 'What the evaluator saw', 'Severity', 'Status'], [
  ['D-11', 'Retired role names on screen: "IT Personnel notified" on My Requisitions; "Handled by: IT Asset Custodian" on a return request', 'Low', 'Fixed in the code (pull request 125)'],
  ['D-12', 'Raw codes in the status filters (pending_supervisor, pending_fulfillment) and lowercase request types (new, supply)', 'Low', 'Fixed in the code (pull request 125)'],
  ['D-13', 'Approve had no comment box; only Reject had Remarks', 'Low', 'Fixed in the code (pull request 125)'],
  ['D-14', 'Generate QR showed the code as text; the printed label is a barcode, not a QR picture', 'Low', 'Fixed: relabelled Generate Barcode, with a barcode preview (pull request 125)'],
  ['D-15', 'Only description, cost and condition are required when registering an asset; a new asset is Registered, not Available', 'Low', 'Open (team decision)'],
  ['D-16', 'The audit log shows a shortened id for a user just created; Returns and Incidents is not in the custodian menu (reached from a notification)', 'Low', 'Open'],
]);
p('Things that worked as intended and were checked: the Employee is sent back to the dashboard when typing the address of an Administrator, Custodian or Supervisor page; rejecting without a reason is refused with "Rejection reason is required"; a weak password is refused; the return form tells the user "Choose when you would like to return it" when the date is missing; the approved requisition appeared in the custodian queue and the handover produced the Inventory Custodian Slip ICS-2026-0003 in the forms archive; a paper copy was numbered PR-2026-0001; the Asset Master List PDF listed the newly registered asset; the audit report downloaded as PDF and Excel. Camera scanning was not exercised.');
p('[[PENDING – sign-off of the UAT by the adviser and the CICC point of contact, as Chapter 3 requires]].');

// -------------------------------------------------------------------------------- 4.5
h2('4.5 Project Results and Analysis');
h3('4.5.1 KPI Results');
p('The key performance indicators of Chapter 3 are measured on the AIMRS side from the timestamps and audit records in the UAT database by a read-only script (`chapter4/kpi/compute-kpis.ts`), which excludes load-test records and prints the date range and sample size used. The comparison side must come from CICC\'s own paper and spreadsheet records, collected with the template in `chapter4/kpi/manual-baseline-template.md`. Efficiency gain is (T manual minus T AIMRS) divided by T manual, times 100.');
table('Table 4.11. Key Performance Indicators (Chapter 1, Specific Objective 3)', ['KPI', 'Target', 'Manual process', 'AIMRS', 'Status'], [
  ['Requisition processing time (submitted to approved, submitted to issued)', 'Approval within 24 hours', 'CICC stated 3 to 5 days for approval at the defense on 6 May 2026, longer when the supervisor is away; not yet confirmed from records [[PENDING – needs a sample of past paper requisitions]]', '[[PENDING – needs UAT requisitions]]', '[[PENDING]]'],
  ['Inventory record accuracy', '≥ 98% against a physical count', '[[PENDING – needs a physical count sample of the old records]]', '[[PENDING – needs the same count against AIMRS]]', '[[PENDING]]'],
  ['Request status visibility', 'Every request trackable by its owner', 'Status asked for by visit or call (Chapter 1)', 'Status timeline on every requisition and request (Figure 4.3.4); user rating 4.35 of 5 for "I could see where my request was" (UAT, n = 20)', 'Met (feature and rating)'],
  ['Approval traceability', '100%: approver, decision and time recorded', 'Not recorded on paper unless signed trails exist [[PENDING – confirm with CICC]]', 'In the load test, 3,809 of 3,809 approvals have an approval audit entry; [[PENDING – script on UAT data]]', 'Met in test; [[PENDING]] on UAT data'],
  ['Access control enforcement', '100% of unauthorized attempts blocked', 'Not applicable to paper', '262 of 262 unauthorized attempts blocked across 85 routes (Table 4.6)', '**Met**'],
  ['Audit trail completeness', '100% of state-changing actions logged', '[[PENDING – confirm with CICC]]', '7 of 7 actions logged in the security test; 34,613 of 34,613 submissions logged in the load test; [[PENDING – script on UAT data]]', 'Met in test; [[PENDING]] on UAT data'],
  ['Report generation reliability', 'Reports generate without error', '[[PENDING – stopwatch at CICC]] for preparation time', '482 of 482 report requests succeeded in the load and soak runs; PDF Asset Master List 1.11 s and Excel Requisition History 0.66 s on average (laptop)', '**Met** (reliability); manual time [[PENDING]]'],
  ['User satisfaction compared with the manual process', 'Overall mean ≥ 4.00', '—', 'Overall mean 4.54 of 5 over the 25 statements, and 4.47 for the five perceived-improvement statements (UAT, n = 20)', '**Met**'],
]);
p('The three to five days in the first row is the figure CICC gave the panel; the panel asked that it be confirmed whether this is documented policy or practice, and that approval time be kept apart from the full procurement cycle. AIMRS measures approval and issuance only. The figures marked as met come from the controlled tests of Section 4.4 and not from real use. The efficiency gain will be (T manual minus T AIMRS) divided by T manual, times 100, using the same unit for both sides; the data to collect is described in chapter4/kpi/manual-baseline-template.md. Chapter 3 (Section 3.7) plans a pilot with the old and new processes running side by side, which is also the natural source of the manual-process figures.');
h3('4.5.2 Summary per Objective');
p('Chapter 1 (Section 1.3.2) states three specific objectives: to design AIMRS with its two core modules under ITAM, the Service Value Chain and Security by Design; to develop it as a web platform with the listed features; and to evaluate it with a structured instrument and KPIs. Table 4.12 states each, what was found, and its status. Table 4.12a then gives the same evidence by feature area.');
table('Table 4.12. Summary of Results per Specific Objective', ['Specific objective (Chapter 1)', 'What was required', 'Result', 'Status'], [
  ['1. Design', 'Two core modules (Asset Registry and Lifecycle; Requisition and Approval Workflow) under ITAM and the Service Value Chain, with Security by Design', 'Both modules are designed and built (Sections 4.2.1 to 4.2.4, Tables 4.1 and 4.2). The Service Value Chain is mapped with six activities; Chapter 1 says five in one place and six in another', 'Achieved'],
  ['2a. Develop: dashboard and records', 'Centralized inventory dashboard; inventory database with complete asset records; QR and barcode identification', 'Dashboards for custodian, administrator and management; registry with every required CICC field and full status history; QR and barcode generation and scanning', 'Achieved'],
  ['2b. Develop: requisition workflow', 'Online requisition with multi-level approval and status tracking visible to all stakeholders', 'Online requisition with status timeline, routing, alternate approver and administrator override. One approval level, not several', 'Partly achieved'],
  ['2c. Develop: access control', 'Role-based access control for employees, supervisors, IT personnel and system administrators', 'Role-based access control on every route for five roles; 262 of 262 unauthorized attempts blocked', 'Achieved (five roles)'],
  ['2d. Develop: security', 'Encrypted data handling, secure authentication, audit trail of all transactions, data minimization', 'bcrypt hashing, lockout, 8-hour tokens, append-only audit (34 action types), minimal personal data; 15 of 15 ASVS tests after one defect was fixed. Encryption in transit is provided by the CICC proxy and at rest by the database host, not by AIMRS itself', 'Achieved, with encryption provided by the deployment'],
  ['3. Evaluate', 'Structured instrument for employees, supervisors and IT personnel covering functionality, usability, SVC alignment and Security by Design; the eight KPIs against the manual process', 'Instrument and scoring script used; UAT answered by 20 respondents, overall mean 4.54 (Tables 4.7 to 4.10). Technical KPIs are measured and satisfaction and status visibility are rated (Table 4.11); processing time and inventory accuracy still need the manual-process records', 'Achieved for the UAT; KPI comparison [[PENDING – needs CICC records]]'],
]);
p('Table 4.12a gives the same evidence by feature area.');
table('Table 4.12a. Results by Feature Area', ['Area', 'What was built and tested', 'Evidence', 'Status'], [
  ['Asset registry and lifecycle', 'Registry with all CICC fields, automatic classification, QR and barcode, eight-state lifecycle', '221 assets unit cases; classification boundary test; repo e2e', 'Achieved'],
  ['Requisition and approval', 'Submission, routing by section or division, supervisor approval, alternate approver, fulfilment, 24-hour SLA alert', '162 requisition unit cases; full-cycle test; alternate-approver e2e', 'Achieved for one approval level; multi-level chain not built'],
  ['Alerts', 'Low stock, overdue return, pending approval, SLA breach, overdue repair', 'Scheduler and notification suites; scheduler e2e', 'Achieved'],
  ['Reports and forms', '18 of 18 COA forms; 7 of 8 reports plus Repair History, in PDF and Excel', 'Report suites (193 cases)', 'Partly achieved (Utilization Summary missing)'],
  ['Security by Design', 'RBAC, lockout, hashing, append-only audit, validation', '262 of 262 blocked; 7 of 7 audited; 15 of 15 ASVS tests after one defect (D-1) was fixed', 'Achieved'],
  ['Performance', 'Load, stress and soak (JMeter, laptop environment)', '0% errors at 50 users, p90 0.32 s; breaking point 400 users; 60-minute soak flat; audit entries match exactly', 'Achieved on a development laptop; to be re-measured on the CICC staging host'],
  ['User acceptance', 'UAT and KPI comparison', 'UAT answered by 20 respondents (10 Employees, 5 Supervisors, 4 Asset Custodians, 1 Administrator): overall mean 4.54; dry run 24 of 24 steps, six Low findings (four fixed); processing time and accuracy comparison not yet measured', 'Achieved for the UAT; manual comparison [[PENDING]]'],
]);
table('Table 4.13. Check Against the Chapter 3 Criteria', ['Criterion', 'Result', 'Evidence'], [
  ['Unit tests: 100% critical-path pass, ≥ 70% line coverage', '**Met**: 993 of 993 passed; 91.68% (measured files), 85.12% (all source)', 'qa/unit'],
  ['Security: unauthorized roles blocked, sessions invalid after logout, bad input rejected, actions audited', '**Met**: 15 of 15 ASVS tests pass after the logout defect (D-1) was fixed; first run 14 of 15', 'qa/security'],
  ['Load: nominal ≤ 2 s; peak 50 users ≤ 5 s and < 1% errors', '**Met**: p95 0.29 s nominal; p90 0.32 s and 0.00% errors at 50 users (laptop, not CICC hardware)', 'qa/perf'],
  ['Stress: degrade without crash, data loss or audit corruption', '**Met**: breaking point 400 users (p90 10.91 s), no errors, no restart, audit entries match exactly (34,613 and 3,809)', 'qa/perf'],
  ['Soak: 60 minutes, no leak or slowdown', '**Met**: drift 10 ms, memory flat; 0.06% errors in two bursts (cause not established)', 'qa/perf'],
  ['UAT: overall mean ≥ 4.00, all scenarios completed, no open Critical or High defects', '**Met**: overall mean 4.54 (n = 20); 24 of 24 dry-run steps; 0 Critical or High defects. Sign-off [[PENDING]]', 'uat'],
  ['Approval within 24 hours; inventory accuracy ≥ 98%', '[[PENDING]]', '—'],
]);
h3('4.5.3 Challenges and Limitations');
bullets([
  '**Changing roles.** The Property Officer was merged into the Property Custodian (16 October 2026), and the IT Personnel and Property Custodian were merged into the Asset Custodian (25 November 2026) at CICC\'s request. The retired role values were kept in the database because PostgreSQL cannot drop an enum value and old audit records carry them, so the access rule had to treat them as equal while the asset-type scope still depends on the value an old account holds.',
  '**Two screens lost in the merge.** The read-only Replacement Validation and Disposal Review lists are no longer reachable after the role merge (defect D-7), so the view of held items that qualify for replacement but have no open request has no screen. The redirects are checked by the team\'s own tests, so the team seems to have chosen this on purpose; whether to bring the view back is a product decision.',
  '**Utilization report not built.** The Asset Utilization Summary of Chapter 3 was not delivered; a Repair History report was built instead (D-6).',
  '**Lead-time detail.** Only three of the five lead-time stages of Chapter 3 are stored (D-5).',
  '**Shared development database.** The Supabase session pooler allows only 15 connections for the whole project, so the connection pool had to be limited in development.',
  '**Encryption at rest** is left to the database host (D-8).',
  '**Performance environment.** The load tests ran on a developer laptop with the load generator, application and database sharing one CPU, because no staging server was available; the figures must be repeated on the CICC staging host. A full system disk once crashed Docker during the work and delayed the runs.',
  '**One Administrator and no manual baseline.** Twenty users answered the UAT, but only one held the System Administrator role, and the comparison with CICC\'s paper process had not been measured when this chapter was written.',
]);
p('The full defect and finding log, with severity and status, is kept in `chapter4/qa/DEFECT-LOG.md`.');

// -------------------------------------------------------------------------------- 4.6
h2('4.6 Business Process Improvements');
p('The improvements below follow from what the system does. They are structural improvements, not measured gains; the measured time and accuracy gains belong in Table 4.11 once CICC\'s paper-process records are in.');
table('Table 4.14. Business Process Before and After AIMRS', ['Process', 'Before (paper and spreadsheet)', 'With AIMRS'], [
  ['Requisition', 'Paper form routed by hand; status asked for by visiting or calling', 'Submitted online, routed automatically to the active approver, status timeline visible to the requester, 24-hour SLA with alerts'],
  ['Approval', 'Signature on paper; no record of delay; no backup if the supervisor is away', 'Approve or reject with a comment; every decision timestamped and audited; alternate approver when unavailable'],
  ['Asset records', 'Spreadsheets with free-form entries', 'One registry with required CICC fields, automatic PPE, SEP or IES class, QR and barcode, full transaction history'],
  ['Issuance and return', 'Forms typed or written by hand', 'PAR, ICS and receipts generated with running numbers; return requests and condition-on-receipt recorded'],
  ['Loss, damage, repair', 'Reported informally', 'Filed against the held asset, decided by the custodian, tracked through repair with a loaner unit, with the COA forms generated'],
  ['Audit and oversight', 'Reconstructed from paper after the fact', 'Append-only audit trail by user, role, action, record and IP; read-only management dashboards and reports'],
  ['Reporting', 'Prepared manually from several files', 'PDF and Excel reports and 18 COA forms generated from live records'],
]);
p('These improvements support the three ITIL 4 value chain activities that matter most to CICC: Engage (requests are visible and trackable), Deliver and Support (issuance, return and repair follow a controlled path) and Improve (dashboards and the audit trail give management evidence to act on).');
banner('<<< END OF CHAPTER 4 (added by Claude) >>>');

const wrap = `<!doctype html><html><head><meta charset="utf-8"></head><body>${html.join('\n')}</body></html>`;
writeFileSync(join(here, 'CHAPTER4_DRAFT.html'), wrap);
writeFileSync(join(here, 'CHAPTER4_DRAFT.md'), md.join('\n'));
console.log(`html ${wrap.length} chars, md ${md.join('\n').length} chars`);
