/**
 * Web drag-and-drop shell for the PO mailroom board (@hello-pangea/dnd).
 */
import React, { useCallback, useMemo, useState } from 'react';
import { Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import type { MailroomPoCard, MailroomStagingRide } from '@/services/inbound-orders.queries';
import { rideDisplayName } from '@/utils/ride-display';
import {
  PoMailroomDragGrip,
  PoMailroomLineRow,
  PoMailroomPoCardActions,
  PoMailroomPoCardHeader,
  mailroomCardShadowStyle,
  mailroomPoSlaBorder,
  poLabelFromCard,
} from '@/components/inventory/PoMailroomPoCard';

export const MAILROOM_PO_QUEUE_ID = 'po-queue';
export const MAILROOM_DISPATCH_NEW_ID = 'dispatch-new';
export const MAILROOM_RIDE_DROP_PREFIX = 'dispatch-ride-';

/** @deprecated use MAILROOM_DISPATCH_NEW_ID or ride-specific ids */
export const MAILROOM_DISPATCH_DROP_ID = 'dispatch-staging';

export function poDraggableId(salesOrderId: string): string {
  return `po-${salesOrderId}`;
}

export function lineDraggableId(salesOrderLineId: string): string {
  return `line-${salesOrderLineId}`;
}

export function rideDroppableId(draftRunId: string): string {
  return `${MAILROOM_RIDE_DROP_PREFIX}${draftRunId}`;
}

export type MailroomDropTarget =
  | { kind: 'new' }
  | { kind: 'ride'; draftRunId: string; label: string };

export function parseMailroomDropTarget(
  droppableId: string,
  stagingRides: MailroomStagingRide[],
): MailroomDropTarget | null {
  if (droppableId === MAILROOM_DISPATCH_NEW_ID || droppableId === MAILROOM_DISPATCH_DROP_ID) {
    return { kind: 'new' };
  }
  if (!droppableId.startsWith(MAILROOM_RIDE_DROP_PREFIX)) return null;
  const draftRunId = droppableId.slice(MAILROOM_RIDE_DROP_PREFIX.length);
  const ride = stagingRides.find((r) => r.draftRunId === draftRunId);
  if (!ride) return null;
  return {
    kind: 'ride',
    draftRunId,
    label: rideDisplayName({ rideName: ride.rideName, runNumber: ride.runNumber }),
  };
}

export function isMailroomDispatchDroppable(droppableId: string): boolean {
  return (
    droppableId === MAILROOM_DISPATCH_NEW_ID ||
    droppableId === MAILROOM_DISPATCH_DROP_ID ||
    droppableId.startsWith(MAILROOM_RIDE_DROP_PREFIX)
  );
}

const dropCardBase = 'rounded-2xl border-2 p-4 mb-3 transition-colors';
const dropCardIdle = 'border-border bg-card';
const dropCardActive = 'border-primary bg-primary/5 shadow-md';
const dropNewIdle = 'border-dashed border-border bg-surface';
const dropNewActive = 'border-dashed border-primary bg-primary/5';

function StagingRideDropCard({
  ride,
  isDraggingOver,
}: {
  ride: MailroomStagingRide;
  isDraggingOver: boolean;
}) {
  const label = rideDisplayName({ rideName: ride.rideName, runNumber: ride.runNumber });
  return (
    <View>
      {isDraggingOver ? (
        <Text className="text-xs font-semibold text-primary text-center mb-2">Release to plan dispatch…</Text>
      ) : null}
      <View className="flex-row items-center gap-2 mb-1">
        <Ionicons name="bus-outline" size={20} color="#1E3A5F" />
        <Text className="text-sm font-bold text-text flex-1">{label}</Text>
      </View>
      <Text className="text-[11px] text-muted">
        {ride.runDate} · {ride.lines.length} line{ride.lines.length === 1 ? '' : 's'} staged
      </Text>
      {ride.lines.slice(0, 3).map((l) => (
        <Text key={l.salesOrderLineId} className="text-[10px] text-muted mt-1 pl-1">
          · {l.itemName} ({l.reservedQty} {l.unit})
        </Text>
      ))}
    </View>
  );
}

type CardActions = {
  onMoveDispatch: (card: MailroomPoCard) => void;
  onEditShipBy: (card: MailroomPoCard) => void;
  onUploadInvoice: (card: MailroomPoCard) => void;
  onPlanLine: (card: MailroomPoCard, lineId: string) => void;
};

export function PoMailroomBoardWebDnD({
  poQueue,
  stagingRides,
  onDragEnd,
  emptyQueue,
  layout,
  onRefresh,
  cardActions,
}: {
  poQueue: MailroomPoCard[];
  stagingRides: MailroomStagingRide[];
  onDragEnd?: (result: DropResult) => void;
  emptyQueue: React.ReactNode;
  layout: 'row' | 'column';
  onRefresh?: () => void;
  cardActions: CardActions;
}) {
  const row = layout === 'row';

  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => {
    const first = poQueue[0]?.salesOrderId;
    return first ? new Set([first]) : new Set();
  });

  const toggleExpand = useCallback((salesOrderId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(salesOrderId)) next.delete(salesOrderId);
      else next.add(salesOrderId);
      return next;
    });
  }, []);

  const flatDraggables = useMemo(() => {
    const items: Array<
      | { kind: 'po'; card: MailroomPoCard; id: string }
      | { kind: 'line'; card: MailroomPoCard; line: MailroomPoCard['lines'][number]; id: string }
    > = [];
    for (const card of poQueue) {
      items.push({ kind: 'po', card, id: poDraggableId(card.salesOrderId) });
      if (!expandedIds.has(card.salesOrderId)) continue;
      for (const line of card.lines) {
        items.push({
          kind: 'line',
          card,
          line,
          id: lineDraggableId(line.salesOrderLineId),
        });
      }
    }
    return items;
  }, [poQueue, expandedIds]);

  return (
    <DragDropContext onDragEnd={(result) => onDragEnd?.(result)}>
      <View className="flex-1 min-h-0">
        <View className="mb-3 flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className="text-base font-bold text-text">Open PO cards</Text>
            <Text className="text-xs text-muted mt-1 leading-4">
              Tap a card to see items. Drag the PO header or a line onto a ride card on the right.
            </Text>
          </View>
          {onRefresh ? (
            <Pressable
              onPress={onRefresh}
              accessibilityLabel="Refresh mailroom board"
              className="p-2 rounded-lg border border-border bg-card active:opacity-80"
            >
              <Ionicons name="refresh-outline" size={20} color="#64748b" />
            </Pressable>
          ) : null}
        </View>

        <View className={`flex-1 min-h-0 gap-4 ${row ? 'flex-row' : 'flex-col'}`}>
          <View className={row ? 'flex-1 min-w-0' : 'w-full'}>
            <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">
              PO queue ({poQueue.length})
            </Text>
            <Droppable droppableId={MAILROOM_PO_QUEUE_ID}>
              {(provided) => (
                <div
                  className="overflow-y-auto pb-2 px-0.5"
                  style={{ maxHeight: row ? 'min(62vh, 520px)' : undefined, minHeight: row ? 120 : 80 }}
                  ref={provided.innerRef}
                  {...provided.droppableProps}
                >
                  {poQueue.length === 0 ? emptyQueue : null}
                  {poQueue.map((card) => {
                    const expanded = expandedIds.has(card.salesOrderId);
                    const sla = mailroomPoSlaBorder(card.sla);
                    const shellStyle = mailroomCardShadowStyle();
                    const itemsForCard = flatDraggables.filter(
                      (x) =>
                        x.card.salesOrderId === card.salesOrderId &&
                        (x.kind === 'po' || (x.kind === 'line' && expanded)),
                    );

                    return (
                      <div
                        key={card.salesOrderId}
                        className={`rounded-2xl border-2 bg-card overflow-hidden mb-4 ${sla}`}
                        style={shellStyle as React.CSSProperties}
                      >
                        {itemsForCard.map((item) => {
                            const index = flatDraggables.indexOf(item);
                            if (item.kind === 'po') {
                              return (
                                <Draggable key={item.id} draggableId={item.id} index={index}>
                                  {(dragProvided, dragSnapshot) => (
                                    <div
                                      ref={dragProvided.innerRef}
                                      {...dragProvided.draggableProps}
                                      style={{
                                        ...(dragProvided.draggableProps.style as React.CSSProperties),
                                        opacity: dragSnapshot.isDragging ? 0.95 : 1,
                                      }}
                                    >
                                      <PoMailroomPoCardHeader
                                        card={card}
                                        expanded={expanded}
                                        onToggleExpand={() => toggleExpand(card.salesOrderId)}
                                        leading={
                                          <PoMailroomDragGrip
                                            dragHandleProps={dragProvided.dragHandleProps ?? undefined}
                                            label={`Drag PO ${poLabelFromCard(card)}`}
                                          />
                                        }
                                      />
                                    </div>
                                  )}
                                </Draggable>
                              );
                            }
                            const { line } = item;
                            return (
                              <Draggable key={item.id} draggableId={item.id} index={index}>
                                {(dragProvided, dragSnapshot) => (
                                  <div
                                    ref={dragProvided.innerRef}
                                    {...dragProvided.draggableProps}
                                    style={{
                                      ...(dragProvided.draggableProps.style as React.CSSProperties),
                                      opacity: dragSnapshot.isDragging ? 0.92 : 1,
                                    }}
                                  >
                                    <PoMailroomLineRow
                                      line={line}
                                      nested
                                      dragHandle={
                                        <PoMailroomDragGrip
                                          compact
                                          dragHandleProps={dragProvided.dragHandleProps ?? undefined}
                                          label={`Drag line ${line.itemName}`}
                                        />
                                      }
                                      onPlanLine={() =>
                                        cardActions.onPlanLine(card, line.salesOrderLineId)
                                      }
                                    />
                                  </div>
                                )}
                              </Draggable>
                            );
                          })}
                        {expanded ? (
                          <PoMailroomPoCardActions
                            onMoveDispatch={() => cardActions.onMoveDispatch(card)}
                            onEditShipBy={() => cardActions.onEditShipBy(card)}
                            onUploadInvoice={() => cardActions.onUploadInvoice(card)}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                  {provided.placeholder}
                </div>
              )}
            </Droppable>
          </View>

          <View className={row ? 'flex-1 min-w-0' : 'w-full'}>
            <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">
              Plan dispatch
            </Text>
            <div style={{ maxHeight: row ? 'min(62vh, 520px)' : undefined, overflowY: 'auto' }}>
              <Droppable droppableId={MAILROOM_DISPATCH_NEW_ID}>
                {(provided, snapshot) => (
                  <div
                    ref={provided.innerRef}
                    {...provided.droppableProps}
                    className={`${dropCardBase} ${snapshot.isDraggingOver ? dropNewActive : dropNewIdle}`}
                    style={{
                      minHeight: 108,
                      ...(mailroomCardShadowStyle() as React.CSSProperties),
                    }}
                  >
                    <View className="flex-row items-center gap-2 mb-1">
                      <Ionicons name="add-circle-outline" size={24} color="#ea580c" />
                      <Text className="text-sm font-bold text-text">New ride</Text>
                    </View>
                    <Text className="text-xs text-muted">
                      {snapshot.isDraggingOver ? 'Release to open dispatch…' : 'Drop a PO or line here'}
                    </Text>
                    {provided.placeholder}
                  </div>
                )}
              </Droppable>
              {stagingRides.map((ride) => {
                const dropId = rideDroppableId(ride.draftRunId);
                return (
                  <Droppable key={ride.draftRunId} droppableId={dropId}>
                    {(provided, snapshot) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={`${dropCardBase} ${snapshot.isDraggingOver ? dropCardActive : dropCardIdle}`}
                        style={{
                          minHeight: 88,
                          ...(mailroomCardShadowStyle() as React.CSSProperties),
                        }}
                      >
                        <StagingRideDropCard ride={ride} isDraggingOver={snapshot.isDraggingOver} />
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                );
              })}
            </div>
          </View>
        </View>
      </View>
    </DragDropContext>
  );
}