import { backendRoleLabel } from '@/lib/roles/role-label';

/** The identifying fields a requisition, return/incident, or repair already carries for its requester or holder — the full allowed profile (CLAUDE.md §8.4), shown in the employee preview. */
export interface EmployeeProfile {
  id: string;
  name: string;
  employeeId: string;
  division?: string | null;
  officeOrSection?: string | null;
  role?: string | null;
  email?: string | null;
}

export function employeeFacts(person: EmployeeProfile): Array<[string, string]> {
  return [
    ['Employee ID', person.employeeId],
    ['Division', person.division || 'Not recorded'],
    ['Office / Section', person.officeOrSection || 'Not recorded'],
    ['Role', person.role ? backendRoleLabel(person.role) : 'Not recorded'],
    ['Email', person.email || 'Not recorded'],
  ];
}
