/**
 * Catalog matching helpers for inbound customer POs (pure scoring via service patterns).
 */
describe('inbound order catalog match scoring', () => {
  function normalizeKey(v: string): string {
    return v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function scoreMatch(
    line: { description: string; sku?: string | null },
    r: { name: string; sku: string | null; itemCode: string | null; barcode: string | null },
  ): number {
    const desc = normalizeKey(line.description);
    const sku = normalizeKey(line.sku ?? '');
    const name = normalizeKey(r.name);
    const codes = [r.sku, r.itemCode, r.barcode].filter(Boolean).map((c) => normalizeKey(String(c)));
    if (sku && codes.includes(sku)) return 1;
    if (desc && name === desc) return 0.95;
    if (desc && (desc.includes(name) || name.includes(desc)) && name.length >= 3) {
      const overlap = Math.min(desc.length, name.length) / Math.max(desc.length, name.length);
      return 0.55 + 0.35 * overlap;
    }
    return 0;
  }

  it('matches exact SKU', () => {
    expect(
      scoreMatch(
        { description: 'Steel rod', sku: 'SR-12' },
        { name: 'TMT Bar', sku: 'SR-12', itemCode: null, barcode: null },
      ),
    ).toBe(1);
  });

  it('matches exact name', () => {
    expect(
      scoreMatch(
        { description: 'Cement 50kg' },
        { name: 'Cement 50kg', sku: null, itemCode: null, barcode: null },
      ),
    ).toBe(0.95);
  });

  it('rejects weak mismatch', () => {
    expect(
      scoreMatch(
        { description: 'xyz' },
        { name: 'Completely different item', sku: null, itemCode: null, barcode: null },
      ),
    ).toBe(0);
  });
});
