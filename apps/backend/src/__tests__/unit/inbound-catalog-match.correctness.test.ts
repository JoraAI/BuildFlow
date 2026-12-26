/**
 * Catalogue matching correctness: full-catalogue top-K, aliases, isolation, prefilter traps.
 */
import {
  buildCatalogMatchIndex,
  compareCatalogCandidates,
  emptyInboundAliasLookup,
  matchInboundLinesToCatalog,
  matchLineToCatalogTopK,
  normalizeKey,
  normalizeLineForScoring,
  rankCatalogCandidates,
  rankCatalogCandidatesBruteForce,
  scanCatalogScores,
  scoreMatch,
  scoreMatchNormalized,
  installDescriptionAliasRow,
  type CatalogCandidate,
  type CatalogRow,
} from '../../services/inbound-catalog-match';

/** Legacy token prefilter (removed from production in full-catalogue ranking). Tests only. */
const LEGACY_FUZZY_PREFILTER_CAP = 800;
const LEGACY_MIN_TOKEN_LEN = 3;

function legacyCatalogTokensFromKey(key: string): string[] {
  if (!key) return [];
  return key.split(/\s+/).filter((t) => t.length >= LEGACY_MIN_TOKEN_LEN);
}

function buildLegacyTokenToIndices(resources: CatalogRow[]): Map<string, Set<number>> {
  const tokenToIndices = new Map<string, Set<number>>();
  const indexCatalogTokens = (token: string, index: number) => {
    if (token.length < LEGACY_MIN_TOKEN_LEN) return;
    let set = tokenToIndices.get(token);
    if (!set) {
      set = new Set();
      tokenToIndices.set(token, set);
    }
    set.add(index);
  };
  resources.forEach((r, i) => {
    for (const t of legacyCatalogTokensFromKey(normalizeKey(r.name))) {
      indexCatalogTokens(t, i);
    }
    for (const raw of [r.sku, r.itemCode, r.barcode]) {
      if (!raw) continue;
      for (const t of legacyCatalogTokensFromKey(normalizeKey(String(raw)))) {
        indexCatalogTokens(t, i);
      }
    }
  });
  return tokenToIndices;
}

function legacyFuzzyCandidateIndices(
  line: { description: string; sku?: string | null },
  resources: CatalogRow[],
  tokenToIndices: Map<string, Set<number>>,
): number[] | null {
  const indices = new Set<number>();
  const descKey = normalizeKey(line.description);
  const skuKey = normalizeKey(line.sku ?? '');
  for (const t of [...legacyCatalogTokensFromKey(descKey), ...legacyCatalogTokensFromKey(skuKey)]) {
    const bucket = tokenToIndices.get(t);
    if (!bucket) continue;
    for (const i of bucket) {
      indices.add(i);
      if (indices.size >= LEGACY_FUZZY_PREFILTER_CAP) break;
    }
    if (indices.size >= LEGACY_FUZZY_PREFILTER_CAP) break;
  }
  if (indices.size === 0) return null;
  return Array.from(indices);
}

function legacyCappedRankTopK(
  line: { description: string; sku?: string | null },
  resources: CatalogRow[],
  tokenToIndices: Map<string, Set<number>>,
  k = 8,
): CatalogCandidate[] {
  const picked = legacyFuzzyCandidateIndices(line, resources, tokenToIndices);
  const subset =
    picked === null ? resources : picked.map((i) => resources[i]!).filter(Boolean);
  return rankCatalogCandidatesBruteForce(line, subset, k);
}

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
    installDescriptionAliasRow(lookup, 'company', normalizeKey('LED Bulb'), 'LED Bulb', bulbB.id, 'co-led');
    installDescriptionAliasRow(lookup, 'customer', normalizeKey('LED Bulb'), 'LED Bulb', bulbA.id, 'cust-led');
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

  it('full catalogue ranks best item excluded by legacy 800-candidate prefilter', () => {
    const fillerCount = 1200;
    const catalog: CatalogRow[] = [];
    for (let i = 0; i < fillerCount; i++) {
      catalog.push(
        materialRow({
          id: `cccccccc-cccc-cccc-cccc-${String(i).padStart(12, '0')}`,
          name: `alpha beta gamma filler catalog row ${i}`,
          sku: `F${i}`,
        }),
      );
    }
    const targetId = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    catalog.push(
      materialRow({
        id: targetId,
        name: 'Target omega zeta winner',
        sku: 'TOWIN',
      }),
    );
    const tokenToIndices = buildLegacyTokenToIndices(catalog);
    const line = { description: 'alpha beta gamma noise Target omega zeta winner', sku: null };
    const legacyPicked = legacyFuzzyCandidateIndices(line, catalog, tokenToIndices);
    expect(legacyPicked).not.toBeNull();
    expect(legacyPicked!.length).toBe(LEGACY_FUZZY_PREFILTER_CAP);
    expect(legacyPicked!.includes(catalog.length - 1)).toBe(false);

    const legacyRank = legacyCappedRankTopK(line, catalog, tokenToIndices, 8);
    const brute = rankCatalogCandidatesBruteForce(line, catalog, 8);
    expect(legacyRank[0]?.id).not.toBe(targetId);
    expect(brute[0]?.id).toBe(targetId);

    const index = buildCatalogMatchIndex(catalog);
    const ranked = rankCatalogCandidates(line, catalog, 8, index);
    expect(ranked.map((c) => c.id)).toEqual(brute.map((c) => c.id));

    expect(brute[0]?.id).toBe(targetId);

    const exactLine = { description: 'Target omega zeta winner', sku: null };
    const auto = matchLineToCatalogTopK(exactLine, catalog, undefined, null, { index });
    expect(auto.resourceId).toBe(targetId);
    expect(auto.matchMethod).toBe('NORMALIZED_NAME');
  });

  it('normalizeLineForScoring matches per-row scoreMatch', () => {
    const cat = syntheticCatalog(50);
    const line = { description: 'Fixture filler item 12 common pipe', sku: 'FX12' };
    const lineNorm = normalizeLineForScoring(line);
    const index = buildCatalogMatchIndex(cat);
    for (let i = 0; i < cat.length; i++) {
      const viaNorm = scoreMatchNormalized(lineNorm, index.normName[i]!, index.normCodes[i]!);
      expect(viaNorm).toBe(scoreMatch(line, cat[i]!));
    }
  });

  it('scanCatalogScores maxScore equals brute-force maximum', () => {
    const catalog = syntheticCatalog(200);
    const line = { description: 'Fixture filler item 77 common pipe', sku: null };
    const index = buildCatalogMatchIndex(catalog);
    const lineNorm = normalizeLineForScoring(line);
    const { maxScore, topK } = scanCatalogScores(lineNorm, index, 8);
    let bruteMax = 0;
    for (const r of catalog) bruteMax = Math.max(bruteMax, scoreMatch(line, r));
    expect(maxScore).toBe(bruteMax);
    expect(topK).toEqual(rankCatalogCandidatesBruteForce(line, catalog, 8));
  });

  it('bounded top-K matches full sort with deterministic tie-breaking', () => {
    const tiedA = materialRow({
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      name: 'AAAA overlap widget type',
      sku: 'W1',
    });
    const tiedB = materialRow({
      id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      name: 'BBBB overlap widget type',
      sku: 'W2',
    });
    const cat = [tiedA, tiedB, ...syntheticCatalog(20)];
    const line = { description: 'overlap widget type', sku: null };
    const brute = rankCatalogCandidatesBruteForce(line, cat, 8);
    const ranked = rankCatalogCandidates(line, cat, 8, buildCatalogMatchIndex(cat));
    expect(ranked.map((c) => c.id)).toEqual(brute.map((c) => c.id));
    const aScore = scoreMatch(line, tiedA);
    const bScore = scoreMatch(line, tiedB);
    expect(aScore).toBe(bScore);
    expect(compareCatalogCandidates(
      { id: tiedA.id, name: tiedA.name, score: aScore },
      { id: tiedB.id, name: tiedB.name, score: bScore },
    )).toBeLessThan(0);
  });

  it('unicode catalogue names score same as reference path', () => {
    const teluguPipe = materialRow({
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      name: 'పైప్ 40mm MS',
      sku: 'PIPE40',
    });
    const cat = [teluguPipe, ...syntheticCatalog(30)];
    const line = { description: 'పైప్ 40mm MS', sku: 'PIPE40' };
    const index = buildCatalogMatchIndex(cat);
    expect(rankCatalogCandidates(line, cat, 8, index)).toEqual(rankCatalogCandidatesBruteForce(line, cat, 8));
    const m = matchLineToCatalogTopK(line, cat, undefined, null, { index });
    expect(m.resourceId).toBe(teluguPipe.id);
    expect(m.matchMethod).toBe('EXACT_SKU');
  });

  it('alias spec conflict returns low confidence without auto-pick', () => {
    const cat = [
      materialRow({
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        name: 'MS Pipe 40mm 2mm thick',
        sku: 'MS40',
      }),
    ];
    const lookup = emptyInboundAliasLookup();
    const key = normalizeKey('MS Pipe 40mm 3mm thick');
    installDescriptionAliasRow(lookup, 'company', key, 'MS Pipe 40mm 3mm thick', cat[0]!.id, 'alias-thick');
    lookup.aliasSpecById.set('alias-thick', { thicknessMm: 3 });
    const m = matchLineToCatalogTopK(
      { description: 'MS Pipe 40mm 3mm thick', sku: null },
      cat,
      lookup,
      null,
      { index: buildCatalogMatchIndex(cat) },
    );
    expect(m.resourceId).toBeNull();
    expect(m.specConflict).toBe(true);
    expect(m.matchedViaAlias).toBe(true);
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