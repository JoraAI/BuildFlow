/**
 * BuildFlow - Inventory GTM controller (INVENTORY_HORIZONTAL_PLATFORM Phase 9).
 * 9.1 Customer price lists · 9.2 Quote → SO · 9.3 printable PDFs · 9.4 reminders.
 */
import { INVENTORY_LIST_PAGE_MAX, INVENTORY_LIST_PAGE_SIZE } from '@buildflow/shared';
import { NextFunction, Request, Response } from 'express';
import {
  upsertCustomerPrice,
  deleteCustomerPrice,
  listCustomerPrices,
  listEffectiveRatesForCustomer,
} from '../services/price-list.service';
import {
  createQuote,
  listQuotes,
  listQuotesPaginated,
  getQuotePipelineSummary,
  getQuote,
  updateQuoteStatus,
  createSalesOrderFromQuote,
} from '../services/quote.service';
import { remindOverdueInvoice } from '../services/inventory-alerts.service';
import {
  reportSalesOrder,
  reportDeliveryChallan,
  reportGoodsReceipt,
  reportQuote,
  reportCreditNote,
  reportDebitNote,
} from '../services/pdf-report.service';
import { ok, created, okList, buildMeta } from '../utils/response';
import { recordAudit } from '../utils/audit';

/* ── 9.1 Customer price lists ─────────────────────────────────────── */

export async function upsertPrice(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId } = req.user!;
    const row = await upsertCustomerPrice(companyId, req.body);
    created(res, row);
  } catch (err) {
    next(err);
  }
}

export async function listPrices(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId } = req.user!;
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId : undefined;
    const rows = await listCustomerPrices(companyId, customerId);
    ok(res, rows);
  } catch (err) {
    next(err);
  }
}

export async function listEffectiveRates(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId } = req.user!;
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId : undefined;
    const rows = await listEffectiveRatesForCustomer(companyId, customerId);
    ok(res, rows);
  } catch (err) {
    next(err);
  }
}

export async function deletePrice(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId } = req.user!;
    const result = await deleteCustomerPrice(companyId, req.params.id);
    await recordAudit({
      companyId,
      userId,
      action: 'DELETE',
      entityType: 'CustomerPrice',
      entityId: req.params.id,
      newValue: result,
      ipAddress: req.ip,
    });
    ok(res, result);
  } catch (err) {
    next(err);
  }
}

/* ── 9.2 Quote → Sales Order ──────────────────────────────────────── */

export async function createQuoteCtrl(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const quote = await createQuote(companyId, userId, role, req.body);
    created(res, quote);
  } catch (err) {
    next(err);
  }
}

export async function getQuoteCtrl(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await getQuote(companyId, userId, role, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function quotePipelineSummaryCtrl(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await getQuotePipelineSummary(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}

export async function listQuotesCtrl(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const pageRaw = req.query.page;
    const limitRaw = req.query.limit;
    if (pageRaw != null && limitRaw != null) {
      const page = Math.max(1, parseInt(String(pageRaw), 10) || 1);
      const limit = Math.min(
        INVENTORY_LIST_PAGE_MAX,
        Math.max(1, parseInt(String(limitRaw), 10) || INVENTORY_LIST_PAGE_SIZE),
      );
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
      const result = await listQuotesPaginated(companyId, userId, role, {
        page,
        limit,
        search: search || undefined,
        status: status || undefined,
      });
      return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
    }
    const quotes = await listQuotes(companyId, userId, role);
    ok(res, quotes);
  } catch (err) {
    next(err);
  }
}

export async function quoteAction(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const quote = await updateQuoteStatus(companyId, userId, role, req.params.id, req.body.action);
    ok(res, quote);
  } catch (err) {
    next(err);
  }
}

export async function quoteToSalesOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const result = await createSalesOrderFromQuote(companyId, userId, role, req.params.id);
    created(res, result);
  } catch (err) {
    next(err);
  }
}

/* ── 9.4 Payment reminders ────────────────────────────────────────── */

export async function remindInvoice(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId } = req.user!;
    await remindOverdueInvoice(companyId, req.params.id);
    await recordAudit({
      companyId,
      userId,
      action: 'CREATE',
      entityType: 'Notification',
      entityId: `remind-${req.params.id}`,
      newValue: { type: 'INVENTORY_OVERDUE_INVOICE' },
      ipAddress: req.ip,
    });
    ok(res, { reminded: true });
  } catch (err) {
    next(err);
  }
}

/* ── 9.3 Printable PDFs (SO / DC / GRN) ───────────────────────────── */

function sendPdf(res: Response, result: { buffer: Buffer; filename: string }) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${result.filename}"`);
  return res.status(200).send(result.buffer);
}

export async function salesOrderPdf(req: Request, res: Response, next: NextFunction) {
  try {
    sendPdf(res, await reportSalesOrder(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function deliveryChallanPdf(req: Request, res: Response, next: NextFunction) {
  try {
    sendPdf(res, await reportDeliveryChallan(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function goodsReceiptPdf(req: Request, res: Response, next: NextFunction) {
  try {
    sendPdf(res, await reportGoodsReceipt(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function quotePdf(req: Request, res: Response, next: NextFunction) {
  try {
    sendPdf(res, await reportQuote(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function creditNotePdf(req: Request, res: Response, next: NextFunction) {
  try {
    sendPdf(res, await reportCreditNote(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function debitNotePdf(req: Request, res: Response, next: NextFunction) {
  try {
    sendPdf(res, await reportDebitNote(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}
