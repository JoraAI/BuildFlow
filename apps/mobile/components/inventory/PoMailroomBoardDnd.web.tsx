/**
 * Web drag-and-drop shell for the PO mailroom board (@hello-pangea/dnd).
 */
import React from 'react';
import { Text, View } from 'react-native';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { Card } from '@/components/ui';
import type { MailroomPoCard } from '@/services/inbound-orders.queries';

export const MAILROOM_DISPATCH_DROP_ID = 'dispatch-staging';

export function PoMailroomBoardWebDnD({
  poQueue,
  onDragEnd,
  renderPoCard,
  emptyQueue,
  slaBorder,
  stagingColumn,
}: {
  poQueue: MailroomPoCard[];
  onDragEnd?: (result: DropResult) => void;
  renderPoCard: (card: MailroomPoCard) => React.ReactNode;
  emptyQueue: React.ReactNode;
  slaBorder: (sla: string) => string;
  stagingColumn: React.ReactNode;
}) {
  return (
    <DragDropContext onDragEnd={(result) => onDragEnd?.(result)}>
      <View className="flex-1 flex-row px-4 gap-4 min-h-0">
        <View className="flex-1 min-w-0">
          <Text className="text-xs font-semibold text-muted mb-2">PO queue</Text>
          <Droppable droppableId="po-queue">
            {(provided) => (
              <div
                className="flex-1 overflow-y-auto pb-6"
                ref={provided.innerRef}
                {...provided.droppableProps}
              >
                {poQueue.map((card, index) => (
                  <Draggable key={card.salesOrderId} draggableId={card.salesOrderId} index={index}>
                    {(dragProvided) => (
                      <div
                        ref={dragProvided.innerRef}
                        {...dragProvided.draggableProps}
                        {...dragProvided.dragHandleProps}
                        style={{ ...(dragProvided.draggableProps.style as React.CSSProperties), marginBottom: 8 }}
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
        <View className="flex-1 min-w-0">
          <Text className="text-xs font-semibold text-muted mb-2">Dispatch staging</Text>
          <Droppable droppableId={MAILROOM_DISPATCH_DROP_ID}>
            {(provided) => (
              <div
                className="flex-1 min-h-[200px] rounded-xl border border-dashed border-border p-2 bg-surface"
                ref={provided.innerRef}
                {...provided.droppableProps}
              >
                {stagingColumn}
                {provided.placeholder}
              </div>
            )}
          </Droppable>
        </View>
      </View>
    </DragDropContext>
  );
}
