import { mailroomStockShortfallLineUnits } from '../../services/mailroom-dispatch-reconciliation.service';

describe('mailroomStockShortfallLineUnits', () => {
  it('reports no shortage when stock-out covers dispatch qty', () => {
    const r = mailroomStockShortfallLineUnits(10, 10, 1);
    expect(r.stockOutQty).toBe(10);
    expect(r.shortageQty).toBe(0);
  });

  it('converts base stock-out back to line units with pack factor', () => {
    const r = mailroomStockShortfallLineUnits(5, 50, 10);
    expect(r.stockOutQty).toBe(5);
    expect(r.shortageQty).toBe(0);
  });

  it('flags warehouse shortfall when dispatch exceeds stock-out', () => {
    const r = mailroomStockShortfallLineUnits(10, 4, 1);
    expect(r.stockOutQty).toBe(4);
    expect(r.shortageQty).toBe(6);
  });
});