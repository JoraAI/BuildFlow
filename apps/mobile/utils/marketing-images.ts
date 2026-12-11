/**
 * Public marketing hero / preview imagery (Unsplash License).
 */
import { BRAND_IMAGES } from '@/constants/navigation';
import { effectiveMarketingVariant } from '@/constants/enterprise-surface';

/** Warehouse aisles — inventory / distribution landing. */
const INVENTORY_LOGIN_HERO =
  'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?w=1400&q=80&auto=format&fit=crop';

/** Logistics / stock movement — product mock panel backdrop. */
const INVENTORY_PRODUCT_PREVIEW =
  'https://images.unsplash.com/photo-1566576912321-d58ddd7a6088?w=1200&q=80&auto=format&fit=crop';

export function marketingLoginHeroImage(): string {
  return effectiveMarketingVariant() === 'inventory'
    ? INVENTORY_LOGIN_HERO
    : BRAND_IMAGES.loginHero;
}

export function marketingProductPreviewImage(): string {
  return effectiveMarketingVariant() === 'inventory'
    ? INVENTORY_PRODUCT_PREVIEW
    : BRAND_IMAGES.planningHero;
}