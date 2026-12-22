/**
 * Desktop PO detail drawer for mailroom (partial reasons, history).
 */
import React from 'react';
import { View, Text, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { MAILROOM_PARTIAL_REASON_LABELS } from '@buildflow/shared';

type DrawerData = {
  salesOrderId: string;
  soNumber: string;
  customerName: string;
  channel: string;
  lines: Array<{
    salesOrderLineId: string;
    itemName: string;
    orderedQty: number;
    deliveredQty: number;
    remainingQty: number;
    partialHold: {
      reasonCategory: string;
      explanation: string;
      outstandingDays: number;
      delayed: boolean;
      partialSinceAt: string;
    } | null;
  }>;
  dispatchHistory: Array<{ filename: string; dispatchedAt: string | null }>;
};

export function MailroomPoDetailDrawer({
  salesOrderId,
  onClose,
  fullScreen,
}: {
  salesOrderId: string | null;
  onClose: () => void;
  fullScreen?: boolean;
}) {
  const q = useQuery({
    queryKey: ['mailroom-po-detail', salesOrderId],
    enabled: Boolean(salesOrderId),
    queryFn: () =>
      apiFetch<DrawerData>(`/inventory/inbound-orders/mailroom-board/po/${salesOrderId}`),
  });

  if (!salesOrderId) return null;

  return (
    <View
      className={`absolute top-0 right-0 bottom-0 w-full bg-card border-l border-border shadow-lg z-50 ${
        fullScreen ? 'left-0 max-w-none' : 'max-w-md'
      }`}
      style={
        fullScreen
          ? undefined
          : ({ boxShadow: '-8px 0 24px rgba(15,23,42,0.12)' } as object)
      }
    >
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Text className="text-base font-bold text-text">PO details</Text>
        <Pressable onPress={onClose} accessibilityLabel="Close drawer" className="p-2">
          <Ionicons name="close" size={22} color="#64748b" />
        </Pressable>
      </View>
      {q.isLoading ? (
        <ActivityIndicator className="mt-8" />
      ) : q.data ? (
        <ScrollView className="flex-1 px-4 py-3">
          <Text className="text-lg font-bold text-text">{q.data.soNumber}</Text>
          <Text className="text-sm text-muted">{q.data.customerName}</Text>
          <Text className="text-[11px] text-muted mt-1 capitalize">{q.data.channel.toLowerCase()}</Text>
          <Text className="text-xs font-semibold text-text mt-4 mb-2">Line fulfilment</Text>
          {q.data.lines.map((line: DrawerData['lines'][number]) => (
            <View key={line.salesOrderLineId} className="mb-3 p-3 rounded-xl border border-border">
              <Text className="text-sm font-medium text-text">{line.itemName}</Text>
              <Text className="text-[11px] text-muted mt-1">
                Ordered {line.orderedQty} · Dispatched {line.deliveredQty} · Remaining {line.remainingQty}
              </Text>
              {line.partialHold ? (
                <View className="mt-2">
                  <Text
                    className={`text-[11px] font-semibold ${line.partialHold.delayed ? 'text-danger' : 'text-amber-700'}`}
                  >
                    {line.partialHold.delayed
                      ? `Delayed · ${line.partialHold.outstandingDays} days`
                      : `${line.partialHold.outstandingDays} days outstanding`}
                  </Text>
                  <Text className="text-[11px] text-text mt-1">
                    {MAILROOM_PARTIAL_REASON_LABELS[line.partialHold.reasonCategory as keyof typeof MAILROOM_PARTIAL_REASON_LABELS] ??
                      line.partialHold.reasonCategory}
                  </Text>
                  <Text className="text-[11px] text-muted mt-0.5">{line.partialHold.explanation}</Text>
                </View>
              ) : null}
            </View>
          ))}
          {q.data.dispatchHistory.length > 0 ? (
            <>
              <Text className="text-xs font-semibold text-text mt-2 mb-2">Dispatch history</Text>
              {q.data.dispatchHistory.map((h: DrawerData['dispatchHistory'][number], i: number) => (
                <Text key={i} className="text-[11px] text-muted mb-1">
                  {h.filename}
                  {h.dispatchedAt ? ` · ${h.dispatchedAt.slice(0, 10)}` : ''}
                </Text>
              ))}
            </>
          ) : null}
        </ScrollView>
      ) : (
        <Text className="text-sm text-muted p-4">Could not load PO details</Text>
      )}
    </View>
  );
}