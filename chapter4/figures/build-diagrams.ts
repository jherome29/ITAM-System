// Renders the Chapter 4 diagrams to PNG: node chapter4/figures/build-diagrams.ts
// Mermaid is loaded from a CDN by a throwaway HTML page and screenshotted by headless Chrome. Needs internet and Chrome.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(existsSync);
if (!chrome) throw new Error('Chrome not found');

const diagrams: Record<string, { w: number; h: number; code: string }> = {
  'fig-4.1.1-use-cases': {
    w: 1500, h: 420,
    code: `flowchart TB
  SYS((AIMRS<br/>use cases by role))
  E[<b>Employee</b><br/>Log in<br/>Browse the catalogue<br/>Submit a requisition<br/>Track own requests<br/>File a return, repair, damage,<br/>loss or theft request<br/>Print a paper copy of own record]
  S[<b>Supervisor</b><br/>Everything an Employee does<br/>Review requisitions routed to them<br/>Approve or reject with comments<br/>View approval history<br/>Name an alternate approver]
  C[<b>Asset Custodian</b><br/>Register assets, QR and barcode<br/>Issue, return, transfer, repair,<br/>flag for disposal<br/>Fulfil or hold requisitions<br/>Decide returns and incidents<br/>Generate COA forms and reports]
  A[<b>System Administrator</b><br/>Create and deactivate users<br/>Assign roles, configure settings<br/>View the full audit trail<br/>Approve any requisition<br/>Decide a custodian's own requests]
  M[<b>Management</b><br/>Read-only dashboards<br/>Reports and forms archive<br/>View the audit trail<br/>Files, approves or fulfils nothing]
  E --- SYS
  S --- SYS
  C --- SYS
  A --- SYS
  M --- SYS`,
  },
  'fig-4.2.1-architecture': {
    w: 1100, h: 760,
    code: `flowchart TB
  U[<b>Users</b><br/>Employee, Supervisor, Asset Custodian,<br/>System Administrator, Management]
  P[<b>CICC reverse proxy</b><br/>TLS is terminated here]
  F[<b>Next.js 16 frontend</b><br/>React 19, Tailwind 4<br/>one workspace per role]
  N[<b>NestJS 11 application: one deployable</b><br/>Guards: JWT, roles, rate limit, validation, error filter<br/><br/>Modules: assets, requisitions, asset-requests, auth and users,<br/>audit, notifications and scheduler, reports, system-config and admin]
  D[(<b>PostgreSQL</b><br/>15 tables<br/>append-only audit_logs)]
  U --> P
  P --> F
  F -->|REST /api/v1| N
  N --> D`,
  },
  'fig-4.2.2-requisition-sequence': {
    w: 1300, h: 900,
    code: `sequenceDiagram
  autonumber
  actor E as Employee
  participant API as AIMRS API
  actor S as Supervisor
  actor C as Asset Custodian
  participant A as Audit trail
  E->>API: Submit requisition
  API->>API: Find approver (section, else division), set 24 h SLA
  API->>A: requisition_submitted
  API-->>E: Request number, status pending_supervisor
  API-->>S: Notification: approval needed
  S->>API: Approve or reject with comment
  API->>A: requisition_approved or requisition_rejected
  API-->>E: Notification of the decision
  API-->>C: Approved requisition waits for fulfilment
  C->>API: Fulfil: link an available unit, issue it
  API->>API: Asset becomes issued, PAR or ICS generated
  API->>A: requisition_fulfilled, asset_issued
  API-->>E: Fulfilled, asset appears in My assigned assets
  Note over E,C: No decision within 24 h: SLA alert to the Administrator and Management`,
  },
  'fig-4.2.3-asset-lifecycle': {
    w: 1300, h: 900,
    code: `stateDiagram-v2
  [*] --> registered
  registered --> available
  available --> issued: issue to holder
  issued --> returned: holder returns
  returned --> available: custodian confirms condition
  available --> transferred: transfer
  transferred --> available: new location
  available --> under_repair: send for repair
  issued --> under_repair: repair request
  under_repair --> available: repaired, to stock
  under_repair --> issued: repaired, back to holder
  available --> flagged_for_disposal: documented justification
  issued --> flagged_for_disposal: loss, theft or unrepairable
  under_repair --> flagged_for_disposal: unrepairable
  flagged_for_disposal --> available: restored with justification
  flagged_for_disposal --> disposed: COA disposal done outside AIMRS
  disposed --> [*]`,
  },
};

for (const [name, d] of Object.entries(diagrams)) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#fff;font-family:Arial}#g{padding:20px;width:${d.w - 40}px}</style></head><body><div id="g"><pre class="mermaid">${d.code.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre></div>
<script type="module">import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.esm.min.mjs';mermaid.initialize({startOnLoad:true,theme:'neutral',securityLevel:'loose',flowchart:{useMaxWidth:true,htmlLabels:true},sequence:{useMaxWidth:true}});</script></body></html>`;
  // a private, unpredictable folder (not a fixed name in the shared temp dir)
  const tmpDir = mkdtempSync(join(tmpdir(), 'aimrs-fig-'));
  const tmp = join(tmpDir, `${name}.html`);
  writeFileSync(tmp, html);
  mkdirSync(here, { recursive: true });
  const out = join(here, `${name}.png`);
  rmSync(out, { force: true });
  spawnSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--virtual-time-budget=15000', `--screenshot=${out}`, `--window-size=${d.w},${d.h}`, `file:///${tmp.replace(/\\/g, '/')}`], { stdio: 'ignore' });
  console.log(name, existsSync(out) ? 'ok' : 'FAILED');
  rmSync(tmpDir, { recursive: true, force: true });
}
