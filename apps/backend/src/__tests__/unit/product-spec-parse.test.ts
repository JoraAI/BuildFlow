import {
  parseProductSpecs,
  productSpecsConflict,
  productSpecsPairConflict,
} from '../../services/product-spec-parse';

describe('product-spec-parse', () => {
  it('extracts diameter mm from description', () => {
    const s = parseProductSpecs('MS PIPE 40MM');
    expect(s.diameterMm).toBe(40);
  });

  it('detects thickness conflict between line and catalog', () => {
    expect(
      productSpecsConflict('MS Pipe 40mm 3mm thick', 'MS Pipe 40mm 2mm thick'),
    ).toBe(true);
  });

  it('allows match when thickness missing on one side', () => {
    expect(productSpecsConflict('MS Pipe 40mm', 'MS Pipe 40mm 2mm thick')).toBe(false);
  });

  it('detects grade conflicts independently of stored snapshot', () => {
    const stored = parseProductSpecs('Bar Grade 53');
    expect(productSpecsConflict('Bar Grade 43', 'Master Bar', stored)).toBe(true);
  });

  it('detects schedule conflicts', () => {
    expect(productSpecsPairConflict(parseProductSpecs('Pipe Sch 40'), parseProductSpecs('Pipe Sch 80'))).toBe(
      true,
    );
  });

  it('extracts length in metres as millimetres', () => {
    expect(parseProductSpecs('TMT Bar 12m').lengthMm).toBe(12000);
    expect(parseProductSpecs('Rod 6 metre').lengthMm).toBe(6000);
  });

  it('does not treat bare mm as length', () => {
    const s = parseProductSpecs('MS Pipe 40mm');
    expect(s.lengthMm).toBeUndefined();
    expect(s.diameterMm).toBe(40);
  });

  it('prefers explicit diameter over generic mm token', () => {
    const s = parseProductSpecs('Pipe dia 50mm 3mm thick');
    expect(s.diameterMm).toBe(50);
    expect(s.thicknessMm).toBe(3);
  });

  it('stores catalogue M-code as mCode and legacy unitToken', () => {
    const s = parseProductSpecs('Item M003606005');
    expect(s.mCode).toBe('M003606005');
    expect(s.unitToken).toBe('M003606005');
  });

  it('does not invent length from ambiguous wording', () => {
    expect(parseProductSpecs('12 mm rod').lengthMm).toBeUndefined();
    expect(parseProductSpecs('length 40').lengthMm).toBeUndefined();
  });

  it('mCode conflict is detected between snapshots', () => {
    expect(
      productSpecsPairConflict(
        parseProductSpecs('M003606005'),
        parseProductSpecs('M003606006'),
      ),
    ).toBe(true);
  });
});