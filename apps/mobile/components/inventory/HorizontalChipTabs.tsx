/**
 * Mobile-friendly horizontal tab strip: scrolls to the active chip, comfortable tap targets.
 */
import React, { useEffect, useRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { SegmentedTab } from '@/components/inventory/SegmentedTabs';

export function HorizontalChipTabs<T extends string>({
  tabs,
  value,
  onChange,
  icons,
  inset = 16,
  size = 'md',
  className,
}: {
  tabs: readonly SegmentedTab<T>[];
  value: T;
  onChange: (next: T) => void;
  icons?: Partial<Record<T, keyof typeof Ionicons.glyphMap>>;
  inset?: number;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef(new Map<T, number>());

  useEffect(() => {
    const x = offsets.current.get(value);
    if (x == null) return;
    scrollRef.current?.scrollTo({ x: Math.max(0, x - inset), animated: true });
  }, [value, inset]);

  const py = size === 'sm' ? 'py-1.5' : 'py-2';
  const textSize = size === 'sm' ? 'text-xs' : 'text-sm';
  const iconSize = size === 'sm' ? 14 : 16;
  const rowH = size === 'sm' ? 36 : 40;

  return (
    <View className={`shrink-0 ${className ?? ''}`}>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={{ flexGrow: 0, flexShrink: 0, maxHeight: rowH + 8 }}
        contentContainerStyle={{
          paddingHorizontal: inset,
          gap: size === 'sm' ? 6 : 8,
          alignItems: 'center',
          flexDirection: 'row',
        }}
      >
        {tabs.map((t) => {
          const active = t.value === value;
          const icon = icons?.[t.value];
          return (
            <Pressable
              key={t.value}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => onChange(t.value)}
              onLayout={(e) => {
                offsets.current.set(t.value, e.nativeEvent.layout.x);
              }}
              className={`flex-row items-center gap-1.5 px-3 rounded-full border ${py} ${
                active ? 'bg-primary border-primary' : 'bg-surface border-border'
              }`}
            >
              {icon ? (
                <Ionicons
                  name={icon}
                  size={iconSize}
                  color={active ? '#FFFFFF' : '#64748B'}
                />
              ) : null}
              <Text
                className={`${textSize} font-semibold ${active ? 'text-white' : 'text-text'}`}
                numberOfLines={1}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}