// Writes the five JMeter account CSVs for the load users that perf/seed-volume.sql creates (same positional role split).
//   node chapter4/qa/perf/make-accounts.ts [users=500]      (must equal the -v users=N given to the seed)
// The password is the repo's published dev-seed password for throwaway databases; the CSVs are gitignored anyway.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const N = Number(process.argv[2] ?? 500);
const PASSWORD = 'ChangeMe@1234!';
const out = join(here, 'accounts');
mkdirSync(out, { recursive: true });
const rows: Record<string, string[]> = { employees: [], supervisors: [], custodians: [], management: [], admins: [] };
for (let g = 1; g <= N; g++) {
  const k = g * 100 <= N * 70 ? 'employees' : g * 100 <= N * 80 ? 'supervisors' : g * 100 <= N * 92 ? 'custodians' : g * 100 <= N * 96 ? 'management' : 'admins';
  rows[k].push(`loaduser${g}@cicc.gov.ph,${PASSWORD}`);
}
for (const [k, v] of Object.entries(rows)) writeFileSync(join(out, `${k}.csv`), ['email,password', ...v].join('\n') + '\n');
console.log(Object.entries(rows).map(([k, v]) => `${k}=${v.length}`).join(' '));
