/**
 * Remaining-qty math for delivery runs (partial + draft reservations).
 */
describe('delivery run remaining qty', () => {
  function remaining(ordered: number, delivered: number, reservedOnOtherDrafts: number) {
    return ordered - delivered - reservedOnOtherDrafts;
  }

  it('allows partial first batch', () => {
    expect(remaining(10, 0, 0)).toBe(10);
    expect(remaining(10, 4, 0)).toBe(6);
  });

  it('subtracts other draft run reservations', () => {
    expect(remaining(10, 2, 3)).toBe(5);
  });

  it('blocks over-ship', () => {
    const rem = remaining(10, 7, 2);
    expect(rem).toBe(1);
    expect(5 > rem).toBe(true);
  });
});
