/**
 * Expandable PO card for the mailroom queue (native + web presentation).
 */
import React from 'react';
import { View, Text, Pressable, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Badge } from '@/components/ui';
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
  dragHandle?: React.ReactNode;
  nested?: boolean;
  /** Dispatched column: show shipped qty (and remaining when partial). */
  showDispatchedQty?: boolean;
};

function mailroomLineQtyLabel(line: MailroomBoardLine, showDispatchedQty: boolean): string {
  if (!showDispatchedQty) {
    return `${line.remainingQty} ${line.unit}${line.reservedQty > 0 ? ` · ${line.reservedQty} staged` : ''}`;
  }
  const shipped = line.deliveredQty;
  if (line.remainingQty > 0.0001) {
    return `${shipped} ${line.unit} dispatched · ${line.remainingQty} left on PO`;
  }
  return `${shipped} ${line.unit} dispatched`;
}

export function PoMailroomLineRow({ line, dragHandle, nested, showDispatchedQty }: LineRowProps) {
  const lineSla = slaBadge(line.sla);
  const qtyText = mailroomLineQtyLabel(line, showDispatchedQty === true);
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
          <Text className="text-[11px] text-muted">{qtyText}</Text>
          {lineSla ? <Badge label={lineSla.label} color={lineSla.color} /> : null}
          <Text className="text-[10px] text-muted">· ship {line.shipBy}</Text>
        </View>
      </View>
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
  const itemPreview = card.lines
    .map((line) => line.itemName?.trim())
    .filter((name): name is string => Boolean(name));
  const previewLine =
    itemPreview.length > 0
      ? itemPreview.length <= 3
        ? itemPreview.join(', ')
        : `${itemPreview.slice(0, 3).join(', ')} +${itemPreview.length - 3} more`
      : null;
  const fulfillment = card.fulfillmentPercent ?? 0;
  const delayed = card.hasDelayedLine === true;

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
            {fulfillment > 0 || (card.remainingLineQty ?? 0) > 0 ? (
              <View className="mt-2 mb-1">
                <View className="h-1.5 rounded-full bg-surface overflow-hidden">
                  <View
                    className={`h-full rounded-full ${delayed ? 'bg-danger' : 'bg-primary'}`}
                    style={{ width: `${Math.min(100, fulfillment)}%` }}
                  />
                </View>
                <Text className="text-[10px] text-muted mt-0.5">
                  {fulfillment}% fulfilled
                  {(card.remainingLineQty ?? 0) > 0 ? ` · ${card.remainingLineQty} remaining` : ''}
                </Text>
              </View>
            ) : null}
            <Text className="text-xs text-muted mt-1">
              {card.lines.length} item{card.lines.length === 1 ? '' : 's'} · Ship by {card.shipBy}
            </Text>
            {!expanded && previewLine ? (
              <Text className="text-[11px] text-muted mt-1" numberOfLines={2}>
                {previewLine}
              </Text>
            ) : null}
          </View>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={22} color="#64748b" />
        </View>
        {!expanded ? (
          <Text className="text-[11px] text-muted mt-2">Tap to expand line items · drag from ≡ handle</Text>
        ) : null}
      </Pressable>
    </View>
  );
}

type PoCardProps = {
  card: MailroomPoCard;
  expanded: boolean;
  onToggleExpand: () => void;
  poDragHandle?: React.ReactNode;
  renderLine?: (line: MailroomBoardLine) => React.ReactNode;
};

export function PoMailroomPoCard({
  card,
  expanded,
  onToggleExpand,
  poDragHandle,
  renderLine,
}: PoCardProps) {
  return (
    <View
      className={`rounded-2xl border-2 bg-card overflow-hidden mb-3 ${mailroomPoSlaBorder(card.sla)}`}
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
          {card.lines.map((line) =>
            renderLine ? (
              <React.Fragment key={line.salesOrderLineId}>{renderLine(line)}</React.Fragment>
            ) : (
              <PoMailroomLineRow key={line.salesOrderLineId} line={line} nested />
            ),
          )}
          <Text className="text-[10px] text-muted px-3 py-2 border-t border-border/50">
            Drag to Yet to dispatch, then drop on Dispatched to upload proof
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function PoMailroomDragGrip({
  dragHandleProps,
  label,
  compact,
  onLongPress,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dragHandleProps?: any;
  label: string;
  compact?: boolean;
  onLongPress?: () => void;
}) {
  const icon = <Ionicons name="reorder-three-outline" size={22} color="#64748b" />;

  if (Platform.OS === 'web') {
    const className = `px-2 justify-center border-r border-border/60 bg-surface/60 cursor-grab active:cursor-grabbing select-none ${
      compact ? 'py-2' : 'min-h-[72px]'
    }`;
    if (dragHandleProps) {
      return (
        <div {...dragHandleProps} className={className} style={{ touchAction: 'none' }} aria-label={label}>
          {icon}
        </div>
      );
    }
    return (
      <View className={className} accessibilityLabel={label}>
        {icon}
      </View>
    );
  }

  return (
    <Pressable
      onLongPress={onLongPress}
      delayLongPress={350}
      className={`px-2.5 justify-center border-r border-border/60 bg-surface/60 ${
        compact ? 'py-2' : 'min-h-[72px]'
      }`}
      accessibilityLabel={`${label}. Long-press to plan dispatch`}
    >
      {icon}
    </Pressable>
  );
}