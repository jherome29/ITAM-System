'use client';

import { ProposedUserRole, roleDisplayLabels } from '@/lib/roles/proposed-roles';
import Link from 'next/link';
import { formatDate } from '@/lib/dates';
import {
  Archive, ArrowRight, Boxes, Building2, CheckCircle2, ClipboardList, Laptop, ListChecks, Package, PieChart, ScanLine, Wrench,
} from 'lucide-react';
import { assetsApi } from '@/lib/api/assets';
import { requisitionsApi } from '@/lib/api/requisitions';
import { notificationsApi } from '@/lib/api/notifications';
import { MetricCard } from '@/components/ui/MetricCard';
import { Panel } from '@/components/ui/Panel';
import { EmptyMessage } from '@/components/ui/EmptyRow';
import { DashboardSkeleton } from '@/components/states/DashboardSkeleton';
import { DASHBOARD_ACTION, DASHBOARD_CARD, DASHBOARD_PANEL_HEADER } from '@/components/dashboard/dashboard-styles';
import {
  DashboardError, NotificationsCard, RoleDashboardHeader, useRoleDashboardData,
} from '@/components/dashboard/RoleDashboardShell';

const basePath = '/asset-custodian';
const queuePath = `${basePath}/fulfillment`;
const queuePreviewSize = 5;
const numberFormat = new Intl.NumberFormat('en-PH');

const inventoryCategories = [
  { type: 'ICT', label: 'IT Assets', path: 'it-inventory', icon: Laptop, color: 'bg-blue-600' },
  { type: 'Fixed', label: 'Fixed Assets', path: 'fixed-assets', icon: Building2, color: 'bg-indigo-500' },
  { type: 'Supplies', label: 'Supplies', path: 'supplies', icon: Package, color: 'bg-teal-600' },
] as const;

export function ItAssetCustodianDashboard() {
  const { data, loading, error } = useRoleDashboardData(async () => {
    const [statsRes, reqRes, notifRes] = await Promise.all([
      assetsApi.stats(),
      requisitionsApi.list(1, queuePreviewSize, 'pending_fulfillment'),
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

  const inventoryByType = data?.stats.inventoryByType;
  const inventoryTotal = inventoryByType && Object.values(inventoryByType).reduce((sum, count) => sum + count, 0);
  // Five figures share the row, so the cards carry no wave: next to it the labels had
  // no room left and broke one letter per line.
  const metrics: Array<{ label: string; value: number | undefined; icon: typeof Boxes; iconClassName: string; href: string }> = [
    { label: 'Inventory records', value: inventoryTotal, icon: Boxes, iconClassName: 'bg-blue-100 text-blue-700', href: `${basePath}/assets` },
    { label: 'Available', value: data?.stats.available, icon: CheckCircle2, iconClassName: 'bg-emerald-100 text-emerald-800', href: `${basePath}/assets` },
    { label: 'Awaiting fulfillment', value: data?.pendingTotal, icon: ClipboardList, iconClassName: 'bg-amber-100 text-amber-800', href: queuePath },
    { label: 'Under repair', value: data?.stats.underRepair, icon: Wrench, iconClassName: 'bg-rose-100 text-rose-700', href: `${basePath}/maintenance` },
    { label: 'Disposed assets', value: data?.stats.disposed, icon: Archive, iconClassName: 'bg-slate-100 text-slate-700', href: `${basePath}/disposed-assets` },
  ];

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <RoleDashboardHeader
        eyebrow={roleDisplayLabels[ProposedUserRole.ASSET_CUSTODIAN]}
        detail="Fulfill approved requests, track custody, and keep the inventory accurate."
        actions={[
          { href: queuePath, label: 'Open fulfillment', icon: ListChecks, primary: true },
          { href: `${basePath}/qr-scanner`, label: 'Scan asset tag', icon: ScanLine },
          { href: `${basePath}/maintenance`, label: 'Maintenance & repair', icon: Wrench },
        ]}
      />
      <DashboardError message={error} />

      {/* Five cards: a 3- or 4-column grid left an empty slot, so they wrap and the last row stretches. */}
      <section aria-label="Dashboard totals" className="flex flex-wrap gap-3 *:min-w-52 *:flex-1">
        {metrics.map(({ label, value, icon, iconClassName, href }) => (
          <MetricCard
            key={label}
            className={DASHBOARD_CARD}
            href={href}
            label={label}
            value={value === undefined ? '—' : numberFormat.format(value)}
            icon={icon}
            tone="blue"
            iconClassName={iconClassName}
          />
        ))}
      </section>

      <div className="grid min-w-0 items-start gap-4 @[52rem]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Panel
          title="Fulfillment queue"
          detail="Approved requests awaiting fulfillment"
          icon={ClipboardList}
          className={DASHBOARD_CARD}
          headerClassName={DASHBOARD_PANEL_HEADER}
          action={<Link href={queuePath} className={DASHBOARD_ACTION}>View queue <ArrowRight className="size-4" aria-hidden="true" /></Link>}
        >
          {data?.pendingFulfillment.length ? (
            <ul className="divide-y divide-slate-100">
              {data.pendingFulfillment.map((request) => {
                const item = request.items[0];
                const remainingItems = request.items.length - 1;
                const requiredDate = Date.parse(request.requiredDate);
                return (
                  <li key={request.id}>
                    <Link href={queuePath} className="group flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-4 py-3 transition hover:bg-slate-50 sm:flex-nowrap">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-700">
                          <ClipboardList aria-hidden="true" className="size-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-950 wrap-break-word group-hover:text-blue-700">{item?.itemDescription ?? 'Requisition'}</p>
                          <p className="mt-0.5 text-xs text-slate-600">
                            {request.requestNumber}
                            {item && ` · Qty ${numberFormat.format(item.quantity)}`}
                            {remainingItems > 0 && ` · +${remainingItems} more`}
                          </p>
                        </div>
                      </div>
                      {Number.isFinite(requiredDate) && (
                        <div className="shrink-0 pl-12 text-xs text-slate-600 sm:pl-0 sm:text-right">
                          <span className="sm:block">Required by </span>
                          <time dateTime={request.requiredDate} className="font-semibold text-slate-900">{formatDate(request.requiredDate)}</time>
                        </div>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyMessage>{data ? 'No requests are waiting for fulfillment.' : 'Fulfillment data is unavailable.'}</EmptyMessage>
          )}
          {data && data.pendingTotal > data.pendingFulfillment.length && (
            <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-600">
              Showing {data.pendingFulfillment.length} of {numberFormat.format(data.pendingTotal)} pending requests
            </p>
          )}
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Inventory breakdown" detail="Records by inventory type" icon={PieChart} className={DASHBOARD_CARD} headerClassName={DASHBOARD_PANEL_HEADER}>
            <ul className="flex flex-col gap-1 px-2 py-2">
              {inventoryCategories.map(({ type, label, path, icon: Icon, color }) => {
                const count = inventoryByType ? inventoryByType[type] ?? 0 : undefined;
                const share = count && inventoryTotal ? count / inventoryTotal * 100 : 0;
                return (
                  <li key={type}>
                    <Link href={`${basePath}/${path}`} className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2.5 transition hover:bg-slate-50">
                      <span className="grid size-9 place-items-center rounded-lg bg-slate-100 text-slate-600 group-hover:text-blue-700">
                        <Icon aria-hidden="true" className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap justify-between gap-x-2 text-sm font-semibold text-slate-900">
                          <span>{label}</span>
                          <span className="tabular-nums">{count === undefined ? '—' : numberFormat.format(count)}</span>
                        </div>
                        <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div className={`h-full rounded-full ${color}`} style={{ width: `${share}%` }} />
                        </div>
                      </div>
                      <ArrowRight aria-hidden="true" className="size-4 text-slate-500 group-hover:text-blue-700" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Panel>

          <NotificationsCard count={data?.unreadCount} href={`${basePath}/notifications`} />
        </div>
      </div>
    </div>
  );
}
