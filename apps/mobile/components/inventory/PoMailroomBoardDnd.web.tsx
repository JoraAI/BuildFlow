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
import {
  MailroomCollapsedColumnRail,
  MailroomColumnHeader,
} from '@/components/inventory/MailroomColumnHeader';
import { mailroomColumnHeaderStats } from '@/components/inventory/mailroom-column-stats';
import type { MailroomColumnsMap } from '@/components/inventory/mailroom-board-layout';
import {
  MAILROOM_COLUMN_MIN_PX,
  MAILROOM_COLUMN_DRAG_MIME,
  mailroomColumnBodyHeightPx,
  type MailroomBoardFlow,
} from '@/components/inventory/mailroom-board-layout';
import { MailroomColumnReorderShell } from '@/components/inventory/mailroom-column-reorder-shell.web';
import { MailroomFreeBoardCanvas } from '@/components/inventory/MailroomFreeBoardCanvas';
import {
  defaultColumnPositionsForOrder,
  mailroomColumnCanvasHeightEstimate,
  mailroomColumnWidthForViewport,
  type MailroomColumnPosition,
} from '@/components/inventory/mailroom-board-layout';
import { useViewport } from '@/hooks/useViewport';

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

function buildColumnDraggables(cards: MailroomPoCard[]): FlatDrag[] {
  return cards.map((card) => ({ kind: 'po', card, id: poDraggableId(card.salesOrderId) }));
}

function droppableBodyStyle(bodyHeightPx: number): React.CSSProperties {
  return {
    height: bodyHeightPx,
    maxHeight: bodyHeightPx,
    minHeight: 160,
    overflowY: 'auto',
    overflowX: 'hidden',
    flexShrink: 0,
    flexGrow: 0,
  };
}

/** Lets empty lane bodies accept column reorder drops (not only the header/shell). */
function mailroomColumnDropHandlers(
  columnId: MailroomColumnId,
  onColumnReorder: (dragged: MailroomColumnId, target: MailroomColumnId) => void,
): Pick<React.HTMLAttributes<HTMLDivElement>, 'onDragOver' | 'onDrop'> {
  return {
    onDragOver: (e) => {
      if ([...e.dataTransfer.types].includes(MAILROOM_COLUMN_DRAG_MIME)) {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
      }
    },
    onDrop: (e) => {
      if (![...e.dataTransfer.types].includes(MAILROOM_COLUMN_DRAG_MIME)) return;
      e.preventDefault();
      e.stopPropagation();
      const dragged = e.dataTransfer.getData(MAILROOM_COLUMN_DRAG_MIME) as MailroomColumnId;
      if (dragged && dragged !== columnId) onColumnReorder(dragged, columnId);
    },
  };
}

type ColumnChromeProps = {
  columnId: MailroomColumnId;
  title: string;
  subtitle: string;
  borderClass: string;
  headerClass: string;
  accentClass: string;
  reorderIndex: number;
  board: Pick<MailroomBoard, 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched'>;
  incoming: MailroomIncomingRow[];
  layoutColumns: MailroomColumnsMap;
  onToggleExpandedWidth: (columnId: MailroomColumnId) => void;
  onCollapseToRail: (columnId: MailroomColumnId) => void;
  onExpandFromCollapsed: (columnId: MailroomColumnId) => void;
  onColumnReorder: (draggedId: MailroomColumnId, targetColumnId: MailroomColumnId) => void;
  onOpenColumnReorder?: (columnId: MailroomColumnId) => void;
  onColumnResize: (columnId: MailroomColumnId, widthPx: number) => void;
  onColumnBodyResize: (columnId: MailroomColumnId, bodyHeightPx: number) => void;
  onDownload?: () => void;
};

function ColumnResizeHandle({
  columnId,
  onResize,
}: {
  columnId: MailroomColumnId;
  onResize: (columnId: MailroomColumnId, widthPx: number) => void;
}) {
  return (
    <div
      className="absolute top-0 right-0 w-3 h-full cursor-col-resize z-20 hover:bg-primary/25 border-l border-transparent hover:border-primary/30"
      title="Drag to resize column width"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const colEl = (e.currentTarget as HTMLElement).closest('.mailroom-kanban-column');
        const startW = colEl?.getBoundingClientRect().width ?? MAILROOM_COLUMN_MIN_PX;
        const onMove = (ev: MouseEvent) => {
          onResize(columnId, Math.max(MAILROOM_COLUMN_MIN_PX, Math.round(startW + (ev.clientX - startX))));
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }}
      aria-hidden
    />
  );
}

function ColumnBodyResizeHandle({
  columnId,
  startHeightPx,
  onResize,
}: {
  columnId: MailroomColumnId;
  startHeightPx: number;
  onResize: (columnId: MailroomColumnId, bodyHeightPx: number) => void;
}) {
  return (
    <div
      className="h-2 w-full cursor-row-resize z-10 hover:bg-primary/20 flex-shrink-0 rounded-b-xl border-t border-border/50"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const startY = e.clientY;
        const baseH = startHeightPx;
        const onMove = (ev: MouseEvent) => {
          onResize(columnId, Math.round(baseH + (ev.clientY - startY)));
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }}
      title="Drag to resize column height"
      aria-label="Resize column height"
    />
  );
}

function IncomingColumn({
  chrome,
  droppableId,
  rows,
  onOpenReview,
  gripOnly,
  wide,
  stackedSection,
  dragDisabled = false,
}: {
  chrome: ColumnChromeProps;
  droppableId: string;
  rows: MailroomIncomingRow[];
  onOpenReview: (inboundId: string) => void;
  gripOnly: boolean;
  wide: boolean;
  stackedSection?: boolean;
  dragDisabled?: boolean;
}) {
  const mode = chrome.layoutColumns?.[chrome.columnId]?.mode ?? 'normal';
  const collapsed = mode === 'collapsed';
  const stats = mailroomColumnHeaderStats(chrome.columnId, chrome.board, rows);
  const bodyHeightPx = mailroomColumnBodyHeightPx(chrome.columnId, chrome.layoutColumns);

  if (collapsed) {
    return (
      <View
        className={`mailroom-kanban-column rounded-2xl border-2 min-h-[200px] ${chrome.borderClass}`}
        style={mailroomCardShadowStyle()}
      >
        <MailroomCollapsedColumnRail
          title={chrome.title}
          accentClass={chrome.accentClass}
          headerClass={chrome.headerClass}
          stats={stats}
          onExpandFromCollapsed={() => chrome.onExpandFromCollapsed(chrome.columnId)}
        />
      </View>
    );
  }

  return (
    <View
      className={`mailroom-kanban-column relative rounded-2xl border-2 min-w-0 flex flex-col overflow-hidden shrink-0 ${chrome.borderClass} ${
        stackedSection ? 'w-full' : ''
      }`}
      style={mailroomCardShadowStyle()}
    >
      <ColumnResizeHandle columnId={chrome.columnId} onResize={chrome.onColumnResize} />
      <MailroomColumnHeader
        columnId={chrome.columnId}
        title={chrome.title}
        subtitle={chrome.subtitle}
        headerClass={chrome.headerClass}
        accentClass={chrome.accentClass}
        stats={stats}
        mode={mode}
        reorderIndex={chrome.reorderIndex}
        onToggleExpandedWidth={() => chrome.onToggleExpandedWidth(chrome.columnId)}
        onCollapseToRail={() => chrome.onCollapseToRail(chrome.columnId)}
        onExpandFromCollapsed={() => chrome.onExpandFromCollapsed(chrome.columnId)}
        onColumnDragStart={() => {}}
        onColumnDragOver={(e) => (e as DragEvent).preventDefault?.()}
        onColumnDrop={(draggedId, targetColumnId) => chrome.onColumnReorder(draggedId, targetColumnId)}
        onNativeReorderPress={
          chrome.onOpenColumnReorder
            ? () => chrome.onOpenColumnReorder!(chrome.columnId)
            : undefined
        }
        onDownload={chrome.onDownload}
      />
      <Droppable droppableId={droppableId} isDropDisabled>
        {(provided) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            {...mailroomColumnDropHandlers(chrome.columnId, chrome.onColumnReorder)}
            className="p-2 mailroom-kanban-droppable min-h-0"
            style={droppableBodyStyle(bodyHeightPx)}
          >
            {rows.length === 0 ? (
              <Text className="text-[11px] text-muted text-center py-6 px-2">
                New customer POs appear here from WhatsApp, email, and uploads
              </Text>
            ) : null}
            {rows.map((row, index) => {
              const compositeId = `${droppableId}::${inboundDraggableId(row.id)}`;
              return (
                <Draggable
                  key={compositeId}
                  draggableId={compositeId}
                  index={index}
                  isDragDisabled={dragDisabled}
                >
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
                              showConfirmButton={gripOnly}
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
      <ColumnBodyResizeHandle
        columnId={chrome.columnId}
        startHeightPx={bodyHeightPx}
        onResize={chrome.onColumnBodyResize}
      />
    </View>
  );
}

function PoColumn({
  chrome,
  droppableId,
  cards,
  flatDraggables,
  expandedIds,
  onToggleExpand,
  allowDrag,
  gripOnly,
  wide,
  stackedSection,
  onOpenPoDetail,
  onEditHoldReason,
  dragDisabled = false,
}: {
  chrome: ColumnChromeProps;
  droppableId: string;
  cards: MailroomPoCard[];
  flatDraggables: FlatDrag[];
  expandedIds: Set<string>;
  onToggleExpand: (salesOrderId: string) => void;
  allowDrag: boolean;
  gripOnly: boolean;
  wide: boolean;
  stackedSection?: boolean;
  onOpenPoDetail?: (salesOrderId: string) => void;
  onEditHoldReason?: (line: MailroomPoCard['lines'][number]) => void;
  dragDisabled?: boolean;
}) {
  const columnId = chrome.columnId;
  const mode = chrome.layoutColumns?.[columnId]?.mode ?? 'normal';
  const collapsed = mode === 'collapsed';
  const stats = mailroomColumnHeaderStats(columnId, chrome.board, []);
  const bodyHeightPx = mailroomColumnBodyHeightPx(columnId, chrome.layoutColumns);
  const canDrag = allowDrag && !dragDisabled;

  if (collapsed) {
    return (
      <View
        className={`mailroom-kanban-column rounded-2xl border-2 min-h-[200px] ${chrome.borderClass}`}
        style={mailroomCardShadowStyle()}
      >
        <MailroomCollapsedColumnRail
          title={chrome.title}
          accentClass={chrome.accentClass}
          headerClass={chrome.headerClass}
          stats={stats}
          onExpandFromCollapsed={() => chrome.onExpandFromCollapsed(columnId)}
        />
      </View>
    );
  }

  return (
    <View
      className={`mailroom-kanban-column relative rounded-2xl border-2 min-w-0 flex flex-col overflow-hidden shrink-0 ${chrome.borderClass} ${
        stackedSection ? 'w-full' : ''
      }`}
      style={mailroomCardShadowStyle()}
    >
      <ColumnResizeHandle columnId={columnId} onResize={chrome.onColumnResize} />
      <MailroomColumnHeader
        columnId={columnId}
        title={chrome.title}
        subtitle={chrome.subtitle}
        headerClass={chrome.headerClass}
        accentClass={chrome.accentClass}
        stats={stats}
        mode={mode}
        reorderIndex={chrome.reorderIndex}
        onToggleExpandedWidth={() => chrome.onToggleExpandedWidth(columnId)}
        onCollapseToRail={() => chrome.onCollapseToRail(columnId)}
        onExpandFromCollapsed={() => chrome.onExpandFromCollapsed(columnId)}
        onColumnDragStart={() => {}}
        onColumnDragOver={(e) => (e as DragEvent).preventDefault?.()}
        onColumnDrop={(draggedId, targetColumnId) => chrome.onColumnReorder(draggedId, targetColumnId)}
        onNativeReorderPress={
          chrome.onOpenColumnReorder ? () => chrome.onOpenColumnReorder!(columnId) : undefined
        }
        onDownload={chrome.onDownload}
      />
      <Droppable droppableId={droppableId}>
        {(provided, snapshot) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            {...mailroomColumnDropHandlers(columnId, chrome.onColumnReorder)}
            className={`p-2 mailroom-kanban-droppable min-h-0 ${snapshot.isDraggingOver ? 'bg-primary/5' : ''}`}
            style={droppableBodyStyle(bodyHeightPx)}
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
              const borderClass = mailroomPoSlaBorder(card);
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
                    <div key={compositeId} className={`rounded-xl border bg-card overflow-hidden mb-2 ${borderClass}`}>
                      <PoMailroomPoCardHeader
                        card={card}
                        expanded={expanded}
                        wide={wide}
                        onToggleExpand={() => onToggleExpand(card.salesOrderId)}
                        onOpenDetails={
                          onOpenPoDetail ? () => onOpenPoDetail(card.salesOrderId) : undefined
                        }
                      />
                    </div>
                  );
                }
                return (
                  <Draggable
                    key={compositeId}
                    draggableId={compositeId}
                    index={index}
                    isDragDisabled={dragDisabled}
                  >
                    {(dragProvided, dragSnapshot) =>
                      portalMailroomDragChild(
                        <div
                          ref={dragProvided.innerRef}
                          {...dragProvided.draggableProps}
                          {...(gripOnly ? {} : dragProvided.dragHandleProps)}
                          className={`rounded-xl border bg-card overflow-hidden mb-2 ${
                            gripOnly ? '' : 'cursor-grab active:cursor-grabbing'
                          } ${borderClass}`}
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
                                wide={wide}
                                onToggleExpand={() => onToggleExpand(card.salesOrderId)}
                                onOpenDetails={
                                  onOpenPoDetail ? () => onOpenPoDetail(card.salesOrderId) : undefined
                                }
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
                  <div key={compositeId} className={`rounded-xl border bg-card overflow-hidden mb-2 ${borderClass}`}>
                    <PoMailroomLineRow
                      line={line}
                      nested
                      showDispatchedQty={columnId === 'dispatched'}
                      onEditHoldReason={
                        columnId === 'partial_dispatched' ? onEditHoldReason : undefined
                      }
                    />
                  </div>
                );
              }
              return (
                <Draggable
                  key={compositeId}
                  draggableId={compositeId}
                  index={index}
                  isDragDisabled={dragDisabled}
                >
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
                        <View className={`border-x border-b bg-card overflow-hidden ${borderClass}`}>
                          <PoMailroomLineRow
                            line={line}
                            nested
                            showDispatchedQty={columnId === 'dispatched'}
                            onEditHoldReason={
                              columnId === 'partial_dispatched' ? onEditHoldReason : undefined
                            }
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
      <ColumnBodyResizeHandle
        columnId={columnId}
        startHeightPx={bodyHeightPx}
        onResize={chrome.onColumnBodyResize}
      />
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
  visibleColumns,
  gridTemplateColumns,
  horizontalBoardMinWidthPx,
  boardLayoutColumns,
  boardFlow = 'horizontal',
  columnPositions,
  onColumnPositionChange,
  onColumnReorder,
  onOpenColumnReorder,
  onToggleExpandedWidth,
  onCollapseToRail,
  onExpandFromCollapsed,
  onColumnResize,
  onColumnBodyResize,
  onOpenPoDetail,
  onEditHoldReason,
  onDownloadColumn,
  dragDisabled = false,
}: {
  board: Pick<MailroomBoard, 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched'>;
  needsReview: MailroomBoard['needsReview'];
  onReviewPo: (inboundId: string) => void;
  onDragEnd: (result: DropResult) => void;
  emptyQueue: React.ReactNode;
  layout: 'row' | 'column' | 'single';
  onRefresh?: () => void;
  visibleColumns: typeof MAILROOM_COLUMNS;
  gridTemplateColumns?: string;
  horizontalBoardMinWidthPx?: number;
  boardLayoutColumns: MailroomColumnsMap;
  boardFlow?: MailroomBoardFlow;
  columnPositions?: Partial<Record<MailroomColumnId, MailroomColumnPosition>>;
  onColumnPositionChange?: (columnId: MailroomColumnId, x: number, y: number) => void;
  onColumnReorder: (draggedId: MailroomColumnId, targetColumnId: MailroomColumnId) => void;
  onOpenColumnReorder?: (columnId: MailroomColumnId) => void;
  onToggleExpandedWidth: (columnId: MailroomColumnId) => void;
  onCollapseToRail: (columnId: MailroomColumnId) => void;
  onExpandFromCollapsed: (columnId: MailroomColumnId) => void;
  onColumnResize: (columnId: MailroomColumnId, widthPx: number) => void;
  onColumnBodyResize: (columnId: MailroomColumnId, bodyHeightPx: number) => void;
  onOpenPoDetail?: (salesOrderId: string) => void;
  onEditHoldReason?: (line: MailroomPoCard['lines'][number]) => void;
  onDownloadColumn?: (columnId: MailroomColumnId) => void;
  /** Block card drags while a lane move or dispatch modal is in flight. */
  dragDisabled?: boolean;
}) {
  const row = layout === 'row';
  const gripOnly = layout === 'single';
  const { width: viewportWidth, isPhone: viewportPhone } = useViewport();
  const freeCanvas = boardFlow === 'free';
  const columnWidthOnBoard = useCallback(
    (id: MailroomColumnId) =>
      mailroomColumnWidthForViewport(id, boardLayoutColumns, viewportWidth, viewportPhone),
    [boardLayoutColumns, viewportWidth, viewportPhone],
  );

  const resolvedCanvasPositions = useMemo(() => {
    const order = visibleColumns.map((c) => c.column);
    const seed = defaultColumnPositionsForOrder(order, boardLayoutColumns, 'horizontal');
    return { ...seed, ...columnPositions };
  }, [visibleColumns, boardLayoutColumns, columnPositions]);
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
    for (const col of visibleColumns) {
      map[col.column] = buildColumnDraggables(cardsForColumn(col.column, board));
    }
    return map;
  }, [board, visibleColumns]);

  const [boardDragging, setBoardDragging] = useState(false);
  useMailroomDndBodyElevate(boardDragging);

  const handleDragEnd = (result: DropResult) => {
    setBoardDragging(false);
    onDragEnd(result);
  };

  const renderColumn = (col: (typeof MAILROOM_COLUMNS)[number], reorderIndex: number) => {
    const mode = boardLayoutColumns?.[col.column]?.mode ?? 'normal';
    const wide = mode === 'expanded';
    const chrome: ColumnChromeProps = {
      columnId: col.column,
      title: col.title,
      subtitle: col.subtitle,
      borderClass: col.borderClass,
      headerClass: col.headerClass,
      accentClass: col.accentClass,
      reorderIndex,
      board,
      incoming: needsReview,
      layoutColumns: boardLayoutColumns,
      onToggleExpandedWidth,
      onCollapseToRail,
      onExpandFromCollapsed,
      onColumnReorder,
      onOpenColumnReorder,
      onColumnResize,
      onColumnBodyResize,
      onDownload: onDownloadColumn ? () => onDownloadColumn(col.column) : undefined,
    };

    const stackedSection = boardFlow === 'vertical';
    const inner =
      col.column === 'po' ? (
        <IncomingColumn
          chrome={chrome}
          droppableId={col.droppableId}
          rows={needsReview}
          onOpenReview={onReviewPo}
          gripOnly={gripOnly}
          wide={wide}
          stackedSection={stackedSection}
          dragDisabled={dragDisabled}
        />
      ) : (
        <PoColumn
          chrome={chrome}
          droppableId={col.droppableId}
          cards={cardsForColumn(col.column, board)}
          flatDraggables={columnDraggables[col.column]}
          expandedIds={expandedIds}
          onToggleExpand={toggleExpand}
          allowDrag={col.column !== 'dispatched'}
          gripOnly={gripOnly}
          wide={wide}
          stackedSection={stackedSection}
          onOpenPoDetail={onOpenPoDetail}
          onEditHoldReason={onEditHoldReason}
          dragDisabled={dragDisabled}
        />
      );

    if (freeCanvas) {
      return <React.Fragment key={col.column}>{inner}</React.Fragment>;
    }

    return (
      <MailroomColumnReorderShell
        key={col.column}
        columnId={col.column}
        onColumnReorder={onColumnReorder}
        vertical={boardFlow === 'vertical'}
      >
        {inner}
      </MailroomColumnReorderShell>
    );
  };

  const columnNodes = visibleColumns.map((col, i) => renderColumn(col, i));

  const freeCanvasChildrenById = freeCanvas
    ? (Object.fromEntries(
        visibleColumns.map((col, i) => [col.column, renderColumn(col, i)]),
      ) as Record<MailroomColumnId, React.ReactNode>)
    : null;

  return (
    <DragDropContext onDragStart={() => setBoardDragging(true)} onDragEnd={handleDragEnd}>
      <View className="w-full min-h-[360px]">
        <View className="mb-2 flex-row items-center justify-end gap-2 shrink-0">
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

        {freeCanvas && onColumnPositionChange && freeCanvasChildrenById ? (
          <View className="w-full min-h-[280px] flex-1">
            <MailroomFreeBoardCanvas
              columnIds={visibleColumns.map((c) => c.column)}
              positions={resolvedCanvasPositions}
              widthForColumn={columnWidthOnBoard}
              heightEstimateForColumn={(id) => mailroomColumnCanvasHeightEstimate(id, boardLayoutColumns)}
              onPositionCommit={onColumnPositionChange}
              childrenByColumnId={freeCanvasChildrenById}
            />
          </View>
        ) : row && gridTemplateColumns ? (
          <div
            className="w-full min-w-0 flex-1"
            style={{
              overflowX: 'auto',
              overflowY: 'visible',
              WebkitOverflowScrolling: 'touch',
              width: '100%',
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns,
                gap: 12,
                alignItems: 'start',
                minHeight: 360,
                minWidth:
                  horizontalBoardMinWidthPx && horizontalBoardMinWidthPx > 0
                    ? horizontalBoardMinWidthPx
                    : undefined,
                width:
                  horizontalBoardMinWidthPx && horizontalBoardMinWidthPx > 0
                    ? horizontalBoardMinWidthPx
                    : '100%',
              }}
            >
              {columnNodes.map((node, i) => (
                <div
                  key={visibleColumns[i]?.column ?? i}
                  className="min-w-0 self-start min-h-0"
                  style={{ width: '100%' }}
                >
                  {node}
                </div>
              ))}
            </div>
          </div>
        ) : layout === 'single' ? (
          <View className="pb-6">{columnNodes}</View>
        ) : boardFlow === 'vertical' ? (
          <View className="flex-col gap-3 pb-6 w-full max-w-4xl">
            {visibleColumns.map((col, i) => (
              <View key={col.column} className="w-full overflow-hidden shrink-0">
                {columnNodes?.[i]}
              </View>
            ))}
          </View>
        ) : (
          <ScrollView
            horizontal={row}
            showsHorizontalScrollIndicator={row}
            nestedScrollEnabled
            contentContainerStyle={
              row
                ? { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingBottom: 16 }
                : { gap: 12, paddingBottom: 24 }
            }
          >
            <View className={row ? 'flex-row gap-3 items-start pb-2' : 'flex-col gap-3'}>{columnNodes}</View>
          </ScrollView>
        )}
      </View>
    </DragDropContext>
  );
}