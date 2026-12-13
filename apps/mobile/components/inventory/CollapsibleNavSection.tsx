/**
 * Collapsible group header for sidebar / page rails (Store, Operations, Sales sections, …).
 */
import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export function CollapsibleNavSection({
  title,
  children,
  defaultExpanded = true,
  keepExpandedWhen,
}: {
  title: string;
  children: React.ReactNode;
  defaultExpanded?: boolean;
  /** When true, section stays open (e.g. contains the active route). */
  keepExpandedWhen?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    if (keepExpandedWhen) setExpanded(true);
  }, [keepExpandedWhen]);

  const open = expanded || Boolean(keepExpandedWhen);

  return (
    <View className="mb-1">
      <Pressable
        onPress={() => setExpanded((v) => !v)}
        className="flex-row items-center px-3 py-2 rounded-lg active:bg-surface"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <Text className="text-xs font-bold text-muted uppercase flex-1 tracking-wide">{title}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color="#64748B" />
      </Pressable>
      {open ? <View className="pb-1">{children}</View> : null}
    </View>
  );
}