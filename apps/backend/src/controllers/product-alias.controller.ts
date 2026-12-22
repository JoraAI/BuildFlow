import type { Request, Response } from 'express';
import { asyncHandler } from '../utils/async-handler';
import {
  approveCompanyAlias,
  createProductAlias,
  getCustomerAliasInsights,
  getMasterSkuAliasInsights,
  getProductAliasDashboard,
  listAliasConflicts,
  listAliasLearningActivity,
  listProductAliases,
  patchProductAlias,
  promoteCustomerAliasToCompany,
} from '../services/product-alias-intelligence.service';

export const dashboard = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const days = Number(req.query.days ?? 30);
  const data = await getProductAliasDashboard(companyId, days);
  res.json({ success: true, data });
});

export const listGet = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const data = await listProductAliases(companyId, req.query as never);
  res.json({ success: true, data });
});

export const learning = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 30);
  const data = await listAliasLearningActivity(companyId, page, pageSize, {
    customerId: req.query.customerId as string | undefined,
    resourceId: req.query.resourceId as string | undefined,
  });
  res.json({ success: true, data });
});

export const conflicts = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const data = await listAliasConflicts(companyId);
  res.json({ success: true, data });
});

export const customerInsights = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const data = await getCustomerAliasInsights(companyId, req.params.customerId!);
  res.json({ success: true, data });
});

export const masterSkuInsights = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const data = await getMasterSkuAliasInsights(companyId, req.params.resourceId!);
  res.json({ success: true, data });
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const userId = req.user!.id;
  const data = await createProductAlias(companyId, userId, req.body);
  res.status(201).json({ success: true, data });
});

export const patch = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const userId = req.user!.id;
  const data = await patchProductAlias(companyId, userId, req.params.id!, req.body);
  res.json({ success: true, data });
});

export const approve = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const userId = req.user!.id;
  const data = await approveCompanyAlias(companyId, userId, req.params.id!);
  res.json({ success: true, data });
});

export const promote = asyncHandler(async (req: Request, res: Response) => {
  const companyId = req.user!.companyId;
  const userId = req.user!.id;
  const data = await promoteCustomerAliasToCompany(companyId, userId, req.body.aliasId);
  res.json({ success: true, data });
});