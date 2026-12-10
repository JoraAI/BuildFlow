/**
 * Public marketing layout - no auth required.
 * Privacy / Terms stay public even when logged in (Twilio & store compliance).
 */
import { Redirect, Stack, usePathname } from 'expo-router';
import { View } from 'react-native';
import { useAuthStore } from '@/stores/auth.store';
import { MarketingAssistantFab } from '@/components/marketing/MarketingAssistantFab';
import { isEnterpriseImSurface } from '@/constants/enterprise-surface';

export default function PublicLayout() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const pathname = usePathname();
  const isLegalPage =
    pathname === '/privacy' ||
    pathname === '/terms' ||
    pathname === '/sms-opt-in' ||
    pathname === '/delete-account';

  if (isAuthenticated && !isLegalPage) {
    return <Redirect href="/inventory" />;
  }

  return (
    <View className="flex-1 relative">
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="pricing" />
        <Stack.Screen name="about" />
        <Stack.Screen name="privacy" />
        <Stack.Screen name="terms" />
        <Stack.Screen name="sms-opt-in" />
        <Stack.Screen name="delete-account" />
      </Stack>
      {!isLegalPage && !isEnterpriseImSurface() ? <MarketingAssistantFab /> : null}
    </View>
  );
}
