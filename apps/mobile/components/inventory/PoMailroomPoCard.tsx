/**
 * Expandable PO card for the mailroom queue (native + web presentation).
 */
import React from 'react';
import { View, Text, Pressable, Platform, PanResponder } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Badge } from '@/components/ui';
import type { MailroomBoardLine, MailroomPoCard } from '@/services/inbound-orders.queries';
import { inboundChannelLabel } from '@/utils/inbound-po-labels';
import { partialAgingTier } from '@/components/inventory/mailroom-column-stats';
import { MAILROOM_PARTIAL_REASON_LABELS, type MailroomPartialReasonCategory } from '@buildflow/shared';

export function poLabelFromCard(card: MailroomPoCard): string {
  return card.externalPoNumber ? `PO ${card.externalPoNumber}` : card.soNumber;
}

type UrgencyBadge = { label: string; color: 'danger' | 'warning' | 'neutral' | 'success' };

export function mailroomCardUrgencyBadge(card: MailroomPoCard): UrgencyBadge | null {
  const remaining = card.remainingLineQty ?? 0;
  if (remaining <= 0.0001 && (card.dispatchedLineQty ?? 0) > 0) {
    return { label: 'Completed', color: 'success' };
  }
  if (card.sla === 'overdue' && remaining > 0.0001) return { label: 'Overdue', color: 'danger' };
  if (card.sla === 'due_soon') return { label: 'Due soon', color: 'warning' };
  return null;
}

function slaBadge(sla: string, remainingQty: number): UrgencyBadge | null {
  if (sla === 'overdue' && remainingQty > 0.0001) return { label: 'Overdue', color: 'danger' };
  if (sla === 'due_soon') return { label: 'Due soon', color: 'warning' };
  return null;
}

export function mailroomPoSlaBorder(card: MailroomPoCard): string {
  const urgency = mailroomCardUrgencyBadge(card);
  if (urgency?.color === 'danger') return 'border-danger';
  if (urgency?.color === 'warning') return 'border-amber-500';
  if (card.hasDelayedLine) return 'border-danger/50';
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
  onEditHoldReason?: (line: MailroomBoardLine) => void;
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

function partialLineBadge(line: MailroomBoardLine): UrgencyBadge | null {
  const hold = line.partialHold;
  if (!hold || line.remainingQty <= 0.0001) return null;
  const tier = partialAgingTier(hold.outstandingDays);
  if (hold.delayed || tier === 'delayed') {
    return { label: `Delayed · ${hold.outstandingDays}d`, color: 'danger' };
  }
  if (tier === 'aging') return { label: 'Aging', color: 'warning' };
  return null;
}

function partialReasonLabel(category: string): string {
  return (
    MAILROOM_PARTIAL_REASON_LABELS[category as MailroomPartialReasonCategory] ?? category
  );
}

export function PoMailroomLineRow({
  line,
  dragHandle,
  nested,
  showDispatchedQty,
  onEditHoldReason,
}: LineRowProps) {
  const lineSla = slaBadge(line.sla, line.remainingQty);
  const partialBadge = partialLineBadge(line);
  const qtyText = mailroomLineQtyLabel(line, showDispatchedQty === true);
  const hold = line.partialHold;
  return (
    <View
      className={`flex-row items-center gap-2 py-2.5 px-3 ${
        nested
          ? `border-t border-border/70 bg-surface/80 ${partialBadge?.color === 'danger' ? 'border-l-2 border-l-danger' : ''}`
          : 'rounded-xl border border-border bg-card mb-2'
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
          {partialBadge ? <Badge label={partialBadge.label} color={partialBadge.color} /> : null}
          <Text className="text-[10px] text-muted">· ship {line.shipBy}</Text>
        </View>
        {hold && line.remainingQty > 0.0001 ? (
          <Text className="text-[10px] text-muted mt-1" numberOfLines={2}>
            Hold: {partialReasonLabel(hold.reasonCategory)}
            {hold.explanation ? ` — ${hold.explanation}` : ''}
          </Text>
        ) : null}
      </View>
      {onEditHoldReason && hold && line.remainingQty > 0.0001 ? (
        <Pressable
          onPress={() => onEditHoldReason(line)}
          hitSlop={8}
          accessibilityLabel="Edit hold reason"
          className="shrink-0 px-2 py-1 rounded-lg border border-border"
        >
          <Text className="text-[10px] font-semibold text-primary">Edit</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function PoMailroomPoCardHeader({
  card,
  expanded,
  onToggleExpand,
  leading,
  wide,
  onOpenDetails,
  summaryOnly,
}: {
  card: MailroomPoCard;
  expanded: boolean;
  onToggleExpand: () => void;
  leading?: React.ReactNode;
  wide?: boolean;
  onOpenDetails?: () => void;
  summaryOnly?: boolean;
}) {
  const poLabel = poLabelFromCard(card);
  const urgency = mailroomCardUrgencyBadge(card);
  const fulfillment = card.fulfillmentPercent ?? 0;
  const delayed = card.hasDelayedLine === true;
  const orderedQty = card.lines.reduce((n, l) => n + (l.orderedQty ?? 0), 0);
  const dispatchedQty = card.dispatchedLineQty ?? 0;
  const remainingQty = card.remainingLineQty ?? 0;

  return (
    <View className="flex-row items-stretch flex-1 min-w-0">
      {leading}
      <Pressable
        onPress={onToggleExpand}
        onLongPress={onOpenDetails}
        className="flex-1 px-3 py-2.5 active:opacity-90"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
      >
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text
              className={`font-bold text-text ${wide ? 'text-base' : 'text-sm'}`}
              numberOfLines={wide ? 2 : 1}
            >
              {poLabel}
            </Text>
            <Text className={`text-muted mt-0.5 ${wide ? 'text-sm' : 'text-xs'}`} numberOfLines={wide ? 2 : 1}>
              {card.customerName}
            </Text>
            <View className="flex-row flex-wrap items-center gap-1 mt-1.5">
              <Badge label={inboundChannelLabel(card.channel as never)} color="neutral" />
              {urgency ? <Badge label={urgency.label} color={urgency.color} /> : null}
              {delayed && urgency?.color !== 'danger' ? (
                <Badge label="Partial delay" color="danger" />
              ) : null}
            </View>
            <View className="mt-2 mb-0.5">
              <View className="h-1.5 rounded-full bg-surface overflow-hidden">
                <View
                  className={`h-full rounded-full ${delayed && urgency?.color !== 'success' ? 'bg-danger/80' : 'bg-primary'}`}
                  style={{ width: `${Math.min(100, fulfillment)}%` }}
                />
              </View>
              <Text className="text-[10px] text-muted mt-0.5">
                {fulfillment}% fulfilled
              </Text>
            </View>
            <Text className="text-[10px] text-muted" numberOfLines={wide ? 3 : 2}>
              Ordered {Math.round(orderedQty)} · Dispatched {Math.round(dispatchedQty)}
              {remainingQty > 0.0001 ? ` · Outstanding ${Math.round(remainingQty)}` : ''}
            </Text>
            <Text className="text-[10px] text-muted mt-0.5">
              Ship by {card.shipBy} · {card.lines.length} line{card.lines.length === 1 ? '' : 's'}
            </Text>
          </View>
          <View className="items-center gap-1">
            {onOpenDetails ? (
              <Pressable
                onPress={onOpenDetails}
                hitSlop={8}
                accessibilityLabel="Open PO details"
                className="p-1"
              >
                <Ionicons name="document-text-outline" size={18} color="#64748b" />
              </Pressable>
            ) : null}
            {summaryOnly ? (
              <Ionicons name="chevron-forward" size={20} color="#64748b" />
            ) : (
              <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={20} color="#64748b" />
            )}
          </View>
        </View>
        {!expanded ? (
          <Text className="text-[10px] text-muted mt-1.5">
            {summaryOnly
              ? 'Tap for items · hold ≡ to move stage'
              : Platform.OS === 'web'
                ? 'Expand items · drag ≡ to move stage'
                : 'Expand items · hold the move grip, then drop on a pulsing destination'}
          </Text>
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
  wide?: boolean;
  onOpenDetails?: () => void;
  /** List shows PO summary only; tap opens the lines sheet. */
  summaryOnly?: boolean;
};

export function PoMailroomPoCard({
  card,
  expanded,
  onToggleExpand,
  poDragHandle,
  renderLine,
  wide,
  onOpenDetails,
  summaryOnly = false,
}: PoCardProps) {
  const showLinesInline = expanded && !summaryOnly;
  return (
    <View
      className={`rounded-2xl border-2 bg-card overflow-hidden mb-3 ${mailroomPoSlaBorder(card)}`}
      style={mailroomCardShadowStyle()}
    >
      <PoMailroomPoCardHeader
        card={card}
        expanded={showLinesInline}
        onToggleExpand={onToggleExpand}
        leading={poDragHandle}
        wide={wide}
        onOpenDetails={onOpenDetails}
        summaryOnly={summaryOnly}
      />
      {showLinesInline ? (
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
  onDragStart,
  onDragMove,
  onDragEnd,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dragHandleProps?: any;
  label: string;
  compact?: boolean;
  onLongPress?: () => void;
  onDragStart?: (x: number, y: number) => void;
  onDragMove?: (x: number, y: number) => void;
  onDragEnd?: (x: number, y: number, dragged: boolean) => void;
}) {
  const holdTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragging = React.useRef(false);
  const panResponder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          dragging.current = false;
          const { pageX, pageY } = event.nativeEvent;
          holdTimer.current = setTimeout(() => {
            dragging.current = true;
            onDragStart?.(pageX, pageY);
          }, 320);
        },
        onPanResponderMove: (_event, gesture) => {
          if (dragging.current) onDragMove?.(gesture.moveX, gesture.moveY);
        },
        onPanResponderRelease: (_event, gesture) => {
          if (holdTimer.current) clearTimeout(holdTimer.current);
          holdTimer.current = null;
          if (dragging.current) {
            onDragEnd?.(gesture.moveX, gesture.moveY, true);
          } else {
            onLongPress?.();
            onDragEnd?.(gesture.moveX, gesture.moveY, false);
          }
          dragging.current = false;
        },
        onPanResponderTerminate: (_event, gesture) => {
          if (holdTimer.current) clearTimeout(holdTimer.current);
          holdTimer.current = null;
          if (dragging.current) onDragEnd?.(gesture.moveX, gesture.moveY, false);
          dragging.current = false;
        },
      }),
    [onLongPress, onDragStart, onDragMove, onDragEnd],
  );
  const icon = (
    <View className="items-center gap-0.5">
      <Ionicons name="reorder-three-outline" size={22} color="#475569" />
      <Ionicons name="swap-horizontal" size={11} color="#64748b" />
    </View>
  );

  if (Platform.OS === 'web') {
    const className = `px-2 justify-center border-r border-border/60 bg-surface/60 cursor-grab active:cursor-grabbing select-none ${
      compact ? 'py-2' : 'min-h-[72px]'
    }`;
    if (onDragStart && onDragMove && onDragEnd) {
      return (
        <div
          className={className}
          style={{ touchAction: 'none', userSelect: 'none' }}
          aria-label={label}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            (event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId);
            dragging.current = false;
            const x = event.clientX;
            const y = event.clientY;
            holdTimer.current = setTimeout(() => {
              dragging.current = true;
              onDragStart(x, y);
            }, 320);
          }}
          onPointerMove={(event) => {
            if (dragging.current) onDragMove(event.clientX, event.clientY);
          }}
          onPointerUp={(event) => {
            if (holdTimer.current) clearTimeout(holdTimer.current);
            holdTimer.current = null;
            if (dragging.current) onDragEnd(event.clientX, event.clientY, true);
            else onLongPress?.();
            dragging.current = false;
          }}
          onPointerCancel={(event) => {
            if (holdTimer.current) clearTimeout(holdTimer.current);
            holdTimer.current = null;
            if (dragging.current) onDragEnd(event.clientX, event.clientY, false);
            dragging.current = false;
          }}
        >
          {icon}
        </div>
      );
    }
    if (dragHandleProps) {
      return (
        <div {...dragHandleProps} className={className} style={{ touchAction: 'none' }} aria-label={label}>
          {icon}
        </div>
      );
    }
    return <View className={className} accessibilityLabel={label}>{icon}</View>;
  }

  return (
    <View
      {...panResponder.panHandlers}
      className={`px-1.5 justify-center border-r border-border/60 bg-surface/60 ${compact ? 'py-2' : 'min-h-[72px]'}`}
    >
      <View className="min-w-[38px] min-h-[48px] items-center justify-center rounded-lg">
        {icon}
      </View>
    </View>
  );
}
