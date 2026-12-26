import React, { useState } from 'react';
import { View, Text, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Card, Input, BusyOverlay, useBusy, toast } from '@/components/ui';
import {
  useFleetVehicles,
  useCreateFleetVehicle,
  useUpdateFleetVehicle,
  type FleetVehicle,
} from '@/services/fleet.queries';
import { inventoryPageListPadding } from '@/components/inventory/InventoryScreenList';
import { useViewport } from '@/hooks/useViewport';

export default function FleetScreen() {
  const router = useRouter();
  const { isPhone } = useViewport();
  const { busy, run } = useBusy();
  const fleet = useFleetVehicles(false);
  const createFleet = useCreateFleetVehicle();
  const updateFleet = useUpdateFleetVehicle();
  const [plate, setPlate] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [driver, setDriver] = useState('');
  const [ownership, setOwnership] = useState<'OWN' | 'HIRED_STANDING'>('OWN');
  const [transporter, setTransporter] = useState('');

  const addVehicle = () => {
    if (!plate.trim()) {
      toast.error('Enter registration / plate number');
      return;
    }
    void run(async () => {
      await createFleet.mutateAsync({
        registrationNumber: plate.trim(),
        displayName: displayName.trim() || undefined,
        ownership,
        defaultDriverName: driver.trim() || null,
        transporterName: ownership === 'HIRED_STANDING' ? transporter.trim() || null : null,
      });
      toast.success('Fleet vehicle added');
      setPlate('');
      setDisplayName('');
      setDriver('');
      setTransporter('');
    });
  };

  return (
    <ScrollView
      className="flex-1 bg-surface"
      contentContainerStyle={{ paddingBottom: inventoryPageListPadding() }}
    >
      <BusyOverlay visible={busy} />
      <View className="px-4 pt-4 pb-3 flex-row items-start justify-between gap-2">
        <View className="flex-1 min-w-0">
          <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>Fleet</Text>
          <Text className="text-sm text-muted mt-0.5">
            Own lorries and standing hired vehicles. Default driver is a hint — set the actual driver on each ride
            when you plan dispatch.
          </Text>
        </View>
        {isPhone ? (
          <Button label="Back" variant="ghost" size="sm" onPress={() => router.back()} />
        ) : null}
      </View>
      <Card className="mx-4 p-4 mb-3">
        <Text className="text-sm font-semibold text-text mb-2">Add vehicle</Text>
        <Input label="Plate / registration" value={plate} onChangeText={setPlate} placeholder="TN XX AA 1234" />
        <Input label="Display name (optional)" value={displayName} onChangeText={setDisplayName} />
        <Input label="Default driver" value={driver} onChangeText={setDriver} />
        <View className="flex-row gap-2 my-2">
          <Button
            label="Own Vehicle"
            size="sm"
            variant={ownership === 'OWN' ? 'accent' : 'secondary'}
            onPress={() => setOwnership('OWN')}
          />
          <Button
            label="Standing hire"
            size="sm"
            variant={ownership === 'HIRED_STANDING' ? 'accent' : 'secondary'}
            onPress={() => setOwnership('HIRED_STANDING')}
          />
        </View>
        {ownership === 'HIRED_STANDING' ? (
          <Input label="Transporter" value={transporter} onChangeText={setTransporter} />
        ) : null}
        <Button label="Save to fleet" variant="accent" disabled={busy} onPress={() => void addVehicle()} />
      </Card>
      {(fleet.data ?? []).map((v: FleetVehicle) => (
        <Card key={v.id} className="mx-4 p-4 mb-2">
          <Text className="text-sm font-bold text-text">{v.registrationNumber}</Text>
          <Text className="text-xs text-muted">
            {v.ownership === 'OWN' ? 'Own Vehicle' : 'Standing hire'}
            {v.displayName ? ` · ${v.displayName}` : ''}
          </Text>
          {v.defaultDriverName ? <Text className="text-[11px] text-muted">Driver {v.defaultDriverName}</Text> : null}
          <View className="mt-2">
          <Button
            label={v.isActive ? 'Deactivate' : 'Activate'}
            size="sm"
            variant="secondary"
            onPress={() =>
              void run(async () => {
                await updateFleet.mutateAsync({ id: v.id, isActive: !v.isActive });
              })
            }
          />
          </View>
        </Card>
      ))}
    </ScrollView>
  );
}