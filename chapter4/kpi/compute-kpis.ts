// AIMRS side of Table 4.11, computed from the TEST / UAT database. Read-only (SELECT only).
//   DATABASE_URL=postgresql://... node chapter4/kpi/compute-kpis.ts [--from 2026-11-01] [--to 2026-12-01]
// Optional report timing against a deployed API:  API_URL=https://... API_TOKEN=<bearer of a custodian/admin>
// Never point this at production data. Records whose justification contains JMETER_TEST are excluded.
import pg from 'pg';

export const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export const hours = (ms: number) => ms / 36e5;
export const pct = (a: number, b: number) => (b === 0 ? NaN : (100 * a) / b);

export type Req = { submitted_at: Date | null; supervisor_decided_at: Date | null; fulfilled_at: Date | null; sla_deadline: Date | null };

export function leadTimes(rows: Req[]) {
  const toApproved = rows.filter((r) => r.submitted_at && r.supervisor_decided_at).map((r) => hours(+r.supervisor_decided_at! - +r.submitted_at!));
  const toIssued = rows.filter((r) => r.submitted_at && r.fulfilled_at).map((r) => hours(+r.fulfilled_at! - +r.submitted_at!));
  const within24 = toApproved.filter((h) => h <= 24).length;
  return {
    n_decided: toApproved.length,
    n_fulfilled: toIssued.length,
    submitToDecision: { avgH: avg(toApproved), medianH: median(toApproved) },
    submitToIssued: { avgH: avg(toIssued), medianH: median(toIssued) },
    pctDecidedWithin24h: pct(within24, toApproved.length),
  };
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL to the TEST/UAT database (never production).');
  const arg = (n: string) => process.argv[process.argv.indexOf(n) + 1];
  const from = process.argv.includes('--from') ? arg('--from') : '1970-01-01';
  const to = process.argv.includes('--to') ? arg('--to') : '2999-01-01';
  const client = new pg.Client({ connectionString: url, ssl: process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: false } });
  await client.connect();
  try {
    const base = `FROM requisitions r WHERE r.submitted_at >= $1 AND r.submitted_at < $2 AND COALESCE(r.justification,'') NOT LIKE '%JMETER_TEST%'`;
    const reqs = (await client.query<Req>(`SELECT r.submitted_at, r.supervisor_decided_at, r.fulfilled_at, r.sla_deadline ${base}`, [from, to])).rows;
    const lt = leadTimes(reqs);

    // Approval traceability: decided requisitions that have an approval row with approver + action + timestamp.
    const decided = (await client.query(`SELECT count(*)::int AS n ${base} AND r.supervisor_decided_at IS NOT NULL`, [from, to])).rows[0].n as number;
    const traced = (await client.query(
      `SELECT count(*)::int AS n ${base} AND r.supervisor_decided_at IS NOT NULL AND EXISTS (
         SELECT 1 FROM requisition_approvals a WHERE a.requisition_id = r.id AND a.approver_id IS NOT NULL AND a.action IS NOT NULL AND a.actioned_at IS NOT NULL)`,
      [from, to],
    )).rows[0].n as number;

    // Audit completeness: decided/fulfilled requisitions that have the matching audit row.
    const audited = (await client.query(
      `SELECT count(*)::int AS n ${base} AND r.supervisor_decided_at IS NOT NULL AND EXISTS (
         SELECT 1 FROM audit_logs l WHERE l.affected_record_id = r.id AND l.action IN ('requisition_approved','requisition_rejected'))`,
      [from, to],
    )).rows[0].n as number;

    const range = (await client.query(`SELECT min(r.submitted_at) AS first, max(r.submitted_at) AS last ${base}`, [from, to])).rows[0];
    const f = (x: number) => (Number.isNaN(x) ? 'n/a (no data)' : x.toFixed(2));
    console.log(`Date range of requisitions used: ${range.first?.toISOString() ?? 'none'} to ${range.last?.toISOString() ?? 'none'}  (JMETER_TEST excluded)`);
    console.log(`N requisitions: ${reqs.length}; decided: ${lt.n_decided}; fulfilled: ${lt.n_fulfilled}`);
    console.log(`Submitted -> decided   avg ${f(lt.submitToDecision.avgH)} h, median ${f(lt.submitToDecision.medianH)} h`);
    console.log(`Submitted -> issued    avg ${f(lt.submitToIssued.avgH)} h, median ${f(lt.submitToIssued.medianH)} h`);
    console.log(`Decided within 24 h    ${f(lt.pctDecidedWithin24h)} %`);
    console.log(`Approval traceability  ${f(pct(traced, decided))} %  (${traced}/${decided})`);
    console.log(`Audit completeness     ${f(pct(audited, decided))} %  (${audited}/${decided} decided requisitions have an audit row)`);

    if (process.env.API_URL && process.env.API_TOKEN) {
      for (const reportType of ['ASSET_MASTER_LIST', 'REQUISITION_HISTORY', 'AUDIT_TRAIL']) {
        const t0 = performance.now();
        const res = await fetch(`${process.env.API_URL}/api/v1/reports/generate`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.API_TOKEN}` },
          body: JSON.stringify({ reportType, format: 'PDF' }),
        });
        await res.arrayBuffer();
        console.log(`Report ${reportType} (PDF): HTTP ${res.status} in ${((performance.now() - t0) / 1000).toFixed(2)} s`);
      }
    } else {
      console.log('Report generation time: not measured (set API_URL and API_TOKEN).');
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith('compute-kpis.ts')) main().catch((e) => { console.error(String(e)); process.exit(1); });
