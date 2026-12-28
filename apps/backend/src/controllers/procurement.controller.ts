/**
 * BuildFlow - Procurement controller (thin handlers).
 */
import { INVENTORY_LIST_PAGE_MAX, INVENTORY_LIST_PAGE_SIZE } from '@buildflow/shared';
import type { Request, Response } from 'express';
import * as procurementService from '../services/procurement.service';
import { ok, created, okList, buildMeta } from '../utils/response';
import { recordAudit } from '../utils/audit';
import {
  canViewAmounts,
  canViewProcurementRates,
  maskStockMoneyFields,
} from '../utils/financial-mask';

export async function listRequisitions(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const projectId = req.params.id;
  const pageRaw = req.query.page;
  const limitRaw = req.query.limit;
  if (pageRaw != null && limitRaw != null) {
    const page = Math.max(1, parseInt(String(pageRaw), 10) || 1);
    const limit = Math.min(
      INVENTORY_LIST_PAGE_MAX,
      Math.max(1, parseInt(String(limitRaw), 10) || INVENTORY_LIST_PAGE_SIZE),
    );
    const result = await procurementService.listRequisitionsPaginated(
      companyId,
      userId,
      role,
      projectId,
      { page, limit },
    );
    return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
  }
  const data = await procurementService.listRequisitions(companyId, userId, role, projectId);
  return ok(res, data);
}

export async function createRequisition(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.createRequisition(
    companyId,
    userId,
    role,
    req.params.id,
    req.body,
  );
  await recordAudit({
    companyId,
    userId,
    action: 'CREATE',
    entityType: 'MaterialRequisition',
    entityId: data.id,
    newValue: { reqNumber: data.reqNumber, summary: `created purchase request ${data.reqNumber}` },
    ipAddress: req.ip,
  });
  return created(res, data);
}

export async function deleteRequisition(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.deleteRequisition(
    companyId,
    userId,
    role,
    req.params.id,
    req.params.requisitionId,
  );
  await recordAudit({
    companyId,
    userId,
    action: 'DELETE',
    entityType: 'MaterialRequisition',
    entityId: req.params.requisitionId,
    newValue: { summary: 'deleted purchase request' },
    ipAddress: req.ip,
  });
  return ok(res, data);
}

export async function submitRequisition(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.submitRequisition(
    companyId,
    userId,
    role,
    req.params.id,
    req.params.requisitionId,
  );
  await recordAudit({
    companyId,
    userId,
    action: 'SUBMIT',
    entityType: 'MaterialRequisition',
    entityId: data.id,
    newValue: { reqNumber: data.reqNumber, summary: `submitted purchase request ${data.reqNumber}` },
    ipAddress: req.ip,
  });
  return ok(res, data);
}

export async function approveRequisition(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.approveRequisition(
    companyId,
    userId,
    role,
    req.params.id,
    req.params.requisitionId,
  );
  await recordAudit({
    companyId,
    userId,
    action: 'APPROVE',
    entityType: 'MaterialRequisition',
    entityId: data.id,
    newValue: { reqNumber: data.reqNumber, summary: `approved purchase request ${data.reqNumber}` },
    ipAddress: req.ip,
  });
  return ok(res, data);
}

export async function createPO(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.createPO(companyId, userId, role, req.params.id, req.body);
  await recordAudit({
    companyId,
    userId,
    action: 'CREATE',
    entityType: 'PurchaseOrder',
    entityId: data.id,
    newValue: {
      poNumber: data.poNumber,
      totalAmount: data.totalAmount,
      summary: `created purchase order ${data.poNumber}`,
    },
    ipAddress: req.ip,
  });
  return created(res, data);
}

/** INVENTORY_HORIZONTAL_PLATFORM (Phase 4.4): approve a SUBMITTED inventory PO. */
export async function approvePO(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.approvePurchaseOrder(
    companyId,
    userId,
    role,
    req.params.id,
    req.params.poId,
  );
  await recordAudit({
    companyId,
    userId,
    action: 'APPROVE',
    entityType: 'PurchaseOrder',
    entityId: data.id,
    newValue: { poNumber: data.poNumber, summary: `approved purchase order ${data.poNumber}` },
    ipAddress: req.ip,
  });
  return ok(res, data);
}

export async function getNextDocumentNumbers(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.getNextDocumentNumbers(
    companyId,
    userId,
    role,
    req.params.id,
  );
  return ok(res, data);
}

export async function createGRN(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.createGRN(companyId, userId, role, req.params.id, req.body);
  await recordAudit({
    companyId,
    userId,
    action: 'CREATE',
    entityType: 'GoodsReceiptNote',
    entityId: data.id,
    newValue: { grnNumber: data.grnNumber, summary: `recorded GRN ${data.grnNumber}` },
    ipAddress: req.ip,
  });
  return created(res, data);
}

export async function listStock(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const locationId = typeof req.query.locationId === 'string' ? req.query.locationId : undefined;
  const data = await procurementService.listStock(companyId, userId, role, req.params.id, { locationId });
  return ok(res, data);
}

export async function getStockBalancesLite(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const locationId = typeof req.query.locationId === 'string' ? req.query.locationId : undefined;
  const resourceIdsRaw = req.query.resourceIds;
  let resourceIds: string[] | undefined;
  if (typeof resourceIdsRaw === 'string' && resourceIdsRaw.trim()) {
    resourceIds = resourceIdsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 100);
  }
  const data = await procurementService.getStockBalancesLite(companyId, userId, role, req.params.id, {
    locationId,
    resourceIds,
  });
  return ok(res, data);
}

export async function getStockSummary(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const locationId = typeof req.query.locationId === 'string' ? req.query.locationId : undefined;
  const pageRaw = req.query.page;
  const limitRaw = req.query.limit;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
  const canRates =
    (await canViewProcurementRates(companyId, role)) || (await canViewAmounts(companyId, role));

  const maskRows = (rows: procurementService.StockSummaryRow[]): procurementService.StockSummaryRow[] =>
    canRates
      ? rows
      : (rows.map((row) =>
          maskStockMoneyFields(row as unknown as Record<string, unknown>, false),
        ) as unknown as procurementService.StockSummaryRow[]);

  if (pageRaw != null && limitRaw != null) {
    const page = Math.max(1, parseInt(String(pageRaw), 10) || 1);
    const limit = Math.min(
      INVENTORY_LIST_PAGE_MAX,
      Math.max(1, parseInt(String(limitRaw), 10) || INVENTORY_LIST_PAGE_SIZE),
    );
    const result = await procurementService.listStockSummaryPaginated(
      companyId,
      userId,
      role,
      req.params.id,
      { locationId, page, limit, search: search || undefined },
    );
    const meta = {
      ...buildMeta(result.page, result.limit, result.total),
      ...(result.totalOnHandUnits != null ? { totalOnHandUnits: result.totalOnHandUnits } : {}),
    };
    return okList(res, maskRows(result.rows), meta);
  }

  const data = await procurementService.getStockSummary(companyId, userId, role, req.params.id, { locationId });
  return ok(res, maskRows(data));
}

export async function listStockMovements(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const resourceId = typeof req.query.resourceId === 'string' ? req.query.resourceId : undefined;
  const locationId = typeof req.query.locationId === 'string' ? req.query.locationId : undefined;
  const limit =
    typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : undefined;
  const data = await procurementService.listStockMovements(companyId, userId, role, req.params.id, {
    resourceId,
    locationId,
    limit: Number.isFinite(limit) ? limit : undefined,
  });
  return ok(res, data);
}

export async function issueStock(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.issueStockManual(
    companyId,
    userId,
    role,
    req.params.id,
    req.body,
  );
  await recordAudit({
    companyId,
    userId,
    action: 'CREATE',
    entityType: 'StockMovement',
    entityId: data.movementId,
    newValue: {
      type: 'OUT',
      resourceId: data.resourceId,
      quantity: data.quantityIssued,
      notes: data.notes,
      summary: `issued stock (${data.quantityIssued})`,
    },
    ipAddress: req.ip,
  });
  return created(res, data);
}

export async function getBoqShortfalls(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.getBoqShortfalls(companyId, userId, role, req.params.id);
  return ok(res, data);
}

export async function generateIndentsFromBoq(req: Request, res: Response) {
  const { companyId, id: userId, role } = req.user!;
  const data = await procurementService.generateIndentsFromBoq(
    companyId,
    userId,
    role,
    req.params.id,
  );
  await recordAudit({
    companyId,
    userId,
    action: 'CREATE',
    entityType: 'MaterialRequisition',
    entityId: req.params.id,
    newValue: {
      source: 'BOQ_UPDATE',
      created: data.created,
      reqNumbers: data.reqNumbers,
      summary: `generated ${data.created} purchase request(s) from BOQ`,
    },
    ipAddress: req.ip,
  });
  return created(res, data);
}
