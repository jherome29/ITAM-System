import { describe, expect, it } from 'vitest';
import { ProposedUserRole } from './proposed-roles';
import { roleNavigation } from './role-navigation';

const hrefsOf = (role: ProposedUserRole) => roleNavigation[role].map((item) => item.href);

// Menu entries that opened screens with no backend behind them: hard-coded
// sample rows and buttons that saved nothing. They are removed until the
// feature (and its business rules) exist.
describe('Property Custodian menu', () => {
  it('does not offer screens that have no backend', () => {
    const hrefs = hrefsOf(ProposedUserRole.ASSET_CUSTODIAN);
    expect(hrefs).not.toContain('/asset-custodian/corrections');
    expect(hrefs).not.toContain('/asset-custodian/reconciliation');
    expect(hrefs).not.toContain('/asset-custodian/audit');
  });

  it('keeps active custodian tools in the sidebar without the retired entries', () => {
    const hrefs = hrefsOf(ProposedUserRole.ASSET_CUSTODIAN);
    expect(hrefs).not.toContain('/asset-custodian/returns-incidents');
    expect(hrefs).not.toContain('/asset-custodian/disposal-review');
    expect(hrefs).not.toContain('/asset-custodian/replacements');
    expect(hrefs).toEqual(
      expect.arrayContaining([
        '/asset-custodian/disposal', // the recommend-for-disposal screen stays
        '/asset-custodian/pending-returns',
        '/asset-custodian/reports',
        '/asset-custodian/assigned-assets',
        '/asset-custodian/notifications',
      ]),
    );
  });
});

// The Property Officer was a read-only subset of the Property Custodian, so it was
// merged into it. The role has no workspace, menu or label left.
describe('the retired Property Officer role', () => {
  it('is no longer a role of the frontend', () => {
    expect(Object.values(ProposedUserRole)).not.toContain('property_officer');
    expect(Object.keys(roleNavigation)).not.toContain('property_officer');
  });

  it('has no menu entry in any workspace', () => {
    const hrefs = Object.values(roleNavigation).flatMap((items) => items.map((i) => i.href));
    expect(hrefs.filter((h) => h.startsWith('/property-officer'))).toEqual([]);
  });
});

// Holding property does not make someone a requester, but the Property Custodian
// files requisitions like the employee they are. Management (read-only oversight)
// and the System Administrator do not.
describe('who can file a requisition, by menu', () => {
  it('gives the Property Custodian My Requisitions', () => {
    expect(hrefsOf(ProposedUserRole.ASSET_CUSTODIAN)).toContain('/asset-custodian/requisitions');
  });

  it('keeps Management and the System Admin from filing', () => {
    expect(hrefsOf(ProposedUserRole.MANAGEMENT_AUDIT_VIEWER)).not.toContain('/management-audit/requisitions');
    expect(hrefsOf(ProposedUserRole.SYSTEM_ADMIN)).not.toContain('/system-admin/requisitions');
  });

  it('gives the System Admin the fallback fulfilment screen', () => {
    expect(hrefsOf(ProposedUserRole.SYSTEM_ADMIN)).toContain('/system-admin/fulfillment');
  });
});

describe('screens that used to show sample data and are now real', () => {
  it('stay in the menu of the roles that have them', () => {
    expect(hrefsOf(ProposedUserRole.APPROVING_OFFICER)).toContain('/approving-officer/approval-history');
    expect(hrefsOf(ProposedUserRole.ASSET_CUSTODIAN)).toContain('/asset-custodian/physical-inventory');
    expect(hrefsOf(ProposedUserRole.ASSET_CUSTODIAN)).toContain('/asset-custodian/physical-inventory');
  });
});
