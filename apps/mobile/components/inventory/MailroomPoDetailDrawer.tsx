/**
 * Native full-screen PO detail sheet for mailroom clerks.
 */
import React from 'react';
import { View, Text, Modal, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useViewport } from '@/hooks/useViewport';
import { MailroomPoDetailPanel } from '@/components/inventory/MailroomPoDetailPanel';

export function MailroomPoDetailDrawer({
  salesOrderId,
  onClose,
}: {
  salesOrderId: string | null;
  onClose: () => void;
}) {
  const { isPhone } = useViewport();
  const insets = useSafeAreaInsets();
  const open = Boolean(salesOrderId);

  return (
    <Modal visible={open} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <View className="flex-1 bg-card">
        <View
          className="flex-row items-center justify-between px-4 py-3 border-b border-border"
          style={{ paddingTop: Math.max(insets.top, 12) }}
        >
          <Pressable onPress={onClose} accessibilityLabel="Back" className="flex-row items-center gap-1 p-2">
            <Ionicons name="arrow-back" size={22} color="#64748b" />
            <Text className="text-sm font-semibold text-muted">Mailroom</Text>
          </Pressable>
          <Text className="text-base font-bold text-text">PO details</Text>
          <Pressable onPress={onClose} accessibilityLabel="Close" className="p-2">
            <Ionicons name="close" size={22} color="#64748b" />
          </Pressable>
        </View>
        {salesOrderId ? (
          <View className={`flex-1 ${isPhone ? '' : 'max-w-lg self-center w-full'}`}>
            <MailroomPoDetailPanel salesOrderId={salesOrderId} />
          </View>
        ) : null}
      </View>
    </Modal>
  );
}