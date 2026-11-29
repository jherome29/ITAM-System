import { describe, expect, it } from 'vitest';
import { backendRoleLabel, isLegacyRole } from './role-label';

// The values of UserRole in packages/shared/src/enums (the frontend does not import it).
const USER_ROLES = [
  'employee', 'supervisor', 'asset_custodian', 'it_personnel',
  'system_admin', 'management', 'property_custodian', 'property_officer',
];

describe('backendRoleLabel', () => {
  it('gives each current role the one name the sidebar and dashboards use', () => {
    expect(backendRoleLabel('employee')).toBe('Employee');
    expect(backendRoleLabel('supervisor')).toBe('Approving Officer');
    expect(backendRoleLabel('asset_custodian')).toBe('Asset Custodian');
    expect(backendRoleLabel('management')).toBe('Management');
    expect(backendRoleLabel('system_admin')).toBe('Master Admin');
  });

  it('names a legacy value as what it was', () => {
    expect(backendRoleLabel('it_personnel')).toBe('IT Personnel (legacy)');
    expect(backendRoleLabel('property_custodian')).toBe('Property Custodian (legacy)');
    expect(backendRoleLabel('property_officer')).toBe('Property Officer (retired)');
    expect(isLegacyRole('it_personnel')).toBe(true);
    expect(isLegacyRole('asset_custodian')).toBe(false);
  });

  it('calls an entry with no role the system', () => {
    expect(backendRoleLabel(null)).toBe('System');
    expect(backendRoleLabel(undefined)).toBe('System');
  });

  // A backend role added later must not fall through to the raw key.
  it('names every value of the shared UserRole enum in words', () => {
    for (const role of USER_ROLES) {
      expect(backendRoleLabel(role)).not.toContain('_');
    }
  });
});
