import { humanize } from '@/lib/text';
import { frontendRoleMapping } from './role-mapping';
import { roleDisplayLabels } from './proposed-roles';

// A role used to be named three ways (the admin chart said "Supervisor", the audit log
// "Asset custodian", the sidebar "Approving Officer"). Every screen that names a backend
// role goes through backendRoleLabel, so a role has one name everywhere.

// Values no account should hold any more, kept by the enum for old audit rows. They are
// named as what they were, not as Asset Custodian: an account that still carries one has
// a narrower asset-type scope, and an audit entry's "role at time" must stay true.
const LEGACY_ROLE_LABELS: Record<string, string> = {
  it_personnel: 'IT Personnel (legacy)',
  property_custodian: 'Property Custodian (legacy)',
  property_officer: 'Property Officer (retired)',
};

/** The display name of a backend UserRole value ("supervisor" -> "Approving Officer"). */
export function backendRoleLabel(role: string | null | undefined): string {
  if (!role) return 'System';
  const legacy = LEGACY_ROLE_LABELS[role];
  if (legacy) return legacy;
  const workspaceRole = frontendRoleMapping[role];
  return workspaceRole ? roleDisplayLabels[workspaceRole] : humanize(role);
}

/** True for a role value that no account should be given or keep. */
export function isLegacyRole(role: string): boolean {
  return role in LEGACY_ROLE_LABELS;
}
