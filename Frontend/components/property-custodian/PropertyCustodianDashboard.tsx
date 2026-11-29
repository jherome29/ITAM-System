'use client';

import { Archive, Boxes, CheckCircle2, ClipboardList, ListChecks } from 'lucide-react';
import { assetsApi } from '@/lib/api/assets';
import { requisitionsApi } from '@/lib/api/requisitions';
import { notificationsApi } from '@/lib/api/notifications';
import { DashboardSkeleton } from '@/components/states/DashboardSkeleton';
import {
  DashboardError,
  NotificationsCard,
  RequisitionListSection,
  RoleDashboardHeader,
  useRoleDashboardData,
} from '@/components/dashboard/RoleDashboardShell';
import { MetricCard } from '@/components/ui/MetricCard';
import { DASHBOARD_CARD, DASHBOARD_METRICS_GRID } from '@/components/dashboard/dashboard-styles';

export function PropertyCustodianDashboard() {
  const { data, loading, error } = useRoleDashboardData(async () => {
    const [statsRes, reqRes, notifRes] = await Promise.all([
      assetsApi.stats(),
      requisitionsApi.list(1, 15, 'pending_fulfillment'),
      notificationsApi.list(),
    ]);
    return {
      stats: statsRes.data,
      pendingFulfillment: reqRes.data.data,
      pendingTotal: reqRes.data.total,
      unreadCount: notifRes.data.unreadCount,
    };
  });

  if (loading) return <DashboardSkeleton />;

  const stats = data?.stats ?? null;
  const pendingFulfillment = data?.pendingFulfillment ?? [];
  const pendingTotal = data?.pendingTotal ?? 0;
  const unreadCount = data?.unreadCount ?? 0;

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <RoleDashboardHeader
        eyebrow="Property Custodian"
        actions={[
          { href: '/property-custodian/fulfillment', label: 'Open fulfillment', icon: ListChecks, primary: true },
          { href: '/property-custodian/disposal', label: 'Disposal', icon: Archive },
        ]}
      />
      <DashboardError message={error} />

      <section aria-label="Dashboard totals" className={DASHBOARD_METRICS_GRID}>
        <MetricCard className={DASHBOARD_CARD} icon={Boxes} tone="blue" label="Total assets (Fixed + Supplies)" value={stats?.total ?? 0} />
        <MetricCard className={DASHBOARD_CARD} icon={CheckCircle2} tone="green" label="Available" value={stats?.available ?? 0} />
        <MetricCard className={DASHBOARD_CARD} icon={ClipboardList} tone="amber" label="Pending fulfillment" value={pendingTotal} href="/property-custodian/fulfillment" />
        <MetricCard className={DASHBOARD_CARD} icon={Archive} tone="red" label="Flagged for disposal" value={stats?.flaggedForDisposal ?? 0} href="/property-custodian/disposal" />
      </section>

      <RequisitionListSection
        title="Awaiting fulfillment"
        items={pendingFulfillment}
        total={pendingTotal}
        href="/property-custodian/fulfillment"
        emptyText="Nothing awaiting fulfillment right now."
      />

      <NotificationsCard count={unreadCount} href="/property-custodian/notifications" />
    </div>
  );
}
