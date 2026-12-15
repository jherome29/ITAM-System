'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { Panel, SearchToolbar, SecondaryButton, StatusChip, TableWrap, tdClass, tdNoWrapClass, thClass } from '@/components/admin/AdminUi';
import { DateRange } from '@/components/ui/DateField';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { Toast } from '@/components/ui/Toast';
import { apiErrorMessage } from '@/lib/api/error-message';
import { reportsApi, type FormMeta } from '@/lib/api/reports';
import { downloadBlob } from '@/lib/download';
import { FORM_CATALOG, formByType, formTypeLabel } from '@/lib/forms/form-catalog';
import { formatDateTime } from '@/lib/dates';
import { Notice } from '@/components/ui/Notice';
import { EmptyRow } from '@/components/ui/EmptyRow';
import { Pager } from '@/components/ui/Pager';

const PAGE_SIZE = 15;
const TYPE_OPTIONS = [{ value: 'All', label: 'All form types' }, { value: 'RECORD_PRINT', label: 'Paper copies' }, ...FORM_CATALOG.map((f) => ({ value: f.type, label: `${f.abbr} — ${f.name}` }))];


/** What a stored form is about, in words: the asset, the requisition, or the period it reports on. */
function subjectOf(form: FormMeta): string {
  const reference = form.requisitionNumber ? `Requisition ${form.requisitionNumber}` : form.requestNumber;
  if (reference || form.assetLabel) return [reference, form.assetLabel].filter(Boolean).join(' \u00b7 ');
  return formByType(form.formType)?.group === 'period' ? 'Period report' : '—';
}

export function FormsArchive({ refreshKey }: Readonly<{ refreshKey: number }>) {
  const [forms, setForms] = useState<FormMeta[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [formType, setFormType] = useState('All');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [downloading, setDownloading] = useState<string | null>(null);
  const [toast, setToast] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let current = true;
    reportsApi
      .forms(page, PAGE_SIZE, {
        formType: formType === 'All' ? undefined : formType,
        search: debounced || undefined,
        generatedFrom: from || undefined,
        generatedTo: to || undefined,
      })
      .then((res) => {
        if (!current) return;
        setForms(res.data.data);
        setTotal(res.data.total);
        setLoadError('');
      })
      .catch(() => {
        if (current) setLoadError('Could not load the forms archive. Please refresh the page.');
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [page, formType, debounced, from, to, refreshKey]);

  const handleDateChange = (edge: 'from' | 'to', day: string) => {
    setLoading(true);
    setPage(1);
    if (edge === 'from') setFrom(day);
    else setTo(day);
  };

  const download = async (form: FormMeta) => {
    setDownloading(form.id);
    try {
      const blob = await reportsApi.downloadStoredForm(form.id);
      downloadBlob(blob, `${form.documentNumber ?? `${form.formType}-${form.generatedAt.slice(0, 10)}`}.pdf`);
    } catch (err) {
      setToast(await apiErrorMessage(err, 'The download failed. Please try again.'));
    } finally {
      setDownloading(null);
    }
  };

  const goTo = (next: number) => {
    setLoading(true);
    setPage(next);
  };

  const filtered = formType !== 'All' || debounced !== '' || Boolean(from) || Boolean(to);

  return (
    <div className="space-y-4">
      <SearchToolbar
        value={search}
        onChange={(value) => {
          setLoading(true);
          setPage(1);
          setSearch(value);
        }}
        placeholder="Search by document number, e.g. PAR-2026"
        filterLabel="All form types"
        filterValue={formType}
        filterOptions={TYPE_OPTIONS}
        onFilterChange={(value) => {
          setLoading(true);
          setPage(1);
          setFormType(value);
        }}
      >
        <DateRange from={from} to={to} onFromChange={(day) => handleDateChange('from', day)} onToChange={(day) => handleDateChange('to', day)} />
        {(from || to) && (
          <SecondaryButton onClick={() => { setLoading(true); setPage(1); setFrom(''); setTo(''); }}>Clear dates</SecondaryButton>
        )}
      </SearchToolbar>
      {loadError && <Notice tone="red">{loadError}</Notice>}
      <Panel title="Generated forms" detail={loading ? 'Loading…' : `${total.toLocaleString('en-PH')} ${filtered ? 'matching ' : ''}${total === 1 ? 'form' : 'forms'} on file`}>
        {loading ? (
          <div className="p-6"><LoadingSkeleton rows={6} /></div>
        ) : (
          <TableWrap>
            <table className="w-full min-w-[860px]">
              <thead>
                <tr>
                  <th className={thClass}>Form</th>
                  <th className={thClass}>Number</th>
                  <th className={thClass}>For</th>
                  <th className={thClass}>Generated by</th>
                  <th className={thClass}>Generated</th>
                  <th className={thClass} />
                </tr>
              </thead>
              <tbody>
                {forms.map((form) => (
                  <tr key={form.id} className="hover:bg-blue-50/40">
                    <td className={tdClass}>
                      <p className="font-bold text-slate-950">{formByType(form.formType)?.abbr ?? formTypeLabel(form.formType)}</p>
                      {formByType(form.formType) && <p className="max-w-56 text-xs text-slate-500" title={formTypeLabel(form.formType)}>{formTypeLabel(form.formType)}</p>}
                    </td>
                    <td className={tdClass}>{form.documentNumber ? <StatusChip status={form.documentNumber} tone="blue" /> : <span className="text-slate-500">—</span>}</td>
                    <td className={`${tdClass} max-w-56`} title={subjectOf(form)}>{subjectOf(form)}</td>
                    <td className={tdClass}>{form.generatedByName ?? '—'}</td>
                    <td className={tdNoWrapClass}>{formatDateTime(form.generatedAt)}</td>
                    <td className={`${tdClass} text-right`}>
                      <SecondaryButton icon={Download} onClick={() => void download(form)} disabled={downloading === form.id || form.filePath !== 'stored'}>
                        {downloading === form.id ? 'Downloading…' : 'Download'}
                      </SecondaryButton>
                    </td>
                  </tr>
                ))}
                {forms.length === 0 && (
                  <EmptyRow colSpan={6}>{filtered ? 'No forms match the current filter.' : 'No forms have been generated yet.'}</EmptyRow>
                )}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Pager page={page} total={total} pageSize={PAGE_SIZE} onPage={goTo} noun="forms" />
      </Panel>
      <Toast message={toast} />
    </div>
  );
}
