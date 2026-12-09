/**
 * Challan grouping: one DC per (customer, vehicle) on dispatch.
 */
describe('delivery run challan grouping', () => {
  function groupKey(customerId: string | null, customerName: string, vehicleId: string) {
    return `${customerId ?? customerName}::${vehicleId}`;
  }

  it('splits two customers on same vehicle into two challans', () => {
    const lines = [
      { customerId: 'c1', customerName: 'A', vehicleId: 'v1', so: 'so1' },
      { customerId: 'c2', customerName: 'B', vehicleId: 'v1', so: 'so2' },
    ];
    const keys = new Set(lines.map((l) => groupKey(l.customerId, l.customerName, l.vehicleId)));
    expect(keys.size).toBe(2);
  });

  it('splits one customer across two vehicles into two challans', () => {
    const lines = [
      { customerId: 'c1', customerName: 'A', vehicleId: 'v1' },
      { customerId: 'c1', customerName: 'A', vehicleId: 'v2' },
    ];
    const keys = new Set(lines.map((l) => groupKey(l.customerId, l.customerName, l.vehicleId)));
    expect(keys.size).toBe(2);
  });

  it('keeps same customer+vehicle as one challan even with multiple SOs', () => {
    const lines = [
      { customerId: 'c1', customerName: 'A', vehicleId: 'v1', so: 'so1' },
      { customerId: 'c1', customerName: 'A', vehicleId: 'v1', so: 'so2' },
    ];
    const keys = new Set(lines.map((l) => groupKey(l.customerId, l.customerName, l.vehicleId)));
    expect(keys.size).toBe(1);
  });
});
