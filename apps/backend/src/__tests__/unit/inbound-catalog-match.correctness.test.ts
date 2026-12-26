/**
 * Catalogue matching correctness: full-catalogue top-K, aliases, isolation, prefilter traps.
 */
import {
  buildCatalogMatchIndex,
  emptyInboundAliasLookup,
  fuzzyCandidateIndices,
  matchInboundLinesToCatalog,
  matchLineToCatalogTopK,
  normalizeKey,
  rankCatalogCandidates,
  rankCatalogCandidatesBruteForce,
  scoreMatch,
  type CatalogRow,
} from '../../services/inbound-catalog-match';

function materialRow(partial: Partial<CatalogRow> & Pick<CatalogRow, 'id' | 'name'>): CatalogRow {
  return {
    sku: null,
    itemCode: null,
    barcode: null,
    unit: 'nos',
    rate: 100 as never,
    gstRate: 18 as never,
    ...partial,
  };
}

function syntheticCatalog(size: number, prefix = 'Fixture'): CatalogRow[] {
  const rows: CatalogRow[] = [];
  for (let i = 0; i < size; i++) {
    rows.push(
      materialRow({
        id: `cccccccc-cccc-cccc-cccc-${String(i).padStart(12, '0')}`,
        name: `${prefix} filler item ${i} common pipe`,
        sku: `FX${i}`,
      }),
    );
  }
  return rows;
}

describe('inbound catalog match correctness', () => {
  const bulbA = materialRow({
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    name: 'Philips LED Bulb 9W',
    sku: 'PL9W',
  });
  const bulbB = materialRow({
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    name: 'Philips LED Bulb 12W',
    sku: 'PL12W',
  });

  it('exact SKU, normalized name, and item code paths', () => {
    const cat = [
      bulbA,
      materialRow({
        id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
        name: 'Anchor Switch',
        itemCode: 'ANC6',
      }),
    ];
    const index = buildCatalogMatchIndex(cat);
    expect(matchLineToCatalogTopK({ description: 'x', sku: 'PL9W' }, cat, undefined, null, { index }).matchMethod).toBe(
      'EXACT_SKU',
    );
    expect(
      matchLineToCatalogTopK({ description: 'Philips LED Bulb 9W', sku: null }, cat, undefined, null, { index })
        .matchMethod,
    ).toBe('NORMALIZED_NAME');
    const codeHint = matchLineToCatalogTopK(
      { description: 'switch anc6 wire', sku: null },
      cat,
      undefined,
      null,
      { index },
    );
    expect(codeHint.catalogCandidates.some((c) => c.id === 'dddddddd-dddd-dddd-dddd-dddddddddddd')).toBe(true);
  });

  it('customer alias beats company alias and exact SKU alias', () => {
    const cat = [bulbA, bulbB];
    const lookup = emptyInboundAliasLookup();
    lookup.companyByDescription.set(normalizeKey('LED Bulb'), bulbB.id);
    lookup.customerByDescription.set(normalizeKey('LED Bulb'), bulbA.id);
    const m = matchLineToCatalogTopK(
      { description: 'LED Bulb', sku: null },
      cat,
      lookup,
      'customer-1',
      { index: buildCatalogMatchIndex(cat) },
    );
    expect(m.resourceId).toBe(bulbA.id);
    expect(m.matchMethod).toBe('CUSTOMER_ALIAS');
  });

  it('does not auto-pick ambiguous fuzzy matches', () => {
    const cat = [bulbA, bulbB];
    const m = matchLineToCatalogTopK({ description: 'Philips LED Bulb', sku: null }, cat);
    expect(m.resourceId).toBeNull();
    expect(m.unmatchedReason).toContain('Ambiguous');
  });

  it('does not auto-pick when top fuzzy score below 0.9', () => {
    const cat = [
      materialRow({ id: '11111111-1111-1111-1111-111111111111', name: 'Random Widget Type A', sku: 'RW-A' }),
    ];
    const m = matchLineToCatalogTopK({ description: 'Random Widget', sku: null }, cat);
    expect(m.resourceId).toBeNull();
    expect(m.confidence).toBeLessThan(0.9);
  });

  it('rankCatalogCandidates matches brute-force top-K on large synthetic catalogue', () => {
    for (const size of [1000]) {
      const catalog = syntheticCatalog(size);
      catalog.push(
        materialRow({
          id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
          name: 'Unique target product zyzzyva',
          sku: 'UNIQ99',
        }),
      );
      const index = buildCatalogMatchIndex(catalog);
      const line = { description: 'Unique target product zyzzyva', sku: 'UNIQ99' };
      const brute = rankCatalogCandidatesBruteForce(line, catalog, 8);
      const ranked = rankCatalogCandidates(line, catalog, 8, index);
      expect(ranked.map((c) => c.id)).toEqual(brute.map((c) => c.id));
      expect(ranked[0]?.id).toBe('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
    }
  });

  it('finds best match outside a large token bucket (prefilter trap regression)', () => {
    const catalog = syntheticCatalog(1000);
    const bestIndex = 950;
    catalog[bestIndex] = materialRow({
      id: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
      name: 'Zyzzyva rare connector 40mm',
      sku: 'ZYZZ40',
    });
    const index = buildCatalogMatchIndex(catalog);
    const line = { description: 'Zyzzyva rare connector 40mm', sku: null };
    const bucket = fuzzyCandidateIndices(line, index);
    expect(bucket).not.toBeNull();

    const ranked = rankCatalogCandidates(line, catalog, 8, index);
    const brute = rankCatalogCandidatesBruteForce(line, catalog, 8);
    expect(ranked[0]?.id).toBe('ffffffff-ffff-ffff-ffff-ffffffffffff');
    expect(ranked.map((c) => c.id)).toEqual(brute.map((c) => c.id));

    const auto = matchLineToCatalogTopK(line, catalog, undefined, null, { index });
    expect(auto.resourceId).toBe('ffffffff-ffff-ffff-ffff-ffffffffffff');
    expect(auto.matchMethod).toBe('NORMALIZED_NAME');
  });

  it('best confidence on unmatched uses full catalogue not token subset', () => {
    const catalog = syntheticCatalog(500);
    catalog[499] = materialRow({
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-000000000499',
      name: 'Zyzzyva wire only here',
      sku: 'Z499',
    });
    const index = buildCatalogMatchIndex(catalog);
    const line = { description: 'totally unrelated xyz', sku: null };
    const m = matchLineToCatalogTopK(line, catalog, undefined, null, { index });
    expect(m.matchMethod).toBe('UNMATCHED');
    expect(m.confidence).toBe(scoreMatch(line, catalog[499]!));
  });

  it('company isolation: overlapping names do not cross companies', () => {
    const companyACat = [
      materialRow({ id: 'a0000000-0000-0000-0000-000000000001', name: 'MS Pipe 40mm', sku: 'MS40' }),
    ];
    const companyBCat = [
      materialRow({ id: 'b0000000-0000-0000-0000-000000000001', name: 'MS Pipe 40mm', sku: 'MS40' }),
    ];
    const mA = matchLineToCatalogTopK({ description: 'MS Pipe 40mm', sku: 'MS40' }, companyACat);
    const mB = matchLineToCatalogTopK({ description: 'MS Pipe 40mm', sku: 'MS40' }, companyBCat);
    expect(mA.resourceId).toBe('a0000000-0000-0000-0000-000000000001');
    expect(mB.resourceId).toBe('b0000000-0000-0000-0000-000000000001');
    expect(mA.resourceId).not.toBe(mB.resourceId);
  });

  it('matchInboundLinesToCatalog processes a batch with a shared pre-built index', () => {
    const catalog = [bulbA, bulbB];
    const index = buildCatalogMatchIndex(catalog);
    const lines = [
      { description: 'Philips LED Bulb 9W', sku: 'PL9W' },
      { description: 'Philips LED Bulb', sku: null },
    ];
    const { results, stats } = matchInboundLinesToCatalog(lines, catalog, undefined, null, index);
    expect(results).toHaveLength(2);
    expect(results[0]!.resourceId).toBe(bulbA.id);
    expect(results[1]!.resourceId).toBeNull();
    expect(stats.lineCount).toBe(2);
    expect(stats.catalogRows).toBe(2);
  });
});