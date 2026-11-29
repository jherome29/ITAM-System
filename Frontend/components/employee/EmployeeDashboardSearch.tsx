'use client';

import Link from 'next/link';
import { Search, ArrowUpRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CenteredModal } from '@/components/ui/CenteredModal';
import { searchControlClass } from '@/components/ui/controls';
import { assetsApi, type CatalogueItem } from '@/lib/api/assets';
import { assetRequestsApi, type AssetRequest } from '@/lib/api/asset-requests';
import { requisitionsApi, type Requisition } from '@/lib/api/requisitions';
import { collectAllPages } from '@/lib/api/collect-pages';

export function EmployeeDashboardSearch() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Search employee workspace"
        className="inline-flex h-10 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 text-xs text-slate-600 transition hover:bg-slate-50 xl:w-88">
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <span className="hidden flex-1 truncate text-left xl:block">Search assets, requisitions, or incidents</span>
        <kbd className="hidden shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold xl:block">Ctrl K</kbd>
      </button>
      {open && createPortal(
        <CenteredModal open title="Search workspace" onClose={() => setOpen(false)}>
          <WorkspaceSearchResults onOpen={() => setOpen(false)} />
        </CenteredModal>,
        document.body,
      )}
    </>
  );
}

function WorkspaceSearchResults({ onOpen }: Readonly<{ onOpen: () => void }>) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [history, setHistory] = useState<{ requisitions: Requisition[]; incidents: AssetRequest[]; incomplete: boolean }>();
  const [catalogue, setCatalogue] = useState<{ term: string; items: CatalogueItem[]; unavailable: boolean }>();
  const term = query.trim().toLowerCase();

  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    let current = true;
    void Promise.allSettled([
      collectAllPages<Requisition>((page, limit) => requisitionsApi.mine(page, limit).then(({ data }) => ({ data: data.data, total: data.total }))),
      assetRequestsApi.mine().then(({ data }) => data),
    ]).then(([requisitions, incidents]) => {
      if (current) setHistory({
        requisitions: requisitions.status === 'fulfilled' ? requisitions.value : [],
        incidents: incidents.status === 'fulfilled' ? incidents.value : [],
        incomplete: requisitions.status === 'rejected' || incidents.status === 'rejected',
      });
    });
    return () => { current = false; cancelAnimationFrame(frame); };
  }, []);

  useEffect(() => {
    if (term.length < 2) return;
    let current = true;
    const timer = window.setTimeout(() => {
      assetsApi.catalogueItems({ search: term, limit: 5 })
        .then(({ data }) => { if (current) setCatalogue({ term, items: data, unavailable: false }); })
        .catch(() => { if (current) setCatalogue({ term, items: [], unavailable: true }); });
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
  }, [term]);

  const matches = (...parts: (string | null | undefined)[]) => parts.join(' ').toLowerCase().includes(term);
  const catalogueResults = catalogue?.term === term ? catalogue : undefined;
  const groups = [
    {
      label: 'Asset catalogue',
      rows: (catalogueResults?.items ?? []).map((item) => ({
        key: JSON.stringify([item.itemDescription, item.assetType, item.assetClass, item.brand]),
        label: item.itemDescription,
        detail: [item.assetType, item.brand].filter(Boolean).join(' · '),
        href: `/employee/catalogue?q=${encodeURIComponent(item.itemDescription)}`,
      })),
    },
    {
      label: 'My requisitions',
      rows: (history?.requisitions ?? []).filter((req) => matches(req.requestNumber, ...req.items.map((item) => item.itemDescription))).slice(0, 5)
        .map((req) => ({ key: req.id, label: req.items[0]?.itemDescription ?? req.requestNumber, detail: req.requestNumber, href: `/employee/requisitions/${encodeURIComponent(req.id)}` })),
    },
    {
      label: 'Returns & incidents',
      rows: (history?.incidents ?? []).filter((req) => matches(req.requestNumber, req.asset?.itemDescription, req.asset?.propertyNumber, req.type)).slice(0, 5)
        .map((req) => ({ key: req.id, label: req.asset?.itemDescription ?? req.requestNumber, detail: req.requestNumber, href: `/employee/returns-incidents?open=${encodeURIComponent(req.id)}` })),
    },
  ];
  const loading = !history || !catalogueResults;
  const incomplete = history?.incomplete || catalogueResults?.unavailable;

  return (
    <div className="space-y-4">
      <label className="relative block">
        <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-slate-500" aria-hidden="true" />
        <input ref={input} className={searchControlClass} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          aria-label="Search assets, requisitions, or incidents" placeholder="Item name or request number" />
      </label>
      {term.length < 2 ? <p className="text-sm text-slate-600">Enter at least two characters.</p> : (
        <div className="space-y-4">
          {groups.filter((group) => group.rows.length).map((group) => (
            <section key={group.label}>
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-600">{group.label}</h3>
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200">
                {group.rows.map((row) => (
                  <li key={row.key}>
                    <Link href={row.href} onClick={onOpen} className="flex min-w-0 items-center gap-3 px-3 py-2.5 hover:bg-blue-50">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-slate-900">{row.label}</span>
                        <span className="block text-xs text-slate-600">{row.detail}</span>
                      </span>
                      <ArrowUpRight className="size-4 shrink-0 text-blue-700" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {loading && <p role="status" className="text-sm text-slate-600">Searching…</p>}
          {!loading && incomplete && <p role="status" className="text-sm text-amber-800">Some results could not be loaded.</p>}
          {!loading && !incomplete && groups.every((group) => group.rows.length === 0) && <p role="status" className="text-sm text-slate-600">No matching records.</p>}
        </div>
      )}
    </div>
  );
}
