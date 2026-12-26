/**
 * Mobile-friendly horizontal tab strip: scrolls to the active chip, comfortable tap targets.
 */
import React, { useEffect, useRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { SegmentedTab } from '@/components/inventory/SegmentedTabs';

function ChipPill<T extends string>({
  tab,
  active,
  onChange,
  icon,
  py,
  textSize,
  iconSize,
}: {
  tab: SegmentedTab<T>;
  active: boolean;
  onChange: (next: T) => void;
  icon?: keyof typeof Ionicons.glyphMap;
  py: string;
  textSize: string;
  iconSize: number;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={() => onChange(tab.value)}
      className={`flex-row items-center gap-1.5 px-3 rounded-full border ${py} ${
        active ? 'bg-primary border-primary' : 'bg-surface border-border'
      }`}
    >
      {icon ? (
        <Ionicons name={icon} size={iconSize} color={active ? '#FFFFFF' : '#64748B'} />
      ) : null}
      <Text className={`${textSize} font-semibold ${active ? 'text-white' : 'text-text'}`} numberOfLines={2}>
        {tab.label}
      </Text>
    </Pressable>
  );
}

export function HorizontalChipTabs<T extends string>({
  tabs,
  value,
  onChange,
  icons,
  inset = 16,
  size = 'md',
  layout = 'scroll',
  className,
}: {
  tabs: readonly SegmentedTab<T>[];
  value: T;
  onChange: (next: T) => void;
  icons?: Partial<Record<T, keyof typeof Ionicons.glyphMap>>;
  inset?: number;
  size?: 'sm' | 'md';
  /** `wrap` — multi-line grid on narrow screens; `scroll` — horizontal scroller (tablet+). */
  layout?: 'scroll' | 'wrap';
  className?: string;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef(new Map<T, number>());

  useEffect(() => {
    if (layout !== 'scroll') return;
    const x = offsets.current.get(value);
    if (x == null) return;
    scrollRef.current?.scrollTo({ x: Math.max(0, x - inset), animated: true });
  }, [value, inset, layout]);

  const py = size === 'sm' ? 'py-1.5' : 'py-2';
  const textSize = size === 'sm' ? 'text-xs' : 'text-sm';
  const iconSize = size === 'sm' ? 14 : 16;
  const rowH = size === 'sm' ? 36 : 40;
  const gap = size === 'sm' ? 6 : 8;

  if (layout === 'wrap') {
    return (
      <View
        className={`shrink-0 flex-row flex-wrap ${className ?? ''}`}
        style={{ paddingHorizontal: inset, gap, rowGap: gap }}
      >
        {tabs.map((t) => (
          <ChipPill
            key={t.value}
            tab={t}
            active={t.value === value}
            onChange={onChange}
            icon={icons?.[t.value]}
            py={py}
            textSize={textSize}
            iconSize={iconSize}
          />
        ))}
      </View>
    );
  }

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
          gap,
          alignItems: 'center',
          flexDirection: 'row',
        }}
      >
        {tabs.map((t) => (
          <View
            key={t.value}
            onLayout={(e) => {
              offsets.current.set(t.value, e.nativeEvent.layout.x);
            }}
          >
            <ChipPill
              tab={t}
              active={t.value === value}
              onChange={onChange}
              icon={icons?.[t.value]}
              py={py}
              textSize={textSize}
              iconSize={iconSize}
            />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}