/**
 * Shared PO detail body for mailroom (web drawer + native sheet).
 */
import React from 'react';
import { View, Text, ScrollView, ActivityIndicator } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { MAILROOM_PARTIAL_REASON_LABELS } from '@buildflow/shared';
import { errorMessageFromUnknown } from '@/utils/validation-errors';

export type MailroomPoDetailData = {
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
      expectedResolutionAt?: string | null;
    } | null;
    reasonAudits: Array<{
      previousReason: string | null;
      newReason: string;
      previousExplanation: string | null;
      newExplanation: string;
      updatedAt: string;
    }>;
  }>;
  dispatchHistory: Array<{ filename: string; dispatchedAt: string | null }>;
};

export function useMailroomPoDetail(salesOrderId: string | null) {
  return useQuery({
    queryKey: ['mailroom-po-detail', salesOrderId],
    enabled: Boolean(salesOrderId),
    queryFn: () =>
      apiFetch<MailroomPoDetailData>(`/inventory/inbound-orders/mailroom-board/po/${salesOrderId}`),
  });
}

export function MailroomPoDetailPanel({ salesOrderId }: { salesOrderId: string }) {
  const q = useMailroomPoDetail(salesOrderId);

  if (q.isLoading) {
    return (
      <View className="flex-1 items-center justify-center py-12">
        <ActivityIndicator size="large" />
        <Text className="text-sm text-muted mt-3">Loading PO details…</Text>
      </View>
    );
  }
  if (q.isError) {
    return (
      <Text className="text-sm text-muted p-4">
        Could not load PO details. {errorMessageFromUnknown(q.error, 'Try again in a moment.')}
      </Text>
    );
  }
  if (!q.data) {
    return <Text className="text-sm text-muted p-4">No details for this PO.</Text>;
  }

  const data = q.data;

  return (
    <ScrollView className="flex-1 px-4 py-3" contentContainerStyle={{ paddingBottom: 32 }}>
      <Text className="text-lg font-bold text-text">{data.soNumber}</Text>
      <Text className="text-sm text-muted">{data.customerName}</Text>
      <Text className="text-[11px] text-muted mt-1 capitalize">{data.channel.toLowerCase()}</Text>
      <Text className="text-xs font-semibold text-text mt-4 mb-2">Line fulfilment</Text>
      {data.lines.map((line: MailroomPoDetailData['lines'][number]) => (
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
                  : line.partialHold.outstandingDays >= 3
                    ? `Aging · ${line.partialHold.outstandingDays} days`
                    : `${line.partialHold.outstandingDays} days outstanding`}
              </Text>
              <Text className="text-[11px] text-text mt-1">
                {MAILROOM_PARTIAL_REASON_LABELS[
                  line.partialHold.reasonCategory as keyof typeof MAILROOM_PARTIAL_REASON_LABELS
                ] ?? line.partialHold.reasonCategory}
              </Text>
              <Text className="text-[11px] text-muted mt-0.5">{line.partialHold.explanation}</Text>
              {line.partialHold.expectedResolutionAt ? (
                <Text className="text-[11px] text-muted mt-1">
                  Expected resolution {line.partialHold.expectedResolutionAt.slice(0, 10)}
                </Text>
              ) : null}
            </View>
          ) : null}
          {line.reasonAudits?.length ? (
            <View className="mt-2 pt-2 border-t border-border/60">
              <Text className="text-[10px] font-semibold text-muted uppercase tracking-wide mb-1.5">
                Reason history
              </Text>
              {line.reasonAudits.map((audit, idx) => (
                <View key={`${audit.updatedAt}-${idx}`} className="mb-2">
                  <Text className="text-[10px] text-muted">
                    {audit.updatedAt.slice(0, 10)} ·{' '}
                    {audit.previousReason
                      ? `${MAILROOM_PARTIAL_REASON_LABELS[audit.previousReason as keyof typeof MAILROOM_PARTIAL_REASON_LABELS] ?? audit.previousReason} → ${
                          MAILROOM_PARTIAL_REASON_LABELS[audit.newReason as keyof typeof MAILROOM_PARTIAL_REASON_LABELS] ??
                          audit.newReason
                        }`
                      : MAILROOM_PARTIAL_REASON_LABELS[
                          audit.newReason as keyof typeof MAILROOM_PARTIAL_REASON_LABELS
                        ] ?? audit.newReason}
                  </Text>
                  {audit.previousExplanation && audit.previousReason ? (
                    <Text className="text-[10px] text-muted mt-0.5" numberOfLines={2}>
                      Was: {audit.previousExplanation}
                    </Text>
                  ) : null}
                  <Text className="text-[10px] text-text mt-0.5" numberOfLines={3}>
                    {audit.newExplanation}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ))}
      {data.dispatchHistory.length > 0 ? (
        <>
          <Text className="text-xs font-semibold text-text mt-2 mb-2">Dispatch history & invoices</Text>
          {data.dispatchHistory.map((h: MailroomPoDetailData['dispatchHistory'][number], i: number) => (
            <Text key={i} className="text-[11px] text-muted mb-1">
              {h.filename}
              {h.dispatchedAt ? ` · ${h.dispatchedAt.slice(0, 10)}` : ''}
            </Text>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}