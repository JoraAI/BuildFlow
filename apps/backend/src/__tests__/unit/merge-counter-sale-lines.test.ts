import { mergeCounterSaleLines } from '../../lib/merge-counter-sale-lines';

describe('mergeCounterSaleLines', () => {
  const base = (id: string) => (id === 'a' ? 'kg' : 'nos');

  it('merges same resource and unit by summing qty and averaging price', () => {
    const out = mergeCounterSaleLines(
      [
        { resourceId: 'a', quantity: 2, unit: 'kg', unitPrice: 10 },
        { resourceId: 'a', quantity: 3, unit: 'kg', unitPrice: 12 },
      ],
      base,
    );
    expect(out).toHaveLength(1);
    expect(out[0].quantity).toBe(5);
    expect(out[0].unitPrice).toBe(11.2);
  });

  it('keeps different units as separate lines', () => {
    const out = mergeCounterSaleLines(
      [
        { resourceId: 'a', quantity: 1, unit: 'bag', unitPrice: 400 },
        { resourceId: 'a', quantity: 2, unit: 'kg', unitPrice: 9 },
      ],
      base,
    );
    expect(out).toHaveLength(2);
  });
});