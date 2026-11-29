'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, RefreshCw, ShieldCheck, UserCheck, Users } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DetailDrawer } from '@/components/ui/DetailDrawer';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { Toast } from '@/components/ui/Toast';
import { usersApi, type CreateUserDto, type UpdateUserDto, type User } from '@/lib/api/users';
import { auditApi, type AuditLog } from '@/lib/api/audit';
import { auditEventLabel, auditRecordText } from '@/lib/audit-label';
import { alternateApproverOptions, buildAvailabilityPayload } from '@/lib/users/availability';
import { ActionMenu, AdminPageHeader, Field, inputClass, MetricCard, Panel, PrimaryButton, SearchToolbar, SecondaryButton, StatusChip, TableWrap, tdClass, thClass } from './AdminUi';
import { formatDateTime } from '@/lib/dates';
import { DateField } from '@/components/ui/DateField';
import { buttonClass } from '@/components/ui/buttons';
import { EmptyRow } from '@/components/ui/EmptyRow';
import { CenteredModal } from '@/components/ui/CenteredModal';
import { labelClass } from '@/components/ui/controls';
import { Notice } from '@/components/ui/Notice';
import { roleLabel } from '@/lib/assets/asset-history';
import { backendRoleLabel } from '@/lib/roles/role-label';
import { Pager } from '@/components/ui/Pager';
import { collectAllPages } from '@/lib/api/collect-pages';
import { usePaged } from '@/lib/use-paged';

// The directory is paged by the server (search and role filter run there too), so 362 accounts
// are one click apart instead of the first 50 being all there is.
const USERS_PAGE_SIZE = 50;

type IdentitySlug = 'users' | 'roles';

export function AdminIdentityPages({ slug }: Readonly<{ slug: IdentitySlug }>) {
  if (slug === 'users') return <UsersPage />;
  return <RolesPage />;
}

// Real backend UserRole enum values (packages/shared/src/enums/index.ts) — the
// `role` field on CreateUserDto is validated server-side with @IsEnum(UserRole),
// so these values must match exactly (not the frontend-only ProposedUserRole labels).
const USER_ROLE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'employee', label: backendRoleLabel('employee') },
  { value: 'supervisor', label: backendRoleLabel('supervisor') },
  { value: 'asset_custodian', label: backendRoleLabel('asset_custodian') },
  { value: 'system_admin', label: backendRoleLabel('system_admin') },
  { value: 'management', label: backendRoleLabel('management') },
];

const ROLE_FILTER_OPTIONS = [{ value: 'All', label: 'All roles' }, ...USER_ROLE_OPTIONS];

function assignableRole(role: string): string {
  return role === 'it_personnel' || role === 'property_custodian' ? 'asset_custodian' : role;
}

// A lockout is in force only while lockedUntil is set AND still in the future —
// the auth service leaves the stale timestamp in place after it expires.
const isLockedNow = (u: User): boolean =>
  Boolean(u.lockedUntil) && new Date(u.lockedUntil as string).getTime() > Date.now();

function AccountStatusChip({ user }: Readonly<{ user: User }>) {
  if (!user.isActive) return <StatusChip status="Inactive" tone="red" />;
  if (isLockedNow(user)) return <StatusChip status="Locked" tone="red" />;
  return <StatusChip status="Active" tone="green" />;
}

// "What has this account been doing?" — the one drill-down the System Admin
// needs and that GET /v1/audit/user/:userId already served with no UI hanging
// off it. Read-only; mounts fresh per selected account (keyed on user id).
function UserAuditHistory({ userId }: Readonly<{ userId: string }>) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    auditApi
      .byUser(userId, 1, 20)
      .then((res) => {
        if (cancelled) return;
        setLogs(res.data.data);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return (
    <Panel title="Recent activity" detail="Last 20 audit entries performed by this account">
      <div className="divide-y divide-slate-100 px-4">
        {state === 'loading' && <p className="py-6 text-center text-xs text-slate-500">Loading activity…</p>}
        {state === 'error' && <p className="py-6 text-center text-xs text-red-600">Could not load this account&apos;s audit history.</p>}
        {state === 'ready' && logs.length === 0 && (
          <p className="py-6 text-center text-xs text-slate-500">No audit entries recorded for this account.</p>
        )}
        {state === 'ready' &&
          logs.map((log) => (
            <div key={log.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-semibold text-slate-900">{auditEventLabel(log)}</p>
                <span className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(log.timestamp)}</span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {auditRecordText(log)} · {log.ipAddress || 'no-ip'}
              </p>
            </div>
          ))}
      </div>
    </Panel>
  );
}

function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [resetTarget, setResetTarget] = useState<User | null>(null);
  const [signOutTarget, setSignOutTarget] = useState<User | null>(null);
  const [toast, setToast] = useState('');
  // Only the newest request may write the list: typing in the search box fires
  // one per keystroke, and a slow early answer must not replace a later one.
  const latestFetch = useRef(0);

  const fetchUsers = useCallback((q?: string, role?: string, pageNo = 1) => {
    const ticket = ++latestFetch.current;
    usersApi.list(pageNo, USERS_PAGE_SIZE, q, role)
      .then((res) => {
        if (ticket !== latestFetch.current) return;
        setUsers(res.data.data);
        setTotal(res.data.total);
        setPage(pageNo);
      })
      .catch(() => setToast('Could not load users.'))
      .finally(() => {
        if (ticket === latestFetch.current) setLoading(false);
      });
  }, []);

  useEffect(() => { fetchUsers(); }, [fetchUsers]);

  const roleParam = roleFilter === 'All' ? undefined : roleFilter;

  // Lock-outs, sign-ins and other administrators change this list while it is
  // open. It used to be read once on arrival, so a locked account could show as
  // fine until the page was reloaded: re-read it whenever the tab comes back to
  // the front, and on demand.
  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') fetchUsers(search || undefined, roleParam, page);
    };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => document.removeEventListener('visibilitychange', refreshWhenVisible);
  }, [fetchUsers, search, roleParam, page]);

  const handleRefresh = () => {
    setLoading(true);
    fetchUsers(search || undefined, roleParam, page);
  };

  const handlePage = (next: number) => {
    setLoading(true);
    fetchUsers(search || undefined, roleParam, next);
  };

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setLoading(true);
    fetchUsers(value || undefined, roleParam);
  };

  const handleRoleFilterChange = (value: string) => {
    setRoleFilter(value);
    setLoading(true);
    fetchUsers(search || undefined, value === 'All' ? undefined : value);
  };

  const selected = users.find((user) => user.id === selectedId);
  const userName = (user: User) => `${user.firstName} ${user.lastName}`;

  const handleDeactivate = async (id: string, name: string) => {
    try {
      await usersApi.deactivate(id);
      setUsers((current) => current.map((user) => user.id === id ? { ...user, isActive: false } : user));
      setToast(`${name} account deactivated.`);
    } catch {
      setToast(`Could not deactivate ${name}.`);
    }
  };

  const handleReactivate = async (id: string, name: string) => {
    try {
      await usersApi.activate(id);
      fetchUsers(search || undefined, roleParam);
      setToast(`${name} reactivated.`);
    } catch {
      setToast(`Could not reactivate ${name}.`);
    }
  };

  const handleUnlock = async (id: string, name: string) => {
    try {
      await usersApi.unlock(id);
      fetchUsers(search || undefined, roleParam);
      setToast(`${name} unlocked — they can sign in again.`);
    } catch {
      setToast(`Could not unlock ${name}.`);
    }
  };

  const handleRevokeSessions = async (id: string, name: string) => {
    try {
      await usersApi.revokeSessions(id);
      setToast(`${name} signed out of all sessions.`);
    } catch {
      setToast(`Could not sign ${name} out.`);
    }
  };

  return <div className="space-y-5">
    <AdminPageHeader title="Users & Accounts" detail="Manage the identity data required for AIMRS access and account lifecycle." action={<div className="flex flex-wrap gap-2"><SecondaryButton icon={RefreshCw} onClick={handleRefresh}>Refresh</SecondaryButton><PrimaryButton icon={Plus} onClick={() => setCreating(true)}>Create account</PrimaryButton></div>} />
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <MetricCard label="Total accounts" value={String(total)} detail={roleFilter === 'All' && !search ? '' : 'Matching the filter'} tone="blue" icon={Users} />
      <MetricCard label="Active" value={String(users.filter((user) => user.isActive).length)} detail={total > USERS_PAGE_SIZE ? 'On this page' : ''} tone="green" icon={UserCheck} />
      <MetricCard label="Inactive" value={String(users.filter((user) => !user.isActive).length)} detail={total > USERS_PAGE_SIZE ? 'On this page' : ''} tone="red" icon={ShieldCheck} />
    </div>
    <SearchToolbar
      value={search}
      onChange={handleSearchChange}
      filterLabel="All roles"
      filterValue={roleFilter}
      filterOptions={ROLE_FILTER_OPTIONS}
      onFilterChange={handleRoleFilterChange}
    />
    <Panel title="Account Directory" detail={`${users.length} of ${total} accounts shown - deactivation preserves audit history`}>
      {loading ? <div className="p-6"><LoadingSkeleton rows={5} /></div> : <TableWrap><table className="min-w-[900px] w-full"><thead><tr><th className={thClass}>User</th><th className={thClass}>Office</th><th className={thClass}>Role</th><th className={thClass}>Status</th><th className={`${thClass} text-right`}>Actions</th></tr></thead><tbody>{users.length === 0 ? <EmptyRow colSpan={5}>No accounts found.</EmptyRow> : users.map((user) => <tr key={user.id} className="hover:bg-slate-50"><td className={tdClass}><button type="button" onClick={() => setSelectedId(user.id)} className="text-left"><span className="block font-bold text-slate-950">{userName(user)}</span><span className="text-xs text-slate-500">{user.employeeId} - {user.email}</span></button></td><td className={tdClass}>{user.division} / {user.officeOrSection}</td><td className={tdClass}>{roleLabel(user.role)}</td><td className={tdClass}><AccountStatusChip user={user} /></td><td className={`${tdClass} text-right`}><ActionMenu actions={[{ label: 'View account', onClick: () => setSelectedId(user.id) }, { label: 'Reset password', onClick: () => setResetTarget(user) }, ...(isLockedNow(user) ? [{ label: 'Unlock account', onClick: () => handleUnlock(user.id, userName(user)) }] : []), ...(user.isActive ? [{ label: 'Force sign-out', onClick: () => setSignOutTarget(user) }] : []), user.isActive ? { label: 'Deactivate account', danger: true, onClick: () => handleDeactivate(user.id, userName(user)) } : { label: 'Reactivate account', onClick: () => handleReactivate(user.id, userName(user)) }]} /></td></tr>)}</tbody></table></TableWrap>}
      <Pager page={page} total={total} pageSize={USERS_PAGE_SIZE} onPage={handlePage} noun="accounts" />
    </Panel>
    <DetailDrawer open={Boolean(selected)} title={selected ? userName(selected) : 'Account details'} onClose={() => setSelectedId(null)}>{selected && <div className="space-y-5"><div className="grid grid-cols-2 gap-3">{[['Employee ID', selected.employeeId], ['Account ID', selected.id], ['Email', selected.email], ['Role', selected.role], ['Division', selected.division], ['Office / Section', selected.officeOrSection]].map(([label, value]) => <div key={label} className="border border-slate-200 p-3"><p className="text-xs font-bold text-slate-500">{label}</p><p className="mt-1 break-words text-sm font-semibold text-slate-900">{value}</p></div>)}</div><Panel title="Account status"><div className="space-y-3 p-4"><div className="flex items-center justify-between"><span className="text-sm text-slate-600">Status</span><AccountStatusChip user={selected} /></div>{isLockedNow(selected) && <div className="flex items-center justify-between"><span className="text-sm text-slate-600">Locked until</span><span className="text-sm font-semibold text-slate-900">{formatDateTime(selected.lockedUntil as string)}</span></div>}{selected.failedLoginAttempts > 0 && <div className="flex items-center justify-between"><span className="text-sm text-slate-600">Failed sign-ins</span><span className="text-sm font-semibold text-slate-900">{selected.failedLoginAttempts}</span></div>}</div></Panel>{selected.role === 'supervisor' && <ApprovalRoutingPanel key={selected.id} user={selected} onSaved={(u) => setUsers((prev) => prev.map((x) => (x.id === u.id ? u : x)))} />}<UserAuditHistory key={selected.id} userId={selected.id} /><div className="flex flex-wrap gap-2">{isLockedNow(selected) && <SecondaryButton onClick={() => handleUnlock(selected.id, userName(selected))}>Unlock account</SecondaryButton>}<SecondaryButton onClick={() => setResetTarget(selected)}>Reset password</SecondaryButton>{selected.isActive && <SecondaryButton onClick={() => setSignOutTarget(selected)}>Force sign-out</SecondaryButton>}{selected.isActive ? <SecondaryButton onClick={() => handleDeactivate(selected.id, userName(selected))}>Deactivate account</SecondaryButton> : <SecondaryButton onClick={() => handleReactivate(selected.id, userName(selected))}>Reactivate account</SecondaryButton>}</div><p className="text-xs text-slate-500">Actions call the live users API and create append-only audit events.</p></div>}</DetailDrawer>
    <DetailDrawer open={creating} title="Create account" onClose={() => setCreating(false)}><AccountForm onSave={(user) => { setUsers((current) => [user, ...current]); setTotal((count) => count + 1); setCreating(false); setToast(`${userName(user)} was added to the account directory.`); }} /></DetailDrawer>
    <ConfirmDialog
      open={Boolean(signOutTarget)}
      title={signOutTarget ? `Sign ${userName(signOutTarget)} out?` : 'Sign out'}
      detail="They are signed out of every device now and must sign in again. Their password and account stay as they are."
      confirmLabel="Force sign-out"
      onCancel={() => setSignOutTarget(null)}
      onConfirm={() => {
        const target = signOutTarget;
        setSignOutTarget(null);
        if (target) void handleRevokeSessions(target.id, userName(target));
      }}
    />
    <PasswordResetDialog key={resetTarget?.id ?? 'none'} user={resetTarget} onClose={() => setResetTarget(null)} onDone={(name) => setToast(`Password reset for ${name}. They have been signed out of all sessions.`)} />
    <Toast message={toast} />
  </div>;
}

// Password complexity rules — mirror of ResetPasswordDto in
// Backend/src/users/dto/user.dto.ts. Kept in sync manually; the server is the
// real gate and its rejection message is surfaced verbatim on failure.
const PASSWORD_RULES: ReadonlyArray<{ label: string; test: (v: string) => boolean }> = [
  { label: 'At least 12 characters', test: (v) => v.length >= 12 },
  { label: 'An uppercase letter', test: (v) => /[A-Z]/.test(v) },
  { label: 'A lowercase letter', test: (v) => /[a-z]/.test(v) },
  { label: 'A number', test: (v) => /\d/.test(v) },
  { label: 'A special character', test: (v) => /[@$!%*?&#^()\-_=+]/.test(v) },
];

function PasswordResetDialog({ user, onClose, onDone }: Readonly<{ user: User | null; onClose: () => void; onDone: (name: string) => void }>) {
  const [value, setValue] = useState('');
  const [show, setShow] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!user) return null;

  const name = `${user.firstName} ${user.lastName}`;
  const checks = PASSWORD_RULES.map((rule) => ({ label: rule.label, ok: rule.test(value) }));
  const valid = checks.every((check) => check.ok);

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await usersApi.resetPassword(user.id, value);
      onDone(name);
      onClose();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
      setError(Array.isArray(msg) ? msg.join(' · ') : (msg ?? 'Could not reset password.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CenteredModal
      open
      size="sm"
      title="Reset password"
      description={`Set a new password for ${name}. They will be signed out of every session and must sign in with the new password.`}
      onClose={onClose}
    >
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <div>
          <label htmlFor="reset-password" className={labelClass}>New password</label>
          <div className="flex gap-2">
            <input
              id="reset-password"
              type={show ? 'text' : 'password'}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              autoComplete="new-password"
              autoFocus
              className={inputClass}
            />
            <button type="button" onClick={() => setShow((current) => !current)} className={buttonClass({ variant: 'secondary' })}>
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>
        <ul className="space-y-1 text-sm">
          {checks.map((check) => (
            <li key={check.label} className={check.ok ? 'text-emerald-700' : 'text-slate-600'}>
              <span aria-hidden="true">{check.ok ? '✓' : '○'}</span> {check.label}
            </li>
          ))}
        </ul>
        {error && <Notice tone="red">{error}</Notice>}
        <div className="flex justify-end gap-2 pt-1">
          <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={!valid || submitting}>
            {submitting ? 'Resetting…' : 'Reset password'}
          </PrimaryButton>
        </div>
      </form>
    </CenteredModal>
  );
}

function AccountForm({ onSave }: Readonly<{ onSave: (user: User) => void }>) {
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  return <form className="space-y-4" onSubmit={async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    const data = new FormData(event.currentTarget);
    const dto: CreateUserDto = {
      email: String(data.get('email')),
      password: String(data.get('password')),
      firstName: String(data.get('firstName')),
      lastName: String(data.get('lastName')),
      employeeId: String(data.get('employeeId')),
      role: String(data.get('role')),
      division: String(data.get('division')),
      officeOrSection: String(data.get('officeOrSection')),
    };
    try {
      const res = await usersApi.create(dto);
      onSave(res.data);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(Array.isArray(msg) ? msg.join(' · ') : (msg ?? 'Could not create account.'));
    } finally {
      setSubmitting(false);
    }
  }}>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="First name"><input name="firstName" required minLength={1} className={inputClass} /></Field><Field label="Last name"><input name="lastName" required minLength={1} className={inputClass} /></Field></div>
    <Field label="Employee ID"><input name="employeeId" required className={inputClass} placeholder="CICC-0000" /></Field>
    <Field label="Government email"><input name="email" required type="email" pattern=".+@cicc\.gov\.ph" title="Use a cicc.gov.ph email address" className={inputClass} placeholder="name@cicc.gov.ph" /></Field>
    <Field label="Temporary password"><input name="password" required type="password" minLength={12} className={inputClass} /><p className="mt-1 text-xs text-slate-500">Minimum 12 characters, including uppercase, lowercase, number, and special character.</p></Field>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Division"><input name="division" required className={inputClass} /></Field><Field label="Office / Section"><input name="officeOrSection" required className={inputClass} /></Field></div>
    <Field label="Role"><select name="role" className={inputClass}>{USER_ROLE_OPTIONS.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}</select></Field>
    <div className="border border-blue-200 bg-blue-50 p-3 text-xs text-blue-800">Only identity information required for AIMRS access is collected. HR, payroll, leave, and performance data are outside system scope.</div>
    {error && <div className="text-sm text-red-700">{error}</div>}
    <PrimaryButton type="submit" disabled={submitting}>{submitting ? 'Creating…' : 'Create account'}</PrimaryButton>
  </form>;
}

// Approval routing for a supervisor account: which colleague covers their queue
// (alternate approver) and whether they are currently marked away. Rendered inside
// the user DetailDrawer, keyed by user id so it re-mounts per selected account.
function ApprovalRoutingPanel({ user, onSaved }: Readonly<{ user: User; onSaved?: (u: User) => void }>) {
  const [supervisors, setSupervisors] = useState<User[]>([]);
  const [altId, setAltId] = useState<string>(user.alternateApproverId ?? '');
  const [unavailable, setUnavailable] = useState<boolean>(user.unavailable);
  const [until, setUntil] = useState<string>(user.unavailableUntil ? user.unavailableUntil.slice(0, 10) : '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Initial server values, normalised to the shape usersApi.update expects, so
  // save() can PATCH only the fields the admin actually changed. Sending the
  // whole snapshot would let a stale `unavailable: false` silently un-mark a
  // supervisor who marked themselves away after this drawer had loaded.
  const initialAltId = user.alternateApproverId ?? '';
  const { unavailable: initialUnavailable, unavailableUntil: initialUntil } = buildAvailabilityPayload({
    unavailable: user.unavailable,
    until: user.unavailableUntil ? user.unavailableUntil.slice(0, 10) : '',
  });

  useEffect(() => {
    usersApi.list(1, 200, undefined, 'supervisor')
      .then((r) => {
        const list = r.data.data;
        setSupervisors(list);
        // The designated alternate may have been deactivated since it was set —
        // it would then be absent from the <select>. Don't keep a dangling id in
        // state (a save would re-send it); fall back to "none".
        const stillValid = alternateApproverOptions(list, user.id).some((o) => o.value === user.alternateApproverId);
        if (user.alternateApproverId && !stillValid) setAltId('');
      })
      .catch(() => setSupervisors([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only; the panel is keyed by user.id so `user` is stable for its lifetime
  }, []);

  const options = alternateApproverOptions(supervisors, user.id);

  async function save() {
    setMsg(null); setErr(null); setSaving(true);
    try {
      const next = buildAvailabilityPayload({ unavailable, until });
      const patch: UpdateUserDto = {};
      if (altId !== initialAltId) patch.alternateApproverId = altId === '' ? null : altId;
      if (next.unavailable !== initialUnavailable) patch.unavailable = next.unavailable;
      if (next.unavailableUntil !== initialUntil) patch.unavailableUntil = next.unavailableUntil;

      if (Object.keys(patch).length === 0) {
        setMsg('No changes to save.');
        return;
      }

      const res = await usersApi.update(user.id, patch);
      onSaved?.(res.data);
      setMsg('Approval routing saved.');
    } catch {
      setErr('Could not save approval routing.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="Approval routing">
      <div className="space-y-4 p-4">
        <label className="block text-sm">
          <span className="mb-1 block font-bold text-slate-600">Alternate approver</span>
          <select className={inputClass} value={altId} onChange={(e) => setAltId(e.target.value)}>
            <option value="">— none —</option>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={unavailable} onChange={(e) => setUnavailable(e.target.checked)} />
          <span className="font-bold text-slate-600">Currently unavailable</span>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-bold text-slate-600">Unavailable until (optional)</span>
          <DateField value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <SecondaryButton onClick={save} disabled={saving}>Save approval routing</SecondaryButton>
        {msg && <p className="text-sm text-green-700">{msg}</p>}
        {err && <p className="text-sm text-red-700">{err}</p>}
      </div>
    </Panel>
  );
}

function RolesPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState('');
  const [pendingRoleById, setPendingRoleById] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    // Every account: with only the first 100 loaded, anyone after them could not be given a role.
    collectAllPages<User>((page, limit) => usersApi.list(page, limit).then((res) => ({ data: res.data.data, total: res.data.total })))
      .then(setUsers)
      .catch(() => setToast('Could not load users.'))
      .finally(() => setLoading(false));
  }, []);

  const rows = users.filter((user) =>
    `${user.firstName} ${user.lastName} ${user.email} ${user.role}`.toLowerCase().includes(search.toLowerCase()),
  );
  const paged = usePaged(rows, search);

  const saveRole = async (user: User) => {
    const newRole = pendingRoleById[user.id];
    if (!newRole || newRole === user.role) return;
    setSavingId(user.id);
    try {
      const res = await usersApi.updateRole(user.id, newRole);
      setUsers((current) => current.map((u) => (u.id === user.id ? res.data : u)));
      setToast(`${user.firstName} ${user.lastName}'s role updated to ${roleLabel(newRole)}.`);
    } catch {
      setToast(`Could not update ${user.firstName} ${user.lastName}'s role.`);
    } finally {
      setSavingId(null);
    }
  };

  return <div className="space-y-5">
    <AdminPageHeader title="Roles & Assignment" detail="Assign one of the system's fixed roles to a user. Roles and their permissions are defined in code, not configurable here." />
    <SearchToolbar value={search} onChange={setSearch} placeholder="Search by name, email, or role" filters={[]} />
    <Panel title="User Role Assignment" detail={`${rows.length} accounts shown`}>
      {loading ? <div className="p-6"><LoadingSkeleton rows={5} /></div> : <TableWrap><table className="w-full"><thead><tr>
        <th className={thClass}>User</th><th className={thClass}>Current role</th><th className={thClass}>New role</th><th className={`${thClass} text-right`}>Action</th>
      </tr></thead><tbody>{rows.length === 0 ? <EmptyRow colSpan={4}>No accounts found.</EmptyRow> : paged.pageItems.map((user) => <tr key={user.id}>
        <td className={tdClass}>{user.firstName} {user.lastName}<span className="block text-xs text-slate-500">{user.employeeId}</span></td>
        <td className={tdClass}>{roleLabel(user.role)}</td>
        <td className={tdClass}>
          <select
            className={inputClass}
            defaultValue={assignableRole(user.role)}
            onChange={(e) => setPendingRoleById((current) => ({ ...current, [user.id]: e.target.value }))}
          >
            {USER_ROLE_OPTIONS.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
          </select>
        </td>
        <td className={`${tdClass} text-right`}><SecondaryButton onClick={() => saveRole(user)}>{savingId === user.id ? 'Saving…' : 'Save'}</SecondaryButton></td>
      </tr>)}</tbody></table></TableWrap>}
      <Pager page={paged.page} total={paged.total} pageSize={paged.size} onPage={paged.setPage} noun="accounts" />
    </Panel>
    <Toast message={toast} />
  </div>;
}
