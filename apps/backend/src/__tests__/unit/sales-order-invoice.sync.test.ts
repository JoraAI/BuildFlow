/**
 * Sales order status after partial invoicing.
 */
import { invoicedQtyForSoLine } from '../../services/sales-order-invoice.sync';

describe('invoicedQtyForSoLine', () => {
  it('prefers sales order line id', () => {
    const byLine = new Map([['line-1', 4]]);
    const byRes = new Map([['res-1', 99]]);
    expect(invoicedQtyForSoLine('line-1', 'res-1', byLine, byRes)).toBe(4);
  });

  it('falls back to resource id', () => {
    const byLine = new Map<string, number>();
    const byRes = new Map([['res-1', 3]]);
    expect(invoicedQtyForSoLine('line-1', 'res-1', byLine, byRes)).toBe(3);
  });
});