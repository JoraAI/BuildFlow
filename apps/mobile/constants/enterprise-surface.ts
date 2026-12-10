/**
 * Enterprise IM deploy (Sree Vijaya Sales). Lives on enterprise/im-sreevijayasales only.
 * Defaults ON at build time so Vercel does not need a manual env to ship tenant UI.
 * Set EXPO_PUBLIC_ENTERPRISE_IM=0 locally to preview dual-product SaaS copy on this branch.
 */
import type { AppVariant } from '@/constants/app-variant';

function rawAppVariant(): AppVariant {
  const raw = (process.env.EXPO_PUBLIC_APP_VARIANT ?? '').trim().toLowerCase();
  if (raw === 'inventory' || raw === 'construction') return raw;
  return 'web';
}

export const ENTERPRISE_CUSTOMER_NAME = 'Sree Vijaya Sales';

export const ENTERPRISE_CUSTOMER_URL = 'https://sreevijayasales.in/';

/** Shown in footers and auth fine print. */
export const ENTERPRISE_PROVIDER_LINE =
  'Inventory platform by BuildFlow · Technology by Jora AI & StaffingPros';

export function isEnterpriseImSurface(): boolean {
  const raw = (process.env.EXPO_PUBLIC_ENTERPRISE_IM ?? '').trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'no') return false;
  return true;
}

/** Marketing/auth copy paths use inventory-only when enterprise. */
export function effectiveMarketingVariant(): AppVariant {
  if (isEnterpriseImSurface()) return 'inventory';
  return rawAppVariant();
}