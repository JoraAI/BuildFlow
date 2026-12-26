import {
  mergePromotionCacheCustomerUpserts,
  type PromotionAliasCache,
} from '../../services/inbound-catalog-alias.service';

function emptyCache(): PromotionAliasCache {
  return {
    customerActive: [
      {
        id: 'existing-1',
        customerId: 'c1',
        normalizedKey: 'old key',
        displayDescription: 'Old',
        resourceId: 'r-old',
        usageCount: 1,
        skuKey: null,
        customerProductCode: null,
        specSnapshot: null,
      },
    ],
    companyByNormalizedKey: new Map(),
    companySkuOwnerByKey: new Map(),
  };
}

describe('mergePromotionCacheCustomerUpserts', () => {
  it('replaces an existing customer row by id with latest fields', () => {
    const cache = emptyCache();
    mergePromotionCacheCustomerUpserts(cache, [
      {
        id: 'existing-1',
        customerId: 'c1',
        normalizedKey: 'new key',
        displayDescription: 'New',
        resourceId: 'r-new',
        usageCount: 5,
        skuKey: null,
        customerProductCode: null,
        specSnapshot: { grade: '53' },
      },
    ]);
    expect(cache.customerActive).toHaveLength(1);
    expect(cache.customerActive[0]!.normalizedKey).toBe('new key');
    expect(cache.customerActive[0]!.usageCount).toBe(5);
  });

  it('is idempotent when the same id is merged twice', () => {
    const cache = emptyCache();
    const row = {
      id: 'txn-a',
      customerId: 'c2',
      normalizedKey: 'alpha',
      displayDescription: 'Alpha v1',
      resourceId: 'r1',
      usageCount: 1,
      skuKey: null,
      customerProductCode: null,
      specSnapshot: null,
    };
    mergePromotionCacheCustomerUpserts(cache, [row]);
    mergePromotionCacheCustomerUpserts(cache, [
      { ...row, displayDescription: 'Alpha v2', usageCount: 3 },
    ]);
    expect(cache.customerActive.filter((r) => r.id === 'txn-a')).toHaveLength(1);
    expect(cache.customerActive.find((r) => r.id === 'txn-a')!.displayDescription).toBe('Alpha v2');
  });

  it('appends rows not present in the baseline cache', () => {
    const cache = emptyCache();
    mergePromotionCacheCustomerUpserts(cache, [
      {
        id: 'brand-new',
        customerId: 'c9',
        normalizedKey: 'widget',
        displayDescription: 'Widget',
        resourceId: 'r9',
        usageCount: 0,
        skuKey: 'w1',
        customerProductCode: 'W1',
        specSnapshot: null,
      },
    ]);
    expect(cache.customerActive).toHaveLength(2);
    expect(cache.customerActive.some((r) => r.id === 'brand-new')).toBe(true);
  });
});