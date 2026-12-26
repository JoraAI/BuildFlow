/**
 * Alias learning filters and matching precedence (no database).
 */
import {
  DISTINCT_CUSTOMERS_FOR_AUTO_COMPANY_PROMOTION,
  filterLinesForAliasLearning,
} from '../../services/inbound-catalog-alias.service';
import {
  buildCatalogMatchIndex,
  emptyInboundAliasLookup,
  matchLineToCatalogTopK,
  normalizeKey,
  installDescriptionAliasRow,
  type CatalogRow,
} from '../../services/inbound-catalog-match';
import type { InboundOrderLine } from '@buildflow/shared';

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

function line(partial: Partial<InboundOrderLine> & Pick<InboundOrderLine, 'description'>): InboundOrderLine {
  return {
    quantity: 1,
    keep: true,
    ...partial,
  };
}

describe('filterLinesForAliasLearning', () => {
  const msPipe = materialRow({ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'MS Pipe 40mm', sku: 'MS40' });
  const catalog = [msPipe];

  it('ACCEPT learns kept mapped lines with trusted match or human verification', () => {
    const lines = [
      line({
        description: 'MS Pipe Heavy 40mm',
        resourceId: msPipe.id,
        matchMethod: 'CUSTOMER_ALIAS',
      }),
      line({ description: 'fuzzy only', resourceId: msPipe.id, matchMethod: 'FUZZY' }),
      line({ description: 'noise', keep: false, resourceId: msPipe.id }),
    ];
    expect(filterLinesForAliasLearning(lines, 'ACCEPT')).toHaveLength(1);
  });

  it('on PATCH skips auto-matched lines unless mappingVerified', () => {
    const aliases = emptyInboundAliasLookup();
    const index = buildCatalogMatchIndex(catalog);
    const auto = matchLineToCatalogTopK(
      { description: 'MS Pipe 40mm', sku: 'MS40' },
      catalog,
      aliases,
      null,
      { index },
    );
    expect(auto.matchMethod).toBe('EXACT_SKU');

    const autoMatched = line({
      description: 'MS Pipe 40mm',
      sku: 'MS40',
      resourceId: msPipe.id,
    });
    const manual = line({
      description: 'MS Pipe Heavy 40mm',
      sku: null,
      resourceId: msPipe.id,
      mappingVerified: true,
    });
    const learned = filterLinesForAliasLearning([autoMatched, manual], 'PATCH', {
      catalogResources: catalog,
      aliasLookup: aliases,
    });
    expect(learned).toHaveLength(1);
    expect(learned[0]!.description).toBe('MS Pipe Heavy 40mm');
  });

  it('on PATCH learns human override differing from auto match', () => {
    const aliases = emptyInboundAliasLookup();
    const overrideLine = line({
      description: 'MS Pipe Heavy 40mm',
      sku: null,
      resourceId: msPipe.id,
    });
    const learned = filterLinesForAliasLearning([overrideLine], 'PATCH', {
      catalogResources: catalog,
      aliasLookup: aliases,
    });
    expect(learned).toHaveLength(1);
  });
});

describe('alias matching precedence', () => {
  const pipe = materialRow({
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    name: 'MS Pipe 40mm',
    sku: 'MS40',
  });
  const other = materialRow({
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    name: 'GI Elbow',
    sku: 'GI-EL',
  });

  it('customer SKU alias beats exact match on a different master SKU code', () => {
    const cat = [pipe, other];
    const lookup = emptyInboundAliasLookup();
    lookup.customerBySku.set(normalizeKey('CUST-EXT-99'), other.id);
    const m = matchLineToCatalogTopK(
      { description: 'customer pipe code', sku: 'CUST-EXT-99' },
      cat,
      lookup,
      'customer-a',
      { index: buildCatalogMatchIndex(cat) },
    );
    expect(m.resourceId).toBe(other.id);
    expect(m.matchMethod).toBe('CUSTOMER_ALIAS');
  });

  it('returns matchedAliasId when alias id is present in lookup', () => {
    const cat = [pipe];
    const lookup = emptyInboundAliasLookup();
    const key = normalizeKey('MS Pipe Heavy 40mm');
    installDescriptionAliasRow(lookup, 'customer', key, 'MS Pipe Heavy 40mm', pipe.id, 'alias-row-1');
    const m = matchLineToCatalogTopK(
      { description: 'MS Pipe Heavy 40mm', sku: null },
      cat,
      lookup,
      'customer-a',
      { index: buildCatalogMatchIndex(cat) },
    );
    expect(m.matchedAliasId).toBe('alias-row-1');
  });

  it('customer description alias beats company alias', () => {
    const cat = [pipe, other];
    const lookup = emptyInboundAliasLookup();
    const key = normalizeKey('MS Pipe Heavy 40mm');
    installDescriptionAliasRow(lookup, 'company', key, 'MS Pipe Heavy 40mm', other.id, 'co');
    installDescriptionAliasRow(lookup, 'customer', key, 'MS Pipe Heavy 40mm', pipe.id, 'cust');
    const m = matchLineToCatalogTopK(
      { description: 'MS Pipe Heavy 40mm', sku: null },
      cat,
      lookup,
      'customer-a',
      { index: buildCatalogMatchIndex(cat) },
    );
    expect(m.resourceId).toBe(pipe.id);
    expect(m.matchMethod).toBe('CUSTOMER_ALIAS');
  });

  it('normalizes Telugu PO text consistently with alias keys', () => {
    const telugu = materialRow({ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'పైప్ 40mm', sku: 'T40' });
    const cat = [telugu];
    const lookup = emptyInboundAliasLookup();
    installDescriptionAliasRow(
      lookup,
      'customer',
      normalizeKey('పైప్ 40mm'),
      'పైప్ 40mm',
      telugu.id,
      'tel-1',
    );
    const m = matchLineToCatalogTopK(
      { description: 'పైప్ 40mm', sku: null },
      cat,
      lookup,
      'cust-1',
      { index: buildCatalogMatchIndex(cat) },
    );
    expect(m.resourceId).toBe(telugu.id);
  });
});

describe('company promotion threshold', () => {
  it('requires at least two distinct customers', () => {
    expect(DISTINCT_CUSTOMERS_FOR_AUTO_COMPANY_PROMOTION).toBeGreaterThanOrEqual(2);
  });
});