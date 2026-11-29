'use client';

import { ProposedUserRole, roleDisplayLabels } from '@/lib/roles/proposed-roles';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  CalendarClock,
  Check,
  ChevronRight,
  ClipboardList,
  ClipboardCheck,
  FileWarning,
  Inbox,
  Laptop,
  Layers3,
  MapPin,
  PackageCheck,
  Plus,
  Search,
  Undo2,
  Zap,
} from 'lucide-react';
import { DashboardSkeleton } from '@/components/states/DashboardSkeleton';
import { useAuth } from '@/lib/auth/use-auth';
import { requisitionsApi, type Requisition, type RequisitionStats } from '@/lib/api/requisitions';
import { notificationsApi } from '@/lib/api/notifications';
import { assetsApi, type MyAsset } from '@/lib/api/assets';
import { localToday } from '@/lib/dates';
import { formatDate, requisitionStatusLabel } from '@/lib/requisitions/requisition-view';
import { Chip } from '@/components/ui/Chip';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { SlaBadge } from '@/components/requisitions/SlaBadge';
import { MetricCard } from '@/components/ui/MetricCard';
import { Panel } from '@/components/ui/Panel';
import { toneStyles } from '@/components/ui/tones';
import { Notice } from '@/components/ui/Notice';
import { EmptyMessage } from '@/components/ui/EmptyRow';
import { humanize } from '@/lib/text';
import { RoleHero } from '@/components/dashboard/RoleHero';
import { MetricWave } from '@/components/dashboard/MetricWave';
import { DASHBOARD_ACTION, DASHBOARD_CARD, DASHBOARD_METRICS_GRID, DASHBOARD_PANEL_HEADER } from '@/components/dashboard/dashboard-styles';

/** A loaned item due back within this many days shows under "Needs your attention". */
const DUE_SOON_DAYS = 7;

function addDays(isoDay: string, days: number): string {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Issued items with a return date that is past or within DUE_SOON_DAYS. */
function dueBack(assets: MyAsset[], today: string): MyAsset[] {
  const horizon = addDays(today, DUE_SOON_DAYS);
  return assets
    .filter((a) => a.status === 'issued' && a.expectedReturnDate && a.expectedReturnDate.slice(0, 10) <= horizon)
    .sort((a, b) => String(a.expectedReturnDate).localeCompare(String(b.expectedReturnDate)));
}

// Statuses that mean a request is still moving — mirrors RequisitionStatus in
// packages/shared/src/enums minus the terminal FULFILLED/REJECTED/CANCELLED states.
const ACTIVE_STATUSES = new Set(['pending_supervisor', 'pending_fulfillment', 'on_hold']);

export function EmployeeDashboard() {
  const { user } = useAuth();
  const [requests, setRequests] = useState<Requisition[]>([]);
  const [stats, setStats] = useState<RequisitionStats | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [assets, setAssets] = useState<MyAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.all([requisitionsApi.mine(), requisitionsApi.stats(), notificationsApi.list(), assetsApi.mine()])
      .then(([requisitionsRes, statsRes, notificationsRes, assetsRes]) => {
        if (cancelled) return;
        setRequests(requisitionsRes.data.data);
        setStats(statsRes.data);
        setUnreadCount(notificationsRes.data.unreadCount);
        setAssets(assetsRes.data);
        setError('');
      })
      .catch(() => {
        if (!cancelled) setError('Could not load your dashboard data. Please try again.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const today = localToday();
  const returnsDue = dueBack(assets, today);
  const activeRequests = requests.filter((request) => ACTIVE_STATUSES.has(request.status));
  const rejectedRequests = requests.filter((request) => request.status === 'rejected');
  const activeRequestCount = stats ? stats.pending + stats.onHold : activeRequests.length;
  const attentionCount = returnsDue.length + rejectedRequests.length;

  if (loading) return <DashboardSkeleton />;

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <RoleHero
        eyebrow={roleDisplayLabels[ProposedUserRole.EMPLOYEE]}
        title={`Good day, ${user?.firstName || 'there'}`}
        detail="Manage assets, requisitions, and returns all in one place."
        actions={[
          { href: '/employee/requisitions/new', label: 'New requisition', icon: Plus, primary: true },
          { href: '/employee/catalogue', label: 'Browse catalogue', icon: Search },
          { href: '/employee/returns-incidents', label: 'File return or incident', icon: Undo2 },
        ]}
      />

      {error && (
        <Notice tone="red">{error}</Notice>
      )}

      <section aria-label="Dashboard totals" className={DASHBOARD_METRICS_GRID}>
        <MetricCard
          className={DASHBOARD_CARD}
          href="/employee/assigned-assets"
          label="Assigned assets"
          value={error ? '—' : assets.length}
          icon={PackageCheck}
          tone="blue"
          iconClassName="bg-blue-100 text-blue-700"
          decoration={<MetricWave tone="blue" value={error ? null : assets.length} />}
        />
        <MetricCard
          className={DASHBOARD_CARD}
          href="/employee/requisitions"
          label="Active requests"
          value={error ? '—' : activeRequestCount}
          icon={ClipboardCheck}
          tone="blue"
          iconClassName="bg-indigo-100 text-indigo-700"
          decoration={<MetricWave tone="indigo" value={error ? null : activeRequestCount} />}
        />
        <MetricCard
          className={DASHBOARD_CARD}
          href="/employee/assigned-assets"
          label="Returns due"
          value={error ? '—' : returnsDue.length}
          icon={Undo2}
          tone="orange"
          iconClassName="bg-orange-100 text-orange-700"
          decoration={<MetricWave tone="orange" value={error ? null : returnsDue.length} />}
        />
        <MetricCard
          className={DASHBOARD_CARD}
          href="/employee/notifications"
          label="Unread updates"
          value={error ? '—' : unreadCount}
          icon={Bell}
          tone="green"
          iconClassName="bg-emerald-100 text-emerald-800"
          decoration={<MetricWave tone="emerald" value={error ? null : unreadCount} />}
        />
      </section>

      {!error && (
        <div className="grid min-w-0 items-start gap-4 @[52rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] @[52rem]:grid-rows-[auto_1fr]">
          <Panel
            title="Needs your attention"
            icon={Zap}
            badge={attentionCount > 0 ? <Chip tone="amber">{attentionCount} {attentionCount === 1 ? 'item' : 'items'}</Chip> : undefined}
            className={`${DASHBOARD_CARD} @[52rem]:col-start-2 @[52rem]:row-start-1`}
            headerClassName={DASHBOARD_PANEL_HEADER}
          >
            {attentionCount === 0 ? (
              <div className="mx-4 my-3 flex min-h-11 items-center justify-center gap-2.5 rounded-lg bg-linear-to-br from-emerald-50 to-emerald-100/70 px-3 text-sm font-semibold text-emerald-900">
                <Check className="size-5 rounded-full bg-emerald-200 p-0.5 text-emerald-800" aria-hidden="true" />
                You’re all caught up.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {returnsDue.map((asset) => {
                  const due = String(asset.expectedReturnDate).slice(0, 10);
                  const overdue = due < today;
                  return (
                    <AttentionRow
                      key={`return-${asset.id}`}
                      icon={Undo2}
                      title={`${overdue ? 'Overdue: return' : 'Return'} ${asset.itemDescription}`}
                      detail={overdue ? `It was due back on ${formatDate(due)}. Return it to the custodian or file a return request.` : `Due back on ${formatDate(due)}.`}
                      meta={asset.propertyNumber || asset.serialNumber || ''}
                      href={`/employee/returns-incidents?returnAsset=${encodeURIComponent(asset.id)}`}
                      action="File a return"
                      tone={overdue ? 'red' : 'amber'}
                    />
                  );
                })}
                {rejectedRequests.map((request) => (
                  <AttentionRow
                    key={request.id}
                    icon={FileWarning}
                    title={`${request.items[0]?.itemDescription ?? 'Requisition'} was rejected`}
                    detail={request.supervisorComments ?? 'Reviewed by your supervisor. See request details for more information.'}
                    meta={request.requestNumber}
                    href={`/employee/requisitions/${request.id}`}
                    action="View details"
                    tone="red"
                  />
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Active requests" icon={Layers3} detail="Track requests through approval and fulfillment"
            className={`${DASHBOARD_CARD} @[52rem]:col-start-1 @[52rem]:row-span-2 @[52rem]:row-start-1`}
            headerClassName={DASHBOARD_PANEL_HEADER}
            action={<Link href="/employee/requisitions" className={DASHBOARD_ACTION}>View all <ArrowRight className="size-4" aria-hidden="true" /></Link>}
          >
            {activeRequests.length === 0 ? (
              <div className="flex min-h-48 flex-col items-center justify-center gap-4 px-4 py-7 text-center text-sm text-slate-600">
                <div aria-hidden="true" className="flex flex-col items-center gap-1.5">
                  <span className="flex h-3 items-end gap-2.5 text-blue-500">
                    <span className="h-2.5 w-0.5 -rotate-35 rounded-full bg-current" />
                    <span className="h-3 w-0.5 rounded-full bg-current" />
                    <span className="h-2.5 w-0.5 rotate-35 rounded-full bg-current" />
                  </span>
                  <span className="grid h-14 w-[4.75rem] place-items-center rounded-lg border border-blue-200 bg-linear-to-b from-blue-50 to-blue-200 text-blue-600 shadow-md shadow-blue-700/20">
                    <Inbox className="size-9" strokeWidth={1.6} />
                  </span>
                </div>
                <p>{activeRequestCount > 0
                    ? 'Open My Requisitions to see your requests in progress.'
                    : 'You have no requisitions in progress.'}</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {activeRequests.slice(0, 6).map((request) => {
                  const primaryItem = request.items[0]?.itemDescription ?? 'Requisition';
                  const extraItems = request.items.length > 1 ? ` +${request.items.length - 1} more` : '';
                  return (
                    <Link key={request.id} href={`/employee/requisitions/${request.id}`} className="group flex min-h-20 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 transition hover:bg-slate-50">
                      <span className="grid size-9 flex-none place-items-center rounded-lg bg-blue-50 text-blue-700">
                        <ClipboardList className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1 basis-32">
                        <p className="text-sm font-semibold text-slate-950 group-hover:text-blue-700">{primaryItem}{extraItems}</p>
                        <p className="mt-1 text-xs text-slate-500">{request.requestNumber} · Needed {formatDate(request.requiredDate)}</p>
                      </div>
                      <div className="flex items-center gap-2 pl-[52px] sm:pl-0">
                        <StatusBadge status={request.status} label={requisitionStatusLabel(request.status)} />
                        <SlaBadge request={request} />
                        <ChevronRight aria-hidden="true" className="size-4 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-blue-600" />
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
            {activeRequestCount > Math.min(activeRequests.length, 6) && activeRequests.length > 0 && (
              <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-600">Showing {Math.min(activeRequests.length, 6)} of {activeRequestCount} active requests</p>
            )}
          </Panel>

          <Panel title="My assigned assets" icon={PackageCheck} className={`${DASHBOARD_CARD} @[52rem]:col-start-2 @[52rem]:row-start-2`}
            headerClassName={DASHBOARD_PANEL_HEADER}
            action={<Link href="/employee/assigned-assets" className={DASHBOARD_ACTION}>View assets <ArrowRight className="size-4" aria-hidden="true" /></Link>}
          >
            {assets.length === 0 ? (
              <EmptyMessage>No property is assigned to you.</EmptyMessage>
            ) : (
              <div className="divide-y divide-slate-100">
                {assets.slice(0, 4).map((asset) => {
                  const location = asset.officeLocation || asset.officeOrSection;
                  return (
                    <Link href="/employee/assigned-assets" key={asset.id} className="group flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-slate-50">
                      <span className="grid size-9 flex-none place-items-center rounded-lg bg-blue-50 text-blue-900 group-hover:bg-blue-100"><Laptop className="size-4" aria-hidden="true" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-slate-950" title={asset.itemDescription}>{asset.itemDescription}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span>{[asset.propertyNumber || asset.serialNumber, humanize(asset.condition)].filter(Boolean).join(' · ')}</span>
                          {asset.repair ? (
                            <span className="inline-flex items-center gap-1"><CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />Expected back {formatDate(asset.repair.dueDate)}</span>
                          ) : location ? (
                            <span className="inline-flex items-center gap-1"><MapPin className="size-3.5 shrink-0" aria-hidden="true" />{location}</span>
                          ) : null}
                        </div>
                      </div>
                      <StatusBadge status={asset.status} />
                    </Link>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}


function AttentionRow({ icon: Icon, title, detail, meta, href, action, tone }: Readonly<{ icon: LucideIcon; title: string; detail: string; meta: string; href: string; action: string; tone: 'amber' | 'red' }>) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 px-4 py-3.5">
      <span className={`grid size-9 place-items-center rounded-lg ring-1 ${toneStyles[tone]}`}>
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-950">{title}</p>
        {meta && <p className="mt-0.5 text-xs text-slate-500">{meta}</p>}
        <p className="mt-1 text-sm leading-5 text-slate-600">{detail}</p>
        <Link href={href} className="mt-2 inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline">
          {action} <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </li>
  );
}
