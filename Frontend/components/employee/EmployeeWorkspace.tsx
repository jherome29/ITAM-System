'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardList, FileWarning, PackageCheck, Plus, Search } from 'lucide-react';
import { CenteredModal } from '@/components/ui/CenteredModal';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { Toast } from '@/components/ui/Toast';
import { usePrintPrompt } from '@/components/shared/RecordPrints';
import { AdminPageHeader, MetricCard, Panel, PrimaryButton, SearchToolbar, SecondaryButton, StatusChip, TableWrap, tdClass, tdNoWrapClass, thClass } from '@/components/admin/AdminUi';
import { assetsApi, type Asset, type CatalogueItem } from '@/lib/api/assets';
import { requisitionsApi, type Requisition } from '@/lib/api/requisitions';
import { catalogueItemKey } from '@/components/requisitions/CatalogueItemPicker';
import { ClampText } from '@/components/ui/ClampText';
import { Pager } from '@/components/ui/Pager';
import { usePaged } from '@/lib/use-paged';
import { collectAllPages } from '@/lib/api/collect-pages';
import { RequisitionForm } from '@/components/requisitions/RequisitionForm';
import { formatAvailability } from '@/lib/requisitions/catalogue-items';
import { formatDate, formatDateTime, requisitionStatusLabel, requisitionTypeLabel } from '@/lib/requisitions/requisition-view';
import { RequisitionDetailView } from '@/components/requisitions/RequisitionDetailView';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { assetRequestsApi, type AssetRequest } from '@/lib/api/asset-requests';
import { ALL_REQUEST_TYPES, REQUEST_STATUS_LABEL, REQUEST_STATUS_TONE, REQUEST_TYPE_LABEL, isOpen } from '@/lib/asset-requests/asset-request-rules';
import { AssetRequestForm } from '@/components/asset-requests/AssetRequestForm';
import { AssetRequestDetail } from '@/components/asset-requests/AssetRequestDetail';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { MyAssignedAssets } from '@/components/assets/MyAssignedAssets';
import { EmployeeDashboard } from './EmployeeDashboard';
import { buttonClass } from '@/components/ui/buttons';
import { Notice } from '@/components/ui/Notice';
import { EmptyMessage, EmptyRow } from '@/components/ui/EmptyRow';

type EmployeeSlug = 'dashboard' | 'catalogue' | 'requisitions' | 'new-requisition' | 'assigned-assets' | 'returns-incidents';

export function EmployeeWorkspace({ slug, openId, returnAssetId, catalogueQuery }: Readonly<{ slug: EmployeeSlug; openId?: string; returnAssetId?: string; catalogueQuery?: string }>) {
  if (slug === 'dashboard') return <EmployeeDashboard />;
  if (slug === 'catalogue') return <EmployeeCatalogue key={catalogueQuery ?? ''} initialSearch={catalogueQuery} />;
  if (slug === 'requisitions' || slug === 'new-requisition') return <EmployeeRequisitions initialCreateOpen={slug === 'new-requisition'} openId={openId} />;
  if (slug === 'assigned-assets') return <MyAssignedAssets eyebrow="Employee Workspace" centeredDialogs />;
  return <EmployeeIncidents openId={openId} returnAssetId={returnAssetId} />;
}

function EmployeeHeader({ title, detail, action }: Readonly<{ title: string; detail: string; action?: React.ReactNode }>) {
  return <AdminPageHeader eyebrow="Employee Workspace" title={title} detail={detail} action={action} />;
}

// Conditions that genuinely warrant an employee's attention before requesting the item —
// mirrors packages/shared/src/enums AssetCondition minus SERVICEABLE.
const ATTENTION_CONDITIONS = new Set(['unserviceable', 'for_repair', 'for_disposal']);

const CATALOGUE_FILTERS = ['All', 'ICT', 'Fixed', 'Supplies', 'PPE', 'SEP', 'IES'];
const REQUISITION_FILTERS = [
  'All',
  ...['pending_supervisor', 'pending_fulfillment', 'on_hold', 'fulfilled', 'rejected', 'cancelled'].map((value) => ({ value, label: requisitionStatusLabel(value) })),
  ...['new', 'replacement', 'repair', 'supply'].map((value) => ({ value, label: requisitionTypeLabel(value) })),
];
const TYPE_FILTERS = new Set(['ICT', 'Fixed', 'Supplies']);
// The most grouped items the API returns in one answer (CATALOGUE_ITEMS_MAX in the backend); a full
// answer means there may be more, so the page says so instead of claiming it is the whole list.
const CATALOGUE_LIMIT = 100;

function EmployeeCatalogue({ initialSearch = '' }: Readonly<{ initialSearch?: string }>) {
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(initialSearch);
  const [filter, setFilter] = useState('All');
  const [selected, setSelected] = useState<CatalogueItem | null>(null);
  const [requested, setRequested] = useState<string[]>([]);
  const [toast, setToast] = useState('');
  const { ask: askToPrint, prompt: printPrompt } = usePrintPrompt();

  useEffect(() => {
    // Grouped, available-only inventory; search and filter run server-side so
    // the page stays correct at full inventory scale.
    let cancelled = false;
    const timer = window.setTimeout(() => {
      assetsApi.catalogueItems({
        search: search.trim() || undefined,
        assetType: TYPE_FILTERS.has(filter) ? filter : undefined,
        assetClass: filter !== 'All' && !TYPE_FILTERS.has(filter) ? filter : undefined,
        limit: CATALOGUE_LIMIT,
      })
        .then((res) => !cancelled && setItems(res.data))
        .catch(() => {})
        .finally(() => !cancelled && setLoading(false));
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [search, filter]);

  const paged = usePaged(items, `${search}|${filter}`);
  const unitsOf = (type: string) => items.filter((i) => i.assetType === type).reduce((sum, i) => sum + i.available, 0);

  return <div className="space-y-5"><EmployeeHeader title="Asset Catalogue" detail="Browse assets and supplies available for requisition. Availability is confirmed by the responsible custodian after approval." />
    <div className="grid gap-3 sm:grid-cols-3"><MetricCard label="Requestable items" value={String(items.length)} detail="Distinct items matching your filters" tone="blue" icon={Search} /><MetricCard label="ICT units available" value={String(unitsOf('ICT'))} detail="Subject to fulfillment check" tone="green" icon={PackageCheck} /><MetricCard label="Needs attention" value={String(items.filter((i) => i.conditions.some((c) => ATTENTION_CONDITIONS.has(c))).length)} detail="Flagged condition — verify before requesting" tone="amber" icon={AlertTriangle} /></div>
    <SearchToolbar value={search} onChange={setSearch} filterLabel="All catalogue items" filterValue={filter} filterOptions={CATALOGUE_FILTERS} onFilterChange={setFilter} />
    {loading ? <Panel title="Request Catalogue" detail="Loading catalogue…"><div className="p-4"><LoadingSkeleton rows={8} /></div></Panel> : items.length === 0 ? <Panel title="Request Catalogue" detail="0 items match your filters"><EmptyMessage>No catalogue items are currently available for requisition.</EmptyMessage></Panel> : <Panel title="Request Catalogue" detail={items.length >= CATALOGUE_LIMIT ? `Showing the first ${CATALOGUE_LIMIT} items — search to narrow the list` : `${items.length} items match your filters`}><TableWrap><table className="min-w-[900px] w-full"><thead><tr><th className={thClass}>Item</th><th className={thClass}>Class</th><th className={thClass}>Type</th><th className={thClass}>Availability</th><th className={thClass}>Location</th><th className={thClass}>Condition</th><th className={`${thClass} text-right`}>Request</th></tr></thead><tbody>{paged.pageItems.map((item) => { const key = catalogueItemKey(item); return <tr key={key} className="hover:bg-slate-50"><td className={tdClass}><p className="font-bold text-slate-950"><ClampText lines={2}>{item.itemDescription}</ClampText></p><p className="text-xs text-slate-500"><ClampText lines={1}>{[item.brand, item.itemCode].filter(Boolean).join(' · ')}</ClampText></p></td><td className={tdClass}>{item.assetClass}</td><td className={tdClass}>{item.assetType}</td><td className={tdClass}><span className="font-semibold text-emerald-700">{formatAvailability(item)}</span></td><td className={tdClass}><ClampText lines={2}>{item.locations.join(' · ')}</ClampText></td><td className={tdClass}>{item.conditions.length ? <span className="flex flex-wrap gap-1">{item.conditions.map((c) => <StatusBadge key={c} status={c} />)}</span> : <StatusChip status="Unspecified" />}</td><td className={`${tdClass} text-right`}><button type="button" disabled={requested.includes(key)} onClick={() => setSelected(item)} className={buttonClass({ variant: requested.includes(key) ? 'success' : 'primary', size: 'sm' })}>{requested.includes(key) ? 'Requested' : 'Request item'}</button></td></tr>; })}</tbody></table></TableWrap><Pager page={paged.page} total={paged.total} pageSize={paged.size} onPage={paged.setPage} noun="items" /></Panel>}
    <CenteredModal open={Boolean(selected)} title={selected ? `Request ${selected.itemDescription}` : 'Request item'} description="Complete the details below to submit this item for approval." onClose={() => setSelected(null)}>{selected && <RequisitionForm defaultItem={selected} onSubmit={(created) => { setRequested((current) => [...current, catalogueItemKey(selected)]); setSelected(null); setToast(`${selected.itemDescription} request ${created.requestNumber} was submitted for approval.`); askToPrint('requisition', created.id, created.requestNumber); }} />}</CenteredModal><Toast message={toast} />{printPrompt}</div>;
}

function EmployeeRequisitions({ initialCreateOpen = false, openId }: Readonly<{ initialCreateOpen?: boolean; openId?: string }>) {
  const router = useRouter();
  const [requests, setRequests] = useState<Requisition[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const [creating, setCreating] = useState(initialCreateOpen);
  const [selected, setSelected] = useState<Requisition | null>(null);
  const [linkedResult, setLinkedResult] = useState<{ id: string; request: Requisition | null } | null>(null);
  const [toast, setToast] = useState('');
  const { ask: askToPrint, prompt: printPrompt } = usePrintPrompt();

  useEffect(() => {
    // Every page: mine() answers 15 at a time, so an employee with more requests than that used to
    // see only the newest 15 and a wrong "Total requests".
    collectAllPages<Requisition>((page, limit) => requisitionsApi.mine(page, limit).then((res) => ({ data: res.data.data, total: res.data.total })))
      .then(setRequests)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!openId) return;
    let current = true;
    requisitionsApi.getOne(openId)
      .then((res) => { if (current) setLinkedResult({ id: openId, request: res.data }); })
      .catch(() => { if (current) setLinkedResult({ id: openId, request: null }); });
    return () => { current = false; };
  }, [openId]);

  const linked = openId && linkedResult?.id === openId ? linkedResult : null;
  const detail = selected ?? linked?.request;
  const closeDetail = () => {
    setSelected(null);
    if (openId) router.replace('/employee/requisitions', { scroll: false });
  };

  const rows = requests.filter((request) => {
    const matchesFilter = filter === 'All' || request.status === filter || request.requisitionType === filter;
    const haystack = [request.requestNumber, request.status, request.requisitionType, request.justification, ...(request.items ?? []).map((item) => item.itemDescription)].join(' ').toLowerCase();
    return matchesFilter && haystack.includes(search.toLowerCase());
  });

  const paged = usePaged(rows, `${search}|${filter}`);

  const handleCreate = (created: Requisition) => { setRequests((current) => [created, ...current]); setCreating(false); setToast(`${created.requestNumber} was submitted for approval.`); askToPrint('requisition', created.id, created.requestNumber); };

  return <div className="space-y-5"><EmployeeHeader title="My Requisitions" detail="Create requests and track approval, fulfillment, remarks, and lifecycle progress." action={<PrimaryButton icon={Plus} onClick={() => setCreating(true)}>New requisition</PrimaryButton>} />
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><MetricCard label="Total requests" value={String(requests.length)} detail="Your records only" tone="blue" icon={ClipboardList} /><MetricCard label="Pending approval" value={String(requests.filter((item) => item.status === 'pending_supervisor').length)} detail="Awaiting supervisor decision" tone="amber" icon={CalendarClock} /><MetricCard label="On hold" value={String(requests.filter((item) => item.status === 'on_hold').length)} detail="Asset unavailable — Asset Custodian notified" tone="red" icon={FileWarning} /><MetricCard label="Fulfilled" value={String(requests.filter((item) => item.status === 'fulfilled').length)} detail="Issued or completed" tone="green" icon={CheckCircle2} /></div>
    <SearchToolbar value={search} onChange={setSearch} filterLabel="All requisitions" filterValue={filter} filterOptions={REQUISITION_FILTERS} onFilterChange={setFilter} />
    {loading ? <Panel title="Requisition History" detail="Loading your requisitions…"><div className="p-4"><LoadingSkeleton rows={6} /></div></Panel> : rows.length === 0 ? <Panel title="Requisition History" detail="0 requests match your filters"><EmptyMessage>You have not submitted any requisitions yet.</EmptyMessage></Panel> : <Panel title="Requisition History" detail={`${rows.length} requests shown`}><TableWrap><table className="min-w-[1000px] w-full"><thead><tr><th className={thClass}>Request</th><th className={thClass}>Type</th><th className={thClass}>Quantity</th><th className={thClass}>Required date</th><th className={thClass}>Approving officer</th><th className={thClass}>Last update</th><th className={thClass}>Status</th></tr></thead><tbody>{paged.pageItems.map((request) => { const items = request.items ?? []; const primaryItem = items[0]?.itemDescription ?? 'Requisition'; const extraItems = items.length > 1 ? ` +${items.length - 1} more` : ''; const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0); return <tr key={request.id} className="hover:bg-slate-50"><td className={tdClass}><button type="button" onClick={() => setSelected(request)} className="text-left"><span className="block font-bold text-slate-950"><ClampText lines={2}>{`${primaryItem}${extraItems}`}</ClampText></span><span className="text-xs text-slate-500">{request.requestNumber}</span></button></td><td className={tdClass}>{requisitionTypeLabel(request.requisitionType)}</td><td className={tdClass}>{totalQuantity}</td><td className={tdClass}>{formatDate(request.requiredDate)}</td><td className={tdClass}>{request.approver?.name ?? 'Not yet assigned'}</td><td className={tdClass}>{formatDateTime(request.updatedAt)}</td><td className={tdClass}><StatusBadge status={request.status} label={requisitionStatusLabel(request.status)} /></td></tr>; })}</tbody></table></TableWrap><Pager page={paged.page} total={paged.total} pageSize={paged.size} onPage={paged.setPage} noun="requests" /></Panel>}
    <CenteredModal open={creating} title="New requisition" description="Provide the request details and justification for approval." onClose={() => setCreating(false)}><RequisitionForm onSubmit={handleCreate} /></CenteredModal>
    <CenteredModal open={Boolean(selected || openId)} title={detail?.requestNumber ?? 'Requisition details'} onClose={closeDetail}>
      {detail ? <RequisitionDetailView request={detail} /> : linked
        ? <Notice tone="red">Could not open this requisition.</Notice>
        : <LoadingSkeleton rows={5} />}
    </CenteredModal><Toast message={toast} />{printPrompt}</div>;
}


// Live "Returns & Incidents" — every return / incident request the user filed,
// with status, attachments and the custodian's decisions. `openId` comes from a
// notification deep-link and opens that request's drawer on arrival.
function EmployeeIncidents({ openId, returnAssetId }: Readonly<{ openId?: string; returnAssetId?: string }>) {
  const router = useRouter();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [requests, setRequests] = useState<AssetRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<AssetRequest | null>(null);
  const [cancelling, setCancelling] = useState<AssetRequest | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const [toast, setToast] = useState('');
  const { ask: askToPrint, prompt: printPrompt } = usePrintPrompt();

  const load = useCallback(
    () => Promise.all([assetsApi.mine(), assetRequestsApi.mine()]).then(([a, r]) => { setAssets(a.data); setRequests(r.data); return r.data; }),
    [],
  );
  useEffect(() => {
    load().catch(() => setError('Could not load your requests. Please refresh the page.')).finally(() => setLoading(false));
  }, [load]);

  const handledOpenId = useRef<string | null>(null);
  useEffect(() => {
    if (!openId || loading || handledOpenId.current === openId) return;
    handledOpenId.current = openId;
    assetRequestsApi.getOne(openId).then((res) => setSelected(res.data)).catch(() => setError('That request could not be found.'));
  }, [openId, loading]);

  const notify = (message: string) => { setToast(message); window.setTimeout(() => setToast(''), 2600); };

  const confirmCancel = async () => {
    if (!cancelling) return;
    try {
      const res = await assetRequestsApi.cancel(cancelling.id);
      notify(`${cancelling.requestNumber} cancelled.`);
      askToPrint('asset_request', cancelling.id, cancelling.requestNumber);
      if (selected?.id === res.data.id) setSelected(res.data);
      await load();
    } catch {
      notify('Could not cancel the request. Please try again.');
    } finally {
      setCancelling(null);
    }
  };

  const filters = ['All', 'Open', ...ALL_REQUEST_TYPES.map((t) => REQUEST_TYPE_LABEL[t]), 'Completed', 'Rejected', 'Cancelled'];
  const rows = requests.filter((r) => {
    if (filter === 'Open' && !isOpen(r)) return false;
    if (['Completed', 'Rejected', 'Cancelled'].includes(filter) && r.status !== filter.toLowerCase()) return false;
    if (ALL_REQUEST_TYPES.some((t) => REQUEST_TYPE_LABEL[t] === filter) && REQUEST_TYPE_LABEL[r.type] !== filter) return false;
    return [r.requestNumber, r.asset?.itemDescription, r.details, REQUEST_TYPE_LABEL[r.type]].join(' ').toLowerCase().includes(search.toLowerCase());
  });
  const paged = usePaged(rows, `${search}|${filter}`);
  const hasIssued = assets.some((a) => a.status === 'issued');
  const returnAsset = returnAssetId && !loading && !error
    ? assets.find((a) => a.id === returnAssetId && a.status === 'issued')
    : undefined;
  const closeForm = () => {
    setCreating(false);
    if (returnAssetId) router.replace('/employee/returns-incidents', { scroll: false });
  };

  return <div className="space-y-5"><EmployeeHeader title="Returns & Incidents" detail="Return an asset or report a repair, damage, loss or theft involving property assigned to you." action={<PrimaryButton icon={Plus} disabled={!hasIssued} onClick={() => setCreating(true)}>File report</PrimaryButton>} />
    <div className="border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">For loss or theft, notify your supervisor and the responsible custodian immediately in addition to filing this report.</div>
    {error && <Notice tone="red">{error}</Notice>}
    {returnAssetId && !loading && !error && !returnAsset && (
      <Notice tone="amber">This asset is no longer listed under your issued assets. Check My Assigned Assets for your current assignments.</Notice>
    )}
    <SearchToolbar value={search} onChange={setSearch} filterLabel="All requests" filterValue={filter} filterOptions={filters} onFilterChange={setFilter} />
    <Panel title="My Requests" detail={loading ? 'Loading…' : `${rows.length} of ${requests.length} requests`}>
      {loading ? <div className="p-4"><LoadingSkeleton rows={4} /></div> : <TableWrap><table className="min-w-[760px] w-full"><thead><tr><th className={thClass}>Request</th><th className={thClass}>Type</th><th className={thClass}>Asset</th><th className={thClass}>Filed</th><th className={thClass}>Status</th><th className={thClass} /></tr></thead><tbody>
        {paged.pageItems.map((r) => <tr key={r.id}>
          <td className={`${tdNoWrapClass} font-bold text-slate-950`}>{r.requestNumber}</td>
          <td className={tdClass}>{REQUEST_TYPE_LABEL[r.type]}</td>
          <td className={tdClass}><ClampText>{r.asset?.itemDescription}</ClampText></td>
          <td className={tdNoWrapClass}>{formatDateTime(r.createdAt)}</td>
          <td className={tdClass}><StatusChip status={REQUEST_STATUS_LABEL[r.status]} tone={REQUEST_STATUS_TONE[r.status]} /></td>
          <td className={`${tdClass} text-right`}><SecondaryButton onClick={() => setSelected(r)}>View</SecondaryButton></td>
        </tr>)}
        {rows.length === 0 && <EmptyRow colSpan={6}>No requests yet.</EmptyRow>}
      </tbody></table></TableWrap>}
      <Pager page={paged.page} total={paged.total} pageSize={paged.size} onPage={paged.setPage} noun="requests" />
    </Panel>
    <CenteredModal open={creating || Boolean(returnAsset)} title={returnAsset ? 'Request return' : 'File return or incident report'} onClose={closeForm}>
      {(creating || returnAsset) && <AssetRequestForm
        key={returnAsset?.id ?? 'report'}
        assets={assets}
        myRequests={requests}
        fixedAssetId={returnAsset?.id}
        fixedType={returnAsset ? 'return' : undefined}
        onSubmitted={(r) => { closeForm(); notify(`${r.requestNumber} submitted — the ${r.custodianLabel ?? 'custodian'} has been notified.`); askToPrint('asset_request', r.id, r.requestNumber); void load(); }}
      />}
    </CenteredModal>
    <CenteredModal open={Boolean(selected)} title={selected?.requestNumber ?? 'Request'} onClose={() => setSelected(null)}>
      {selected && <div className="space-y-4">
        <AssetRequestDetail request={selected} audience="requester" />
        {selected.type === 'return' && selected.status === 'completed' && (
          <Link href="/employee/requisitions/new" className="text-sm font-semibold text-blue-700 hover:underline">
            Still need an item? Submit a new requisition
          </Link>
        )}
        {isOpen(selected) && <SecondaryButton onClick={() => setCancelling(selected)}>Cancel request</SecondaryButton>}
      </div>}
    </CenteredModal>
    <ConfirmDialog open={Boolean(cancelling)} title={`Cancel ${cancelling?.requestNumber ?? ''}?`} detail="The custodian will be notified that you no longer need this request." confirmLabel="Cancel request" cancelLabel="Keep request" onConfirm={() => void confirmCancel()} onCancel={() => setCancelling(null)} />
    <Toast message={toast} />
    {printPrompt}
  </div>;
}
