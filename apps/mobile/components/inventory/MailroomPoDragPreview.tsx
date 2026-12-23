import React from 'react';
import { View, Text, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomIncomingRow, MailroomPoCard } from '@/services/inbound-orders.queries';
import { poLabelFromCard } from '@/components/inventory/PoMailroomPoCard';
import { mailroomGlassSurface } from '@/components/inventory/mailroom-glass-surface';

type Props = {
  card: MailroomPoCard;
  x: number;
  y: number;
  fixedOnWeb?: boolean;
};

const poGlassChipShadow = {
  width: 208,
  shadowColor: '#0f172a',
  shadowOpacity: 0.18,
  shadowRadius: 18,
  shadowOffset: { width: 0, height: 6 },
} as const;

/** Frosted glass PO chip (used under drag preview and drop flight animation). */
export function MailroomPoGlassChip({ card }: { card: MailroomPoCard }) {
  const poLabel = poLabelFromCard(card);
  const lineCount = card.lineCount ?? card.lines.length;
  return (
    <View
      pointerEvents="none"
      className="rounded-2xl px-3 py-2.5 flex-row items-center gap-2"
      style={[mailroomGlassSurface('firm'), poGlassChipShadow]}
    >
      <View
        className="w-9 h-9 rounded-xl items-center justify-center"
        style={{ backgroundColor: 'rgba(224, 242, 254, 0.85)', borderWidth: 1, borderColor: 'rgba(186, 230, 253, 0.9)' }}
      >
        <Ionicons name="document-text-outline" size={18} color="#0369a1" />
      </View>
      <View className="flex-1 min-w-0">
        <Text className="text-[9px] font-semibold tracking-wide text-slate-500">
          PURCHASE ORDER · {lineCount} LINE{lineCount === 1 ? '' : 'S'}
        </Text>
        <Text className="text-[12px] font-bold text-slate-900" numberOfLines={1}>
          {poLabel}
        </Text>
        <Text className="text-[9px] text-slate-600" numberOfLines={1}>
          {card.customerName}
        </Text>
      </View>
    </View>
  );
}

function titleForIncoming(row: MailroomIncomingRow): string {
  if (row.externalPoNumber?.trim()) return `PO ${row.externalPoNumber.trim()}`;
  if (row.subject?.trim()) return row.subject.trim();
  if (row.customerName?.trim()) return row.customerName.trim();
  return row.fromPhone || row.fromAddress || 'Customer PO';
}

/** Glass chip for an incoming (inbox) PO during mobile drag. */
export function MailroomIncomingDragPreview({
  row,
  x,
  y,
  fixedOnWeb = true,
}: {
  row: MailroomIncomingRow;
  x: number;
  y: number;
  fixedOnWeb?: boolean;
}) {
  const title = titleForIncoming(row);
  return (
    <View
      pointerEvents="none"
      style={[
        fixedOnWeb && Platform.OS === 'web'
          ? ({ position: 'fixed', zIndex: 10002, left: x - 104, top: y - 38 } as object)
          : { position: 'absolute', zIndex: 10002, elevation: 32, left: x - 104, top: y - 38 },
      ]}
    >
      <View
        pointerEvents="none"
        className="rounded-2xl px-3 py-2.5 flex-row items-center gap-2"
        style={[mailroomGlassSurface('firm'), poGlassChipShadow]}
      >
        <View
          className="w-9 h-9 rounded-xl items-center justify-center"
          style={{ backgroundColor: 'rgba(254, 243, 199, 0.9)', borderWidth: 1, borderColor: 'rgba(253, 230, 138, 0.95)' }}
        >
          <Ionicons name="mail-unread-outline" size={18} color="#b45309" />
        </View>
        <View className="flex-1 min-w-0">
          <Text className="text-[9px] font-semibold tracking-wide text-slate-500">INCOMING PO</Text>
          <Text className="text-[12px] font-bold text-slate-900" numberOfLines={1}>
            {title}
          </Text>
        </View>
      </View>
    </View>
  );
}

/** Compact PO card that follows the finger during mobile mailroom drag. */
export function MailroomPoDragPreview({ card, x, y, fixedOnWeb = true }: Props) {
  return (
    <View
      pointerEvents="none"
      style={[
        fixedOnWeb && Platform.OS === 'web'
          ? ({ position: 'fixed', zIndex: 10002, left: x - 104, top: y - 38 } as object)
          : { position: 'absolute', zIndex: 10002, elevation: 32, left: x - 104, top: y - 38 },
      ]}
    >
      <MailroomPoGlassChip card={card} />
    </View>
  );
}