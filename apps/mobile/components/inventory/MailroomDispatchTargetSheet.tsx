/**
 * Native: pick draft ride before opening Add to ride sheet (mailroom).
 */
import React from 'react';
import { View, Text, Modal, Pressable, ScrollView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/components/ui';
import type { MailroomPoCard, MailroomStagingRide } from '@/services/inbound-orders.queries';
import { rideDisplayName } from '@/utils/ride-display';

export type MailroomDispatchTarget = 'new' | { draftRunId: string; label: string };

type Props = {
  visible: boolean;
  card: MailroomPoCard | null;
  lineLabel?: string | null;
  stagingRides: MailroomStagingRide[];
  onClose: () => void;
  onPick: (target: MailroomDispatchTarget) => void;
};

export function MailroomDispatchTargetSheet({
  visible,
  card,
  lineLabel,
  stagingRides,
  onClose,
  onPick,
}: Props) {
  const poLabel = card?.externalPoNumber ? `PO ${card.externalPoNumber}` : card?.soNumber ?? 'PO';

  return (
    <Modal
      visible={visible}
      transparent
      animationType={Platform.OS === 'ios' ? 'slide' : 'fade'}
      onRequestClose={onClose}
    >
      <Pressable className="flex-1 bg-black/40 justify-end" onPress={onClose}>
        <Pressable
          className="bg-card rounded-t-2xl max-h-[85%] pt-4 pb-6"
          onPress={(e) => e.stopPropagation()}
        >
          <View className="px-4 pb-3 border-b border-border">
            <Text className="text-lg font-bold text-text">Plan dispatch</Text>
            <Text className="text-xs text-muted mt-1">
              {poLabel} · {card?.customerName ?? ''}
              {lineLabel ? ` · ${lineLabel}` : ''}
            </Text>
            <Text className="text-[11px] text-muted mt-2">
              Choose where this should go. You can adjust quantities on the next screen.
            </Text>
          </View>
          <ScrollView className="px-4 pt-3" contentContainerStyle={{ paddingBottom: 16 }}>
            <Pressable
              onPress={() => onPick('new')}
              className="p-4 rounded-xl border-2 border-dashed border-primary/50 bg-primary/5 mb-3 active:opacity-90"
            >
              <View className="flex-row items-center gap-3">
                <View className="w-10 h-10 rounded-full bg-primary/20 items-center justify-center">
                  <Ionicons name="add-outline" size={22} color="#ea580c" />
                </View>
                <View className="flex-1">
                  <Text className="text-sm font-semibold text-text">New ride</Text>
                  <Text className="text-[11px] text-muted mt-0.5">Name the ride and set departure</Text>
                </View>
              </View>
            </Pressable>
            {stagingRides.length > 0 ? (
              <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">
                Existing drafts
              </Text>
            ) : null}
            {stagingRides.map((ride) => {
              const label = rideDisplayName({
                rideName: ride.rideName,
                runNumber: ride.runNumber,
              });
              return (
                <Pressable
                  key={ride.draftRunId}
                  onPress={() => onPick({ draftRunId: ride.draftRunId, label })}
                  className="p-4 rounded-xl border border-border bg-card mb-2 active:opacity-90"
                >
                  <Text className="text-sm font-semibold text-text">{label}</Text>
                  <Text className="text-[11px] text-muted mt-0.5">
                    {ride.runDate} · {ride.lines.length} line{ride.lines.length === 1 ? '' : 's'} staged
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View className="px-4 pt-2">
            <Button label="Cancel" variant="secondary" onPress={onClose} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}