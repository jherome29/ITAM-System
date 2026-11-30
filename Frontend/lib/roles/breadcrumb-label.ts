import { roleDisplayLabels, roleRouteSegments } from './proposed-roles';

// Path segments that should render fully uppercased rather than title-cased
// (e.g. "it-asset-custodian" -> "IT Asset Custodian", "qr-scanner" -> "QR Scanner").
const ACRONYMS = new Set(['it', 'qr', 'ict', 'sla', 'id', 'par', 'ics', 'ris', 'coa', 'kpi']);

// Pages whose title has an ampersand, which an address cannot carry.
const NAMED = new Map([
  ['returns-incidents', 'Returns & Incidents'],
  ['pending-returns', 'Pending Returns'],
  ['loss-theft', 'Loss & Theft'],
  ['qr-scanner', 'Barcode Scanner'],
  ['maintenance-disposal', 'Maintenance & Disposal'],
]);

const RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The words for one address segment in the breadcrumb. */
export function breadcrumbLabel(segment: string): string {
  const named = NAMED.get(segment);
  if (named) return named;
  if (RECORD_ID.test(segment)) return 'Details';
  return segment
    .split('-')
    .map((part) =>
      ACRONYMS.has(part.toLowerCase()) ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join(' ');
}

/**
 * The first crumb names the workspace by its role's one name ("management-audit" ->
 * "Management", not "Management Audit"); an address that is no workspace reads as above.
 */
export function workspaceCrumbLabel(segment: string): string {
  const role = (Object.keys(roleRouteSegments) as Array<keyof typeof roleRouteSegments>).find(
    (key) => roleRouteSegments[key] === segment,
  );
  return role ? roleDisplayLabels[role] : breadcrumbLabel(segment);
}
