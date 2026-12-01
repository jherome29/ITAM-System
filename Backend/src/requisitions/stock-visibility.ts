import { UserRole } from '../../../packages/shared/src/enums';

// SVC: Design & Transition — least privilege: requesters never see stock.
// CICC asked (2026-12-01) that the people who file and approve requisitions stop
// seeing what CICC holds. Only the roles that manage or oversee inventory do.
const STOCK_ROLES: ReadonlySet<UserRole> = new Set([
  UserRole.ASSET_CUSTODIAN,
  UserRole.IT_PERSONNEL,
  UserRole.PROPERTY_CUSTODIAN,
  UserRole.PROPERTY_OFFICER,
  UserRole.SYSTEM_ADMIN,
  UserRole.MANAGEMENT,
]);

export function seesStock(role: UserRole): boolean {
  return STOCK_ROLES.has(role);
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;

function redactRequisition(req: unknown): unknown {
  if (!isObj(req) || !Array.isArray(req.items)) return req;
  return {
    ...req,
    items: req.items.map((item: unknown) => {
      if (!isObj(item) || !('inInventory' in item)) return item;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { inInventory, ...rest } = item;
      return rest;
    }),
  };
}

/**
 * Removes the `inInventory` hint from every requisition line in a response
 * when the caller may not see stock. Handles one requisition, a paginated
 * result (`{ data: [...] }`) and a plain array. Never mutates its input.
 */
export function withoutStockHints<T>(payload: T, role: UserRole): T {
  if (seesStock(role)) return payload;
  if (Array.isArray(payload)) return payload.map(redactRequisition) as T;
  if (isObj(payload) && Array.isArray(payload.data)) {
    return { ...payload, data: payload.data.map(redactRequisition) };
  }
  return redactRequisition(payload) as T;
}
