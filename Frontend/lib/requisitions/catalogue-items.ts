// Pure helpers for requisition lines — kept out of the components so they can be
// unit-tested in vitest's node environment.

/** The form's hard ceiling on requested quantity (matches the input max). Fixed,
 *  never the stock count, which requesters may not see (CICC, 2026-12-01). */
export const MAX_REQUEST_QUANTITY = 99;

/** Queue/list label for a requisition's lines. Flags lines the server found
 *  no available inventory match for at submission. `inInventory` is absent on
 *  rows that predate the flag — those are left unmarked rather than guessed. */
export function requisitionItemsLabel(
  items: ReadonlyArray<{ itemDescription: string; inInventory?: boolean }>,
): string {
  return items
    .map((i) => (i.inInventory === false ? `${i.itemDescription} (not in inventory)` : i.itemDescription))
    .join(', ');
}
