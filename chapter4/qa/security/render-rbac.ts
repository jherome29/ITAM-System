// Renders results.json (written by asvs.e2e-spec.ts) into rbac-matrix.md.  node chapter4/qa/security/render-rbac.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const r = JSON.parse(readFileSync(join(here, 'results.json'), 'utf8')) as {
  rbac: { routesDiscovered: number; guardedRoutes: number; attempts: number; blocked: number; publicRoutes: string[]; rows: Record<string, unknown>[] };
};
const roles = ['employee', 'supervisor', 'asset_custodian', 'system_admin', 'management'];
const short = (v: unknown) => {
  const s = String(v ?? '');
  return s.startsWith('allowed') ? 'allowed' : s;
};
const out: string[] = [
  '# RBAC matrix — every route x every role (expected vs actual)',
  '',
  `Discovered from the live NestJS router (DiscoveryService), not hand-written: **${r.rbac.routesDiscovered} routes**, ${r.rbac.guardedRoutes} behind JwtAuthGuard + RolesGuard, ${r.rbac.publicRoutes.length} public (${r.rbac.publicRoutes.join(', ')}).`,
  '',
  `**Unauthorized attempts blocked: ${r.rbac.blocked} of ${r.rbac.attempts}** (every request with no token expected 401; every role not listed on the route expected 403).`,
  '',
  'Cells show the HTTP status returned. "allowed" = role is permitted on that route; not exercised (calling it would run the real handler). Expected for every non-allowed cell: 403; for "no token": 401.',
  '',
  `| Route | no token | ${roles.join(' | ')} |`,
  `|---|---|${roles.map(() => '---').join('|')}|`,
];
for (const row of r.rbac.rows) {
  out.push(`| ${row.route} | ${short(row.noToken)} | ${roles.map((x) => short(row[x])).join(' | ')} |`);
}
writeFileSync(join(here, 'rbac-matrix.md'), out.join('\n') + '\n');
console.log(`wrote rbac-matrix.md (${r.rbac.rows.length} rows)`);
