/**
 * Desktop PO detail drawer for mailroom (partial reasons, history).
 */
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MailroomPoDetailPanel } from '@/components/inventory/MailroomPoDetailPanel';

export function MailroomPoDetailDrawer({
  salesOrderId,
  onClose,
  fullScreen,
}: {
  salesOrderId: string | null;
  onClose: () => void;
  fullScreen?: boolean;
}) {
  if (!salesOrderId) return null;

  return (
    <View
      className={`absolute top-0 right-0 bottom-0 w-full bg-card border-l border-border shadow-lg z-50 ${
        fullScreen ? 'left-0 max-w-none' : 'max-w-md'
      }`}
      style={
        fullScreen
          ? undefined
          : ({ boxShadow: '-8px 0 24px rgba(15,23,42,0.12)' } as object)
      }
    >
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Text className="text-base font-bold text-text">PO details</Text>
        <Pressable onPress={onClose} accessibilityLabel="Close drawer" className="p-2">
          <Ionicons name="close" size={22} color="#64748b" />
        </Pressable>
      </View>
      <MailroomPoDetailPanel salesOrderId={salesOrderId} />
    </View>
  );
}