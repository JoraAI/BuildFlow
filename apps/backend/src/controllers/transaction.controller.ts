/**
 * BuildFlow - Transaction engine controller (INVENTORY_HORIZONTAL_PLATFORM Phase 2).
 * Thin request handlers for sales orders, delivery challans, returns and notes.
 */
import { NextFunction, Request, Response } from 'express';
import * as salesOrderService from '../services/sales-order.service';
import * as deliveryRunService from '../services/delivery-run.service';
import * as returnService from '../services/return.service';
import { ok, created } from '../utils/response';

/* ── Sales orders ─────────────────────────────────────────────────── */
export async function listSalesOrders(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await salesOrderService.listSalesOrders(req.user!.companyId, req.user!.id, req.user!.role));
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
    ok(res, await salesOrderService.listDeliveryChallans(req.user!.companyId, req.user!.id, req.user!.role));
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
export async function createInvoiceFromDeliveryChallan(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await salesOrderService.createInvoiceFromDeliveryChallan(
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

/* ── Delivery runs (multi-customer / multi-vehicle) ───────────────── */
export async function listOpenShipments(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await deliveryRunService.listOpenShipments(req.user!.companyId, req.user!.id, req.user!.role));
  } catch (err) {
    next(err);
  }
}
export async function createDeliveryRun(req: Request, res: Response, next: NextFunction) {
  try {
    created(res, await deliveryRunService.createDeliveryRun(req.user!.companyId, req.user!.id, req.user!.role, req.body));
  } catch (err) {
    next(err);
  }
}
export async function dispatchDeliveryRun(req: Request, res: Response, next: NextFunction) {
  try {
    const dispatchedAt =
      req.body?.dispatchedAt instanceof Date
        ? req.body.dispatchedAt
        : typeof req.body?.dispatchedAt === 'string'
          ? new Date(req.body.dispatchedAt)
          : undefined;
    ok(
      res,
      await deliveryRunService.dispatchDeliveryRun(req.user!.companyId, req.user!.id, req.user!.role, req.params.id!, {
        locationId: typeof req.body?.locationId === 'string' ? req.body.locationId : undefined,
        dispatchedAt,
      }),
    );
  } catch (err) {
    next(err);
  }
}

export async function listDeliveryRuns(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await deliveryRunService.listDeliveryRuns(req.user!.companyId, req.user!.id, req.user!.role, req.query as never),
    );
  } catch (err) {
    next(err);
  }
}

export async function getDeliveryRun(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await deliveryRunService.getDeliveryRun(req.user!.companyId, req.user!.id, req.user!.role, req.params.id!),
    );
  } catch (err) {
    next(err);
  }
}

export async function updateDeliveryRun(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await deliveryRunService.updateDeliveryRun(
        req.user!.companyId,
        req.user!.id,
        req.user!.role,
        req.params.id!,
        req.body,
      ),
    );
  } catch (err) {
    next(err);
  }
}

export async function patchDeliveryRunTransport(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await deliveryRunService.patchDeliveryRunTransport(
        req.user!.companyId,
        req.user!.id,
        req.user!.role,
        req.params.id!,
        req.body,
      ),
    );
  } catch (err) {
    next(err);
  }
}

export async function cancelDeliveryRun(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await deliveryRunService.cancelDeliveryRun(req.user!.companyId, req.user!.id, req.user!.role, req.params.id!),
    );
  } catch (err) {
    next(err);
  }
}

export async function listDeliveryRunConflicts(req: Request, res: Response, next: NextFunction) {
  try {
    ok(
      res,
      await deliveryRunService.listDeliveryRunConflicts(
        req.user!.companyId,
        req.user!.id,
        req.user!.role,
        req.query as never,
      ),
    );
  } catch (err) {
    next(err);
  }
}

export async function updateDeliveryChallanTentativeDelivery(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    ok(
      res,
      await salesOrderService.updateDeliveryChallanTentativeDelivery(
        req.user!.companyId,
        req.user!.id,
        req.user!.role,
        req.params.id!,
        req.body.tentativeDeliveryAt ?? null,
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
    ok(res, await returnService.listSalesReturns(req.user!.companyId, req.user!.id, req.user!.role));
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
    ok(res, await returnService.listPurchaseReturns(req.user!.companyId, req.user!.id, req.user!.role));
  } catch (err) {
    next(err);
  }
}

/* ── Notes ────────────────────────────────────────────────────────── */
export async function listCreditNotes(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await returnService.listCreditNotes(req.user!.companyId, req.user!.id, req.user!.role));
  } catch (err) {
    next(err);
  }
}
export async function listDebitNotes(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await returnService.listDebitNotes(req.user!.companyId, req.user!.id, req.user!.role));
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
