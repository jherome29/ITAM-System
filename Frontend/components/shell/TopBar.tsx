'use client';

import { Bell, CalendarDays, Menu } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Breadcrumbs } from './Breadcrumbs';
import { ProposedUserRole } from '@/lib/roles/proposed-roles';
import { roleNavigation } from '@/lib/roles/role-navigation';
import { NOTIFICATIONS_CHANGED_EVENT, notificationsApi, type Notification } from '@/lib/api/notifications';
import { notificationTarget, workspaceBasePath } from '@/lib/notifications/notification-target';
import { formatDate, formatMonthDay } from '@/lib/dates';
import { Chip } from '@/components/ui/Chip';
import { EmptyMessage } from '@/components/ui/EmptyRow';
import { useAuth } from '@/lib/auth/use-auth';
import { EmployeeDashboardSearch } from '@/components/employee/EmployeeDashboardSearch';

// Turns a backend notification into the "ASSETS - TODAY" caption the dropdown shows.
// Prefer the related record type; fall back to the alert type (e.g. "LOW STOCK").
function captionFor(n: Notification): string {
  const label = (n.relatedRecordType ?? n.alertType).replace(/_/g, ' ').toUpperCase();
  const created = new Date(n.createdAt);
  const now = new Date();
  const sameDay =
    created.getFullYear() === now.getFullYear() &&
    created.getMonth() === now.getMonth() &&
    created.getDate() === now.getDate();
  const when = sameDay
    ? 'TODAY'
    : formatMonthDay(n.createdAt).toUpperCase();
  return `${label} - ${when}`;
}

export function TopBar({ role, onMenuClick, dashboardSearch = false, onUnreadCountChange }: Readonly<{
  role: ProposedUserRole;
  onMenuClick: () => void;
  dashboardSearch?: boolean;
  onUnreadCountChange?: (count: number) => void;
}>) {
  const { user } = useAuth();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const date = formatDate(new Date().toISOString());
  const notificationHref =
    roleNavigation[role].find((item) => item.label === 'Notifications')?.href ??
    roleNavigation[role].find((item) => item.label.includes('Audit'))?.href ??
    roleNavigation[role][0].href;

  // Live unread feed for the header bell. Silent on failure — this is a peek,
  // the full page (notificationHref) owns loading/error states.
  const loadNotifications = useCallback(() => {
    notificationsApi
      .list()
      .then((r) => {
        setNotifications(r.data.notifications);
        setUnreadCount(r.data.unreadCount);
      })
      .catch(() => {
        setNotifications([]);
        setUnreadCount(0);
      });
  }, []);

  useEffect(() => {
    loadNotifications();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, loadNotifications);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, loadNotifications);
  }, [loadNotifications]);
  useEffect(() => {
    onUnreadCountChange?.(unreadCount);
  }, [onUnreadCountChange, unreadCount]);

  const importantNotifications = notifications.filter((item) => !item.isRead).slice(0, 3);
  const basePath = workspaceBasePath(roleNavigation[role][0].href);

  // Clicking an alert opens the record it is about, so it counts as read. The
  // PATCH is fire-and-forget — navigation must not wait on it.
  const openNotification = (item: Notification) => {
    setNotificationsOpen(false);
    setNotifications((current) => current.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
    setUnreadCount((count) => Math.max(0, count - 1));
    notificationsApi.markRead(item.id).catch(() => {});
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200/80 bg-white/95 px-4 backdrop-blur md:px-7">
      <div className="flex min-w-0 items-center gap-4">
        <button
          type="button"
          onClick={onMenuClick}
          className="rounded-md p-2 text-slate-500 hover:bg-slate-100 lg:hidden"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="hidden md:block">
          <Breadcrumbs />
        </div>
      </div>
      <div className="flex items-center gap-2">
        {dashboardSearch && <EmployeeDashboardSearch />}
        <span className="hidden h-11 items-center gap-2 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-600 sm:flex">
          <CalendarDays className="h-5 w-5" />
          {date}
        </span>
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setNotificationsOpen((value) => {
                const next = !value;
                if (next) loadNotifications();
                return next;
              });
            }}
            className="relative grid h-11 w-11 place-items-center rounded-md text-slate-500 hover:bg-slate-100"
            aria-label="Open important notifications"
            aria-expanded={notificationsOpen}
          >
            <Bell className="h-6 w-6" />
            {unreadCount > 0 && (
              <span className="absolute right-1 top-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-xs font-bold leading-none text-white ring-2 ring-white">
                {unreadCount}
              </span>
            )}
          </button>
          {notificationsOpen && (
            <div className="absolute right-0 top-12 z-50 w-[min(24rem,calc(100vw-5rem))] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <p className="text-sm font-bold text-slate-950">Important Notifications</p>
                  <p className="text-xs text-slate-500">Unread items only</p>
                </div>
                <Chip tone="red">{unreadCount}</Chip>
              </div>
              <div className="max-h-72 overflow-y-auto">
                {importantNotifications.length === 0 ? (
                  <EmptyMessage>No important notifications.</EmptyMessage>
                ) : (
                  importantNotifications.map((item) => (
                    <Link
                      key={item.id}
                      href={notificationTarget(basePath, item, { openDetails: false }) ?? notificationHref}
                      onClick={() => openNotification(item)}
                      className="block border-b border-slate-100 px-4 py-3 hover:bg-slate-50"
                    >
                      <div className="flex items-start gap-3">
                        <span className="mt-1 h-2 w-2 flex-none rounded-full bg-red-500" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">{item.title}</p>
                          <p className="mt-1 line-clamp-2 text-xs text-slate-600">{item.message}</p>
                          <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-blue-700">{captionFor(item)}</p>
                        </div>
                      </div>
                    </Link>
                  ))
                )}
              </div>
              <Link
                href={notificationHref}
                onClick={() => setNotificationsOpen(false)}
                className="block bg-slate-50 px-4 py-3 text-center text-sm font-bold text-blue-700 hover:bg-blue-50"
              >
                View all notifications
              </Link>
            </div>
          )}
        </div>
        {user && (
          <span aria-label={`Signed in as ${user.firstName} ${user.lastName}`} className="hidden size-10 shrink-0 place-items-center rounded-full bg-blue-50 text-xs font-bold text-blue-700 sm:grid">
            {user.firstName.charAt(0)}{user.lastName.charAt(0)}
          </span>
        )}
      </div>
    </header>
  );
}
