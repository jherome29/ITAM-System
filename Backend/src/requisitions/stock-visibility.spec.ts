import { UserRole } from '../../../packages/shared/src/enums';
import { seesStock, withoutStockHints } from './stock-visibility';

const requisition = () => ({
  id: 'r',
  items: [{ id: 'i', inInventory: true, itemDescription: 'x' }],
});

describe('stock visibility', () => {
  it.each([
    UserRole.ASSET_CUSTODIAN,
    UserRole.IT_PERSONNEL,
    UserRole.PROPERTY_CUSTODIAN,
    UserRole.PROPERTY_OFFICER,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
  ])('%s sees stock', (role) => {
    expect(seesStock(role)).toBe(true);
  });

  it.each([UserRole.EMPLOYEE, UserRole.SUPERVISOR])(
    '%s does not see stock',
    (role) => {
      expect(seesStock(role)).toBe(false);
    },
  );

  it('hides inInventory from an employee even when it is true', () => {
    const item = withoutStockHints(requisition(), UserRole.EMPLOYEE).items[0];
    expect('inInventory' in item).toBe(false);
    expect(item.itemDescription).toBe('x');
  });

  it('strips inInventory inside a paginated list', () => {
    const page = { data: [requisition(), requisition()], total: 2 };
    const out = withoutStockHints(page, UserRole.SUPERVISOR);
    expect(out.total).toBe(2);
    for (const req of out.data) {
      for (const item of req.items) expect('inInventory' in item).toBe(false);
    }
  });

  it('strips inInventory inside a plain array', () => {
    const out = withoutStockHints([requisition()], UserRole.EMPLOYEE);
    expect('inInventory' in out[0].items[0]).toBe(false);
  });

  it('leaves the payload untouched for a custodian', () => {
    const req = requisition();
    expect(withoutStockHints(req, UserRole.ASSET_CUSTODIAN)).toBe(req);
  });

  it('does not mutate the input', () => {
    const req = requisition();
    withoutStockHints(req, UserRole.EMPLOYEE);
    expect(req.items[0].inInventory).toBe(true);
  });

  it('passes through a payload without items', () => {
    expect(withoutStockHints({ id: 'r' }, UserRole.EMPLOYEE)).toEqual({
      id: 'r',
    });
  });
});
