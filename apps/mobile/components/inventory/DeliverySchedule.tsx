/**
 * Sales > Schedule: calendar of orders to be delivered + the selected day's
 * orders with full item lists and delivery actions.
 *
 * Tablet/desktop: calendar on the left, day orders on the right.
 * Phone: calendar on top, orders stacked below (+ quick chips).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, Modal, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Badge, Button, EmptyState, LoadingSkeleton, toast } from '@/components/ui';
import { DateCalendar, type DateMarker } from '@/components/ui/DateCalendar';
import { inventoryPageListPadding } from '@/components/inventory/InventoryScreenList';
import {
  useScheduledOrders,
  useUpcomingDeliveries,
  useFulfillScheduledOrder,
  useRescheduleSalesOrder,
  useSalesOrderAction,
  type ScheduledOrder,
} from '@/services/sales.queries';
import { useViewport } from '@/hooks/useViewport';
import { confirmAsync } from '@/utils/confirm';
import { formatINR } from '@/utils/format';
import { toDateOnly } from '@/utils/date-calendar';
import { parseDateOnlyToDate, todayDateOnly } from '@/utils/date-field';
import { inventoryInvoiceDetailHref, inventorySalesHref } from '@/utils/navigation-paths';
import { INVENTORY_ACCENT } from '@/components/navigation/InventoryTabBar';
import { SegmentedTrack } from '@/components/inventory/SegmentedTabs';

type Mode = 'day' | 'week' | 'overdue';

function addDays(dateOnly: string, days: number): string {
  const d = parseDateOnlyToDate(dateOnly);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthRange(year: number, monthIndex: number): { from: string; to: string } {
  const last = new Date(year, monthIndex + 1, 0).getDate();
  return { from: toDateOnly(year, monthIndex, 1), to: toDateOnly(year, monthIndex, last) };
}

function longDayLabel(dateOnly: string): string {
  return parseDateOnlyToDate(dateOnly).toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function relativeDayLabel(dateOnly: string, today: string): string | null {
  if (dateOnly === today) return 'Today';
  if (dateOnly === addDays(today, 1)) return 'Tomorrow';
  if (dateOnly < today) {
    const diff = Math.round(
      (parseDateOnlyToDate(today).getTime() - parseDateOnlyToDate(dateOnly).getTime()) / 86_400_000,
    );
    return `${diff} day${diff === 1 ? '' : 's'} overdue`;
  }
  return null;
}

function statusBadge(o: ScheduledOrder): { label: string; color: 'danger' | 'warning' | 'success' | 'neutral' } {
  if (o.status === 'CONFIRMED') return o.isOverdue ? { label: 'Overdue', color: 'danger' } : { label: 'To deliver', color: 'warning' };
  if (o.status === 'DELIVERED') return { label: 'Delivered', color: 'success' };
  if (o.status === 'INVOICED') return { label: 'Delivered · invoiced', color: 'success' };
  return { label: o.status, color: 'neutral' };
}

export function DeliveryScheduleView({
  leadingChrome,
  focusDate,
}: {
  /** Page title + tabs; rendered inside the scroll so phones get one vertical scroll. */
  leadingChrome?: React.ReactNode;
  /** Deep-link: YYYY-MM-DD to preselect. */
  focusDate?: string | null;
}) {
  const router = useRouter();
  const { isPhone } = useViewport();
  const wide = !isPhone;

  const today = todayDateOnly();
  const initial = focusDate && /^\d{4}-\d{2}-\d{2}$/.test(focusDate) ? focusDate : today;
  const [selected, setSelected] = useState(initial);
  const [mode, setMode] = useState<Mode>('day');
  const [view, setView] = useState(() => {
    const [y, m] = initial.split('-').map(Number);
    return { year: y!, monthIndex: m! - 1 };
  });

  // Deep-link from checkout: jump to the scheduled day.
  useEffect(() => {
    if (focusDate && /^\d{4}-\d{2}-\d{2}$/.test(focusDate)) {
      setSelected(focusDate);
      setMode('day');
      // Also move the calendar to that month so the day (and its orders) load.
      const [y, m] = focusDate.split('-').map(Number);
      setView((prev) =>
        prev.year === y && prev.monthIndex === m! - 1 ? prev : { year: y!, monthIndex: m! - 1 },
      );
    }
  }, [focusDate]);

  const range = useMemo(() => monthRange(view.year, view.monthIndex), [view]);
  const monthQ = useScheduledOrders(range.from, range.to);
  const upcomingQ = useUpcomingDeliveries(100);

  const onMonthChange = useCallback((year: number, monthIndex: number) => {
    setView((prev) => (prev.year === year && prev.monthIndex === monthIndex ? prev : { year, monthIndex }));
  }, []);

  const markers = useMemo(() => {
    const byDate = new Map<string, { pending: number; done: number }>();
    for (const o of monthQ.data?.orders ?? []) {
      if (!o.expectedDelivery) continue;
      const cur = byDate.get(o.expectedDelivery) ?? { pending: 0, done: 0 };
      if (o.status === 'CONFIRMED') cur.pending += 1;
      else cur.done += 1;
      byDate.set(o.expectedDelivery, cur);
    }
    const out: Record<string, DateMarker> = {};
    for (const [date, c] of byDate) {
      out[date] =
        c.pending > 0
          ? { count: c.pending, tone: date < today ? 'danger' : 'primary' }
          : { count: c.done, tone: 'success' };
    }
    return out;
  }, [monthQ.data?.orders, today]);

  const upcoming = upcomingQ.data;
  const orders = useMemo<ScheduledOrder[]>(() => {
    if (mode === 'day') return (monthQ.data?.orders ?? []).filter((o: ScheduledOrder) => o.expectedDelivery === selected);
    const all = upcoming?.orders ?? [];
    if (mode === 'overdue') return all.filter((o: ScheduledOrder) => o.isOverdue);
    const end = addDays(today, 6);
    return all.filter((o: ScheduledOrder) => o.expectedDelivery != null && o.expectedDelivery >= today && o.expectedDelivery <= end);
  }, [mode, monthQ.data?.orders, selected, upcoming?.orders, today]);

  const groups = useMemo(() => {
    const map = new Map<string, ScheduledOrder[]>();
    for (const o of orders) {
      const key = o.expectedDelivery ?? 'none';
      map.set(key, [...(map.get(key) ?? []), o]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [orders]);

  const loading = mode === 'day' ? monthQ.isLoading : upcomingQ.isLoading;
  const totalValue = orders.reduce((s, o) => s + (o.invoice?.total ?? o.total), 0);
  const totalBalance = orders.reduce(
    (s, o) => s + (o.status === 'CONFIRMED' ? (o.invoice?.balance ?? o.total) : 0),
    0,
  );

  // ── actions ──────────────────────────────────────────────────────────
  const fulfill = useFulfillScheduledOrder();
  const reschedule = useRescheduleSalesOrder();
  const soAction = useSalesOrderAction();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rescheduleFor, setRescheduleFor] = useState<ScheduledOrder | null>(null);
  // Cancel-with-advance dialog: was the advance handed back to the customer?
  const [cancelFor, setCancelFor] = useState<ScheduledOrder | null>(null);
  const [advanceRefunded, setAdvanceRefunded] = useState(false);
  const [refundMethod, setRefundMethod] = useState<'CASH' | 'UPI' | 'BANK'>('CASH');
  const [newDate, setNewDate] = useState(today);

  const openInvoice = (o: ScheduledOrder) => {
    if (!o.invoice) return;
    router.push(
      inventoryInvoiceDetailHref(
        o.invoice.id,
        inventorySalesHref({ tab: 'schedule', focus: o.expectedDelivery }),
      ) as never,
    );
  };

  const onDeliver = async (o: ScheduledOrder) => {
    const ok = await confirmAsync(
      'Deliver & invoice',
      `Mark ${o.soNumber} for ${o.customerName} as delivered? Stock will be deducted now.${
        o.invoice && o.invoice.balance > 0 ? ` Balance to collect: ${formatINR(o.invoice.balance)}.` : ''
      }`,
    );
    if (!ok) return;
    setBusyId(o.id);
    try {
      await fulfill.mutateAsync({ id: o.id });
      toast.success(`${o.soNumber} delivered · stock moved out`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not deliver this order');
    } finally {
      setBusyId(null);
    }
  };

  const onCancel = async (o: ScheduledOrder) => {
    // An advance was taken: ask whether it was refunded (cancel is allowed either way).
    if (o.invoice && o.invoice.paidAmount > 0) {
      setAdvanceRefunded(false);
      setRefundMethod('CASH');
      setCancelFor(o);
      return;
    }
    const ok = await confirmAsync(
      'Cancel order',
      `Cancel ${o.soNumber} for ${o.customerName}? Its draft invoice will be removed.`,
    );
    if (!ok) return;
    setBusyId(o.id);
    try {
      await soAction.mutateAsync({ id: o.id, action: 'cancel' });
      toast.success(`${o.soNumber} cancelled`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not cancel this order');
    } finally {
      setBusyId(null);
    }
  };

  const onConfirmCancelWithAdvance = async () => {
    if (!cancelFor) return;
    const o = cancelFor;
    setBusyId(o.id);
    try {
      await soAction.mutateAsync({
        id: o.id,
        action: 'cancel',
        advanceRefunded,
        ...(advanceRefunded ? { refundMethod } : {}),
      });
      toast.success(
        advanceRefunded
          ? `${o.soNumber} cancelled · refund of ${formatINR(o.invoice?.paidAmount ?? 0)} recorded`
          : `${o.soNumber} cancelled · advance kept`,
      );
      setCancelFor(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not cancel this order');
    } finally {
      setBusyId(null);
    }
  };

  const onSaveReschedule = async () => {
    if (!rescheduleFor) return;
    setBusyId(rescheduleFor.id);
    try {
      await reschedule.mutateAsync({ id: rescheduleFor.id, deliveryDate: newDate });
      toast.success(`${rescheduleFor.soNumber} moved to ${longDayLabel(newDate)}`);
      setSelected(newDate);
      setMode('day');
      setRescheduleFor(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not reschedule');
    } finally {
      setBusyId(null);
    }
  };

  // ── pieces ───────────────────────────────────────────────────────────
  const chips: Array<{ key: Mode; label: string; count?: number; tone?: 'danger' }> = [
    { key: 'day', label: 'Today' },
    { key: 'week', label: 'Next 7 days' },
    { key: 'overdue', label: 'Overdue', count: upcoming?.overdueCount ?? 0, tone: 'danger' },
  ];

  const chipRow = (
    <View className="flex-row flex-wrap gap-2 mb-3">
      {chips.map((c) => {
        const active = c.key === 'day' ? mode === 'day' && selected === today : mode === c.key;
        return (
          <Pressable
            key={c.key}
            accessibilityRole="button"
            onPress={() => {
              if (c.key === 'day') setSelected(today);
              setMode(c.key);
            }}
            className={`flex-row items-center gap-1.5 px-3 py-1.5 rounded-full border ${
              active ? 'bg-primary border-primary' : 'bg-card border-border'
            }`}
          >
            <Text className={`text-xs font-semibold ${active ? 'text-white' : 'text-text'}`}>{c.label}</Text>
            {c.count != null && c.count > 0 ? (
              <View className={`min-w-[18px] h-[18px] px-1 rounded-full items-center justify-center ${c.tone === 'danger' ? 'bg-danger' : 'bg-primary'}`}>
                <Text className="text-[10px] font-bold text-white">{c.count}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );

  const calendarPanel = (
    <View>
      <DateCalendar
        fluid
        value={selected}
        markers={markers}
        onMonthChange={onMonthChange}
        onSelect={(d) => {
          setSelected(d);
          setMode('day');
        }}
      />
      <View className="flex-row flex-wrap gap-x-4 gap-y-1 mt-2 px-1">
        {[
          { c: 'bg-primary', l: 'To deliver' },
          { c: 'bg-danger', l: 'Overdue' },
          { c: 'bg-success', l: 'Delivered' },
        ].map((x) => (
          <View key={x.l} className="flex-row items-center gap-1.5">
            <View className={`w-2.5 h-2.5 rounded-full ${x.c}`} />
            <Text className="text-[11px] text-muted">{x.l}</Text>
          </View>
        ))}
      </View>
    </View>
  );

  const headerTitle =
    mode === 'day' ? longDayLabel(selected) : mode === 'week' ? 'Next 7 days' : 'Overdue deliveries';
  const headerRel = mode === 'day' ? relativeDayLabel(selected, today) : null;

  const ordersPanel = (
    <View className="flex-1 min-w-0">
      <View className="mb-3">
        <View className="flex-row items-center flex-wrap gap-2">
          <Text className="text-base font-bold text-text">{headerTitle}</Text>
          {headerRel ? (
            <Badge label={headerRel} color={headerRel.includes('overdue') ? 'danger' : 'primary'} />
          ) : null}
        </View>
        <Text className="text-xs text-muted mt-0.5">
          {orders.length} order{orders.length === 1 ? '' : 's'}
          {orders.length > 0 ? ` · ${formatINR(totalValue)} total` : ''}
          {totalBalance > 0 ? ` · ${formatINR(totalBalance)} to collect on delivery` : ''}
        </Text>
      </View>

      {loading ? (
        <View className="gap-3">
          {[1, 2].map((i) => (
            <LoadingSkeleton key={i} className="h-40 rounded-2xl" />
          ))}
        </View>
      ) : orders.length === 0 ? (
        <EmptyState
          title={
            mode === 'day'
              ? 'No deliveries on this date'
              : mode === 'overdue'
                ? 'Nothing overdue'
                : 'No deliveries in the next 7 days'
          }
          description={
            mode === 'day'
              ? 'Pick another date on the calendar, or schedule an order from checkout using "Delivery will be later".'
              : 'You are all caught up.'
          }
        />
      ) : (
        groups.map(([date, rows]) => (
          <View key={date} className="mb-2">
            {mode !== 'day' ? (
              <View className="flex-row items-center justify-between mb-2 mt-1">
                <Text className="text-xs font-bold text-text">
                  {date === 'none' ? 'No date' : longDayLabel(date)}
                  {date !== 'none' && relativeDayLabel(date, today) ? ` · ${relativeDayLabel(date, today)}` : ''}
                </Text>
                <Text className="text-[11px] text-muted">
                  {rows.length} order{rows.length === 1 ? '' : 's'}
                </Text>
              </View>
            ) : null}
            {rows.map((o) => (
              <ScheduledOrderCard
                key={o.id}
                order={o}
                wide={wide}
                busy={busyId === o.id}
                onDeliver={() => void onDeliver(o)}
                onReschedule={() => {
                  setNewDate(o.expectedDelivery && o.expectedDelivery >= today ? o.expectedDelivery : today);
                  setRescheduleFor(o);
                }}
                onCancel={() => void onCancel(o)}
                onOpenInvoice={() => openInvoice(o)}
              />
            ))}
          </View>
        ))
      )}
    </View>
  );

  return (
    <ScrollView
      className="flex-1"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingBottom: inventoryPageListPadding(), flexGrow: 1 }}
    >
      {leadingChrome}
      <View className="px-4 pt-1">
        {chipRow}
        {wide ? (
          <View className="flex-row gap-4 items-start">
            <View style={{ width: 340, flexShrink: 0 }}>{calendarPanel}</View>
            {ordersPanel}
          </View>
        ) : (
          <View className="gap-4">
            {calendarPanel}
            {ordersPanel}
          </View>
        )}
      </View>

      <Modal
        visible={!!cancelFor}
        transparent
        animationType="fade"
        onRequestClose={() => setCancelFor(null)}
      >
        <View className="flex-1 bg-black/40 items-center justify-center p-4">
          <Pressable className="absolute inset-0" onPress={() => setCancelFor(null)} />
          <View className="bg-card rounded-2xl p-4 w-full max-w-[380px]">
            <Text className="text-base font-bold text-text">Cancel {cancelFor?.soNumber}</Text>
            <Text className="text-xs text-muted mt-0.5">{cancelFor?.customerName}</Text>
            <Text className="text-sm text-text mt-3">
              An advance of {formatINR(cancelFor?.invoice?.paidAmount ?? 0)} was collected on this order.
            </Text>

            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: advanceRefunded }}
              onPress={() => setAdvanceRefunded((v) => !v)}
              className="flex-row items-center gap-2 mt-3"
            >
              <View
                className={`w-5 h-5 rounded border items-center justify-center ${
                  advanceRefunded ? 'bg-accent border-accent' : 'border-border'
                }`}
              >
                {advanceRefunded ? <Text className="text-white text-xs font-bold">✓</Text> : null}
              </View>
              <Text className="text-sm font-semibold text-text flex-1">
                I have refunded {formatINR(cancelFor?.invoice?.paidAmount ?? 0)} to the customer
              </Text>
            </Pressable>

            {advanceRefunded ? (
              <View className="mt-3">
                <Text className="text-xs text-muted mb-1">Refunded via</Text>
                <SegmentedTrack
                  tabs={[
                    { value: 'CASH' as const, label: 'Cash' },
                    { value: 'UPI' as const, label: 'UPI' },
                    { value: 'BANK' as const, label: 'Bank' },
                  ]}
                  value={refundMethod}
                  onChange={setRefundMethod}
                />
                <Text className="text-[11px] text-muted mt-2">
                  The refund is recorded as money out in the cash book.
                </Text>
              </View>
            ) : (
              <Text className="text-[11px] text-muted mt-2">
                Leave unchecked if the advance is non-refundable: it stays with you as income. You can still cancel.
              </Text>
            )}

            <View className="flex-row gap-2 mt-4">
              <View className="flex-1">
                <Button label="Keep order" variant="secondary" fullWidth onPress={() => setCancelFor(null)} />
              </View>
              <View className="flex-1">
                <Button
                  label="Cancel order"
                  variant="danger"
                  fullWidth
                  loading={soAction.isPending}
                  disabled={soAction.isPending}
                  onPress={() => void onConfirmCancelWithAdvance()}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!rescheduleFor}
        transparent
        animationType="fade"
        onRequestClose={() => setRescheduleFor(null)}
      >
        <View className="flex-1 bg-black/40 items-center justify-center p-4">
          <Pressable className="absolute inset-0" onPress={() => setRescheduleFor(null)} />
          <View className="bg-card rounded-2xl p-4 w-full max-w-[360px]">
            <Text className="text-base font-bold text-text">Reschedule delivery</Text>
            <Text className="text-xs text-muted mt-0.5 mb-3">
              {rescheduleFor?.soNumber} · {rescheduleFor?.customerName}
            </Text>
            <DateCalendar fluid value={newDate} minimumDate={today} onSelect={setNewDate} />
            <Text className="text-xs text-muted mt-2">New date: {longDayLabel(newDate)}</Text>
            <View className="flex-row gap-2 mt-4">
              <View className="flex-1">
                <Button label="Cancel" variant="secondary" fullWidth onPress={() => setRescheduleFor(null)} />
              </View>
              <View className="flex-1">
                <Button
                  label="Move order"
                  variant="accent"
                  fullWidth
                  loading={reschedule.isPending}
                  disabled={reschedule.isPending || newDate === rescheduleFor?.expectedDelivery}
                  onPress={() => void onSaveReschedule()}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

function ScheduledOrderCard({
  order: o,
  wide,
  busy,
  onDeliver,
  onReschedule,
  onCancel,
  onOpenInvoice,
}: {
  order: ScheduledOrder;
  wide: boolean;
  busy: boolean;
  onDeliver: () => void;
  onReschedule: () => void;
  onCancel: () => void;
  onOpenInvoice: () => void;
}) {
  const [open, setOpen] = useState(true);
  const badge = statusBadge(o);
  const pending = o.status === 'CONFIRMED';
  const total = o.invoice?.total ?? o.total;
  const paid = o.invoice?.paidAmount ?? 0;
  const balance = o.invoice?.balance ?? total;

  return (
    <View
      className={`rounded-2xl border bg-card p-3 mb-3 ${o.isOverdue ? 'border-danger/60' : 'border-border'}`}
    >
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1 min-w-0">
          <View className="flex-row items-center flex-wrap gap-2">
            <Text className="text-sm font-bold text-text">{o.soNumber}</Text>
            <Badge label={badge.label} color={badge.color} />
          </View>
          <Text className="text-sm text-text mt-1" numberOfLines={1}>
            {o.customerName}
          </Text>
          {o.customerPhone ? (
            <Pressable onPress={() => void Linking.openURL(`tel:${o.customerPhone}`)} hitSlop={6} className="flex-row items-center gap-1 mt-0.5">
              <Ionicons name="call-outline" size={12} color={INVENTORY_ACCENT} />
              <Text className="text-xs text-primary">{o.customerPhone}</Text>
            </Pressable>
          ) : null}
          {o.customerAddress ? (
            <View className="flex-row items-start gap-1 mt-0.5">
              <Ionicons name="location-outline" size={12} color="#64748B" />
              <Text className="text-xs text-muted flex-1" numberOfLines={2}>
                {o.customerAddress}
              </Text>
            </View>
          ) : null}
        </View>
        <View className="items-end">
          <Text className="text-base font-bold text-text">{formatINR(total)}</Text>
          {o.invoice ? (
            <Text className="text-[11px] text-muted">
              {o.invoice.invoiceNumber} · {o.invoice.taxMode === 'NON_GST' ? 'Non-GST' : 'GST'}
            </Text>
          ) : null}
        </View>
      </View>

      <View className="flex-row flex-wrap gap-2 mt-3">
        <View className="rounded-lg bg-surface px-2.5 py-1.5">
          <Text className="text-[10px] text-muted uppercase">Advance paid</Text>
          <Text className="text-xs font-bold text-success">{formatINR(paid)}</Text>
        </View>
        <View className="rounded-lg bg-surface px-2.5 py-1.5">
          <Text className="text-[10px] text-muted uppercase">{pending ? 'Balance on delivery' : 'Balance'}</Text>
          <Text className={`text-xs font-bold ${balance > 0 ? 'text-danger' : 'text-text'}`}>{formatINR(balance)}</Text>
        </View>
        <View className="rounded-lg bg-surface px-2.5 py-1.5">
          <Text className="text-[10px] text-muted uppercase">Items</Text>
          <Text className="text-xs font-bold text-text">{o.lines.length}</Text>
        </View>
      </View>

      <Pressable
        onPress={() => setOpen((v) => !v)}
        hitSlop={8}
        accessibilityRole="button"
        className="flex-row items-center gap-1 mt-3 mb-1"
      >
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color="#1E3A5F" />
        <Text className="text-[11px] font-semibold text-primary">
          {open ? 'Hide' : 'Show'} items ({o.lines.length})
        </Text>
      </Pressable>

      {open ? (
        <View className="rounded-xl border border-border overflow-hidden">
          {wide ? (
            <View className="flex-row bg-surface px-3 py-1.5">
              <Text className="flex-[2.4] text-[10px] font-bold text-muted uppercase">Item</Text>
              <Text className="flex-1 text-[10px] font-bold text-muted uppercase text-right">Qty</Text>
              <Text className="flex-1 text-[10px] font-bold text-muted uppercase text-right">Rate</Text>
              <Text className="flex-1 text-[10px] font-bold text-muted uppercase text-right">Amount</Text>
            </View>
          ) : null}
          {o.lines.map((l, idx) => (
            <View
              key={l.id}
              className={`px-3 py-2 ${idx < o.lines.length - 1 ? 'border-b border-border/50' : ''} ${
                wide ? 'flex-row items-center' : ''
              }`}
            >
              {wide ? (
                <>
                  <Text className="flex-[2.4] text-xs text-text" numberOfLines={2}>
                    {l.itemName}
                  </Text>
                  <Text className="flex-1 text-xs text-text text-right">
                    {l.quantity} {l.unit}
                  </Text>
                  <Text className="flex-1 text-xs text-muted text-right">{formatINR(l.rate)}</Text>
                  <Text className="flex-1 text-xs font-semibold text-text text-right">{formatINR(l.amount)}</Text>
                </>
              ) : (
                <>
                  <Text className="text-xs text-text font-medium">{l.itemName}</Text>
                  <View className="flex-row justify-between mt-0.5">
                    <Text className="text-[11px] text-muted">
                      {l.quantity} {l.unit} × {formatINR(l.rate)}
                    </Text>
                    <Text className="text-xs font-semibold text-text">{formatINR(l.amount)}</Text>
                  </View>
                </>
              )}
            </View>
          ))}
        </View>
      ) : null}

      {o.notes && o.notes.replace('SCHEDULED_SALE', '').replace(/^[\s·]+/, '') ? (
        <Text className="text-[11px] text-muted mt-2">
          Note: {o.notes.replace('SCHEDULED_SALE', '').replace(/^[\s·]+/, '')}
        </Text>
      ) : null}

      <View className="flex-row flex-wrap gap-2 mt-3">
        {pending ? (
          <>
            <Button label="Deliver & invoice" size="sm" variant="accent" loading={busy} disabled={busy} onPress={onDeliver} />
            <Button label="Reschedule" size="sm" variant="secondary" disabled={busy} onPress={onReschedule} />
          </>
        ) : null}
        {o.invoice ? (
          <Button label="Open invoice" size="sm" variant="secondary" disabled={busy} onPress={onOpenInvoice} />
        ) : null}
        {pending ? <Button label="Cancel order" size="sm" variant="ghost" disabled={busy} onPress={onCancel} /> : null}
      </View>
    </View>
  );
}
