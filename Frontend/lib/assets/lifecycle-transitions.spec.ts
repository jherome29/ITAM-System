import { describe, expect, it } from 'vitest';
import { ASSET_LIFECYCLE_TRANSITIONS, lifecycleActionsForAsset, lifecycleNotesRequired } from './lifecycle-transitions';

// Mirrors the backend's VALID_TRANSITIONS (assets.service.ts). The asset actions
// further narrow the list when a transition belongs to a separate workflow.
describe('ASSET_LIFECYCLE_TRANSITIONS', () => {
  it('lets a flagged asset be disposed or restored to stock — and nothing else', () => {
    expect([...ASSET_LIFECYCLE_TRANSITIONS.flagged_for_disposal].sort()).toEqual(['available', 'disposed']);
  });

  it('keeps disposed terminal', () => {
    expect(ASSET_LIFECYCLE_TRANSITIONS.disposed).toEqual([]);
  });
});

describe('lifecycleActionsForAsset', () => {
  const asset = { status: 'available', condition: 'serviceable', assetClass: 'PPE', custodianId: null };

  it('offers action labels while keeping the existing API targets', () => {
    expect(lifecycleActionsForAsset(asset)).toEqual([
      { target: 'issued', label: 'Issue asset' },
      { target: 'transferred', label: 'Transfer asset' },
      { target: 'under_repair', label: 'Send for repair' },
      { target: 'flagged_for_disposal', label: 'Flag for disposal' },
    ]);
    expect(lifecycleActionsForAsset({ ...asset, status: 'transferred' })).toEqual([
      { target: 'available', label: 'Confirm arrival' },
    ]);
  });

  it('omits unit actions for supplies and hand-back for unassigned repairs', () => {
    expect(lifecycleActionsForAsset({ ...asset, assetClass: 'IES' }).map(({ target }) => target))
      .toEqual(['under_repair', 'flagged_for_disposal']);
    expect(lifecycleActionsForAsset({ ...asset, status: 'under_repair' }).map(({ target }) => target))
      .toEqual(['available', 'flagged_for_disposal']);
    expect(lifecycleActionsForAsset({ ...asset, status: 'under_repair', custodianId: 'holder' })[0])
      .toEqual({ target: 'issued', label: 'Return to holder' });
  });

  it('keeps completion in the disposal case and offers assessment only when needed', () => {
    const flagged = { ...asset, status: 'flagged_for_disposal' };
    const restore = { target: 'available', label: 'Restore to stock' };
    expect(lifecycleActionsForAsset(flagged)).toEqual([
      restore,
      { target: 'flagged_for_disposal', label: 'Assess as unserviceable' },
    ]);
    expect(lifecycleActionsForAsset({ ...flagged, condition: 'unserviceable' })).toEqual([restore]);
    expect(lifecycleActionsForAsset({ ...asset, status: 'disposed' })).toEqual([]);
  });
});

// Flagging for disposal always needed a written justification; reversing the
// flag takes a written-off item (and the holder's relief) back, so it does too.
describe('lifecycleNotesRequired', () => {
  it('requires notes to flag an asset for disposal, from any status', () => {
    expect(lifecycleNotesRequired('available', 'flagged_for_disposal')).toBe(true);
    expect(lifecycleNotesRequired('issued', 'flagged_for_disposal')).toBe(true);
  });

  it('requires notes to restore a flagged asset to stock', () => {
    expect(lifecycleNotesRequired('flagged_for_disposal', 'available')).toBe(true);
  });

  it('does not require notes to dispose a flagged asset, or for ordinary moves', () => {
    expect(lifecycleNotesRequired('flagged_for_disposal', 'disposed')).toBe(false);
    expect(lifecycleNotesRequired('issued', 'returned')).toBe(false);
    expect(lifecycleNotesRequired('returned', 'available')).toBe(false);
    expect(lifecycleNotesRequired('under_repair', 'available')).toBe(false);
  });

  it('requires nothing before a target is chosen', () => {
    expect(lifecycleNotesRequired('flagged_for_disposal', '')).toBe(false);
  });
});
