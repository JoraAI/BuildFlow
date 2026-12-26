/**
 * Shared navigation helpers for the enterprise IM mobile shell.
 */
export function normalizePath(pathname: string): string {
  if (!pathname) return '/';
  const base = pathname.split('?')[0] ?? pathname;
  return base.startsWith('/') ? base : `/${base}`;
}

/** Unsplash — free for commercial use (Unsplash License). */
export const BRAND_IMAGES = {
  sidebarTexture:
    'https://images.unsplash.com/photo-1541888946425-d81bb19240f5?w=800&q=80&auto=format&fit=crop',
  planningHero:
    'https://images.unsplash.com/photo-1503387762-592deb58ef4e?w=1200&q=80&auto=format&fit=crop',
  loginHero:
    'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?w=1400&q=80&auto=format&fit=crop',
  dashboardHero:
    'https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?w=1200&q=80&auto=format&fit=crop',
} as const;

const INVENTORY_TOP_ROUTES = new Set([
  'on-hand',
  'index',
  'materials',
  'sales',
  'procurement',
  'parties',
  'quotes',
  'warehouse',
  'invoices',
  'bills',
  'mailroom',
  'settings',
  'more',
  'cash',
  'activity',
  'reports',
  'backup',
  'profile',
  'notifications',
  'inbound-orders',
  'product-aliases',
  'production',
  'fleet',
]);

/**
 * Detail / nested routes use FormScreenHeader back affordance.
 * List hubs (/inventory/sales) and one-segment tabs do not.
 */
export function isNestedAppRoute(pathname: string): boolean {
  const normalized = normalizePath(pathname);
  if (normalized.startsWith('/platform') || normalized.startsWith('/portal')) return true;
  if (normalized.startsWith('/inventory')) {
    const segments = normalized.split('/').filter(Boolean);
    if (segments.length <= 1) return false;
    const leaf = segments[1] ?? '';
    if (leaf === 'index' || INVENTORY_TOP_ROUTES.has(leaf)) {
      if (segments.length <= 2) return false;
      if (leaf === 'invoices' || leaf === 'bills') {
        return segments.length > 2 && segments[2] !== 'index';
      }
      if (leaf === 'auditor') return segments.length > 2;
      if (leaf === 'stock') return segments.length > 2;
    }
    return segments.length > 2;
  }
  const segments = normalized.split('/').filter(Boolean);
  return segments.length > 1;
}