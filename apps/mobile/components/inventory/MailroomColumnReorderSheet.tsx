/**
 * Native (and fallback) column reorder — pick position without HTML5 DnD.
 */
import React from 'react';
import { View, Text, Modal, Pressable } from 'react-native';
import {
  MAILROOM_COLUMNS,
  type MailroomColumnId,
} from '@/components/inventory/mailroom-queue-lanes';

type Props = {
  visible: boolean;
  columnId: MailroomColumnId | null;
  orderedColumnIds: MailroomColumnId[];
  onClose: () => void;
  onMoveBefore: (draggedId: MailroomColumnId, beforeColumnId: MailroomColumnId) => void;
  onMoveBelow: (draggedId: MailroomColumnId, belowColumnId: MailroomColumnId) => void;
  onMoveToEnd: (draggedId: MailroomColumnId) => void;
};

export function MailroomColumnReorderSheet({
  visible,
  columnId,
  orderedColumnIds,
  onClose,
  onMoveBefore,
  onMoveBelow,
  onMoveToEnd,
}: Props) {
  if (!columnId) return null;
  const meta = MAILROOM_COLUMNS.find((c) => c.column === columnId);
  const others = orderedColumnIds.filter((id) => id !== columnId);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/40 justify-end" onPress={onClose}>
        <Pressable className="bg-card rounded-t-2xl border-t border-border px-4 pt-4 pb-8" onPress={() => {}}>
          <Text className="text-base font-bold text-text mb-1">Reorder column</Text>
          <Text className="text-xs text-muted mb-4">{meta?.title ?? columnId}</Text>
          <Text className="text-[11px] text-muted mb-2">Move above:</Text>
          {others.map((targetId) => {
            const t = MAILROOM_COLUMNS.find((c) => c.column === targetId);
            return (
              <Pressable
                key={targetId}
                onPress={() => {
                  onMoveBefore(columnId, targetId);
                  onClose();
                }}
                className="py-3 border-b border-border/60 active:opacity-80"
              >
                <Text className="text-sm font-semibold text-text">{t?.title ?? targetId}</Text>
              </Pressable>
            );
          })}
          <Text className="text-[11px] text-muted mb-2 mt-2">Move below:</Text>
          {others.map((targetId) => {
            const t = MAILROOM_COLUMNS.find((c) => c.column === targetId);
            return (
              <Pressable
                key={`below-${targetId}`}
                onPress={() => {
                  onMoveBelow(columnId, targetId);
                  onClose();
                }}
                className="py-3 border-b border-border/60 active:opacity-80"
              >
                <Text className="text-sm font-semibold text-text">{t?.title ?? targetId}</Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => {
              onMoveToEnd(columnId);
              onClose();
            }}
            className="py-3 border-b border-border/60"
          >
            <Text className="text-sm font-semibold text-text">Move to end</Text>
          </Pressable>
          <Pressable onPress={onClose} className="mt-4 py-3 items-center">
            <Text className="text-sm font-semibold text-muted">Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}