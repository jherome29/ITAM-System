'use client';

import { useEffect, useState } from 'react';
import { Bell, CalendarOff, ClipboardCheck, ClipboardList, History, ListChecks } from 'lucide-react';
import { requisitionsApi } from '@/lib/api/requisitions';
import { notificationsApi } from '@/lib/api/notifications';
import { usersApi } from '@/lib/api/users';
import { useAuth } from '@/lib/auth/use-auth';
import { buildAvailabilityPayload } from '@/lib/users/availability';
import { PrimaryButton } from '@/components/admin/AdminUi';
import { Panel } from '@/components/ui/Panel';
import { DateField } from '@/components/ui/DateField';
import { Field } from '@/components/ui/Field';
import { DashboardSkeleton } from '@/components/states/DashboardSkeleton';
import {
  DashboardError,
  RequisitionListSection,
  RoleDashboardHeader,
  useRoleDashboardData,
} from '@/components/dashboard/RoleDashboardShell';
import { MetricCard } from '@/components/ui/MetricCard';
import { MetricWave } from '@/components/dashboard/MetricWave';
import { DASHBOARD_CARD, DASHBOARD_METRICS_GRID, DASHBOARD_PANEL_HEADER } from '@/components/dashboard/dashboard-styles';

// Self-service away toggle for an approving officer. When marked unavailable,
// the SLA-breach reassignment (backend) routes new approvals to their alternate.
// Reads the current state from the authenticated profile.
function MyAvailabilityCard({ className = '' }: Readonly<{ className?: string }>) {
  const { user } = useAuth();
  const [unavailable, setUnavailable] = useState<boolean>(Boolean(user?.unavailable));
  const [until, setUntil] = useState<string>(user?.unavailableUntil ? String(user.unavailableUntil).slice(0, 10) : '');
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // On a hard reload / direct nav this card can mount before useAuth() has the
  // profile (its loading is independent of the dashboard's). The useState
  // initializers above would then latch stale defaults (available / no date),
  // and a Save would PATCH the officer back to available. Re-seed once the
  // profile resolves. Depend on the primitive fields so context re-renders that
  // don't change them don't clobber in-progress edits.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deriving local form state from the auth profile once it loads; deps are the primitive fields being synced
    setUnavailable(Boolean(user?.unavailable));
    setUntil(user?.unavailableUntil ? String(user.unavailableUntil).slice(0, 10) : '');
  }, [user?.unavailable, user?.unavailableUntil]);

  async function save() {
    setSaving(true); setNote(null);
    try {
      await usersApi.setMyAvailability(buildAvailabilityPayload({ unavailable, until }));
      setNote(unavailable ? 'Marked unavailable — new requisitions route to your alternate.' : 'Marked available.');
    } catch {
      setNote('Could not update availability.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="My availability" icon={CalendarOff} detail="Route new approvals to your alternate while you are away" className={`${DASHBOARD_CARD} ${className}`} headerClassName={DASHBOARD_PANEL_HEADER}>
      <div className="space-y-4 p-4">
      <label className="flex items-center gap-3 text-sm text-slate-800">
        <input type="checkbox" className="h-5 w-5 accent-blue-700" checked={unavailable} onChange={(e) => setUnavailable(e.target.checked)} />
        <span>I&apos;m unavailable — route my approvals to my alternate</span>
      </label>
      <div className="max-w-xs">
        <Field label="Until (optional)">
          <DateField value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <PrimaryButton onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save availability'}</PrimaryButton>
        {note && <p className="text-sm text-slate-600" role="status">{note}</p>}
      </div>
      </div>
    </Panel>
  );
}

export function ApprovingOfficerDashboard() {
  const { data, loading, error } = useRoleDashboardData(async () => {
    const [pendingRes, statsRes, notifRes] = await Promise.all([
      requisitionsApi.list(1, 15, 'pending_supervisor'),
      requisitionsApi.stats(),
      notificationsApi.list(),
    ]);
    return {
      pendingApprovals: pendingRes.data.data,
      pendingTotal: pendingRes.data.total,
      stats: statsRes.data,
      unreadCount: notifRes.data.unreadCount,
    };
  });

  if (loading) return <DashboardSkeleton />;

  const pendingApprovals = data?.pendingApprovals ?? [];
  const pendingTotal = data?.pendingTotal ?? 0;
  const stats = data?.stats ?? null;
  const unreadCount = data?.unreadCount ?? 0;
  const failed = Boolean(error);

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <RoleDashboardHeader
        eyebrow="Approving Officer"
        detail="Review requisitions from your section and keep approvals within the 24-hour SLA."
        actions={[
          { href: '/approving-officer/approvals', label: 'Open approval queue', icon: ListChecks, primary: true },
          { href: '/approving-officer/approval-history', label: 'Approval history', icon: History },
          { href: '/approving-officer/requisitions', label: 'My requisitions', icon: ClipboardList },
        ]}
      />
      <DashboardError message={error} />

      <section aria-label="Dashboard totals" className={DASHBOARD_METRICS_GRID}>
        <MetricCard className={DASHBOARD_CARD} icon={ClipboardCheck} tone="amber" iconClassName="bg-amber-100 text-amber-800" label="Pending my approval" value={failed ? '—' : pendingTotal} href="/approving-officer/approvals" decoration={<MetricWave tone="amber" value={failed ? null : pendingTotal} />} />
        <MetricCard className={DASHBOARD_CARD} icon={ClipboardList} tone="blue" iconClassName="bg-blue-100 text-blue-700" label="My own requisitions" value={failed ? '—' : stats?.total ?? 0} href="/approving-officer/requisitions" decoration={<MetricWave tone="blue" value={failed ? null : stats?.total ?? 0} />} />
        <MetricCard className={DASHBOARD_CARD} icon={History} tone="blue" iconClassName="bg-indigo-100 text-indigo-700" label="My requests in progress" value={failed ? '—' : stats ? stats.pending + stats.onHold : 0} href="/approving-officer/requisitions" decoration={<MetricWave tone="indigo" value={failed || !stats ? null : stats.pending + stats.onHold} />} />
        <MetricCard className={DASHBOARD_CARD} icon={Bell} tone="green" iconClassName="bg-emerald-100 text-emerald-800" label="Unread updates" value={failed ? '—' : unreadCount} href="/approving-officer/notifications" decoration={<MetricWave tone="emerald" value={failed ? null : unreadCount} />} />
      </section>

      <div className="grid min-w-0 items-start gap-4 @[52rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <RequisitionListSection
          title="Awaiting my approval"
          detail="Approve or reject each request from the queue"
          items={pendingApprovals}
          total={pendingTotal}
          href="/approving-officer/approvals"
          emptyText="Nothing awaiting your approval right now."
        />
        <MyAvailabilityCard />
      </div>
    </div>
  );
}
