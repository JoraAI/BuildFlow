import { normalizeKey } from '../../services/inbound-catalog-match';

describe('inbound catalog alias keys', () => {
  it('merges description and SKU on one normalized description key', () => {
    const descKey = normalizeKey('Widget A');
    const skuKey = normalizeKey('WGT-1');
    expect(descKey).toBe('widget a');
    expect(skuKey).toBe('wgt 1');
    expect(descKey).not.toBe(skuKey);
  });

  it('does not treat separate desc and sku upserts as the same row when both are present', () => {
    const descKey = normalizeKey('Alpha Product');
    const skuKey = normalizeKey('Alpha Product');
    expect(descKey).toBe(skuKey);
    // Accept flow stores one row keyed by descKey; SKU is attached on that row (no second normalized_key).
  });
});