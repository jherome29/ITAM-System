import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Requisition } from '@/lib/api/requisitions';
import { RequisitionDetailView } from './RequisitionDetailView';

vi.mock('@/components/shared/RecordPrints', () => ({
  RecordPrints: () => <div>Paper copies</div>,
}));

const submittedAt = '2026-12-02T01:00:00.000Z';
const request: Requisition = {
  id: 'req-1',
  requestNumber: 'REQ-2026-0013',
  requestedById: 'employee-1',
  requester: {
    id: 'employee-1', name: 'Example Employee', employeeId: 'CICC-001',
    officeOrSection: 'Field Operations', division: 'Operations',
  },
  approver: { id: 'approver-1', name: 'Example Officer', employeeId: 'CICC-002' },
  requisitionType: 'new',
  status: 'fulfilled',
  items: [{
    id: 'item-1', itemDescription: 'Laptop', quantity: 1, assetType: 'ICT',
    assetClass: 'PPE', justification: '', fulfilledAssetId: 'asset-1', inInventory: false,
  }],
  justification: 'Laptop for assigned duties.',
  requiredDate: '2026-12-12',
  slaDeadline: '2026-12-03T01:00:00.000Z',
  supervisorId: 'approver-1',
  supervisorDecision: 'approved',
  supervisorComments: 'Approval note for the workflow',
  supervisorDecidedAt: submittedAt,
  itPersonnelId: 'custodian-1',
  fulfilledAt: submittedAt,
  fulfillmentNotes: 'Item issued',
  submittedAt,
  createdAt: submittedAt,
  updatedAt: submittedAt,
  documents: [{ id: 'doc-1', formType: 'PAR', generatedAt: submittedAt }],
};

describe('RequisitionDetailView', () => {
  it('shows requisition facts in View without the workflow sections', () => {
    const html = renderToStaticMarkup(<RequisitionDetailView request={request} fulfillment detailsOnly />);
    expect(html).toContain('REQ-2026-0013');
    expect(html).toContain('Division');
    // The requester's name is clickable, opening their full profile.
    expect(html).toMatch(/<button[^>]*>Example Employee<\/button>/);
    expect(html).toContain('Not in inventory');
    expect(html).toContain('Laptop for assigned duties.');
    expect(html).not.toContain('Approval note for the workflow');
    expect(html).not.toContain('Paper copies');
    expect(html).not.toContain('Official documents');
  });

  it('shows progress, decision notes, documents and print controls in the full view', () => {
    const html = renderToStaticMarkup(<RequisitionDetailView request={request} fulfillment />);
    expect(html).toContain('Laptop for assigned duties.');
    expect(html).toContain('Approved by Example Officer');
    expect(html).toContain('Approval note for the workflow');
    expect(html).toContain('Paper copies');
    expect(html).toContain('Official documents');
  });
});
