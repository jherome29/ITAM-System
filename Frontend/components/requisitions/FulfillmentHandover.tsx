'use client';

import { useEffect, useState } from 'react';
import { CenteredModal } from '@/components/ui/CenteredModal';
import { InventoryTagCamera } from '@/components/assets/InventoryTagCamera';
import { Notice } from '@/components/ui/Notice';
import { assetsApi, type Asset } from '@/lib/api/assets';
import { requisitionsApi, type Requisition, type RequisitionItem } from '@/lib/api/requisitions';
import { matchesRequisitionCatalogueItem, normalizeInventoryText } from '../../../packages/shared/src/catalogue-match';
import { isCataloguePicked, unitChoices } from '@/lib/requisitions/unit-choices';

const isSupply = (item: RequisitionItem) => item.assetType === 'Supplies' || item.assetClass === 'IES';
const stockType = (item: RequisitionItem) => isSupply(item) ? 'Supplies' : item.assetType;
const control = 'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50';
// Past this many other units, a described line asks for a search before listing them.
const OTHER_UNITS_LIST_LIMIT = 20;

type Slot = { item: RequisitionItem; key: string; index: number };
type Inventory = Record<string, Asset[]>;

function matchingInventory(item: RequisitionItem, inventory: Inventory) {
  return (inventory[stockType(item)] ?? []).filter((asset) => matchesRequisitionCatalogueItem(item, asset));
}

// Only a line picked from the old catalogue names one exact item, so only it is
// filled in automatically. A described line always lets the custodian choose.
function automaticSelections(slots: Slot[], inventory: Inventory) {
  const groups = new Map<string, Slot[]>();
  for (const slot of slots.filter((s) => isCataloguePicked(s.item))) {
    const key = JSON.stringify([
      stockType(slot.item), normalizeInventoryText(slot.item.itemDescription),
      slot.item.assetClass ?? null, slot.item.catalogueBrand ?? null,
    ]);
    const group = groups.get(key) ?? [];
    group.push(slot);
    groups.set(key, group);
  }

  const selections: Record<string, Asset> = {};
  for (const group of groups.values()) {
    const item = group[0].item;
    const matches = matchingInventory(item, inventory);
    if (isSupply(item)) {
      const total = group.reduce((quantity, slot) => quantity + slot.item.quantity, 0);
      const smallestOrder = Math.min(...group.map((slot) => slot.item.quantity));
      const candidates = matches.filter((asset) => asset.quantity >= smallestOrder);
      if (candidates.length === 1 && candidates[0].quantity >= total) {
        for (const slot of group) selections[slot.key] = candidates[0];
      }
    } else if (group.length === 1 && matches.length === 1 &&
      !Object.values(selections).some((asset) => asset.id === matches[0].id)) {
      selections[group[0].key] = matches[0];
    }
  }
  return selections;
}

const inventoryLabel = (asset: Asset, supply: boolean) =>
  [asset.itemDescription, asset.propertyNumber, asset.serialNumber, asset.brand, supply ? `${asset.quantity} on hand` : asset.assetClass].filter(Boolean).join(' · ');

async function availableInventory(type: string) {
  const load = (page: number) => assetsApi.list(page, 100, undefined, 'available', type);
  const { data: first } = await load(1);
  const records = [...first.data];
  for (let page = 2; page <= (first.totalPages ?? 1); page++) {
    records.push(...(await load(page)).data.data);
  }
  return records.filter((asset) => asset.condition === 'serviceable' &&
    (type === 'Supplies' ? asset.assetClass === 'IES' : asset.assetClass !== 'IES' && !asset.custodianId))
    .sort((a, b) => a.itemDescription.localeCompare(b.itemDescription));
}

export function FulfillmentHandover({ id, requestNumber, onClose, onFulfilled }: Readonly<{
  id: string;
  requestNumber: string;
  onClose: () => void;
  onFulfilled: () => void;
}>) {
  const [request, setRequest] = useState<Requisition>();
  const [inventory, setInventory] = useState<Inventory>({});
  const [manualPicks, setManualPicks] = useState<Record<string, string>>({});
  const [searches, setSearches] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkingTag, setCheckingTag] = useState(false);

  useEffect(() => {
    let current = true;
    requisitionsApi.getOne(id).then(async ({ data: details }) => {
      const types = [...new Set(details.items.map(stockType))];
      const stocks = await Promise.all(types.map(async (type) => [type, await availableInventory(type)] as const));
      if (!current) return;
      setInventory(Object.fromEntries(stocks));
      setRequest(details);
    }).catch(() => { if (current) setLoadError(true); });
    return () => { current = false; };
  }, [id]);

  const slots = (request?.items ?? []).flatMap((item) =>
    Array.from({ length: isSupply(item) ? 1 : item.quantity }, (_, index) => ({
      item, key: `${item.id}-${index}`, index,
    })),
  );
  const automatic = automaticSelections(slots, inventory);
  const picks = { ...manualPicks, ...Object.fromEntries(Object.entries(automatic).map(([key, asset]) => [key, asset.id])) };
  const canSubmit = slots.length > 0 && slots.every(({ key }) => Boolean(picks[key]));

  const selectTag = async (slot: Slot, tag: string, eligible: Asset[]) => {
    setCheckingTag(true);
    setError('');
    setManualPicks((current) => ({ ...current, [slot.key]: '' }));
    try {
      const { data: asset } = await assetsApi.findByInventoryTag(tag);
      if (!eligible.some((candidate) => candidate.id === asset.id) ||
        asset.status !== 'available' || asset.condition !== 'serviceable' || asset.custodianId ||
        asset.assetType !== slot.item.assetType ||
        (isCataloguePicked(slot.item) && !matchesRequisitionCatalogueItem(slot.item, asset))) {
        setError('This tag does not identify an available matching unit for this request.');
        return;
      }
      setManualPicks((current) => ({ ...current, [slot.key]: asset.id }));
    } catch {
      setError('Could not identify a unit from that tag. Try again or choose its property number.');
    } finally {
      setCheckingTag(false);
    }
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || checkingTag || !canSubmit) return;
    setError('');
    setBusy(true);
    try {
      await requisitionsApi.fulfill(id, {
        recordHandover: true,
        fulfilledItems: slots.map(({ item, key }) => ({ requisitionItemId: item.id, assetId: picks[key] })),
      });
      onFulfilled();
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string | string[] } } }).response?.data?.message;
      setError((Array.isArray(message) ? message.join(' · ') : message) || 'Could not record the handover. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const close = () => { if (!busy) onClose(); };
  return (
    <CenteredModal open title={`Fulfill ${requestNumber}`} onClose={close}>
      {loadError && <p role="alert" className="text-sm text-red-700">Could not load this request or its inventory. Close and reopen to try again.</p>}
      {!request && !loadError && <p role="status" className="text-sm text-slate-600">Loading available inventory…</p>}
      {request && (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-slate-700">Confirm the inventory handed over to <strong>{request.requester?.name ?? 'the requester'}</strong>.</p>
          {slots.map(({ item, key, index }) => {
            const supply = isSupply(item);
            const label = item.itemDescription + (supply ? ` · Qty ${item.quantity}` : item.quantity > 1 ? ` · Unit ${index + 1} of ${item.quantity}` : '');
            const query = normalizeInventoryText(searches[key] ?? '');
            const free = (asset: Asset) => {
              const otherPicks = slots.filter((slot) => slot.key !== key && picks[slot.key] === asset.id);
              return supply
                ? asset.quantity >= item.quantity + otherPicks.reduce((total, slot) => total + slot.item.quantity, 0)
                : !otherPicks.length;
            };
            const choices = unitChoices(item, inventory[stockType(item)] ?? []);
            const suggested = choices.suggested.filter(free);
            const others = choices.others.filter(free);
            const eligible = [...suggested, ...others];
            // A long list of other units waits for a search; a short one is listed whole.
            const manualSearch = others.length > OTHER_UNITS_LIST_LIMIT;
            const shownOthers = manualSearch ? others.filter((asset) => asset.id === picks[key] ||
              (query.length >= 2 && [asset.itemDescription, asset.propertyNumber, asset.serialNumber, asset.itemCode]
                .some((value) => value && normalizeInventoryText(value).includes(query)))) : others;
            const options = [...suggested, ...shownOthers];
            const grouped = !isCataloguePicked(item) && suggested.length > 0 && shownOthers.length > 0;

            if (automatic[key]) {
              return (
                <div key={key} className="space-y-1.5">
                  <p className="text-sm font-semibold text-slate-800">{label}</p>
                  <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                    {inventoryLabel(automatic[key], supply)}
                  </p>
                </div>
              );
            }

            return (
              <div key={key} className="space-y-2">
                {manualSearch && (
                  <label className="block space-y-1.5 text-sm text-slate-700">
                    <span>{suggested.length ? `Other available units for ${label}` : `No unit matches the description for ${label}`}: search by model, property number, or serial number.</span>
                    <input type="search" value={searches[key] ?? ''} disabled={busy || checkingTag} className={control}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSearches((current) => ({ ...current, [key]: value }));
                        setManualPicks((current) => ({ ...current, [key]: '' }));
                      }} />
                  </label>
                )}
                <label className="block space-y-1.5 text-sm font-semibold text-slate-800">
                  <span>{label}</span>
                  <select required value={picks[key] ?? ''} disabled={busy || checkingTag || !options.length} className={control}
                    onChange={(event) => {
                      setError('');
                      setManualPicks((current) => ({ ...current, [key]: event.target.value }));
                    }}>
                    <option value="">{options.length ? supply ? 'Choose a stock record' : 'Choose a property or serial number'
                      : manualSearch && query.length < 2 ? 'Search inventory to see options'
                      : supply ? 'No matching stock record has enough units' : 'No available matching units'}</option>
                    {grouped ? <>
                      <optgroup label="Matches the description">
                        {suggested.map((asset) => <option key={asset.id} value={asset.id}>{inventoryLabel(asset, supply)}</option>)}
                      </optgroup>
                      <optgroup label="Other available units">
                        {shownOthers.map((asset) => <option key={asset.id} value={asset.id}>{inventoryLabel(asset, supply)}</option>)}
                      </optgroup>
                    </> : options.map((asset) => <option key={asset.id} value={asset.id}>{inventoryLabel(asset, supply)}</option>)}
                  </select>
                </label>
                {!supply && eligible.length > 0 && (
                  <InventoryTagCamera disabled={busy || checkingTag}
                    onScan={(tag) => void selectTag({ item, key, index }, tag, eligible)} />
                )}
              </div>
            );
          })}
          {checkingTag && <p role="status" className="text-sm text-slate-600">Checking the inventory tag…</p>}
          {error && <Notice tone="red">{error}</Notice>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} disabled={busy} className="rounded-md border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">Cancel</button>
            <button type="submit" disabled={busy || checkingTag || !canSubmit} className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? 'Recording…' : 'Confirm handover'}
            </button>
          </div>
        </form>
      )}
    </CenteredModal>
  );
}
