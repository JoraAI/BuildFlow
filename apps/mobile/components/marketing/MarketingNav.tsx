import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useViewport } from '@/hooks/useViewport';
import { StartFreeTrialButton } from '@/components/marketing/StartFreeTrialButton';
import { BuildFlowMark } from '@/components/brand/BuildFlowMark';
import { isEnterpriseImSurface, marketingBrandName } from '@/utils/marketing-variant';
import { ENTERPRISE_CUSTOMER_URL } from '@/constants/enterprise-surface';
import { Linking } from 'react-native';

export function MarketingNav() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isDesktop } = useViewport();
  const brand = marketingBrandName();
  const enterprise = isEnterpriseImSurface();

  return (
    <View
      className="bg-primary border-b border-white/10"
      style={{ paddingTop: Math.max(insets.top, 12) }}
    >
      <View
        className={`flex-row items-center justify-between px-4 pb-3 ${
          isDesktop ? 'max-w-6xl w-full self-center px-8' : ''
        }`}
      >
        <Pressable
          onPress={() => router.push('/')}
          className="flex-row items-center gap-2 active:opacity-80"
        >
          <BuildFlowMark size={36} />
          <Text className="text-white text-lg font-bold" numberOfLines={1}>
            {brand}
          </Text>
        </Pressable>

        <View className="flex-row items-center gap-2">
          {isDesktop && (
            <>
              <Pressable onPress={() => router.push('/about')} className="px-3 py-2">
                <Text className="text-white/80 text-sm font-medium">About</Text>
              </Pressable>
              {enterprise ? (
                <Pressable
                  onPress={() => void Linking.openURL(ENTERPRISE_CUSTOMER_URL)}
                  className="px-3 py-2"
                >
                  <Text className="text-white/80 text-sm font-medium">Contact</Text>
                </Pressable>
              ) : (
                <Pressable onPress={() => router.push('/pricing')} className="px-3 py-2">
                  <Text className="text-white/80 text-sm font-medium">Talk to sales</Text>
                </Pressable>
              )}
            </>
          )}
          <Pressable
            onPress={() => router.push('/login')}
            className="px-3 py-2 rounded-lg border border-white/30 active:opacity-80"
          >
            <Text className="text-white text-sm font-semibold">Login</Text>
          </Pressable>
          {enterprise ? null : (
            <StartFreeTrialButton
              onPress={() => router.push('/signup')}
              size="sm"
              label="Free trial"
            />
          )}
        </View>
      </View>
    </View>
  );
}
