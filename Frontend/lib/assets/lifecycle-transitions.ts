// Keys/values must match the real (lowercase) AssetStatus enum in packages/shared/src/enums —
// the backend rejects any other casing via @IsEnum on UpdateLifecycleDto.
export const ASSET_LIFECYCLE_TRANSITIONS: Record<string, string[]> = {
  registered: ['available', 'flagged_for_disposal'],
  available: ['issued', 'transferred', 'under_repair', 'flagged_for_disposal'],
  issued: ['returned', 'under_repair', 'flagged_for_disposal'],
  returned: ['available', 'under_repair'],
  transferred: ['available'],
  // 'issued' from under_repair = hand a repaired item back to the holder who
  // still carries it (the backend refuses it for anyone else / no holder).
  under_repair: ['issued', 'available', 'flagged_for_disposal'],
  // 'available' reverses the flag (found after being reported lost, or flagged in
  // error) and needs a written reason — see lifecycleNotesRequired.
  flagged_for_disposal: ['disposed', 'available'],
  disposed: [],
};

const availableActionLabels: Record<string, string> = {
  transferred: 'Confirm arrival',
  returned: 'Return to stock',
  under_repair: 'Return to stock',
  flagged_for_disposal: 'Restore to stock',
};

const actionLabels: Record<string, string> = {
  transferred: 'Transfer asset',
  returned: 'Record return',
  under_repair: 'Send for repair',
  flagged_for_disposal: 'Flag for disposal',
};

export function lifecycleActionsForAsset({ status, condition, assetClass, custodianId }: Readonly<{
  status: string;
  condition: string;
  assetClass: string;
  custodianId: string | null;
}>): { target: string; label: string }[] {
  const fromRepair = status === 'under_repair';
  const targets = (ASSET_LIFECYCLE_TRANSITIONS[status] ?? []).filter((target) => {
    if (target === 'disposed') return false; // Completion is recorded in the disposal case.
    if (target === 'issued') return assetClass !== 'IES' && (!fromRepair || Boolean(custodianId));
    if (target === 'transferred') return assetClass !== 'IES';
    return true;
  });
  const actions = targets.map((target) => ({
    target,
    label: target === 'available' ? (availableActionLabels[status] ?? 'Make available')
      : target === 'issued' ? (fromRepair ? 'Return to holder' : 'Issue asset')
      : actionLabels[target],
  }));
  if (status === 'flagged_for_disposal' && condition !== 'unserviceable') {
    actions.push({ target: 'flagged_for_disposal', label: 'Assess as unserviceable' });
  }
  return actions;
}

/**
 * Whether moving an asset from `from` to `to` needs a written justification:
 * flagging it for disposal, and reversing that flag (restoring it to stock).
 * The API enforces the same rule; this only keeps Confirm disabled until the
 * reason is typed.
 */
export function lifecycleNotesRequired(from: string, to: string): boolean {
  if (to === 'flagged_for_disposal') return true;
  return from === 'flagged_for_disposal' && to === 'available';
}
