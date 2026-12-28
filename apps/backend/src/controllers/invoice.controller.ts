/**
 * BuildFlow - Invoice controller (thin handlers).
 */
import type { NextFunction, Request, Response } from 'express';
import { INVENTORY_LIST_PAGE_MAX, INVENTORY_LIST_PAGE_SIZE, type Role } from '@buildflow/shared';
import * as invoiceService from '../services/invoice.service';
import { ok, created, okList, buildMeta } from '../utils/response';
import { recordAudit } from '../utils/audit';
import { ApiError } from '../utils/errors';

/** Project-scoped routes use :id; company-wide list may use ?projectId= */
function resolveProjectId(req: Request): string | undefined {
  return (req.params.id as string | undefined) ?? (req.query.projectId as string | undefined);
}

function accessOf(req: Request): invoiceService.ProjectAccessCtx {
  return { userId: req.user!.id, role: req.user!.role as Role };
}

export async function list(req: Request, res: Response) {
  const companyId = req.user!.companyId;
  const projectId = resolveProjectId(req);
  const status = req.query.status as string | undefined;
  const pageRaw = req.query.page;
  const limitRaw = req.query.limit;
  if (pageRaw != null && limitRaw != null) {
    const page = Math.max(1, parseInt(String(pageRaw), 10) || 1);
    const limit = Math.min(
      INVENTORY_LIST_PAGE_MAX,
      Math.max(1, parseInt(String(limitRaw), 10) || INVENTORY_LIST_PAGE_SIZE),
    );
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
    const result = await invoiceService.listInvoicesPaginated(companyId, accessOf(req), {
      projectId,
      status,
      search: search || undefined,
      page,
      limit,
    });
    return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
  }
  const data = await invoiceService.listInvoices(companyId, accessOf(req), projectId, status);
  return ok(res, data);
}

export async function get(req: Request, res: Response) {
  const data = await invoiceService.getInvoice(req.user!.companyId, req.params.id, accessOf(req));
  return ok(res, data);
}

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const { companyId, id: userId, role } = req.user!;
    const projectId = (req.body.projectId as string | undefined) ?? (req.params.id as string | undefined);
    const data = await invoiceService.createInvoice(companyId, userId, role, {
      ...req.body,
      projectId,
    });
    await recordAudit({
      companyId,
      userId,
      action: 'CREATE',
      entityType: 'Invoice',
      entityId: data.id,
      newValue: { invoiceNumber: data.invoiceNumber, total: data.total },
      ipAddress: req.ip,
    });
    // FIX: createInvoice can now throw (e.g. Phase 2.5 credit-limit BLOCK) - the
    // invoice routes don't use asyncHandler, so route errors through next().
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function update(req: Request, res: Response) {
  const { companyId, id: userId } = req.user!;
  const data = await invoiceService.updateInvoice(companyId, req.params.id, accessOf(req), req.body);
  await recordAudit({
    companyId,
    userId,
    action: 'UPDATE',
    entityType: 'Invoice',
    entityId: data.id,
    newValue: { invoiceNumber: data.invoiceNumber, total: data.total },
    ipAddress: req.ip,
  });
  return ok(res, data);
}

export async function send(req: Request, res: Response) {
  const { companyId, id: userId } = req.user!;
  const data = await invoiceService.sendInvoice(companyId, req.params.id, accessOf(req));
  await recordAudit({
    companyId,
    userId,
    action: 'SEND',
    entityType: 'Invoice',
    entityId: data.id,
    newValue: { status: data.status },
    ipAddress: req.ip,
  });
  return ok(res, data);
}

export async function recordPayment(req: Request, res: Response) {
  const { companyId, id: userId } = req.user!;
  const data = await invoiceService.recordPayment(
    companyId,
    userId,
    req.params.id,
    req.body,
    accessOf(req),
  );
  void recordAudit({
    companyId,
    userId,
    action: 'CUSTOM',
    entityType: 'Invoice',
    entityId: data.id,
    newValue: {
      status: data.status,
      paidAmount: data.paidAmount,
      summary: `recorded invoice payment (status ${data.status})`,
    },
    ipAddress: req.ip,
  });
  return ok(res, data);
}

export async function remove(req: Request, res: Response) {
  const { companyId, id: userId } = req.user!;
  // Only ACCOUNTANT, PM, OWNER can delete drafts
  if (req.user!.role === 'SUPERVISOR') {
    throw ApiError.forbidden('Supervisors cannot delete invoices');
  }
  const data = await invoiceService.deleteInvoice(companyId, req.params.id, accessOf(req));
  await recordAudit({
    companyId,
    userId,
    action: 'DELETE',
    entityType: 'Invoice',
    entityId: data.id,
    ipAddress: req.ip,
  });
  return ok(res, { id: data.id });
}
