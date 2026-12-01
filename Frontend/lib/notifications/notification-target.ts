import type { Notification } from '@/lib/api/notifications';

// Outcome alerts about a request the user *submitted* — these belong on their
// own "My Requisitions" view, not on the queue they work as an approver or
// custodian.
const OWN_REQUEST_OUTCOMES = new Set([
  'requisition_approved',
  'requisition_rejected',
  'requisition_fulfilled',
]);

/**
 * Where clicking a notification should take the user, or null when there is no
 * page for that record in this role's workspace (the caller falls back to the
 * notifications inbox).
 *
 * `basePath` is the role workspace root, e.g. '/approving-officer'. Queue pages
 * take `?open=<id>` and open that request's detail drawer on arrival.
 */
type Target = (basePath: string, id: string, alertType: string, openDetails: boolean) => string | null;
const CUSTODIAN_BASES = new Set(['/asset-custodian', '/it-asset-custodian', '/property-custodian']);
const openParam = (id: string, openDetails: boolean) => openDetails ? `?open=${encodeURIComponent(id)}` : '';

const requisitionTarget: Target = (basePath, id, alertType, openDetails) => {
  const open = openParam(id, openDetails);
  const isOwnOutcome = OWN_REQUEST_OUTCOMES.has(alertType);
  switch (basePath) {
    case '/employee':
      return openDetails ? `/employee/requisitions/${encodeURIComponent(id)}` : '/employee/requisitions';
    case '/approving-officer':
      return isOwnOutcome ? `/approving-officer/requisitions${open}` : `/approving-officer/approvals${open}`;
    case '/asset-custodian':
      return isOwnOutcome ? `/asset-custodian/requisitions${open}` : `/asset-custodian/fulfillment${open}`;
    case '/it-asset-custodian':
      return isOwnOutcome ? `/it-asset-custodian/requisitions${open}` : `/it-asset-custodian/fulfillment${open}`;
    case '/property-custodian':
      return `/property-custodian/fulfillment${open}`;
    default:
      return null;
  }
};

// Workspaces with a "My Assigned Assets" page that lists the holder's own
// return / incident requests (the employee has a dedicated page instead).
const HOLDER_BASES = new Set([
  '/approving-officer',
  '/asset-custodian',
  '/it-asset-custodian',
  '/property-custodian',
  '/system-admin',
  '/management-audit',
]);
// Who decides requests: the custodians, plus the System Administrator as the
// fallback for a custodian's own request.
const DECIDER_BASES = new Set([...CUSTODIAN_BASES, '/system-admin']);

// Returns & Incidents: the holder's alerts (approved / rejected / completed)
// open their own list; deciders' alerts (new / cancelled) open the queue.
const assetRequestTarget: Target = (basePath, id, alertType, openDetails) => {
  if (basePath === '/employee') return `/employee/returns-incidents${openParam(id, openDetails)}`;
  if (alertType === 'asset_request') {
    if (basePath === '/asset-custodian' && !openDetails) {
      return `/asset-custodian/returns-incidents?focus=${encodeURIComponent(id)}`;
    }
    return DECIDER_BASES.has(basePath) ? `${basePath}/returns-incidents${openParam(id, openDetails)}` : null;
  }
  return HOLDER_BASES.has(basePath) ? `${basePath}/assigned-assets${openParam(id, openDetails)}` : null;
};

// Repairs: an overdue alert opens the custodian's Maintenance & Repair queue;
// the holder's "repaired / not repairable" notice opens their own assets.
const repairTarget: Target = (basePath, id, alertType, openDetails) => {
  if (alertType === 'repair_overdue') {
    if (CUSTODIAN_BASES.has(basePath)) return `${basePath}/maintenance${openParam(id, openDetails)}`;
    return basePath === '/system-admin' ? `/system-admin/repairs${openParam(id, openDetails)}` : null;
  }
  if (basePath === '/employee') return '/employee/assigned-assets';
  return HOLDER_BASES.has(basePath) ? `${basePath}/assigned-assets` : null;
};

const assetTarget: Target = (basePath, id) =>
  CUSTODIAN_BASES.has(basePath) ? `${basePath}/assets/${encodeURIComponent(id)}` : null;

const disposalTarget: Target = (basePath, id) => {
  const open = openParam(id, true);
  if (basePath === '/management-audit') return `/management-audit/disposal-review${open}`;
  return CUSTODIAN_BASES.has(basePath) ? `/asset-custodian/disposal${open}` : null;
};

const TARGETS: Record<string, Target> = {
  requisition: requisitionTarget,
  asset_request: assetRequestTarget,
  asset_repair: repairTarget,
  asset_disposal: disposalTarget,
  asset: assetTarget,
};

export function notificationTarget(
  basePath: string,
  n: Pick<Notification, 'alertType' | 'relatedRecordId' | 'relatedRecordType'>,
  { openDetails = true }: { openDetails?: boolean } = {},
): string | null {
  const target = n.relatedRecordType ? TARGETS[n.relatedRecordType] : undefined;
  if (!n.relatedRecordId || !target) return null;
  return target(basePath, n.relatedRecordId, n.alertType, openDetails);
}

/** '/approving-officer/approvals' → '/approving-officer'. */
export function workspaceBasePath(pathname: string): string {
  const first = pathname.split('/').find(Boolean);
  return first ? `/${first}` : '';
}
