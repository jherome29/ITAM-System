// Computes Tables 4.7-4.10 from real UAT responses.
//   node chapter4/uat/compute-uat.ts <responses.csv>
// CSV: respondent_id, role, then one column per item named <criterion>_<n>  e.g. functionality_1
// Likert 1-5. No data is generated here; an empty or invalid file stops the script.
import { readFileSync } from 'node:fs';

const CRITERIA = ['functionality', 'usability', 'svc_alignment', 'security', 'service_improvement'] as const;
const TARGET = 4.0;

export function verbal(mean: number): string {
  if (mean >= 4.21) return 'Strongly Agree';
  if (mean >= 3.41) return 'Agree';
  if (mean >= 2.61) return 'Neutral';
  if (mean >= 1.81) return 'Disagree';
  return 'Strongly Disagree';
}
export const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
// Sample standard deviation (n-1), which is what a survey of a sample reports.
export const sd = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};

export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error('No respondent rows in the file');
  const head = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((l, i) => {
    const cells = l.split(',').map((c) => c.trim());
    if (cells.length !== head.length) throw new Error(`Row ${i + 2} has ${cells.length} cells, expected ${head.length}`);
    return Object.fromEntries(head.map((h, k) => [h, cells[k]]));
  });
}

export function compute(rows: Record<string, string>[]) {
  const itemCols = Object.keys(rows[0]).filter((c) => CRITERIA.some((k) => c.startsWith(k + '_')));
  if (!itemCols.length) throw new Error('No item columns found (expected functionality_1, usability_1, ...)');
  const per = new Map<string, number[]>();
  const all: number[] = [];
  for (const r of rows) {
    for (const c of itemCols) {
      const v = Number(r[c]);
      if (!Number.isInteger(v) || v < 1 || v > 5) throw new Error(`Invalid score "${r[c]}" for ${r.respondent_id} / ${c} (must be 1-5)`);
      const k = CRITERIA.find((x) => c.startsWith(x + '_'))!;
      per.set(k, [...(per.get(k) ?? []), v]);
      all.push(v);
    }
  }
  const byRole = new Map<string, number>();
  for (const r of rows) byRole.set(r.role, (byRole.get(r.role) ?? 0) + 1);
  const crit = [...per.entries()].map(([k, xs]) => ({ criterion: k, n: rows.length, ratings: xs.length, mean: mean(xs), sd: sd(xs), verbal: verbal(mean(xs)), meetsTarget: mean(xs) >= TARGET }));
  return {
    respondents: rows.length,
    byRole: [...byRole.entries()],
    criteria: crit,
    overall: { n: rows.length, ratings: all.length, mean: mean(all), sd: sd(all), verbal: verbal(mean(all)), meetsTarget: mean(all) >= TARGET },
  };
}

const file = process.argv[2];
if (file) {
  const res = compute(parseCsv(readFileSync(file, 'utf8')));
  console.log(`Respondents: N = ${res.respondents}`);
  console.log('\nTable 4.7 respondents by role');
  for (const [role, n] of res.byRole) console.log(`  ${role}: ${n}`);
  console.log('\nCriterion | N | Mean | SD | Interpretation | >= 4.00');
  for (const c of res.criteria) console.log(`${c.criterion} | ${c.n} | ${c.mean.toFixed(2)} | ${c.sd.toFixed(2)} | ${c.verbal} | ${c.meetsTarget ? 'yes' : 'NO'}`);
  const o = res.overall;
  console.log(`\nOVERALL | ${o.n} | ${o.mean.toFixed(2)} | ${o.sd.toFixed(2)} | ${o.verbal} | ${o.meetsTarget ? 'yes' : 'NO'}`);
  if (file.includes('SAMPLE_DO_NOT_USE')) console.log('\n*** SAMPLE FILE: FAKE DATA, NOT FOR THE PAPER ***');
}
