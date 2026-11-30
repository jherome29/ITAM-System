// Display helpers for requisitions — plain-language status, Philippine-time
// dates, the 24h approval SLA badge, and a timeline built from the stored
// decision timestamps. Pure functions so vitest (node env) can cover them.

const SLA_WARN_HOURS = 6;
const HOUR_MS = 60 * 60 * 1000;

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  pending_supervisor: 'Awaiting approval',
  pending_fulfillment: 'Approved — awaiting fulfillment',
  on_hold: 'On hold',
  fulfilled: 'Fulfilled',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

const TYPE_LABELS: Record<string, string> = {
  new: 'New item',
  replacement: 'Replacement',
  repair: 'Repair',
  supply: 'Supply',
};

/** Plain-language request type (the API value is lowercase: new, replacement, supply). */
export function requisitionTypeLabel(type: string): string {
  if (TYPE_LABELS[type]) return TYPE_LABELS[type];
  const words = type.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function requisitionStatusLabel(status: string): string {
  if (STATUS_LABELS[status]) return STATUS_LABELS[status];
  const words = status.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export { formatDate, formatDateTime } from '../dates';

export type SlaTone = 'red' | 'amber' | 'slate';

/** Countdown to the approval SLA deadline — only meaningful while a
 *  requisition is still awaiting the approving officer. */
export function slaBadge(
  req: { status: string; slaDeadline?: string | null },
  now: Date = new Date(),
): { label: string; tone: SlaTone } | null {
  if (req.status !== 'pending_supervisor' || !req.slaDeadline) return null;
  const diff = new Date(req.slaDeadline).getTime() - now.getTime();
  const hours = Math.floor(Math.abs(diff) / HOUR_MS);
  // Past two days the hours stop meaning anything ("Overdue by 1241h"): count days.
  const span = hours < 1 ? 'under 1h' : hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
  if (diff < 0) return { label: `Overdue by ${span}`, tone: 'red' };
  return { label: `Due in ${span}`, tone: diff <= SLA_WARN_HOURS * HOUR_MS ? 'amber' : 'slate' };
}

/** Still awaiting the approver after its SLA deadline: the backend's own rule (slaDeadline < now). */
export function isPastSla(req: { status: string; slaDeadline?: string | null }, now: Date = new Date()): boolean {
  return req.status === 'pending_supervisor' && Boolean(req.slaDeadline) && new Date(req.slaDeadline as string).getTime() < now.getTime();
}

/** Oldest SLA deadline first, so the overdue requests head the list; none last. */
export function bySlaDeadline<T extends { slaDeadline?: string | null }>(items: readonly T[]): T[] {
  const at = (r: T) => (r.slaDeadline ? new Date(r.slaDeadline).getTime() : Number.POSITIVE_INFINITY);
  return [...items].sort((a, b) => at(a) - at(b));
}

export interface PersonSummary {
  id: string;
  name: string;
  employeeId: string;
  officeOrSection?: string;
}

export function requesterLabel(requester: PersonSummary | null | undefined): string {
  if (!requester) return 'Unknown requester';
  return [requester.name, requester.employeeId, requester.officeOrSection].filter(Boolean).join(' · ');
}

export interface TimelineStep {
  label: string;
  at?: string | null;
  note?: string;
}

interface TimelineInput {
  status: string;
  submittedAt: string;
  alternateRoutedAt?: string | null;
  supervisorDecision: string | null;
  supervisorDecidedAt: string | null;
  supervisorComments: string | null;
  fulfilledAt: string | null;
  fulfillmentNotes: string | null;
  approver?: PersonSummary | null;
}

const withNote = (step: TimelineStep, note: string | null | undefined): TimelineStep =>
  note?.trim() ? { ...step, note: note.trim() } : step;

export function requisitionTimeline(req: TimelineInput): TimelineStep[] {
  const steps: TimelineStep[] = [{ label: 'Submitted for approval', at: req.submittedAt }];
  if (req.alternateRoutedAt) steps.push({ label: 'Routed to alternate approver', at: req.alternateRoutedAt });
  if (req.supervisorDecidedAt) {
    const who = req.approver?.name ?? 'approving officer';
    const verb = req.supervisorDecision === 'rejected' ? 'Rejected' : 'Approved';
    steps.push(withNote({ label: `${verb} by ${who}`, at: req.supervisorDecidedAt }, req.supervisorComments));
  }
  if (req.status === 'on_hold') steps.push(withNote({ label: 'Put on hold by custodian' }, req.fulfillmentNotes));
  if (req.fulfilledAt) steps.push(withNote({ label: 'Fulfilled by custodian', at: req.fulfilledAt }, req.fulfillmentNotes));
  return steps;
}
