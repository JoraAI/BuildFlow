/**
 * Lightweight SVG donut with center total + wrapping legend.
 */
import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { formatINR, formatINRCompact } from '@/utils/format';

export type DonutSlice = {
  key: string;
  label: string;
  value: number;
  color?: string;
};

const PALETTE = [
  '#2563EB',
  '#16A34A',
  '#DC2626',
  '#D97706',
  '#7C3AED',
  '#0891B2',
  '#DB2777',
  '#4B5563',
  '#65A30D',
  '#EA580C',
];

type Props = {
  data: DonutSlice[];
  size?: number;
  strokeWidth?: number;
  centerLabel?: string;
};

const styles = StyleSheet.create({
  centerLabel: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
});

export function DonutChart({ data, size = 160, strokeWidth = 22, centerLabel = 'Expenses' }: Props) {
  const slices = useMemo(
    () =>
      data
        .filter((d) => d.value > 0)
        .map((d, i) => ({
          ...d,
          color: d.color ?? PALETTE[i % PALETTE.length],
        })),
    [data],
  );
  const total = slices.reduce((s, d) => s + d.value, 0);

  if (slices.length === 0 || total <= 0) {
    return (
      <View style={{ minHeight: size }} className="items-center justify-center py-6">
        <Text className="text-sm text-muted">No expenses in this range</Text>
      </View>
    );
  }

  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <View className="items-center">
      <View style={{ width: size, height: size }} className="items-center justify-center">
        <Svg width={size} height={size}>
          <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
            {slices.map((slice) => {
              const len = (slice.value / total) * c;
              const dash = `${len} ${c - len}`;
              const el = (
                <Circle
                  key={slice.key}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  stroke={slice.color}
                  strokeWidth={strokeWidth}
                  fill="none"
                  strokeDasharray={dash}
                  strokeDashoffset={-offset}
                  strokeLinecap="butt"
                />
              );
              offset += len;
              return el;
            })}
          </G>
        </Svg>
        <View style={styles.centerLabel} pointerEvents="none">
          <Text className="text-[10px] text-muted uppercase">{centerLabel}</Text>
          <Text className="text-base font-bold text-text">{formatINRCompact(total)}</Text>
        </View>
      </View>

      <View className="flex-row flex-wrap justify-center gap-x-3 gap-y-1.5 mt-3 px-1">
        {slices.map((s) => {
          const pct = Math.round((s.value / total) * 100);
          return (
            <View key={s.key} className="flex-row items-center gap-1.5 max-w-[48%]">
              <View className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />
              <Text className="text-[11px] text-muted" numberOfLines={1}>
                {s.label} {pct}% · {formatINR(s.value)}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}
