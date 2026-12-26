/** Vendor bill categories for Inventory / IM (no construction ERP cost types). */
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