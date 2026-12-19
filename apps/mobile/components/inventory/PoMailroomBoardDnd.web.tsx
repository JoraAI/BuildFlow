/**
 * Web drag-and-drop shell for the PO mailroom board (@hello-pangea/dnd).
 */
import React from 'react';
import { Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { Card } from '@/components/ui';
import type { MailroomPoCard, MailroomStagingRide } from '@/services/inbound-orders.queries';
import { rideDisplayName } from '@/utils/ride-display';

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

const dropCardBase = 'rounded-xl border-2 p-3 mb-3 transition-colors';
const dropCardIdle = 'border-border bg-card';
const dropCardActive = 'border-primary bg-primary/5';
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
      <Text className="text-sm font-semibold text-text">{label}</Text>
      <Text className="text-[11px] text-muted mt-0.5">
        {ride.runDate} · {ride.lines.length} line{ride.lines.length === 1 ? '' : 's'} staged
      </Text>
      {ride.lines.slice(0, 4).map((l) => (
        <Text key={l.salesOrderLineId} className="text-[10px] text-muted mt-1">
          {l.itemName} · {l.reservedQty} {l.unit}
        </Text>
      ))}
      {ride.lines.length > 4 ? (
        <Text className="text-[10px] text-muted mt-1">+{ride.lines.length - 4} more</Text>
      ) : null}
    </View>
  );
}

export function PoMailroomBoardWebDnD({
  poQueue,
  stagingRides,
  onDragEnd,
  slaBorder,
  emptyQueue,
  layout,
  onRefresh,
}: {
  poQueue: MailroomPoCard[];
  stagingRides: MailroomStagingRide[];
  onDragEnd?: (result: DropResult) => void;
  slaBorder: (sla: string) => string;
  emptyQueue: React.ReactNode;
  layout: 'row' | 'column';
  onRefresh?: () => void;
}) {
  const row = layout === 'row';

  type FlatItem =
    | { type: 'po'; card: MailroomPoCard; id: string }
    | { type: 'line'; card: MailroomPoCard; line: MailroomPoCard['lines'][number]; id: string };

  const flatItems: FlatItem[] = [];
  for (const card of poQueue) {
    flatItems.push({ type: 'po', card, id: poDraggableId(card.salesOrderId) });
    for (const line of card.lines) {
      flatItems.push({ type: 'line', card, line, id: lineDraggableId(line.salesOrderLineId) });
    }
  }

  return (
    <DragDropContext onDragEnd={(result) => onDragEnd?.(result)}>
      <View className="flex-1 min-h-0">
        <View className="mb-3 flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className="text-base font-bold text-text">Drag POs or lines to dispatch</Text>
            <Text className="text-xs text-muted mt-1 leading-4">
              Grab a whole order or a single line and drop on <Text className="font-semibold text-text">New ride</Text>{' '}
              or a draft card. Or tap Move to dispatch.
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
              Open POs ({poQueue.length})
            </Text>
            <Droppable droppableId={MAILROOM_PO_QUEUE_ID}>
              {(provided) => (
                <div
                  className="overflow-y-auto pb-2"
                  style={{ maxHeight: row ? 'min(62vh, 520px)' : undefined, minHeight: row ? 120 : 80 }}
                  ref={provided.innerRef}
                  {...provided.droppableProps}
                >
                  {flatItems.map((item, index) => {
                    if (item.type === 'po') {
                      const card = item.card;
                      const poLabel = card.externalPoNumber ? `PO ${card.externalPoNumber}` : card.soNumber;
                      return (
                        <Draggable key={item.id} draggableId={item.id} index={index}>
                          {(dragProvided, dragSnapshot) => (
                            <div
                              ref={dragProvided.innerRef}
                              {...dragProvided.draggableProps}
                              {...dragProvided.dragHandleProps}
                              style={{
                                ...(dragProvided.draggableProps.style as React.CSSProperties),
                                marginBottom: 6,
                                cursor: 'grab',
                                opacity: dragSnapshot.isDragging ? 0.92 : 1,
                                boxShadow: dragSnapshot.isDragging
                                  ? '0 8px 24px rgba(15, 23, 42, 0.12)'
                                  : undefined,
                              }}
                            >
                              <Card className={`p-2.5 ${slaBorder(card.sla)}`}>
                                <View className="flex-row items-center gap-2">
                                  <Ionicons name="reorder-three-outline" size={20} color="#64748b" />
                                  <View className="flex-1 min-w-0">
                                    <Text className="text-xs font-bold text-text" numberOfLines={1}>
                                      Whole order · {poLabel}
                                    </Text>
                                    <Text className="text-[10px] text-muted" numberOfLines={1}>
                                      {card.customerName} · {card.lines.length} lines
                                    </Text>
                                  </View>
                                </View>
                              </Card>
                            </div>
                          )}
                        </Draggable>
                      );
                    }
                    const { line, card } = item;
                    return (
                      <Draggable key={item.id} draggableId={item.id} index={index}>
                        {(dragProvided, dragSnapshot) => (
                          <div
                            ref={dragProvided.innerRef}
                            {...dragProvided.draggableProps}
                            {...dragProvided.dragHandleProps}
                            style={{
                              ...(dragProvided.draggableProps.style as React.CSSProperties),
                              marginBottom: 6,
                              marginLeft: 12,
                              cursor: 'grab',
                              opacity: dragSnapshot.isDragging ? 0.9 : 1,
                            }}
                          >
                            <Card className="p-2 border border-border bg-surface">
                              <Text className="text-[11px] font-semibold text-text" numberOfLines={1}>
                                {line.itemName}
                              </Text>
                              <Text className="text-[10px] text-muted">
                                {line.remainingQty} {line.unit} · ship {line.shipBy}
                              </Text>
                              <Text className="text-[9px] text-muted mt-0.5" numberOfLines={1}>
                                {card.customerName}
                              </Text>
                            </Card>
                          </div>
                        )}
                      </Draggable>
                    );
                  })}
                  {provided.placeholder}
                  {flatItems.length === 0 ? emptyQueue : null}
                </div>
              )}
            </Droppable>
          </View>

          <View className={row ? 'flex-1 min-w-0' : 'w-full'}>
            <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">Plan dispatch</Text>
            <div style={{ maxHeight: row ? 'min(62vh, 520px)' : undefined, overflowY: 'auto' }}>
              <Droppable droppableId={MAILROOM_DISPATCH_NEW_ID}>
                {(provided, snapshot) => (
                  <div
                    ref={provided.innerRef}
                    {...provided.droppableProps}
                    className={`${dropCardBase} ${snapshot.isDraggingOver ? dropNewActive : dropNewIdle}`}
                    style={{ minHeight: 100 }}
                  >
                    <View className="flex-row items-center gap-2 mb-1">
                      <Ionicons name="add-circle-outline" size={22} color="#ea580c" />
                      <Text className="text-sm font-semibold text-text">New ride</Text>
                    </View>
                    <Text className="text-xs text-muted">
                      {snapshot.isDraggingOver ? 'Release to open dispatch…' : 'Drop here to start a new draft ride'}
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
                        style={{ minHeight: 72 }}
                      >
                        <StagingRideDropCard ride={ride} isDraggingOver={snapshot.isDraggingOver} />
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                );
              })}
              {stagingRides.length === 0 ? (
                <Text className="text-xs text-muted text-center px-2 py-2">
                  No draft rides yet — drop on New ride to create one.
                </Text>
              ) : null}
            </div>
          </View>
        </View>
      </View>
    </DragDropContext>
  );
}