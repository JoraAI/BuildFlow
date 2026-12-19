/**
 * Inventory shell layout (INVENTORY_PRODUCT).
 *
 * Inventory tenants land here. Enterprise IM branch: no construction shell.
 */
import React from 'react';
import { Redirect, Stack, usePathname } from 'expo-router';
import { View, Text, Platform, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/stores/auth.store';
import { useViewport } from '@/hooks/useViewport';
import { InventorySidebar, InventoryMobileTabBar } from '@/components/navigation/InventoryTabBar';
import { InventoryShellNavProvider } from '@/contexts/InventoryShellNavContext';
import { CompanyLogo } from '@/components/ui/Avatar';
import { BuildFlowMark } from '@/components/brand/BuildFlowMark';
import { AssistantFab } from '@/components/navigation/AssistantFab';
import { AssistantOverlay } from '@/components/assistant/AssistantOverlay';
import { OfflineBanner } from '@/components/common/OfflineBanner';
import { SubscriptionGateBanner } from '@/components/common/SubscriptionGateBanner';
import { InventoryLanguageProvider, useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
// INVENTORY_HORIZONTAL_PLATFORM (Phase 8.5): in-app notification bell.
import { useRouter } from 'expo-router';
import { useKeyboardOpen } from '@/hooks/useKeyboardOpen';
import { useInventoryLiveSync } from '@/hooks/useInventoryLiveSync';
import { WrongProductScreen } from '@/components/auth/WrongProductScreen';
import { isProductMismatch } from '@/utils/product-home';

export default function InventoryLayout() {
  return (
    <InventoryLanguageProvider>
      <InventoryLayoutBody />
    </InventoryLanguageProvider>
  );
}

function InventoryLayoutBody() {
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const { isDesktop, isPhone } = useViewport();
  const pathname = usePathname();
  const router = useRouter();
  const { translate } = useInventoryLanguage();
  const { data: unreadCount } = useInventoryLiveSync();
  const keyboardOpen = useKeyboardOpen();

  if (!isAuthenticated) return <Redirect href="/login" />;
  if (!user) return null;

  if (isProductMismatch(user.productMode)) {
    return <WrongProductScreen />;
  }

  // Enterprise IM: non-inventory productMode still uses this shell (ERP removed).
  const isAuditor = user.role === 'AUDITOR';
  if (isAuditor && !pathname.startsWith('/inventory/auditor')) {
    return <Redirect href="/inventory/auditor" />;
  }

  // Detail routes (invoices/[id], bills/[id]) render their own back-header -
  // hide the shell top bar so headers don't double-pad. Bottom nav stays.
  // Reports (/inventory/reports) renders its own back-header too.
  const isDetailRoute =
    pathname.startsWith('/inventory/invoices/') ||
    pathname.startsWith('/inventory/bills/') ||
    pathname.startsWith('/inventory/stock/') ||
    pathname.startsWith('/inventory/auditor') ||
    pathname === '/inventory/reports';

  return (
    <InventoryShellNavProvider>
    <View className="flex-1 bg-surface min-h-0">
      <OfflineBanner />
      <SubscriptionGateBanner />
      <View className="flex-1 flex-row min-h-0">
        {isDesktop && !isAuditor ? <InventorySidebar /> : null}

        <View className="flex-1 flex-col min-w-0 min-h-0 relative">
          {/* Top bar (hidden on detail routes which render their own header) */}
          {!isDetailRoute ? (
            <View
              className="bg-card border-b border-border px-6 flex-row items-center gap-3 shrink-0"
              style={{
                zIndex: 100,
                elevation: 8,
                paddingTop: Platform.OS !== 'web' ? insets.top : 0,
                minHeight: 48 + (Platform.OS !== 'web' ? insets.top : 0),
                paddingVertical: 6,
              }}
            >
              <View className="flex-row items-center gap-2 shrink-0 min-w-0">
                <BuildFlowMark size={32} />
                {/* M3: shorter mobile title; min-w-0 + numberOfLines so the
                    company chip never gets crushed mid-name. */}
                <Text
                  className="text-sm font-bold text-text shrink"
                  numberOfLines={1}
                >
                  {isPhone
                    ? translate('inventory.shell.titleMobile', 'Inventory')
                    : translate('inventory.shell.title', 'BuildFlow · Inventory')}
                </Text>
              </View>
              <View className="flex-1 min-w-0" />
              <Pressable
                onPress={() => router.push('/inventory/notifications')}
                className="relative p-2 rounded-lg border border-border bg-surface items-center justify-center shrink-0"
              >
                <Text className="text-lg text-text">🔔</Text>
                {Number(unreadCount ?? 0) > 0 ? (
                  <View className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] rounded-full bg-danger items-center justify-center px-1">
                    <Text className="text-[10px] font-bold text-white">{unreadCount}</Text>
                  </View>
                ) : null}
              </Pressable>
              <View className="flex-row items-center bg-surface rounded-lg px-3 py-1.5 border border-border gap-2 max-w-[220px] min-w-0 shrink">
                <CompanyLogo name={user.companyName} logoUrl={user.companyLogoUrl} size={26} />
                <Text className="text-sm font-semibold text-text shrink" numberOfLines={1}>
                  {user.companyName}
                </Text>
              </View>
            </View>
          ) : null}

          <View className="flex-1 min-h-0">
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { flex: 1, minHeight: 0, backgroundColor: 'transparent' },
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Screen name="mailroom" />
              <Stack.Screen name="on-hand" />
              <Stack.Screen name="stock/[resourceId]" />
              <Stack.Screen name="materials" />
              <Stack.Screen name="more" />
              <Stack.Screen name="cash" />
              <Stack.Screen name="activity" />
              <Stack.Screen name="backup" />
              <Stack.Screen name="parties" />
              <Stack.Screen name="quotes" />
              <Stack.Screen name="inbound-orders" />
              <Stack.Screen name="production" />
              <Stack.Screen name="sales" />
              <Stack.Screen name="warehouse" />
              <Stack.Screen name="procurement" />
              <Stack.Screen name="invoices/index" />
              <Stack.Screen name="invoices/[id]" />
              <Stack.Screen name="bills/index" />
              <Stack.Screen name="bills/[id]" />
              <Stack.Screen name="reports" />
              <Stack.Screen name="notifications" />
              <Stack.Screen name="settings" />
              <Stack.Screen name="profile" />
              <Stack.Screen name="auditor/index" />
              <Stack.Screen name="auditor/[id]" />
            </Stack>
          </View>

          {!isDesktop && !keyboardOpen && !isAuditor ? <InventoryMobileTabBar /> : null}
          <AssistantFab />
          <AssistantOverlay />
        </View>
      </View>
    </View>
    </InventoryShellNavProvider>
  );
}
