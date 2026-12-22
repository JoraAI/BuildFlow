/**
 * Native mailroom — move PO or line to an allowed next stage (no column DnD on iOS/Android).
 */
import React from 'react';
import { View, Text, Modal, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
  const targetPresentation: Record<
    MailroomColumnId,
    { icon: keyof typeof Ionicons.glyphMap; tone: string; detail: string }
  > = {
    po: { icon: 'document-text-outline', tone: '#0284c7', detail: 'Review and confirm incoming customer orders' },
    to_be_dispatched: { icon: 'clipboard-outline', tone: '#d97706', detail: 'Keep the confirmed order in the dispatch queue' },
    packing: { icon: 'cube-outline', tone: '#7c3aed', detail: 'Move outstanding quantities back to packing' },
    dispatched: { icon: 'car-outline', tone: '#059669', detail: 'Record shipped quantities and vehicle details' },
    partial_dispatched: { icon: 'time-outline', tone: '#d97706', detail: 'Record a partial shipment and its outstanding balance' },
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-slate-950/50 justify-end" onPress={onClose}>
        <Pressable
          className="bg-card rounded-t-[30px] border-t border-border px-5 pt-3 pb-8 shadow-2xl"
          onPress={() => {}}
          accessibilityViewIsModal
        >
          <View className="w-12 h-1.5 rounded-full bg-muted/40 self-center mb-5" />
          <View className="flex-row items-start justify-between mb-4">
            <View className="flex-1 pr-3">
              <Text className="text-xl font-bold tracking-tight text-text">Move purchase order</Text>
              <Text className="text-xs text-muted mt-1">
                Choose where this {line ? 'item' : 'purchase order'} should go next.
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Close destination picker"
              className="w-9 h-9 rounded-full bg-surface items-center justify-center"
            >
              <Ionicons name="close" size={19} color="#475569" />
            </Pressable>
          </View>

          <View className="rounded-2xl border border-border bg-surface px-4 py-3.5 mb-5">
            <Text className="text-[10px] font-semibold uppercase tracking-wider text-muted">
              Moving from {MAILROOM_COLUMNS.find((c) => c.column === sourceColumn)?.title ?? sourceColumn}
            </Text>
            <Text className="text-sm font-bold text-text mt-1" numberOfLines={1}>{label}</Text>
            <Text className="text-[11px] text-muted mt-0.5" numberOfLines={1}>
              {card.customerName}{line ? ` · ${line.remainingQty} ${line.unit} outstanding` : ` · ${card.lines.length} line items`}
            </Text>
          </View>

          <Text className="text-[10px] font-semibold uppercase tracking-wider text-muted mb-2">
            Available destinations
          </Text>
          {options.length === 0 ? (
            <Text className="text-sm text-muted py-4">No moves are available from this stage.</Text>
          ) : (
            options.map((target) => {
              const meta = MAILROOM_COLUMNS.find((c) => c.column === target);
              const presentation = targetPresentation[target];
              return (
                <Pressable
                  key={target}
                  onPress={() => onPickTarget(target)}
                  accessibilityRole="button"
                  accessibilityLabel={`Move to ${meta?.title ?? target}. ${presentation.detail}`}
                  className="flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-4 mb-2.5 active:bg-surface"
                >
                  <View
                    className="w-12 h-12 rounded-2xl items-center justify-center"
                    style={{ backgroundColor: `${presentation.tone}18` }}
                  >
                    <Ionicons name={presentation.icon} size={22} color={presentation.tone} />
                  </View>
                  <View className="flex-1 min-w-0">
                    <Text className="text-[15px] font-bold tracking-tight text-text">{meta?.title ?? target}</Text>
                    <Text className="text-xs leading-5 text-muted mt-1">
                      {presentation.detail}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
                </Pressable>
              );
            })
          )}
          <Pressable
            onPress={onClose}
            className="mt-2 min-h-[46px] items-center justify-center rounded-xl bg-surface"
            accessibilityRole="button"
          >
            <Text className="text-sm font-semibold text-muted">Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}