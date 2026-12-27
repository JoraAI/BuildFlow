/**
 * Inbound customer POs — /api/inventory/inbound-orders
 */
import { Router } from 'express';
import * as ctrl from '../controllers/inbound-order.controller';
import { authenticateToken, requireRole } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { requireInventoryFeature } from '../middleware/module-gate';
import { Role } from '@buildflow/shared';
import {
  inboundOrderUploadSchema,
  inboundOrderListQuerySchema,
  inboundOrderIdParamsSchema,
  patchInboundOrderSchema,
  emailInboxSettingsSchema,
  patchMailroomShipBySchema,
  patchMailroomLaneSchema,
  patchMailroomPartialReasonSchema,
  mailroomBoardQuerySchema,
  mailroomDispatchReconciliationQuerySchema,
  externalInvoiceUploadSchema,
  applyExternalInvoiceSchema,
  confirmMailroomDispatchSchema,
  directVehicleDispatchSchema,
  externalInvoiceDocumentIdParamsSchema,
} from '@buildflow/shared';

export const inboundOrderRouter = Router();

inboundOrderRouter.use(authenticateToken);
inboundOrderRouter.use(requireInventoryFeature('stock_adjustments'));

const canManage = requireRole(Role.OWNER, Role.INVENTORY_MANAGER);
const ownerOnly = requireRole(Role.OWNER);

inboundOrderRouter.get('/', canManage, validate({ query: inboundOrderListQuerySchema }), ctrl.list);
inboundOrderRouter.get('/email-inbox', canManage, ctrl.emailSettings);
inboundOrderRouter.put(
  '/email-inbox',
  ownerOnly,
  validate({ body: emailInboxSettingsSchema }),
  ctrl.saveEmailSettings,
);
inboundOrderRouter.post('/email-inbox/test', ownerOnly, ctrl.testEmail);
inboundOrderRouter.post('/email-inbox/skip-history', ownerOnly, ctrl.skipEmailHistory);
inboundOrderRouter.post('/email-inbox/stop', ownerOnly, ctrl.stopEmailInbox);
inboundOrderRouter.get('/whatsapp', canManage, ctrl.waStatus);
inboundOrderRouter.post('/whatsapp/qr', ownerOnly, ctrl.waQr);
inboundOrderRouter.post('/whatsapp/disconnect', ownerOnly, ctrl.waDisconnect);

inboundOrderRouter.post('/upload', canManage, validate({ body: inboundOrderUploadSchema }), ctrl.upload);
inboundOrderRouter.get(
  '/mailroom-board/export.csv',
  canManage,
  validate({ query: mailroomBoardQuerySchema.partial() }),
  ctrl.exportMailroomBoard,
);
inboundOrderRouter.get(
  '/mailroom-board/export.xlsx',
  canManage,
  validate({ query: mailroomBoardQuerySchema.partial() }),
  ctrl.exportMailroomBoardWorkbook,
);
inboundOrderRouter.get(
  '/mailroom-board',
  canManage,
  validate({ query: mailroomBoardQuerySchema.partial() }),
  ctrl.mailroomBoard,
);
inboundOrderRouter.get('/mailroom-board/po/:salesOrderId', canManage, ctrl.mailroomPoDetail);
inboundOrderRouter.patch(
  '/mailroom-board/partial-reason',
  canManage,
  validate({ body: patchMailroomPartialReasonSchema }),
  ctrl.patchMailroomPartialReason,
);
inboundOrderRouter.patch(
  '/mailroom-board/ship-by',
  canManage,
  validate({ body: patchMailroomShipBySchema }),
  ctrl.patchMailroomShipBy,
);
inboundOrderRouter.patch(
  '/mailroom-board/lane',
  canManage,
  validate({ body: patchMailroomLaneSchema }),
  ctrl.patchMailroomLane,
);
inboundOrderRouter.post(
  '/mailroom-board/external-invoice',
  canManage,
  validate({ body: externalInvoiceUploadSchema }),
  ctrl.uploadExternalInvoice,
);
inboundOrderRouter.post(
  '/mailroom-board/mailroom-dispatch/:documentId/confirm',
  canManage,
  validate({ params: externalInvoiceDocumentIdParamsSchema, body: confirmMailroomDispatchSchema }),
  ctrl.confirmMailroomDispatch,
);
inboundOrderRouter.post(
  '/mailroom-board/mailroom-dispatch/:documentId/reject',
  canManage,
  validate({ params: externalInvoiceDocumentIdParamsSchema }),
  ctrl.rejectMailroomDispatch,
);
inboundOrderRouter.post(
  '/mailroom-board/direct-dispatch',
  canManage,
  validate({ body: directVehicleDispatchSchema }),
  ctrl.directVehicleDispatch,
);
inboundOrderRouter.post(
  '/mailroom-board/external-invoice/:documentId/apply',
  canManage,
  validate({ params: externalInvoiceDocumentIdParamsSchema, body: applyExternalInvoiceSchema }),
  ctrl.applyExternalInvoice,
);
inboundOrderRouter.get(
  '/mailroom-board/dispatch-stock-reconciliation/export.csv',
  canManage,
  validate({ query: mailroomDispatchReconciliationQuerySchema.partial() }),
  ctrl.exportMailroomDispatchStockReconciliation,
);
inboundOrderRouter.get(
  '/mailroom-board/dispatch-stock-reconciliation',
  canManage,
  validate({ query: mailroomDispatchReconciliationQuerySchema.partial() }),
  ctrl.mailroomDispatchStockReconciliation,
);
inboundOrderRouter.get('/:id', canManage, validate({ params: inboundOrderIdParamsSchema }), ctrl.getOne);
inboundOrderRouter.patch(
  '/:id',
  canManage,
  validate({ params: inboundOrderIdParamsSchema, body: patchInboundOrderSchema }),
  ctrl.patch,
);
inboundOrderRouter.post('/:id/accept', canManage, validate({ params: inboundOrderIdParamsSchema }), ctrl.accept);
inboundOrderRouter.post('/:id/reject', canManage, validate({ params: inboundOrderIdParamsSchema }), ctrl.reject);
inboundOrderRouter.delete('/:id', canManage, validate({ params: inboundOrderIdParamsSchema }), ctrl.remove);
