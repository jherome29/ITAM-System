'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth/use-auth';
import type { Requisition } from '@/lib/api/requisitions';
import { ArrowRight, Bell, ChevronRight, ClipboardList, Layers3 } from 'lucide-react';
import { Panel } from '@/components/ui/Panel';
import { Notice } from '@/components/ui/Notice';
import { EmptyMessage } from '@/components/ui/EmptyRow';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { SlaBadge } from '@/components/requisitions/SlaBadge';
import { surfaceClass } from '@/components/ui/controls';
import { formatDate, requisitionStatusLabel } from '@/lib/requisitions/requisition-view';
import { RoleHero, type RoleHeroAction } from './RoleHero';
import { DASHBOARD_ACTION, DASHBOARD_CARD, DASHBOARD_PANEL_HEADER } from './dashboard-styles';

/**
 * Shared shell for the per-role operational dashboards (IT Asset Custodian,
 * Property Custodian, Approving Officer, …). Each of those screens is the same
 * layout — the shared RoleHero banner, a KPI card row, one "awaiting action" list and
 * a notifications card — over a different set of API calls. The pieces that
 * were byte-for-byte identical between them live here once.
 */

/**
 * Runs `load` once on mount with the cancel-guard / error / loading bookkeeping
 * every dashboard repeated inline. `load` is intentionally not a dependency —
 * the fetch is one-shot, matching the original `useEffect(..., [])` behaviour.
 */
export function useRoleDashboardData<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    load()
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError('');
      })
      .catch(() => {
        if (!cancelled) setError('Could not load dashboard data. Please refresh the page.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { data, loading, error };
}

export function RoleDashboardHeader({
  eyebrow,
  detail,
  actions,
}: Readonly<{ eyebrow: string; detail?: string; actions?: RoleHeroAction[] }>) {
  const { user } = useAuth();
  return <RoleHero eyebrow={eyebrow} title={`Good day, ${user?.firstName || 'there'}`} detail={detail} actions={actions} />;
}

export function DashboardError({ message }: Readonly<{ message: string }>) {
  if (!message) return null;
  return (
    <Notice tone="red">{message}</Notice>
  );
}

/** A dashboard's "awaiting action" list: the first few requests, each opening the queue behind it. */
export function RequisitionListSection({
  title,
  detail,
  items,
  total,
  href,
  emptyText,
  className = '',
}: Readonly<{ title: string; detail?: string; items: Requisition[]; total?: number; href: string; emptyText: string; className?: string }>) {
  const shown = items.slice(0, 6);
  const count = total ?? items.length;
  return (
    <Panel
      title={title}
      detail={detail}
      icon={Layers3}
      className={`${DASHBOARD_CARD} ${className}`}
      headerClassName={DASHBOARD_PANEL_HEADER}
      action={<Link href={href} className={DASHBOARD_ACTION}>View all <ArrowRight className="size-4" aria-hidden="true" /></Link>}
    >
      {shown.length === 0 ? (
        <EmptyMessage>{emptyText}</EmptyMessage>
      ) : (
        <div className="divide-y divide-slate-100">
          {shown.map((req) => {
            const primaryItem = req.items[0]?.itemDescription ?? 'Requisition';
            const extraItems = req.items.length > 1 ? ` +${req.items.length - 1} more` : '';
            return (
              <Link
                key={req.id}
                href={href}
                className="group flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 transition hover:bg-slate-50"
              >
                <span className="grid size-9 flex-none place-items-center rounded-lg bg-blue-50 text-blue-700">
                  <ClipboardList className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1 basis-32">
                  <p className="text-sm font-semibold text-slate-950 group-hover:text-blue-700">{primaryItem}{extraItems}</p>
                  <p className="mt-1 text-xs text-slate-500">{req.requestNumber} · Needed {formatDate(req.requiredDate)}</p>
                </div>
                <div className="flex items-center gap-2 pl-[52px] sm:pl-0">
                  <StatusBadge status={req.status} label={requisitionStatusLabel(req.status)} />
                  <SlaBadge request={req} />
                  <ChevronRight aria-hidden="true" className="size-4 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-blue-600" />
                </div>
              </Link>
            );
          })}
        </div>
      )}
      {count > shown.length && shown.length > 0 && (
        <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-600">Showing {shown.length} of {count}</p>
      )}
    </Panel>
  );
}

/** The notifications line at the foot of a dashboard, as a card that opens the inbox. */
export function NotificationsCard({ count, href }: Readonly<{ count: number | undefined; href: string }>) {
  return (
    <Link href={href} className={`group flex items-center gap-3 px-4 py-4 transition hover:border-blue-300 ${surfaceClass} ${DASHBOARD_CARD}`}>
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-800">
        <Bell aria-hidden="true" className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-slate-950">Notifications</span>
        {count !== undefined && (
          <span className="text-xs text-slate-600">{count ? `${count} unread` : 'You’re all caught up'}</span>
        )}
      </span>
      <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-slate-500 group-hover:text-blue-700" />
    </Link>
  );
}
