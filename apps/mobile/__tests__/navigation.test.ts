/**
 * Navigation utility unit tests.
 */
import {
  parseReturnTo,
  withReturnTo,
  inventoryBillDetailHref,
  inventoryInvoiceDetailHref,
  inventoryStockItemHref,
  inventoryListHref,
  inventorySalesHref,
  inventoryInvoicesHref,
  inventoryMaterialsHref,
} from '@/utils/navigation-paths';
import { isNestedAppRoute } from '@/constants/navigation';

describe('parseReturnTo', () => {
  it('decodes encoded returnTo param', () => {
    const encoded = encodeURIComponent('/inventory/sales?q=Acme');
    expect(parseReturnTo(encoded)).toBe('/inventory/sales?q=Acme');
  });

  it('returns null for missing param', () => {
    expect(parseReturnTo(undefined)).toBeNull();
  });
});

describe('withReturnTo', () => {
  it('appends returnTo query', () => {
    expect(withReturnTo('/inventory/bills/b1', '/inventory/bills')).toContain('returnTo=');
  });
});

describe('inventory href helpers', () => {
  it('builds inventory bill/invoice detail under /inventory', () => {
    expect(inventoryBillDetailHref('bid', '/inventory/bills')).toContain('/inventory/bills/bid');
    expect(inventoryInvoiceDetailHref('iid', '/inventory/invoices')).toContain(
      '/inventory/invoices/iid',
    );
  });

  it('builds inventory stock item href', () => {
    expect(inventoryStockItemHref('rid')).toBe('/inventory/stock/rid');
    expect(inventoryStockItemHref('rid', 'loc1')).toBe('/inventory/stock/rid?locationId=loc1');
  });

  it('builds inventory list hrefs and omits empty/ALL params', () => {
    expect(inventoryListHref('/inventory/sales')).toBe('/inventory/sales');
    expect(inventorySalesHref({ q: 'Acme', tab: 'orders', status: 'ALL' })).toBe(
      '/inventory/sales?q=Acme&tab=orders',
    );
    expect(inventoryInvoicesHref({ status: 'OVERDUE', focus: 'inv1' })).toBe(
      '/inventory/invoices?status=OVERDUE&focus=inv1',
    );
    expect(inventoryMaterialsHref({ q: 'cement bag' })).toBe('/inventory/materials?q=cement+bag');
  });
});

describe('isNestedAppRoute', () => {
  it('treats inventory list hubs as top-level', () => {
    expect(isNestedAppRoute('/inventory/sales')).toBe(false);
    expect(isNestedAppRoute('/inventory/materials')).toBe(false);
  });

  it('treats inventory detail routes as nested', () => {
    expect(isNestedAppRoute('/inventory/stock/res-1')).toBe(true);
    expect(isNestedAppRoute('/inventory/bills/bill-1')).toBe(true);
  });
});