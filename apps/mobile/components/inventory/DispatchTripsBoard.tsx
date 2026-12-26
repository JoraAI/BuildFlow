import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, Modal, ScrollView, TextInput, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { Badge, Button, EmptyState, LoadingSkeleton, toast, BusyOverlay, useBusy } from '@/components/ui';
import { DateCalendar } from '@/components/ui/DateCalendar';
import { useViewport } from '@/hooks/useViewport';
import {
  useDeliveryRuns,
  useDispatchDeliveryRun,
  useCancelDeliveryRun,
  usePatchDeliveryRunTransport,
  useDeliverDeliveryChallan,
  type DeliveryRun,
} from '@/services/sales.queries';
import { useWarehouses, type Warehouse } from '@/services/warehouse.queries';
import { useFleetVehicles, type FleetVehicle } from '@/services/fleet.queries';
import { todayDateOnly, parseDateOnlyToDate } from '@/utils/date-field';
import { formatDateTimeLabel, parseDateTimeLocalValue, toDateTimeLocalValue } from '@/utils/datetime-field';
import { inventorySalesHref } from '@/utils/navigation-paths';
import { rideDisplayName } from '@/utils/ride-display';
import { errorMessageFromUnknown } from '@/utils/validation-errors';

type LorryDraft = {
  label: string;
  fleetVehicleId?: string;
  driverName: string;
  transportMode: 'OWN' | 'THIRD_PARTY';
  transporterName: string;
  plannedDepartLocal: string;
};

function tripRowSubtitle(trip: DeliveryRun): string {
  const depart = trip.vehicles[0]?.plannedDepartAt;
  const stops = new Set(trip.lines.map((l) => l.customerName)).size;
  const plate = trip.vehicles[0]?.fleetVehicle?.registrationNumber;
  if (plate) return `${plate} · ${stops} stop(s)`;
  if (depart) return `Depart ${formatDateTimeLabel(depart)} · ${stops} stop(s)`;
  return `${trip.lines.length} line(s) · assign lorry to start`;
}

type RideLine = DeliveryRun['lines'][number];

function groupRideLines(lines: RideLine[]) {
  const customers = new Map<
    string,
    Map<string, { salesOrderId: string; soNumber: string; lines: RideLine[] }>
  >();
  for (const line of lines) {
    const customer = line.customerName?.trim() || 'Customer';
    const orderKey = line.salesOrderId;
    let orders = customers.get(customer);
    if (!orders) {
      orders = new Map();
      customers.set(customer, orders);
    }
    const existing = orders.get(orderKey);
    if (existing) existing.lines.push(line);
    else {
      orders.set(orderKey, {
        salesOrderId: orderKey,
        soNumber: line.soNumber?.trim() || 'Sales order',
        lines: [line],
      });
    }
  }
  return [...customers.entries()].map(([customerName, orders]) => ({
    customerName,
    orders: [...orders.values()],
  }));
}

function lorryFromRun(run: DeliveryRun): LorryDraft {
  const v = run.vehicles[0];
  return {
    label: v?.label?.trim() || '',
    fleetVehicleId: v?.fleetVehicleId ?? undefined,
    driverName: v?.driverName?.trim() || '',
    transportMode: v?.transportMode === 'THIRD_PARTY' ? 'THIRD_PARTY' : 'OWN',
    transporterName: v?.transporterName?.trim() || '',
    plannedDepartLocal: v?.plannedDepartAt
      ? toDateTimeLocalValue(new Date(v.plannedDepartAt))
      : toDateTimeLocalValue(new Date()),
  };
}

export function DispatchTripsBoard({
  onOpenDispatch,
  onInvoiceChallan,
}: {
  onOpenDispatch: (opts?: { draftRunId?: string }) => void;
  onInvoiceChallan: (challanId: string) => void;
}) {
  const router = useRouter();
  const { isPhone } = useViewport();
  const today = todayDateOnly();
  const [selected, setSelected] = useState(today);
  const [focusRunId, setFocusRunId] = useState<string | null>(null);
  const [locationId, setLocationId] = useState<string | undefined>();
  const [lorry, setLorry] = useState<LorryDraft>(() => ({
    label: '',
    driverName: '',
    transportMode: 'OWN',
    transporterName: '',
    plannedDepartLocal: toDateTimeLocalValue(new Date()),
  }));
  const [confirmStart, setConfirmStart] = useState<DeliveryRun | null>(null);

  const { busy, run } = useBusy();
  const dispatchRun = useDispatchDeliveryRun();
  const cancelRun = useCancelDeliveryRun();
  const patchTransport = usePatchDeliveryRunTransport();
  const deliverChallan = useDeliverDeliveryChallan();
  const fleetQ = useFleetVehicles(true);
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

  useEffect(() => {
    if (!locationId && defaultWh) setLocationId(defaultWh);
  }, [defaultWh, locationId]);

  useEffect(() => {
    if (!focusRun || focusRun.status !== 'DRAFT') return;
    setLorry(lorryFromRun(focusRun));
  }, [focusRun?.id, focusRun?.status]);

  const applyFleet = (fleetId: string) => {
    const fleet = fleetQ.data?.find((f: FleetVehicle) => f.id === fleetId);
    if (!fleet) return;
    setLorry((prev) => ({
      ...prev,
      fleetVehicleId: fleet.id,
      label: fleet.displayName?.trim() || fleet.registrationNumber,
      driverName: fleet.defaultDriverName ?? prev.driverName,
      transportMode: fleet.ownership === 'HIRED_STANDING' ? 'THIRD_PARTY' : 'OWN',
      transporterName: fleet.transporterName ?? prev.transporterName,
    }));
  };

  const saveTransport = async (runId: string) => {
    await patchTransport.mutateAsync({
      id: runId,
      label: lorry.label.trim() || 'Lorry',
      driverName: lorry.driverName.trim() || null,
      fleetVehicleId: lorry.fleetVehicleId,
      transportMode: lorry.transportMode,
      transporterName: lorry.transporterName.trim() || null,
      plannedDepartAt: parseDateTimeLocalValue(lorry.plannedDepartLocal)?.toISOString(),
    });
  };

  const openStartConfirm = () => {
    if (!focusRun || focusRun.status !== 'DRAFT') return;
    if (!lorry.fleetVehicleId) {
      toast.error('Select a lorry from the fleet row before starting this ride');
      return;
    }
    if (lorry.transportMode === 'THIRD_PARTY' && !lorry.transporterName.trim()) {
      toast.error('Transporter name required for hired transport');
      return;
    }
    const wh = locationId ?? defaultWh;
    if (!wh) {
      toast.error('Select a dispatch warehouse');
      return;
    }
    setConfirmStart(focusRun);
  };

  const executeStartRide = () => {
    const ride = confirmStart;
    if (!ride || busy) return;
    const wh = locationId ?? defaultWh;
    if (!wh) {
      toast.error('Select a dispatch warehouse');
      return;
    }
    void run(async () => {
      try {
        await saveTransport(ride.id);
        await dispatchRun.mutateAsync({ id: ride.id, locationId: wh });
        toast.success(`${rideDisplayName(ride)} started`);
        setConfirmStart(null);
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not start ride'));
      }
    });
  };

  const cancelDraft = (id: string) => {
    void run(async () => {
      try {
        await cancelRun.mutateAsync(id);
        toast.info('Draft ride cancelled');
        if (focusRunId === id) setFocusRunId(null);
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not cancel draft ride'));
      }
    });
  };

  const deliverOne = (challanId: string) => {
    void run(async () => {
      try {
        await deliverChallan.mutateAsync(challanId);
        toast.success('Delivery recorded');
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not record delivery'));
      }
    });
  };

  const deliverAll = (ride: DeliveryRun) => {
    const pending = (ride.challans ?? []).filter((c) => c.status === 'DISPATCHED');
    if (pending.length === 0) {
      toast.info('No challans awaiting delivery');
      return;
    }
    void run(async () => {
      try {
        for (const c of pending) {
          await deliverChallan.mutateAsync(c.id);
        }
        toast.success(`Marked ${pending.length} challan(s) delivered`);
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not deliver all challans'));
      }
    });
  };

  const plannedTrips = dayTrips.filter((t: DeliveryRun) => t.status === 'DRAFT');
  const onRoadTrips = dayTrips.filter((t: DeliveryRun) => t.status === 'DISPATCHED');
  const otherTrips = dayTrips.filter(
    (t: DeliveryRun) => t.status !== 'DRAFT' && t.status !== 'DISPATCHED',
  );

  const warehouseName =
    warehouses?.find((w: Warehouse) => w.id === (locationId ?? defaultWh))?.name ?? 'Default store';

  const renderTripRow = (trip: DeliveryRun) => (
    <Pressable
      key={trip.id}
      onPress={() => setFocusRunId(trip.id)}
      className={`p-3 rounded-xl border mb-2 ${
        focusRun?.id === trip.id ? 'border-primary bg-primary/5' : 'border-border'
      }`}
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm font-semibold text-text">{rideDisplayName(trip)}</Text>
        <Badge
          color={trip.status === 'DRAFT' ? 'warning' : trip.status === 'DISPATCHED' ? 'primary' : 'neutral'}
          label={trip.status}
        />
      </View>
      <Text className="text-[11px] text-muted mt-1">{tripRowSubtitle(trip)}</Text>
      {trip.dispatchedAt ? (
        <Text className="text-[11px] text-muted">Started {formatDateTimeLabel(trip.dispatchedAt)}</Text>
      ) : null}
    </Pressable>
  );

  const lorryBlock =
    focusRun?.status === 'DRAFT' ? (
      <View className="mt-3 pt-3 border-t border-border">
        <Text className="text-xs font-semibold text-text mb-2">Lorry and driver</Text>
        {(fleetQ.data ?? []).length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-2">
            {(fleetQ.data ?? []).map((f: FleetVehicle) => (
              <Pressable
                key={f.id}
                onPress={() => applyFleet(f.id)}
                className={`mr-2 px-2 py-1 rounded-md border ${
                  lorry.fleetVehicleId === f.id ? 'border-primary bg-primary/10' : 'border-border'
                }`}
              >
                <Text className="text-[10px] text-text">{f.registrationNumber}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        <TextInput
          className="border border-border rounded-lg px-2 py-1.5 text-sm text-text mb-2"
          value={lorry.label}
          onChangeText={(t) => setLorry((p) => ({ ...p, label: t }))}
          placeholder="Lorry / plate"
        />
        <View className="flex-row flex-wrap gap-2 mb-2">
          <Pressable
            onPress={() => setLorry((p) => ({ ...p, transportMode: 'OWN', transporterName: '' }))}
            className={`px-2 py-1 rounded-md border ${lorry.transportMode === 'OWN' ? 'border-primary bg-primary/10' : 'border-border'}`}
          >
            <Text className="text-[10px]">Own Vehicle</Text>
          </Pressable>
          <Pressable
            onPress={() => setLorry((p) => ({ ...p, transportMode: 'THIRD_PARTY' }))}
            className={`px-2 py-1 rounded-md border ${lorry.transportMode === 'THIRD_PARTY' ? 'border-primary bg-primary/10' : 'border-border'}`}
          >
            <Text className="text-[10px]">Hired transport</Text>
          </Pressable>
        </View>
        {lorry.transportMode === 'THIRD_PARTY' ? (
          <TextInput
            className="border border-border rounded-lg px-2 py-1.5 text-sm text-text mb-2"
            value={lorry.transporterName}
            onChangeText={(t) => setLorry((p) => ({ ...p, transporterName: t }))}
            placeholder="Transporter name"
          />
        ) : null}
        <TextInput
          className="border border-border rounded-lg px-2 py-1.5 text-sm text-text mb-2"
          value={lorry.driverName}
          onChangeText={(t) => setLorry((p) => ({ ...p, driverName: t }))}
          placeholder="Driver name"
        />
        <Text className="text-[11px] text-muted mb-1">Planned departure</Text>
        {Platform.OS === 'web' ? (
          <input
            type="datetime-local"
            value={lorry.plannedDepartLocal}
            onChange={(e) => setLorry((p) => ({ ...p, plannedDepartLocal: e.target.value }))}
            style={{ borderWidth: 1, borderRadius: 8, padding: 6, width: '100%', marginBottom: 8 }}
          />
        ) : (
          <TextInput
            className="border border-border rounded-lg px-2 py-1.5 text-sm text-text mb-2"
            value={lorry.plannedDepartLocal}
            onChangeText={(t) => setLorry((p) => ({ ...p, plannedDepartLocal: t }))}
          />
        )}
        <Text className="text-xs font-semibold text-muted mb-1 mt-2">Dispatch from warehouse</Text>
        {(warehouses?.length ?? 0) === 0 ? (
          <Text className="text-xs text-muted mb-2">Default store</Text>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-2">
            {warehouses!.map((w: Warehouse) => (
              <Pressable
                key={w.id}
                onPress={() => setLocationId(w.id)}
                className={`mr-2 px-2 py-1 rounded-md border ${
                  (locationId ?? defaultWh) === w.id ? 'border-primary bg-primary/10' : 'border-border'
                }`}
              >
                <Text className="text-xs text-text">{w.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>
    ) : null;

  const detail = focusRun ? (
    <View className="p-3 rounded-xl border border-border bg-card">
      <Text className="text-sm font-bold text-text">{rideDisplayName(focusRun)}</Text>
      <Text className="text-[11px] text-muted">{focusRun.runNumber}</Text>
      <Text className="text-xs text-muted mt-1">{tripRowSubtitle(focusRun)}</Text>
      <Text className="text-[11px] font-semibold text-muted uppercase mt-3 mb-1">On this ride</Text>
      {groupRideLines(focusRun.lines).map((customer) => (
        <View key={customer.customerName} className="mb-2">
          <Text className="text-xs font-semibold text-text">{customer.customerName}</Text>
          {customer.orders.map((order) => (
            <View key={order.salesOrderId} className="mt-1 pl-2">
              <Text className="text-[11px] font-semibold text-muted">{order.soNumber}</Text>
              {order.lines.map((l) => (
                <Text key={l.id} className="text-[11px] text-text">
                  {l.itemName} · {Number(l.quantity)} {l.unit}
                  {l.tentativeDeliveryAt ? ` · reach ${formatDateTimeLabel(l.tentativeDeliveryAt)}` : ''}
                </Text>
              ))}
            </View>
          ))}
        </View>
      ))}
      {lorryBlock}
      {(focusRun.challans ?? []).length > 0 ? (
        <View className="mt-3">
          <View className="flex-row items-center justify-between gap-2 mb-1">
            <Text className="text-[11px] font-semibold text-muted uppercase">Challans</Text>
            {focusRun.status === 'DISPATCHED' &&
            (focusRun.challans ?? []).some((c: NonNullable<DeliveryRun['challans']>[number]) => c.status === 'DISPATCHED') ? (
              <Button
                label="Deliver all"
                size="sm"
                variant="secondary"
                disabled={busy}
                onPress={() => deliverAll(focusRun)}
              />
            ) : null}
          </View>
          {focusRun.challans!.map((c: NonNullable<DeliveryRun['challans']>[number]) => (
            <View key={c.id} className="flex-row flex-wrap items-center gap-2 mb-1">
              <Text className="text-[11px] text-text flex-1">
                {c.dcNumber} · {c.customerName}
                {c.invoice ? ` · ${c.invoice.invoiceNumber}` : ''}
              </Text>
              <Badge label={c.status} color={c.status === 'DELIVERED' ? 'success' : 'warning'} />
              {c.status === 'DISPATCHED' ? (
                <Button label="Deliver" size="sm" variant="accent" disabled={busy} onPress={() => deliverOne(c.id)} />
              ) : null}
              {c.salesOrderId && !c.invoice ? (
                <Button label="Invoice" size="sm" variant="secondary" onPress={() => onInvoiceChallan(c.id)} />
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-2 mt-3">
        {focusRun.status === 'DRAFT' ? (
          <>
            <Button
              label="Start ride"
              size="sm"
              variant="accent"
              disabled={busy}
              loading={busy}
              onPress={openStartConfirm}
            />
            <Button
              label="Add lines"
              size="sm"
              variant="secondary"
              disabled={busy}
              onPress={() => onOpenDispatch({ draftRunId: focusRun.id })}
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

  const tripList = (
    <View className="gap-1">
      {dayTrips.length === 0 ? (
        <Text className="text-xs text-muted px-1">
          No rides planned. Add lines from Ready to ship or New ride, then start the ride here.
        </Text>
      ) : (
        <>
          <Text className="text-[11px] font-bold text-muted uppercase mt-1">Planned rides</Text>
          {plannedTrips.length === 0 ? (
            <Text className="text-xs text-muted px-1 mb-2">No draft rides for this day.</Text>
          ) : (
            plannedTrips.map(renderTripRow)
          )}
          <Text className="text-[11px] font-bold text-muted uppercase mt-2">On the road</Text>
          {onRoadTrips.length === 0 ? (
            <Text className="text-xs text-muted px-1 mb-2">No lorries out right now. Started rides show up here.</Text>
          ) : (
            onRoadTrips.map(renderTripRow)
          )}
          {otherTrips.length > 0 ? (
            <>
              <Text className="text-[11px] font-bold text-muted uppercase mt-2">Closed rides</Text>
              {otherTrips.map(renderTripRow)}
            </>
          ) : null}
        </>
      )}
    </View>
  );

  if (tripsQ.isLoading) {
    return <LoadingSkeleton className="mx-4 h-24 rounded-xl" />;
  }

  return (
    <View className="px-4 pb-3">
      <BusyOverlay visible={busy} />
      <View className="flex-row items-center justify-between gap-2 mb-2">
        <Text className="text-sm font-semibold text-text">Ride board</Text>
        <Button label="Add to ride" size="sm" variant="accent" onPress={() => onOpenDispatch()} />
      </View>
      {!isPhone ? (
        <View className="flex-row gap-4">
          <View className="w-[280px]">
            <DateCalendar value={selected} onSelect={setSelected} fluid />
          </View>
          <View className="flex-1 min-w-0">
            <Text className="text-xs font-semibold text-muted mb-2">Rides on {selected}</Text>
            {tripList}
            <View className="mt-3">{detail}</View>
          </View>
        </View>
      ) : (
        <View>
          <DateCalendar value={selected} onSelect={setSelected} />
          <Text className="text-xs font-semibold text-muted mt-3 mb-2">Rides on {selected}</Text>
          {tripList}
          <View className="mt-3">{detail}</View>
        </View>
      )}
      {tripsQ.isError ? <EmptyState title="Could not load rides" description="Pull to refresh or retry." /> : null}

      <Modal visible={Boolean(confirmStart)} transparent animationType="fade" onRequestClose={() => !busy && setConfirmStart(null)}>
        <View className="flex-1">
          <Pressable
            className="absolute inset-0 bg-black/50"
            onPress={busy ? undefined : () => setConfirmStart(null)}
          />
          <View className="flex-1 items-center justify-center p-4" pointerEvents="box-none">
            <View className="bg-card rounded-2xl w-full max-w-md p-4">
              <Text className="text-lg font-bold text-text">Start this ride?</Text>
              {confirmStart ? (
                <Text className="text-sm text-muted mt-2">
                  {rideDisplayName(confirmStart)} ({confirmStart.runNumber}) · {confirmStart.lines.length} line(s) ·{' '}
                  {new Set(confirmStart.lines.map((l) => l.customerName)).size} customer(s)
                  {'\n'}
                  Lorry: {lorry.label || '—'}
                  {'\n'}
                  Warehouse: {warehouseName}
                  {'\n'}
                  Depart: {formatDateTimeLabel(parseDateTimeLocalValue(lorry.plannedDepartLocal)?.toISOString() ?? null)}
                </Text>
              ) : null}
              <Text className="text-xs text-muted mt-2">
                Stock will leave the warehouse and delivery challans will be created. This cannot be undone from this
                screen.
              </Text>
              <View className="flex-row flex-wrap gap-2 mt-4">
                <Button
                  label="Start ride"
                  variant="accent"
                  size="sm"
                  disabled={busy}
                  loading={busy}
                  onPress={executeStartRide}
                />
                <Button
                  label="Cancel"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onPress={() => setConfirmStart(null)}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}