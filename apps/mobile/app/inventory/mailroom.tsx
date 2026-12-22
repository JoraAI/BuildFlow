/**
 * Enterprise IM — PO mailroom (fulfillment board). Default landing for clerks.
 */
import React, { useState } from 'react';
import { View, ScrollView, RefreshControl, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useViewport } from '@/hooks/useViewport';
import { inventoryPageListPadding } from '@/components/inventory/InventoryScreenList';
import { PoMailroomBoard } from '@/components/inventory/PoMailroomBoard';

export default function InventoryMailroomScreen() {
  const { isPhone, isDesktop } = useViewport();
  const qc = useQueryClient();
  const [pullRefreshing, setPullRefreshing] = useState(false);

  const pagePadding = {
    padding: isDesktop ? 24 : 16,
    paddingBottom: isPhone ? inventoryPageListPadding() + 24 : 32,
    maxWidth: isDesktop ? 1920 : undefined,
    width: '100%' as const,
    alignSelf: 'center' as const,
  };

  const board = (
    <View className="w-full">
      <PoMailroomBoard />
    </View>
  );

  const onRefresh = () => {
    setPullRefreshing(true);
    void qc
      .invalidateQueries({ queryKey: ['inbound-orders', 'mailroom-board'] })
      .finally(() => setPullRefreshing(false));
  };

  // Web: outer ScrollView grows with board height; sticky filters live inside PoMailroomBoard.
  if (Platform.OS === 'web') {
    return (
      <View className="flex-1 bg-surface min-h-0 w-full">
        <ScrollView
          className="flex-1 w-full"
          contentContainerStyle={{
            ...pagePadding,
            paddingBottom: pagePadding.paddingBottom,
            flexGrow: 1,
          }}
          nestedScrollEnabled
          style={({ WebkitOverflowScrolling: 'touch' } as object)}
        >
          {board}
        </ScrollView>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-surface min-h-0">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          ...pagePadding,
          flexGrow: 1,
          minHeight: '100%',
        }}
        nestedScrollEnabled
        refreshControl={<RefreshControl refreshing={pullRefreshing} onRefresh={onRefresh} />}
      >
        <View className="flex-1 min-h-[520px]">{board}</View>
      </ScrollView>
    </View>
  );
}