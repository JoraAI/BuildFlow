/**
 * Expandable PO card for the mailroom queue (native + web presentation).
 */
import React from 'react';
import { View, Text, Pressable, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Badge, Button } from '@/components/ui';
import type { MailroomBoardLine, MailroomPoCard } from '@/services/inbound-orders.queries';
import { inboundChannelLabel } from '@/utils/inbound-po-labels';

export function poLabelFromCard(card: MailroomPoCard): string {
  return card.externalPoNumber ? `PO ${card.externalPoNumber}` : card.soNumber;
}

function slaBadge(sla: string): { label: string; color: 'danger' | 'warning' | 'neutral' } | null {
  if (sla === 'overdue') return { label: 'Overdue', color: 'danger' };
  if (sla === 'due_soon') return { label: 'Due soon', color: 'warning' };
  return null;
}

export function mailroomPoSlaBorder(sla: string): string {
  if (sla === 'overdue') return 'border-danger';
  if (sla === 'due_soon') return 'border-amber-500';
  return 'border-border';
}

export function mailroomCardShadowStyle(): object | undefined {
  return Platform.OS === 'web'
    ? ({
        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08), 0 6px 16px rgba(15, 23, 42, 0.06)',
      } as object)
    : undefined;
}

type LineRowProps = {
  line: MailroomBoardLine;
  onPlanLine?: () => void;
  dragHandle?: React.ReactNode;
  nested?: boolean;
};

export function PoMailroomLineRow({ line, onPlanLine, dragHandle, nested }: LineRowProps) {
  const lineSla = slaBadge(line.sla);
  return (
    <View
      className={`flex-row items-center gap-2 py-2.5 px-3 ${
        nested ? 'border-t border-border/70 bg-surface/80' : 'rounded-xl border border-border bg-card mb-2'
      }`}
    >
      {dragHandle}
      <View className="w-9 h-9 rounded-xl bg-primary/10 items-center justify-center shrink-0">
        <Ionicons name="cube-outline" size={18} color="#1E3A5F" />
      </View>
      <View className="flex-1 min-w-0">
        <Text className="text-sm font-medium text-text" numberOfLines={2}>
          {line.itemName}
        </Text>
        <View className="flex-row flex-wrap items-center gap-1 mt-0.5">
          <Text className="text-[11px] text-muted">
            {line.remainingQty} {line.unit}
            {line.reservedQty > 0 ? ` · ${line.reservedQty} staged` : ''}
          </Text>
          {lineSla ? <Badge label={lineSla.label} color={lineSla.color} /> : null}
          <Text className="text-[10px] text-muted">· ship {line.shipBy}</Text>
        </View>
      </View>
      {onPlanLine ? (
        <Button label="Plan" size="sm" variant="secondary" onPress={onPlanLine} />
      ) : null}
    </View>
  );
}

export function PoMailroomPoCardHeader({
  card,
  expanded,
  onToggleExpand,
  leading,
}: {
  card: MailroomPoCard;
  expanded: boolean;
  onToggleExpand: () => void;
  leading?: React.ReactNode;
}) {
  const poLabel = poLabelFromCard(card);
  const badge = slaBadge(card.sla);

  return (
    <View className="flex-row items-stretch flex-1 min-w-0">
      {leading}
      <Pressable
        onPress={onToggleExpand}
        className="flex-1 px-3 py-3 active:opacity-90"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
      >
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <View className="flex-row flex-wrap items-center gap-1 mb-1.5">
              <Badge label={inboundChannelLabel(card.channel as never)} color="neutral" />
              {badge ? <Badge label={badge.label} color={badge.color} /> : null}
            </View>
            <Text className="text-base font-bold text-text" numberOfLines={1}>
              {poLabel}
            </Text>
            <Text className="text-sm text-muted mt-0.5" numberOfLines={1}>
              {card.customerName}
            </Text>
            <Text className="text-xs text-muted mt-1">
              {card.lines.length} item{card.lines.length === 1 ? '' : 's'} · Ship by {card.shipBy}
            </Text>
          </View>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={22} color="#64748b" />
        </View>
        {!expanded ? (
          <Text className="text-[11px] text-primary font-semibold mt-2">Tap to view items in this PO</Text>
        ) : null}
      </Pressable>
    </View>
  );
}

export function PoMailroomPoCardActions({
  onMoveDispatch,
  onEditShipBy,
  onUploadInvoice,
}: {
  onMoveDispatch: () => void;
  onEditShipBy: () => void;
  onUploadInvoice: () => void;
}) {
  return (
    <View className="flex-row flex-wrap gap-2 p-3 border-t border-border/60 bg-surface/50">
      <Button label="Move all to dispatch" size="sm" variant="accent" onPress={onMoveDispatch} />
      <Button label="Edit ship-by" size="sm" variant="secondary" onPress={onEditShipBy} />
      <Button label="Upload invoice" size="sm" variant="secondary" onPress={onUploadInvoice} />
    </View>
  );
}

type PoCardProps = {
  card: MailroomPoCard;
  expanded: boolean;
  onToggleExpand: () => void;
  onMoveDispatch: () => void;
  onEditShipBy: () => void;
  onUploadInvoice: () => void;
  onPlanLine: (line: MailroomBoardLine) => void;
  poDragHandle?: React.ReactNode;
};

export function PoMailroomPoCard({
  card,
  expanded,
  onToggleExpand,
  onMoveDispatch,
  onEditShipBy,
  onUploadInvoice,
  onPlanLine,
  poDragHandle,
}: PoCardProps) {
  return (
    <View
      className={`rounded-2xl border-2 bg-card overflow-hidden mb-4 ${mailroomPoSlaBorder(card.sla)}`}
      style={mailroomCardShadowStyle()}
    >
      <PoMailroomPoCardHeader
        card={card}
        expanded={expanded}
        onToggleExpand={onToggleExpand}
        leading={poDragHandle}
      />
      {expanded ? (
        <View className="border-t border-border/80">
          <Text className="text-[10px] font-semibold text-muted uppercase tracking-wide px-3 pt-2 pb-1">
            Items on this PO
          </Text>
          {card.lines.map((line) => (
            <PoMailroomLineRow
              key={line.salesOrderLineId}
              line={line}
              nested
              onPlanLine={() => onPlanLine(line)}
            />
          ))}
          <PoMailroomPoCardActions
            onMoveDispatch={onMoveDispatch}
            onEditShipBy={onEditShipBy}
            onUploadInvoice={onUploadInvoice}
          />
        </View>
      ) : null}
    </View>
  );
}

export function PoMailroomDragGrip({
  dragHandleProps,
  label,
  compact,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dragHandleProps?: any;
  label: string;
  compact?: boolean;
}) {
  if (Platform.OS !== 'web') return null;
  return (
    <View
      {...dragHandleProps}
      className={`px-2 justify-center border-r border-border/60 bg-surface/60 cursor-grab ${
        compact ? 'py-2' : 'min-h-[72px]'
      }`}
      accessibilityLabel={label}
    >
      <Ionicons name="reorder-three-outline" size={22} color="#64748b" />
    </View>
  );
}