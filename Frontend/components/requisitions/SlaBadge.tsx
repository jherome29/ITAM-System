import { Chip } from '@/components/ui/Chip';
import type { Tone } from '@/components/ui/tones';
import type { Requisition } from '@/lib/api/requisitions';
import { slaBadge, type SlaTone } from '@/lib/requisitions/requisition-view';

const SLA_TONE: Record<SlaTone, Tone> = { red: 'red', amber: 'amber', slate: 'slate' };

/** "Overdue by 5h" / "Due in 3h" while a requisition awaits its approver; nothing after. */
export function SlaBadge({ request }: Readonly<{ request: Pick<Requisition, 'status' | 'slaDeadline'> }>) {
  const sla = slaBadge(request);
  if (!sla) return null;
  return <Chip tone={SLA_TONE[sla.tone]}>{sla.label}</Chip>;
}
