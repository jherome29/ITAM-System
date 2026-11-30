// Summarises jest-results.json + coverage-summary.json into Table 4.4 (per module).
// Run: node chapter4/qa/unit/summarize-unit.ts   (Node 22+ strips TypeScript types)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
type TestResult = { status: string };
type SuiteResult = { name: string; assertionResults: TestResult[] };
const results = JSON.parse(readFileSync(join(here, 'jest-results.json'), 'utf8')) as {
  testResults: SuiteResult[];
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
  numTotalTestSuites: number;
};
const cov = JSON.parse(readFileSync(join(here, 'coverage-summary.json'), 'utf8')) as Record<
  string,
  { lines: { total: number; covered: number } }
>;

const srcRoot = join(here, '..', '..', '..', 'Backend', 'src').replace(/\\/g, '/');
const mod = new Map<string, { suites: number; cases: number; passed: number; failed: number }>();
for (const s of results.testResults) {
  const rel = relative(srcRoot, s.name.replace(/\\/g, '/')).replace(/\\/g, '/');
  const m = rel.startsWith('..') ? 'test/demo-seed (seed scenario)' : rel.split('/')[0].replace(/\.spec\.ts$/, '') || 'root';
  const row = mod.get(m) ?? { suites: 0, cases: 0, passed: 0, failed: 0 };
  row.suites += 1;
  for (const a of s.assertionResults) {
    row.cases += 1;
    if (a.status === 'passed') row.passed += 1;
    else row.failed += 1;
  }
  mod.set(m, row);
}

const covBy = new Map<string, { total: number; covered: number }>();
for (const [file, v] of Object.entries(cov)) {
  if (file === 'total') continue;
  const rel = relative(srcRoot, file.replace(/\\/g, '/')).replace(/\\/g, '/');
  const m = rel.split('/')[0];
  const row = covBy.get(m) ?? { total: 0, covered: 0 };
  row.total += v.lines.total;
  row.covered += v.lines.covered;
  covBy.set(m, row);
}

const lines = ['| Module | Suites | Cases | Passed | Failed | Line coverage |', '|---|---:|---:|---:|---:|---:|'];
for (const [m, r] of [...mod.entries()].sort()) {
  const c = covBy.get(m);
  lines.push(
    `| ${m} | ${r.suites} | ${r.cases} | ${r.passed} | ${r.failed} | ${c ? ((100 * c.covered) / c.total).toFixed(2) + '%' : 'not in coverage scope'} |`,
  );
}
lines.push(
  `| **Total** | ${results.numTotalTestSuites} | ${results.numTotalTests} | ${results.numPassedTests} | ${results.numFailedTests} | ${cov.total.lines.covered}/${cov.total.lines.total} = ${(100 * cov.total.lines.covered / cov.total.lines.total).toFixed(2)}% |`,
);
writeFileSync(join(here, 'table-4.4.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
