// Runs the JMeter plan in NON-GUI mode.   node chapter4/qa/perf/run-perf.ts <load|stress|soak> [--host H] [--port P] [--protocol http|https]
// load   : 50 users, 60 s ramp, 15 min      (Chapter 3 peak-load planning baseline)
// stress : 5-minute steps at 25/50/100/150/200/300/400 users; stops when a step has >5% errors or p90 >10 s
// soak   : 25 users, 60 min
// Uses `java -jar ApacheJMeter.jar` directly because jmeter.bat breaks on the "Documents(D)" folder name.
// Target must be a THROWAWAY or staging environment that your team controls (never CICC, never UAT data).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarize, readJtl } from './parse-jtl.ts';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (n: string, d: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
const scenario = process.argv[2];
if (!['load', 'stress', 'soak'].includes(scenario ?? '')) throw new Error('usage: run-perf.ts <load|stress|soak>');
const jar = join(here, 'tools', 'apache-jmeter-5.6.3', 'bin', 'ApacheJMeter.jar');
if (!existsSync(jar)) throw new Error('JMeter not found under chapter4/qa/perf/tools');
const results = join(here, 'results');
mkdirSync(results, { recursive: true });

function runOne(name: string, users: number, duration: number, ramp: number): string {
  const jtl = join(results, `${name}.jtl`);
  const report = join(results, `${name}_report`);
  rmSync(jtl, { force: true });
  rmSync(report, { recursive: true, force: true });
  console.log(`\n=== ${name}: ${users} users, ${duration}s, ramp ${ramp}s ===`);
  const r = spawnSync(
    'java',
    ['-jar', jar, '-n', '-t', join(here, 'aimrs_plan.jmx'),
      `-JHOST=${arg('--host', 'localhost')}`, `-JPORT=${arg('--port', '3101')}`, `-JPROTOCOL=${arg('--protocol', 'http')}`,
      `-JUSERS=${users}`, `-JRAMP=${ramp}`, `-JDURATION=${duration}`, `-JACCOUNTS_DIR=${join(here, 'accounts')}`,
      '-l', jtl, '-j', join(results, `${name}.log`), '-e', '-o', report],
    { stdio: 'inherit' },
  );
  if (r.status !== 0) throw new Error(`JMeter exited with ${r.status}`);
  return jtl;
}

if (scenario === 'load') runOne('load', 50, 900, 60);
else if (scenario === 'soak') runOne('soak', 25, 3600, 60);
else {
  for (const users of [25, 50, 100, 150, 200, 300, 400]) {
    const jtl = runOne(`stress_${String(users).padStart(3, '0')}`, users, 300, 60);
    const s = summarize(readJtl(jtl), { excludeLogin: true });
    console.log(`step ${users}: errors ${s.errorPct.toFixed(2)}%  p90 ${s.p90.toFixed(2)} s`);
    if (s.errorPct > 5 || s.p90 > 10) {
      console.log(`BREAKING POINT reached at ${users} users (errors >5% or p90 >10 s). Stopping.`);
      break;
    }
  }
}
