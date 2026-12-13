import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Badge, Button, EmptyState, LoadingSkeleton, toast, BusyOverlay, useBusy } from '@/components/ui';
import { DateCalendar } from '@/components/ui/DateCalendar';
import { useViewport } from '@/hooks/useViewport';
import {
  useDeliveryRuns,
  useDispatchDeliveryRun,
  useCancelDeliveryRun,
  type DeliveryRun,
  type DeliveryRunVehicleRow,
} from '@/services/sales.queries';
import { useWarehouses, type Warehouse } from '@/services/warehouse.queries';
import { todayDateOnly, parseDateOnlyToDate } from '@/utils/date-field';
import { formatDateTimeLabel } from '@/utils/datetime-field';
import { inventorySalesHref } from '@/utils/navigation-paths';

function tripVehicleSummary(run: DeliveryRun): string {
  const labels = run.vehicles.map((v) => v.fleetVehicle?.registrationNumber ?? v.label);
  return labels.join(', ') || '—';
}

function stopCount(run: DeliveryRun): number {
  const customers = new Set(run.lines.map((l) => l.customerName));
  return customers.size;
}

export function DispatchTripsBoard({
  onOpenDispatch,
  onInvoiceChallan,
}: {
  onOpenDispatch: () => void;
  onInvoiceChallan: (challanId: string) => void;
}) {
  const router = useRouter();
  const { isPhone } = useViewport();
  const today = todayDateOnly();
  const [selected, setSelected] = useState(today);
  const [focusRunId, setFocusRunId] = useState<string | null>(null);
  const { busy, run } = useBusy();
  const dispatchRun = useDispatchDeliveryRun();
  const cancelRun = useCancelDeliveryRun();
  const { data: warehouses } = useWarehouses();
  const defaultWh =
    warehouses?.find((w: Warehouse) => w.isDefault)?.id ?? warehouses?.[0]?.id;

  const rangeFrom = useMemo(() => {
    const d = parseDateOnlyToDate(selected);
    d.setUTCDate(d.getUTCDate() - 3);
    return d.toISOString().slice(0, 10);
  }, [selected]);
  const rangeTo = useMemo(() => {
    const d = parseDateOnlyToDate(selected);
    d.setUTCDate(d.getUTCDate() + 3);
    return d.toISOString().slice(0, 10);
  }, [selected]);

  const tripsQ = useDeliveryRuns(rangeFrom, rangeTo);
  const dayTrips = useMemo(() => {
    const list = tripsQ.data ?? [];
    return list.filter((r: DeliveryRun) => r.runDate?.slice(0, 10) === selected);
  }, [tripsQ.data, selected]);

  const focusRun =
    dayTrips.find((r: DeliveryRun) => r.id === focusRunId) ?? dayTrips[0] ?? null;

  const dispatchDraft = (id: string) => {
    void run(async () => {
      await dispatchRun.mutateAsync({ id, locationId: defaultWh });
      toast.success('Trip dispatched');
    });
  };

  const cancelDraft = (id: string) => {
    void run(async () => {
      await cancelRun.mutateAsync(id);
      toast.info('Draft trip cancelled');
      if (focusRunId === id) setFocusRunId(null);
    });
  };

  const plannedTrips = dayTrips.filter((t: DeliveryRun) => t.status === 'DRAFT');
  const onRoadTrips = dayTrips.filter((t: DeliveryRun) => t.status === 'DISPATCHED');
  const otherTrips = dayTrips.filter(
    (t: DeliveryRun) => t.status !== 'DRAFT' && t.status !== 'DISPATCHED',
  );

  const renderTripRow = (trip: DeliveryRun) => (
    <Pressable
      key={trip.id}
      onPress={() => setFocusRunId(trip.id)}
      className={`p-3 rounded-xl border mb-2 ${
        focusRun?.id === trip.id ? 'border-primary bg-primary/5' : 'border-border'
      }`}
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm font-semibold text-text">{trip.runNumber}</Text>
        <Badge
          color={trip.status === 'DRAFT' ? 'warning' : trip.status === 'DISPATCHED' ? 'primary' : 'neutral'}
          label={trip.status}
        />
      </View>
      <Text className="text-[11px] text-muted mt-1">
        {tripVehicleSummary(trip)} · {stopCount(trip)} stop(s)
      </Text>
      {trip.dispatchedAt ? (
        <Text className="text-[11px] text-muted">Dispatched {formatDateTimeLabel(trip.dispatchedAt)}</Text>
      ) : null}
    </Pressable>
  );

  const tripList = (
    <View className="gap-1">
      {dayTrips.length === 0 ? (
        <Text className="text-xs text-muted px-1">
          No Trips planned. Start by dispatching from Ready to ship or save a draft trip.
        </Text>
      ) : (
        <>
          <Text className="text-[11px] font-bold text-muted uppercase mt-1">Planned trips</Text>
          {plannedTrips.length === 0 ? (
            <Text className="text-xs text-muted px-1 mb-2">No draft trips for this day.</Text>
          ) : (
            plannedTrips.map(renderTripRow)
          )}
          <Text className="text-[11px] font-bold text-muted uppercase mt-2">On the road</Text>
          {onRoadTrips.length === 0 ? (
            <Text className="text-xs text-muted px-1 mb-2">No lorries out right now. Dispatched Trips show up here.</Text>
          ) : (
            onRoadTrips.map(renderTripRow)
          )}
          {otherTrips.length > 0 ? (
            <>
              <Text className="text-[11px] font-bold text-muted uppercase mt-2">Closed trips</Text>
              {otherTrips.map(renderTripRow)}
            </>
          ) : null}
        </>
      )}
    </View>
  );

  const detail = focusRun ? (
    <View className="p-3 rounded-xl border border-border bg-card">
      <Text className="text-sm font-bold text-text">{focusRun.runNumber}</Text>
      <Text className="text-xs text-muted mt-1">{tripVehicleSummary(focusRun)}</Text>
      {focusRun.vehicles.map((v: DeliveryRunVehicleRow) => (
        <Text key={v.id} className="text-[11px] text-muted mt-1">
          {v.transportMode === 'THIRD_PARTY' ? 'Hired transport' : 'Own lorry'} · {v.label}
          {v.driverName ? ` · ${v.driverName}` : ''}
          {v.plannedDepartAt ? ` · depart ${formatDateTimeLabel(v.plannedDepartAt)}` : ''}
        </Text>
      ))}
      <Text className="text-[11px] font-semibold text-muted uppercase mt-3 mb-1">Lines</Text>
      {focusRun.lines.map((l: DeliveryRun['lines'][number]) => (
        <Text key={l.id} className="text-[11px] text-text">
          {l.customerName} · {l.itemName} · {Number(l.quantity)} {l.unit}
          {l.tentativeDeliveryAt ? ` · reach ${formatDateTimeLabel(l.tentativeDeliveryAt)}` : ''}
        </Text>
      ))}
      {(focusRun.challans ?? []).length > 0 ? (
        <View className="mt-3">
          <Text className="text-[11px] font-semibold text-muted uppercase mb-1">Challans</Text>
          {focusRun.challans!.map((c: NonNullable<DeliveryRun['challans']>[number]) => (
            <View key={c.id} className="flex-row flex-wrap items-center gap-2 mb-1">
              <Text className="text-[11px] text-text flex-1">
                {c.dcNumber} · {c.customerName}
                {c.invoice ? ` · ${c.invoice.invoiceNumber}` : ''}
              </Text>
              {c.salesOrderId && !c.invoice ? (
                <Button label="Invoice" size="sm" variant="accent" onPress={() => onInvoiceChallan(c.id)} />
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-2 mt-3">
        {focusRun.status === 'DRAFT' ? (
          <>
            <Button
              label="Dispatch trip"
              size="sm"
              variant="accent"
              disabled={busy}
              onPress={() => dispatchDraft(focusRun.id)}
            />
            <Button
              label="Cancel draft"
              size="sm"
              variant="secondary"
              disabled={busy}
              onPress={() => cancelDraft(focusRun.id)}
            />
          </>
        ) : null}
        <Button
          label="Challan history"
          size="sm"
          variant="ghost"
          onPress={() => router.push(inventorySalesHref({ tab: 'deliveries' }) as never)}
        />
      </View>
    </View>
  ) : null;

  if (tripsQ.isLoading) {
    return <LoadingSkeleton className="mx-4 h-24 rounded-xl" />;
  }

  return (
    <View className="px-4 pb-3">
      <BusyOverlay visible={busy} />
      <View className="flex-row items-center justify-between gap-2 mb-2">
        <Text className="text-sm font-semibold text-text">Trip board</Text>
        <Button label="New dispatch" size="sm" variant="accent" onPress={onOpenDispatch} />
      </View>
      {!isPhone ? (
        <View className="flex-row gap-4">
          <View className="w-[280px]">
            <DateCalendar value={selected} onSelect={setSelected} fluid />
          </View>
          <View className="flex-1 min-w-0">
            <Text className="text-xs font-semibold text-muted mb-2">Trips on {selected}</Text>
            {tripList}
            <View className="mt-3">{detail}</View>
          </View>
        </View>
      ) : (
        <ScrollView nestedScrollEnabled>
          <DateCalendar value={selected} onSelect={setSelected} />
          <Text className="text-xs font-semibold text-muted mt-3 mb-2">Trips on {selected}</Text>
          {tripList}
          <View className="mt-3">{detail}</View>
        </ScrollView>
      )}
      {tripsQ.isError ? <EmptyState title="Could not load trips" description="Pull to refresh or retry." /> : null}
    </View>
  );
}