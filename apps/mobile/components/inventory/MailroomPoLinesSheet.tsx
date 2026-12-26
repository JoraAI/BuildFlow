import React from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';
import type { MailroomPoCard } from '@/services/inbound-orders.queries';
import {
  PoMailroomLineRow,
  poLabelFromCard,
  PoMailroomPoCardHeader,
} from '@/components/inventory/PoMailroomPoCard';

type InspectState = {
  card: MailroomPoCard;
  columnId: MailroomColumnId;
};

export function MailroomPoLinesSheet({
  inspect,
  onClose,
  onEditHoldReason,
}: {
  inspect: InspectState | null;
  onClose: () => void;
  onEditHoldReason?: (line: MailroomPoCard['lines'][number]) => void;
}) {
  const insets = useSafeAreaInsets();
  const open = inspect != null;
  const card = inspect?.card;
  const columnId = inspect?.columnId;

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 flex-row bg-black/45">
        <Pressable className="flex-1" onPress={onClose} accessibilityLabel="Close PO items" />
        <Pressable
          className="h-full bg-card border-r border-border shadow-xl"
          style={{ width: '92%', maxWidth: 400, paddingTop: Math.max(insets.top, 8) }}
          onPress={(e) => e.stopPropagation()}
        >
          {card && columnId ? (
            <>
              <View className="flex-row items-center justify-between px-3 py-2 border-b border-border">
                <Text className="text-sm font-bold text-text flex-1" numberOfLines={1}>
                  {poLabelFromCard(card)}
                </Text>
                <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
                  <Ionicons name="close" size={24} color="#64748b" />
                </Pressable>
              </View>
              <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
                <View className="border-b border-border/80">
                  <PoMailroomPoCardHeader
                    card={card}
                    expanded={false}
                    onToggleExpand={() => {}}
                    wide
                  />
                </View>
                <Text className="text-[10px] font-semibold text-muted uppercase tracking-wide px-3 pt-3 pb-2">
                  Items on this PO
                </Text>
                {card.lines.map((line) => (
                  <PoMailroomLineRow
                    key={line.salesOrderLineId}
                    line={line}
                    nested
                    showDispatchedQty={columnId === 'dispatched'}
                    onEditHoldReason={
                      columnId === 'partial_dispatched' && onEditHoldReason
                        ? onEditHoldReason
                        : undefined
                    }
                  />
                ))}
                <View style={{ height: Math.max(insets.bottom, 16) }} />
              </ScrollView>
            </>
          ) : null}
        </Pressable>
      </View>
    </Modal>
  );
}