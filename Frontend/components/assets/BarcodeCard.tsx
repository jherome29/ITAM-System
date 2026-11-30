'use client';

import { useEffect, useRef, useState } from 'react';
import { Printer, ScanBarcode } from 'lucide-react';
import { buttonClass } from '@/components/ui/buttons';
import { surfaceClass } from '@/components/ui/controls';

/** The real Code 128 barcode, drawn from the same value the printed label uses. */
function BarcodePreview({ value }: Readonly<{ value: string }>) {
  const svg = useRef<SVGSVGElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const draw = async () => {
      try {
        const { default: JsBarcode } = await import('jsbarcode');
        const el = svg.current;
        if (!active || !el) return;
        JsBarcode(el, value, { format: 'CODE128', width: 2, height: 72, margin: 8, displayValue: false });
        // JsBarcode fixes a pixel size; give it a viewBox so it scales to the card on a phone.
        const w = el.getAttribute('width');
        const h = el.getAttribute('height');
        if (w && h) {
          el.setAttribute('viewBox', `0 0 ${Number.parseFloat(w)} ${Number.parseFloat(h)}`);
          el.removeAttribute('width');
          el.removeAttribute('height');
        }
        setFailed(false);
      } catch {
        if (active) setFailed(true);
      }
    };
    void draw();
    return () => { active = false; };
  }, [value]);

  return failed
    ? <p className="text-sm text-slate-600">The barcode picture could not be drawn. The label can still be printed.</p>
    : <svg ref={svg} role="img" aria-label={`Barcode for ${value}`} className="h-auto w-full max-w-md" />;
}

/**
 * Where an asset's barcode lives: before it exists, one clear action; after it exists,
 * the barcode itself, what it holds, and the only place the label is printed from.
 */
export function BarcodeCard({
  barcodeValue,
  propertyNumber,
  busy,
  onGenerate,
  onPrint,
}: Readonly<{
  barcodeValue: string | null | undefined;
  propertyNumber: string | null | undefined;
  busy: 'generate' | 'barcode' | null;
  onGenerate: () => void;
  onPrint: () => void;
}>) {
  if (!barcodeValue) {
    return (
      <section aria-labelledby="barcode-card-title" className="flex flex-col items-start gap-4 rounded-lg border border-dashed border-slate-300 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-blue-50 text-brand">
            <ScanBarcode className="size-6" aria-hidden="true" />
          </span>
          <div>
            <h2 id="barcode-card-title" className="text-base font-bold text-slate-900">No barcode yet</h2>
            <p className="mt-1 max-w-xl text-sm text-slate-600">
              Generate the barcode for this asset first. You can then print the label and stick it on the item.
            </p>
          </div>
        </div>
        <button type="button" onClick={onGenerate} disabled={busy !== null} className={`${buttonClass()} w-full sm:w-auto`}>
          <ScanBarcode className="size-5" aria-hidden="true" /> {busy === 'generate' ? 'Generating…' : 'Generate Barcode'}
        </button>
      </section>
    );
  }

  return (
    <section aria-labelledby="barcode-card-title" className={`${surfaceClass} grid gap-5 p-5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] md:items-center`}>
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <BarcodePreview value={barcodeValue} />
        {propertyNumber && <p className="mt-1 text-center text-sm font-bold tracking-wide text-slate-900">{propertyNumber}</p>}
      </div>
      <div className="space-y-4">
        <div>
          <h2 id="barcode-card-title" className="text-base font-bold text-slate-900">Inventory barcode</h2>
          <p className="mt-1 text-sm text-slate-600">Scanning this label in the Barcode Scanner opens this record.</p>
        </div>
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Code in the barcode</dt>
            <dd className="mt-0.5 break-all font-mono text-slate-900">{barcodeValue}</dd>
          </div>
          {propertyNumber && (
            <div>
              <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Printed under the bars</dt>
              <dd className="mt-0.5 text-slate-900">{propertyNumber}</dd>
            </div>
          )}
        </dl>
        <button type="button" onClick={onPrint} disabled={busy !== null} className={`${buttonClass()} w-full sm:w-auto`}>
          <Printer className="size-5" aria-hidden="true" /> {busy === 'barcode' ? 'Preparing…' : 'Print label'}
        </button>
      </div>
    </section>
  );
}
