/**
 * Web drag-and-drop shell for the PO mailroom kanban (@hello-pangea/dnd).
 */
import React, { useCallback, useMemo, useState } from 'react';
import { Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import { Card } from '@/components/ui';
import type { MailroomBoard, MailroomPoCard } from '@/services/inbound-orders.queries';
import {
  MAILROOM_COLUMNS,
  cardsForColumn,
  mailroomColumnForDroppable,
  type MailroomColumnId,
} from '@/components/inventory/mailroom-queue-lanes';
import {
  PoMailroomDragGrip,
  PoMailroomLineRow,
  PoMailroomPoCardHeader,
  mailroomCardShadowStyle,
  mailroomPoSlaBorder,
  poLabelFromCard,
} from '@/components/inventory/PoMailroomPoCard';

export function poDraggableId(salesOrderId: string): string {
  return `po-${salesOrderId}`;
}

export function lineDraggableId(salesOrderLineId: string): string {
  return `line-${salesOrderLineId}`;
}

type FlatDrag =
  | { kind: 'po'; card: MailroomPoCard; id: string }
  | { kind: 'line'; card: MailroomPoCard; line: MailroomPoCard['lines'][number]; id: string };

function buildColumnDraggables(cards: MailroomPoCard[], expandedIds: Set<string>): FlatDrag[] {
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

function PoColumn({
  columnId,
  title,
  subtitle,
  borderClass,
  headerClass,
  droppableId,
  cards,
  flatDraggables,
  expandedIds,
  onToggleExpand,
  allowDrag,
}: {
  columnId: MailroomColumnId;
  title: string;
  subtitle: string;
  borderClass: string;
  headerClass: string;
  droppableId: string;
  cards: MailroomPoCard[];
  flatDraggables: FlatDrag[];
  expandedIds: Set<string>;
  onToggleExpand: (salesOrderId: string) => void;
  allowDrag: boolean;
}) {
  const canDrag = allowDrag;

  return (
    <View
      className={`rounded-2xl border-2 overflow-hidden mb-3 flex-1 min-w-[220px] ${borderClass}`}
      style={mailroomCardShadowStyle()}
    >
      <View className={`px-3 py-2 border-b border-border/60 ${headerClass}`}>
        <Text className="text-xs font-bold text-text uppercase tracking-wide">{title}</Text>
        <Text className="text-[10px] text-muted">{subtitle}</Text>
        <Text className="text-[10px] font-semibold text-muted mt-0.5">{cards.length} PO(s)</Text>
      </View>
      <Droppable droppableId={droppableId}>
        {(provided, snapshot) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className={`p-2 min-h-[120px] ${snapshot.isDraggingOver ? 'bg-primary/5' : ''}`}
            style={{ maxHeight: 'min(58vh, 520px)', overflowY: 'auto' }}
          >
            {cards.length === 0 ? (
              <Text className="text-[11px] text-muted text-center py-6 px-2">
                {columnId === 'dispatched' ? 'Approved dispatches appear here' : 'Drop POs here'}
              </Text>
            ) : null}
            {flatDraggables.map((item, index) => {
              const card = item.card;
              const expanded = expandedIds.has(card.salesOrderId);
              const sla = mailroomPoSlaBorder(card.sla);
              const compositeId = `${droppableId}::${item.id}`;
              const isLastInPoShell =
                item.kind === 'po' &&
                !expanded &&
                flatDraggables[index + 1]?.card.salesOrderId !== card.salesOrderId;
              const isLastLineOfPo =
                item.kind === 'line' &&
                (flatDraggables[index + 1]?.card.salesOrderId !== card.salesOrderId ||
                  flatDraggables[index + 1]?.kind === 'po');

              if (item.kind === 'po') {
                if (!canDrag) {
                  return (
                    <div
                      key={compositeId}
                      className={`rounded-xl border bg-card overflow-hidden mb-2 ${sla}`}
                    >
                      <PoMailroomPoCardHeader
                        card={card}
                        expanded={expanded}
                        onToggleExpand={() => onToggleExpand(card.salesOrderId)}
                      />
                    </div>
                  );
                }
                return (
                  <Draggable key={compositeId} draggableId={compositeId} index={index}>
                    {(dragProvided, dragSnapshot) => (
                      <div
                        ref={dragProvided.innerRef}
                        {...dragProvided.draggableProps}
                        className={`rounded-xl border bg-card overflow-hidden mb-2 ${sla}`}
                        style={{
                          ...(dragProvided.draggableProps.style as React.CSSProperties),
                          opacity: dragSnapshot.isDragging ? 0.95 : 1,
                        }}
                      >
                        <View className="flex-row items-stretch">
                          <PoMailroomDragGrip
                            dragHandleProps={dragProvided.dragHandleProps ?? undefined}
                            label={`Drag PO ${poLabelFromCard(card)}`}
                          />
                          <View className="flex-1 min-w-0">
                            <PoMailroomPoCardHeader
                              card={card}
                              expanded={expanded}
                              onToggleExpand={() => onToggleExpand(card.salesOrderId)}
                            />
                          </View>
                        </View>
                        {!expanded && isLastInPoShell && canDrag ? (
                          <Text className="text-[10px] text-muted px-3 py-2 border-t border-border/40">
                            Drag grip to another column →
                          </Text>
                        ) : null}
                      </div>
                    )}
                  </Draggable>
                );
              }

              const { line } = item;
              if (!canDrag) {
                return (
                  <div key={compositeId} className={`rounded-xl border bg-card overflow-hidden mb-2 ${sla}`}>
                    <PoMailroomLineRow line={line} nested />
                  </div>
                );
              }
              return (
                <Draggable key={compositeId} draggableId={compositeId} index={index}>
                  {(dragProvided, dragSnapshot) => (
                    <div
                      ref={dragProvided.innerRef}
                      {...dragProvided.draggableProps}
                      className="mb-0"
                      style={{
                        ...(dragProvided.draggableProps.style as React.CSSProperties),
                        opacity: dragSnapshot.isDragging ? 0.92 : 1,
                      }}
                    >
                      <View className={`border-x border-b bg-card overflow-hidden ${sla}`}>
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
                      </View>
                      {isLastLineOfPo && expanded && canDrag ? (
                        <Text className="text-[10px] text-muted px-3 py-2 border border-t-0 border-border/40 rounded-b-xl bg-card mb-2">
                          Drag to Yet to dispatch or Dispatched →
                        </Text>
                      ) : null}
                    </div>
                  )}
                </Draggable>
              );
            })}
            {provided.placeholder}
          </div>
        )}
      </Droppable>
    </View>
  );
}

export function parseCompositeDraggableId(composite: string): { columnDroppable: string; baseId: string } {
  const idx = composite.indexOf('::');
  if (idx < 0) return { columnDroppable: '', baseId: composite };
  return { columnDroppable: composite.slice(0, idx), baseId: composite.slice(idx + 2) };
}

export function PoMailroomBoardWebDnD({
  board,
  needsReview,
  onReviewPo,
  onDragEnd,
  emptyQueue,
  layout,
  onRefresh,
}: {
  board: Pick<MailroomBoard, 'openPos' | 'yetToDispatch' | 'dispatched'>;
  needsReview: MailroomBoard['needsReview'];
  onReviewPo: (inboundId: string) => void;
  onDragEnd: (result: DropResult) => void;
  emptyQueue: React.ReactNode;
  layout: 'row' | 'column';
  onRefresh?: () => void;
}) {
  const row = layout === 'row';
  const hasAnyPo =
    board.openPos.length > 0 || board.yetToDispatch.length > 0 || board.dispatched.length > 0;

  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => {
    const first = board.openPos[0]?.salesOrderId ?? board.yetToDispatch[0]?.salesOrderId;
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

  const columnDraggables = useMemo(() => {
    const map = {} as Record<MailroomColumnId, FlatDrag[]>;
    for (const col of MAILROOM_COLUMNS) {
      map[col.column] = buildColumnDraggables(cardsForColumn(col.column, board), expandedIds);
    }
    return map;
  }, [board, expandedIds]);

  const handleDragEnd = (result: DropResult) => {
    onDragEnd(result);
  };

  return (
    <DragDropContext onDragEnd={handleDragEnd}>
      <View className="flex-1 min-h-0">
        <View className="mb-3 flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className="text-base font-bold text-text">PO mailroom</Text>
            <Text className="text-xs text-muted mt-1 leading-4">
              Drag between Open and Yet to dispatch. Drop on Dispatched to upload proof and assign a vehicle.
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

        {!hasAnyPo ? emptyQueue : null}

        <View className={`gap-3 ${row ? 'flex-row items-start' : 'flex-col'}`}>
          {MAILROOM_COLUMNS.map((col) => (
            <PoColumn
              key={col.column}
              columnId={col.column}
              title={col.title}
              subtitle={col.subtitle}
              borderClass={col.borderClass}
              headerClass={col.headerClass}
              droppableId={col.droppableId}
              cards={cardsForColumn(col.column, board)}
              flatDraggables={columnDraggables[col.column]}
              expandedIds={expandedIds}
              onToggleExpand={toggleExpand}
              allowDrag={col.column !== 'dispatched'}
            />
          ))}
        </View>
      </View>
    </DragDropContext>
  );
}