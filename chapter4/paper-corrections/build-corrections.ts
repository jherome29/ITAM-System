// Builds AIMRS_Paper_Corrections.docx (and .md): Find -> Replace text to bring Chapters 1-3 in line with the finished system,
// plus the May 6 defense panel's action items with status and proposed wording.   node chapter4/paper-corrections/build-corrections.ts
// The original paper is never touched. Quotes are the exact sentences of "Copy of CAPSTONE PAPER-REVISE.docx.pdf" (April 2026).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const here = dirname(fileURLToPath(import.meta.url));

type Item = { id: string; title: string; where: string; find: string[]; replace: string; why: string };

const A: Item[] = [
  {
    id: 'A1', title: 'Architecture: "microservices-oriented, independently deployable" is not what was built',
    where: 'Section 3.4.2 Technological Feasibility (paragraph about NestJS and Next.js) and Section 3.5 Development Methodology',
    find: [
      `The system also follows a microservices-oriented architecture, where major functions such as asset management, requisition processing, authentication, and audit logging are treated as logically separate services with defined API endpoints. This approach supports scalability, modularity, and easier maintenance because changes to one service can be managed without affecting the entire system.`,
      `The system follows a microservices-oriented architecture, where core functionalities such as asset management, requisition processing, authentication, and audit logging are implemented as logically separate services with well-defined API endpoints. Each service is designed to be independently deployable and maintainable, allowing updates or changes to be applied without affecting the entire system. This architectural approach improves modularity, scalability, and fault isolation, which is particularly important for a government system handling multiple operational workflows and requiring high reliability.`,
    ],
    replace: `(3.4.2) The system follows a modular architecture, in which major functions such as asset management, requisition processing, authentication, and audit logging are implemented as separate modules with defined API endpoints inside one backend application. This supports modularity and easier maintenance because each module has its own controller, service, and data entities.

(3.5) The system follows a modular architecture, in which core functionalities such as asset management, requisition processing, authentication, audit logging, notifications, and reporting are implemented as separate modules with well-defined API endpoints inside one NestJS application that is built and deployed as a single container image. The clear module boundaries improve modularity and maintainability, and allow a module to be separated into an independent service later if the agency's load requires it.`,
    why: 'The code is one NestJS application (Backend/src/app.module.ts), one Docker image, one database. Modules exist; independent deployment does not.',
  },
  {
    id: 'A2', title: 'Roles: five, not four; IT Personnel is now Asset Custodian; Management was added',
    where: 'Sections 1.4.1 (Role-Based Access Control bullet), 2.1.5 (line "four user roles"), 3.2.1.1, 3.2.1.3, FR-1 and its summary, 3.4.1 Security risks, 3.4.3, Table 3.3.4.1 and Table 3.3.4.2 (audience and "generated for" columns), 3.6.3',
    find: [
      `Role-Based Access Control: Differentiated system access and functional permissions for four user types -- Employees (service requesters), Supervisors (first-level approvers), IT Personnel (asset record managers and inventory monitors), and System Administrators (full system configuration and user management).`,
      `Find and replace every "four user types", "four user roles" and "four CICC user types"`,
      `Find and replace every "IT Personnel" (36 places)`,
    ],
    replace: `Role-Based Access Control: Differentiated system access and functional permissions for five user roles -- Employees (service requesters), Supervisors (first-level approvers), Asset Custodians (asset record managers, inventory monitors, and fulfillers of approved requests), System Administrators (full system configuration and user management), and Management (read-only oversight of dashboards, reports, and the audit trail).

"four user types" / "four user roles" / "four CICC user types"  ->  "five user roles"
"IT Personnel"  ->  "Asset Custodian"   (the same role: IT Personnel and Property Custodian were merged into Asset Custodian on 25 November 2026 at CICC's request that one person handle all assets)
In the lists "Employee, Supervisor, IT Personnel, and System Administrator"  ->  "Employee, Supervisor, Asset Custodian, System Administrator, and Management"`,
    why: 'packages/shared/src/enums and roles.guard.ts: five live roles. Management never files, approves, or fulfils.',
  },
  {
    id: 'A3', title: 'Approval: one supervisor level plus alternate approver and administrator override, not "multi-level"',
    where: 'Section 1.3.2 objective 2; 1.4.1 (Design and Transition sentence and the Online Requisition bullet); 2.1.3 (Design and Transition sentence); 2.1.6 and 2.2 where the sentence is about AIMRS; 3.2 introduction; 3.2.1.3. Leave the literature-review sentences about OTHER systems and studies unchanged.',
    find: [`multi-level approval workflow`, `structured multi-level approval process`, `multi-level approval routing`, `multi-level approval`],
    replace: `"multi-level approval workflow"  ->  "supervisor approval workflow with an alternate approver and an administrator override"
"structured multi-level approval process with full audit trail logging"  ->  "structured supervisor approval process, with an alternate approver when the supervisor is unavailable and an administrator override, and with full audit trail logging"
"multi-level approval routing"  ->  "automatic approval routing to the supervisor of the requester's section (else division)"

Also FR-4 (Table 3.3.1.1): "route submitted requisitions to the appropriate supervisors or management for approval or rejection"  ->  "route submitted requisitions to the approving officer of the requester's section or division, or to that officer's alternate, for approval or rejection; the System Administrator may also approve". (Management is read-only in the finished system.)`,
    why: 'requisitions.service.ts resolvePrimaryApprover: one approver chosen by section then division, alternate if unavailable; no second level exists. If the team prefers to keep the wording, a second level has to be built.',
  },
  {
    id: 'A4', title: 'Encryption: provided by the deployment, not by AIMRS itself',
    where: 'Section 1.3.2 objective 2 ("encrypted data handling"); 3.4.1 Security risks ("encrypted data handling"); the Security row of the deployment/training table; 3.5 ("encrypted data handling"). Section 2.1.5 line "encrypted data storage" is a literature statement: leave it.',
    find: [`including encrypted data handling, secure user authentication`, `encrypted data handling`],
    replace: `"encrypted data handling"  ->  "encrypted transmission (TLS at the CICC reverse proxy), hashed credentials, and storage encryption provided by the CICC database infrastructure"`,
    why: 'No application-level encryption at rest exists (grep of Backend/src). Passwords (bcrypt, 12 rounds) and refresh tokens are hashed; TLS is terminated by CICC IT; the database connection is verified TLS by default.',
  },
  {
    id: 'A5', title: 'Asset Utilization Summary report is not built (and FR-8 promises utilization rates)',
    where: 'Table 3.3.4.1 (row "Asset Utilization Summary"); FR-8 description; Section 1.4.1 Report Generation bullet; Section 3.2.1.6 (Improve)',
    find: [
      `The system should generate actionable reports for management, including asset utilization rates, inventory accuracy against physical audits, and requisition turnaround times.`,
      `Asset Utilization Summary: Analysis of asset usage rates by category and department, identifying underutilized or frequently requested asset types.`,
    ],
    replace: `FR-8:  "The system should generate actionable reports for management, including the distribution of assets by status, category, and holder, inventory accuracy against physical audits, and requisition turnaround times."

Table 3.3.4.1: keep seven reports and add "Repair History: every repair with problem, outcome, and turnaround, PDF / Excel, IT Personnel (Asset Custodian), Management". Move "Asset Utilization Summary" to Chapter 5 (Recommendations) as future work.

(Alternative: keep the report in the paper and have the team build it.)`,
    why: 'ReportType enum has Asset Master List, Requisition History, Issuance, Return, Physical Count, Repair History, Disposal, Audit Trail: no utilization report.',
  },
  {
    id: 'A6', title: 'FR-7: the asset is flagged when the custodian completes the request, not "automatically" at filing',
    where: 'Table 3.3.1.1, FR-7 (Incident Reporting) and the sentence summarising it below the table',
    find: [`The system should allow users to log operational incidents, such as missing or damaged assets, automatically flagging the items for repair and removing them from the available pool.`],
    replace: `The system should allow holders to file incidents, such as missing, stolen, or damaged assets, and route each to the Asset Custodian, who confirms it; on completion the system flags the item for repair or disposal and removes it from the available pool.`,
    why: 'asset-requests.service.ts: submitted -> approved -> completed; the lifecycle change and COA forms are produced at completion. A false report cannot take an asset out of use.',
  },
  {
    id: 'A7', title: 'Functional requirements: add the two capabilities that were built (optional)',
    where: 'Table 3.3.1.1 and the paragraph below it ("eight key functional requirements")',
    find: [`The table details eight key functional requirements`],
    replace: `Add after FR-8:
FR-9  Asset Classification: "The system should classify each registered asset as Property, Plant and Equipment (unit cost of PHP 50,000 or more), Semi-Expendable Property (below PHP 50,000), or Inventory/Expendable Supplies, and use the class for the applicable official forms."
FR-10 Lead-Time Timestamps: "The system should record the time a requisition is submitted, decided, and fulfilled, and its SLA deadline, so that turnaround times can be reported."
and change "eight key functional requirements" to "ten key functional requirements" in the paragraph below the table.`,
    why: 'Both exist in the code (asset-classification.ts; requisition submittedAt, supervisorDecidedAt, fulfilledAt, slaDeadline) and are tested; Chapter 4 labels them "added during development" until the paper includes them.',
  },
  {
    id: 'A8', title: 'Service Value Chain: "five" activities in one place, "six" in the rest',
    where: 'Section 1.3.2 objective 1 ("five integrated activities: Plan and Engage, ..."); 1.3 paragraph ("five activities of the Service Value Chain"); 1.5 Conceptual framework ("the six activities ... Plan & Engage, ...")',
    find: [`covering five integrated activities: Plan and Engage, Design and Transition, Obtain/Build, Deliver and Support, and Improve`, `expressed through the five activities of the Service Value Chain`],
    replace: `"covering six integrated activities: Plan, Engage, Design and Transition, Obtain/Build, Deliver and Support, and Improve"
"expressed through the six activities of the Service Value Chain"
And in 1.3 and 1.5 write the six names separately ("Plan, Engage, ...") wherever "Plan and Engage" or "Plan & Engage" appears as one activity.`,
    why: 'Sections 1.4.1, 3.2 and 3.2.1.1 to 3.2.1.6 already use six; the adviser asked the group to "be consistent". Chapter 4 uses six.',
  },
  {
    id: 'A9', title: 'Unit-test coverage wording: say which code is measured',
    where: 'Section 3.6.1.1 Criteria',
    find: [`a minimum of 70% code coverage on newly developed backend service code`],
    replace: `a minimum of 70% line coverage on the backend service and guard code that implements the business rules (asset, requisition, return and incident, repair, audit, user, report, notification, and system-configuration services and the role guard)`,
    why: 'Jest measures 17 named files (91.9% lines); over all backend source it is 85%. The CI gate is 70% since PR #123.',
  },
  {
    id: 'A10', title: 'Stress test: network utilization was not recorded',
    where: 'Section 3.6.2.2 (second scenario)',
    find: [`server resource utilization (CPU, memory, network) recorded throughout`],
    replace: `server resource utilization (CPU and memory) recorded throughout`,
    why: 'docker stats samples CPU and memory every 15 s; network was not captured. (Or record it on the staging host and keep the sentence.)',
  },
  {
    id: 'A11', title: 'UAT instrument: make Section 3.6.3.2 and objective 3 name the same criteria',
    where: 'Section 3.6.3.2 (last sentence) and Section 1.3.2 objective 3',
    find: [`covering functionality, usability, and perceived service improvement`],
    replace: `covering functionality, usability, ITIL 4 Service Value Chain alignment, Security by Design compliance, and perceived service improvement`,
    why: 'Objective 3 lists four criteria, 3.6.3.2 lists three. The instrument in chapter4/uat covers all five. The adviser also asked for the evaluation model (TAM or ISO/IEC 25010) to be named in the objectives; it is not tied to either yet.',
  },
];

type Panel = { id: string; panel: string; status: string; action: string; text?: string };
const B: Panel[] = [
  {
    id: 'B1', panel: 'Define "asset" in Chapter 1; scope follows from it (raised three times)',
    status: 'Needs paper text (system already follows a clear scope)',
    action: 'Add a "Definition of Asset" subsection to 1.4.1 and use it to state the scope.',
    text: `Definition of Asset. In this study, following the ITIL 4 IT Asset Management practice, an asset is any resource that CICC owns or controls and needs to deliver its services and operations, and whose lifecycle (planning, acquisition, operation and monitoring, maintenance, and disposal) must be managed to maximise value, control cost, and manage risk. AIMRS covers three groups of assets: (1) ICT assets: computers, monitors, servers, network devices, printers and scanners, storage devices, peripherals, forensic workstations and equipment, and software licenses; (2) fixed assets that support IT operations and daily work: furniture, air-conditioning units, communication equipment, and similar property; and (3) consumable supplies. ICT assets are the focus of the study; fixed assets and supplies are included in the registry as secondary coverage. Assets are classified as Property, Plant and Equipment (unit cost of PHP 50,000 or more), Semi-Expendable Property (below PHP 50,000), or Inventory/Expendable Supplies. Procurement, depreciation for financial reporting, and the execution of disposal remain outside the scope (Section 1.4.2).`,
  },
  {
    id: 'B2', panel: 'Reorganize the general objective (singular) so it centres on asset inventory management',
    status: 'Needs paper text',
    action: 'Shorten 1.3.1 to one sentence; move the ITAM, SVC and Security by Design explanations to 1.3 or 1.5.',
    text: `General objective. To improve the asset inventory management and requisition service of the Cybercrime Investigation and Coordinating Center by developing the Asset Inventory Management and Requisition System (AIMRS), which applies the ITIL 4 IT Asset Management practice, organised through the Service Value Chain and supported by Security by Design.`,
  },
  {
    id: 'B3', panel: 'Depreciation across the asset lifecycle (value after 2 to 5 years, repairs, post-disposal value)',
    status: 'Partly addressed: out of scope by design; system records the inputs',
    action: 'State plainly in 1.4.2 that depreciation is not computed, and what is recorded instead.',
    text: `Depreciation. AIMRS does not compute depreciation or book value, because financial accounting is outside the scope (Section 1.4.2). It records the data that a depreciation computation would need: acquisition cost, acquisition date, asset class, condition, every repair with its outcome, and the date and justification of disposal. It also applies a configurable useful life per asset class to decide whether a replacement request is justified (Section 3.2.1.3).`,
  },
  {
    id: 'B4', panel: 'What does the system innovate beyond existing asset-management practice?',
    status: 'Needs paper text',
    action: 'Add a short "Contribution" paragraph to 1.6 Importance of the Study.',
    text: `Contribution. AIMRS does not replace asset management practice; it automates it for CICC. It removes manual encoding by generating the official COA forms from the records; routes every requisition to the right approver with a 24-hour service target and alerts; keeps asset descriptions accurate through one registry with QR and barcode identification; checks replacement requests against useful life, condition, and loss or damage criteria; and keeps an append-only audit trail of every transaction. The ITIL 4 Service Value Chain is used to organise these activities so that each can be traced to one stage of the service.`,
  },
  {
    id: 'B5', panel: 'Anchor on CICC\'s existing asset-management policies: SLA, approver hierarchy, secondary approvers; BAU vs documented policy',
    status: 'Cannot be done from here: needs CICC',
    action: 'Ask CICC for the written policy (or confirm there is none) and cite it in Chapter 1 or 3. The system implements a 24-hour approval SLA, section-then-division approver routing, and an alternate approver; these were chosen by the team, so they need CICC\'s confirmation.',
  },
  {
    id: 'B6', panel: 'Useful-life check on replacement requests (no replacement of a 2-year-old laptop)',
    status: 'IMPLEMENTED and tested',
    action: 'Describe it in 3.2.1.3 (Design and Transition) and in FR-3.',
    text: `Replacement validation. A requisition to replace an asset is accepted only if the requester currently holds the asset and it meets one of four criteria: it is past the useful life configured for its class, it is no longer serviceable, it has been repaired repeatedly within the last twelve months (default three repairs), or it has been reported lost, stolen, or beyond repair. Otherwise the system refuses the request and tells the requester why. Useful life per class is a system setting that the System Administrator can change.`,
  },
  {
    id: 'B7', panel: 'Disposal: data privacy (IT cleans the device), Security by Design, alert at the 4-5 year mark, technical assessment before disposal, buy-back policy',
    status: 'Partly implemented; three gaps',
    action: 'Implemented: disposal is documented, not executed; flagging needs a written justification, the recorded condition, and a recommended action; the holder\'s accountability is kept until COA relief for lost or stolen items; every step is audited; IIRUP and RLSDDP forms are generated. NOT implemented: a data-sanitisation checklist before disposal, an automatic alert when an asset reaches 4 to 5 years of age, and any buy-back policy. Either build these or list them as limitations and recommendations.',
    text: `Disposal (suggested wording for 1.4.2 and Chapter 5). AIMRS documents disposal but does not execute it: an asset is flagged for disposal only with a written justification, its recorded condition, and a recommended action, and the flag and every later step are written to the audit trail. Data sanitisation of devices that held confidential information, an automatic reminder when an asset reaches the end of its configured useful life, and the policy on selling disposed assets to employees depend on CICC's own procedures and are recommended for a later version.`,
  },
  {
    id: 'B8', panel: 'Current manual lead time vs expected automated lead time; separate PR approval from the full procurement cycle',
    status: 'Needs paper text and CICC confirmation',
    action: 'At the defense the group stated CICC takes 3 to 5 days to approve a requisition (longer when supervisors are away). Say so in Chapter 1 as a stated figure, confirm it with CICC records, and state that AIMRS measures only the approval and issuance stages (procurement is out of scope).',
    text: `Lead time. According to CICC, the approval of a requisition takes three to five days under the current paper process, and longer when the approving supervisor is unavailable. AIMRS targets a 24-hour approval, supported by routing to an alternate approver and by pending-approval and SLA-breach alerts. The lead time measured in this study covers submission, approval, and issuance only; the procurement cycle for items that are not in stock is outside the scope of the system.`,
  },
  {
    id: 'B9', panel: 'Questionnaire / survey: say whether surveys will be sent, or remove the mention',
    status: 'Decision: surveys WILL be used (UAT)',
    action: 'Keep the mention in the conceptual framework and state who answers it: the UAT evaluation instrument (25 statements, five criteria) is answered by CICC employees, supervisors, asset custodians, and an administrator after the scripted scenarios (Section 3.6.3).',
  },
];

// ------------------------------------------------------------------ rendering
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const run = (t: string, o: { b?: boolean; i?: boolean; sz?: number; color?: string } = {}) =>
  `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>${o.b ? '<w:b/>' : ''}${o.i ? '<w:i/>' : ''}${o.color ? `<w:color w:val="${o.color}"/>` : ''}<w:sz w:val="${o.sz ?? 22}"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const para = (t: string, o: { b?: boolean; i?: boolean; sz?: number; color?: string; after?: number; shade?: string } = {}) =>
  `<w:p><w:pPr><w:spacing w:after="${o.after ?? 120}"/>${o.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.shade}"/>` : ''}</w:pPr>${t
    .split('\n')
    .map((line, i) => (i ? '<w:r><w:br/></w:r>' : '') + run(line, o))
    .join('')}</w:p>`;
const cell = (content: string, w: number, shade?: string) =>
  `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}</w:tcPr>${content}</w:tc>`;
const table = (rows: string[][], widths: number[], headerFill = 'D9D9D9') =>
  `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('')}</w:tblBorders></w:tblPr>${rows
    .map((r, ri) => `<w:tr>${r.map((c, ci) => cell(para(c, { b: ri === 0, sz: 20, after: 40 }), widths[ci], ri === 0 ? headerFill : undefined)).join('')}</w:tr>`)
    .join('')}</w:tbl>`;

const body: string[] = [];
const md: string[] = [];
const h = (t: string, sz = 28) => { body.push(para(t, { b: true, sz, after: 160 })); md.push(`\n${sz >= 28 ? '#' : '##'} ${t}\n`); };
const pp = (t: string, o: Parameters<typeof para>[1] = {}) => { body.push(para(t, o)); md.push(t + '\n'); };

h('AIMRS Chapters 1 to 3: Corrections to Match the Finished System', 32);
pp('Application of ITIL Practice in the Development of Asset Inventory Management and Requisition for the Cybercrime Investigation and Coordinating Center (CICC)', { i: true });
pp('Prepared 30 November 2026 from the April 2026 file "Copy of CAPSTONE PAPER-REVISE.docx.pdf", the code of the finished system, and the May 6, 2026 panel notes.', { sz: 20 });
pp('How to use this file. The original paper has not been changed. In Part A, each item gives the place, the sentence to find (copy it into Find and Replace, or search a distinctive phrase), the text to put instead, and the evidence. Part B lists the defense panel\'s action items with their status and ready-to-use wording. Items that need CICC or a team decision are marked.', { sz: 20 });

h('Part A. Where the paper and the finished system differ');
for (const it of A) {
  h(`${it.id}. ${it.title}`, 24);
  pp(`Where: ${it.where}`, { sz: 20 });
  body.push(table([['Find'], ...it.find.map((f) => [f])], [9000], 'FCE4D6'));
  md.push('Find:\n' + it.find.map((f) => `> ${f}`).join('\n') + '\n');
  body.push(para('', { after: 60 }));
  body.push(table([['Replace with'], [it.replace]], [9000], 'E2EFDA'));
  md.push('Replace with:\n\n' + it.replace.split('\n').map((l) => `> ${l}`).join('\n') + '\n');
  pp(`Why: ${it.why}`, { i: true, sz: 20 });
}

h('Part B. Defense panel action items (May 6, 2026)');
pp('Source: the scribe notes of Panel 1 (Mr. Joseph Richard Catubag). Status is judged against the finished system.', { sz: 20 });
body.push(table([['#', 'Panel concern', 'Status', 'What to do'], ...B.map((x) => [x.id, x.panel, x.status, x.action])], [500, 2700, 2000, 3800]));
md.push(B.map((x) => `- **${x.id}** ${x.panel} — *${x.status}*. ${x.action}`).join('\n') + '\n');
for (const x of B.filter((y) => y.text)) {
  h(`${x.id}. Proposed wording`, 24);
  pp(x.text!);
}

h('Part C. Things only the team or CICC can settle');
for (const t of [
  'B5: CICC\'s written asset-management policy (approval hierarchy, SLA), or confirmation that practice is informal.',
  'B7: whether to build data-sanitisation, the 4-to-5-year reminder and a buy-back rule, or list them as recommendations.',
  'A3 and A5: keep the wording of the paper and build the missing feature (second approval level, utilization report), or change the paper as above.',
  'The evaluation model (TAM or ISO/IEC 25010) the adviser asked to be named.',
]) pp('•  ' + t);
pp('Apply in the real paper: send the link to the Google Doc (or the .docx) and these can be applied there as tracked suggestions so each change can be accepted or rejected.', { i: true, sz: 20 });

// ------------------------------------------------------------------ docx package
const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
const zip = new JSZip();
zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
zip.file('word/document.xml', doc);
const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
writeFileSync(join(here, 'AIMRS_Paper_Corrections.docx'), buf);
writeFileSync(join(here, 'AIMRS_Paper_Corrections.md'), md.join('\n'));
console.log(`docx ${buf.length} bytes, ${A.length} corrections, ${B.length} panel items`);
