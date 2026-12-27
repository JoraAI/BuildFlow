/**
 * Inbound customer PO controller.
 */
import { NextFunction, Request, Response } from 'express';
import {
  listInboundOrders,
  getInboundOrder,
  uploadInboundOrder,
  patchInboundOrder,
  acceptInboundOrder,
  rejectInboundOrder,
  deleteInboundOrder,
  getEmailInboxSettings,
  saveEmailInboxSettings,
  skipEmailInboxHistory,
  disableEmailInbox,
  testEmailInboxConnection,
  getWhatsAppBridgeStatus,
  requestWhatsAppQr,
  disconnectWhatsAppBridge,
} from '../services/inbound-order.service';
import {
  applyExternalInvoice as applyExternalInvoiceService,
  confirmMailroomDispatch as confirmMailroomDispatchService,
  directVehicleDispatch as directVehicleDispatchService,
  getMailroomBoard,
  exportMailroomBoardCsv,
  exportMailroomBoardXlsx,
  patchMailroomPartialReason as patchMailroomPartialReasonService,
  getMailroomPoDetail,
  patchMailroomLane as patchMailroomLaneService,
  patchMailroomShipBy as patchMailroomShipByService,
  rejectMailroomDispatch as rejectMailroomDispatchService,
  uploadExternalInvoice as uploadExternalInvoiceService,
} from '../services/inbound-mailroom.service';
import {
  exportMailroomDispatchStockReconciliationCsv,
  getMailroomDispatchStockReconciliation,
} from '../services/mailroom-dispatch-reconciliation.service';
import { ok, created } from '../utils/response';
import { recordAudit } from '../utils/audit';

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const rows = await listInboundOrders(companyId, userId, role, req.query as never);
    ok(res, rows);
  } catch (err) {
    next(err);
  }
}

export async function getOne(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const row = await getInboundOrder(companyId, userId, role, req.params.id!);
    ok(res, row);
  } catch (err) {
    next(err);
  }
}

export async function upload(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const row = await uploadInboundOrder(companyId, userId, role, req.body);
    await recordAudit({
      companyId,
      userId,
      action: 'CREATE',
      entityType: 'InboundOrderMessage',
      entityId: row.id,
      newValue: { channel: row.channel, status: row.status },
    });
    created(res, row);
  } catch (err) {
    next(err);
  }
}

export async function patch(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const row = await patchInboundOrder(companyId, userId, role, req.params.id!, req.body);
    ok(res, row);
  } catch (err) {
    next(err);
  }
}

export async function accept(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const row = await acceptInboundOrder(companyId, userId, role, req.params.id!);
    await recordAudit({
      companyId,
      userId,
      action: 'UPDATE',
      entityType: 'InboundOrderMessage',
      entityId: row.id,
      newValue: { status: 'ACCEPTED', salesOrderId: row.salesOrderId },
    });
    ok(res, row);
  } catch (err) {
    next(err);
  }
}

export async function reject(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const row = await rejectInboundOrder(companyId, userId, role, req.params.id!);
    ok(res, row);
  } catch (err) {
    next(err);
  }
}

export async function remove(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const row = await deleteInboundOrder(companyId, userId, role, req.params.id!);
    await recordAudit({
      companyId,
      userId,
      action: 'DELETE',
      entityType: 'InboundOrderMessage',
      entityId: row.id,
      newValue: { salesOrderId: row.salesOrderId },
    });
    ok(res, row);
  } catch (err) {
    next(err);
  }
}

export async function emailSettings(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await getEmailInboxSettings(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}

export async function saveEmailSettings(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await saveEmailInboxSettings(companyId, userId, role, req.body));
  } catch (err) {
    next(err);
  }
}

export async function testEmail(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await testEmailInboxConnection(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}

export async function skipEmailHistory(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await skipEmailInboxHistory(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}

export async function stopEmailInbox(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await disableEmailInbox(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}

export async function waStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await getWhatsAppBridgeStatus(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}

export async function waQr(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await requestWhatsAppQr(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}

export async function waDisconnect(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await disconnectWhatsAppBridge(companyId, userId, role));
  } catch (err) {
    next(err);
  }
}

export async function mailroomBoard(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await getMailroomBoard(companyId, userId, role, req.query as never));
  } catch (err) {
    next(err);
  }
}

export async function exportMailroomBoard(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const csv = await exportMailroomBoardCsv(companyId, userId, role, req.query as never);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="po-mailroom.csv"');
    res.status(200).send(csv);
  } catch (err) {
    next(err);
  }
}

export async function exportMailroomBoardWorkbook(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const buffer = await exportMailroomBoardXlsx(companyId, userId, role, req.query as never);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="po-mailroom.xlsx"');
    res.status(200).send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function mailroomDispatchStockReconciliation(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await getMailroomDispatchStockReconciliation(companyId, userId, role, req.query as never));
  } catch (err) {
    next(err);
  }
}

export async function exportMailroomDispatchStockReconciliation(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const csv = await exportMailroomDispatchStockReconciliationCsv(companyId, userId, role, req.query as never);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mailroom-dispatch-stock.csv"');
    res.status(200).send(csv);
  } catch (err) {
    next(err);
  }
}

export async function mailroomPoDetail(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const salesOrderId = req.params.salesOrderId as string;
    ok(res, await getMailroomPoDetail(companyId, userId, role, salesOrderId));
  } catch (err) {
    next(err);
  }
}

export async function patchMailroomPartialReason(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await patchMailroomPartialReasonService(companyId, userId, role, req.body));
  } catch (err) {
    next(err);
  }
}

export async function patchMailroomShipBy(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await patchMailroomShipByService(companyId, userId, role, req.body));
  } catch (err) {
    next(err);
  }
}

export async function patchMailroomLane(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await patchMailroomLaneService(companyId, userId, role, req.body));
  } catch (err) {
    next(err);
  }
}

export async function uploadExternalInvoice(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await uploadExternalInvoiceService(companyId, userId, role, req.body));
  } catch (err) {
    next(err);
  }
}

export async function applyExternalInvoice(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const { documentId } = req.params as { documentId: string };
    ok(res, await applyExternalInvoiceService(companyId, userId, role, documentId, req.body));
  } catch (err) {
    next(err);
  }
}

export async function confirmMailroomDispatch(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const { documentId } = req.params as { documentId: string };
    ok(res, await confirmMailroomDispatchService(companyId, userId, role, documentId, req.body));
  } catch (err) {
    next(err);
  }
}

export async function rejectMailroomDispatch(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const { documentId } = req.params as { documentId: string };
    ok(res, await rejectMailroomDispatchService(companyId, userId, role, documentId));
  } catch (err) {
    next(err);
  }
}

export async function directVehicleDispatch(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    ok(res, await directVehicleDispatchService(companyId, userId, role, req.body));
  } catch (err) {
    next(err);
  }
}
