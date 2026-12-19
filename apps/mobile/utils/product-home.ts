import { getAppVariant, isNativeProductLocked } from '@/constants/app-variant';
import { isEnterpriseImSurface } from '@/constants/enterprise-surface';

export type ProductMode = 'construction' | 'inventory' | undefined | null;

export type InventoryHomeHref = '/inventory' | '/inventory/mailroom';

/** Inventory entry route — enterprise IM clerks land on PO mailroom first. */
export function homeHrefForProduct(_productMode?: ProductMode): InventoryHomeHref {
  if (isEnterpriseImSurface()) return '/inventory/mailroom';
  return '/inventory';
}

/**
 * Native BuildFlow Inventory must not open construction shell.
 * Construction productMode is treated as mismatch on locked inventory builds;
 * this enterprise branch has no construction shell.
 */
export function isProductMismatch(productMode: ProductMode): boolean {
  if (!isNativeProductLocked()) return false;
  const variant = getAppVariant();
  if (variant === 'inventory') return productMode !== 'inventory';
  // No construction shell on this branch — treat construction lock as mismatch.
  if (variant === 'construction') return true;
  return false;
}
