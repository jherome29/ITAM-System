import { describe, expect, it } from 'vitest';
import type { Asset } from '@/lib/api/assets';
import type { RequisitionItem } from '@/lib/api/requisitions';
import { isCataloguePicked, unitChoices } from './unit-choices';

const unit = (id: string, itemDescription: string, brand = 'Dell') =>
  ({ id, itemDescription, brand, assetClass: 'SEP', assetType: 'ICT' }) as Asset;
const line = (over: Partial<RequisitionItem>) =>
  ({ id: 'l1', itemDescription: 'Dell Latitude 5440', assetType: 'ICT', assetClass: null, quantity: 1, catalogueBrand: null, ...over }) as RequisitionItem;

const exact = unit('a', 'Dell Latitude 5440');
const other = unit('b', 'Lenovo ThinkPad T14', 'Lenovo');

describe('isCataloguePicked', () => {
  it('is true only for a line picked from the old catalogue', () => {
    expect(isCataloguePicked({ catalogueBrand: 'Dell' })).toBe(true);
    expect(isCataloguePicked({ catalogueBrand: '' })).toBe(true);
    expect(isCataloguePicked({ catalogueBrand: null })).toBe(false);
    expect(isCataloguePicked({})).toBe(false);
  });
});

// A requester describes what they need (2026-12-01). The custodian sees the units
// that match the description first, but may hand over any available unit of the type.
describe('unitChoices', () => {
  it('suggests the exact match and offers the rest for a described line', () => {
    expect(unitChoices(line({ inInventory: true }), [exact, other])).toEqual({ suggested: [exact], others: [other] });
  });

  it('offers only the exact match for a line picked from the catalogue', () => {
    expect(unitChoices(line({ catalogueBrand: 'Dell', inInventory: true }), [exact, other])).toEqual({ suggested: [exact], others: [] });
  });

  it('offers every unit when nothing matches the description', () => {
    expect(unitChoices(line({ itemDescription: '27-inch monitor' }), [exact, other])).toEqual({ suggested: [], others: [exact, other] });
  });
});
