import { getAppVariant, isNativeProductLocked } from '@/constants/app-variant';

export type ProductMode = 'construction' | 'inventory' | undefined | null;

/** Enterprise IM branch: always inventory home. */
export function homeHrefForProduct(_productMode?: ProductMode): '/inventory' {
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
