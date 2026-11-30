'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ScanBarcode, Search } from 'lucide-react';
import { assetsApi, type Asset } from '@/lib/api/assets';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { buttonClass } from '@/components/ui/buttons';
import { controlClass, surfaceClass } from '@/components/ui/controls';
import { PageHeader } from '@/components/ui/PageHeader';
import { Notice } from '@/components/ui/Notice';
import { InventoryTagCamera } from '@/components/assets/InventoryTagCamera';

const STEPS = [
  'Find the barcode label on the item.',
  'Press Scan with camera and hold the label steady, or type the number printed under the bars.',
  'The asset record appears here, ready to open.',
];

function Fact({ label, children }: Readonly<{ label: string; children: React.ReactNode }>) {
  return (
    <div>
      <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-900">{children}</dd>
    </div>
  );
}

/** Barcode Scanner: scan on the left, the record it finds on the right (stacked on a phone). */
export function BarcodeLookup({ detailBasePath, eyebrow }: Readonly<{ detailBasePath: string; eyebrow?: string }>) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Asset | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const pendingLookup = useRef<AbortController | null>(null);
  const resultPanel = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const lookup = useCallback(async (value: string) => {
    const tag = value.trim();
    if (!tag) return;
    pendingLookup.current?.abort();
    const request = new AbortController();
    pendingLookup.current = request;
    setQuery(tag);
    setError('');
    setResult(null);
    setLoading(true);
    try {
      const { data } = await assetsApi.findByInventoryTag(tag, request.signal);
      if (!request.signal.aborted) setResult(data);
    } catch (err) {
      if (request.signal.aborted) return;
      const response = (err as { response?: { status?: number; data?: { message?: string } } }).response;
      setError([400, 404, 409].includes(response?.status ?? 0) && response?.data?.message
        ? response.data.message
        : 'Could not look up the inventory tag. Please try again.');
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => () => pendingLookup.current?.abort(), []);

  // On a phone the result sits below the scanner, so bring it into view when it arrives.
  useEffect(() => {
    // Side by side (lg and up) the result is already in view; only the stacked layout needs the scroll.
    if (result && !window.matchMedia('(min-width: 1024px)').matches) {
      resultPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [result]);

  const scanAnother = () => {
    setResult(null);
    setError('');
    setQuery('');
    input.current?.focus();
  };

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={eyebrow} title="Barcode Scanner" detail="Scan a barcode or type its number to open the asset record." />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <section aria-label="Scan" className={`${surfaceClass} space-y-5 p-5 sm:p-6`}>
          <div className="flex flex-col items-center gap-3 text-center">
            <span className="grid size-16 place-items-center rounded-full bg-blue-50">
              <ScanBarcode className="size-8 text-brand" aria-hidden="true" />
            </span>
            <p className="text-sm text-slate-600">Point your camera at a printed inventory barcode.</p>
            <div className="w-full">
              <InventoryTagCamera disabled={loading} onScan={(tag) => void lookup(tag)} large />
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs font-bold uppercase tracking-wide text-slate-500" aria-hidden="true">
            <span className="h-px flex-1 bg-slate-200" /> or type it <span className="h-px flex-1 bg-slate-200" />
          </div>

          <form onSubmit={(event) => { event.preventDefault(); void lookup(query); }} className="flex flex-col gap-2 sm:flex-row lg:flex-col xl:flex-row">
            <input
              ref={input}
              type="text"
              inputMode="text"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Barcode or property number"
              aria-label="Barcode or property number"
              className={`${controlClass} min-w-0 flex-1`}
            />
            <button type="submit" disabled={loading || !query.trim()} className={`${buttonClass()} w-full sm:w-auto lg:w-full xl:w-auto`}>
              <Search className="size-5" aria-hidden="true" /> {loading ? 'Searching…' : 'Search'}
            </button>
          </form>

          {error && <Notice tone="red">{error}</Notice>}
        </section>

        <section ref={resultPanel} aria-label="Scan result" aria-live="polite" className="scroll-mt-20">
          {result ? (
            <div className="overflow-hidden rounded-lg border border-blue-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-blue-200 bg-blue-50 p-5">
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Asset found</p>
                  <h2 className="mt-1 break-words text-xl font-bold text-brand">{result.itemDescription}</h2>
                  <p className="mt-0.5 font-mono text-sm text-slate-600">{result.propertyNumber ?? result.id}</p>
                </div>
                <StatusBadge status={result.status} />
              </div>
              <dl className="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2">
                <Fact label="Brand">{result.brand || '—'}</Fact>
                <Fact label="Serial number">{result.serialNumber || '—'}</Fact>
                <Fact label="Class and type">{[result.assetClass, result.assetType].filter(Boolean).join(' · ') || '—'}</Fact>
                <Fact label="Condition"><span className="capitalize">{result.condition?.replace(/_/g, ' ') || '—'}</span></Fact>
                <Fact label="Office or section">{result.officeOrSection || '—'}</Fact>
                <Fact label="Location">{result.officeLocation || '—'}</Fact>
                {result.custodian && <Fact label="Held by">{result.custodian.name} · {result.custodian.employeeId}</Fact>}
              </dl>
              <div className="flex flex-col gap-2 border-t border-slate-100 p-5 sm:flex-row">
                <button type="button" onClick={() => router.push(`${detailBasePath}/${result.id}`)} className={`${buttonClass()} w-full sm:w-auto`}>
                  Open full asset record
                </button>
                <button type="button" onClick={scanAnother} className={`${buttonClass({ variant: 'secondary' })} w-full sm:w-auto`}>
                  Scan another
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 sm:p-8">
              <h2 className="text-base font-bold text-slate-900">{loading ? 'Looking up the asset…' : 'The asset record will appear here'}</h2>
              <ol className="mt-4 space-y-4">
                {STEPS.map((step, index) => (
                  <li key={step} className="flex items-start gap-3 text-sm text-slate-700">
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-blue-50 text-sm font-bold text-brand" aria-hidden="true">{index + 1}</span>
                    <span className="pt-0.5">{step}</span>
                  </li>
                ))}
              </ol>
              <p className="mt-5 text-sm text-slate-600">
                No label, or it will not scan? Type the property number instead. It opens the same record.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
