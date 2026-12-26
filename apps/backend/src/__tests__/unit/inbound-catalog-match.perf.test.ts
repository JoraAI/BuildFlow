/**
 * Synthetic performance measurements (local Node.js, not Neon latency).
 * Logs durations to stdout; loose ceilings catch catastrophic regressions.
 */
import {
  buildCatalogMatchIndex,
  matchInboundLinesToCatalog,
  type CatalogRow,
} from '../../services/inbound-catalog-match';

function syntheticCatalog(size: number): CatalogRow[] {
  const rows: CatalogRow[] = [];
  for (let i = 0; i < size; i++) {
    rows.push({
      id: `cccccccc-cccc-cccc-cccc-${String(i).padStart(12, '0')}`,
      name: `Fixture filler item ${i} common pipe`,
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

function poLines(count: number) {
  const lines: Array<{ description: string; sku: string | null }> = [];
  for (let i = 0; i < count; i++) {
    lines.push({
      description: `Fixture filler item ${(i * 37) % count} common pipe`,
      sku: i % 3 === 0 ? `FX${(i * 37) % count}` : null,
    });
  }
  return lines;
}

describe('inbound catalog match performance (synthetic, local)', () => {
  it('catalog=1000 lines=100', () => {
    const catalogSize = 1000;
    const lineCount = 100;
    const catalog = syntheticCatalog(catalogSize);
    const lines = poLines(lineCount);

    const indexStart = performance.now();
    const index = buildCatalogMatchIndex(catalog);
    const indexBuildMs = performance.now() - indexStart;

    const { stats } = matchInboundLinesToCatalog(lines, catalog, undefined, null, index);
    const msPerLine = stats.matchMs / lineCount;

    // eslint-disable-next-line no-console -- intentional perf report
    console.log(
      JSON.stringify({
        env: 'jest-node-local',
        catalogSize,
        lineCount,
        indexBuildMs: Math.round(indexBuildMs),
        matchBatchMs: Math.round(stats.matchMs),
        msPerLine: Number(msPerLine.toFixed(2)),
      }),
    );

    expect(indexBuildMs).toBeLessThan(15_000);
    expect(stats.matchMs).toBeLessThan(30_000);
    expect(msPerLine).toBeLessThan(500);
  });
});