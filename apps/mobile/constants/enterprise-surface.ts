/**
 * Enterprise IM deploy (e.g. Sree Vijaya Sales on Vercel).
 * Gated by EXPO_PUBLIC_ENTERPRISE_IM at build time — unset keeps SaaS dual-product UI.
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
  return raw === '1' || raw === 'true' || raw === 'yes';
}

/** Marketing/auth copy paths use inventory-only when enterprise. */
export function effectiveMarketingVariant(): AppVariant {
  if (isEnterpriseImSurface()) return 'inventory';
  return rawAppVariant();
}