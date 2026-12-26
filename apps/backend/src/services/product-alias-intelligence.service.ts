/**
 * Product Alias Intelligence — dashboard, CRUD, approvals (extends InboundCatalogAlias).
 */
import { randomUUID } from 'crypto';
import { Prisma, type InboundCatalogAliasEventType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { aliasDescriptionKeysFuzzyEquivalent, normalizeKey } from './inbound-catalog-match';
import { parseProductSpecs } from './product-spec-parse';
import type {
  ProductAliasListQuery,
  ProductAliasPatchBody,
  ProductAliasUpsertBody,
} from '@buildflow/shared';

const aliasInclude = {
  resource: { select: { id: true, name: true, sku: true, itemCode: true, unit: true } },
  customer: { select: { id: true, name: true } },
} as const;

function sortOrder(sort: string): Prisma.InboundCatalogAliasOrderByWithRelationInput {
  switch (sort) {
    case 'usage':
      return { usageCount: 'desc' };
    case 'created':
      return { createdAt: 'desc' };
    case 'customer':
      return { customer: { name: 'asc' } };
    case 'sku':
      return { resource: { sku: 'asc' } };
    case 'last_used':
    default:
      return { lastUsedAt: { sort: 'desc', nulls: 'last' } };
  }
}

export async function getProductAliasDashboard(companyId: string, days = 30) {
  const since = new Date(Date.now() - days * 86_400_000);
  const [
    totalActive,
    customerSpecific,
    companyWide,
    customersCovered,
    pendingReview,
    deactivated,
    correctionsInPeriod,
    conflictEvents,
  ] = await Promise.all([
    prisma.inboundCatalogAlias.count({ where: { companyId, status: 'ACTIVE' } }),
    prisma.inboundCatalogAlias.count({
      where: { companyId, status: 'ACTIVE', scope: 'CUSTOMER' },
    }),
    prisma.inboundCatalogAlias.count({
      where: { companyId, status: 'ACTIVE', scope: 'COMPANY' },
    }),
    prisma.inboundCatalogAlias.groupBy({
      by: ['customerId'],
      where: { companyId, status: 'ACTIVE', scope: 'CUSTOMER', customerId: { not: null } },
    }),
    prisma.inboundCatalogAlias.count({ where: { companyId, status: 'PENDING_REVIEW' } }),
    prisma.inboundCatalogAlias.count({ where: { companyId, status: 'DEACTIVATED' } }),
    prisma.inboundCatalogAliasEvent.count({
      where: {
        companyId,
        eventType: { in: ['CORRECTED', 'CREATED'] },
        createdAt: { gte: since },
      },
    }),
    prisma.inboundCatalogAliasEvent.count({
      where: { companyId, eventType: 'SPEC_CONFLICT', createdAt: { gte: since } },
    }),
  ]);

  return {
    totalVerifiedAliases: totalActive,
    customerSpecificAliases: customerSpecific,
    companyWideAliases: companyWide,
    customersCovered: customersCovered.filter((g) => g.customerId).length,
    pendingReviewAliases: pendingReview,
    conflictingMappings: conflictEvents,
    deactivatedAliases: deactivated,
    correctionsInPeriod,
    periodDays: days,
  };
}

export async function listProductAliases(companyId: string, query: ProductAliasListQuery) {
  const where: Prisma.InboundCatalogAliasWhereInput = { companyId };
  if (query.status) where.status = query.status;
  if (query.scope) where.scope = query.scope;
  if (query.customerId) where.customerId = query.customerId;
  if (query.resourceId) where.resourceId = query.resourceId;
  if (query.q?.trim()) {
    const q = query.q.trim();
    where.OR = [
      { displayDescription: { contains: q, mode: 'insensitive' } },
      { normalizedKey: { contains: normalizeKey(q), mode: 'insensitive' } },
      { resource: { name: { contains: q, mode: 'insensitive' } } },
      { resource: { sku: { contains: q, mode: 'insensitive' } } },
    ];
  }

  const skip = (query.page - 1) * query.pageSize;
  const [total, rows] = await Promise.all([
    prisma.inboundCatalogAlias.count({ where }),
    prisma.inboundCatalogAlias.findMany({
      where,
      include: aliasInclude,
      orderBy: [sortOrder(query.sort), { id: 'asc' }],
      skip,
      take: query.pageSize,
    }),
  ]);

  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    items: rows.map((r) => ({
      id: r.id,
      displayDescription: r.displayDescription ?? r.normalizedKey,
      normalizedKey: r.normalizedKey,
      masterProductName: r.resource.name,
      masterSku: r.resource.sku ?? r.resource.itemCode,
      customerId: r.customerId,
      customerName: r.customer?.name ?? null,
      scope: r.scope,
      status: r.status,
      usageCount: r.usageCount,
      lastUsedAt: r.lastUsedAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      resourceId: r.resourceId,
    })),
  };
}

export async function listAliasLearningActivity(
  companyId: string,
  page: number,
  pageSize: number,
  filters?: { customerId?: string; resourceId?: string },
) {
  const where: Prisma.InboundCatalogAliasEventWhereInput = { companyId };
  if (filters?.customerId || filters?.resourceId) {
    where.alias = {
      is: {
        ...(filters.customerId ? { customerId: filters.customerId } : {}),
        ...(filters.resourceId ? { resourceId: filters.resourceId } : {}),
      },
    };
  }
  const skip = (page - 1) * pageSize;
  const [total, rows] = await prisma.$transaction([
    prisma.inboundCatalogAliasEvent.count({ where }),
    prisma.inboundCatalogAliasEvent.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: pageSize,
      include: {
        alias: {
          include: aliasInclude,
        },
      },
    }),
  ]);

  const items = rows.map((e) => ({
      id: e.id,
      eventType: e.eventType,
      createdAt: e.createdAt,
      actorUserId: e.actorUserId,
      aliasId: e.aliasId,
      displayDescription: e.alias?.displayDescription ?? null,
      masterSku: e.alias?.resource.sku ?? null,
      masterProductName: e.alias?.resource.name ?? null,
      customerName: e.alias?.customer?.name ?? null,
      payload: e.payload,
    }));

  return { total, page, pageSize, items };
}

export async function getCustomerAliasInsights(companyId: string, customerId: string) {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, companyId },
    select: { id: true, name: true },
  });
  if (!customer) throw ApiError.notFound('Customer not found');

  const aliasWhere = { companyId, customerId, status: 'ACTIVE' as const };
  const [totalAliasesLearned, aliases] = await prisma.$transaction([
    prisma.inboundCatalogAlias.count({ where: aliasWhere }),
    prisma.inboundCatalogAlias.findMany({
      where: aliasWhere,
      include: aliasInclude,
      orderBy: [{ usageCount: 'desc' }, { id: 'asc' }],
      take: 100,
    }),
  ]);

  return {
    customer,
    totalAliasesLearned,
    returnedAliases: aliases.length,
    truncated: totalAliasesLearned > aliases.length,
    aliases: aliases.map((a) => ({
      id: a.id,
      displayDescription: a.displayDescription ?? a.normalizedKey,
      masterProductName: a.resource.name,
      masterSku: a.resource.sku,
      usageCount: a.usageCount,
      lastUsedAt: a.lastUsedAt,
    })),
  };
}

export async function getMasterSkuAliasInsights(companyId: string, resourceId: string) {
  const resource = await prisma.resource.findFirst({
    where: { id: resourceId, companyId, isDeleted: false },
    select: { id: true, name: true, sku: true, itemCode: true, brandOrSpec: true, unit: true },
  });
  if (!resource) throw ApiError.notFound('Catalog item not found');

  const aliasWhere = {
    companyId,
    resourceId,
    status: { in: ['ACTIVE', 'PENDING_REVIEW'] as ('ACTIVE' | 'PENDING_REVIEW')[] },
  };
  const [aliasCount, aliases] = await prisma.$transaction([
    prisma.inboundCatalogAlias.count({ where: aliasWhere }),
    prisma.inboundCatalogAlias.findMany({
      where: aliasWhere,
      include: { customer: { select: { id: true, name: true } } },
      orderBy: [{ usageCount: 'desc' }, { id: 'asc' }],
    }),
  ]);

  const customerCount = new Set(
    aliases.filter((a) => a.customerId).map((a) => a.customerId),
  ).size;

  return {
    resource,
    aliasCount,
    customersUsingAliases: customerCount,
    aliases: aliases.map((a) => ({
      id: a.id,
      displayDescription: a.displayDescription ?? a.normalizedKey,
      scope: a.scope,
      status: a.status,
      customerName: a.customer?.name ?? null,
      usageCount: a.usageCount,
      lastUsedAt: a.lastUsedAt,
    })),
  };
}

export async function listAliasConflicts(companyId: string) {
  const [specConflictCount, specConflicts, pendingReviewCount, pending] = await prisma.$transaction([
    prisma.inboundCatalogAliasEvent.count({ where: { companyId, eventType: 'SPEC_CONFLICT' } }),
    prisma.inboundCatalogAliasEvent.findMany({
      where: { companyId, eventType: 'SPEC_CONFLICT' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
      include: { alias: { include: aliasInclude } },
    }),
    prisma.inboundCatalogAlias.count({ where: { companyId, status: 'PENDING_REVIEW' } }),
    prisma.inboundCatalogAlias.findMany({
      where: { companyId, status: 'PENDING_REVIEW' },
      include: aliasInclude,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    }),
  ]);
  return {
    specConflictEvents: specConflicts,
    specConflictCount,
    specConflictsTruncated: specConflictCount > specConflicts.length,
    pendingReview: pending,
    pendingReviewCount,
  };
}

async function writeEvent(
  companyId: string,
  aliasId: string,
  eventType: InboundCatalogAliasEventType,
  payload: Record<string, unknown>,
  userId?: string,
) {
  await prisma.inboundCatalogAliasEvent.create({
    data: {
      id: randomUUID(),
      companyId,
      aliasId,
      eventType,
      payload: payload as Prisma.InputJsonValue,
      actorUserId: userId ?? null,
    },
  });
}

export async function createProductAlias(
  companyId: string,
  userId: string,
  body: ProductAliasUpsertBody,
) {
  const resource = await prisma.resource.findFirst({
    where: { id: body.resourceId, companyId, isDeleted: false },
  });
  if (!resource) throw ApiError.badRequest('Invalid master SKU');

  if (body.scope === 'CUSTOMER' && !body.customerId) {
    throw ApiError.badRequest('Customer is required for customer-specific aliases');
  }
  if (body.scope === 'CUSTOMER') {
    const customer = await prisma.customer.findFirst({
      where: { id: body.customerId!, companyId },
      select: { id: true },
    });
    if (!customer) throw ApiError.badRequest('Invalid customer for this company');
  }

  const scopeKey = body.scope === 'CUSTOMER' && body.customerId ? body.customerId : 'COMPANY';
  const descKey = normalizeKey(body.displayDescription);

  const row = await prisma.inboundCatalogAlias.create({
    data: {
      companyId,
      customerScopeKey: scopeKey,
      customerId: body.scope === 'CUSTOMER' ? body.customerId : null,
      scope: body.scope,
      status: body.scope === 'COMPANY' ? 'PENDING_REVIEW' : 'ACTIVE',
      normalizedKey: descKey,
      skuKey: body.customerProductCode ? normalizeKey(body.customerProductCode) : null,
      displayDescription: body.displayDescription,
      customerProductCode: body.customerProductCode ?? null,
      resourceId: body.resourceId,
      specSnapshot: parseProductSpecs(body.displayDescription) as Prisma.InputJsonValue,
      source: 'ADMIN_UI',
      createdByUserId: userId,
      updatedByUserId: userId,
    },
    include: aliasInclude,
  });

  await writeEvent(companyId, row.id, 'CREATED', { manual: true }, userId);
  return row;
}

export async function patchProductAlias(
  companyId: string,
  userId: string,
  id: string,
  body: ProductAliasPatchBody,
) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.inboundCatalogAlias.findFirst({ where: { id, companyId } });
    if (!existing) throw ApiError.notFound('Alias not found');

    if (body.resourceId) {
      const resource = await tx.resource.findFirst({
        where: { id: body.resourceId, companyId, isDeleted: false },
        select: { id: true },
      });
      if (!resource) throw ApiError.badRequest('Invalid master SKU for this company');
    }

    const nextDescription = body.displayDescription?.trim();
    const nextKey = nextDescription ? normalizeKey(nextDescription) : existing.normalizedKey;
    if (nextDescription && !nextKey) {
      throw ApiError.badRequest('Alias description must contain searchable letters or numbers');
    }
    if (nextKey !== existing.normalizedKey) {
      const collision = await tx.inboundCatalogAlias.findFirst({
        where: {
          companyId,
          customerScopeKey: existing.customerScopeKey,
          normalizedKey: nextKey,
          id: { not: id },
        },
        select: { id: true },
      });
      if (collision) {
        throw ApiError.conflict('Another alias already uses this description in the same scope');
      }
    }

    const nextResourceId = body.resourceId ?? existing.resourceId;
    const row = await tx.inboundCatalogAlias.update({
      where: { id },
      data: {
        ...(body.resourceId ? { resourceId: body.resourceId } : {}),
        ...(body.status ? { status: body.status } : {}),
        ...(nextDescription
          ? {
              displayDescription: nextDescription,
              normalizedKey: nextKey,
              specSnapshot: parseProductSpecs(nextDescription) as Prisma.InputJsonValue,
            }
          : {}),
        updatedByUserId: userId,
      },
      include: aliasInclude,
    });

    if (body.resourceId && body.resourceId !== existing.resourceId) {
      await tx.inboundCatalogAliasEvent.create({
        data: {
          id: randomUUID(),
          companyId,
          aliasId: id,
          eventType: 'CORRECTED',
          payload: {
            previousResourceId: existing.resourceId,
            newResourceId: nextResourceId,
          } as Prisma.InputJsonValue,
          actorUserId: userId,
        },
      });
    }
    if (body.status && body.status !== existing.status) {
      const eventType =
        body.status === 'REJECTED'
          ? 'REJECTED'
          : body.status === 'DEACTIVATED'
            ? 'DEACTIVATED'
            : body.status === 'ACTIVE'
              ? 'REACTIVATED'
              : null;
      if (eventType) {
        await tx.inboundCatalogAliasEvent.create({
          data: {
            id: randomUUID(),
            companyId,
            aliasId: id,
            eventType,
            payload: { previousStatus: existing.status, status: body.status } as Prisma.InputJsonValue,
            actorUserId: userId,
          },
        });
      }
    }
    return row;
  });
}

export async function approveCompanyAlias(companyId: string, userId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.inboundCatalogAlias.findFirst({ where: { id, companyId } });
    if (!row) throw ApiError.notFound('Alias not found');
    if (row.status !== 'PENDING_REVIEW' || row.scope !== 'COMPANY') {
      throw ApiError.badRequest('Only pending company-wide aliases can be approved here');
    }
    const claimed = await tx.inboundCatalogAlias.updateMany({
      where: { id, companyId, status: 'PENDING_REVIEW', scope: 'COMPANY' },
      data: { status: 'ACTIVE', updatedByUserId: userId },
    });
    if (claimed.count !== 1) {
      throw ApiError.conflict('Alias status changed during approval. Refresh and retry.');
    }
    await tx.inboundCatalogAliasEvent.create({
      data: {
        id: randomUUID(),
        companyId,
        aliasId: id,
        eventType: 'APPROVED',
        payload: {} as Prisma.InputJsonValue,
        actorUserId: userId,
      },
    });
    return tx.inboundCatalogAlias.findUniqueOrThrow({
      where: { id },
      include: aliasInclude,
    });
  });
}

export async function promoteCustomerAliasToCompany(
  companyId: string,
  userId: string,
  aliasId: string,
) {
  return prisma.$transaction(async (tx) => {
    const source = await tx.inboundCatalogAlias.findFirst({
      where: { id: aliasId, companyId, scope: 'CUSTOMER', status: 'ACTIVE' },
    });
    if (!source) throw ApiError.notFound('Active customer alias not found');

    const allCustomerAliases = await tx.inboundCatalogAlias.findMany({
      where: { companyId, scope: 'CUSTOMER', status: 'ACTIVE' },
      select: { id: true, normalizedKey: true, resourceId: true, customerId: true },
    });
    const linkedCustomerAliases = allCustomerAliases.filter(
      (row) =>
        row.resourceId === source.resourceId &&
        aliasDescriptionKeysFuzzyEquivalent(row.normalizedKey, source.normalizedKey),
    );

    const existingCompanyAlias = await tx.inboundCatalogAlias.findUnique({
      where: {
        companyId_customerScopeKey_normalizedKey: {
          companyId,
          customerScopeKey: 'COMPANY',
          normalizedKey: source.normalizedKey,
        },
      },
    });
    if (existingCompanyAlias) {
      if (existingCompanyAlias.resourceId !== source.resourceId) {
        throw ApiError.conflict(
          'A company-wide alias with this description already points to a different catalog item. Review it manually before promotion.',
        );
      }
      if (existingCompanyAlias.status === 'ACTIVE') {
        return tx.inboundCatalogAlias.findUniqueOrThrow({
          where: { id: existingCompanyAlias.id },
          include: aliasInclude,
        });
      }
      if (existingCompanyAlias.status === 'PENDING_REVIEW') {
        return tx.inboundCatalogAlias.findUniqueOrThrow({
          where: { id: existingCompanyAlias.id },
          include: aliasInclude,
        });
      }
    }

    if (source.skuKey) {
      const skuOwner = await tx.inboundCatalogAlias.findUnique({
        where: {
          companyId_customerScopeKey_skuKey: {
            companyId,
            customerScopeKey: 'COMPANY',
            skuKey: source.skuKey,
          },
        },
      });
      if (skuOwner && skuOwner.resourceId !== source.resourceId) {
        throw ApiError.conflict(
          'This customer SKU is already mapped to a different company-wide catalog item. Resolve the SKU conflict before promotion.',
        );
      }
    }

    const pending = await tx.inboundCatalogAlias.create({
          data: {
            companyId,
            customerScopeKey: 'COMPANY',
            scope: 'COMPANY',
            status: 'PENDING_REVIEW',
            normalizedKey: source.normalizedKey,
            skuKey: source.skuKey,
            displayDescription: source.displayDescription,
            customerProductCode: source.customerProductCode,
            resourceId: source.resourceId,
            specSnapshot: source.specSnapshot ?? undefined,
            source: 'ADMIN_UI',
            createdByUserId: userId,
            updatedByUserId: userId,
          },
          include: aliasInclude,
        });

    await tx.inboundCatalogAliasEvent.create({
      data: {
        id: randomUUID(),
        companyId,
        aliasId: pending.id,
        eventType: 'PROMOTED_COMPANY',
        payload: {
          fromCustomerAliasId: aliasId,
          linkedCustomerAliasIds: linkedCustomerAliases.map((r) => r.id),
          linkedNormalizedKeys: [...new Set(linkedCustomerAliases.map((r) => r.normalizedKey))],
          preservedCustomerScopes: linkedCustomerAliases.map((r) => ({
            aliasId: r.id,
            customerId: r.customerId,
          })),
        } as Prisma.InputJsonValue,
        actorUserId: userId,
      },
    });
    return pending;
  });
}

export async function searchProductAliasesForAssistant(
  companyId: string,
  q: string,
  limit = 10,
) {
  return listProductAliases(companyId, {
    q,
    page: 1,
    pageSize: limit,
    sort: 'usage',
    status: 'ACTIVE',
  });
}