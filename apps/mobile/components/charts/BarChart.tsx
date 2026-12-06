/**
 * Lightweight grouped SVG bar chart (income vs expense).
 * Width comes from parent — no fixed desktop assumption.
 */
import React from 'react';
import { View, Text } from 'react-native';
import Svg, { Rect, Line, Text as SvgText } from 'react-native-svg';

export type GroupedBarPoint = {
  label: string;
  a: number;
  b: number;
};

type Props = {
  data: GroupedBarPoint[];
  width: number;
  height?: number;
  colorA?: string;
  colorB?: string;
  labelA?: string;
  labelB?: string;
  yLabelPrefix?: string;
};

function compactAxis(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 100000) return `${Math.round(n / 100000)}L`;
  if (abs >= 1000) return `${Math.round(n / 1000)}k`;
  return String(Math.round(n));
}

export function BarChart({
  data,
  width,
  height = 200,
  colorA = '#16A34A',
  colorB = '#DC2626',
  labelA = 'Income',
  labelB = 'Expense',
  yLabelPrefix = '',
}: Props) {
  if (width <= 0) return null;
  if (data.length === 0) {
    return (
      <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
        <Text className="text-sm text-muted">No data for this range</Text>
      </View>
    );
  }

  const padLeft = 40;
  const padRight = 10;
  const padTop = 12;
  const padBottom = 36;
  const plotW = Math.max(1, width - padLeft - padRight);
  const plotH = Math.max(1, height - padTop - padBottom);

  const maxY = Math.max(...data.flatMap((d) => [d.a, d.b]), 1);
  const yTicks = 4;
  const groupGap = plotW / data.length;
  const barW = Math.min(18, Math.max(4, groupGap * 0.28));
  const pairGap = 2;

  return (
    <View>
      <Svg width={width} height={height}>
        {Array.from({ length: yTicks + 1 }, (_, i) => {
          const v = (maxY * i) / yTicks;
          const y = padTop + plotH - (v / maxY) * plotH;
          return (
            <React.Fragment key={`y${i}`}>
              <Line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#E2E8F0"
                strokeWidth={1}
              />
              <SvgText x={padLeft - 6} y={y + 3} fontSize={9} fill="#64748B" textAnchor="end">
                {yLabelPrefix}
                {compactAxis(v)}
              </SvgText>
            </React.Fragment>
          );
        })}

        {data.map((d, i) => {
          const cx = padLeft + groupGap * i + groupGap / 2;
          const hA = (d.a / maxY) * plotH;
          const hB = (d.b / maxY) * plotH;
          const xA = cx - barW - pairGap / 2;
          const xB = cx + pairGap / 2;
          const showLabel = data.length <= 8 || i % Math.ceil(data.length / 6) === 0;
          return (
            <React.Fragment key={`g${i}`}>
              <Rect
                x={xA}
                y={padTop + plotH - hA}
                width={barW}
                height={Math.max(0, hA)}
                fill={colorA}
                rx={2}
              />
              <Rect
                x={xB}
                y={padTop + plotH - hB}
                width={barW}
                height={Math.max(0, hB)}
                fill={colorB}
                rx={2}
              />
              {showLabel ? (
                <SvgText
                  x={cx}
                  y={height - 10}
                  fontSize={9}
                  fill="#64748B"
                  textAnchor="middle"
                >
                  {d.label}
                </SvgText>
              ) : null}
            </React.Fragment>
          );
        })}
      </Svg>
      <View className="flex-row items-center justify-center gap-4 mt-1">
        <View className="flex-row items-center gap-1.5">
          <View className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: colorA }} />
          <Text className="text-[11px] text-muted">{labelA}</Text>
        </View>
        <View className="flex-row items-center gap-1.5">
          <View className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: colorB }} />
          <Text className="text-[11px] text-muted">{labelB}</Text>
        </View>
      </View>
    </View>
  );
}
