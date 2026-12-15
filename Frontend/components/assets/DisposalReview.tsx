'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { Panel, StatusChip, TableWrap, tdClass, thClass } from '@/components/admin/AdminUi';
import { DateField } from '@/components/ui/DateField';
import { EmptyMessage } from '@/components/ui/EmptyRow';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pager } from '@/components/ui/Pager';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { buttonClass } from '@/components/ui/buttons';
import { controlClass } from '@/components/ui/controls';
import { assetsApi, type DisposalCaseDetail, type DisposalQueueAsset, type DisposalQueueStatus } from '@/lib/api/assets';
import type { PaginatedResponse } from '@/lib/api/client';
import { apiErrorMessage } from '@/lib/api/error-message';
import { DEFAULT_PAGE_SIZE } from '@/lib/pagination';
import { formatDate } from '@/lib/requisitions/requisition-view';

type Mode = 'management' | 'custodian';

const statusLabels: Record<DisposalQueueStatus | 'completed', string> = {
  completed: 'Completed',
  awaiting_review: 'Awaiting review',
  pending_approval: 'Pending approval',
  not_recommended: 'Disposal not recommended',
  approved: 'Approved',
  rejected: 'Rejected',
};

export function DisposalReview({ mode, assetId }: Readonly<{ mode: Mode; assetId?: string }>) {
  const path = mode === 'management' ? '/management-audit/disposal-review' : '/asset-custodian/disposal';
  return (
    <div className="space-y-5">
      <PageHeader title={mode === 'management' ? 'Disposal Review' : 'Disposal'} action={assetId && (
        <Link href={path} className={buttonClass({ variant: 'secondary' })}>Back to disposal cases</Link>
      )} />
      {assetId ? <DisposalRecord key={assetId} assetId={assetId} mode={mode} /> : <DisposalList path={path} />}
    </div>
  );
}

function DisposalList({ path }: Readonly<{ path: string }>) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<PaginatedResponse<DisposalQueueAsset>>();
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    assetsApi.disposalCases(page, DEFAULT_PAGE_SIZE, search).then(({ data }) => {
      if (active) {
        setResult(data);
        setError('');
      }
    }).catch(() => {
      if (active) setError('Could not load the disposal cases. Please refresh the page.');
    });
    return () => { active = false; };
  }, [page, search]);

  function searchCases(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('search') ?? '').trim();
    if (page === 1 && value === search) return;
    setPage(1);
    setSearch(value);
    if (page !== 1 || value !== search) setResult(undefined);
  }

  return (
    <Panel title="Flagged assets">
      <form onSubmit={searchCases} role="search" className="flex flex-wrap items-end gap-2 p-4">
        <Field label="Search by asset or property number">
          <input name="search" type="search" className={controlClass} />
        </Field>
        <button type="submit" className={buttonClass({ variant: 'secondary' })}>Search</button>
      </form>
      {error ? <Notice tone="red">{error}</Notice> : !result ? <LoadingSkeleton rows={5} /> : (
        result.data.length ? <>
          <TableWrap>
            <table className="w-full min-w-[680px]">
              <thead><tr>
                <th className={thClass}>Asset</th><th className={thClass}>Property no.</th>
                <th className={thClass}>Condition</th><th className={thClass}>Accountability</th>
                <th className={thClass}>Case status</th>
              </tr></thead>
              <tbody>{result.data.map((asset) => (
                <tr key={asset.id}>
                  <td className={tdClass}><Link href={`${path}?open=${asset.id}`} className="font-semibold text-blue-700 hover:underline">{asset.itemDescription}</Link></td>
                  <td className={tdClass}>{asset.propertyNumber || '—'}</td>
                  <td className={tdClass}><StatusBadge status={asset.condition} /></td>
                  <td className={tdClass}>{asset.custodianId ? 'Holder still accountable' : 'No assigned holder'}</td>
                  <td className={tdClass}><StatusChip status={statusLabels[asset.disposalStatus]} /></td>
                </tr>
              ))}</tbody>
            </table>
          </TableWrap>
          <Pager page={page} total={result.total} pageSize={DEFAULT_PAGE_SIZE} onPage={(next) => { setResult(undefined); setPage(next); }} noun="assets" />
        </> : <EmptyMessage>{search ? 'No flagged assets match your search.' : 'Nothing is flagged for disposal.'}</EmptyMessage>
      )}
    </Panel>
  );
}

type DisposalAction = 'recommendation' | 'decision' | 'completion';

function DisposalRecord({ assetId, mode }: Readonly<{ assetId: string; mode: Mode }>) {
  const [record, setRecord] = useState<DisposalCaseDetail>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    assetsApi.disposalCase(assetId).then(({ data }) => {
      if (active) setRecord(data);
    }).catch(async (err: unknown) => {
      const text = await apiErrorMessage(err, 'Could not load this disposal case.');
      if (active) setError(text);
    });
    return () => { active = false; };
  }, [assetId]);

  async function submit(event: FormEvent<HTMLFormElement>, action: DisposalAction) {
    event.preventDefault();
    if (saving || !record) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? '').trim();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      if (action === 'recommendation') {
        const { data } = await assetsApi.recordDisposalRecommendation(assetId, {
          recommendation: value('outcome') === 'proceed' ? 'proceed' : 'do_not_proceed',
          proposedMethod: value('method'),
          reviewDate: value('date'),
          minutesReference: value('reference'),
        });
        setRecord({ ...record, disposalCase: data });
        setMessage('Committee recommendation recorded.');
      } else if (action === 'decision' && record.disposalCase) {
        const { data } = await assetsApi.recordDisposalDecision(assetId, {
          caseId: record.disposalCase.id,
          decision: value('outcome') === 'approved' ? 'approved' : 'rejected',
          official: value('official'),
          decisionDate: value('date'),
          decisionReference: value('reference'),
        });
        setRecord({ ...record, disposalCase: data });
        setMessage('Official decision recorded.');
      } else if (action === 'completion' && record.disposalCase) {
        const { data: asset } = await assetsApi.updateLifecycle(assetId, {
          disposalCaseId: record.disposalCase.id,
          status: 'disposed',
          disposalDate: value('date'),
          disposalMethod: value('method'),
          disposalReference: value('reference'),
          disposalConfirmed: form.has('confirmed'),
        });
        setRecord({ ...record, asset, disposalCase: { ...record.disposalCase, status: 'completed' } });
        setMessage('Disposal recorded. The asset is now Disposed.');
        await assetsApi.disposalCase(assetId).then(({ data }) => setRecord(data)).catch(() => {});
      }
    } catch (err) {
      setError(await apiErrorMessage(err, 'Could not save the disposal case.'));
    } finally {
      setSaving(false);
    }
  }

  if (!record) return error ? <Notice tone="red">{error}</Notice> : <LoadingSkeleton rows={5} />;
  const { asset, reason, disposalCase } = record;
  const status = disposalCase?.status ?? 'awaiting_review';
  const completed = asset.status === 'disposed';
  const recommendation = disposalCase?.recommendation;
  const completion = disposalCase?.completion;
  const decision = disposalCase?.decision;
  const needsAssessment = asset.condition !== 'unserviceable';
  const action = mode === 'management'
    ? status === 'awaiting_review' ? 'recommendation' : null
    : status === 'pending_approval' ? 'decision' : status === 'approved' && !needsAssessment ? 'completion' : null;

  return (
    <>
      <Panel title={asset.itemDescription}>
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-3">
            {(!completed || disposalCase) && <StatusChip status={statusLabels[status]} />}
            <StatusBadge status={completed ? 'disposed' : asset.status} />
            <StatusBadge status={asset.condition} />
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <Fact label="Property number">{asset.propertyNumber || '—'}</Fact>
            <Fact label="Asset type">{asset.assetType}</Fact>
            <Fact label="Office / Section">{asset.officeOrSection || '—'}</Fact>
            <Fact label="Physical Location">{asset.officeLocation || '—'}</Fact>
            <Fact label="Flag reason">{reason || 'No flag reason recorded.'}</Fact>
          </dl>
          {mode === 'custodian' && !completed && (
            <Link href={`/asset-custodian/assets/${assetId}`} className="text-sm font-semibold text-blue-700 hover:underline">Open asset record</Link>
          )}
        </div>
      </Panel>
      {completed && !disposalCase && <Notice>No committee review was recorded for this historical disposal.</Notice>}
      {recommendation && <Panel title="Committee recommendation">
        <dl className="grid gap-3 p-4 text-sm sm:grid-cols-2">
          <Fact label="Recommendation">{recommendation.recommendation === 'proceed' ? 'Proceed' : 'Do not proceed'}</Fact>
          <Fact label="Proposed disposal method">{recommendation.proposedMethod}</Fact>
          <Fact label="Review date">{formatDate(recommendation.reviewDate)}</Fact>
          <Fact label="Minutes reference">{recommendation.minutesReference}</Fact>
        </dl>
      </Panel>}
      {decision && <Panel title="Authorized official’s decision">
        <dl className="grid gap-3 p-4 text-sm sm:grid-cols-2">
          <Fact label="Decision">{decision.decision === 'approved' ? 'Approved' : 'Rejected'}</Fact>
          <Fact label="Authorized official">{decision.official}</Fact>
          <Fact label="Decision date">{formatDate(decision.decisionDate)}</Fact>
          <Fact label="Decision reference">{decision.decisionReference}</Fact>
        </dl>
      </Panel>}
      {completion && <Panel title="Completed disposal">
        <dl className="grid gap-3 p-4 text-sm sm:grid-cols-2">
          <Fact label="Disposal date">{formatDate(completion.date)}</Fact>
          <Fact label="Actual method">{completion.method}</Fact>
          <Fact label="Completion document reference">{completion.reference}</Fact>
        </dl>
      </Panel>}
      {mode === 'custodian' && needsAssessment && !completed && <Notice tone="amber">Confirm the asset is unserviceable in the asset record before completing disposal.</Notice>}
      {message && <Notice tone="green">{message}</Notice>}
      {error && <Notice tone="red">{error}</Notice>}
      {!completed && action && (
        <DisposalForm key={action} action={action} saving={saving} proposedMethod={recommendation?.proposedMethod}
          minDate={action === 'decision' ? recommendation?.reviewDate : decision?.decisionDate} onSubmit={submit} />
      )}
    </>
  );
}

const formTitles = {
  recommendation: 'Record committee recommendation',
  decision: 'Record official decision',
  completion: 'Record completed disposal',
};

function DisposalForm({ action, saving, proposedMethod, minDate, onSubmit }: Readonly<{
  action: DisposalAction;
  saving: boolean;
  proposedMethod?: string;
  minDate?: string;
  onSubmit: (event: FormEvent<HTMLFormElement>, action: DisposalAction) => Promise<void>;
}>) {
  const title = formTitles[action];
  const isRecommendation = action === 'recommendation';
  const isDecision = action === 'decision';
  return (
    <Panel title={title}>
      <form onSubmit={(event) => { void onSubmit(event, action); }} className="p-4">
        <fieldset disabled={saving} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {action !== 'completion' && <Field label={isRecommendation ? 'Recommendation' : 'Final decision'}>
              <select name="outcome" required defaultValue="" className={controlClass}>
                <option value="">Choose an outcome</option>
                {isRecommendation ? <><option value="proceed">Proceed</option><option value="do_not_proceed">Do not proceed</option></>
                  : <><option value="approved">Approved</option><option value="rejected">Rejected</option></>}
              </select>
            </Field>}
            {isDecision ? <Field label="Authorized official’s name or title">
              <input name="official" maxLength={160} required className={controlClass} />
            </Field> : <Field label={isRecommendation ? 'Proposed disposal method' : 'Actual disposal method'}>
              <input name="method" maxLength={100} required defaultValue={action === 'completion' ? proposedMethod : undefined} className={controlClass} />
            </Field>}
            <Field label={isRecommendation ? 'Review date' : isDecision ? 'Decision date' : 'Disposal date'}>
              <DateField name="date" required min={minDate} />
            </Field>
            <Field label={isRecommendation ? 'Minutes reference' : isDecision ? 'Decision reference' : 'Completion document reference'}>
              <input name="reference" maxLength={200} required className={controlClass} />
            </Field>
          </div>
          {action === 'completion' && <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="confirmed" required /> Disposal has been completed.
          </label>}
          <button type="submit" className={buttonClass()}>{saving ? 'Saving…' : title}</button>
        </fieldset>
      </form>
    </Panel>
  );
}

function Field({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <label className="block space-y-1 text-sm font-semibold"><span>{label}</span>{children}</label>;
}

function Fact({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <div><dt className="font-semibold text-slate-700">{label}</dt><dd className="break-words text-slate-950">{children}</dd></div>;
}
