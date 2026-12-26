/** Server/catalog search: wait for pause, then query API (inventory branch standard). */
export const INVENTORY_SERVER_SEARCH_MIN_CHARS = 4;
export const INVENTORY_SERVER_SEARCH_DEBOUNCE_MS = 2000;

export function normalizeInventorySearchQuery(q: string): string {
  return q.trim();
}

/** Debounced text sent to list APIs; empty when below min length. */
export function inventorySearchQueryForApi(debouncedTrimmed: string): string {
  const q = normalizeInventorySearchQuery(debouncedTrimmed);
  return q.length >= INVENTORY_SERVER_SEARCH_MIN_CHARS ? q : '';
}

/** Pure text/status match helpers for inventory list filters (client-side). */

export function matchesText(
  parts: Array<string | number | null | undefined>,
  q: string,
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return parts.some((p) => {
    if (p == null) return false;
    return String(p).toLowerCase().includes(needle);
  });
}

/** Minimum search length before category / brand substring matches count (avoids "pipe" ⊂ "Pipes"). */
export const INVENTORY_RESOURCE_SECONDARY_SEARCH_MIN_LEN = 5;

type InventoryResourceSearchFields = {
  name?: string | number | null;
  category?: string | number | null;
  genericName?: string | number | null;
  sku?: string | number | null;
  itemCode?: string | number | null;
  barcode?: string | number | null;
  brandOrSpec?: string | number | null;
  hsnSacCode?: string | number | null;
};

/** Item-master search: name/SKU/code first; category & brand only for longer queries. */
export function matchesInventoryResourceSearch(
  fields: InventoryResourceSearchFields,
  q: string,
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const primary = [
    fields.name,
    fields.genericName,
    fields.sku,
    fields.itemCode,
    fields.barcode,
    fields.hsnSacCode,
  ];
  if (matchesText(primary, needle)) return true;
  if (needle.length >= INVENTORY_RESOURCE_SECONDARY_SEARCH_MIN_LEN) {
    return matchesText([fields.category, fields.brandOrSpec], needle);
  }
  return false;
}

export function matchesStatus(actual: string | null | undefined, status: string | null | undefined): boolean {
  if (!status || status.toUpperCase() === 'ALL') return true;
  return (actual ?? '').toUpperCase() === status.toUpperCase();
}
