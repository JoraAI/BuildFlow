/**
 * IM home Income & Expense strip: range presets, period KPIs, bar + donut.
 * Phone stacks; tablet/desktop places charts side-by-side.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, LayoutChangeEvent, type DimensionValue } from 'react-native';
import { LoadingSkeleton } from '@/components/ui';
import { SegmentedTabsInline } from '@/components/inventory/SegmentedTabs';
import { BarChart } from '@/components/charts/BarChart';
import { DonutChart } from '@/components/charts/DonutChart';
import {
  useProfitLossReport,
  useIncomeExpenseSeries,
  type IncomeExpenseBucket,
  type IncomeExpenseSeriesPoint,
} from '@/services/inventory-analytics.queries';
import { useViewport } from '@/hooks/useViewport';
import { formatINR } from '@/utils/format';

type RangePreset = 'today' | 'week' | 'month' | 'year';

const PRESETS: Array<{ value: RangePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

const CATEGORY_LABELS: Record<string, string> = {
  RENT: 'Rent',
  SALARY: 'Salaries & wages',
  UTILITIES: 'Electricity & utilities',
  FUEL: 'Fuel',
  PACKAGING: 'Packaging',
  MAINTENANCE: 'Maintenance',
  MARKETING: 'Marketing',
  TRANSPORT: 'Transport & delivery',
  RAW_MATERIAL: 'Raw materials',
  MISC: 'Misc',
  OTHER: 'Others',
};

/** Match backend analytics "today" (IST calendar day). */
function istTodayISO(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function rangeForPreset(preset: RangePreset): {
  from: string;
  to: string;
  bucket: IncomeExpenseBucket;
  subtitle: string;
} {
  const to = istTodayISO();
  if (preset === 'today') {
    return { from: to, to, bucket: 'day', subtitle: 'Today' };
  }
  if (preset === 'week') {
    return { from: addDaysISO(to, -6), to, bucket: 'day', subtitle: 'Last 7 days' };
  }
  if (preset === 'month') {
    // Month view uses week buckets so the bar chart stays readable on phone.
    const from = `${to.slice(0, 8)}01`;
    return { from, to, bucket: 'week', subtitle: 'This month' };
  }
  const y = Number(to.slice(0, 4));
  return {
    from: `${y}-01-01`,
    to,
    bucket: 'month',
    subtitle: `Year ${y}`,
  };
}

function KpiMini({
  label,
  value,
  tone,
  width,
}: {
  label: string;
  value: string;
  tone?: 'success' | 'danger' | 'primary' | 'warning';
  width: DimensionValue;
}) {
  const toneClass =
    tone === 'success'
      ? 'border-success/30 bg-success/5'
      : tone === 'danger'
        ? 'border-danger/30 bg-danger/5'
        : tone === 'primary'
          ? 'border-primary/30 bg-primary/5'
          : tone === 'warning'
            ? 'border-warning/30 bg-warning/5'
            : 'border-border bg-card';
  const valueClass =
    tone === 'success'
      ? 'text-success'
      : tone === 'danger'
        ? 'text-danger'
        : tone === 'primary'
          ? 'text-primary'
          : 'text-text';
  return (
    <View className={`rounded-2xl border p-3 ${toneClass}`} style={{ width, flexGrow: 1, minWidth: 120 }}>
      <Text className="text-[11px] font-semibold text-muted uppercase" numberOfLines={1}>
        {label}
      </Text>
      <Text className={`text-lg font-bold mt-1 ${valueClass}`} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

export function IncomeExpenseSection() {
  const { isPhone, isDesktop } = useViewport();
  const [preset, setPreset] = useState<RangePreset>('month');
  const range = useMemo(() => rangeForPreset(preset), [preset]);
  const pnl = useProfitLossReport(range.from, range.to, true);
  const series = useIncomeExpenseSeries(range.from, range.to, range.bucket, true);

  const [barWidth, setBarWidth] = useState(0);
  const [donutWidth, setDonutWidth] = useState(0);

  const onBarLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 0 && w !== barWidth) setBarWidth(w);
  };
  const onDonutLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 0 && w !== donutWidth) setDonutWidth(w);
  };

  const kpiWidth = isDesktop ? '23%' : '47%';
  const chartSideBySide = !isPhone;

  const barData = useMemo(
    () =>
      (series.data?.points ?? []).map((p: IncomeExpenseSeriesPoint) => ({
        label: p.label,
        a: p.income,
        b: p.expenses,
      })),
    [series.data?.points],
  );

  const donutData = useMemo(
    () =>
      Object.entries(pnl.data?.expensesByCategory ?? {})
        .map(([key, value]) => ({
          key,
          label: CATEGORY_LABELS[key] ?? key.replace(/_/g, ' '),
          value: Number(value) || 0,
        }))
        .sort((a, b) => b.value - a.value),
    [pnl.data?.expensesByCategory],
  );

  const loading = pnl.isLoading || series.isLoading;

  return (
    <View className="mb-5">
      <View className="flex-row items-center justify-between mb-2 gap-2 flex-wrap">
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-bold text-text">Income & expenses</Text>
          <Text className="text-[11px] text-muted mt-0.5">{range.subtitle}</Text>
        </View>
        <SegmentedTabsInline tabs={PRESETS} value={preset} onChange={setPreset} />
      </View>

      {loading ? (
        <View className="flex-row flex-wrap gap-3 mb-3">
          {[1, 2, 3, 4].map((i) => (
            <View key={i} style={{ width: kpiWidth, flexGrow: 1 }}>
              <LoadingSkeleton className="h-20 rounded-2xl" />
            </View>
          ))}
        </View>
      ) : (
        <View className="flex-row flex-wrap gap-3 mb-3">
          <KpiMini
            width={kpiWidth}
            label="Sales"
            value={formatINR(pnl.data?.sales ?? 0)}
            tone="success"
          />
          <KpiMini
            width={kpiWidth}
            label="Expenses"
            value={formatINR(pnl.data?.expenses ?? 0)}
            tone="danger"
          />
          <KpiMini
            width={kpiWidth}
            label="Net profit"
            value={formatINR(pnl.data?.estimatedProfit ?? 0)}
            tone={(pnl.data?.estimatedProfit ?? 0) >= 0 ? 'primary' : 'danger'}
          />
          <KpiMini
            width={kpiWidth}
            label="Orders"
            value={String(pnl.data?.invoiceCount ?? 0)}
            tone="warning"
          />
        </View>
      )}

      <View className={`gap-3 ${chartSideBySide ? 'flex-row flex-wrap' : ''}`}>
        <View
          className="rounded-2xl border border-border bg-card p-3"
          style={{ width: chartSideBySide ? '48%' : '100%', flexGrow: 1, minWidth: chartSideBySide ? 280 : undefined }}
          onLayout={onBarLayout}
        >
          <Text className="text-xs font-bold text-text mb-2">Income vs expense</Text>
          {loading ? (
            <LoadingSkeleton className="h-48 rounded-xl" />
          ) : (
            <BarChart data={barData} width={Math.max(barWidth - 8, 200)} height={200} />
          )}
        </View>

        <View
          className="rounded-2xl border border-border bg-card p-3"
          style={{ width: chartSideBySide ? '48%' : '100%', flexGrow: 1, minWidth: chartSideBySide ? 260 : undefined }}
          onLayout={onDonutLayout}
        >
          <Text className="text-xs font-bold text-text mb-2">Expense by category</Text>
          {loading ? (
            <LoadingSkeleton className="h-48 rounded-xl" />
          ) : (
            <DonutChart
              data={donutData}
              size={Math.min(168, Math.max(140, Math.floor((donutWidth || 200) * 0.45)))}
            />
          )}
        </View>
      </View>
    </View>
  );
}
