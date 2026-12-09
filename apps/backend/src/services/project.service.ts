/**
 * BuildFlow - Project service (business logic).
 *
 * CRUD + WBS + summary stats. All queries are auto-scoped by company_id via
 * the ALS Prisma middleware; we still pass companyId explicitly for clarity.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { recordAudit } from '../utils/audit';
import { withCache, invalidateCache, cacheKeys } from '../utils/cache';
import { Role } from '@buildflow/shared';
import type {
  CreateProjectInput,
  UpdateProjectInput,
  ProjectQueryInput,
  CreateWbsItemInput,
  UpdateWbsItemInput,
} from '@buildflow/shared';
import { assertPlanAllowsProject } from './plan-enforcement.service';

const ERP_UNAVAILABLE = 'Not available on enterprise IM branch';

// Project summary is recomputed-heavy; cache for 2 min per spec.
const SUMMARY_TTL = 2 * 60;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function toDateOrNull(d?: string): Date | null {
  return d ? new Date(d) : null;
}

function canDelete(role: Role): boolean {
  return role === Role.OWNER;
}

/* ------------------------------------------------------------------ */
/* Projects CRUD                                                       */
/* ------------------------------------------------------------------ */

export async function listProjects(companyId: string, userId: string, role: Role, query: ProjectQueryInput) {
  const { page, limit, status, type, search, excludeTemporary } = query;
  const where: Prisma.ProjectWhereInput = {
    companyId,
    isDeleted: false,
  };
  if (excludeTemporary) {
    where.isTemporary = false;
  }
  if (role !== Role.OWNER && role !== Role.ACCOUNTANT) {
    const memberIds = await prisma.projectMember.findMany({
      where: { userId, project: { companyId, isDeleted: false } },
      select: { projectId: true },
    });
    where.id = { in: memberIds.map((m) => m.projectId) };
  }
  if (status) where.status = status;
  if (type) where.type = type;
  if (search) {
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { code: { contains: search, mode: 'insensitive' } },
      { clientName: { contains: search, mode: 'insensitive' } },
    ];
  }

  const [rows, total] = await Promise.all([
    prisma.project.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.project.count({ where }),
  ]);

  return { rows, total, page, limit };
}

export async function getProject(companyId: string, id: string) {
  const project = await prisma.project.findFirst({
    where: { id, companyId, isDeleted: false },
  });
  if (!project) throw ApiError.notFound('Project not found');
  return project;
}

export async function createProject(
  companyId: string,
  userId: string,
  input: CreateProjectInput,
  ipAddress?: string,
) {
  // SUB-PLAN1: Enforce plan project limit before creating
  await assertPlanAllowsProject(companyId);

  // Check unique code within company
  const existing = await prisma.project.findFirst({
    where: { companyId, code: input.code, isDeleted: false },
    select: { id: true },
  });
  if (existing) throw ApiError.conflict('Project code already exists in this company');

  const project = await prisma.project.create({
    data: {
      companyId,
      name: input.name,
      code: input.code,
      type: input.type,
      status: input.status ?? undefined,
      clientName: input.clientName,
      clientContact: input.clientContact ?? null,
      locationLat: input.locationLat ?? null,
      locationLng: input.locationLng ?? null,
      locationAddress: input.locationAddress ?? null,
      startDate: toDateOrNull(input.startDate),
      endDate: toDateOrNull(input.endDate),
      budget: input.budget ?? 0,
      createdBy: userId,
    },
  });

  const creator = await prisma.user.findFirst({
    where: { id: userId, companyId },
    select: { role: true },
  });
  if (creator) {
    await prisma.projectMember.create({
      data: { projectId: project.id, userId, role: creator.role },
    });
  }

  await recordAudit({
    companyId,
    userId,
    action: 'CREATE',
    entityType: 'project',
    entityId: project.id,
    newValue: { name: project.name, code: project.code },
    ipAddress,
  });

  return project;
}

export async function updateProject(
  companyId: string,
  userId: string,
  id: string,
  input: UpdateProjectInput,
  ipAddress?: string,
) {
  const existing = await getProject(companyId, id);

  const updated = await prisma.project.update({
    where: { id },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.code !== undefined && { code: input.code }),
      ...(input.type !== undefined && { type: input.type }),
      ...(input.status !== undefined && { status: input.status }),
      ...(input.clientName !== undefined && { clientName: input.clientName }),
      ...(input.clientContact !== undefined && { clientContact: input.clientContact }),
      ...(input.locationLat !== undefined && { locationLat: input.locationLat }),
      ...(input.locationLng !== undefined && { locationLng: input.locationLng }),
      ...(input.locationAddress !== undefined && { locationAddress: input.locationAddress }),
      ...(input.startDate !== undefined && { startDate: toDateOrNull(input.startDate) }),
      ...(input.endDate !== undefined && { endDate: toDateOrNull(input.endDate) }),
      ...(input.budget !== undefined && { budget: input.budget }),
    },
  });

  await invalidateCache(cacheKeys.projectSummary(companyId, id), cacheKeys.dashboard(companyId));

  await recordAudit({
    companyId,
    userId,
    action: 'UPDATE',
    entityType: 'project',
    entityId: id,
    oldValue: { name: existing.name, status: existing.status },
    newValue: { name: updated.name, status: updated.status },
    ipAddress,
  });

  return updated;
}

export async function deleteProject(
  companyId: string,
  userId: string,
  role: Role,
  id: string,
  ipAddress?: string,
) {
  if (!canDelete(role)) throw ApiError.forbidden('Only owners can delete projects');

  await getProject(companyId, id);

  // INVENTORY_PRODUCT: the default STORE project is the tenant's only project
  // and cannot be soft-deleted / cancelled.
  const company = await prisma.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { defaultProjectId: true },
  });
  if (company.defaultProjectId === id) {
    throw ApiError.forbidden('The default store project cannot be deleted. Upgrade to a construction plan to manage multiple projects.');
  }

  // Soft delete
  await prisma.project.update({
    where: { id },
    data: { isDeleted: true },
  });

  await invalidateCache(cacheKeys.projectSummary(companyId, id), cacheKeys.dashboard(companyId));

  await recordAudit({
    companyId,
    userId,
    action: 'DELETE',
    entityType: 'project',
    entityId: id,
    ipAddress,
  });
}

/* ------------------------------------------------------------------ */
/* Project Summary                                                     */
/* ------------------------------------------------------------------ */

export async function getProjectSummary(companyId: string, id: string) {
  return withCache(cacheKeys.projectSummary(companyId, id), SUMMARY_TTL, () =>
    loadProjectSummary(companyId, id),
  );
}

async function loadProjectSummary(companyId: string, id: string) {
  const project = await getProject(companyId, id);

  // IM branch: no tasks/estimates — summary is bill/budget only.
  const billsAgg = await prisma.bill.aggregate({
    where: { projectId: id, companyId, status: { in: ['APPROVED', 'PAID'] } },
    _sum: { total: true, paidAmount: true },
  });
  const committedSpend = Number(billsAgg._sum.total ?? 0);
  const paidSpend = Number(billsAgg._sum.paidAmount ?? 0);
  const budget = Number(project.budget ?? 0);
  const budgetUtilization = budget > 0 ? Math.round((committedSpend / budget) * 100) : 0;

  return {
    plannedProgressPct: 0,
    actualProgressPct: 0,
    scheduleVarianceDays: 0,
    budgetUtilizationPct: budgetUtilization,
    tasksOverdueCount: 0,
    approvedEstimateTotal: 0,
    estimateVsActualVariance: 0,
    committedSpend,
    paidSpend,
  };
}

/* ------------------------------------------------------------------ */
/* WBS (construction ERP — stubbed on IM branch)                       */
/* ------------------------------------------------------------------ */

export async function getWbsTree(_companyId: string, _projectId: string): Promise<unknown[]> {
  throw new Error(ERP_UNAVAILABLE);
}

export async function createWbsItem(
  _companyId: string,
  _userId: string,
  _projectId: string,
  _input: CreateWbsItemInput,
  _ipAddress?: string,
): Promise<never> {
  throw new Error(ERP_UNAVAILABLE);
}

export async function updateWbsItem(
  _companyId: string,
  _userId: string,
  _projectId: string,
  _itemId: string,
  _input: UpdateWbsItemInput,
  _ipAddress?: string,
): Promise<never> {
  throw new Error(ERP_UNAVAILABLE);
}

export async function deleteWbsItem(
  _companyId: string,
  _userId: string,
  _projectId: string,
  _itemId: string,
  _ipAddress?: string,
): Promise<void> {
  throw new Error(ERP_UNAVAILABLE);
}