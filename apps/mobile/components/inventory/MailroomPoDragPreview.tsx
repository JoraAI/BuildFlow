import React from 'react';
import { View, Text, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomPoCard } from '@/services/inbound-orders.queries';
import { poLabelFromCard } from '@/components/inventory/PoMailroomPoCard';

type Props = {
  card: MailroomPoCard;
  x: number;
  y: number;
  fixedOnWeb?: boolean;
};

/** Compact PO card that follows the finger during mobile mailroom drag. */
export function MailroomPoDragPreview({ card, x, y, fixedOnWeb = true }: Props) {
  const poLabel = poLabelFromCard(card);
  const lineCount = card.lineCount ?? card.lines.length;
  return (
    <View
      pointerEvents="none"
      className="rounded-xl border border-slate-200 bg-white px-3 py-2 flex-row items-center gap-2"
      style={[
        fixedOnWeb && Platform.OS === 'web'
          ? ({ position: 'fixed', zIndex: 10002, left: x - 104, top: y - 38 } as object)
          : { position: 'absolute', zIndex: 10002, elevation: 32, left: x - 104, top: y - 38 },
        {
          width: 208,
          shadowColor: '#0f172a',
          shadowOpacity: 0.2,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 4 },
        },
      ]}
    >
      <View className="w-8 h-8 rounded-lg bg-sky-50 items-center justify-center border border-sky-100">
        <Ionicons name="document-text-outline" size={18} color="#0369a1" />
      </View>
      <View className="flex-1 min-w-0">
        <Text className="text-[9px] font-semibold tracking-wide text-slate-500">
          PURCHASE ORDER · {lineCount} LINE{lineCount === 1 ? '' : 'S'}
        </Text>
        <Text className="text-[12px] font-bold text-slate-900" numberOfLines={1}>
          {poLabel}
        </Text>
        <Text className="text-[9px] text-slate-500" numberOfLines={1}>
          {card.customerName}
        </Text>
      </View>
    </View>
  );
}