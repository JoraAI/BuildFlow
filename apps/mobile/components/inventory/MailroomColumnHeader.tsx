/**
 * Mailroom kanban column chrome: stats, collapse/expand, reorder handle (web).
 */
import React from 'react';
import { View, Text, Pressable, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';
import type { MailroomColumnDisplayMode } from '@/components/inventory/mailroom-board-layout';
import type { MailroomColumnHeaderStats } from '@/components/inventory/mailroom-column-stats';
import { MAILROOM_COLUMN_DRAG_MIME } from '@/components/inventory/mailroom-board-layout';
import { useMailroomCanvasHeaderDrag } from '@/components/inventory/mailroom-canvas-drag-context';

type Props = {
  columnId: MailroomColumnId;
  title: string;
  subtitle: string;
  headerClass: string;
  accentClass: string;
  stats: MailroomColumnHeaderStats;
  mode: MailroomColumnDisplayMode;
  reorderIndex: number;
  onToggleExpandedWidth: () => void;
  onCollapseToRail: () => void;
  onExpandFromCollapsed?: () => void;
  onColumnDragStart?: (columnId: MailroomColumnId, index: number) => void;
  onColumnDragOver?: (e: unknown) => void;
  onColumnDrop?: (draggedColumnId: MailroomColumnId, targetColumnId: MailroomColumnId) => void;
  onNativeReorderPress?: () => void;
  onDownload?: () => void;
};

function statsLines(stats: MailroomColumnHeaderStats, columnId: MailroomColumnId): string[] {
  const lines: string[] = [`${stats.poCount} PO${stats.poCount === 1 ? '' : 's'}`];
  if (columnId === 'partial_dispatched' && stats.delayedItemCount > 0) {
    lines.push(`${stats.delayedItemCount} delayed item${stats.delayedItemCount === 1 ? '' : 's'}`);
  } else if (stats.remainingQty > 0 && columnId !== 'po' && columnId !== 'dispatched') {
    lines.push(`${Math.round(stats.remainingQty)} qty outstanding`);
  } else if (columnId === 'packing' && stats.lineCount > 0) {
    lines.push(`${stats.lineCount} line${stats.lineCount === 1 ? '' : 's'}`);
  }
  return lines;
}

export function MailroomCollapsedColumnRail({
  title,
  accentClass,
  headerClass,
  stats,
  onExpandFromCollapsed,
}: {
  title: string;
  accentClass: string;
  headerClass: string;
  stats: MailroomColumnHeaderStats;
  onExpandFromCollapsed: () => void;
}) {
  return (
    <Pressable
      onPress={onExpandFromCollapsed}
      className={`flex-1 items-center justify-between py-3 px-1 ${headerClass} rounded-2xl`}
      accessibilityRole="button"
      accessibilityLabel={`Expand ${title}, ${stats.poCount} POs`}
    >
      <Text
        className={`text-[10px] font-bold uppercase tracking-wide ${accentClass}`}
        style={
          Platform.OS === 'web'
            ? ({ writingMode: 'vertical-rl', transform: 'rotate(180deg)' } as object)
            : undefined
        }
        numberOfLines={6}
      >
        {title}
      </Text>
      <View className="rounded-full bg-card border border-border px-1.5 py-0.5 mt-2">
        <Text className="text-[10px] font-bold text-text">{stats.poCount}</Text>
      </View>
    </Pressable>
  );
}

export function MailroomColumnHeader({
  columnId,
  title,
  subtitle,
  headerClass,
  accentClass,
  stats,
  mode,
  reorderIndex,
  onToggleExpandedWidth,
  onCollapseToRail,
  onColumnDragStart,
  onColumnDragOver,
  onColumnDrop,
  onNativeReorderPress,
  onDownload,
}: Props) {
  const showSubtitle = mode === 'expanded';
  const statText = statsLines(stats, columnId).join(' · ');
  const canvasDrag = useMailroomCanvasHeaderDrag();
  const freeCanvasLayout = canvasDrag != null;

  const nativeReorder =
    Platform.OS !== 'web' && onNativeReorderPress ? (
      <Pressable
        onPress={onNativeReorderPress}
        hitSlop={8}
        accessibilityLabel={`Reorder ${title} column`}
        className="px-1 py-1 shrink-0"
      >
        <Ionicons name="swap-horizontal" size={16} color="#94a3b8" />
      </Pressable>
    ) : null;

  const freeMoveHint = freeCanvasLayout ? (
    <View className="px-1 py-1 shrink-0" accessibilityLabel={`Move ${title} lane`}>
      <Ionicons name="move-outline" size={17} color="#64748b" />
    </View>
  ) : null;

  const reorderHandle =
    Platform.OS === 'web' && !freeCanvasLayout ? (
      <div
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.setData(MAILROOM_COLUMN_DRAG_MIME, columnId);
          e.dataTransfer.effectAllowed = 'move';
          onColumnDragStart?.(columnId, reorderIndex);
        }}
        onClick={(e) => {
          if (onNativeReorderPress) {
            e.stopPropagation();
            onNativeReorderPress();
          }
        }}
        className="px-2 py-2 cursor-grab active:cursor-grabbing select-none touch-none shrink-0 rounded-md hover:bg-black/5"
        aria-label={`Reorder ${title} column`}
        title="Drag onto another lane to move below it, or click to pick position"
      >
        <Ionicons name="swap-horizontal" size={16} color="#94a3b8" />
      </div>
    ) : null;

  const headerBody = (
    <View className={`px-2 py-2 border-b border-border/60 ${headerClass} rounded-t-2xl`}>
      <View className="flex-row items-start gap-0.5">
        {reorderHandle}
        {freeMoveHint}
        {nativeReorder}
        {freeCanvasLayout && canvasDrag?.onPointerDown ? (
          <div
            onPointerDown={canvasDrag.onPointerDown}
            className={`flex-1 min-w-0 ${canvasDrag.className ?? ''}`}
            title={canvasDrag.title}
          >
            <View className="flex-1 min-w-0">
              <Text className="text-xs font-bold text-text uppercase tracking-wide" numberOfLines={2}>
                {title}
              </Text>
              {showSubtitle ? (
                <Text className="text-[10px] text-muted mt-0.5" numberOfLines={2}>
                  {subtitle}
                </Text>
              ) : null}
              <Text className={`text-[10px] font-semibold mt-1 ${accentClass}`} numberOfLines={2}>
                {statText}
              </Text>
            </View>
          </div>
        ) : freeCanvasLayout && canvasDrag?.panHandlers ? (
          <View {...canvasDrag.panHandlers} className="flex-1 min-w-0" accessibilityHint={canvasDrag.dragHint}>
            <Text className="text-xs font-bold text-text uppercase tracking-wide" numberOfLines={2}>
              {title}
            </Text>
            {showSubtitle ? (
              <Text className="text-[10px] text-muted mt-0.5" numberOfLines={2}>
                {subtitle}
              </Text>
            ) : null}
            <Text className={`text-[10px] font-semibold mt-1 ${accentClass}`} numberOfLines={2}>
              {statText}
            </Text>
          </View>
        ) : (
          <View className="flex-1 min-w-0">
            <Text className="text-xs font-bold text-text uppercase tracking-wide" numberOfLines={2}>
              {title}
            </Text>
            {showSubtitle ? (
              <Text className="text-[10px] text-muted mt-0.5" numberOfLines={2}>
                {subtitle}
              </Text>
            ) : null}
            <Text className={`text-[10px] font-semibold mt-1 ${accentClass}`} numberOfLines={2}>
              {statText}
            </Text>
          </View>
        )}
        {onDownload ? (
          <Pressable
            onPress={onDownload}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`Download ${title} section`}
            className="p-1 rounded-md active:opacity-70"
          >
            <Ionicons name="download-outline" size={18} color="#64748b" />
          </Pressable>
        ) : null}
        <Pressable
          onPress={onToggleExpandedWidth}
          hitSlop={8}
          accessibilityLabel={mode === 'expanded' ? `Standard width ${title}` : `Widen ${title} (or drag column edge)`}
          className="p-1 rounded-md active:opacity-70"
        >
          <Ionicons
            name={mode === 'expanded' ? 'contract-outline' : 'expand-outline'}
            size={17}
            color="#64748b"
          />
        </Pressable>
        <Pressable
          onPress={onCollapseToRail}
          hitSlop={8}
          accessibilityLabel={`Collapse ${title} to rail`}
          className="p-1 rounded-md active:opacity-70"
        >
          <Ionicons name="chevron-back-outline" size={17} color="#64748b" />
        </Pressable>
      </View>
    </View>
  );

  if (Platform.OS === 'web' && onColumnDrop && !freeCanvasLayout) {
    return (
      <div
        onDragOver={(e) => {
          e.preventDefault();
          onColumnDragOver?.(e);
        }}
        onDrop={(e) => {
          e.preventDefault();
          const dragged = e.dataTransfer.getData(MAILROOM_COLUMN_DRAG_MIME) as MailroomColumnId;
          if (dragged && dragged !== columnId) onColumnDrop(dragged, columnId);
        }}
      >
        {headerBody}
      </div>
    );
  }

  return headerBody;
}