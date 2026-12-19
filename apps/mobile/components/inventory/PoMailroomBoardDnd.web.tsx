/**
 * Web drag-and-drop shell for the PO mailroom board (@hello-pangea/dnd).
 */
import React, { useCallback, useMemo, useState } from 'react';
import { Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { Card } from '@/components/ui';
import type { MailroomBoard, MailroomPoCard, MailroomStagingRide } from '@/services/inbound-orders.queries';
import { rideDisplayName } from '@/utils/ride-display';
import {
  PO_QUEUE_LANES,
  groupPoQueueByLane,
  type PoQueueLaneId,
} from '@/components/inventory/mailroom-queue-lanes';
import {
  PoMailroomDragGrip,
  PoMailroomLineRow,
  PoMailroomPoCardHeader,
  mailroomCardShadowStyle,
  mailroomPoSlaBorder,
  poLabelFromCard,
} from '@/components/inventory/PoMailroomPoCard';

export const MAILROOM_PO_QUEUE_ID = 'po-queue-on-track';
export const MAILROOM_DISPATCH_NEW_ID = 'dispatch-new';
export const MAILROOM_RIDE_DROP_PREFIX = 'dispatch-ride-';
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

type FlatDrag =
  | { kind: 'po'; card: MailroomPoCard; id: string }
  | { kind: 'line'; card: MailroomPoCard; line: MailroomPoCard['lines'][number]; id: string };

function buildLaneDraggables(cards: MailroomPoCard[], expandedIds: Set<string>): FlatDrag[] {
  const items: FlatDrag[] = [];
  for (const card of cards) {
    items.push({ kind: 'po', card, id: poDraggableId(card.salesOrderId) });
    if (!expandedIds.has(card.salesOrderId)) continue;
    for (const line of card.lines) {
      items.push({ kind: 'line', card, line, id: lineDraggableId(line.salesOrderLineId) });
    }
  }
  return items;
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

function PoLaneColumn({
  laneId,
  title,
  subtitle,
  borderClass,
  headerClass,
  droppableId,
  cards,
  flatDraggables,
  expandedIds,
  onToggleExpand,
  row,
}: {
  laneId: PoQueueLaneId;
  title: string;
  subtitle: string;
  borderClass: string;
  headerClass: string;
  droppableId: string;
  cards: MailroomPoCard[];
  flatDraggables: FlatDrag[];
  expandedIds: Set<string>;
  onToggleExpand: (salesOrderId: string) => void;
  row: boolean;
}) {
  return (
    <View
      className={`rounded-2xl border-2 overflow-hidden mb-3 flex-1 min-w-[200px] ${borderClass}`}
      style={mailroomCardShadowStyle()}
    >
      <View className={`px-3 py-2 border-b border-border/60 ${headerClass}`}>
        <Text className="text-xs font-bold text-text uppercase tracking-wide">{title}</Text>
        <Text className="text-[10px] text-muted">{subtitle}</Text>
        <Text className="text-[10px] font-semibold text-muted mt-0.5">{cards.length} PO(s)</Text>
      </View>
      <Droppable droppableId={droppableId}>
        {(provided) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className="p-2 min-h-[80px]"
            style={{ maxHeight: row ? 'min(52vh, 480px)' : undefined, overflowY: 'auto' }}
          >
            {cards.length === 0 ? (
              <Text className="text-[11px] text-muted text-center py-4 px-2">No POs in this lane</Text>
            ) : null}
            {cards.map((card) => {
              const expanded = expandedIds.has(card.salesOrderId);
              const sla = mailroomPoSlaBorder(card.sla);
              const itemsForCard = flatDraggables.filter(
                (x) =>
                  x.card.salesOrderId === card.salesOrderId &&
                  (x.kind === 'po' || (x.kind === 'line' && expanded)),
              );
              return (
                <div
                  key={card.salesOrderId}
                  className={`rounded-xl border bg-card overflow-hidden mb-2 ${sla}`}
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
                                onToggleExpand={() => onToggleExpand(card.salesOrderId)}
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
                            />
                          </div>
                        )}
                      </Draggable>
                    );
                  })}
                  {expanded ? (
                    <Text className="text-[10px] text-muted px-3 py-2 border-t border-border/40">
                      Drag onto a ride card →
                    </Text>
                  ) : null}
                </div>
              );
            })}
            {provided.placeholder}
          </div>
        )}
      </Droppable>
    </View>
  );
}

export function PoMailroomBoardWebDnD({
  poQueue,
  stagingRides,
  needsReview,
  onReviewPo,
  onDragEnd,
  emptyQueue,
  layout,
  onRefresh,
}: {
  poQueue: MailroomPoCard[];
  stagingRides: MailroomStagingRide[];
  needsReview: MailroomBoard['needsReview'];
  onReviewPo: (inboundId: string) => void;
  onDragEnd?: (result: DropResult) => void;
  emptyQueue: React.ReactNode;
  layout: 'row' | 'column';
  onRefresh?: () => void;
}) {
  const row = layout === 'row';
  const grouped = useMemo(() => groupPoQueueByLane(poQueue), [poQueue]);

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

  const laneDraggables = useMemo(() => {
    const map = {} as Record<PoQueueLaneId, FlatDrag[]>;
    for (const lane of PO_QUEUE_LANES) {
      map[lane.lane] = buildLaneDraggables(grouped[lane.lane], expandedIds);
    }
    return map;
  }, [grouped, expandedIds]);

  return (
    <DragDropContext onDragEnd={(result) => onDragEnd?.(result)}>
      <View className="flex-1 min-h-0">
        <View className="mb-3 flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className="text-base font-bold text-text">Drag POs to dispatch</Text>
            <Text className="text-xs text-muted mt-1 leading-4">
              Expand a PO to see lines. Drag from the handle onto a ride card — no buttons needed.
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

        {needsReview.length > 0 ? (
          <View
            className="rounded-2xl border-2 border-amber-500/50 bg-amber-500/5 p-3 mb-4"
            style={mailroomCardShadowStyle()}
          >
            <Text className="text-xs font-bold text-text mb-2">Awaiting catalog check</Text>
            <View className="flex-row flex-wrap gap-2">
              {needsReview.map((r) => (
                <Pressable key={r.id} onPress={() => onReviewPo(r.id)}>
                  <Card className="p-3 min-w-[160px] border border-amber-500/40">
                    <Text className="text-xs font-semibold text-text" numberOfLines={2}>
                      {r.subject || r.fromPhone || r.fromAddress || 'PO'}
                    </Text>
                    <Text className="text-[10px] text-muted mt-1">{r.status}</Text>
                  </Card>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {poQueue.length === 0 ? emptyQueue : null}

        <View className={`flex-1 min-h-0 gap-3 ${row ? 'flex-row' : 'flex-col'}`}>
          <View className={row ? 'flex-[1.4] min-w-0' : 'w-full'}>
            <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">
              PO queue by status
            </Text>
            <View className={row ? 'flex-row gap-2 items-start' : 'gap-0'}>
              {PO_QUEUE_LANES.map((lane) => (
                <PoLaneColumn
                  key={lane.lane}
                  laneId={lane.lane}
                  title={lane.title}
                  subtitle={lane.subtitle}
                  borderClass={lane.borderClass}
                  headerClass={lane.headerClass}
                  droppableId={lane.droppableId}
                  cards={grouped[lane.lane]}
                  flatDraggables={laneDraggables[lane.lane]}
                  expandedIds={expandedIds}
                  onToggleExpand={toggleExpand}
                  row={row}
                />
              ))}
            </View>
          </View>

          <View className={row ? 'flex-1 min-w-[260px]' : 'w-full'}>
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
                      {snapshot.isDraggingOver ? 'Release to open dispatch…' : 'Drop here'}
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