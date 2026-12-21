/**
 * Web drag-and-drop shell for the PO mailroom kanban (@hello-pangea/dnd).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View, Pressable, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';
import type { MailroomBoard, MailroomPoCard } from '@/services/inbound-orders.queries';
import {
  MAILROOM_COLUMNS,
  cardsForColumn,
  inboundDraggableId,
  type MailroomColumnId,
} from '@/components/inventory/mailroom-queue-lanes';
import type { MailroomIncomingRow } from '@/services/inbound-orders.queries';
import { PoMailroomIncomingCard } from '@/components/inventory/PoMailroomIncomingCard';
import {
  PoMailroomDragGrip,
  PoMailroomLineRow,
  PoMailroomPoCardHeader,
  mailroomCardShadowStyle,
  mailroomPoSlaBorder,
  poLabelFromCard,
} from '@/components/inventory/PoMailroomPoCard';
import { combineMailroomDragStyle } from '@/components/inventory/mailroom-dnd-drag-style';
import { portalMailroomDragChild } from '@/components/inventory/mailroom-dnd-portal.web';

const MAILROOM_DND_BODY_CLASS = 'buildflow-mailroom-dnd-active';

function useMailroomDndBodyElevate(active: boolean): void {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const styleId = 'buildflow-mailroom-dnd-style';
    if (!document.getElementById(styleId)) {
      const el = document.createElement('style');
      el.id = styleId;
      el.textContent = `
        body.${MAILROOM_DND_BODY_CLASS} [data-rfd-draggable-id],
        body.${MAILROOM_DND_BODY_CLASS} [data-rfd-draggable-context-id],
        body.${MAILROOM_DND_BODY_CLASS} [data-rfd-drag-handle-draggable-id] {
          z-index: 2147483646 !important;
        }
        body.${MAILROOM_DND_BODY_CLASS} .mailroom-kanban-droppable {
          overflow: visible !important;
        }
      `;
      document.head.appendChild(el);
    }
    if (active) document.body.classList.add(MAILROOM_DND_BODY_CLASS);
    else document.body.classList.remove(MAILROOM_DND_BODY_CLASS);
    return () => document.body.classList.remove(MAILROOM_DND_BODY_CLASS);
  }, [active]);
}

export function poDraggableId(salesOrderId: string): string {
  return `po-${salesOrderId}`;
}

export function lineDraggableId(salesOrderLineId: string): string {
  return `line-${salesOrderLineId}`;
}

type FlatDrag =
  | { kind: 'po'; card: MailroomPoCard; id: string }
  | { kind: 'line'; card: MailroomPoCard; line: MailroomPoCard['lines'][number]; id: string };

function buildColumnDraggables(
  cards: MailroomPoCard[],
  expandedIds: Set<string>,
  columnId: MailroomColumnId,
): FlatDrag[] {
  const items: FlatDrag[] = [];
  for (const card of cards) {
    items.push({ kind: 'po', card, id: poDraggableId(card.salesOrderId) });
    if (columnId !== 'to_be_dispatched') continue;
    for (const line of card.lines) {
      if (line.mailroomLane !== 'OPEN') continue;
      items.push({ kind: 'line', card, line, id: lineDraggableId(line.salesOrderLineId) });
    }
  }
  return items;
}

function droppableBodyStyle(stackedLayout: boolean): React.CSSProperties {
  return stackedLayout
    ? { overflowY: 'visible' }
    : { maxHeight: 'min(58vh, 520px)', overflowY: 'auto' };
}

function IncomingColumn({
  title,
  subtitle,
  borderClass,
  headerClass,
  droppableId,
  rows,
  onOpenReview,
  stackedLayout,
}: {
  title: string;
  subtitle: string;
  borderClass: string;
  headerClass: string;
  droppableId: string;
  rows: MailroomIncomingRow[];
  onOpenReview: (inboundId: string) => void;
  stackedLayout: boolean;
}) {
  return (
    <View
      className={`mailroom-kanban-column rounded-2xl border-2 mb-3 flex-1 min-w-[220px] ${borderClass}`}
      style={mailroomCardShadowStyle()}
    >
      <View className={`px-3 py-2 border-b border-border/60 rounded-t-2xl ${headerClass}`}>
        <Text className="text-xs font-bold text-text uppercase tracking-wide">{title}</Text>
        <Text className="text-[10px] text-muted">{subtitle}</Text>
        <Text className="text-[10px] font-semibold text-muted mt-0.5">{rows.length} PO(s)</Text>
      </View>
      <Droppable droppableId={droppableId} isDropDisabled>
        {(provided) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className="p-2 min-h-[120px] mailroom-kanban-droppable"
            style={droppableBodyStyle(stackedLayout)}
          >
            {rows.length === 0 ? (
              <Text className="text-[11px] text-muted text-center py-6 px-2">
                New customer POs appear here from WhatsApp, email, and uploads
              </Text>
            ) : null}
            {rows.map((row, index) => {
              const compositeId = `${droppableId}::${inboundDraggableId(row.id)}`;
              const gripOnly = stackedLayout;
              return (
                <Draggable key={compositeId} draggableId={compositeId} index={index}>
                  {(dragProvided, dragSnapshot) =>
                    portalMailroomDragChild(
                      <div
                        ref={dragProvided.innerRef}
                        {...dragProvided.draggableProps}
                        {...(gripOnly ? {} : dragProvided.dragHandleProps)}
                        className={`mb-0 ${gripOnly ? '' : 'cursor-grab active:cursor-grabbing'}`}
                        style={{
                          ...combineMailroomDragStyle(
                            dragProvided.draggableProps.style as React.CSSProperties,
                            dragSnapshot,
                          ),
                          opacity: dragSnapshot.isDragging ? 0.95 : 1,
                          touchAction: gripOnly ? 'pan-y' : 'none',
                        }}
                      >
                        <View className="flex-row items-stretch">
                          {gripOnly ? (
                            <PoMailroomDragGrip
                              dragHandleProps={dragProvided.dragHandleProps}
                              label={`Drag incoming PO ${row.externalPoNumber ?? row.id}`}
                            />
                          ) : null}
                          <View className="flex-1 min-w-0">
                            <PoMailroomIncomingCard
                              row={row}
                              onOpenReview={() => onOpenReview(row.id)}
                            />
                          </View>
                        </View>
                      </div>,
                      dragSnapshot.isDragging,
                    )
                  }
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
  stackedLayout,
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
  stackedLayout: boolean;
}) {
  const canDrag = allowDrag;
  const gripOnly = stackedLayout;

  return (
    <View
      className={`mailroom-kanban-column rounded-2xl border-2 mb-3 flex-1 min-w-[220px] ${borderClass}`}
      style={mailroomCardShadowStyle()}
    >
      <View className={`px-3 py-2 border-b border-border/60 rounded-t-2xl ${headerClass}`}>
        <Text className="text-xs font-bold text-text uppercase tracking-wide">{title}</Text>
        <Text className="text-[10px] text-muted">{subtitle}</Text>
        <Text className="text-[10px] font-semibold text-muted mt-0.5">{cards.length} PO(s)</Text>
      </View>
      <Droppable droppableId={droppableId}>
        {(provided, snapshot) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className={`p-2 min-h-[120px] mailroom-kanban-droppable ${snapshot.isDraggingOver ? 'bg-primary/5' : ''}`}
            style={droppableBodyStyle(stackedLayout)}
          >
            {cards.length === 0 ? (
              <Text className="text-[11px] text-muted text-center py-6 px-2">
                {columnId === 'dispatched'
                  ? 'Approved dispatches appear here'
                  : columnId === 'to_be_dispatched'
                    ? 'Drop POs here to confirm catalog'
                    : 'Drop POs here'}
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
                    {(dragProvided, dragSnapshot) =>
                      portalMailroomDragChild(
                        <div
                          ref={dragProvided.innerRef}
                          {...dragProvided.draggableProps}
                          {...(gripOnly ? {} : dragProvided.dragHandleProps)}
                          className={`rounded-xl border bg-card overflow-hidden mb-2 ${
                            gripOnly ? '' : 'cursor-grab active:cursor-grabbing'
                          } ${sla}`}
                          style={{
                            ...combineMailroomDragStyle(
                              dragProvided.draggableProps.style as React.CSSProperties,
                              dragSnapshot,
                            ),
                            opacity: dragSnapshot.isDragging ? 0.95 : 1,
                            touchAction: gripOnly ? 'pan-y' : 'none',
                          }}
                        >
                          <View className="flex-row items-stretch">
                            <PoMailroomDragGrip
                              dragHandleProps={gripOnly ? dragProvided.dragHandleProps : undefined}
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
                        </div>,
                        dragSnapshot.isDragging,
                      )
                    }
                  </Draggable>
                );
              }

              const { line } = item;
              if (!canDrag) {
                return (
                  <div key={compositeId} className={`rounded-xl border bg-card overflow-hidden mb-2 ${sla}`}>
                    <PoMailroomLineRow line={line} nested showDispatchedQty />
                  </div>
                );
              }
              return (
                <Draggable key={compositeId} draggableId={compositeId} index={index}>
                  {(dragProvided, dragSnapshot) =>
                    portalMailroomDragChild(
                      <div
                        ref={dragProvided.innerRef}
                        {...dragProvided.draggableProps}
                        {...(gripOnly ? {} : dragProvided.dragHandleProps)}
                        className={`mb-0 ${gripOnly ? '' : 'cursor-grab active:cursor-grabbing'}`}
                        style={{
                          ...combineMailroomDragStyle(
                            dragProvided.draggableProps.style as React.CSSProperties,
                            dragSnapshot,
                          ),
                          opacity: dragSnapshot.isDragging ? 0.92 : 1,
                          touchAction: gripOnly ? 'pan-y' : 'none',
                        }}
                      >
                        <View className={`border-x border-b bg-card overflow-hidden ${sla}`}>
                        <PoMailroomLineRow
                          line={line}
                          nested
                          showDispatchedQty={columnId === 'dispatched'}
                          dragHandle={
                            <PoMailroomDragGrip
                              compact
                              dragHandleProps={gripOnly ? dragProvided.dragHandleProps : undefined}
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
                      </div>,
                      dragSnapshot.isDragging,
                    )
                  }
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
  board: Pick<MailroomBoard, 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched'>;
  needsReview: MailroomBoard['needsReview'];
  onReviewPo: (inboundId: string) => void;
  onDragEnd: (result: DropResult) => void;
  emptyQueue: React.ReactNode;
  layout: 'row' | 'column';
  onRefresh?: () => void;
}) {
  const row = layout === 'row';
  const stackedLayout = !row;
  const hasConfirmedPo =
    board.openPos.length > 0 ||
    board.yetToDispatch.length > 0 ||
    (board.partialDispatched?.length ?? 0) > 0 ||
    board.dispatched.length > 0;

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
      map[col.column] = buildColumnDraggables(
        cardsForColumn(col.column, board),
        expandedIds,
        col.column,
      );
    }
    return map;
  }, [board, expandedIds]);

  const [boardDragging, setBoardDragging] = useState(false);
  useMailroomDndBodyElevate(boardDragging);

  const handleDragEnd = (result: DropResult) => {
    setBoardDragging(false);
    onDragEnd(result);
  };

  return (
    <DragDropContext
      onDragStart={() => setBoardDragging(true)}
      onDragEnd={handleDragEnd}
    >
      <View className="flex-1 min-h-0">
        <View className="mb-3 flex-row items-center justify-end gap-2">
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

        {!hasConfirmedPo && needsReview.length === 0 ? emptyQueue : null}

        {row ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            nestedScrollEnabled
            contentContainerStyle={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: 12,
              paddingBottom: 16,
            }}
            style={{ maxHeight: '100%' }}
          >
            <View className="flex-row gap-3 items-start">
              {MAILROOM_COLUMNS.map((col) =>
                col.column === 'po' ? (
                  <IncomingColumn
                    key={col.column}
                    title={col.title}
                    subtitle={col.subtitle}
                    borderClass={col.borderClass}
                    headerClass={col.headerClass}
                    droppableId={col.droppableId}
                    rows={needsReview}
                    onOpenReview={onReviewPo}
                    stackedLayout={stackedLayout}
                  />
                ) : (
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
                    stackedLayout={stackedLayout}
                  />
                ),
              )}
            </View>
          </ScrollView>
        ) : (
          <View className="flex-col gap-3 pb-6">
            {MAILROOM_COLUMNS.map((col) =>
              col.column === 'po' ? (
                <IncomingColumn
                  key={col.column}
                  title={col.title}
                  subtitle={col.subtitle}
                  borderClass={col.borderClass}
                  headerClass={col.headerClass}
                  droppableId={col.droppableId}
                  rows={needsReview}
                  onOpenReview={onReviewPo}
                  stackedLayout={stackedLayout}
                />
              ) : (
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
                  stackedLayout={stackedLayout}
                />
              ),
            )}
          </View>
        )}
      </View>
    </DragDropContext>
  );
}