import { describe, expect, it } from 'vitest';
import {
  REQUEST_CATEGORIES,
  buildCreateRequisitionDto,
  deriveRequisitionType,
  type RequisitionFormValues,
} from '@/components/requisitions/RequisitionForm';

const base: RequisitionFormValues = {
  justification: 'Need a laptop for fieldwork imaging',
  requiredDate: '2026-09-01',
  itemDescription: 'Laptop',
  quantity: '2',
  assetType: 'ICT',
};

describe('buildCreateRequisitionDto', () => {
  it('maps the core fields into a single described line', () => {
    const dto = buildCreateRequisitionDto(base);
    expect(dto.requisitionType).toBe('new');
    expect(dto.requiredDate).toBe('2026-09-01');
    expect(dto.items).toEqual([
      {
        itemDescription: 'Laptop',
        quantity: 2,
        assetType: 'ICT',
        justification: 'Need a laptop for fieldwork imaging',
      },
    ]);
  });

  // Requesters describe what they need; nothing on the line names a stock item.
  it('sends exactly a description, quantity, category and reason', () => {
    const item = buildCreateRequisitionDto(base).items[0];
    expect(Object.keys(item).sort()).toEqual(['assetType', 'itemDescription', 'justification', 'quantity']);
    expect(typeof item.quantity).toBe('number');
  });

  it('derives the request type from the category', () => {
    expect(buildCreateRequisitionDto({ ...base, assetType: 'Supplies' }).requisitionType).toBe('supply');
  });
});

describe('deriveRequisitionType', () => {
  it('is supply for office supplies', () => {
    expect(deriveRequisitionType('Supplies')).toBe('supply');
  });

  it('is new for IT equipment and furniture, and never repair', () => {
    expect(deriveRequisitionType('ICT')).toBe('new');
    expect(deriveRequisitionType('Fixed')).toBe('new');
  });
});

describe('REQUEST_CATEGORIES', () => {
  it('names the three asset types in plain words', () => {
    expect(REQUEST_CATEGORIES).toEqual([
      { value: 'ICT', label: 'Computer / IT equipment' },
      { value: 'Fixed', label: 'Furniture / office equipment' },
      { value: 'Supplies', label: 'Office supplies' },
    ]);
  });
});
