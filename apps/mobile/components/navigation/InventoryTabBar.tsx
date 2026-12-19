/**
 * Inventory shell navigation.
 *
 * Mobile (<1024): bottom tabs Home · Stock · Sales · [PO inbox] · Production · More
 * Desktop (≥1024): sidebar lists primary + secondary sections (no More hub)
 *
 * Enterprise IM: PO inbox is a primary tab (mobile) and sits in the Store group (desktop).
 */
import { Ionicons } from '@expo/vector-icons';
import { useRouter, usePathname } from 'expo-router';
import { View, Text, Pressable, ScrollView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tabBarPaddingBottom } from '@/components/layout/fab-layout';
import { useViewport } from '@/hooks/useViewport';
import { useVisualViewportFrame } from '@/hooks/useVisualViewportFrame';
import { useAuthStore } from '@/stores/auth.store';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { isEnterpriseImSurface } from '@/constants/enterprise-surface';
import { useInboundPoInboxCounts } from '@/hooks/useInboundPoInboxCounts';
import { CollapsibleNavSection } from '@/components/inventory/CollapsibleNavSection';
import {
  SIDEBAR_WIDTH_COLLAPSED,
  SIDEBAR_WIDTH_EXPANDED,
  useInventoryShellNav,
} from '@/contexts/InventoryShellNavContext';

/** Brand navy — matches theme `primary` (#1E3A5F). */
export const INVENTORY_ACCENT = '#1E3A5F';
export const INVENTORY_ACCENT_SOFT = 'rgba(30, 58, 95, 0.12)';

/** @deprecated Use INVENTORY_ACCENT — kept so older imports keep compiling. */
export const INVENTORY_PINK = INVENTORY_ACCENT;
/** @deprecated Use INVENTORY_ACCENT_SOFT */
export const INVENTORY_PINK_SOFT = INVENTORY_ACCENT_SOFT;

type NavIcon = keyof typeof Ionicons.glyphMap;

export type InventoryNavItem = {
  key: string;
  label: string;
  icon: NavIcon;
  href: string;
};

/** Primary destinations shared by mobile tabs + desktop sidebar. */
export const INVENTORY_PRIMARY_TABS = [
  { key: 'home', label: 'Home', icon: 'home-outline' as const, href: '/inventory' },
  { key: 'stock', label: 'Stock', icon: 'cube-outline' as const, href: '/inventory/materials' },
  { key: 'sales', label: 'Sales', icon: 'receipt-outline' as const, href: '/inventory/sales' },
  {
    key: 'production',
    label: 'Production',
    icon: 'nutrition-outline' as const,
    href: '/inventory/production',
  },
  { key: 'more', label: 'More', icon: 'menu-outline' as const, href: '/inventory/more' },
] as const;

/** Customer PO ingest queue — primary on enterprise IM; otherwise under More / Operations. */
export const INVENTORY_PO_INBOX_NAV: InventoryNavItem = {
  key: 'inbound',
  label: 'PO inbox',
  icon: 'mail-unread-outline',
  href: '/inventory/inbound-orders',
};

/** Enterprise IM fulfillment board — first in Store nav; default post-login landing. */
export const INVENTORY_MAILROOM_NAV: InventoryNavItem = {
  key: 'mailroom',
  label: 'PO mailroom',
  icon: 'albums-outline',
  href: '/inventory/mailroom',
};

/** Secondary destinations — mobile More hub + desktop sidebar (no More entry). */
export const INVENTORY_SECONDARY_NAV: readonly InventoryNavItem[] = [
  { key: 'parties', label: 'Parties', icon: 'people-outline', href: '/inventory/parties' },
  { key: 'cash', label: 'Cash book', icon: 'wallet-outline', href: '/inventory/cash' },
  { key: 'onhand', label: 'On-hand stock', icon: 'layers-outline', href: '/inventory/on-hand' },
  { key: 'procurement', label: 'Purchases', icon: 'bag-outline', href: '/inventory/procurement' },
  { key: 'invoices', label: 'Invoices', icon: 'document-text-outline', href: '/inventory/invoices' },
  { key: 'bills', label: 'Bills', icon: 'newspaper-outline', href: '/inventory/bills' },
  { key: 'quotes', label: 'Quotes', icon: 'create-outline', href: '/inventory/quotes' },
  INVENTORY_PO_INBOX_NAV,
  { key: 'warehouse', label: 'Warehouse', icon: 'business-outline', href: '/inventory/warehouse' },
  { key: 'fleet', label: 'Fleet', icon: 'car-outline', href: '/inventory/fleet' },
  { key: 'reports', label: 'Reports', icon: 'bar-chart-outline', href: '/inventory/reports' },
  { key: 'activity', label: 'Activity', icon: 'time-outline', href: '/inventory/activity' },
  { key: 'backup', label: 'Backup', icon: 'cloud-upload-outline', href: '/inventory/backup' },
  { key: 'settings', label: 'Settings', icon: 'settings-outline', href: '/inventory/settings' },
] as const;

type InventoryTab = (typeof INVENTORY_PRIMARY_TABS)[number];

export type InventoryPrimaryNavItem = InventoryTab | InventoryNavItem;

/** More hub + sidebar: hide PO inbox when it has its own primary tab (enterprise IM). */
export function inventorySecondaryNavItems(enterpriseIm = isEnterpriseImSurface()): InventoryNavItem[] {
  return INVENTORY_SECONDARY_NAV.filter((item) => !(enterpriseIm && item.key === 'inbound'));
}

function visiblePrimaryTabs(
  vertical?: string | null,
  opts?: { includeMore?: boolean; enterpriseIm?: boolean },
): InventoryPrimaryNavItem[] {
  const includeMore = opts?.includeMore ?? true;
  const enterpriseIm = opts?.enterpriseIm ?? isEnterpriseImSurface();
  const out: InventoryPrimaryNavItem[] = [];
  if (enterpriseIm) {
    out.push(INVENTORY_MAILROOM_NAV);
  }
  for (const tab of INVENTORY_PRIMARY_TABS) {
    if (tab.key === 'production' && vertical !== 'MANUFACTURER') continue;
    if (tab.key === 'more' && !includeMore) continue;
    out.push(tab);
    if (tab.key === 'sales' && enterpriseIm) {
      out.push(INVENTORY_PO_INBOX_NAV);
    }
  }
  return out;
}

function isPathActive(
  href: string,
  pathname: string,
  key?: string,
  opts?: { onHandAsStock?: boolean; enterpriseIm?: boolean },
): boolean {
  const enterpriseIm = opts?.enterpriseIm ?? isEnterpriseImSurface();
  if (key === 'mailroom' || href === '/inventory/mailroom') {
    return pathname === '/inventory/mailroom' || pathname.startsWith('/inventory/mailroom/');
  }
  if (key === 'home' || href === '/inventory') {
    return pathname === '/inventory' || pathname === '/inventory/';
  }
  if (key === 'stock' || href === '/inventory/materials') {
    if (pathname.startsWith('/inventory/materials') || pathname.startsWith('/inventory/stock/')) {
      return true;
    }
    // Mobile tabs: on-hand is under Stock. Desktop sidebar has its own On-hand row.
    return Boolean(opts?.onHandAsStock && pathname.startsWith('/inventory/on-hand'));
  }
  if (key === 'inbound' || href === '/inventory/inbound-orders') {
    return pathname === '/inventory/inbound-orders' || pathname.startsWith('/inventory/inbound-orders/');
  }
  if (key === 'more' || href === '/inventory/more') {
    if (pathname.startsWith('/inventory/more')) return true;
    // on-hand highlights Stock on mobile, not More
    if (pathname.startsWith('/inventory/on-hand')) return false;
    return inventorySecondaryNavItems(enterpriseIm).some(
      (item) =>
        item.key !== 'onhand' &&
        (pathname === item.href || pathname.startsWith(`${item.href}/`)),
    );
  }
  if (key === 'onhand' || href === '/inventory/on-hand') {
    return pathname.startsWith('/inventory/on-hand');
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function translatedTabLabel(
  tab: { key: string; label: string },
  translate: (key: string, fallback?: string) => string,
): string {
  return translate(`inventory.tab.${tab.key}`, tab.label);
}

function NavBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  const label = count > 9 ? '9+' : String(count);
  return (
    <View className="absolute -top-0.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 items-center justify-center border border-card">
      <Text className="text-[9px] font-bold text-white">{label}</Text>
    </View>
  );
}

/** Bottom tab bar for inventory shell (phone + tablet). */
export function InventoryMobileTabBar() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const { isWeb } = useViewport();
  const { chromeBottom } = useVisualViewportFrame();
  const { translate } = useInventoryLanguage();
  const vertical = useAuthStore((s) => s.user?.inventoryVertical);
  const enterpriseIm = isEnterpriseImSurface();
  const tabs = visiblePrimaryTabs(vertical, { includeMore: true, enterpriseIm });
  const { needsCheck } = useInboundPoInboxCounts();

  return (
    <View
      className="bg-card border-t border-border"
      style={{ paddingBottom: tabBarPaddingBottom(insets.bottom, isWeb, chromeBottom) }}
    >
      <View className="flex-row items-stretch px-1 pt-1.5">
        {tabs.map((tab) => {
          const isActive = isPathActive(tab.href, pathname, tab.key, { onHandAsStock: true, enterpriseIm });
          const label = translatedTabLabel(tab, translate);
          const color = isActive ? INVENTORY_ACCENT : '#64748B';
          const inboxBadge = tab.key === 'inbound' ? needsCheck : 0;
          return (
            <Pressable
              key={tab.key}
              onPress={() => router.push(tab.href as never)}
              className="flex-1 items-center py-2 active:opacity-70"
              accessibilityRole="button"
              accessibilityLabel={inboxBadge > 0 ? `${label}, ${inboxBadge} to check` : label}
              accessibilityState={{ selected: isActive }}
            >
              <View
                className="w-10 h-7 items-center justify-center rounded-full mb-0.5"
                style={isActive ? { backgroundColor: INVENTORY_ACCENT_SOFT } : undefined}
              >
                <View className="relative">
                  <Ionicons name={tab.icon} size={22} color={color} />
                  <NavBadge count={inboxBadge} />
                </View>
              </View>
              <Text
                className={`text-[10px] font-semibold ${isActive ? '' : 'text-muted'}`}
                style={isActive ? { color: INVENTORY_ACCENT } : undefined}
                numberOfLines={1}
              >
                {tab.key === 'inbound' ? translate('inventory.tab.inboundShort', 'Inbox') : label}
              </Text>
              {isActive ? (
                <View
                  className="w-1 h-1 rounded-full mt-0.5"
                  style={{ backgroundColor: INVENTORY_ACCENT }}
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function SidebarLink({
  item,
  pathname,
  onPress,
  badgeCount = 0,
  enterpriseIm,
  compact = false,
}: {
  item: InventoryNavItem;
  pathname: string;
  onPress: () => void;
  badgeCount?: number;
  enterpriseIm?: boolean;
  compact?: boolean;
}) {
  const isActive = isPathActive(item.href, pathname, item.key, { enterpriseIm });
  const color = isActive ? INVENTORY_ACCENT : '#64748B';
  const webTitle = Platform.OS === 'web' ? ({ title: item.label } as Record<string, string>) : {};
  return (
    <Pressable
      onPress={onPress}
      {...webTitle}
      className={`flex-row items-center rounded-xl ${compact ? 'justify-center px-2 py-2.5' : 'px-3 py-2.5'} ${
        isActive ? 'border-l-[3px] border-primary' : 'border-l-[3px] border-transparent'
      } ${isActive ? '' : 'active:bg-surface'}`}
      style={isActive ? { backgroundColor: INVENTORY_ACCENT_SOFT } : undefined}
      accessibilityRole="button"
      accessibilityLabel={
        badgeCount > 0 ? `${item.label}, ${badgeCount} notifications` : item.label
      }
      accessibilityState={{ selected: isActive }}
    >
      <View className="relative">
        <Ionicons name={item.icon} size={compact ? 20 : 18} color={color} />
        <NavBadge count={badgeCount} />
      </View>
      {compact ? null : (
        <>
          <Text
            className={`ml-3 text-sm font-semibold flex-1 ${isActive ? '' : 'text-muted'}`}
            style={isActive ? { color: INVENTORY_ACCENT } : undefined}
            numberOfLines={1}
          >
            {item.label}
          </Text>
          {badgeCount > 0 ? (
            <Text className="text-xs font-semibold text-amber-600 ml-1">{badgeCount}</Text>
          ) : null}
        </>
      )}
    </Pressable>
  );
}

function SidebarGroupDivider() {
  return <View className="h-px bg-border my-2 mx-2" />;
}

/** Vertical nav rail for inventory shell (desktop). Lists sections — no More hub. */
export function InventorySidebar() {
  const router = useRouter();
  const pathname = usePathname();
  const { translate } = useInventoryLanguage();
  const { sidebarCollapsed, toggleSidebar } = useInventoryShellNav();
  const vertical = useAuthStore((s) => s.user?.inventoryVertical);
  const enterpriseIm = isEnterpriseImSurface();
  const primary = visiblePrimaryTabs(vertical, { includeMore: false, enterpriseIm });
  const { needsCheck } = useInboundPoInboxCounts();
  const operationsKeys = enterpriseIm
    ? ['parties', 'cash', 'onhand', 'procurement', 'invoices', 'bills', 'quotes', 'warehouse', 'fleet']
    : ['parties', 'cash', 'onhand', 'procurement', 'invoices', 'bills', 'quotes', 'inbound', 'warehouse'];

  const storeActive = primary.some((tab) =>
    isPathActive(tab.href, pathname, tab.key, { enterpriseIm }),
  );
  const operationsNav = INVENTORY_SECONDARY_NAV.filter((item) => operationsKeys.includes(item.key));
  const operationsActive = operationsNav.some((item) =>
    isPathActive(item.href, pathname, item.key, { enterpriseIm }),
  );
  const adminKeys = ['reports', 'activity', 'backup', 'settings'] as const;
  const adminNav = INVENTORY_SECONDARY_NAV.filter((item) =>
    adminKeys.includes(item.key as (typeof adminKeys)[number]),
  );
  const adminActive = adminNav.some((item) =>
    isPathActive(item.href, pathname, item.key, { enterpriseIm }),
  );

  const sidebarWidth = sidebarCollapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH_EXPANDED;
  const compact = sidebarCollapsed;

  const renderPrimary = () =>
    primary.map((tab) => (
      <SidebarLink
        key={tab.key}
        compact={compact}
        item={{
          key: tab.key,
          label: translatedTabLabel(tab, translate),
          icon: tab.icon,
          href: tab.href,
        }}
        pathname={pathname}
        enterpriseIm={enterpriseIm}
        badgeCount={tab.key === 'inbound' ? needsCheck : 0}
        onPress={() => router.push(tab.href as never)}
      />
    ));

  const renderOperations = () =>
    operationsNav.map((item) => (
      <SidebarLink
        key={item.key}
        compact={compact}
        item={item}
        pathname={pathname}
        enterpriseIm={enterpriseIm}
        badgeCount={item.key === 'inbound' ? needsCheck : 0}
        onPress={() => router.push(item.href as never)}
      />
    ));

  const renderAdmin = () =>
    adminNav.map((item) => (
      <SidebarLink
        key={item.key}
        compact={compact}
        item={item}
        pathname={pathname}
        enterpriseIm={enterpriseIm}
        onPress={() => router.push(item.href as never)}
      />
    ));

  return (
    <View
      className="relative bg-card border-r border-border shrink-0 min-h-0 self-stretch"
      style={{ width: sidebarWidth }}
      accessibilityLabel={translate('inventory.shell.nav', 'Inventory navigation')}
    >
      <Pressable
        onPress={toggleSidebar}
        accessibilityRole="button"
        accessibilityLabel={sidebarCollapsed ? 'Expand navigation panel' : 'Collapse navigation panel'}
        accessibilityState={{ expanded: !sidebarCollapsed }}
        className="absolute z-20 -right-3 top-[72px] w-7 h-7 rounded-full bg-card border border-border items-center justify-center shadow-sm active:opacity-80"
        style={Platform.OS === 'web' ? ({ boxShadow: '0 1px 4px rgba(0,0,0,0.12)' } as object) : undefined}
      >
        <Ionicons
          name={sidebarCollapsed ? 'chevron-forward' : 'chevron-back'}
          size={16}
          color={INVENTORY_ACCENT}
        />
      </Pressable>

      <View className="flex-1 min-h-0 py-4 px-2">
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
          {compact ? (
            <>
              {renderPrimary()}
              <SidebarGroupDivider />
              {renderOperations()}
              <SidebarGroupDivider />
              {renderAdmin()}
            </>
          ) : (
            <>
              <CollapsibleNavSection
                title={translate('inventory.shell.store', 'Store')}
                keepExpandedWhen={storeActive}
              >
                {renderPrimary()}
              </CollapsibleNavSection>
              <CollapsibleNavSection
                title={translate('inventory.shell.operations', 'Operations')}
                keepExpandedWhen={operationsActive}
              >
                {renderOperations()}
              </CollapsibleNavSection>
              <CollapsibleNavSection
                title={translate('inventory.shell.admin', 'Admin')}
                keepExpandedWhen={adminActive}
              >
                {renderAdmin()}
              </CollapsibleNavSection>
            </>
          )}
        </ScrollView>

        <Pressable
          onPress={toggleSidebar}
          className={`flex-row items-center rounded-lg py-2.5 mt-1 active:bg-surface ${
            compact ? 'justify-center px-2' : 'px-3'
          }`}
          accessibilityRole="button"
          accessibilityLabel={sidebarCollapsed ? 'Expand navigation panel' : 'Collapse navigation panel'}
        >
          <Ionicons
            name={sidebarCollapsed ? 'chevron-forward' : 'chevron-back'}
            size={18}
            color="#64748B"
          />
          {compact ? null : (
            <Text className="ml-2 text-xs font-semibold text-muted">
              {translate('inventory.shell.collapseNav', 'Collapse menu')}
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}
