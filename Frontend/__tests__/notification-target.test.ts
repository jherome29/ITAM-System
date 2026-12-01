import { describe, expect, it } from 'vitest';
import { notificationTarget, workspaceBasePath } from '@/lib/notifications/notification-target';

it('opens a disposal case for Management and the Custodian', () => {
  const notice = { alertType: 'disposal_update', relatedRecordType: 'asset_disposal', relatedRecordId: 'asset-1' };
  expect(notificationTarget('/management-audit', notice, { openDetails: false })).toBe('/management-audit/disposal-review?open=asset-1');
  expect(notificationTarget('/asset-custodian', notice)).toBe('/asset-custodian/disposal?open=asset-1');
  expect(notificationTarget('/property-custodian', notice)).toBe('/asset-custodian/disposal?open=asset-1');
  expect(notificationTarget('/employee', notice)).toBeNull();
});

const REQ = '11111111-2222-4333-8444-555555555555';
const req = (alertType: string) => ({ alertType, relatedRecordId: REQ, relatedRecordType: 'requisition' });

describe('notificationTarget', () => {
  it('sends an approver to the approval queue with the request opened', () => {
    expect(notificationTarget('/approving-officer', req('pending_approval'))).toBe(`/approving-officer/approvals?open=${REQ}`);
    expect(notificationTarget('/approving-officer', req('alternate_approver'))).toBe(`/approving-officer/approvals?open=${REQ}`);
  });

  it('sends custodians to their fulfillment queue', () => {
    expect(notificationTarget('/it-asset-custodian', req('pending_approval'))).toBe(`/it-asset-custodian/fulfillment?open=${REQ}`);
    expect(notificationTarget('/property-custodian', req('pending_approval'))).toBe(`/property-custodian/fulfillment?open=${REQ}`);
  });

  it('sends outcomes of your own request to My Requisitions', () => {
    expect(notificationTarget('/approving-officer', req('requisition_approved'))).toBe(`/approving-officer/requisitions?open=${REQ}`);
    expect(notificationTarget('/it-asset-custodian', req('requisition_fulfilled'))).toBe(`/it-asset-custodian/requisitions?open=${REQ}`);
    expect(notificationTarget('/employee', req('requisition_rejected'))).toBe(`/employee/requisitions/${REQ}`);
  });

  it('links asset alerts to the asset page for custodians only', () => {
    const lowStock = { alertType: 'low_stock', relatedRecordId: REQ, relatedRecordType: 'asset' };
    expect(notificationTarget('/property-custodian', lowStock)).toBe(`/property-custodian/assets/${REQ}`);
    expect(notificationTarget('/system-admin', lowStock)).toBeNull();
  });

  it('routes Returns & Incidents alerts to the holder list or the custodian queue', () => {
    const ar = (alertType: string) => ({ alertType, relatedRecordId: REQ, relatedRecordType: 'asset_request' });
    expect(notificationTarget('/asset-custodian', ar('asset_request'))).toBe(`/asset-custodian/returns-incidents?open=${REQ}`);
    expect(notificationTarget('/employee', ar('asset_request_update'))).toBe(`/employee/returns-incidents?open=${REQ}`);
    expect(notificationTarget('/it-asset-custodian', ar('asset_request'))).toBe(`/it-asset-custodian/returns-incidents?open=${REQ}`);
    expect(notificationTarget('/property-custodian', ar('asset_request'))).toBe(`/property-custodian/returns-incidents?open=${REQ}`);
    expect(notificationTarget('/system-admin', ar('asset_request'))).toBe(`/system-admin/returns-incidents?open=${REQ}`);
    expect(notificationTarget('/approving-officer', ar('asset_request'))).toBeNull();
  });

  it("sends a non-employee holder's request outcomes to their My Assigned Assets", () => {
    const ar = (alertType: string) => ({ alertType, relatedRecordId: REQ, relatedRecordType: 'asset_request' });
    expect(notificationTarget('/approving-officer', ar('asset_request_update'))).toBe(`/approving-officer/assigned-assets?open=${REQ}`);
    expect(notificationTarget('/it-asset-custodian', ar('asset_request_update'))).toBe(`/it-asset-custodian/assigned-assets?open=${REQ}`);
    expect(notificationTarget('/system-admin', ar('asset_request_update'))).toBe(`/system-admin/assigned-assets?open=${REQ}`);
    expect(notificationTarget('/supervisor', ar('asset_request_update'))).toBeNull();
  });

  it('routes repair alerts: overdue to the maintenance queue, outcomes to the holder', () => {
    const rep = (alertType: string) => ({ alertType, relatedRecordId: REQ, relatedRecordType: 'asset_repair' });
    expect(notificationTarget('/it-asset-custodian', rep('repair_overdue'))).toBe(`/it-asset-custodian/maintenance?open=${REQ}`);
    expect(notificationTarget('/property-custodian', rep('repair_overdue'))).toBe(`/property-custodian/maintenance?open=${REQ}`);
    expect(notificationTarget('/employee', rep('repair_update'))).toBe('/employee/assigned-assets');
    expect(notificationTarget('/approving-officer', rep('repair_update'))).toBe('/approving-officer/assigned-assets');
    expect(notificationTarget('/employee', rep('repair_overdue'))).toBeNull();
  });

  it('keeps bell alerts on their destination page without opening record details', () => {
    const bell = { openDetails: false };
    const request = { alertType: 'asset_request', relatedRecordType: 'asset_request', relatedRecordId: REQ };
    const repair = { alertType: 'repair_overdue', relatedRecordType: 'asset_repair', relatedRecordId: REQ };
    expect(notificationTarget('/employee', req('requisition_rejected'), bell)).toBe('/employee/requisitions');
    expect(notificationTarget('/approving-officer', req('pending_approval'), bell)).toBe('/approving-officer/approvals');
    expect(notificationTarget('/asset-custodian', repair, bell)).toBe('/asset-custodian/maintenance');
    expect(notificationTarget('/asset-custodian', request, bell)).toBe('/asset-custodian/returns-incidents?focus=' + REQ);
    expect(notificationTarget('/system-admin', request, bell)).toBe('/system-admin/returns-incidents');
  });

  it('returns null when there is nothing to open', () => {
    expect(notificationTarget('/approving-officer', { ...req('pending_approval'), relatedRecordId: null })).toBeNull();
    expect(notificationTarget('/management-audit', req('sla_breach'))).toBeNull();
  });
});

describe('workspaceBasePath', () => {
  it('takes the first path segment', () => {
    expect(workspaceBasePath('/approving-officer/approvals')).toBe('/approving-officer');
    expect(workspaceBasePath('/employee/notifications')).toBe('/employee');
    expect(workspaceBasePath('')).toBe('');
  });
});
