/**
 * Sales workspace section switcher — vertical rail on wide screens, horizontal scroll on phone.
 */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { SegmentedTab } from '@/components/inventory/SegmentedTabs';
import { HorizontalChipTabs } from '@/components/inventory/HorizontalChipTabs';

export const SALES_SECTION_TAB_ICONS: Partial<Record<string, keyof typeof Ionicons.glyphMap>> = {
  orders: 'document-text-outline',
  schedule: 'calendar-outline',
  deliveries: 'bus-outline',
  returns: 'return-down-back-outline',
  notes: 'receipt-outline',
  cash: 'wallet-outline',
  ready: 'cube-outline',
  trips: 'map-outline',
  challans: 'document-text-outline',
};

export function SalesSectionNav<T extends string>({
  tabs,
  value,
  onChange,
  vertical = false,
  className,
}: {
  tabs: readonly SegmentedTab<T>[];
  value: T;
  onChange: (next: T) => void;
  vertical?: boolean;
  className?: string;
}) {
  if (!vertical) {
    return (
      <HorizontalChipTabs
        tabs={tabs}
        value={value}
        onChange={onChange}
        icons={SALES_SECTION_TAB_ICONS}
        className={className ?? 'py-2'}
      />
    );
  }

  return (
    <View className={`py-3 px-2 gap-0.5 ${className ?? ''}`}>
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <Pressable
            key={t.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(t.value)}
            className={`flex-row items-center gap-2 px-3 py-2.5 rounded-lg ${
              active ? 'bg-primary/10 border border-primary/30' : 'border border-transparent'
            }`}
          >
            <Ionicons
              name={SALES_SECTION_TAB_ICONS[t.value] ?? 'ellipse-outline'}
              size={18}
              color={active ? '#1E3A5F' : '#64748B'}
            />
            <Text className={`text-sm font-semibold flex-1 ${active ? 'text-primary' : 'text-text'}`}>
              {t.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}