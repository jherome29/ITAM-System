// Parses JMeter .jtl (CSV) files into the Table 4.5 figures.   node chapter4/qa/perf/parse-jtl.ts
// Reads results/load.jtl, results/stress_*.jtl, results/soak.jtl (whichever exist) and writes
// perf-results.tables.md and results/response_vs_users.svg (+ .png via headless Chrome when found).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export type Row = { ts: number; elapsed: number; label: string; code: string; ok: boolean; threads: number };

export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

export function readJtl(path: string): Row[] {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean);
  const head = parseCsvLine(lines[0]);
  const ix = (n: string) => head.indexOf(n);
  const [t, e, l, c, s, g] = ['timeStamp', 'elapsed', 'label', 'responseCode', 'success', 'allThreads'].map(ix);
  return lines.slice(1).map((ln) => {
    const f = parseCsvLine(ln);
    return { ts: Number(f[t]), elapsed: Number(f[e]), label: f[l], code: f[c], ok: f[s] === 'true', threads: Number(f[g]) };
  });
}

const pctile = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

export function summarize(rows: Row[], o: { excludeLogin?: boolean } = {}) {
  const r = o.excludeLogin ? rows.filter((x) => x.label !== '00 login') : rows;
  if (!r.length) return { samples: 0, avg: NaN, p90: NaN, p95: NaN, max: NaN, errorPct: NaN, throughput: NaN, maxThreads: 0 };
  const el = r.map((x) => x.elapsed / 1000);
  const start = Math.min(...r.map((x) => x.ts));
  const end = Math.max(...r.map((x) => x.ts + x.elapsed));
  return {
    samples: r.length,
    avg: el.reduce((a, b) => a + b, 0) / el.length,
    p90: pctile(el, 90),
    p95: pctile(el, 95),
    max: Math.max(...el),
    errorPct: (100 * r.filter((x) => !x.ok).length) / r.length,
    throughput: r.length / ((end - start) / 1000),
    maxThreads: Math.max(...r.map((x) => x.threads)),
  };
}

const f = (x: number, d = 2) => (Number.isNaN(x) ? 'n/a' : x.toFixed(d));

function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const dir = join(here, 'results');
  const out: string[] = [];
  const files = existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.jtl')) : [];
  if (!files.length) throw new Error('No .jtl files in results/');
  const steps: { users: number; avg: number; p90: number }[] = [];

  out.push('## Per run (login excluded: it happens once per user)\n', '| Run | Peak users | Samples | Avg (s) | p90 (s) | p95 (s) | Max (s) | Error % | Throughput (req/s) |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const file of files.sort()) {
    const rows = readJtl(join(dir, file));
    const s = summarize(rows, { excludeLogin: true });
    out.push(`| ${file.replace('.jtl', '')} | ${s.maxThreads} | ${s.samples} | ${f(s.avg)} | ${f(s.p90)} | ${f(s.p95)} | ${f(s.max)} | ${f(s.errorPct)} | ${f(s.throughput, 1)} |`);
    if (file.startsWith('stress_')) steps.push({ users: s.maxThreads, avg: s.avg, p90: s.p90 });
  }

  for (const file of files.filter((x) => x === 'load.jtl' || x === 'soak.jtl')) {
    const rows = readJtl(join(dir, file));
    out.push(`\n## ${file.replace('.jtl', '')}: per step (label)\n`, '| Step | Samples | Avg (s) | p90 (s) | Max (s) | Error % |', '|---|---:|---:|---:|---:|---:|');
    for (const label of [...new Set(rows.map((x) => x.label))].sort()) {
      const s = summarize(rows.filter((x) => x.label === label));
      out.push(`| ${label} | ${s.samples} | ${f(s.avg)} | ${f(s.p90)} | ${f(s.max)} | ${f(s.errorPct)} |`);
    }
  }

  if (files.includes('soak.jtl')) {
    const rows = readJtl(join(dir, 'soak.jtl')).filter((x) => x.label !== '00 login');
    const t0 = Math.min(...rows.map((x) => x.ts));
    const t1 = Math.max(...rows.map((x) => x.ts));
    const first = rows.filter((x) => x.ts < t0 + 600_000);
    const last = rows.filter((x) => x.ts > t1 - 600_000);
    const a = summarize(first), b = summarize(last);
    out.push('\n## Soak drift (first 10 min vs last 10 min)\n', '| Window | Samples | Avg (s) | p90 (s) | Error % |', '|---|---:|---:|---:|---:|',
      `| first 10 min | ${a.samples} | ${f(a.avg)} | ${f(a.p90)} | ${f(a.errorPct)} |`,
      `| last 10 min | ${b.samples} | ${f(b.avg)} | ${f(b.p90)} | ${f(b.errorPct)} |`,
      `| change | | ${f(((b.avg - a.avg) / a.avg) * 100, 1)}% | ${f(((b.p90 - a.p90) / a.p90) * 100, 1)}% | |`);
  }

  writeFileSync(join(here, 'perf-results.tables.md'), out.join('\n') + '\n');
  console.log(out.join('\n'));

  if (steps.length) {
    steps.sort((a, b) => a.users - b.users);
    const W = 900, H = 520, L = 70, R = 30, T = 40, B = 70;
    const xMax = Math.max(...steps.map((s) => s.users)) * 1.05;
    const yMax = Math.max(6, ...steps.map((s) => s.p90)) * 1.1;
    const X = (u: number) => L + ((W - L - R) * u) / xMax;
    const Y = (v: number) => H - B - ((H - T - B) * v) / yMax;
    const line = (k: 'avg' | 'p90', col: string) => `<polyline fill="none" stroke="${col}" stroke-width="2.5" points="${steps.map((s) => `${X(s.users)},${Y(s[k])}`).join(' ')}"/>` + steps.map((s) => `<circle cx="${X(s.users)}" cy="${Y(s[k])}" r="4" fill="${col}"/>`).join('');
    const ref = (v: number, lab: string) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#c00" stroke-dasharray="6 4"/><text x="${W - R - 4}" y="${Y(v) - 4}" text-anchor="end" font-size="13" fill="#c00">${lab}</text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Arial" ><rect width="100%" height="100%" fill="white"/>` +
      `<text x="${W / 2}" y="24" text-anchor="middle" font-size="17" font-weight="bold">Response time vs virtual users (stress steps)</text>` +
      `<line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="#000"/><line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" stroke="#000"/>` +
      steps.map((s) => `<text x="${X(s.users)}" y="${H - B + 20}" text-anchor="middle" font-size="12">${s.users}</text>`).join('') +
      [0, 1, 2, 3, 4, 5, 6, 8, 10].filter((v) => v <= yMax).map((v) => `<text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12">${v}</text>`).join('') +
      `<text x="${W / 2}" y="${H - 20}" text-anchor="middle" font-size="14">Virtual users</text><text transform="translate(18 ${H / 2}) rotate(-90)" text-anchor="middle" font-size="14">Response time (s)</text>` +
      ref(2, '2 s nominal limit') + ref(5, '5 s peak limit') + line('avg', '#1f77b4') + line('p90', '#d62728') +
      `<rect x="${L + 10}" y="${T + 6}" width="14" height="4" fill="#1f77b4"/><text x="${L + 30}" y="${T + 12}" font-size="13">Average</text><rect x="${L + 110}" y="${T + 6}" width="14" height="4" fill="#d62728"/><text x="${L + 130}" y="${T + 12}" font-size="13">p90</text></svg>`;
    const svgPath = join(dir, 'response_vs_users.svg');
    writeFileSync(svgPath, svg);
    const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(existsSync);
    if (chrome) {
      spawnSync(chrome, ['--headless=new', '--disable-gpu', `--screenshot=${join(dir, 'response_vs_users.png')}`, `--window-size=${W},${H}`, `file:///${svgPath.replace(/\\/g, '/')}`], { stdio: 'ignore' });
      console.log('chart: results/response_vs_users.png');
    } else console.log('chart: results/response_vs_users.svg (Chrome not found for PNG)');
  }
}

if (process.argv[1]?.endsWith('parse-jtl.ts')) main();
