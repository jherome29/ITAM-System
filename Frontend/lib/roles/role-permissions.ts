import { ProposedUserRole } from './proposed-roles';

export type UiPermission =
  | 'create_requisition'
  | 'approve_requisition'
  | 'issue_ict_assets'
  | 'issue_property'
  | 'scan_qr'
  | 'record_maintenance'
  | 'recommend_disposal'
  | 'record_disposal'
  | 'reconcile_inventory'
  | 'manage_users'
  | 'view_reports'
  | 'view_audit'
  | 'read_only';

export const rolePermissions: Record<ProposedUserRole, UiPermission[]> = {
  [ProposedUserRole.EMPLOYEE]: ['create_requisition'],
  [ProposedUserRole.APPROVING_OFFICER]: ['approve_requisition'],
  [ProposedUserRole.ASSET_CUSTODIAN]: [
    'create_requisition',
    'issue_ict_assets',
    'issue_property',
    'scan_qr',
    'record_maintenance',
    'record_disposal',
    'reconcile_inventory',
    'view_reports',
  ],
  [ProposedUserRole.SYSTEM_ADMIN]: ['manage_users', 'view_audit'],
  [ProposedUserRole.MANAGEMENT_AUDIT_VIEWER]: ['view_reports', 'view_audit', 'read_only', 'recommend_disposal'],
};

export function hasUiPermission(role: ProposedUserRole, permission: UiPermission) {
  return rolePermissions[role].includes(permission);
}

