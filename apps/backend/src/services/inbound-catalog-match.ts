/**
 * Catalog matching for inbound PO lines (exported for unit tests).
 *
 * Fuzzy top-K ranking scans the full in-batch catalogue once per line (≤~10k rows).
 */
import type { Prisma } from '@prisma/client';
import {
  normalizeStoredSpec,
  productSpecsConflict,
  productSpecsPairConflict,
  type ProductSpecSnapshot,
} from './product-spec-parse';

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
  /** ACTIVE alias row used for this match (ingest reuse telemetry). */
  matchedAliasId?: string;
};

export type CatalogMatchOptions = {
  /** Pre-built index; when omitted, built from resources for this call. */
  index?: CatalogMatchIndex;
  suggestions?: 'always' | 'when_needed';
};

const SCORE_FLOOR = 0.55;

export type CatalogMatchIndex = {
  resources: CatalogRow[];
  codeToId: Map<string, string>;
  nameToId: Map<string, string>;
  idToRow: Map<string, CatalogRow>;
  /** Normalized catalogue fields — built once per batch for scoring. */
  normName: string[];
  normCodes: string[][];
};

export type NormalizedPoLine = {
  descKey: string;
  skuKey: string;
};

/** Normalize PO description and SKU once per line (Unicode-aware). */
export function normalizeLineForScoring(line: { description: string; sku?: string | null }): NormalizedPoLine {
  return {
    descKey: normalizeKey(line.description),
    skuKey: normalizeKey(line.sku ?? ''),
  };
}

function normalizedCodesForRow(r: CatalogRow): string[] {
  return [r.sku, r.itemCode, r.barcode]
    .filter(Boolean)
    .map((c) => normalizeKey(String(c)));
}

export function buildCatalogMatchIndex(resources: CatalogRow[]): CatalogMatchIndex {
  const codeToId = new Map<string, string>();
  const nameToId = new Map<string, string>();
  const idToRow = new Map<string, CatalogRow>();
  const normName: string[] = [];
  const normCodes: string[][] = [];

  resources.forEach((r) => {
    idToRow.set(r.id, r);
    const nameKey = normalizeKey(r.name);
    normName.push(nameKey);
    const codes = normalizedCodesForRow(r);
    normCodes.push(codes);

    if (nameKey.length >= 2 && !nameToId.has(nameKey)) {
      nameToId.set(nameKey, r.id);
    }
    for (const codeKey of codes) {
      if (codeKey.length >= 2 && !codeToId.has(codeKey)) {
        codeToId.set(codeKey, r.id);
      }
    }
  });

  return { resources, codeToId, nameToId, idToRow, normName, normCodes };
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

const METRIC_UNIT_ABBREVS = new Set([
  'mm',
  'cm',
  'm',
  'in',
  'inch',
  'kg',
  'g',
  'l',
  'ltr',
  'lt',
  'nos',
  'no',
  'pc',
  'pcs',
  'ft',
]);

/** Join separated quantity + unit tokens (`40 mm` → `40mm`) for alias equivalence. */
export function collapseMetricUnitsInKey(key: string): string {
  return key.replace(/\b(\d+(?:\.\d+)?)\s+([a-z]{1,5})\b/gi, (whole, num, unitRaw) => {
    const unit = String(unitRaw).toLowerCase();
    if (METRIC_UNIT_ABBREVS.has(unit)) return `${num}${unit}`;
    return whole;
  });
}

export function compactAliasKey(key: string): string {
  return collapseMetricUnitsInKey(key).replace(/\s+/g, '');
}

function aliasDescriptionTokenSet(key: string): Set<string> {
  const tokens = collapseMetricUnitsInKey(key)
    .split(/\s+/)
    .filter((t) => t.length >= 1);
  return new Set(tokens);
}

/** Whether two normalized description keys should share one learned alias (spacing / casing / light wording). */
export function aliasDescriptionKeysFuzzyEquivalent(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const collapsedA = collapseMetricUnitsInKey(a);
  const collapsedB = collapseMetricUnitsInKey(b);
  if (collapsedA === collapsedB) return true;
  if (compactAliasKey(collapsedA) === compactAliasKey(collapsedB)) return true;
  const ta = aliasDescriptionTokenSet(a);
  const tb = aliasDescriptionTokenSet(b);
  let inter = 0;
  for (const t of ta) {
    if (tb.has(t)) inter++;
  }
  const union = ta.size + tb.size - inter;
  if (union === 0) return false;
  return inter / union >= 0.75;
}

/** Fast-path alias lookup keys for a PO description (exact + legacy + unit/spacing folds). */
export function aliasDescriptionLookupVariants(raw: string): string[] {
  const primary = normalizeKey(raw);
  const legacy = normalizeKeyLegacyAscii(raw);
  const collapsed = collapseMetricUnitsInKey(primary);
  const compact = compactAliasKey(collapsed);
  const out: string[] = [];
  for (const k of [primary, legacy, collapsed, compact]) {
    if (k.length >= 2 && !out.includes(k)) out.push(k);
  }
  return out;
}

function lookupAliasMap(
  map: Map<string, string>,
  primaryKey: string,
  raw: string,
): { resourceId: string; matchedKey: string } | undefined {
  for (const key of aliasDescriptionLookupVariants(raw)) {
    if (key.length < 2) continue;
    const hit = map.get(key);
    if (hit) return { resourceId: hit, matchedKey: key };
  }
  if (primaryKey.length >= 2) {
    const direct = map.get(primaryKey);
    if (direct) return { resourceId: direct, matchedKey: primaryKey };
  }
  return undefined;
}

/** One ACTIVE alias row indexed under a description lookup variant key. */
export type DescriptionAliasVariantHit = {
  resourceId: string;
  aliasId: string;
};

/** Per-alias fuzzy probes built at load time (one entry per ACTIVE description alias row). */
export type DescriptionAliasRowProbe = {
  aliasId: string;
  resourceId: string;
  normalizedKey: string;
  fuzzyProbeKeys: string[];
};

export function buildDescriptionAliasFuzzyProbeKeys(
  storedKey: string,
  variantSource: string,
): string[] {
  const out: string[] = [];
  const push = (k: string) => {
    if (k.length >= 2 && !out.includes(k)) out.push(k);
  };
  push(storedKey);
  for (const v of aliasDescriptionLookupVariants(variantSource)) {
    push(v);
  }
  return out;
}

export function registerDescriptionAliasRowProbe(
  probes: DescriptionAliasRowProbe[],
  storedKey: string,
  variantSource: string,
  resourceId: string,
  aliasId: string,
): void {
  if (probes.some((p) => p.aliasId === aliasId)) return;
  probes.push({
    aliasId,
    resourceId,
    normalizedKey: storedKey,
    fuzzyProbeKeys: buildDescriptionAliasFuzzyProbeKeys(storedKey, variantSource),
  });
}

export function appendDescriptionAliasVariant(
  map: Map<string, DescriptionAliasVariantHit[]>,
  variantKey: string,
  hit: DescriptionAliasVariantHit,
): void {
  if (variantKey.length < 2) return;
  const list = map.get(variantKey) ?? [];
  if (list.some((e) => e.aliasId === hit.aliasId)) return;
  list.push(hit);
  map.set(variantKey, list);
}

/** Replace all hits for a variant (unit tests / single-hit setups). */
export function setDescriptionAliasVariant(
  map: Map<string, DescriptionAliasVariantHit[]>,
  variantKey: string,
  resourceId: string,
  aliasId: string,
): void {
  if (variantKey.length < 2) return;
  map.set(variantKey, [{ resourceId, aliasId }]);
}

export type DescriptionAliasCandidate = {
  resourceId: string;
  matchedKey: string;
  aliasId: string | null;
  matchStrength: number;
};

function aliasSpecKeyForMatched(matchedKey: string): string {
  return `desc:${matchedKey}`;
}

/** Collect all description alias hits (variant + fuzzy); dedupe repeated references by alias id only. */
export function collectDescriptionAliasCandidates(
  map: Map<string, DescriptionAliasVariantHit[]>,
  rowProbes: DescriptionAliasRowProbe[],
  descKey: string,
  raw: string,
): DescriptionAliasCandidate[] {
  const bestByAliasId = new Map<string, DescriptionAliasCandidate>();

  const consider = (
    matchedKey: string,
    resourceId: string,
    aliasId: string,
    strength: number,
  ) => {
    const prev = bestByAliasId.get(aliasId);
    if (!prev || strength > prev.matchStrength) {
      bestByAliasId.set(aliasId, {
        resourceId,
        matchedKey,
        aliasId,
        matchStrength: strength,
      });
    }
  };

  const considerHits = (matchedKey: string, hits: DescriptionAliasVariantHit[], strength: number) => {
    for (const hit of hits) {
      consider(matchedKey, hit.resourceId, hit.aliasId, strength);
    }
  };

  for (const key of aliasDescriptionLookupVariants(raw)) {
    if (key.length < 2) continue;
    const hits = map.get(key);
    if (hits?.length) considerHits(key, hits, 3);
  }
  if (descKey.length >= 2) {
    const direct = map.get(descKey);
    if (direct?.length) considerHits(descKey, direct, 3);
  }

  if (descKey.length >= 2) {
    for (const probe of rowProbes) {
      let matchedProbeKey: string | null = null;
      for (const key of probe.fuzzyProbeKeys) {
        if (aliasDescriptionKeysFuzzyEquivalent(key, descKey)) {
          matchedProbeKey = key;
          break;
        }
      }
      if (matchedProbeKey) {
        consider(matchedProbeKey, probe.resourceId, probe.aliasId, 1);
      }
    }
  }

  return [...bestByAliasId.values()];
}

export type ResolveAliasOutcome = {
  resourceId: string | null;
  method: InboundMatchMethod | null;
  aliasKey: string | null;
  aliasId: string | null;
  /** Multiple alias rows resolved to different master SKUs for this description. */
  ambiguous?: boolean;
  /** Same resource but fuzzy alias snapshots disagree — manual selection required. */
  specConflictAmongCandidates?: boolean;
  /** Customer-scope ambiguity — caller must not fall through to company aliases. */
  customerScopeBlocked?: boolean;
};

function storedSpecForAliasId(
  aliasId: string | null,
  aliasSpecById: Map<string, ProductSpecSnapshot | null>,
): ProductSpecSnapshot | null {
  if (!aliasId) return null;
  return aliasSpecById.get(aliasId) ?? null;
}

function descriptionCandidatesSpecViable(
  candidates: DescriptionAliasCandidate[],
  lineDescription: string,
  catalogName: string | null,
  aliasSpecById: Map<string, ProductSpecSnapshot | null>,
): boolean {
  const catalogLabel = catalogName ?? '';
  const parsedSpecs = candidates.map((c) =>
    normalizeStoredSpec(storedSpecForAliasId(c.aliasId, aliasSpecById)),
  );
  for (let i = 0; i < candidates.length; i++) {
    const stored = parsedSpecs[i];
    if (productSpecsConflict(lineDescription, catalogLabel, stored)) return false;
  }
  for (let i = 0; i < parsedSpecs.length; i++) {
    const left = parsedSpecs[i];
    if (!left) continue;
    for (let j = i + 1; j < parsedSpecs.length; j++) {
      const right = parsedSpecs[j];
      if (!right) continue;
      if (productSpecsPairConflict(left, right)) return false;
    }
  }
  return true;
}

function pickDescriptionAliasCandidate(
  candidates: DescriptionAliasCandidate[],
  lineDescription: string,
  catalogNameForResource: string | null,
  aliasSpecById: Map<string, ProductSpecSnapshot | null>,
): ResolveAliasOutcome {
  if (candidates.length === 0) {
    return { resourceId: null, method: null, aliasKey: null, aliasId: null };
  }

  const resourceIds = new Set(candidates.map((c) => c.resourceId));
  if (resourceIds.size > 1) {
    return { resourceId: null, method: null, aliasKey: null, aliasId: null, ambiguous: true };
  }

  if (
    !descriptionCandidatesSpecViable(
      candidates,
      lineDescription,
      catalogNameForResource,
      aliasSpecById,
    )
  ) {
    return {
      resourceId: null,
      method: null,
      aliasKey: null,
      aliasId: null,
      ambiguous: true,
      specConflictAmongCandidates: true,
    };
  }

  const sorted = [...candidates].sort(
    (a, b) =>
      b.matchStrength - a.matchStrength ||
      a.matchedKey.localeCompare(b.matchedKey) ||
      (a.aliasId ?? '').localeCompare(b.aliasId ?? ''),
  );
  const best = sorted[0]!;
  return {
    resourceId: best.resourceId,
    method: null,
    aliasKey: aliasSpecKeyForMatched(best.matchedKey),
    aliasId: best.aliasId,
  };
}

export type InboundAliasLookup = {
  companyByDescription: Map<string, DescriptionAliasVariantHit[]>;
  companyBySku: Map<string, string>;
  customerByDescription: Map<string, DescriptionAliasVariantHit[]>;
  customerBySku: Map<string, string>;
  /** Specification snapshot keyed by inbound_catalog_aliases.id (scope-isolated). */
  aliasSpecById: Map<string, ProductSpecSnapshot | null>;
  /** SKU keys: `customer:sku:*`, `company:sku:*` (description hits carry aliasId directly). */
  aliasIdByKey: Map<string, string>;
  customerDescriptionProbes: DescriptionAliasRowProbe[];
  companyDescriptionProbes: DescriptionAliasRowProbe[];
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
    aliasSpecById: new Map(),
    aliasIdByKey: new Map(),
    customerDescriptionProbes: [],
    companyDescriptionProbes: [],
  };
}

/** Register variant map entries and row probes like production load (unit tests). */
export function installDescriptionAliasRow(
  lookup: InboundAliasLookup,
  scope: 'customer' | 'company',
  storedKey: string,
  variantSource: string,
  resourceId: string,
  aliasId: string,
): void {
  const map = scope === 'customer' ? lookup.customerByDescription : lookup.companyByDescription;
  const probes =
    scope === 'customer' ? lookup.customerDescriptionProbes : lookup.companyDescriptionProbes;
  registerDescriptionAliasRowProbe(probes, storedKey, variantSource, resourceId, aliasId);
  const hit: DescriptionAliasVariantHit = { resourceId, aliasId };
  for (const variant of aliasDescriptionLookupVariants(variantSource)) {
    appendDescriptionAliasVariant(map, variant, hit);
  }
  appendDescriptionAliasVariant(map, storedKey, hit);
}

export function aliasLookupFromLegacy(legacy?: InboundAliasMaps): InboundAliasLookup {
  const lookup = emptyInboundAliasLookup();
  if (!legacy) return lookup;
  for (const [k, v] of legacy.byDescription) {
    setDescriptionAliasVariant(lookup.companyByDescription, k, v, '');
    registerDescriptionAliasRowProbe(lookup.companyDescriptionProbes, k, k, v, '');
  }
  for (const [k, v] of legacy.bySku) lookup.companyBySku.set(k, v);
  return lookup;
}

export function scoreMatchNormalized(
  lineNorm: NormalizedPoLine,
  nameKey: string,
  codeKeys: string[],
): number {
  const { descKey: desc, skuKey: sku } = lineNorm;

  if (sku && codeKeys.includes(sku)) return 1;
  if (sku && nameKey === sku) return 0.95;
  if (desc && nameKey === desc) return 0.95;
  if (desc && (desc.includes(nameKey) || nameKey.includes(desc)) && nameKey.length >= 3) {
    const overlap = Math.min(desc.length, nameKey.length) / Math.max(desc.length, nameKey.length);
    return 0.55 + 0.35 * overlap;
  }
  for (const c of codeKeys) {
    if (c && desc.includes(c)) return 0.7;
  }
  return 0;
}

export function scoreMatch(line: { description: string; sku?: string | null }, r: CatalogRow): number {
  const lineNorm = normalizeLineForScoring(line);
  const name = normalizeKey(r.name);
  const codes = [r.sku, r.itemCode, r.barcode].filter(Boolean).map((c) => normalizeKey(String(c)));
  return scoreMatchNormalized(lineNorm, name, codes);
}

function scoreMatchAtIndexNormalized(
  lineNorm: NormalizedPoLine,
  index: CatalogMatchIndex,
  rowIndex: number,
): number {
  return scoreMatchNormalized(
    lineNorm,
    index.normName[rowIndex]!,
    index.normCodes[rowIndex]!,
  );
}

/** Deterministic ordering: score desc, name asc, id asc. */
export function compareCatalogCandidates(a: CatalogCandidate, b: CatalogCandidate): number {
  return b.score - a.score || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

function insertBoundedTopK(top: CatalogCandidate[], candidate: CatalogCandidate, k: number): void {
  if (top.length < k) {
    let pos = 0;
    while (pos < top.length && compareCatalogCandidates(top[pos]!, candidate) < 0) pos++;
    top.splice(pos, 0, candidate);
    return;
  }
  if (compareCatalogCandidates(candidate, top[k - 1]!) >= 0) return;
  let pos = 0;
  while (pos < top.length && compareCatalogCandidates(top[pos]!, candidate) < 0) pos++;
  top.splice(pos, 0, candidate);
  top.length = k;
}

export type CatalogScanResult = {
  topK: CatalogCandidate[];
  maxScore: number;
};

/** One full-catalogue pass: max score + bounded top-K (same ordering as full sort reference). */
export function scanCatalogScores(
  lineNorm: NormalizedPoLine,
  index: CatalogMatchIndex,
  k = 8,
): CatalogScanResult {
  const topK: CatalogCandidate[] = [];
  let maxScore = 0;
  const catalog = index.resources;

  for (let i = 0; i < catalog.length; i++) {
    const score = scoreMatchAtIndexNormalized(lineNorm, index, i);
    if (score > maxScore) maxScore = score;
    if (score >= SCORE_FLOOR) {
      const r = catalog[i]!;
      insertBoundedTopK(topK, { id: r.id, name: r.name, score }, k);
    }
  }

  return { topK, maxScore };
}

function scanCatalogScoresNoIndex(
  lineNorm: NormalizedPoLine,
  resources: CatalogRow[],
  k: number,
): CatalogScanResult {
  const topK: CatalogCandidate[] = [];
  let maxScore = 0;
  for (const r of resources) {
    const name = normalizeKey(r.name);
    const codes = normalizedCodesForRow(r);
    const score = scoreMatchNormalized(lineNorm, name, codes);
    if (score > maxScore) maxScore = score;
    if (score >= SCORE_FLOOR) {
      insertBoundedTopK(topK, { id: r.id, name: r.name, score }, k);
    }
  }
  return { topK, maxScore };
}

/** Brute-force reference top-K over a catalogue array (tests / benchmarks). */
export function rankCatalogCandidatesBruteForce(
  line: { description: string; sku?: string | null },
  resources: CatalogRow[],
  k = 8,
): CatalogCandidate[] {
  const scored = resources
    .map((r) => ({ id: r.id, name: r.name, score: scoreMatch(line, r) }))
    .filter((c) => c.score >= SCORE_FLOOR)
    .sort(compareCatalogCandidates);
  return scored.slice(0, k);
}

export function rankCatalogCandidates(
  line: { description: string; sku?: string | null },
  resources: CatalogRow[],
  k = 8,
  index?: CatalogMatchIndex,
): CatalogCandidate[] {
  const lineNorm = normalizeLineForScoring(line);
  if (index) {
    return scanCatalogScores(lineNorm, index, k).topK;
  }
  return scanCatalogScoresNoIndex(lineNorm, resources, k).topK;
}

const EMPTY_CANDIDATES: CatalogCandidate[] = [];

function suggestionsForMatch(
  lineNorm: NormalizedPoLine,
  index: CatalogMatchIndex,
  mode: 'always' | 'when_needed',
  needsSuggestions: boolean,
  k: number,
): CatalogCandidate[] {
  if (mode === 'when_needed' && !needsSuggestions) return EMPTY_CANDIDATES;
  return scanCatalogScores(lineNorm, index, k).topK;
}

export function resolveAliasResourceId(
  line: { description: string; sku?: string | null },
  lookup: InboundAliasLookup,
  customerId?: string | null,
  lineNorm?: NormalizedPoLine,
  catalogNameForResource?: (resourceId: string) => string | null,
): ResolveAliasOutcome {
  const norm = lineNorm ?? normalizeLineForScoring(line);
  const descKey = norm.descKey;
  const skuRaw = line.sku?.trim();
  const skuKey = norm.skuKey;
  const skuRawText = skuRaw ?? '';

  const aliasIdFor = (scope: 'customer' | 'company', aliasKey: string | null) =>
    aliasKey ? lookup.aliasIdByKey.get(`${scope}:${aliasKey}`) ?? null : null;

  if (customerId) {
    if (skuKey) {
      const skuHit = lookupAliasMap(lookup.customerBySku, skuKey, skuRawText);
      if (skuHit) {
        const aliasKey = `sku:${skuHit.matchedKey}`;
        return {
          resourceId: skuHit.resourceId,
          method: 'CUSTOMER_ALIAS',
          aliasKey,
          aliasId: aliasIdFor('customer', aliasKey),
        };
      }
    }
    const customerDescCandidates = collectDescriptionAliasCandidates(
      lookup.customerByDescription,
      lookup.customerDescriptionProbes,
      descKey,
      line.description,
    );
    const customerCatalogName =
      customerDescCandidates.length > 0 && catalogNameForResource
        ? catalogNameForResource(customerDescCandidates[0]!.resourceId)
        : null;
    const customerDesc = pickDescriptionAliasCandidate(
      customerDescCandidates,
      line.description,
      customerCatalogName,
      lookup.aliasSpecById,
    );
    if (customerDesc.ambiguous) {
      return { ...customerDesc, method: 'CUSTOMER_ALIAS', customerScopeBlocked: true };
    }
    if (customerDesc.resourceId) {
      return { ...customerDesc, method: 'CUSTOMER_ALIAS' };
    }
  }

  if (skuKey) {
    const skuHit = lookupAliasMap(lookup.companyBySku, skuKey, skuRawText);
    if (skuHit) {
      const aliasKey = `sku:${skuHit.matchedKey}`;
      return {
        resourceId: skuHit.resourceId,
        method: 'COMPANY_ALIAS',
        aliasKey,
        aliasId: aliasIdFor('company', aliasKey),
      };
    }
  }
  const companyDescCandidates = collectDescriptionAliasCandidates(
    lookup.companyByDescription,
    lookup.companyDescriptionProbes,
    descKey,
    line.description,
  );
  const companyCatalogName =
    companyDescCandidates.length > 0 && catalogNameForResource
      ? catalogNameForResource(companyDescCandidates[0]!.resourceId)
      : null;
  const companyDesc = pickDescriptionAliasCandidate(
    companyDescCandidates,
    line.description,
    companyCatalogName,
    lookup.aliasSpecById,
  );
  if (companyDesc.ambiguous) {
    return { ...companyDesc, method: 'COMPANY_ALIAS' };
  }
  if (companyDesc.resourceId) {
    return { ...companyDesc, method: 'COMPANY_ALIAS' };
  }
  return { resourceId: null, method: null, aliasKey: null, aliasId: null };
}

function bandFromScore(score: number, method: InboundMatchMethod): InboundMatchBand {
  if (method === 'EXACT_SKU' || method === 'CUSTOMER_ALIAS' || method === 'COMPANY_ALIAS') {
    return 'HIGH';
  }
  if (score >= 0.9) return 'HIGH';
  if (score >= 0.7) return 'MEDIUM';
  return 'LOW';
}

export type InboundCatalogMatchBatchStats = {
  lineCount: number;
  catalogRows: number;
  indexBuildMs: number;
  matchMs: number;
  methodCounts: Partial<Record<InboundMatchMethod, number>>;
};

/** Match all PO lines sharing one pre-built index (one DB fetch + one index build per batch). */
export function matchInboundLinesToCatalog(
  lines: Array<{ description: string; sku?: string | null; keep?: boolean }>,
  resources: CatalogRow[],
  aliases: InboundAliasLookup | InboundAliasMaps | undefined,
  customerId: string | null | undefined,
  catalogIndex: CatalogMatchIndex,
  options?: Pick<CatalogMatchOptions, 'suggestions'>,
): { results: CatalogMatchResult[]; stats: InboundCatalogMatchBatchStats } {
  const matchStart = performance.now();
  const methodCounts: Partial<Record<InboundMatchMethod, number>> = {};
  const results = lines.map((line) => {
    const match = matchLineToCatalogTopK(line, resources, aliases, customerId, {
      index: catalogIndex,
      suggestions: options?.suggestions ?? 'when_needed',
    });
    if (match.matchMethod) {
      methodCounts[match.matchMethod] = (methodCounts[match.matchMethod] ?? 0) + 1;
    }
    return match;
  });
  return {
    results,
    stats: {
      lineCount: lines.length,
      catalogRows: resources.length,
      indexBuildMs: 0,
      matchMs: performance.now() - matchStart,
      methodCounts,
    },
  };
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
  const lineNorm = normalizeLineForScoring(line);

  const lookup: InboundAliasLookup =
    aliases && 'companyByDescription' in aliases
      ? aliases
      : aliasLookupFromLegacy(aliases as InboundAliasMaps | undefined);

  const catalogNameForResource = (resourceId: string) =>
    index.idToRow.get(resourceId)?.name ?? null;

  const aliasHit = resolveAliasResourceId(
    line,
    lookup,
    customerId,
    lineNorm,
    catalogNameForResource,
  );
  if (aliasHit.customerScopeBlocked) {
    const blockedReason = aliasHit.specConflictAmongCandidates
      ? 'Conflicting customer alias specifications — pick master SKU manually'
      : 'Ambiguous customer alias — pick master SKU manually';
    return {
      resourceId: null,
      resourceName: null,
      confidence: 0.5,
      unmatchedReason: blockedReason,
      catalogCandidates: suggestionsForMatch(lineNorm, index, suggestionMode, true, 8),
      matchMethod: 'CUSTOMER_ALIAS',
      matchBand: 'LOW',
      matchedViaAlias: true,
      specConflict: aliasHit.specConflictAmongCandidates,
    };
  }
  if (aliasHit.ambiguous && aliasHit.method) {
    const reason = aliasHit.specConflictAmongCandidates
      ? 'Conflicting alias specifications — pick master SKU manually'
      : 'Ambiguous alias match — pick master SKU manually';
    return {
      resourceId: null,
      resourceName: null,
      confidence: 0.5,
      unmatchedReason: reason,
      catalogCandidates: suggestionsForMatch(lineNorm, index, suggestionMode, true, 8),
      matchMethod: aliasHit.method,
      matchBand: 'LOW',
      matchedViaAlias: true,
      specConflict: aliasHit.specConflictAmongCandidates,
    };
  }
  if (aliasHit.resourceId && aliasHit.method) {
    const catalog = index.idToRow.get(aliasHit.resourceId);
    if (catalog) {
      const specStored = aliasHit.aliasId
        ? lookup.aliasSpecById.get(aliasHit.aliasId)
        : undefined;
      if (productSpecsConflict(line.description, catalog.name, specStored ?? undefined)) {
        return {
          resourceId: null,
          resourceName: null,
          confidence: 0.5,
          unmatchedReason: 'Specification conflict with verified alias — pick manually',
          catalogCandidates: suggestionsForMatch(lineNorm, index, suggestionMode, true, 8),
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
        catalogCandidates: suggestionsForMatch(lineNorm, index, suggestionMode, false, 8),
        matchMethod: aliasHit.method,
        matchBand: 'HIGH',
        matchedViaAlias: true,
        matchedAliasId: aliasHit.aliasId ?? undefined,
      };
    }
  }
  if (lineNorm.skuKey) {
    const exactId = index.codeToId.get(lineNorm.skuKey);
    const exact = exactId ? index.idToRow.get(exactId) : undefined;
    if (exact) {
      return {
        resourceId: exact.id,
        resourceName: exact.name,
        confidence: 1,
        unmatchedReason: null,
        catalogCandidates: suggestionsForMatch(lineNorm, index, suggestionMode, false, 8),
        matchMethod: 'EXACT_SKU',
        matchBand: 'HIGH',
      };
    }
  }

  const normalizedNameId =
    lineNorm.descKey.length >= 2 ? index.nameToId.get(lineNorm.descKey) : undefined;
  const normalizedNameHit = normalizedNameId ? index.idToRow.get(normalizedNameId) : undefined;
  if (normalizedNameHit) {
    return {
      resourceId: normalizedNameHit.id,
      resourceName: normalizedNameHit.name,
      confidence: 0.95,
      unmatchedReason: null,
      catalogCandidates: suggestionsForMatch(lineNorm, index, suggestionMode, false, 8),
      matchMethod: 'NORMALIZED_NAME',
      matchBand: 'HIGH',
    };
  }

  const { topK: candidates, maxScore } = scanCatalogScores(lineNorm, index, 8);
  if (candidates.length === 0) {
    return {
      resourceId: null,
      resourceName: null,
      confidence: maxScore,
      unmatchedReason: 'Not in master',
      catalogCandidates: [],
      matchMethod: 'UNMATCHED',
      matchBand: 'LOW',
    };
  }

  const top = candidates[0]!;
  const second = candidates[1];
  const close = candidates.filter((c) => top.score - c.score <= 0.05 && c.score >= SCORE_FLOOR);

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

  if (top.score >= SCORE_FLOOR && top.score < 0.9) {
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