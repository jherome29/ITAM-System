'use client';

import { useEffect, useState } from 'react';
import { CalendarOff } from 'lucide-react';
import { usersApi } from '@/lib/api/users';
import { useAuth } from '@/lib/auth/use-auth';
import { buildAvailabilityPayload } from '@/lib/users/availability';
import { AdminPageHeader, PrimaryButton } from '@/components/admin/AdminUi';
import { Panel } from '@/components/ui/Panel';
import { DateField } from '@/components/ui/DateField';
import { Field } from '@/components/ui/Field';

// Self-service away toggle for an approving officer. When marked unavailable,
// the SLA-breach reassignment (backend) routes new approvals to their alternate.
// Reads the current state from the authenticated profile. Its own page (moved
// off the dashboard 2026-12-01 — it's an account setting, not operational content).
export function ApprovingOfficerSettings() {
  const { user } = useAuth();
  const [unavailable, setUnavailable] = useState<boolean>(Boolean(user?.unavailable));
  const [until, setUntil] = useState<string>(user?.unavailableUntil ? String(user.unavailableUntil).slice(0, 10) : '');
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // On a hard reload / direct nav this card can mount before useAuth() has the
  // profile. The useState initializers above would then latch stale defaults
  // (available / no date), and a Save would PATCH the officer back to
  // available. Re-seed once the profile resolves. Depend on the primitive
  // fields so context re-renders that don't change them don't clobber
  // in-progress edits.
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
    <div className="space-y-5">
      <AdminPageHeader eyebrow="Approving Officer" title="Settings" />
      <Panel title="My availability" icon={CalendarOff} detail="Route new approvals to your alternate while you are away">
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
    </div>
  );
}
