import { describe, expect, it } from 'vitest';
import { requisitionItemsLabel } from '@/lib/requisitions/catalogue-items';

describe('requisitionItemsLabel', () => {
  it('joins item descriptions', () => {
    expect(
      requisitionItemsLabel([
        { itemDescription: 'Dell Latitude 5420', inInventory: true },
        { itemDescription: 'Mouse', inInventory: true },
      ]),
    ).toBe('Dell Latitude 5420, Mouse');
  });

  it('marks lines that were not in inventory at submission', () => {
    expect(
      requisitionItemsLabel([{ itemDescription: 'Quantum laptop', inInventory: false }]),
    ).toBe('Quantum laptop (not in inventory)');
  });

  it('does not mark older lines that predate the flag', () => {
    expect(requisitionItemsLabel([{ itemDescription: 'Laptop' }])).toBe('Laptop');
  });
});
