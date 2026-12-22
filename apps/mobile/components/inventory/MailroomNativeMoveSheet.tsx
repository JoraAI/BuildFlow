/**
 * Native mailroom — move PO or line to an allowed next stage (no column DnD on iOS/Android).
 */
import React from 'react';
import { View, Text, Modal, Pressable } from 'react-native';
import {
  MAILROOM_COLUMNS,
  mailroomDragTransitionAllowed,
  type MailroomColumnId,
} from '@/components/inventory/mailroom-queue-lanes';
import type { MailroomPoCard, MailroomBoardLine } from '@/services/inbound-orders.queries';

const TARGETS: MailroomColumnId[] = [
  'to_be_dispatched',
  'packing',
  'dispatched',
  'partial_dispatched',
];

type Props = {
  visible: boolean;
  sourceColumn: MailroomColumnId;
  card: MailroomPoCard | null;
  line: MailroomBoardLine | null;
  onClose: () => void;
  onPickTarget: (target: MailroomColumnId) => void;
};

export function MailroomNativeMoveSheet({
  visible,
  sourceColumn,
  card,
  line,
  onClose,
  onPickTarget,
}: Props) {
  if (!card) return null;
  const label = line ? line.itemName : card.externalPoNumber ?? card.soNumber;
  const options = TARGETS.filter((t) => mailroomDragTransitionAllowed(sourceColumn, t));

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/40 justify-end" onPress={onClose}>
        <Pressable className="bg-card rounded-t-2xl border-t border-border px-4 pt-4 pb-8" onPress={() => {}}>
          <Text className="text-base font-bold text-text mb-1">Move to stage</Text>
          <Text className="text-xs text-muted mb-4" numberOfLines={2}>
            {label}
          </Text>
          {options.length === 0 ? (
            <Text className="text-sm text-muted">No moves available from this column.</Text>
          ) : (
            options.map((target) => {
              const meta = MAILROOM_COLUMNS.find((c) => c.column === target);
              return (
                <Pressable
                  key={target}
                  onPress={() => onPickTarget(target)}
                  className="py-3 border-b border-border/60 active:opacity-80"
                >
                  <View className="flex-row items-center gap-3">
                    <View className="w-9 h-9 rounded-xl bg-muted/20 items-center justify-center">
                      <Text className="text-lg">
                        {target === 'dispatched' ? '🚚' : target === 'partial_dispatched' ? '◷' : target === 'packing' ? '📦' : '📋'}
                      </Text>
                    </View>
                    <View className="flex-1">
                      <Text className="text-sm font-semibold text-text">{meta?.title ?? target}</Text>
                      {meta?.subtitle ? (
                    <Text className="text-[11px] text-muted mt-0.5">{meta.subtitle}</Text>
                      ) : null}
                    </View>
                  </View>
                </Pressable>
              );
            })
          )}
          <Pressable onPress={onClose} className="mt-4 py-3 items-center">
            <Text className="text-sm font-semibold text-muted">Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}