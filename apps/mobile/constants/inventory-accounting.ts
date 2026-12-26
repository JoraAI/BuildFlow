/**
 * Manual vendor bill create UI (inventory) uses Other only.
 * Material bills appear in lists from GRN / scan-invoice (procurement) as MATERIAL.
 */
export const INVENTORY_VENDOR_BILL_MANUAL_CATEGORY_OPTIONS = [{ title: 'Other', value: 'OTHER' }] as const;

/** List/filter labels: Material (stock) and Other (misc). */
export const INVENTORY_VENDOR_BILL_CATEGORY_OPTIONS = [
  { title: 'Material', value: 'MATERIAL' },
  { title: 'Other', value: 'OTHER' },
] as const;

export type InventoryVendorBillCategory =
  (typeof INVENTORY_VENDOR_BILL_CATEGORY_OPTIONS)[number]['value'];

const CONSTRUCTION_BILL_CATEGORIES = new Set(['LABOUR', 'EQUIPMENT', 'SUBCONTRACTOR']);

/** Map legacy construction categories to MATERIAL for inventory UI defaults. */
export function normalizeInventoryBillCategory(category: string | undefined | null): InventoryVendorBillCategory {
  if (!category || CONSTRUCTION_BILL_CATEGORIES.has(category)) return 'MATERIAL';
  if (category === 'OTHER') return 'OTHER';
  return 'MATERIAL';
}