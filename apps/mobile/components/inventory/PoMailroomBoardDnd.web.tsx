/**
 * Web drag-and-drop shell for the PO mailroom board (@hello-pangea/dnd).
 */
import React from 'react';
import { Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { Card } from '@/components/ui';
import type { MailroomPoCard } from '@/services/inbound-orders.queries';

export const MAILROOM_DISPATCH_DROP_ID = 'dispatch-staging';
const PO_QUEUE_ID = 'po-queue';

const dropZoneBase =
  'rounded-xl border-2 border-dashed p-3 bg-surface transition-colors min-h-[220px]';
const dropZoneIdle = 'border-border';
const dropZoneActive = 'border-primary bg-primary/5';

export function PoMailroomBoardWebDnD({
  poQueue,
  onDragEnd,
  renderPoCard,
  emptyQueue,
  slaBorder,
  stagingColumn,
  layout,
  onRefresh,
}: {
  poQueue: MailroomPoCard[];
  onDragEnd?: (result: DropResult) => void;
  renderPoCard: (card: MailroomPoCard) => React.ReactNode;
  emptyQueue: React.ReactNode;
  slaBorder: (sla: string) => string;
  stagingColumn: React.ReactNode;
  layout: 'row' | 'column';
  onRefresh?: () => void;
}) {
  const row = layout === 'row';

  return (
    <DragDropContext onDragEnd={(result) => onDragEnd?.(result)}>
      <View className="px-4 flex-1 min-h-0">
        <View className="mb-3 flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className="text-base font-bold text-text">Drag POs to dispatch</Text>
            <Text className="text-xs text-muted mt-1 leading-4">
              Grab a PO card (or the handle) and drop it on{' '}
              <Text className="font-semibold text-text">Plan dispatch</Text> to open the ride sheet.
              You can also tap Move to dispatch.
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
            <Droppable droppableId={PO_QUEUE_ID}>
              {(provided) => (
                <div
                  className="overflow-y-auto pb-2"
                  style={{ maxHeight: row ? 'min(62vh, 520px)' : undefined, minHeight: row ? 120 : 80 }}
                  ref={provided.innerRef}
                  {...provided.droppableProps}
                >
                  {poQueue.map((card, index) => (
                    <Draggable key={card.salesOrderId} draggableId={card.salesOrderId} index={index}>
                      {(dragProvided, dragSnapshot) => (
                        <div
                          ref={dragProvided.innerRef}
                          {...dragProvided.draggableProps}
                          {...dragProvided.dragHandleProps}
                          style={{
                            ...(dragProvided.draggableProps.style as React.CSSProperties),
                            marginBottom: 10,
                            cursor: 'grab',
                            opacity: dragSnapshot.isDragging ? 0.92 : 1,
                            boxShadow: dragSnapshot.isDragging
                              ? '0 8px 24px rgba(15, 23, 42, 0.12)'
                              : undefined,
                          }}
                        >
                          <Card className={`p-3 ${slaBorder(card.sla)}`}>{renderPoCard(card)}</Card>
                        </div>
                      )}
                    </Draggable>
                  ))}
                  {provided.placeholder}
                  {poQueue.length === 0 ? emptyQueue : null}
                </div>
              )}
            </Droppable>
          </View>

          <View className={row ? 'flex-1 min-w-0' : 'w-full'}>
            <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">
              Plan dispatch
            </Text>
            <Droppable droppableId={MAILROOM_DISPATCH_DROP_ID}>
              {(provided, snapshot) => (
                <div
                  ref={provided.innerRef}
                  {...provided.droppableProps}
                  className={`${dropZoneBase} ${snapshot.isDraggingOver ? dropZoneActive : dropZoneIdle}`}
                  style={{ minHeight: row ? 'min(62vh, 520px)' : 200 }}
                >
                  {snapshot.isDraggingOver ? (
                    <Text className="text-sm font-semibold text-primary text-center mb-2">
                      Release to open dispatch…
                    </Text>
                  ) : (
                    <Text className="text-sm text-muted text-center mb-2">
                      Drop a PO here
                    </Text>
                  )}
                  {stagingColumn}
                  {provided.placeholder}
                </div>
              )}
            </Droppable>
          </View>
        </View>
      </View>
    </DragDropContext>
  );
}