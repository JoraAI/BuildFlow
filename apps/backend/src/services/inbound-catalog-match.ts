/**
 * Catalog matching for inbound PO lines (exported for unit tests).
 */
import type { Prisma } from '@prisma/client';
import { productSpecsConflict, type ProductSpecSnapshot } from './product-spec-parse';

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

export type InboundMatchBand = 'HIGH' | 'MEDIUM' | 'LOW';

export type InboundMatchMethod =
  | 'EXACT_SKU'
  | 'CUSTOMER_ALIAS'
  | 'COMPANY_ALIAS'
  | 'NORMALIZED_NAME'
  | 'FUZZY'
  | 'UNMATCHED';

export type CatalogMatchResult = {
  resourceId: string | null;
  resourceName: string | null;
  confidence: number;
  unmatchedReason: string | null;
  catalogCandidates: CatalogCandidate[];
  matchMethod?: InboundMatchMethod;
  matchBand?: InboundMatchBand;
  matchedViaAlias?: boolean;
  specConflict?: boolean;
};

export type CatalogMatchOptions = {
  /** Pre-built index; when omitted, built from resources for this call. */
  index?: CatalogMatchIndex;
  suggestions?: 'always' | 'when_needed';
};

const FUZZY_PREFILTER_CAP = 800;
const MIN_TOKEN_LEN = 3;

export type CatalogMatchIndex = {
  resources: CatalogRow[];
  codeToId: Map<string, string>;
  nameToId: Map<string, string>;
  tokenToIndices: Map<string, Set<number>>;
  idToRow: Map<string, CatalogRow>;
};

function catalogTokensFromKey(key: string): string[] {
  if (!key) return [];
  return key.split(/\s+/).filter((t) => t.length >= MIN_TOKEN_LEN);
}

function indexCatalogTokens(tokenToIndices: Map<string, Set<number>>, token: string, index: number) {
  if (token.length < MIN_TOKEN_LEN) return;
  let set = tokenToIndices.get(token);
  if (!set) {
    set = new Set();
    tokenToIndices.set(token, set);
  }
  set.add(index);
}

export function buildCatalogMatchIndex(resources: CatalogRow[]): CatalogMatchIndex {
  const codeToId = new Map<string, string>();
  const nameToId = new Map<string, string>();
  const tokenToIndices = new Map<string, Set<number>>();
  const idToRow = new Map<string, CatalogRow>();

  resources.forEach((r, i) => {
    idToRow.set(r.id, r);
    const nameKey = normalizeKey(r.name);
    if (nameKey.length >= 2 && !nameToId.has(nameKey)) {
      nameToId.set(nameKey, r.id);
    }
    for (const t of catalogTokensFromKey(nameKey)) {
      indexCatalogTokens(tokenToIndices, t, i);
    }
    for (const raw of [r.sku, r.itemCode, r.barcode]) {
      if (!raw) continue;
      const codeKey = normalizeKey(String(raw));
      if (codeKey.length >= 2 && !codeToId.has(codeKey)) {
        codeToId.set(codeKey, r.id);
      }
      for (const t of catalogTokensFromKey(codeKey)) {
        indexCatalogTokens(tokenToIndices, t, i);
      }
    }
  });

  return { resources, codeToId, nameToId, tokenToIndices, idToRow };
}

export function fuzzyCandidateIndices(
  line: { description: string; sku?: string | null },
  index: CatalogMatchIndex,
): number[] | null {
  const indices = new Set<number>();
  const descKey = normalizeKey(line.description);
  const skuKey = normalizeKey(line.sku ?? '');
  for (const t of [...catalogTokensFromKey(descKey), ...catalogTokensFromKey(skuKey)]) {
    const bucket = index.tokenToIndices.get(t);
    if (!bucket) continue;
    for (const i of bucket) {
      indices.add(i);
      if (indices.size >= FUZZY_PREFILTER_CAP) break;
    }
    if (indices.size >= FUZZY_PREFILTER_CAP) break;
  }
  if (indices.size === 0) return null;
  return Array.from(indices);
}

function rowsForFuzzy(line: { description: string; sku?: string | null }, index: CatalogMatchIndex): CatalogRow[] {
  const picked = fuzzyCandidateIndices(line, index);
  if (!picked) return index.resources;
  return picked.map((i) => index.resources[i]!);
}

/** Historical key form: non-ASCII letters were stripped (pre mailroom remediation). */
export function normalizeKeyLegacyAscii(v: string): string {
  return v
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Unicode-aware catalogue / alias key: NFKC fold, lowercase, keep letters and
 * digits from any script; punctuation becomes spaces.
 */
export function normalizeKey(v: string): string {
  return v
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function lookupAliasMap(
  map: Map<string, string>,
  primaryKey: string,
  raw: string,
): { resourceId: string; matchedKey: string } | undefined {
  if (primaryKey.length >= 2) {
    const hit = map.get(primaryKey);
    if (hit) return { resourceId: hit, matchedKey: primaryKey };
  }
  const legacyKey = normalizeKeyLegacyAscii(raw);
  if (legacyKey.length >= 2 && legacyKey !== primaryKey) {
    const legacyHit = map.get(legacyKey);
    if (legacyHit) return { resourceId: legacyHit, matchedKey: legacyKey };
  }
  return undefined;
}

export type InboundAliasLookup = {
  companyByDescription: Map<string, string>;
  companyBySku: Map<string, string>;
  customerByDescription: Map<string, string>;
  customerBySku: Map<string, string>;
  aliasSpecByKey: Map<string, ProductSpecSnapshot | null>;
};

/** @deprecated use InboundAliasLookup — kept for unit tests */
export type InboundAliasMaps = {
  byDescription: Map<string, string>;
  bySku: Map<string, string>;
};

export function emptyInboundAliasLookup(): InboundAliasLookup {
  return {
    companyByDescription: new Map(),
    companyBySku: new Map(),
    customerByDescription: new Map(),
    customerBySku: new Map(),
    aliasSpecByKey: new Map(),
  };
}

export function aliasLookupFromLegacy(legacy?: InboundAliasMaps): InboundAliasLookup {
  const lookup = emptyInboundAliasLookup();
  if (!legacy) return lookup;
  for (const [k, v] of legacy.byDescription) lookup.companyByDescription.set(k, v);
  for (const [k, v] of legacy.bySku) lookup.companyBySku.set(k, v);
  return lookup;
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
  index?: CatalogMatchIndex,
): CatalogCandidate[] {
  const pool = index ? rowsForFuzzy(line, index) : resources;
  const scored = pool
    .map((r) => ({ id: r.id, name: r.name, score: scoreMatch(line, r) }))
    .filter((c) => c.score >= 0.55)
    .sort((a, b) => b.score - a.score);
  if (scored.length > 0) return scored.slice(0, k);
  if (index && pool.length < index.resources.length) {
    return rankCatalogCandidates(line, index.resources, k);
  }
  return scored.slice(0, k);
}

function bestScoreForLine(
  line: { description: string; sku?: string | null },
  index: CatalogMatchIndex,
): number {
  const pool = rowsForFuzzy(line, index);
  let max = 0;
  for (const r of pool) max = Math.max(max, scoreMatch(line, r));
  if (max > 0 || pool.length >= index.resources.length) return max;
  for (const r of index.resources) max = Math.max(max, scoreMatch(line, r));
  return max;
}

const EMPTY_CANDIDATES: CatalogCandidate[] = [];

function suggestionsForMatch(
  line: { description: string; sku?: string | null },
  index: CatalogMatchIndex,
  mode: 'always' | 'when_needed',
  needsSuggestions: boolean,
  k: number,
): CatalogCandidate[] {
  if (mode === 'when_needed' && !needsSuggestions) return EMPTY_CANDIDATES;
  return rankCatalogCandidates(line, index.resources, k, index);
}

export function resolveAliasResourceId(
  line: { description: string; sku?: string | null },
  lookup: InboundAliasLookup,
  customerId?: string | null,
): { resourceId: string | null; method: InboundMatchMethod | null; aliasKey: string | null } {
  const descKey = normalizeKey(line.description);
  const skuRaw = line.sku?.trim();
  const skuKey = skuRaw ? normalizeKey(skuRaw) : '';

  const skuRawText = skuRaw ?? '';

  if (customerId) {
    if (skuKey) {
      const skuHit = lookupAliasMap(lookup.customerBySku, skuKey, skuRawText);
      if (skuHit) {
        return {
          resourceId: skuHit.resourceId,
          method: 'CUSTOMER_ALIAS',
          aliasKey: `sku:${skuHit.matchedKey}`,
        };
      }
    }
    const descHit = lookupAliasMap(lookup.customerByDescription, descKey, line.description);
    if (descHit) {
      return {
        resourceId: descHit.resourceId,
        method: 'CUSTOMER_ALIAS',
        aliasKey: `desc:${descHit.matchedKey}`,
      };
    }
  }

  if (skuKey) {
    const skuHit = lookupAliasMap(lookup.companyBySku, skuKey, skuRawText);
    if (skuHit) {
      return {
        resourceId: skuHit.resourceId,
        method: 'COMPANY_ALIAS',
        aliasKey: `sku:${skuHit.matchedKey}`,
      };
    }
  }
  const descHit = lookupAliasMap(lookup.companyByDescription, descKey, line.description);
  if (descHit) {
    return {
      resourceId: descHit.resourceId,
      method: 'COMPANY_ALIAS',
      aliasKey: `desc:${descHit.matchedKey}`,
    };
  }
  return { resourceId: null, method: null, aliasKey: null };
}

function bandFromScore(score: number, method: InboundMatchMethod): InboundMatchBand {
  if (method === 'EXACT_SKU' || method === 'CUSTOMER_ALIAS' || method === 'COMPANY_ALIAS') {
    return 'HIGH';
  }
  if (score >= 0.9) return 'HIGH';
  if (score >= 0.7) return 'MEDIUM';
  return 'LOW';
}

/** Auto-pick when top >= 0.9 and gap to #2 >= 0.1; ambiguous when close scores and top < 0.9. */
export function matchLineToCatalogTopK(
  line: { description: string; sku?: string | null },
  resources: CatalogRow[],
  aliases?: InboundAliasMaps | InboundAliasLookup,
  customerId?: string | null,
  options?: CatalogMatchOptions,
): CatalogMatchResult {
  const index = options?.index ?? buildCatalogMatchIndex(resources);
  const suggestionMode = options?.suggestions ?? 'always';

  const lookup: InboundAliasLookup =
    aliases && 'companyByDescription' in aliases
      ? aliases
      : aliasLookupFromLegacy(aliases as InboundAliasMaps | undefined);

  const skuNorm = normalizeKey(line.sku ?? '');
  if (skuNorm) {
    const exactId = index.codeToId.get(skuNorm);
    const exact = exactId ? index.idToRow.get(exactId) : undefined;
    if (exact) {
      return {
        resourceId: exact.id,
        resourceName: exact.name,
        confidence: 1,
        unmatchedReason: null,
        catalogCandidates: suggestionsForMatch(line, index, suggestionMode, false, 8),
        matchMethod: 'EXACT_SKU',
        matchBand: 'HIGH',
      };
    }
  }

  const aliasHit = resolveAliasResourceId(line, lookup, customerId);
  if (aliasHit.resourceId && aliasHit.method) {
    const catalog = index.idToRow.get(aliasHit.resourceId);
    if (catalog) {
      const specStored = aliasHit.aliasKey
        ? lookup.aliasSpecByKey.get(aliasHit.aliasKey)
        : undefined;
      if (productSpecsConflict(line.description, catalog.name, specStored ?? undefined)) {
        return {
          resourceId: null,
          resourceName: null,
          confidence: 0.5,
          unmatchedReason: 'Specification conflict with verified alias — pick manually',
          catalogCandidates: suggestionsForMatch(line, index, suggestionMode, true, 8),
          matchMethod: aliasHit.method,
          matchBand: 'LOW',
          matchedViaAlias: true,
          specConflict: true,
        };
      }
      return {
        resourceId: catalog.id,
        resourceName: catalog.name,
        confidence: 1,
        unmatchedReason: null,
        catalogCandidates: suggestionsForMatch(line, index, suggestionMode, false, 8),
        matchMethod: aliasHit.method,
        matchBand: 'HIGH',
        matchedViaAlias: true,
      };
    }
  }

  const descKey = normalizeKey(line.description);
  const normalizedNameId =
    descKey.length >= 2 ? index.nameToId.get(descKey) : undefined;
  const normalizedNameHit = normalizedNameId ? index.idToRow.get(normalizedNameId) : undefined;
  if (normalizedNameHit) {
    return {
      resourceId: normalizedNameHit.id,
      resourceName: normalizedNameHit.name,
      confidence: 0.95,
      unmatchedReason: null,
      catalogCandidates: suggestionsForMatch(line, index, suggestionMode, false, 8),
      matchMethod: 'NORMALIZED_NAME',
      matchBand: 'HIGH',
    };
  }

  const candidates = rankCatalogCandidates(line, index.resources, 8, index);
  if (candidates.length === 0) {
    const bestScore = bestScoreForLine(line, index);
    return {
      resourceId: null,
      resourceName: null,
      confidence: bestScore,
      unmatchedReason: 'Not in master',
      catalogCandidates: [],
      matchMethod: 'UNMATCHED',
      matchBand: 'LOW',
    };
  }

  const top = candidates[0]!;
  const second = candidates[1];
  const close = candidates.filter((c) => top.score - c.score <= 0.05 && c.score >= 0.55);

  if (top.score >= 0.9 && (!second || top.score - second.score >= 0.1)) {
    if (productSpecsConflict(line.description, top.name)) {
      return {
        resourceId: null,
        resourceName: null,
        confidence: top.score,
        unmatchedReason: 'Specification conflict — confirm SKU manually',
        catalogCandidates: candidates,
        matchMethod: 'FUZZY',
        matchBand: 'LOW',
        specConflict: true,
      };
    }
    return {
      resourceId: top.id,
      resourceName: top.name,
      confidence: top.score,
      unmatchedReason: null,
      catalogCandidates: candidates,
      matchMethod: 'FUZZY',
      matchBand: bandFromScore(top.score, 'FUZZY'),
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
      matchMethod: 'FUZZY',
      matchBand: 'LOW',
    };
  }

  if (top.score >= 0.55 && top.score < 0.9) {
    return {
      resourceId: null,
      resourceName: null,
      confidence: top.score,
      unmatchedReason: 'Low confidence match — pick from suggestions',
      catalogCandidates: candidates,
      matchMethod: 'FUZZY',
      matchBand: 'MEDIUM',
    };
  }

  return {
    resourceId: null,
    resourceName: null,
    confidence: top.score,
    unmatchedReason: 'Not in master',
    catalogCandidates: candidates,
    matchMethod: 'UNMATCHED',
    matchBand: 'LOW',
  };
}