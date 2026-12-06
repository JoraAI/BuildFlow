/**
 * IM home: orders still to be delivered (overdue first, then upcoming).
 * Renders nothing unless there is at least one pending order.
 */
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { Badge } from '@/components/ui';
import { useUpcomingDeliveries, type ScheduledOrder } from '@/services/sales.queries';
import { useViewport } from '@/hooks/useViewport';
import { formatINR } from '@/utils/format';
import { parseDateOnlyToDate, todayDateOnly } from '@/utils/date-field';
import { inventorySalesHref } from '@/utils/navigation-paths';
import { INVENTORY_ACCENT } from '@/components/navigation/InventoryTabBar';

const MAX_ROWS = 6;

function shortDate(dateOnly: string | null): string {
  if (!dateOnly) return '-';
  return parseDateOnlyToDate(dateOnly).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function itemsSummary(o: ScheduledOrder): string {
  const first = o.lines.slice(0, 2).map((l) => `${l.itemName} ×${l.quantity}`);
  const more = o.lines.length - first.length;
  return first.join(', ') + (more > 0 ? ` +${more} more` : '');
}

function dueBadge(o: ScheduledOrder, today: string): { label: string; color: 'danger' | 'warning' | 'primary' } {
  if (o.isOverdue) return { label: 'Overdue', color: 'danger' };
  if (o.expectedDelivery === today) return { label: 'Today', color: 'warning' };
  return { label: 'Upcoming', color: 'primary' };
}

export function UpcomingDeliveriesSection() {
  const router = useRouter();
  const { isPhone } = useViewport();
  const { data } = useUpcomingDeliveries(MAX_ROWS);

  const orders: ScheduledOrder[] = data?.orders ?? [];
  if (!data || orders.length === 0) return null;

  const today = data.today ?? todayDateOnly();
  const hiddenCount = Math.max(0, data.totalCount - orders.length);
  const open = (o?: ScheduledOrder) =>
    router.push(
      inventorySalesHref({ tab: 'schedule', focus: o?.expectedDelivery ?? undefined }) as never,
    );

  return (
    <View className="mb-5">
      <View className="flex-row items-center justify-between mb-2 gap-2">
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-bold text-text">Upcoming deliveries</Text>
          <Text className="text-[11px] text-muted mt-0.5">
            {data.totalCount} to deliver
            {data.overdueCount > 0 ? ` · ${data.overdueCount} overdue` : ''}
          </Text>
        </View>
        <Pressable onPress={() => open()} accessibilityRole="button" hitSlop={8}>
          <Text style={{ color: INVENTORY_ACCENT }} className="text-xs font-semibold">
            View schedule
          </Text>
        </Pressable>
      </View>

      <View className="rounded-2xl border border-border bg-card overflow-hidden">
        {!isPhone ? (
          <View className="flex-row items-center px-4 py-2 bg-surface border-b border-border">
            <Text className="flex-[1.1] text-[11px] font-bold text-muted uppercase">Delivery</Text>
            <Text className="flex-[1.9] text-[11px] font-bold text-muted uppercase">Customer</Text>
            <Text className="flex-[2.6] text-[11px] font-bold text-muted uppercase">Items</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Total</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Balance</Text>
          </View>
        ) : null}

        {orders.map((o, idx) => {
          const badge = dueBadge(o, today);
          const total = o.invoice?.total ?? o.total;
          const balance = o.invoice?.balance ?? total;
          const border = idx < orders.length - 1 ? 'border-b border-border/60' : '';
          return isPhone ? (
            <Pressable
              key={o.id}
              onPress={() => open(o)}
              accessibilityRole="button"
              className={`px-3 py-3 active:bg-surface ${border}`}
            >
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-row items-center gap-2 flex-1 min-w-0">
                  <Text className="text-sm font-bold text-text">{shortDate(o.expectedDelivery)}</Text>
                  <Badge label={badge.label} color={badge.color} />
                </View>
                <Text className="text-sm font-bold text-text">{formatINR(total)}</Text>
              </View>
              <Text className="text-xs text-text mt-1" numberOfLines={1}>
                {o.soNumber} · {o.customerName}
              </Text>
              <Text className="text-[11px] text-muted mt-0.5" numberOfLines={2}>
                {itemsSummary(o)}
              </Text>
              {balance > 0 ? (
                <Text className="text-[11px] text-danger mt-0.5">Balance {formatINR(balance)}</Text>
              ) : (
                <Text className="text-[11px] text-success mt-0.5">Fully paid</Text>
              )}
            </Pressable>
          ) : (
            <Pressable
              key={o.id}
              onPress={() => open(o)}
              accessibilityRole="button"
              className={`flex-row items-center px-4 py-3 active:bg-surface ${border}`}
            >
              <View className="flex-[1.1] pr-2">
                <Text className="text-sm font-semibold text-text">{shortDate(o.expectedDelivery)}</Text>
                <View className="flex-row mt-0.5">
                  <Badge label={badge.label} color={badge.color} />
                </View>
              </View>
              <View className="flex-[1.9] pr-2 min-w-0">
                <Text className="text-sm text-text" numberOfLines={1}>
                  {o.customerName}
                </Text>
                <Text className="text-[11px] text-muted" numberOfLines={1}>
                  {o.soNumber}
                </Text>
              </View>
              <Text className="flex-[2.6] pr-2 text-xs text-muted" numberOfLines={2}>
                {itemsSummary(o)}
              </Text>
              <Text className="flex-1 text-sm font-semibold text-text text-right">{formatINR(total)}</Text>
              <Text
                className={`flex-1 text-sm font-semibold text-right ${balance > 0 ? 'text-danger' : 'text-success'}`}
              >
                {formatINR(balance)}
              </Text>
            </Pressable>
          );
        })}

        {hiddenCount > 0 ? (
          <Pressable
            onPress={() => open()}
            className="px-4 py-2.5 border-t border-border/60 bg-surface active:opacity-80"
          >
            <Text className="text-xs font-semibold text-center" style={{ color: INVENTORY_ACCENT }}>
              +{hiddenCount} more scheduled
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
