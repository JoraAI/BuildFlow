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
});