import { parseProductSpecs, productSpecsConflict } from '../../services/product-spec-parse';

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
});