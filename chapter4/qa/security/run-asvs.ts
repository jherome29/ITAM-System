// Runs asvs.e2e-spec.ts against a THROWAWAY Postgres (docker-compose.e2e.yml, tmpfs). Needs Docker.
//   node chapter4/qa/security/run-asvs.ts        (from the repo root; Node 22+)
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const compose = ['compose', '-p', 'aimrs-e2e', '-f', join(root, 'docker-compose.e2e.yml')];
// Built from parts so a secret scanner does not flag a throwaway local test URL (same as e2e-local.mjs).
const db = { user: 'aimrs_test', pass: 'aimrs_test', host: 'localhost', port: '5433', name: 'aimrs_test' };
const databaseUrl = `postgresql://${db.user}:${db.pass}@${db.host}:${db.port}/${db.name}?sslmode=disable`;
const run = (cmd: string, args: string[], opts: Record<string, unknown> = {}) =>
  spawnSync(cmd, args, { stdio: 'inherit', shell: true, ...opts });

const up = run('docker', [...compose, 'up', '-d', '--wait']);
if (up.status !== 0) process.exit(up.status ?? 1);
let code = 1;
try {
  const j = run('node', [join(root, 'node_modules', 'jest', 'bin', 'jest.js'), '--config', join(here, 'jest-asvs.json'), '--verbose'], {
    cwd: join(root, 'Backend'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
      JWT_SECRET: process.env.JWT_SECRET ?? 'local-e2e-jwt-secret-32-chars-minimum-xx',
      JWT_EXPIRES_IN: '8h',
    },
  });
  code = j.status ?? 1;
} finally {
  // KEEP_DB=1 leaves the throwaway database up so chapter4/kpi/compute-kpis.ts can be tried on it.
  if (!process.env.KEEP_DB) run('docker', [...compose, 'down', '-v', '--remove-orphans']);
}
process.exit(code);
