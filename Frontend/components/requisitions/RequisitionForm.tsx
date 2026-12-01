'use client';

import { useState } from 'react';
import { Send } from 'lucide-react';
import { Field, inputClass, PrimaryButton } from '@/components/admin/AdminUi';
import { requisitionsApi, type CreateRequisitionDto, type Requisition } from '@/lib/api/requisitions';
import { MAX_REQUEST_QUANTITY } from '@/lib/requisitions/catalogue-items';
import { localToday } from '@/lib/dates';
import { DateField } from '@/components/ui/DateField';
import { Chip } from '@/components/ui/Chip';
import { Notice } from '@/components/ui/Notice';
import { EmployeeItemPicker } from './EmployeeItemPicker';

// Shared by every requester. Employees can use catalogue names as a starting
// point for non-ICT descriptions. The Asset Custodian matches the request.
// Submits directly to POST /v1/requisitions with a single line item.
export interface RequisitionFormValues {
  justification: string;
  requiredDate: string;
  itemDescription: string;
  quantity: string;
  assetType: string;
}

export type DerivedRequisitionType = 'new' | 'supply';

export const REQUISITION_TYPE_LABEL: Record<DerivedRequisitionType, string> = {
  new: 'New item',
  supply: 'Supply',
};

/** The asset types, in the words a requester uses. */
export const REQUEST_CATEGORIES: ReadonlyArray<{ value: 'ICT' | 'Fixed' | 'Supplies'; label: string }> = [
  { value: 'ICT', label: 'Computer / IT equipment' },
  { value: 'Fixed', label: 'Furniture / office equipment' },
  { value: 'Supplies', label: 'Office supplies' },
];

/** Requests for office supplies are supply requisitions; anything else is a new item. */
export function deriveRequisitionType(assetType: string): DerivedRequisitionType {
  return assetType === 'Supplies' ? 'supply' : 'new';
}

export function buildCreateRequisitionDto(v: RequisitionFormValues): CreateRequisitionDto {
  return {
    requisitionType: deriveRequisitionType(v.assetType),
    justification: v.justification,
    requiredDate: v.requiredDate,
    items: [{
      itemDescription: v.itemDescription,
      quantity: Number(v.quantity),
      assetType: v.assetType,
      justification: v.justification,
    }],
  };
}

export function RequisitionForm({
  onSubmit,
  showEmployeeItemNames = false,
}: Readonly<{
  onSubmit: (created: Requisition) => void;
  showEmployeeItemNames?: boolean;
}>) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [assetType, setAssetType] = useState(showEmployeeItemNames ? 'Fixed' : 'ICT');
  const [itemDescription, setItemDescription] = useState('');
  const [pickedName, setPickedName] = useState<string>();

  const changeCategory = (category: string) => {
    setAssetType(category);
    if (itemDescription === pickedName) setItemDescription('');
    setPickedName(undefined);
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const data = new FormData(event.currentTarget);
    const dto = buildCreateRequisitionDto({
      assetType,
      itemDescription: String(data.get('itemDescription')).trim(),
      quantity: String(data.get('quantity')),
      requiredDate: String(data.get('requiredDate')),
      justification: String(data.get('justification')),
    });
    setSubmitting(true);
    try {
      const res = await requisitionsApi.create(dto);
      onSubmit(res.data);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
      setError(Array.isArray(msg) ? msg.join(' · ') : (msg ?? 'Could not submit requisition.'));
    } finally {
      setSubmitting(false);
    }
  };

  return <form className="space-y-4" onSubmit={handleSubmit}>
    {error && <Notice tone="red">{error}</Notice>}

    <Field label="Category">
      <select name="assetType" value={assetType} onChange={(event) => changeCategory(event.target.value)} className={inputClass}>
        {REQUEST_CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}
      </select>
    </Field>
    {showEmployeeItemNames && (assetType === 'Fixed' || assetType === 'Supplies') &&
      <EmployeeItemPicker key={assetType} assetType={assetType} itemDescription={itemDescription}
        onPick={(name) => { setItemDescription(name); setPickedName(name); }} />}
    <Field label="What do you need?">
      <input name="itemDescription" required className={inputClass} value={itemDescription}
        onChange={(event) => setItemDescription(event.target.value)}
        placeholder={assetType === 'ICT' ? 'e.g. 27-inch monitor, USB-C docking station' : 'Describe the item you need'} />
    </Field>

    <div className="flex items-center gap-2 text-xs">
      <span className="font-bold text-slate-600">Request type</span>
      <Chip>{REQUISITION_TYPE_LABEL[deriveRequisitionType(assetType)]}</Chip>
      <span className="text-slate-500">For an asset you hold, request a return or repair in My Assigned Assets.</span>
    </div>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Quantity"><input name="quantity" type="number" min="1" max={MAX_REQUEST_QUANTITY} defaultValue="1" required className={inputClass} /></Field>
      <Field label="Date needed"><DateField name="requiredDate" required min={localToday()} /></Field>
    </div>
    <Field label="Reason"><textarea name="justification" required minLength={20} className={`${inputClass} h-28 py-2`} placeholder="Explain what you need it for." /></Field>
    <div className="border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">Your Approving Officer reviews this first. The custodian then finds a matching item and issues it, or tells you if it has to be sourced.</div>
    <PrimaryButton type="submit" icon={Send} disabled={submitting}>{submitting ? 'Submitting…' : 'Submit requisition'}</PrimaryButton>
  </form>;
}
