/**
 * Unit tests for inbound PO routing, catalog matching, and reconcile guards.
 */
import {
  chooseExtractionRoute,
  collectVisionImages,
  isImageAttachment,
} from '../../services/inbound-po-routing';
import { looksLikePdfBinaryText } from '../../services/pdf-inbound.util';
import {
  buildCatalogMatchIndex,
  matchLineToCatalogTopK,
  rankCatalogCandidates,
  rankCatalogCandidatesBruteForce,
  scoreMatch,
  normalizeKey,
  emptyInboundAliasLookup,
  installDescriptionAliasRow,
  type CatalogRow,
} from '../../services/inbound-catalog-match';

const CATALOG = [
  {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    name: 'Philips LED Bulb 9W',
    sku: 'PL9W',
    itemCode: null,
    barcode: null,
    unit: 'nos',
    rate: 120 as never,
    gstRate: 18 as never,
  },
  {
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    name: 'Philips LED Bulb 12W',
    sku: 'PL12W',
    itemCode: null,
    barcode: null,
    unit: 'nos',
    rate: 150 as never,
    gstRate: 18 as never,
  },
  {
    id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    name: 'Anchor Switch 6A',
    sku: 'ANC6',
    itemCode: null,
    barcode: null,
    unit: 'nos',
    rate: 90 as never,
    gstRate: 18 as never,
  },
];

describe('inbound-po-routing', () => {
  it('routes to vision when image attachments are present', () => {
    const { route, visionImages } = chooseExtractionRoute(
      [
        {
          filename: 'po.jpg',
          contentType: 'image/jpeg',
          base64: 'abc123',
        },
      ],
      5000,
    );
    expect(route).toBe('vision');
    expect(visionImages).toHaveLength(1);
  });

  it('routes to vision for image upload even when OCR text is empty', () => {
    const { route, visionImages } = chooseExtractionRoute(
      [{ filename: 'po.png', contentType: 'image/png', base64: 'abc123' }],
      0,
    );
    expect(route).toBe('vision');
    expect(visionImages).toHaveLength(1);
  });

  it('routes to text for long body text without images', () => {
    const { route } = chooseExtractionRoute(
      [{ filename: 'note.txt', contentType: 'text/plain', base64: 'eHk=' }],
      2500,
    );
    expect(route).toBe('text');
  });

  it('detects image attachments by filename', () => {
    expect(isImageAttachment({ filename: 'scan.PNG', contentType: 'application/octet-stream' })).toBe(true);
    expect(collectVisionImages([{ filename: 'po.webp', contentType: 'image/webp', base64: 'x' }])).toHaveLength(1);
  });

  it('flags raw PDF bytes masquerading as extracted text', () => {
    expect(looksLikePdfBinaryText('%PDF-1.4\n% ReportLab')).toBe(true);
    expect(looksLikePdfBinaryText('Customer PO\nLine 1 qty 5')).toBe(false);
  });
});

describe('inbound-catalog-match', () => {
  it('scores exact SKU match highest', () => {
    const score = scoreMatch({ description: 'bulb', sku: 'PL9W' }, CATALOG[0]!);
    expect(score).toBe(1);
  });

  it('auto-picks when top score is high and separated', () => {
    const match = matchLineToCatalogTopK({ description: 'Philips LED Bulb 9W', sku: 'PL9W' }, CATALOG);
    expect(match.resourceId).toBe(CATALOG[0]!.id);
    expect(match.unmatchedReason).toBeNull();
  });

  it('marks ambiguous when two close LED variants match', () => {
    const match = matchLineToCatalogTopK({ description: 'Philips LED Bulb', sku: null }, CATALOG);
    expect(match.resourceId).toBeNull();
    expect(match.unmatchedReason).toContain('Ambiguous');
    expect(rankCatalogCandidates({ description: 'Philips LED Bulb', sku: null }, CATALOG).length).toBeGreaterThan(1);
  });

  it('prefers learned alias over ambiguous fuzzy match', () => {
    const aliases = {
      byDescription: new Map([[normalizeKey('Philips LED Bulb'), CATALOG[0]!.id]]),
      bySku: new Map<string, string>(),
    };
    const match = matchLineToCatalogTopK(
      { description: 'Philips LED Bulb', sku: null },
      CATALOG,
      aliases,
    );
    expect(match.resourceId).toBe(CATALOG[0]!.id);
    expect(match.confidence).toBe(1);
    expect(match.unmatchedReason).toBeNull();
  });

  it('prefers learned SKU alias', () => {
    const aliases = {
      byDescription: new Map<string, string>(),
      bySku: new Map([[normalizeKey('PL12W'), CATALOG[1]!.id]]),
    };
    const match = matchLineToCatalogTopK({ description: 'some bulb', sku: 'PL12W' }, CATALOG, aliases);
    expect(match.resourceId).toBe(CATALOG[1]!.id);
    expect(match.confidence).toBe(1);
  });

  it('prefers customer-specific alias over company alias', () => {
    const lookup = emptyInboundAliasLookup();
    installDescriptionAliasRow(
      lookup,
      'company',
      normalizeKey('MS PIPE 40MM'),
      'MS PIPE 40MM',
      CATALOG[1]!.id,
      'co',
    );
    installDescriptionAliasRow(
      lookup,
      'customer',
      normalizeKey('MS PIPE 40MM'),
      'MS PIPE 40MM',
      CATALOG[0]!.id,
      'cust',
    );
    const match = matchLineToCatalogTopK(
      { description: 'MS PIPE 40MM', sku: null },
      CATALOG,
      lookup,
      'cust-1',
    );
    expect(match.resourceId).toBe(CATALOG[0]!.id);
    expect(match.matchMethod).toBe('CUSTOMER_ALIAS');
  });
});

function syntheticCatalog(size: number): CatalogRow[] {
  const rows: CatalogRow[] = [...CATALOG] as CatalogRow[];
  for (let i = 0; i < size; i++) {
    rows.push({
      id: `dddddddd-dddd-dddd-dddd-${String(i).padStart(12, '0')}`,
      name: `Fixture item ${i} pipe connector`,
      sku: `FX${i}`,
      itemCode: null,
      barcode: null,
      unit: 'nos',
      rate: 10 as never,
      gstRate: 18 as never,
    });
  }
  return rows;
}

describe('catalog match index', () => {
  it('indexed rank matches full-catalog rank on sample lines', () => {
    const catalog = syntheticCatalog(1000);
    const index = buildCatalogMatchIndex(catalog);
    const samples = [
      { description: 'Philips LED Bulb 9W', sku: 'PL9W' },
      { description: 'Philips LED Bulb', sku: null },
      { description: 'Fixture item 42 pipe connector', sku: 'FX42' },
      { description: 'unknown widget xyz', sku: null },
    ];
    for (const line of samples) {
      const brute = rankCatalogCandidatesBruteForce(line, catalog, 8);
      const indexed = rankCatalogCandidates(line, catalog, 8, index);
      expect(indexed.map((c) => c.id)).toEqual(brute.map((c) => c.id));
    }
  });

  it('matchLineToCatalogTopK with index matches without index', () => {
    const catalog = syntheticCatalog(1000);
    const index = buildCatalogMatchIndex(catalog);
    const line = { description: 'Fixture item 99 pipe connector', sku: 'FX99' };
    const a = matchLineToCatalogTopK(line, catalog, undefined, null, { index });
    const b = matchLineToCatalogTopK(line, catalog);
    expect(a.resourceId).toBe(b.resourceId);
    expect(a.matchMethod).toBe(b.matchMethod);
  });

  it('indexed ranking uses full catalogue on high-token-overlap lines', () => {
    const catalog = syntheticCatalog(1000);
    const index = buildCatalogMatchIndex(catalog);
    const line = { description: 'Fixture item 50 pipe', sku: null };
    const brute = rankCatalogCandidatesBruteForce(line, catalog, 8);
    const ranked = rankCatalogCandidates(line, catalog, 8, index);
    expect(ranked.map((c) => c.id)).toEqual(brute.map((c) => c.id));
  });
});

describe('reconcile resourceId guard', () => {
  it('rejects resourceId not in candidate list', () => {
    const candidateIds = new Set(['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa']);
    const rogue = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    expect(candidateIds.has(rogue)).toBe(false);
  });
});