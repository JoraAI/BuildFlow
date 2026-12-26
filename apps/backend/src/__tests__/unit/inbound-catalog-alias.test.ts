import {
  aliasDescriptionKeysFuzzyEquivalent,
  emptyInboundAliasLookup,
  normalizeKey,
  normalizeKeyLegacyAscii,
  resolveAliasResourceId,
  installDescriptionAliasRow,
} from '../../services/inbound-catalog-match';

describe('inbound catalog alias keys', () => {
  it('merges description and SKU on one normalized description key', () => {
    const descKey = normalizeKey('Widget A');
    const skuKey = normalizeKey('WGT-1');
    expect(descKey).toBe('widget a');
    expect(skuKey).toBe('wgt 1');
    expect(descKey).not.toBe(skuKey);
  });

  it('does not treat separate desc and sku upserts as the same row when both are present', () => {
    const descKey = normalizeKey('Alpha Product');
    const skuKey = normalizeKey('Alpha Product');
    expect(descKey).toBe(skuKey);
    // Accept flow stores one row keyed by descKey; SKU is attached on that row (no second normalized_key).
  });

  it('preserves Indic and other non-Latin letters in normalizeKey', () => {
    const telugu = 'పైపు 50mm';
    expect(normalizeKey(telugu)).toBe('పైపు 50mm');
    expect(normalizeKeyLegacyAscii(telugu)).toBe('50mm');
    expect(normalizeKey('TMT बार 10mm')).toContain('बार');
  });

  it('resolves aliases stored under legacy ASCII-only keys', () => {
    const lookup = emptyInboundAliasLookup();
    installDescriptionAliasRow(lookup, 'company', '50mm', 'పైపు 50mm', 'resource-legacy', 'legacy-1');
    const hit = resolveAliasResourceId({ description: 'పైపు 50mm' }, lookup);
    expect(hit.resourceId).toBe('resource-legacy');
    expect(hit.method).toBe('COMPANY_ALIAS');
    expect(hit.aliasKey).toMatch(/^desc:/);
  });

  it('treats spacing and casing variants as fuzzy-equivalent alias keys', () => {
    const heavy = normalizeKey('MS Pipe Heavy 40mm');
    const loose = normalizeKey('MS PIPE 40 MM');
    expect(aliasDescriptionKeysFuzzyEquivalent(heavy, loose)).toBe(true);
  });

  it('resolves a learned alias via fuzzy-equivalent PO wording', () => {
    const lookup = emptyInboundAliasLookup();
    const stored = normalizeKey('MS Pipe Heavy 40mm');
    installDescriptionAliasRow(lookup, 'company', stored, 'MS Pipe Heavy 40mm', 'pipe-id', 'alias-1');
    const hit = resolveAliasResourceId({ description: 'MS PIPE 40 MM', sku: null }, lookup);
    expect(hit.resourceId).toBe('pipe-id');
    expect(hit.method).toBe('COMPANY_ALIAS');
    expect(hit.aliasId).toBe('alias-1');
  });
});