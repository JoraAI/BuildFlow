/**
 * Enterprise IM — PO mailroom (fulfillment board). Default landing for clerks.
 */
import React, { useState } from 'react';
import { View, ScrollView, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useViewport } from '@/hooks/useViewport';
import { inventoryPageListPadding } from '@/components/inventory/InventoryScreenList';
import { PoMailroomFlowHint } from '@/components/inventory/PoMailroomFlowHint';
import { PoMailroomBoard } from '@/components/inventory/PoMailroomBoard';

export default function InventoryMailroomScreen() {
  const router = useRouter();
  const { isPhone, isDesktop } = useViewport();
  const qc = useQueryClient();
  const [pullRefreshing, setPullRefreshing] = useState(false);

  return (
    <View className="flex-1 bg-surface min-h-0">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          padding: isDesktop ? 24 : 16,
          paddingBottom: isPhone ? inventoryPageListPadding() + 24 : 32,
          maxWidth: isDesktop ? 1200 : undefined,
          width: '100%',
          alignSelf: 'center',
          flexGrow: 1,
        }}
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
        <PoMailroomFlowHint variant="mailroom" />
        <View className="min-h-[400px] flex-1">
          <PoMailroomBoard
            onReviewPo={(inboundId) =>
              router.push(`/inventory/inbound-orders?review=${inboundId}` as never)
            }
          />
        </View>
      </ScrollView>
    </View>
  );
}