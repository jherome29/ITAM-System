export function normalizeInventoryText(value: string): string {
  return value.normalize('NFKC').replace(/[‐‑–—]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function matchesRequisitionCatalogueItem(
  line: { itemDescription: string; assetClass?: string | null; catalogueBrand?: string | null },
  asset: { itemDescription: string; assetClass: string; brand?: string | null },
): boolean {
  return normalizeInventoryText(asset.itemDescription) === normalizeInventoryText(line.itemDescription)
    && (!line.assetClass || line.assetClass === asset.assetClass)
    && (line.catalogueBrand == null || (asset.brand ?? '') === line.catalogueBrand);
}
