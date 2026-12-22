/**
 * Incoming (not yet accepted) customer PO on the mailroom board.
 */
import React from 'react';
import { View, Text, Pressable, Platform } from 'react-native';
import { Badge, Button } from '@/components/ui';
import type { MailroomIncomingRow } from '@/services/inbound-orders.queries';
import { inboundChannelLabel, inboundStatusLabel } from '@/utils/inbound-po-labels';
import { mailroomCardShadowStyle } from '@/components/inventory/PoMailroomPoCard';
import { PoMailroomDragGrip } from '@/components/inventory/PoMailroomPoCard';

type Props = {
  row: MailroomIncomingRow;
  onOpenReview: () => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dragHandleProps?: any;
  showConfirmButton?: boolean;
  onMobileDragStart?: (x: number, y: number) => void;
  onMobileDragMove?: (x: number, y: number) => void;
  onMobileDragEnd?: (x: number, y: number, dragged: boolean) => void;
};

function titleForRow(row: MailroomIncomingRow): string {
  if (row.externalPoNumber?.trim()) return `PO ${row.externalPoNumber.trim()}`;
  if (row.subject?.trim()) return row.subject.trim();
  if (row.customerName?.trim()) return row.customerName.trim();
  return row.fromPhone || row.fromAddress || 'Customer PO';
}

export function PoMailroomIncomingCard({ row, onOpenReview, dragHandleProps, showConfirmButton, onMobileDragStart, onMobileDragMove, onMobileDragEnd }: Props) {
  const preview =
    row.itemPreview && row.itemPreview.length > 0
      ? row.itemPreview.join(', ')
      : row.lineCount && row.lineCount > 0
        ? `${row.lineCount} line(s) on PO`
        : null;

  return (
    <View
      className="rounded-xl border-2 border-sky-500/40 bg-card overflow-hidden mb-2"
      style={mailroomCardShadowStyle()}
    >
      <View className="flex-row items-stretch">
        {Platform.OS === 'web' && dragHandleProps ? (
          <PoMailroomDragGrip dragHandleProps={dragHandleProps} label={`Drag incoming PO ${titleForRow(row)}`} />
        ) : Platform.OS !== 'web' && onMobileDragStart ? (
          <PoMailroomDragGrip
            label={`Drag incoming PO ${titleForRow(row)}`}
            onLongPress={onOpenReview}
            onDragStart={onMobileDragStart}
            onDragMove={onMobileDragMove}
            onDragEnd={onMobileDragEnd}
          />
        ) : null}
        <Pressable className="flex-1 px-3 py-3 active:opacity-90" onPress={onOpenReview}>
          <View className="flex-row flex-wrap items-center gap-1 mb-1">
            <Badge label={inboundChannelLabel(row.channel as never)} color="neutral" />
            <Badge label={inboundStatusLabel(row.status)} color="warning" />
          </View>
          <Text className="text-sm font-bold text-text" numberOfLines={2}>
            {titleForRow(row)}
          </Text>
          {row.customerName?.trim() ? (
            <Text className="text-xs text-muted mt-0.5" numberOfLines={1}>
              {row.customerName}
            </Text>
          ) : null}
          {preview ? (
            <Text className="text-[11px] text-muted mt-1" numberOfLines={2}>
              {preview}
            </Text>
          ) : null}
          <Text className="text-[10px] text-muted mt-1">
            {new Date(row.receivedAt).toLocaleString('en-IN')}
          </Text>
        </Pressable>
      </View>
      {showConfirmButton ? (
        <View className="px-3 pb-3 border-t border-border/60 pt-2">
          <Button label="Confirm for Open POs" size="sm" variant="accent" onPress={onOpenReview} />
        </View>
      ) : null}
    </View>
  );
}