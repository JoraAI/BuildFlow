/**
 * Learned PO line → catalog mappings (customer-specific and company-wide).
 */
import type { InboundOrderLine } from '@buildflow/shared';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';
import { ApiError } from '../utils/errors';
import {
  normalizeKey,
  emptyInboundAliasLookup,
  type InboundAliasLookup,
} from './inbound-catalog-match';
import { parseProductSpecs, productSpecsConflict } from './product-spec-parse';
import { randomUUID } from 'crypto';

const EMPTY_LOOKUP = emptyInboundAliasLookup();

function isInboundAliasTableMissing(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2021') return true;
  }
  const msg = String(err);
  return msg.includes('inbound_catalog_aliases') && msg.includes('does not exist');
}

function isAliasUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export async function loadInboundCatalogAliasMaps(
  companyId: string,
  customerId?: string | null,
): Promise<InboundAliasLookup> {
  try {
    const rows = await prisma.inboundCatalogAlias.findMany({
      where: { companyId, status: 'ACTIVE' },
      select: {
        customerScopeKey: true,
        normalizedKey: true,
        skuKey: true,
        resourceId: true,
        specSnapshot: true,
      },
    });
    const lookup = emptyInboundAliasLookup();
    for (const row of rows) {
      const spec =
        row.specSnapshot && typeof row.specSnapshot === 'object'
          ? (row.specSnapshot as ReturnType<typeof parseProductSpecs>)
          : null;
      const isCompany = row.customerScopeKey === 'COMPANY';
      const isForCustomer = customerId && row.customerScopeKey === customerId;
      if (row.normalizedKey) {
        if (isCompany) {
          lookup.companyByDescription.set(row.normalizedKey, row.resourceId);
          lookup.aliasSpecByKey.set(`desc:${row.normalizedKey}`, spec);
        }
        if (isForCustomer) {
          lookup.customerByDescription.set(row.normalizedKey, row.resourceId);
          lookup.aliasSpecByKey.set(`desc:${row.normalizedKey}`, spec);
        }
      }
      if (row.skuKey) {
        if (isCompany) {
          lookup.companyBySku.set(row.skuKey, row.resourceId);
          lookup.aliasSpecByKey.set(`sku:${row.skuKey}`, spec);
        }
        if (isForCustomer) {
          lookup.customerBySku.set(row.skuKey, row.resourceId);
          lookup.aliasSpecByKey.set(`sku:${row.skuKey}`, spec);
        }
      }
    }
    return lookup;
  } catch (err) {
    if (isInboundAliasTableMissing(err)) {
      logger.warn('inbound_catalog_aliases table missing; run DB migrations. Skipping learned mappings.');
      return EMPTY_LOOKUP;
    }
    throw err;
  }
}

/** @deprecated use loadInboundCatalogAliasMaps */
export type InboundAliasMaps = {
  byDescription: Map<string, string>;
  bySku: Map<string, string>;
};

async function recordAliasEvent(
  companyId: string,
  aliasId: string | null,
  eventType:
    | 'CREATED'
    | 'CORRECTED'
    | 'REUSED'
    | 'DEACTIVATED'
    | 'REACTIVATED'
    | 'PROMOTED_COMPANY'
    | 'REJECTED'
    | 'SPEC_CONFLICT'
    | 'APPROVED',
  payload: Record<string, unknown>,
  actorUserId?: string | null,
) {
  try {
    await prisma.inboundCatalogAliasEvent.create({
      data: {
        id: randomUUID(),
        companyId,
        aliasId,
        eventType,
        payload: payload as Prisma.InputJsonValue,
        actorUserId: actorUserId ?? null,
      },
    });
  } catch (err) {
    logger.warn('inbound catalog alias event write failed', { error: String(err), companyId });
  }
}

export async function recordInboundAliasReuse(
  companyId: string,
  aliasId: string,
): Promise<void> {
  try {
    // Scope the write by company as well as alias ID; never mutate a cross-tenant row.
    const updated = await prisma.inboundCatalogAlias.updateMany({
      where: { id: aliasId, companyId, status: 'ACTIVE' },
      data: { usageCount: { increment: 1 }, lastUsedAt: new Date() },
    });
    if (updated.count > 0) {
      await recordAliasEvent(companyId, aliasId, 'REUSED', {});
    }
  } catch {
    /* Usage telemetry must not block PO processing. */
  }
}

export type LearnAliasFromLineOpts = {
  companyId: string;
  customerId?: string | null;
  userId?: string | null;
  lines: InboundOrderLine[];
  /** Prefer customer-specific aliases when customer is known. */
  scope?: 'CUSTOMER' | 'COMPANY';
  source?: 'INBOUND_PO_ACCEPT' | 'MANUAL' | 'ADMIN_UI';
};

/** Persist verified mappings from human-approved lines (customer scope when customerId set). */
export async function upsertInboundCatalogAliasesFromLines(
  companyId: string,
  lines: InboundOrderLine[],
  opts?: Omit<LearnAliasFromLineOpts, 'companyId' | 'lines'>,
): Promise<void> {
  const customerId = opts?.customerId ?? null;
  const userId = opts?.userId ?? null;
  const source = opts?.source ?? 'INBOUND_PO_ACCEPT';
  const scope = opts?.scope ?? (customerId ? 'CUSTOMER' : 'COMPANY');
  if (scope === 'CUSTOMER' && !customerId) {
    throw ApiError.badRequest('Customer is required for customer-scoped catalog aliases');
  }
  if (customerId) {
    const customer = await prisma.customer.findFirst({
      where: { id: customerId, companyId },
      select: { id: true },
    });
    if (!customer) throw ApiError.badRequest('Invalid customer for catalog alias scope');
  }
  const scopeKey = scope === 'CUSTOMER' ? customerId! : 'COMPANY';
  const accepted = lines.filter((line) => line.keep !== false && !!line.resourceId);
  if (accepted.length === 0) return;

  try {
    await prisma.$transaction(async (tx) => {
      const resourceIds = [...new Set(accepted.map((line) => line.resourceId!))];
      const catalogRows = await tx.resource.findMany({
        where: { companyId, id: { in: resourceIds }, isDeleted: false },
        select: { id: true, name: true },
      });
      const catalogNameById = new Map(catalogRows.map((row) => [row.id, row.name]));

      for (const line of accepted) {
        const catalogName = catalogNameById.get(line.resourceId!);
        if (catalogName && productSpecsConflict(line.description, catalogName)) {
          await tx.inboundCatalogAliasEvent.create({
            data: {
              id: randomUUID(),
              companyId,
              aliasId: null,
              eventType: 'SPEC_CONFLICT',
              payload: {
                description: line.description,
                attemptedResourceId: line.resourceId,
                catalogName,
                customerId,
                scopeKey,
                source,
                conflictKey: 'LEARN_BLOCKED_SPEC',
              } as Prisma.InputJsonValue,
              actorUserId: userId,
            },
          });
          continue;
        }

        const descKey = normalizeKey(line.description);
        const skuRaw = line.sku?.trim();
        const skuKey = skuRaw ? normalizeKey(skuRaw) : '';
        const specSnapshot = parseProductSpecs(line.description) as Prisma.InputJsonValue;
        const status =
          scope === 'COMPANY' && source === 'ADMIN_UI' ? 'PENDING_REVIEW' : 'ACTIVE';
        const useDescriptionKey = descKey.length >= 2;
        if (!useDescriptionKey && skuKey.length < 1) continue;

        const existingByDescription = useDescriptionKey
          ? await tx.inboundCatalogAlias.findUnique({
              where: {
                companyId_customerScopeKey_normalizedKey: {
                  companyId,
                  customerScopeKey: scopeKey,
                  normalizedKey: descKey,
                },
              },
              select: { id: true, resourceId: true },
            })
          : null;
        const existingBySku = skuKey
          ? await tx.inboundCatalogAlias.findUnique({
              where: {
                companyId_customerScopeKey_skuKey: {
                  companyId,
                  customerScopeKey: scopeKey,
                  skuKey,
                },
              },
              select: { id: true, resourceId: true },
            })
          : null;
        const existing = existingByDescription ?? existingBySku;

        // Description and SKU are independent unique keys. Check both before
        // writing so a matching description cannot hide a conflicting SKU.
        const conflict = [existingByDescription, existingBySku].find(
          (row) => row && row.resourceId !== line.resourceId,
        );
        if (conflict) {
          await tx.inboundCatalogAliasEvent.create({
            data: {
              id: randomUUID(),
              companyId,
              aliasId: conflict.id,
              eventType: 'SPEC_CONFLICT',
              payload: {
                description: line.description,
                attemptedResourceId: line.resourceId,
                existingResourceId: conflict.resourceId,
                customerId,
                scopeKey,
                source,
                conflictKey: conflict.id === existingBySku?.id ? 'SKU' : 'DESCRIPTION',
              } as Prisma.InputJsonValue,
              actorUserId: userId,
            },
          });
          continue;
        }
        if (
          existingByDescription &&
          existingBySku &&
          existingByDescription.id !== existingBySku.id
        ) {
          await tx.inboundCatalogAliasEvent.create({
            data: {
              id: randomUUID(),
              companyId,
              aliasId: existingByDescription.id,
              eventType: 'SPEC_CONFLICT',
              payload: {
                description: line.description,
                skuKey,
                resourceId: line.resourceId,
                conflictingAliasId: existingBySku.id,
                customerId,
                scopeKey,
                source,
                conflictKey: 'DESCRIPTION_SKU_SPLIT',
              } as Prisma.InputJsonValue,
              actorUserId: userId,
            },
          });
          continue;
        }

        const alias = useDescriptionKey
          ? await tx.inboundCatalogAlias.upsert({
              where: {
                companyId_customerScopeKey_normalizedKey: {
                  companyId,
                  customerScopeKey: scopeKey,
                  normalizedKey: descKey,
                },
              },
              create: {
                companyId,
                customerScopeKey: scopeKey,
                customerId: scope === 'CUSTOMER' ? customerId : null,
                scope,
                status,
                normalizedKey: descKey,
                skuKey: skuKey.length >= 1 ? skuKey : null,
                displayDescription: line.description.trim().slice(0, 500),
                customerProductCode: skuRaw ?? null,
                resourceId: line.resourceId!,
                specSnapshot,
                source,
                createdByUserId: userId,
                updatedByUserId: userId,
              },
              update: {
                displayDescription: line.description.trim().slice(0, 500),
                customerProductCode: skuRaw ?? null,
                ...(skuKey.length >= 1 ? { skuKey } : {}),
                specSnapshot,
                usageCount: { increment: 1 },
                lastUsedAt: new Date(),
                updatedByUserId: userId,
              },
            })
          : await tx.inboundCatalogAlias.upsert({
              where: {
                companyId_customerScopeKey_skuKey: {
                  companyId,
                  customerScopeKey: scopeKey,
                  skuKey,
                },
              },
              create: {
                companyId,
                customerScopeKey: scopeKey,
                customerId: scope === 'CUSTOMER' ? customerId : null,
                scope,
                status,
                normalizedKey: skuKey,
                skuKey,
                displayDescription: line.description.trim().slice(0, 500),
                customerProductCode: skuRaw ?? null,
                resourceId: line.resourceId!,
                specSnapshot,
                source,
                createdByUserId: userId,
                updatedByUserId: userId,
              },
              update: {
                displayDescription: line.description.trim().slice(0, 500),
                specSnapshot,
                usageCount: { increment: 1 },
                lastUsedAt: new Date(),
                updatedByUserId: userId,
              },
            });

        await tx.inboundCatalogAliasEvent.create({
          data: {
            id: randomUUID(),
            companyId,
            aliasId: alias.id,
            eventType: existing ? 'REUSED' : 'CREATED',
            payload: {
              description: line.description,
              resourceId: line.resourceId,
              customerId,
              scopeKey,
              source,
            } as Prisma.InputJsonValue,
            actorUserId: userId,
          },
        });
      }
    });
  } catch (err) {
    if (isInboundAliasTableMissing(err)) {
      logger.warn('inbound_catalog_aliases table missing; could not save learned mappings.');
      return;
    }
    if (isAliasUniqueConflict(err)) {
      logger.warn('inbound catalog alias upsert conflict; skipping learned mappings for this accept', {
        companyId,
        error: String(err),
      });
      return;
    }
    throw err;
  }
}