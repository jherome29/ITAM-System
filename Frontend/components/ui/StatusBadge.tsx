import { humanize } from '@/lib/text';
import { Chip } from './Chip';
import type { Tone } from './tones';

// Keys are the real backend enum values (packages/shared/src/enums: AssetStatus,
// RequisitionStatus, AssetCondition, plus account state) — lowercase snake_case, NOT the
// uppercase form. A key that never matches silently falls back to the neutral grey.
// Labels are sentence case, like every other status on screen (CLAUDE.md wording rules):
// the same asset read "Under Repair" here and "Under repair" on Management's chart.
const STATUS: Record<string, { tone: Tone; label: string }> = {
  // Asset statuses
  registered: { tone: 'slate', label: 'Registered' },
  available: { tone: 'green', label: 'Available' },
  issued: { tone: 'blue', label: 'Issued' },
  returned: { tone: 'slate', label: 'Returned' },
  transferred: { tone: 'blue', label: 'Transferred' },
  under_repair: { tone: 'amber', label: 'Under repair' },
  flagged_for_disposal: { tone: 'orange', label: 'For disposal' },
  disposed: { tone: 'slate', label: 'Disposed' },
  // Requisition statuses
  draft: { tone: 'slate', label: 'Draft' },
  pending_supervisor: { tone: 'amber', label: 'Pending approval' },
  pending_fulfillment: { tone: 'blue', label: 'Pending fulfillment' },
  on_hold: { tone: 'orange', label: 'On hold' },
  fulfilled: { tone: 'green', label: 'Fulfilled' },
  rejected: { tone: 'red', label: 'Rejected' },
  cancelled: { tone: 'slate', label: 'Cancelled' },
  // Asset conditions
  serviceable: { tone: 'green', label: 'Serviceable' },
  unserviceable: { tone: 'red', label: 'Unserviceable' },
  for_disposal: { tone: 'orange', label: 'For disposal' },
  for_repair: { tone: 'amber', label: 'For repair' },
  // Account states
  active: { tone: 'green', label: 'Active' },
  inactive: { tone: 'slate', label: 'Inactive' },
};

/**
 * A status as a coloured badge. `label` overrides the words ("Awaiting approval") while the
 * colour still comes from the real status value, so a screen can phrase it its own way
 * without recolouring it.
 */
export function StatusBadge({ status, label }: Readonly<{ status: string; label?: string }>) {
  const known = STATUS[status];
  return <Chip tone={known?.tone ?? 'slate'}>{label ?? known?.label ?? humanize(status)}</Chip>;
}
