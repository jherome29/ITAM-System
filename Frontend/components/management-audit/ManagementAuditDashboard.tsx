'use client';

import { ProposedUserRole, roleDisplayLabels } from '@/lib/roles/proposed-roles';
import { useEffect, useState } from 'react';
import { Activity, BarChart3, ClipboardList, FileBarChart, FileClock, Layers3, TrendingDown, TrendingUp } from 'lucide-react';
import { reportsApi, type KpiData } from '@/lib/api/reports';
import { requisitionsApi, type RequisitionStats } from '@/lib/api/requisitions';
import { assetsApi, type AssetStats } from '@/lib/api/assets';
import { formatApprovalTime } from '@/lib/reports/approval-time';
import { assetStatusRows, requisitionStatusRows, statusShare, type StatusRow } from '@/lib/reports/status-share';
import { MetricCard } from '@/components/ui/MetricCard';
import { Panel } from '@/components/ui/Panel';
import { Notice } from '@/components/ui/Notice';
import { DashboardSkeleton } from '@/components/states/DashboardSkeleton';
import { RoleDashboardHeader } from '@/components/dashboard/RoleDashboardShell';
import { DASHBOARD_CARD, DASHBOARD_METRICS_GRID, DASHBOARD_PANEL_HEADER } from '@/components/dashboard/dashboard-styles';

function StatusBars({ rows, total, empty }: Readonly<{ rows: StatusRow[]; total: number; empty: string }>) {
  if (total === 0) return <p className="p-4 text-sm text-slate-500">{empty}</p>;
  return (
    <div className="space-y-4 p-4">
      {rows.map((row) => (
        <div key={row.label}>
          <div className="mb-1 flex justify-between text-sm">
            <span className="font-semibold text-slate-700">{row.label}</span>
            <span className="text-slate-500">{row.count} of {total}</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-4 flex-1 overflow-hidden rounded-full bg-slate-200">
              <div className={`h-4 rounded-full ${row.tone}`} style={{ width: `${statusShare(row.count, total)}%` }} />
            </div>
            <span className="w-10 text-right text-sm font-semibold text-slate-700">{statusShare(row.count, total)}%</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ManagementAuditDashboard() {
  const [kpi, setKpi] = useState<KpiData | null>(null);
  const [reqStats, setReqStats] = useState<RequisitionStats | null>(null);
  const [assetStats, setAssetStats] = useState<AssetStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([reportsApi.kpi(), requisitionsApi.stats(), assetsApi.stats()]).then(([k, r, a]) => {
      if (cancelled) return;
      if (k.status === 'fulfilled') setKpi(k.value.data);
      else setError('Could not load KPI data. Please refresh the page.');
      if (r.status === 'fulfilled') setReqStats(r.value.data);
      if (a.status === 'fulfilled') setAssetStats(a.value.data);
      setLoading(false);
    }).catch(() => {
      // allSettled never rejects, so this only catches a throw inside the
      // handler above — without it the skeleton would stay up forever.
      if (cancelled) return;
      setError('Could not load KPI data. Please refresh the page.');
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  if (loading) return <DashboardSkeleton />;

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <RoleDashboardHeader
        eyebrow={roleDisplayLabels[ProposedUserRole.MANAGEMENT_AUDIT_VIEWER]}
        detail="Asset and requisition status across the organization. Read-only."
        actions={[
          { href: '/management-audit/asset-reports', label: 'Asset reports', icon: FileBarChart, primary: true },
          { href: '/management-audit/requisition-reports', label: 'Requisition reports', icon: ClipboardList },
          { href: '/management-audit/audit', label: 'Audit log', icon: FileClock },
        ]}
      />

      {error && (
        <Notice tone="red">{error}</Notice>
      )}

      <section aria-label="Key figures" className={DASHBOARD_METRICS_GRID}>
        <MetricCard className={DASHBOARD_CARD} icon={Activity} tone="blue" iconClassName="bg-blue-100 text-blue-700" label="Total assets" value={kpi?.totalAssets ?? '—'} />
        <MetricCard className={DASHBOARD_CARD} icon={TrendingUp} tone="green" iconClassName="bg-emerald-100 text-emerald-800" label="SLA compliance" value={kpi ? `${kpi.slaComplianceRate}%` : '—'} />
        <MetricCard className={DASHBOARD_CARD} icon={BarChart3} tone="blue" iconClassName="bg-indigo-100 text-indigo-700" label="Record completeness" value={kpi ? `${kpi.recordCompleteness}%` : '—'} />
        <MetricCard className={DASHBOARD_CARD} icon={TrendingDown} tone="amber" iconClassName="bg-amber-100 text-amber-800" label="Avg. approval time" value={kpi ? formatApprovalTime(kpi.avgApprovalHours) : '—'} />
      </section>

      <div className="grid min-w-0 gap-4 @[52rem]:grid-cols-2">
        <Panel title="Requisitions by status" icon={ClipboardList} className={DASHBOARD_CARD} headerClassName={DASHBOARD_PANEL_HEADER}>
          <StatusBars
            total={reqStats?.total ?? 0}
            empty="No requisitions yet."
            rows={reqStats ? requisitionStatusRows(reqStats) : []}
          />
        </Panel>

        <Panel title="Assets by status" icon={Layers3} className={DASHBOARD_CARD} headerClassName={DASHBOARD_PANEL_HEADER}>
          <StatusBars
            total={assetStats?.total ?? 0}
            empty="No assets yet."
            rows={assetStats ? assetStatusRows(assetStats) : []}
          />
        </Panel>
      </div>
    </div>
  );
}
