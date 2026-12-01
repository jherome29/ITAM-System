'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Package, Search } from 'lucide-react';
import { ClampText } from '@/components/ui/ClampText';
import { searchControlClass } from '@/components/ui/controls';
import { assetsApi, type EmployeeItemType } from '@/lib/api/assets';

export function EmployeeItemPicker({ assetType, itemDescription, onPick }: Readonly<{
  assetType: EmployeeItemType;
  itemDescription: string;
  onPick: (name: string) => void;
}>) {
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<{ query: string; names: string[]; failed?: boolean }>();
  const query = search.trim();

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void assetsApi.employeeItemNames(assetType, query, controller.signal)
        .then(({ data }) => {
          if (!controller.signal.aborted) setResult({ query, names: data });
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ query, names: [], failed: true });
        });
    }, query ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [assetType, query]);

  const current = result?.query === query ? result : undefined;
  const names = current?.names ?? [];

  const status = !current ? 'Loading item names…' :
    current.failed ? 'Could not load item names. You can enter an item below.' :
    names.length === 0 ? 'No matching names. You can enter an item below.' : '';

  return <div className="space-y-2 rounded-lg border border-slate-200 p-3">
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
      <input
        type="search"
        aria-label="Search item names"
        placeholder="Search item names…"
        className={searchControlClass}
        value={search}
        maxLength={100}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault();
        }}
      />
    </div>
    <div className="max-h-64 overflow-y-auto rounded-md border border-slate-100" aria-live="polite">
      {status ? <p className="p-4 text-center text-xs text-slate-600">{status}</p> :
        <ul aria-label="Item names" className="divide-y divide-slate-100">
          {names.map((name) => {
            const selected = itemDescription === name;
            return <li key={name}>
              <button
                type="button"
                aria-pressed={selected}
                className={`flex w-full items-start gap-2 px-3 py-2 text-left text-sm font-semibold text-slate-950 hover:bg-blue-50 focus-visible:bg-blue-50 ${selected ? 'bg-blue-50' : ''}`}
                onClick={() => onPick(name)}
              >
                {selected ?
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" /> :
                  <Package className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />}
                <ClampText lines={2}>{name}</ClampText>
              </button>
            </li>;
          })}
        </ul>}
    </div>
    {names.length === 30 &&
      <p className="text-xs text-slate-600">Showing the first 30 names. Search to narrow the list.</p>}
  </div>;
}
