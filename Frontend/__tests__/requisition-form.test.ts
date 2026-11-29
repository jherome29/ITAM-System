import { describe, expect, it } from 'vitest';
import {
  buildCreateRequisitionDto,
  deriveRequisitionType,
  type RequisitionFormValues,
} from '@/components/requisitions/RequisitionForm';

const base: RequisitionFormValues = {
  requisitionType: 'new',
  justification: 'Need a laptop for fieldwork imaging',
  requiredDate: '2026-09-01',
  itemDescription: 'Laptop',
  quantity: '2',
  assetType: 'ICT',
  assetClass: 'PPE',
};

describe('buildCreateRequisitionDto', () => {
  it('maps the core fields into a single-line-item requisition', () => {
    const dto = buildCreateRequisitionDto(base);
    expect(dto.requisitionType).toBe('new');
    expect(dto.requiredDate).toBe('2026-09-01');
    expect(dto.items).toEqual([
      {
        itemDescription: 'Laptop',
        quantity: 2,
        assetType: 'ICT',
        assetClass: 'PPE',
        justification: 'Need a laptop for fieldwork imaging',
      },
    ]);
  });

  it('leaves manually described assets unclassified and preserves a selected catalogue brand', () => {
    expect(buildCreateRequisitionDto({ ...base, assetClass: '' }).items[0]).not.toHaveProperty('assetClass');
    expect(buildCreateRequisitionDto({ ...base, catalogueBrand: 'Dell' }).items[0].catalogueBrand).toBe('Dell');
  });
});

describe('deriveRequisitionType', () => {
  it('is supply for a consumable (IES) item, picked or described', () => {
    expect(deriveRequisitionType({ isSupply: true, assetClass: 'IES' })).toBe('supply');
    expect(deriveRequisitionType({ isSupply: false, assetClass: 'IES' })).toBe('supply');
  });

  it('is new for a unit asset, or before anything is picked, and never repair', () => {
    expect(deriveRequisitionType({ isSupply: false, assetClass: 'SEP' })).toBe('new');
    expect(deriveRequisitionType(null)).toBe('new');
  });
});
