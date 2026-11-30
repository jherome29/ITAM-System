'use client';

import { ProposedUserRole, roleDisplayLabels } from '@/lib/roles/proposed-roles';
import Link from 'next/link';
import { AlertTriangle, Bell, ClipboardCheck, ClipboardList, History, ListChecks } from 'lucide-react';
import { requisitionsApi } from '@/lib/api/requisitions';
import { collectAllPages } from '@/lib/api/collect-pages';
import { bySlaDeadline, isPastSla } from '@/lib/requisitions/requisition-view';
import { Notice } from '@/components/ui/Notice';
import { notificationsApi } from '@/lib/api/notifications';
import { DashboardSkeleton } from '@/components/states/DashboardSkeleton';
import {
  DashboardError,
  RequisitionListSection,
  RoleDashboardHeader,
  useRoleDashboardData,
} from '@/components/dashboard/RoleDashboardShell';
import { MetricCard } from '@/components/ui/MetricCard';
import { MetricWave } from '@/components/dashboard/MetricWave';
import { DASHBOARD_CARD, DASHBOARD_METRICS_GRID } from '@/components/dashboard/dashboard-styles';

export function ApprovingOfficerDashboard() {
  const { data, loading, error } = useRoleDashboardData(async () => {
    // The whole queue, not page 1: the SLA count must see every waiting request.
    const [pending, statsRes, notifRes] = await Promise.all([
      collectAllPages(async (page, limit) => (await requisitionsApi.list(page, limit, 'pending_supervisor')).data, 100),
      requisitionsApi.stats(),
      notificationsApi.list(),
    ]);
    return {
      pendingApprovals: bySlaDeadline(pending),
      stats: statsRes.data,
      unreadCount: notifRes.data.unreadCount,
    };
  });

  if (loading) return <DashboardSkeleton />;

  const pendingApprovals = data?.pendingApprovals ?? [];
  const pendingTotal = pendingApprovals.length;
  const now = new Date();
  const pastSla = pendingApprovals.filter((req) => isPastSla(req, now)).length;
  const stats = data?.stats ?? null;
  const unreadCount = data?.unreadCount ?? 0;
  const failed = Boolean(error);

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <RoleDashboardHeader
        eyebrow={roleDisplayLabels[ProposedUserRole.APPROVING_OFFICER]}
        actions={[
          { href: '/approving-officer/approvals', label: 'Open approval queue', icon: ListChecks, primary: true },
          { href: '/approving-officer/approval-history', label: 'Approval history', icon: History },
          { href: '/approving-officer/requisitions', label: 'My requisitions', icon: ClipboardList },
        ]}
      />
      <DashboardError message={error} />
      {pastSla > 0 && (
        <Notice tone="red" icon={<AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}>
          {pastSla} {pastSla === 1 ? 'requisition is' : 'requisitions are'} past the approval SLA.{' '}
          <Link href="/approving-officer/approvals" className="underline underline-offset-2">Review them in the approval queue</Link>
        </Notice>
      )}

      <section aria-label="Dashboard totals" className={DASHBOARD_METRICS_GRID}>
        <MetricCard className={DASHBOARD_CARD} icon={ClipboardCheck} tone="amber" iconClassName="bg-amber-100 text-amber-800" label="Pending my approval" value={failed ? '—' : pendingTotal} href="/approving-officer/approvals" decoration={<MetricWave tone="amber" value={failed ? null : pendingTotal} />} />
        <MetricCard className={DASHBOARD_CARD} icon={ClipboardList} tone="blue" iconClassName="bg-blue-100 text-blue-700" label="My own requisitions" value={failed ? '—' : stats?.total ?? 0} href="/approving-officer/requisitions" decoration={<MetricWave tone="blue" value={failed ? null : stats?.total ?? 0} />} />
        <MetricCard className={DASHBOARD_CARD} icon={History} tone="blue" iconClassName="bg-indigo-100 text-indigo-700" label="My requests in progress" value={failed ? '—' : stats ? stats.pending + stats.onHold : 0} href="/approving-officer/requisitions" decoration={<MetricWave tone="indigo" value={failed || !stats ? null : stats.pending + stats.onHold} />} />
        <MetricCard className={DASHBOARD_CARD} icon={Bell} tone="green" iconClassName="bg-emerald-100 text-emerald-800" label="Unread updates" value={failed ? '—' : unreadCount} href="/approving-officer/notifications" decoration={<MetricWave tone="emerald" value={failed ? null : unreadCount} />} />
      </section>

      <RequisitionListSection
        title="Awaiting my approval"
        detail="Oldest deadline first. Approve or reject each request from the queue"
        items={pendingApprovals}
        total={pendingTotal}
        href="/approving-officer/approvals"
        emptyText="Nothing awaiting your approval right now."
      />
    </div>
  );
}
