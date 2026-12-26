/**
 * Alias matching safety: specifications, fuzzy ambiguity, learning policy.
 */
import type { InboundOrderLine } from '@buildflow/shared';
import {
  appendDescriptionAliasVariant,
  collectDescriptionAliasCandidates,
  emptyInboundAliasLookup,
  matchLineToCatalogTopK,
  normalizeKey,
  resolveAliasResourceId,
  buildCatalogMatchIndex,
  installDescriptionAliasRow,
  registerDescriptionAliasRowProbe,
  setDescriptionAliasVariant,
  type CatalogRow,
} from '../../services/inbound-catalog-match';
import {
  filterLinesForAliasLearning,
} from '../../services/inbound-catalog-alias.service';
import {
  parseProductSpecs,
  productSpecsConflict,
  productSpecsPairConflict,
} from '../../services/product-spec-parse';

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

describe('product specification safety', () => {
  it('detects grade conflict between incoming PO and stored alias snapshot', () => {
    const stored = parseProductSpecs('TMT Grade 53');
    expect(productSpecsConflict('TMT Grade 43', 'TMT Bar', stored)).toBe(true);
  });

  it('detects schedule conflict between incoming PO and catalogue name', () => {
    expect(productSpecsConflict('MS Pipe Sch 40', 'MS Pipe Sch 80 40mm')).toBe(true);
  });

  it('detects diameter conflict between line and catalogue', () => {
    expect(productSpecsConflict('MS Pipe 50mm', 'MS Pipe 40mm')).toBe(true);
  });

  it('allows compatible specs', () => {
    expect(productSpecsConflict('MS Pipe 40mm', 'MS Pipe 40mm')).toBe(false);
  });

  it('does not treat missing thickness on one side as conflict', () => {
    expect(productSpecsConflict('MS Pipe 40mm', 'MS Pipe 40mm 2mm thick')).toBe(false);
  });

  it('never lets stored snapshot mask incompatible incoming grade', () => {
    const stored = { grade: '53' } as const;
    const lineSpec = parseProductSpecs('Grade 43');
    expect(productSpecsPairConflict(lineSpec, stored)).toBe(true);
    expect(productSpecsConflict('Grade 43', 'TMT Bar', stored)).toBe(true);
  });
});

describe('fuzzy alias ambiguity', () => {
  it('resolves a single fuzzy candidate', () => {
    const lookup = emptyInboundAliasLookup();
    const key = normalizeKey('MS Pipe Heavy 40mm');
    installDescriptionAliasRow(lookup, 'company', key, 'MS Pipe Heavy 40mm', 'pipe-a', 'a1');
    lookup.aliasSpecById.set('a1', null);
    const hit = resolveAliasResourceId({ description: 'MS PIPE 40 MM', sku: null }, lookup);
    expect(hit.resourceId).toBe('pipe-a');
    expect(hit.ambiguous).toBeFalsy();
  });

  it('marks ambiguous when fuzzy candidates map to different resources', () => {
    const lookup = emptyInboundAliasLookup();
    const a = normalizeKey('MS Pipe 40mm heavy');
    const b = normalizeKey('MS Pipe 40mm light');
    installDescriptionAliasRow(lookup, 'company', a, a, 'res-a', 'id-a');
    installDescriptionAliasRow(lookup, 'company', b, b, 'res-b', 'id-b');
    const descKey = normalizeKey('MS Pipe 40mm');
    const candidates = collectDescriptionAliasCandidates(
      lookup.companyByDescription,
      lookup.companyDescriptionProbes,
      descKey,
      'MS Pipe 40mm',
    );
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    const hit = resolveAliasResourceId({ description: 'MS Pipe 40mm', sku: null }, lookup);
    expect(hit.resourceId).toBeNull();
    expect(hit.ambiguous).toBe(true);
  });

  it('blocks company fallback when customer aliases are ambiguous', () => {
    const catalog = [
      materialRow({ id: 'c1', name: 'Cat' }),
      materialRow({ id: 'c2', name: 'Company cat' }),
    ];
    const lookup = emptyInboundAliasLookup();
    const k1 = normalizeKey('MS Pipe 40mm heavy');
    const k2 = normalizeKey('MS Pipe 40mm light');
    installDescriptionAliasRow(lookup, 'customer', k1, k1, 'r1', 'k1');
    installDescriptionAliasRow(lookup, 'customer', k2, k2, 'r2', 'k2');
    installDescriptionAliasRow(
      lookup,
      'company',
      normalizeKey('MS Pipe 40mm'),
      'MS Pipe 40mm',
      'c2',
      'co',
    );
    const m = matchLineToCatalogTopK(
      { description: 'MS Pipe 40mm', sku: null },
      catalog,
      lookup,
      'cust-1',
      { index: buildCatalogMatchIndex(catalog) },
    );
    expect(m.resourceId).toBeNull();
    expect(m.unmatchedReason).toMatch(/Ambiguous customer alias/i);
  });

  it('blocks fuzzy alias when specifications conflict with master', () => {
    const pipe40 = materialRow({ id: 'p40', name: 'MS Pipe 40mm Grade 53' });
    const lookup = emptyInboundAliasLookup();
    const lineDesc = 'MS Pipe 40mm Grade 43';
    const key = normalizeKey(lineDesc);
    installDescriptionAliasRow(lookup, 'company', key, lineDesc, 'p40', 'co-spec');
    lookup.aliasSpecById.set('co-spec', parseProductSpecs('MS Pipe 40mm Grade 53'));
    const m = matchLineToCatalogTopK(
      { description: lineDesc, sku: null },
      [pipe40],
      lookup,
      null,
      { index: buildCatalogMatchIndex([pipe40]) },
    );
    expect(m.resourceId).toBeNull();
    expect(m.specConflict).toBe(true);
  });
});

describe('alias learning policy', () => {
  const line = (partial: Partial<InboundOrderLine>): InboundOrderLine => ({
    description: 'Item',
    quantity: 1,
    resourceId: 'r1',
    keep: true,
    ...partial,
  });

  it('ACCEPT learns mappingVerified lines', () => {
    const out = filterLinesForAliasLearning([line({ mappingVerified: true })], 'ACCEPT');
    expect(out).toHaveLength(1);
  });

  it('ACCEPT learns trusted catalogue/alias match methods without mappingVerified', () => {
    const out = filterLinesForAliasLearning(
      [line({ matchMethod: 'CUSTOMER_ALIAS' }), line({ matchMethod: 'FUZZY' })],
      'ACCEPT',
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.matchMethod).toBe('CUSTOMER_ALIAS');
  });

  it('PATCH learns only verified or human-corrected mappings', () => {
    const cat = [materialRow({ id: 'r1', name: 'A' }), materialRow({ id: 'r2', name: 'B' })];
    const lookup = emptyInboundAliasLookup();
    const out = filterLinesForAliasLearning(
      [
        line({ resourceId: 'r2', mappingVerified: false }),
        line({ resourceId: 'r2', mappingVerified: true }),
      ],
      'PATCH',
      { catalogResources: cat, aliasLookup: lookup, customerId: 'c1' },
    );
    expect(out.some((l) => l.mappingVerified)).toBe(true);
  });
});

describe('scoped specification snapshots', () => {
  const pipe = materialRow({ id: 'pipe-40', name: 'MS Pipe 40mm Grade 53' });

  it('uses customer snapshot when customer and company share description wording', () => {
    const lookup = emptyInboundAliasLookup();
    const desc = normalizeKey('MS Pipe 40mm');
    installDescriptionAliasRow(lookup, 'customer', desc, 'MS Pipe 40mm', 'pipe-40', 'cust-alias');
    installDescriptionAliasRow(lookup, 'company', desc, 'MS Pipe 40mm Grade 53', 'pipe-40', 'co-alias');
    lookup.aliasSpecById.set('cust-alias', parseProductSpecs('MS Pipe 40mm Grade 43'));
    lookup.aliasSpecById.set('co-alias', parseProductSpecs('MS Pipe 40mm Grade 53'));

    const index = buildCatalogMatchIndex([pipe]);
    const customerMatch = matchLineToCatalogTopK(
      { description: 'MS Pipe 40mm', sku: null },
      [pipe],
      lookup,
      'customer-1',
      { index },
    );
    expect(customerMatch.resourceId).toBeNull();
    expect(customerMatch.specConflict).toBe(true);

    const companyMatch = matchLineToCatalogTopK(
      { description: 'MS Pipe 40mm', sku: null },
      [pipe],
      lookup,
      null,
      { index },
    );
    expect(companyMatch.resourceId).toBe('pipe-40');
  });

  it('isolates SKU alias snapshots by alias id across scopes', () => {
    const rowA = materialRow({ id: 'sku-a', name: 'Widget Grade 53', sku: 'W1' });
    const rowB = materialRow({ id: 'sku-b', name: 'Widget Grade 43', sku: 'W1' });
    const lookup = emptyInboundAliasLookup();
    const skuKey = normalizeKey('W1');
    lookup.customerBySku.set(skuKey, 'sku-b');
    lookup.companyBySku.set(skuKey, 'sku-a');
    lookup.aliasIdByKey.set(`customer:sku:${skuKey}`, 'cust-sku');
    lookup.aliasIdByKey.set(`company:sku:${skuKey}`, 'co-sku');
    lookup.aliasSpecById.set('cust-sku', parseProductSpecs('Grade 43'));
    lookup.aliasSpecById.set('co-sku', parseProductSpecs('Grade 53'));

    const customerHit = matchLineToCatalogTopK(
      { description: 'Widget Grade 53', sku: 'W1' },
      [rowA, rowB],
      lookup,
      'cust',
      { index: buildCatalogMatchIndex([rowA, rowB]) },
    );
    expect(customerHit.resourceId).toBeNull();
    expect(customerHit.specConflict).toBe(true);
  });
});

describe('same-resource fuzzy specification validation', () => {
  const pipe = materialRow({ id: 'p40', name: 'MS Pipe Sch 40 40mm' });

  function lookupWithFuzzyAliases(
    keys: string[],
    aliasSpecs: Record<string, ReturnType<typeof parseProductSpecs>>,
  ) {
    const lookup = emptyInboundAliasLookup();
    for (const stored of keys) {
      const k = normalizeKey(stored);
      const id = `id-${k.replace(/\s/g, '-')}`;
      installDescriptionAliasRow(lookup, 'company', k, stored, 'p40', id);
      lookup.aliasSpecById.set(id, aliasSpecs[stored] ?? null);
    }
    return lookup;
  }

  it('blocks when fuzzy aliases on same resource disagree on grade', () => {
    const lookup = lookupWithFuzzyAliases(
      ['MS Pipe Heavy 40mm', 'MS Pipe light 40mm'],
      {
        'MS Pipe Heavy 40mm': parseProductSpecs('Grade 53'),
        'MS Pipe light 40mm': parseProductSpecs('Grade 43'),
      },
    );
    const m = matchLineToCatalogTopK(
      { description: 'MS Pipe 40mm', sku: null },
      [pipe],
      lookup,
      null,
      { index: buildCatalogMatchIndex([pipe]) },
    );
    expect(m.resourceId).toBeNull();
    expect(m.specConflict).toBe(true);
  });

  it('blocks when fuzzy aliases on same resource disagree on schedule', () => {
    const lookup = lookupWithFuzzyAliases(
      ['MS Pipe Heavy 40mm', 'MS Pipe light 40mm'],
      {
        'MS Pipe Heavy 40mm': parseProductSpecs('Sch 40'),
        'MS Pipe light 40mm': parseProductSpecs('Sch 80'),
      },
    );
    const m = matchLineToCatalogTopK(
      { description: 'MS Pipe 40mm', sku: null },
      [pipe],
      lookup,
      null,
      { index: buildCatalogMatchIndex([pipe]) },
    );
    expect(m.resourceId).toBeNull();
    expect(m.specConflict).toBe(true);
  });

  it('allows compatible fuzzy aliases on the same resource', () => {
    const lookup = lookupWithFuzzyAliases(
      ['MS Pipe Heavy 40mm', 'MS PIPE 40 MM'],
      { 'MS Pipe Heavy 40mm': parseProductSpecs('MS Pipe 40mm'), 'MS PIPE 40 MM': null },
    );
    const m = matchLineToCatalogTopK(
      { description: 'MS Pipe 40mm', sku: null },
      [pipe],
      lookup,
      null,
      { index: buildCatalogMatchIndex([pipe]) },
    );
    expect(m.resourceId).toBe('p40');
  });

  it('does not treat incomplete snapshot as proof against a complete peer', () => {
    const lookup = lookupWithFuzzyAliases(
      ['MS Pipe Heavy 40mm Grade 53', 'MS Pipe 40mm light'],
      {
        'MS Pipe Heavy 40mm Grade 53': parseProductSpecs('Grade 53'),
        'MS Pipe 40mm light': {},
      },
    );
    const m = matchLineToCatalogTopK(
      { description: 'MS Pipe 40mm Grade 53', sku: null },
      [pipe],
      lookup,
      null,
      { index: buildCatalogMatchIndex([pipe]) },
    );
    expect(m.resourceId).toBe('p40');
  });
});

describe('shared description variant index', () => {
  const sharedVariant = normalizeKey('MS PIPE 40 MM');

  it('surfaces two aliases on the same variant with different resources as ambiguous', () => {
    const lookup = emptyInboundAliasLookup();
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, {
      resourceId: 'res-a',
      aliasId: 'alias-a',
    });
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, {
      resourceId: 'res-b',
      aliasId: 'alias-b',
    });
    registerDescriptionAliasRowProbe(
      lookup.companyDescriptionProbes,
      sharedVariant,
      'MS PIPE 40 MM',
      'res-a',
      'alias-a',
    );
    registerDescriptionAliasRowProbe(
      lookup.companyDescriptionProbes,
      sharedVariant,
      'MS PIPE 40 MM',
      'res-b',
      'alias-b',
    );
    const candidates = collectDescriptionAliasCandidates(
      lookup.companyByDescription,
      lookup.companyDescriptionProbes,
      sharedVariant,
      'MS PIPE 40 MM',
    );
    expect(candidates).toHaveLength(2);
    const hit = resolveAliasResourceId({ description: 'MS PIPE 40 MM', sku: null }, lookup);
    expect(hit.resourceId).toBeNull();
    expect(hit.ambiguous).toBe(true);
  });

  it('blocks same variant and resource when grade snapshots conflict', () => {
    const pipe = materialRow({ id: 'p40', name: 'MS Pipe 40mm' });
    const lookup = emptyInboundAliasLookup();
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, {
      resourceId: 'p40',
      aliasId: 'g53',
    });
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, {
      resourceId: 'p40',
      aliasId: 'g43',
    });
    registerDescriptionAliasRowProbe(
      lookup.companyDescriptionProbes,
      normalizeKey('row grade 53'),
      'MS PIPE 40 MM',
      'p40',
      'g53',
    );
    registerDescriptionAliasRowProbe(
      lookup.companyDescriptionProbes,
      normalizeKey('row grade 43'),
      'MS PIPE 40 MM',
      'p40',
      'g43',
    );
    lookup.aliasSpecById.set('g53', parseProductSpecs('Grade 53'));
    lookup.aliasSpecById.set('g43', parseProductSpecs('Grade 43'));
    const m = matchLineToCatalogTopK(
      { description: 'MS PIPE 40 MM', sku: null },
      [pipe],
      lookup,
      null,
      { index: buildCatalogMatchIndex([pipe]) },
    );
    expect(m.resourceId).toBeNull();
    expect(m.specConflict).toBe(true);
  });

  it('blocks same variant and resource when schedule snapshots conflict', () => {
    const pipe = materialRow({ id: 'p40', name: 'MS Pipe Sch 40 40mm' });
    const lookup = emptyInboundAliasLookup();
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, {
      resourceId: 'p40',
      aliasId: 'sch40',
    });
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, {
      resourceId: 'p40',
      aliasId: 'sch80',
    });
    registerDescriptionAliasRowProbe(
      lookup.companyDescriptionProbes,
      normalizeKey('row sch 40'),
      'MS PIPE 40 MM',
      'p40',
      'sch40',
    );
    registerDescriptionAliasRowProbe(
      lookup.companyDescriptionProbes,
      normalizeKey('row sch 80'),
      'MS PIPE 40 MM',
      'p40',
      'sch80',
    );
    lookup.aliasSpecById.set('sch40', parseProductSpecs('Sch 40'));
    lookup.aliasSpecById.set('sch80', parseProductSpecs('Sch 80'));
    const m = matchLineToCatalogTopK(
      { description: 'MS PIPE 40 MM', sku: null },
      [pipe],
      lookup,
      null,
      { index: buildCatalogMatchIndex([pipe]) },
    );
    expect(m.resourceId).toBeNull();
    expect(m.specConflict).toBe(true);
  });

  it('auto-picks when shared variant aliases are spec-compatible', () => {
    const pipe = materialRow({ id: 'p40', name: 'MS Pipe 40mm' });
    const lookup = emptyInboundAliasLookup();
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, {
      resourceId: 'p40',
      aliasId: 'a1',
    });
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, {
      resourceId: 'p40',
      aliasId: 'a2',
    });
    lookup.aliasSpecById.set('a1', parseProductSpecs('MS Pipe 40mm'));
    lookup.aliasSpecById.set('a2', {});
    const m = matchLineToCatalogTopK(
      { description: 'MS PIPE 40 MM', sku: null },
      [pipe],
      lookup,
      null,
      { index: buildCatalogMatchIndex([pipe]) },
    );
    expect(m.resourceId).toBe('p40');
  });

  it('deduplicates repeated registrations of the same alias id on one variant', () => {
    const lookup = emptyInboundAliasLookup();
    const hit = { resourceId: 'p40', aliasId: 'same-id' };
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, hit);
    appendDescriptionAliasVariant(lookup.companyByDescription, sharedVariant, hit);
    const candidates = collectDescriptionAliasCandidates(
      lookup.companyByDescription,
      lookup.companyDescriptionProbes,
      sharedVariant,
      'MS PIPE 40 MM',
    );
    expect(candidates).toHaveLength(1);
  });

  it('isolates customer and company hits under the same variant string', () => {
    const pipe = materialRow({ id: 'p40', name: 'MS Pipe 40mm Grade 53' });
    const lookup = emptyInboundAliasLookup();
    installDescriptionAliasRow(lookup, 'customer', sharedVariant, 'MS PIPE 40 MM', 'p40', 'cust');
    installDescriptionAliasRow(lookup, 'company', sharedVariant, 'MS PIPE 40 MM', 'p40', 'co');
    lookup.aliasSpecById.set('cust', parseProductSpecs('Grade 43'));
    lookup.aliasSpecById.set('co', parseProductSpecs('Grade 53'));
    const customerM = matchLineToCatalogTopK(
      { description: 'MS PIPE 40 MM', sku: null },
      [pipe],
      lookup,
      'cust-1',
      { index: buildCatalogMatchIndex([pipe]) },
    );
    expect(customerM.resourceId).toBeNull();
    expect(customerM.specConflict).toBe(true);

    const companyM = matchLineToCatalogTopK(
      { description: 'MS PIPE 40 MM', sku: null },
      [pipe],
      lookup,
      null,
      { index: buildCatalogMatchIndex([pipe]) },
    );
    expect(companyM.resourceId).toBe('p40');
  });
});

describe('description alias row probes', () => {
  it('discovers alias via display probes when variant map has no PO variant hit', () => {
    const lookup = emptyInboundAliasLookup();
    const storedKey = normalizeKey('warehouse internal code 771');
    const display = 'MS PIPE 40 MM';
    registerDescriptionAliasRowProbe(
      lookup.companyDescriptionProbes,
      storedKey,
      display,
      'p40',
      'probe-1',
    );
    setDescriptionAliasVariant(lookup.companyByDescription, storedKey, 'p40', 'probe-1');
    const descKey = normalizeKey(display);
    const candidates = collectDescriptionAliasCandidates(
      lookup.companyByDescription,
      lookup.companyDescriptionProbes,
      descKey,
      display,
    );
    expect(candidates.some((c) => c.aliasId === 'probe-1')).toBe(true);
  });
});