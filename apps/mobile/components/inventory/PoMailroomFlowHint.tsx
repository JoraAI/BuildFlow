/**
 * Explains the two PO completion paths on enterprise IM.
 */
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Card } from '@/components/ui';

type Variant = 'mailroom' | 'inbox';

export function PoMailroomFlowHint({ variant }: { variant: Variant }) {
  const router = useRouter();

  if (variant === 'inbox') {
    return (
      <View className="mx-4 mb-3">
        <Card className="p-3 border border-border bg-surface">
          <Text className="text-xs font-semibold text-text mb-2">How POs get fulfilled</Text>
          <View className="gap-2">
            <View className="flex-row gap-2">
              <View className="w-5 h-5 rounded-full bg-primary/15 items-center justify-center mt-0.5">
                <Text className="text-[10px] font-bold text-primary">1</Text>
              </View>
              <Text className="flex-1 text-xs text-muted leading-4">
                <Text className="font-semibold text-text">Here (PO inbox): </Text>
                map lines to your catalog and confirm → sales order.
              </Text>
            </View>
            <View className="flex-row gap-2">
              <View className="w-5 h-5 rounded-full bg-primary/15 items-center justify-center mt-0.5">
                <Text className="text-[10px] font-bold text-primary">2</Text>
              </View>
              <Text className="flex-1 text-xs text-muted leading-4">
                <Text className="font-semibold text-text">PO mailroom: </Text>
                drag POs between Open and Yet to dispatch, then drop on Dispatched to upload proof and assign a vehicle.
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => router.push('/inventory/mailroom' as never)}
            className="mt-3 flex-row items-center gap-1 self-start active:opacity-70"
          >
            <Ionicons name="albums-outline" size={14} color="#ea580c" />
            <Text className="text-xs font-semibold text-primary">Open PO mailroom</Text>
          </Pressable>
        </Card>
      </View>
    );
  }

  return (
    <View className="mb-3">
      <Text className="text-sm font-bold text-text">PO mailroom</Text>
      <Text className="text-xs text-muted mt-1 leading-4">
        WhatsApp, email, and uploads appear in{' '}
        <Text className="font-semibold text-text">Incoming POs</Text> (same rows as{' '}
        <Text
          className="font-semibold text-primary"
          onPress={() => router.push('/inventory/inbound-orders' as never)}
        >
          PO inbox
        </Text>
        ). Drag to Open POs to map catalog lines and confirm.
      </Text>
      <View className="mt-2 gap-1.5">
        <Text className="text-xs text-muted leading-4">
          <Text className="font-semibold text-text">Incoming POs: </Text>
          catalog check before the PO is confirmed.
        </Text>
        <Text className="text-xs text-muted leading-4">
          <Text className="font-semibold text-text">Open POs: </Text>
          confirmed orders; expand a card to see line items.
        </Text>
        <Text className="text-xs text-muted leading-4">
          <Text className="font-semibold text-text">Yet to dispatch: </Text>
          packaging / ready; POs auto-move here after 3 idle days in Open.
        </Text>
        <Text className="text-xs text-muted leading-4">
          <Text className="font-semibold text-text">Dispatched: </Text>
          drop here to upload proof, pick a vehicle, and move stock OUT.
        </Text>
      </View>
    </View>
  );
}