/**
 * GST / TDS calculation unit tests.
 */
import { calculateGST, resolveCgstSgstRates, round2 } from '../../services/gst.service';

describe('resolveCgstSgstRates', () => {
  it('splits GST 50/50 by default', () => {
    expect(resolveCgstSgstRates(5)).toEqual({ cgstRate: 2.5, sgstRate: 2.5, gstRate: 5 });
  });

  it('uses unequal overrides as source of truth', () => {
    expect(resolveCgstSgstRates(18, 5, 4)).toEqual({ cgstRate: 5, sgstRate: 4, gstRate: 9 });
  });
});

describe('calculateGST', () => {
  it('forces zero tax for NON_GST (Bill of Supply)', () => {
    const result = calculateGST({
      subtotal: 10_000,
      gstRate: 18,
      tdsEnabled: false,
      tdsRate: 0,
      companyState: 'Telangana',
      clientState: 'Telangana',
      taxMode: 'NON_GST',
    });
    expect(result.gstAmount).toBe(0);
    expect(result.cgstAmount).toBe(0);
    expect(result.sgstAmount).toBe(0);
    expect(result.igstAmount).toBe(0);
    expect(result.netPayable).toBe(10_000);
  });

  it('applies CGST/SGST rate overrides intra-state', () => {
    const result = calculateGST({
      subtotal: 10_000,
      gstRate: 5,
      tdsEnabled: false,
      tdsRate: 0,
      companyState: 'Telangana',
      clientState: 'Telangana',
      cgstRate: 2,
      sgstRate: 3,
    });
    expect(result.cgstAmount).toBe(200);
    expect(result.sgstAmount).toBe(300);
    expect(result.igstAmount).toBe(0);
    expect(result.gstAmount).toBe(500);
  });

  it('splits CGST+SGST for intra-state (Telangana)', () => {
    const result = calculateGST({
      subtotal: 100_000,
      gstRate: 18,
      tdsEnabled: false,
      tdsRate: 2,
      companyState: 'Telangana',
      clientState: 'Telangana',
    });
    expect(result.isIntraState).toBe(true);
    expect(result.cgstAmount).toBe(9000);
    expect(result.sgstAmount).toBe(9000);
    expect(result.igstAmount).toBe(0);
    expect(result.netPayable).toBe(118_000);
  });

  it('applies IGST for inter-state', () => {
    const result = calculateGST({
      subtotal: 50_000,
      gstRate: 18,
      tdsEnabled: false,
      tdsRate: 2,
      companyState: 'Telangana',
      clientState: 'Maharashtra',
    });
    expect(result.isIntraState).toBe(false);
    expect(result.igstAmount).toBe(9000);
    expect(result.cgstAmount).toBe(0);
    expect(result.netPayable).toBe(59_000);
  });

  it('deducts TDS 194C when enabled', () => {
    const result = calculateGST({
      subtotal: 100_000,
      gstRate: 18,
      tdsEnabled: true,
      tdsRate: 2,
      companyState: 'Telangana',
      clientState: 'Telangana',
    });
    expect(result.tdsAmount).toBe(2000);
    expect(result.netPayable).toBe(round2(118_000 - 2000));
  });

  it('defaults to IGST when client state missing', () => {
    const result = calculateGST({
      subtotal: 10_000,
      gstRate: 18,
      tdsEnabled: false,
      tdsRate: 2,
      companyState: 'Telangana',
    });
    expect(result.igstAmount).toBe(1800);
    expect(result.isIntraState).toBe(false);
  });
});
