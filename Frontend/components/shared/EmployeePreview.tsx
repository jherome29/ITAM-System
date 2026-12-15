'use client';

import { useState } from 'react';
import { CenteredModal } from '@/components/ui/CenteredModal';
import { employeeFacts, type EmployeeProfile } from '@/lib/people/employee-profile';

/**
 * Makes a requester's or a holder's name clickable, opening their full profile
 * (the fields CLAUDE.md §8.4 already allows) in a small popover. Used only where
 * the viewer can already read the record the person is attached to — a
 * requisition, return/incident, or repair — never a general employee lookup.
 */
export function EmployeePreviewButton({ person, label }: Readonly<{
  person: EmployeeProfile | null | undefined;
  /** Defaults to the person's name; pass this to keep an existing "Name · ID" string intact and make only the name part clickable. */
  label?: string;
}>) {
  const [open, setOpen] = useState(false);
  if (!person) return <>{label}</>;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="font-semibold text-blue-700 underline-offset-2 hover:underline"
      >
        {label ?? person.name}
      </button>
      {open && (
        <CenteredModal open title={person.name} description="Employee details" onClose={() => setOpen(false)} size="sm">
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {employeeFacts(person).map(([factLabel, value]) => (
              <div key={factLabel} className="rounded-lg border border-slate-200 p-3">
                <dt className="text-xs font-bold text-slate-500">{factLabel}</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-900">{value}</dd>
              </div>
            ))}
          </dl>
        </CenteredModal>
      )}
    </>
  );
}
