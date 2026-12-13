/**
 * BuildFlow - Transaction engine routes (INVENTORY_HORIZONTAL_PLATFORM Phase 2).
 *
 * Mounted at /api/inventory/transactions and gated to the INVENTORY plan via the
 * `sales_orders` feature flag - construction tenants get 403.
 */
import { Router } from 'express';
import * as transactionController from '../controllers/transaction.controller';
import { authenticateToken, requireRole } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { requireInventoryFeature } from '../middleware/module-gate';
import { idSchema } from '@buildflow/shared';
import {
  createSalesOrderSchema,
  createScheduledSaleSchema,
  rescheduleSalesOrderSchema,
  salesOrderScheduleQuerySchema,
  salesOrderActionSchema,
  createDeliveryChallanSchema,
  createDeliveryRunSchema,
  dispatchDeliveryRunSchema,
  listDeliveryRunsQuerySchema,
  updateDeliveryRunSchema,
  patchDeliveryRunTransportSchema,
  deliveryRunConflictsQuerySchema,
  updateChallanTentativeDeliverySchema,
  createInvoiceFromSalesOrderSchema,
  createInvoiceFromChallanSchema,
  createSalesReturnSchema,
  createPurchaseReturnSchema,
  validateReturnScanSchema,
  approveSalesReturnSchema,
  recordChallanReturnSchema,
} from '@buildflow/shared';
import { Role } from '@buildflow/shared';
import { z } from 'zod';

export const transactionRouter = Router();

transactionRouter.use(authenticateToken);
transactionRouter.use(requireInventoryFeature('sales_orders'));

const canManage = requireRole(Role.OWNER, Role.INVENTORY_MANAGER);
const idParams = z.object({ id: idSchema });

// Sales orders
transactionRouter.get('/sales-orders', transactionController.listSalesOrders);
transactionRouter.post('/sales-orders', canManage, validate({ body: createSalesOrderSchema }), transactionController.createSalesOrder);
// Scheduled deliveries (checkout "delivery later") - static paths BEFORE /:id.
transactionRouter.post('/sales-orders/scheduled', canManage, validate({ body: createScheduledSaleSchema }), transactionController.createScheduledSale);
transactionRouter.get('/sales-orders/schedule', validate({ query: salesOrderScheduleQuerySchema }), transactionController.listScheduledOrders);
transactionRouter.get('/sales-orders/schedule/upcoming', transactionController.getUpcomingDeliveries);
transactionRouter.get('/sales-orders/schedule/committed', transactionController.getCommittedQuantities);
transactionRouter.post(
  '/sales-orders/:id/fulfill',
  canManage,
  validate({ params: idParams, body: z.object({ locationId: z.string().uuid().optional() }) }),
  transactionController.fulfillScheduledOrder,
);
transactionRouter.patch(
  '/sales-orders/:id/delivery-date',
  canManage,
  validate({ params: idParams, body: rescheduleSalesOrderSchema }),
  transactionController.rescheduleSalesOrder,
);
transactionRouter.get('/sales-orders/:id', validate({ params: idParams }), transactionController.getSalesOrder);
transactionRouter.post('/sales-orders/:id/action', canManage, validate({ params: idParams, body: salesOrderActionSchema }), transactionController.updateSalesOrderStatus);
transactionRouter.post('/sales-orders/:id/invoice', canManage, validate({ params: idParams, body: createInvoiceFromSalesOrderSchema }), transactionController.createInvoiceFromSalesOrder);

// Delivery runs (multi-customer / multi-vehicle) — static paths before :id challans
transactionRouter.get('/delivery-runs/open-shipments', transactionController.listOpenShipments);
transactionRouter.get(
  '/delivery-runs/conflicts',
  validate({ query: deliveryRunConflictsQuerySchema }),
  transactionController.listDeliveryRunConflicts,
);
transactionRouter.get(
  '/delivery-runs',
  validate({ query: listDeliveryRunsQuerySchema }),
  transactionController.listDeliveryRuns,
);
transactionRouter.post(
  '/delivery-runs',
  canManage,
  validate({ body: createDeliveryRunSchema }),
  transactionController.createDeliveryRun,
);
transactionRouter.get(
  '/delivery-runs/:id',
  validate({ params: idParams }),
  transactionController.getDeliveryRun,
);
transactionRouter.patch(
  '/delivery-runs/:id',
  canManage,
  validate({ params: idParams, body: updateDeliveryRunSchema }),
  transactionController.updateDeliveryRun,
);
transactionRouter.patch(
  '/delivery-runs/:id/transport',
  canManage,
  validate({ params: idParams, body: patchDeliveryRunTransportSchema }),
  transactionController.patchDeliveryRunTransport,
);
transactionRouter.post(
  '/delivery-runs/:id/cancel',
  canManage,
  validate({ params: idParams }),
  transactionController.cancelDeliveryRun,
);
transactionRouter.post(
  '/delivery-runs/:id/dispatch',
  canManage,
  validate({ params: idParams, body: dispatchDeliveryRunSchema }),
  transactionController.dispatchDeliveryRun,
);

// Delivery challans
transactionRouter.get('/delivery-challans', transactionController.listDeliveryChallans);
transactionRouter.post('/delivery-challans', canManage, validate({ body: createDeliveryChallanSchema }), transactionController.createDeliveryChallan);
transactionRouter.post(
  '/delivery-challans/:id/dispatch',
  canManage,
  validate({ params: idParams, body: z.object({ locationId: z.string().uuid().optional() }) }),
  transactionController.dispatchDeliveryChallan,
);
transactionRouter.post('/delivery-challans/:id/deliver', canManage, validate({ params: idParams }), transactionController.deliverDeliveryChallan);
transactionRouter.post(
  '/delivery-challans/:id/return',
  canManage,
  validate({ params: idParams, body: recordChallanReturnSchema }),
  transactionController.recordChallanReturn,
);
transactionRouter.post(
  '/delivery-challans/:id/invoice',
  canManage,
  validate({ params: idParams, body: createInvoiceFromChallanSchema }),
  transactionController.createInvoiceFromDeliveryChallan,
);
transactionRouter.patch(
  '/delivery-challans/:id/tentative-delivery',
  canManage,
  validate({ params: idParams, body: updateChallanTentativeDeliverySchema }),
  transactionController.updateDeliveryChallanTentativeDelivery,
);

// Returns
transactionRouter.get('/returns/sales', transactionController.listSalesReturns);
transactionRouter.post('/returns/sales', canManage, validate({ body: createSalesReturnSchema }), transactionController.createSalesReturn);
transactionRouter.post(
  '/returns/sales/:id/approve',
  canManage,
  validate({ params: idParams, body: approveSalesReturnSchema }),
  transactionController.approveSalesReturn,
);
transactionRouter.post(
  '/returns/validate-scan',
  canManage,
  validate({ body: validateReturnScanSchema }),
  transactionController.validateReturnScan,
);
transactionRouter.get('/returns/purchase', transactionController.listPurchaseReturns);
transactionRouter.post('/returns/purchase', canManage, validate({ body: createPurchaseReturnSchema }), transactionController.createPurchaseReturn);

// Notes
transactionRouter.get('/notes/credit', transactionController.listCreditNotes);
transactionRouter.get('/notes/debit', transactionController.listDebitNotes);
// INVENTORY_HORIZONTAL_PLATFORM (Phase 5.4): issue a DRAFT note so Tally exports it.
transactionRouter.post('/notes/credit/:id/issue', canManage, validate({ params: idParams }), transactionController.issueCreditNote);
transactionRouter.post('/notes/debit/:id/issue', canManage, validate({ params: idParams }), transactionController.issueDebitNote);
