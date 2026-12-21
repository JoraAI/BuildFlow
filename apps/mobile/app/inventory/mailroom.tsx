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
    maxWidth: isDesktop ? 1680 : undefined,
    width: '100%' as const,
    alignSelf: 'center' as const,
  };

  const board = (
    <View className="flex-1 min-h-0 min-h-[360px]">
      <PoMailroomBoard />
    </View>
  );

  // Outer ScrollView on desktop web breaks @hello-pangea/dnd pointer offset; phone web scrolls the page.
  if (Platform.OS === 'web') {
    return (
      <View
        className="flex-1 bg-surface min-h-0"
        style={
          isPhone
            ? ({
                ...pagePadding,
                overflow: 'scroll',
                // RN Web: momentum scrolling on iOS Safari
                ...({ WebkitOverflowScrolling: 'touch' } as object),
              } as const)
            : pagePadding
        }
      >
        {board}
      </View>
    );
  }

  return (
    <View className="flex-1 bg-surface min-h-0">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ ...pagePadding, flexGrow: 0, paddingBottom: pagePadding.paddingBottom }}
        nestedScrollEnabled
        refreshControl={
          <RefreshControl
            refreshing={pullRefreshing}
            onRefresh={() => {
              setPullRefreshing(true);
              void qc
                .invalidateQueries({ queryKey: ['inbound-orders', 'mailroom-board'] })
                .finally(() => setPullRefreshing(false));
            }}
          />
        }
      >
        {board}
      </ScrollView>
    </View>
  );
}