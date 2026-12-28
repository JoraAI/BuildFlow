/**
 * BuildFlow - Transaction engine controller (INVENTORY_HORIZONTAL_PLATFORM Phase 2).
 * Thin request handlers for sales orders, delivery challans, returns and notes.
 */
import { NextFunction, Request, Response } from 'express';
import * as salesOrderService from '../services/sales-order.service';
import * as returnService from '../services/return.service';
import { INVENTORY_LIST_PAGE_MAX, INVENTORY_LIST_PAGE_SIZE } from '@buildflow/shared';
import { ok, created, okList, buildMeta } from '../utils/response';

function parseInventoryListQuery(req: Request) {
  const pageRaw = req.query.page;
  const limitRaw = req.query.limit;
  if (pageRaw == null || limitRaw == null) return null;
  return {
    page: Math.max(1, parseInt(String(pageRaw), 10) || 1),
    limit: Math.min(
      INVENTORY_LIST_PAGE_MAX,
      Math.max(1, parseInt(String(limitRaw), 10) || INVENTORY_LIST_PAGE_SIZE),
    ),
    search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
    status: typeof req.query.status === 'string' ? req.query.status.trim() : undefined,
  };
}

/* ── Sales orders ─────────────────────────────────────────────────── */
export async function listSalesOrders(req: Request, res: Response, next: NextFunction) {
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
      const result = await salesOrderService.listSalesOrdersPaginated(companyId, userId, role, {
        page,
        limit,
        search: search || undefined,
        status: status || undefined,
      });
      return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
    }
    ok(res, await salesOrderService.listSalesOrders(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}
export async function getSalesOrder(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await salesOrderService.getSalesOrder(req.user!.companyId, req.user!.id, req.user!.role, req.params.id));
  } catch (err) {
    next(err);
  }
}
export async function createSalesOrder(req: Request, res: Response, next: NextFunction) {
  try {
    created(res, await salesOrderService.createSalesOrder(req.user!.companyId, req.user!.id, req.user!.role, req.body));
  } catch (err) {
    next(err);
  }
}
export async function updateSalesOrderStatus(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await salesOrderService.updateSalesOrderStatus(req.user!.companyId, req.user!.id, req.user!.role, req.params.id, req.body.action, {
      advanceRefunded: req.body.advanceRefunded,
      refundMethod: req.body.refundMethod,
    }));
  } catch (err) {
    next(err);
  }
}
export async function createScheduledSale(req: Request, res: Response, next: NextFunction) {
  try {
    created(res, await salesOrderService.createScheduledSale(req.user!.companyId, req.user!.id, req.user!.role, req.body));
  } catch (err) {
    next(err);
  }
}
export async function listScheduledOrders(req: Request, res: Response, next: NextFunction) {
  try {
    const { from, to } = req.query as { from: string; to: string };
    ok(res, await salesOrderService.listScheduledOrders(req.user!.companyId, req.user!.id, req.user!.role, { from, to }));
  } catch (err) {
    next(err);
  }
}
export async function getUpcomingDeliveries(req: Request, res: Response, next: NextFunction) {
  try {
    const limit = Number((req.query as { limit?: string }).limit) || 30;
    ok(res, await salesOrderService.getUpcomingDeliveries(req.user!.companyId, req.user!.id, req.user!.role, limit));
  } catch (err) {
    next(err);
  }
}
export async function getCommittedQuantities(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await salesOrderService.getCommittedQuantities(req.user!.companyId, req.user!.id, req.user!.role));
  } catch (err) {
    next(err);
  }
}
export async function fulfillScheduledOrder(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await salesOrderService.fulfillScheduledOrder(req.user!.companyId, req.user!.id, req.user!.role, req.params.id, {
        locationId: typeof req.body?.locationId === 'string' ? req.body.locationId : undefined,
      }),
    );
  } catch (err) {
    next(err);
  }
}
export async function rescheduleSalesOrder(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await salesOrderService.rescheduleSalesOrder(req.user!.companyId, req.user!.id, req.user!.role, req.params.id, req.body.deliveryDate),
    );
  } catch (err) {
    next(err);
  }
}
export async function createInvoiceFromSalesOrder(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await salesOrderService.createInvoiceFromSalesOrder(req.user!.companyId, req.user!.id, req.user!.role, {
        ...req.body,
        salesOrderId: req.params.id,
      }),
    );
  } catch (err) {
    next(err);
  }
}

/* ── Delivery challans ────────────────────────────────────────────── */
export async function listDeliveryChallans(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const pq = parseInventoryListQuery(req);
    if (pq) {
      const result = await salesOrderService.listDeliveryChallansPaginated(companyId, userId, role, {
        page: pq.page,
        limit: pq.limit,
        search: pq.search || undefined,
        status: pq.status || undefined,
      });
      return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
    }
    ok(res, await salesOrderService.listDeliveryChallans(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}
export async function createDeliveryChallan(req: Request, res: Response, next: NextFunction) {
  try {
    created(res, await salesOrderService.createDeliveryChallan(req.user!.companyId, req.user!.id, req.user!.role, req.body));
  } catch (err) {
    next(err);
  }
}
export async function dispatchDeliveryChallan(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await salesOrderService.dispatchDeliveryChallan(
      req.user!.companyId,
      req.user!.id,
      req.user!.role,
      req.params.id,
      { locationId: typeof req.body?.locationId === 'string' ? req.body.locationId : undefined },
    ));
  } catch (err) {
    next(err);
  }
}
export async function deliverDeliveryChallan(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await salesOrderService.deliverDeliveryChallan(req.user!.companyId, req.user!.id, req.user!.role, req.params.id));
  } catch (err) {
    next(err);
  }
}
export async function recordChallanReturn(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await salesOrderService.recordChallanReturn(
        req.user!.companyId,
        req.user!.id,
        req.user!.role,
        req.params.id,
        req.body,
      ),
    );
  } catch (err) {
    next(err);
  }
}

/* ── Returns ──────────────────────────────────────────────────────── */
export async function createSalesReturn(req: Request, res: Response, next: NextFunction) {
  try {
    created(res, await returnService.createSalesReturn(req.user!.companyId, req.user!.id, req.user!.role, req.body));
  } catch (err) {
    next(err);
  }
}
export async function validateReturnScan(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await returnService.validateReturnScan(
        req.user!.companyId,
        req.user!.id,
        req.user!.role,
        req.body,
      ),
    );
  } catch (err) {
    next(err);
  }
}

export async function approveSalesReturn(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await returnService.approveSalesReturn(
        req.user!.companyId,
        req.user!.id,
        req.user!.role,
        req.params.id,
        req.body,
      ),
    );
  } catch (err) {
    next(err);
  }
}

export async function listSalesReturns(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const pq = parseInventoryListQuery(req);
    if (pq) {
      const result = await returnService.listSalesReturnsPaginated(companyId, userId, role, {
        page: pq.page,
        limit: pq.limit,
        search: pq.search || undefined,
        status: pq.status || undefined,
      });
      return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
    }
    ok(res, await returnService.listSalesReturns(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}
export async function createPurchaseReturn(req: Request, res: Response, next: NextFunction) {
  try {
    created(res, await returnService.createPurchaseReturn(req.user!.companyId, req.user!.id, req.user!.role, req.body));
  } catch (err) {
    next(err);
  }
}
export async function listPurchaseReturns(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const pq = parseInventoryListQuery(req);
    if (pq) {
      const result = await returnService.listPurchaseReturnsPaginated(companyId, userId, role, {
        page: pq.page,
        limit: pq.limit,
        search: pq.search || undefined,
        status: pq.status || undefined,
      });
      return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
    }
    ok(res, await returnService.listPurchaseReturns(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}

/* ── Notes ────────────────────────────────────────────────────────── */
export async function listCreditNotes(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const pq = parseInventoryListQuery(req);
    if (pq) {
      const result = await returnService.listCreditNotesPaginated(companyId, userId, role, {
        page: pq.page,
        limit: pq.limit,
        search: pq.search || undefined,
        status: pq.status || undefined,
      });
      return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
    }
    ok(res, await returnService.listCreditNotes(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}
export async function listDebitNotes(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const pq = parseInventoryListQuery(req);
    if (pq) {
      const result = await returnService.listDebitNotesPaginated(companyId, userId, role, {
        page: pq.page,
        limit: pq.limit,
        search: pq.search || undefined,
        status: pq.status || undefined,
      });
      return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
    }
    ok(res, await returnService.listDebitNotes(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}
/* INVENTORY_HORIZONTAL_PLATFORM (Phase 5.4): note issuance DRAFT → ISSUED. */
export async function issueCreditNote(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await returnService.issueCreditNote(req.user!.companyId, req.user!.id, req.user!.role, req.params.id));
  } catch (err) {
    next(err);
  }
}
export async function issueDebitNote(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await returnService.issueDebitNote(req.user!.companyId, req.user!.id, req.user!.role, req.params.id));
  } catch (err) {
    next(err);
  }
}
