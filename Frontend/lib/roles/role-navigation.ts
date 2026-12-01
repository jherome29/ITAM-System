import {
  Archive,
  Bell,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  FileBarChart,
  FileClock,
  FileText,
  History,
  KeyRound,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Package,
  PackageCheck,
  ScanBarcode,
  RefreshCcw,
  ScanLine,
  Settings,
  ShieldAlert,
  Users,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ProposedUserRole } from './proposed-roles';

export interface RoleNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  section?: string;
  readOnly?: boolean;
}

// Every workspace's menu follows one pattern so moving between roles feels like one
// system: Overview, the role's own work sections, Request & Track (where the role files
// requisitions), My Accountability, then Updates. Labels stay short enough to fit the
// 240px sidebar on one line; the page itself carries the full title.
export const roleNavigation: Record<ProposedUserRole, RoleNavItem[]> = {
  [ProposedUserRole.EMPLOYEE]: [
    { section: 'Overview', label: 'Dashboard', href: '/employee/dashboard', icon: LayoutDashboard },
    { section: 'Request & Track', label: 'Asset Catalogue', href: '/employee/catalogue', icon: Package },
    { label: 'My Requisitions', href: '/employee/requisitions', icon: ClipboardList },
    { section: 'My Accountability', label: 'My Assigned Assets', href: '/employee/assigned-assets', icon: PackageCheck },
    { label: 'Returns & Incidents', href: '/employee/returns-incidents', icon: RefreshCcw },
    { section: 'Updates', label: 'Notifications', href: '/employee/notifications', icon: Bell },
  ],
  [ProposedUserRole.APPROVING_OFFICER]: [
    { section: 'Overview', label: 'Dashboard', href: '/approving-officer/dashboard', icon: LayoutDashboard },
    { section: 'Approvals', label: 'Approval Queue', href: '/approving-officer/approvals', icon: ClipboardCheck },
    { label: 'Approval History', href: '/approving-officer/approval-history', icon: History },
    { section: 'Request & Track', label: 'My Requisitions', href: '/approving-officer/requisitions', icon: ClipboardList },
    { section: 'My Accountability', label: 'My Assigned Assets', href: '/approving-officer/assigned-assets', icon: PackageCheck },
    { section: 'Updates', label: 'Notifications', href: '/approving-officer/notifications', icon: Bell },
    { label: 'Settings', href: '/approving-officer/settings', icon: Settings },
  ],
  [ProposedUserRole.ASSET_CUSTODIAN]: [
    { section: 'Overview', label: 'Dashboard', href: '/asset-custodian/dashboard', icon: LayoutDashboard },
    { section: 'Inventory', label: 'IT Assets', href: '/asset-custodian/it-inventory', icon: Boxes },
    { label: 'Fixed Assets', href: '/asset-custodian/fixed-assets', icon: Landmark },
    { label: 'Supplies', href: '/asset-custodian/supplies', icon: Package },
    { label: 'Disposed Assets', href: '/asset-custodian/disposed-assets', icon: Archive },
    { section: 'Operations', label: 'Fulfillment', href: '/asset-custodian/fulfillment', icon: ListChecks },
    { label: 'Custody & Issuance', href: '/asset-custodian/custody', icon: PackageCheck },
    { label: 'Pending Returns', href: '/asset-custodian/pending-returns', icon: RefreshCcw },
    { label: 'Barcode Scanner', href: '/asset-custodian/qr-scanner', icon: ScanBarcode },
    { label: 'Maintenance', href: '/asset-custodian/maintenance', icon: Wrench },
    { label: 'Loss & Theft', href: '/asset-custodian/loss-theft', icon: ShieldAlert },
    { label: 'Physical Count', href: '/asset-custodian/physical-inventory', icon: ScanLine },
    { label: 'Disposal', href: '/asset-custodian/disposal', icon: Archive },
    { section: 'Reports', label: 'Reports & Forms', href: '/asset-custodian/reports', icon: FileBarChart },
    { label: 'Management Reports', href: '/asset-custodian/management-reports', icon: FileText },
    { section: 'Request & Track', label: 'My Requisitions', href: '/asset-custodian/requisitions', icon: ClipboardList },
    { section: 'My Accountability', label: 'My Assigned Assets', href: '/asset-custodian/assigned-assets', icon: PackageCheck },
    { section: 'Updates', label: 'Notifications', href: '/asset-custodian/notifications', icon: Bell },
  ],
  [ProposedUserRole.SYSTEM_ADMIN]: [
    { section: 'Overview', label: 'Dashboard', href: '/system-admin/dashboard', icon: LayoutDashboard },
    { section: 'Identity & Access', label: 'Users & Accounts', href: '/system-admin/users', icon: Users },
    { label: 'Roles & Assignment', href: '/system-admin/roles', icon: KeyRound },
    { section: 'Platform', label: 'System Settings', href: '/system-admin/configuration', icon: Settings },
    { section: 'Security & Audit', label: 'Audit Log', href: '/system-admin/audit', icon: FileClock, readOnly: true },
    { section: 'Escalations', label: 'Returns & Incidents', href: '/system-admin/returns-incidents', icon: RefreshCcw },
    { label: 'Repairs', href: '/system-admin/repairs', icon: Wrench },
    { label: 'Fulfillment', href: '/system-admin/fulfillment', icon: ListChecks },
    { section: 'My Accountability', label: 'My Assigned Assets', href: '/system-admin/assigned-assets', icon: PackageCheck },
    { section: 'Updates', label: 'Notifications', href: '/system-admin/notifications', icon: Bell },
  ],
  [ProposedUserRole.MANAGEMENT_AUDIT_VIEWER]: [
    { section: 'Overview', label: 'Dashboard', href: '/management-audit/dashboard', icon: LayoutDashboard, readOnly: true },
    { section: 'Reports', label: 'Asset Reports', href: '/management-audit/asset-reports', icon: FileBarChart, readOnly: true },
    { label: 'Requisition Reports', href: '/management-audit/requisition-reports', icon: ClipboardList, readOnly: true },
    { label: 'Disposal Review', href: '/management-audit/disposal-review', icon: Archive },
    { label: 'Repair & Disposal', href: '/management-audit/maintenance-disposal', icon: Wrench, readOnly: true },
    { label: 'Physical Count', href: '/management-audit/physical-count', icon: ScanLine, readOnly: true },
    { section: 'Audit & Records', label: 'Audit Log', href: '/management-audit/audit', icon: FileClock, readOnly: true },
    { label: 'Forms Archive', href: '/management-audit/forms', icon: Archive, readOnly: true },
    { section: 'My Accountability', label: 'My Assigned Assets', href: '/management-audit/assigned-assets', icon: PackageCheck },
    { section: 'Updates', label: 'Notifications', href: '/management-audit/notifications', icon: Bell, readOnly: true },
  ],
};
