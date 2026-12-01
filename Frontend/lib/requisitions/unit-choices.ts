import type { Asset } from '@/lib/api/assets';
import type { RequisitionItem } from '@/lib/api/requisitions';
import { matchesRequisitionCatalogueItem } from '../../../packages/shared/src/catalogue-match';

/** A line picked from the old stock catalogue names an exact item; a described
 *  line (the only kind requesters can file since 2026-12-01) does not. */
export function isCataloguePicked(item: Pick<RequisitionItem, 'catalogueBrand'>): boolean {
  return item.catalogueBrand != null;
}

/**
 * The units a custodian may hand over for a line, from the available stock of its
 * type. Units matching the description come first as suggestions; for a described
 * line every other unit is allowed too, because the requester never saw stock and
 * the custodian decides what fits. A catalogue-picked line keeps the exact match.
 */
export function unitChoices(item: RequisitionItem, units: Asset[]): { suggested: Asset[]; others: Asset[] } {
  const suggested = units.filter((asset) => matchesRequisitionCatalogueItem(item, asset));
  if (isCataloguePicked(item)) return { suggested, others: [] };
  return { suggested, others: units.filter((asset) => !suggested.includes(asset)) };
}
