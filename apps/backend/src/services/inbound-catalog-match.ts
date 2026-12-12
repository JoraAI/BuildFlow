/**
 * Catalog matching for inbound PO lines (exported for unit tests).
 */
import type { Prisma } from '@prisma/client';

export type CatalogRow = {
  id: string;
  name: string;
  sku: string | null;
  itemCode: string | null;
  barcode: string | null;
  unit: string;
  rate: Prisma.Decimal;
  gstRate: Prisma.Decimal;
};

export type CatalogCandidate = { id: string; name: string; score: number };

export function normalizeKey(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function scoreMatch(line: { description: string; sku?: string | null }, r: CatalogRow): number {
  const desc = normalizeKey(line.description);
  const sku = normalizeKey(line.sku ?? '');
  const name = normalizeKey(r.name);
  const codes = [r.sku, r.itemCode, r.barcode].filter(Boolean).map((c) => normalizeKey(String(c)));

  if (sku && codes.includes(sku)) return 1;
  if (sku && name === sku) return 0.95;
  if (desc && name === desc) return 0.95;
  if (desc && (desc.includes(name) || name.includes(desc)) && name.length >= 3) {
    const overlap = Math.min(desc.length, name.length) / Math.max(desc.length, name.length);
    return 0.55 + 0.35 * overlap;
  }
  for (const c of codes) {
    if (c && desc.includes(c)) return 0.7;
  }
  return 0;
}

export function rankCatalogCandidates(
  line: { description: string; sku?: string | null },
  resources: CatalogRow[],
  k = 8,
): CatalogCandidate[] {
  const scored = resources
    .map((r) => ({ id: r.id, name: r.name, score: scoreMatch(line, r) }))
    .filter((c) => c.score >= 0.55)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}

export type CatalogMatchResult = {
  resourceId: string | null;
  resourceName: string | null;
  confidence: number;
  unmatchedReason: string | null;
  catalogCandidates: CatalogCandidate[];
};

export type InboundAliasMaps = {
  byDescription: Map<string, string>;
  bySku: Map<string, string>;
};

export function resolveAliasResourceId(
  line: { description: string; sku?: string | null },
  aliases?: InboundAliasMaps,
): string | null {
  if (!aliases) return null;
  const sku = normalizeKey(line.sku ?? '');
  if (sku && aliases.bySku.has(sku)) return aliases.bySku.get(sku) ?? null;
  const desc = normalizeKey(line.description);
  if (desc && aliases.byDescription.has(desc)) return aliases.byDescription.get(desc) ?? null;
  return null;
}

/** Auto-pick when top >= 0.9 and gap to #2 >= 0.1; ambiguous when close scores and top < 0.9. */
export function matchLineToCatalogTopK(
  line: { description: string; sku?: string | null },
  resources: CatalogRow[],
  aliases?: InboundAliasMaps,
): CatalogMatchResult {
  const aliasId = resolveAliasResourceId(line, aliases);
  if (aliasId) {
    const catalog = resources.find((r) => r.id === aliasId);
    if (catalog) {
      const candidates = rankCatalogCandidates(line, resources, 8);
      return {
        resourceId: catalog.id,
        resourceName: catalog.name,
        confidence: 1,
        unmatchedReason: null,
        catalogCandidates: candidates,
      };
    }
  }

  const candidates = rankCatalogCandidates(line, resources, 8);
  if (candidates.length === 0) {
    const bestScore = resources.reduce(
      (max, r) => Math.max(max, scoreMatch(line, r)),
      0,
    );
    return {
      resourceId: null,
      resourceName: null,
      confidence: bestScore,
      unmatchedReason: 'Not in master',
      catalogCandidates: [],
    };
  }

  const top = candidates[0]!;
  const second = candidates[1];
  const close = candidates.filter((c) => top.score - c.score <= 0.05 && c.score >= 0.55);

  if (top.score >= 0.9 && (!second || top.score - second.score >= 0.1)) {
    return {
      resourceId: top.id,
      resourceName: top.name,
      confidence: top.score,
      unmatchedReason: null,
      catalogCandidates: candidates,
    };
  }

  if (close.length > 1 && top.score < 0.9) {
    return {
      resourceId: null,
      resourceName: null,
      confidence: top.score,
      unmatchedReason: `Ambiguous: ${close
        .slice(0, 3)
        .map((c) => c.name)
        .join(', ')}`,
      catalogCandidates: candidates,
    };
  }

  if (top.score >= 0.55 && top.score < 0.9) {
    return {
      resourceId: null,
      resourceName: null,
      confidence: top.score,
      unmatchedReason: 'Low confidence match — pick from suggestions',
      catalogCandidates: candidates,
    };
  }

  return {
    resourceId: null,
    resourceName: null,
    confidence: top.score,
    unmatchedReason: 'Not in master',
    catalogCandidates: candidates,
  };
}