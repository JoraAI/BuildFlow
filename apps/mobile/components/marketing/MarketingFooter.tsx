import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { MarketingContent } from '@/components/marketing/MarketingContent';
import { footerBlurb, isEnterpriseImSurface, marketingBrandName } from '@/utils/marketing-variant';
import {
  ENTERPRISE_CUSTOMER_URL,
  ENTERPRISE_PROVIDER_LINE,
} from '@/constants/enterprise-surface';
import { Linking } from 'react-native';

export function MarketingFooter() {
  const router = useRouter();
  const brand = marketingBrandName();
  const enterprise = isEnterpriseImSurface();

  return (
    <View className="w-full bg-primary border-t border-white/10">
      <MarketingContent className="py-10">
        <Text className="text-white text-xl font-bold mb-2">{brand}</Text>
        <Text className="text-white/60 text-sm mb-6 max-w-md">{footerBlurb()}</Text>
        <View className="flex-row flex-wrap gap-4 mb-6">
          <FooterLink label="About" onPress={() => router.push('/about')} />
          {enterprise ? (
            <FooterLink
              label="Visit website"
              onPress={() => void Linking.openURL(ENTERPRISE_CUSTOMER_URL)}
            />
          ) : (
            <FooterLink label="Talk to sales" onPress={() => router.push('/pricing')} />
          )}
          <FooterLink label="Privacy" onPress={() => router.push('/privacy')} />
          <FooterLink label="Terms" onPress={() => router.push('/terms')} />
          <FooterLink label="SMS opt-in" onPress={() => router.push('/sms-opt-in')} />
          <FooterLink label="Login" onPress={() => router.push('/login')} />
          {enterprise ? null : (
            <FooterLink label="Sign Up" onPress={() => router.push('/signup')} />
          )}
        </View>
        <Text className="text-white/40 text-xs">
          {enterprise ? ENTERPRISE_PROVIDER_LINE : `${brand} v2.0 - by Jora AI`}
        </Text>
      </MarketingContent>
    </View>
  );
}

function FooterLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} className="active:opacity-70">
      <Text className="text-white/80 text-sm font-medium">{label}</Text>
    </Pressable>
  );
}
