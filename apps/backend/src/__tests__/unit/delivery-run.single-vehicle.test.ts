import { createDeliveryRunSchema } from '@buildflow/shared';

describe('delivery run single lorry per ride', () => {
  const baseLine = {
    salesOrderLineId: '00000000-0000-4000-8000-000000000001',
    quantity: 1,
    vehicleCode: 'V1',
  };

  const baseVehicle = {
    code: 'V1',
    label: 'Truck 1',
  };

  it('accepts exactly one vehicle and matching line codes', () => {
    const parsed = createDeliveryRunSchema.safeParse({
      rideName: 'Morning Vijayawada',
      vehicles: [baseVehicle],
      lines: [baseLine],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects multiple vehicles', () => {
    const parsed = createDeliveryRunSchema.safeParse({
      rideName: 'Ride A',
      vehicles: [baseVehicle, { code: 'V2', label: 'Truck 2' }],
      lines: [baseLine],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects line vehicle codes that do not match the ride lorry', () => {
    const parsed = createDeliveryRunSchema.safeParse({
      rideName: 'Ride B',
      vehicles: [baseVehicle],
      lines: [{ ...baseLine, vehicleCode: 'V2' }],
    });
    expect(parsed.success).toBe(false);
  });
});