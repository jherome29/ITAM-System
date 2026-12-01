// SVC: Plan — shared enumerations used across all AIMRS services

export enum UserRole {
  EMPLOYEE = 'employee',
  SUPERVISOR = 'supervisor',
  ASSET_CUSTODIAN = 'asset_custodian',
  IT_PERSONNEL = 'it_personnel', // Asset Custodian; persisted value retained for compatibility.
  SYSTEM_ADMIN = 'system_admin',
  MANAGEMENT = 'management',
  PROPERTY_CUSTODIAN = 'property_custodian',
  /**
   * @deprecated Retired: merged into PROPERTY_CUSTODIAN (the Officer was a
   * read-only subset of it). The value stays because the Postgres enum cannot drop
   * it and old audit rows still carry it. No route grants it and no account may be
   * given it: assign from ASSIGNABLE_USER_ROLES.
   */
  PROPERTY_OFFICER = 'property_officer',
}

/**
 * Roles that exist only because the Postgres enum cannot drop a value and old accounts / audit rows still carry
 * them: Property Officer (merged into the custodian on 2026-10-16) and IT Personnel and Property Custodian (merged
 * into Asset Custodian on 2026-11-25). Existing accounts keep working (RolesGuard treats the two custodian values
 * as Asset Custodian), but nobody can be newly given one.
 */
export const RETIRED_USER_ROLES: readonly UserRole[] = [
  UserRole.PROPERTY_OFFICER,
  UserRole.IT_PERSONNEL,
  UserRole.PROPERTY_CUSTODIAN,
];

/** Every role an account can be given today (all of UserRole except the retired ones). */
export const ASSIGNABLE_USER_ROLES: readonly UserRole[] = Object.values(
  UserRole,
).filter((role) => !RETIRED_USER_ROLES.includes(role));

export enum AssetClass {
  PPE = 'PPE', // Property, Plant & Equipment — useful life >1yr, cost >= PHP 50,000
  SEP = 'SEP', // Semi-Expendable Property — useful life >1yr, cost < PHP 50,000
  IES = 'IES', // Inventory/Expendable Supplies — consumables, <1yr useful life
}

export enum AssetType {
  ICT = 'ICT',
  FIXED = 'Fixed',
  SUPPLIES = 'Supplies',
}

export enum AssetCondition {
  SERVICEABLE = 'serviceable',
  UNSERVICEABLE = 'unserviceable',
  FOR_REPAIR = 'for_repair',
  FOR_DISPOSAL = 'for_disposal',
}

export enum AssetStatus {
  REGISTERED = 'registered',
  AVAILABLE = 'available',
  ISSUED = 'issued',
  RETURNED = 'returned',
  TRANSFERRED = 'transferred',
  UNDER_REPAIR = 'under_repair',
  FLAGGED_FOR_DISPOSAL = 'flagged_for_disposal',
  DISPOSED = 'disposed',
}

export enum RequisitionStatus {
  DRAFT               = 'draft',
  PENDING_SUPERVISOR  = 'pending_supervisor',  // Submitted — awaiting supervisor
  PENDING_FULFILLMENT = 'pending_fulfillment', // Approved — awaiting IT fulfillment
  ON_HOLD             = 'on_hold',             // Asset unavailable — IT notified
  FULFILLED           = 'fulfilled',           // IT issued the asset
  REJECTED            = 'rejected',            // Rejected by supervisor
  CANCELLED           = 'cancelled',           // Cancelled by requester
}

export enum RequisitionType {
  NEW         = 'new',
  REPLACEMENT = 'replacement',
  REPAIR      = 'repair',
  SUPPLY      = 'supply',
}

export enum NotificationAlertType {
  LOW_STOCK        = 'low_stock',
  OVERDUE_RETURN   = 'overdue_return',
  PENDING_APPROVAL = 'pending_approval',
  SLA_BREACH       = 'sla_breach',
  ALTERNATE_APPROVER = 'alternate_approver',
  REQUISITION_APPROVED  = 'requisition_approved',
  REQUISITION_REJECTED  = 'requisition_rejected',
  REQUISITION_FULFILLED = 'requisition_fulfilled',
  ASSET_REQUEST         = 'asset_request',         // to custodians: new / cancelled return or incident
  ASSET_REQUEST_UPDATE  = 'asset_request_update',  // to the requester: approved / rejected / completed
  REPAIR_UPDATE         = 'repair_update',         // to the holder: repaired / not repairable
  DISPOSAL_UPDATE       = 'disposal_update',       // disposal review, decision and completion
  REPAIR_OVERDUE        = 'repair_overdue',        // to custodians: repair past its expected completion
}

// Where a repair is done, and how it ended (asset_repairs).
export enum RepairServiceType {
  IN_HOUSE = 'in_house',
  EXTERNAL = 'external',
}

export enum RepairOutcome {
  REPAIRED = 'repaired',
  UNREPAIRABLE = 'unrepairable',
}

// Return / incident requests filed by the holder of an issued asset.
export enum AssetRequestType {
  RETURN = 'return',
  REPAIR = 'repair',
  DAMAGE = 'damage',
  LOSS   = 'loss',
  THEFT  = 'theft',
}

// submitted → approved (hand-over scheduled) → completed (item received / processed)
// rejected (custodian, only before approval) and cancelled (requester, any open
// state) are terminal.
export enum AssetRequestStatus {
  SUBMITTED = 'submitted',
  APPROVED  = 'approved',
  COMPLETED = 'completed',
  REJECTED  = 'rejected',
  CANCELLED = 'cancelled',
}

export enum AuditAction {
  // Asset actions
  ASSET_CREATED         = 'asset_created',
  ASSET_UPDATED         = 'asset_updated',
  ASSET_ISSUED          = 'asset_issued',
  ASSET_RETURNED        = 'asset_returned',
  ASSET_TRANSFERRED     = 'asset_transferred',
  ASSET_FLAGGED_REPAIR  = 'asset_flagged_repair',
  ASSET_FLAGGED_DISPOSAL= 'asset_flagged_disposal',
  ASSET_DISPOSED        = 'asset_disposed',
  QR_GENERATED          = 'qr_generated',
  // Requisition actions
  REQUISITION_SUBMITTED = 'requisition_submitted',
  REQUISITION_APPROVED  = 'requisition_approved',
  REQUISITION_REJECTED  = 'requisition_rejected',
  REQUISITION_ON_HOLD   = 'requisition_on_hold',
  REQUISITION_FULFILLED = 'requisition_fulfilled',
  REQUISITION_CANCELLED = 'requisition_cancelled',
  // Auth actions
  USER_LOGIN       = 'user_login',
  USER_LOGOUT      = 'user_logout',
  USER_LOGIN_FAILED= 'user_login_failed',
  USER_LOCKED      = 'user_locked',
  // Admin actions
  USER_CREATED     = 'user_created',
  USER_UPDATED     = 'user_updated',
  USER_DEACTIVATED = 'user_deactivated',
  ROLE_ASSIGNED    = 'role_assigned',
  // Report actions
  REPORT_GENERATED = 'report_generated',
  FORM_GENERATED   = 'form_generated',

  SYSTEM_CONFIG_UPDATED = 'system_config_updated',
  REQUISITION_REASSIGNED = 'requisition_reassigned',
  // Return / incident request actions
  ASSET_REQUEST_SUBMITTED = 'asset_request_submitted',
  ASSET_REQUEST_APPROVED  = 'asset_request_approved',
  ASSET_REQUEST_REJECTED  = 'asset_request_rejected',
  ASSET_REQUEST_COMPLETED = 'asset_request_completed',
  ASSET_REQUEST_CANCELLED = 'asset_request_cancelled',
  REPAIR_UPDATED = 'repair_updated',     // custodian logged progress on an open repair
  REPAIR_COMPLETED = 'repair_completed', // repaired or found unrepairable
}

export enum OfficialFormType {
  RIS = 'RIS',
  RSMI = 'RSMI',
  RSPI = 'RSPI',
  RECEIPT_RETURNED_PROPERTY = 'RECEIPT_RETURNED_PROPERTY',
  RECEIPT_RETURNED_SEP = 'RECEIPT_RETURNED_SEP',
  ANNEX_A4 = 'ANNEX_A4',
  MOVE_IN = 'MOVE_IN',
  MOVE_OUT = 'MOVE_OUT',
  STICKER_CARD = 'STICKER_CARD',           // Appendix 58
  ICS = 'ICS',                             // Appendix 59
  IAR = 'IAR',                             // Appendix 62
  WMR = 'WMR',                             // Appendix 65
  RPCI = 'RPCI',                           // Appendix 66
  PAR = 'PAR',                             // Appendix 71
  RPCPPE = 'RPCPPE',                       // Appendix 73
  IIRUP = 'IIRUP',                         // Appendix 74
  RLSDDP = 'RLSDDP',                      // Appendix 75
  PTR = 'PTR',                             // Appendix 76
  // Not a COA form: the numbered paper copy of a requisition, return / incident request or repair
  // (schema 018). Made by the print buttons, never from the form generator.
  RECORD_PRINT = 'RECORD_PRINT',
}

// Management reports (CLAUDE.md 7.1). The API validates against this list, so a
// misspelt or made-up type is a 400 rather than a silently wrong export.
export enum ReportType {
  ASSET_MASTER_LIST = 'ASSET_MASTER_LIST',
  REQUISITION_HISTORY = 'REQUISITION_HISTORY',
  ASSET_ISSUANCE = 'ASSET_ISSUANCE',
  ASSET_RETURN = 'ASSET_RETURN',
  PHYSICAL_COUNT = 'PHYSICAL_COUNT',
  REPAIR_HISTORY = 'REPAIR_HISTORY',
  DISPOSAL = 'DISPOSAL',
  AUDIT_TRAIL = 'AUDIT_TRAIL',
}
