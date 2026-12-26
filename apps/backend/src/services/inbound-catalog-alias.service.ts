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
  buildCatalogMatchIndex,
  matchLineToCatalogTopK,
  aliasDescriptionKeysFuzzyEquivalent,
  aliasDescriptionLookupVariants,
  appendDescriptionAliasVariant,
  registerDescriptionAliasRowProbe,
  type CatalogRow,
  type InboundAliasLookup,
  type DescriptionAliasVariantHit,
  type DescriptionAliasRowProbe,
} from './inbound-catalog-match';
import {
  parseProductSpecs,
  productSpecsConflict,
  type ProductSpecSnapshot,
} from './product-spec-parse';
import { randomUUID } from 'crypto';

const EMPTY_LOOKUP = emptyInboundAliasLookup();

/** Distinct customers that must independently verify the same mapping before auto-promotion. */
export const DISTINCT_CUSTOMERS_FOR_AUTO_COMPANY_PROMOTION = 2;

/**
 * Alias learning policy:
 * - PATCH: learn human-verified lines (`mappingVerified`) and lines whose mapping differs from current auto-match.
 * - ACCEPT: learn kept mapped lines that are human-verified OR matched via trusted catalogue/alias methods
 *   (customer/company alias, exact SKU, normalized name). Untouched fuzzy-only suggestions are not learned.
 */
const TRUSTED_LEARN_MATCH_METHODS = new Set([
  'CUSTOMER_ALIAS',
  'COMPANY_ALIAS',
  'EXACT_SKU',
  'NORMALIZED_NAME',
]);

export function filterLinesForAliasLearning(
  lines: InboundOrderLine[],
  learnMode: 'PATCH' | 'ACCEPT',
  ctx?: {
    catalogResources: CatalogRow[];
    aliasLookup: InboundAliasLookup;
    customerId?: string | null;
  },
): InboundOrderLine[] {
  const mapped = lines.filter((line) => line.keep !== false && !!line.resourceId);
  if (learnMode === 'ACCEPT') {
    return mapped.filter((line) => {
      if (line.mappingVerified) return true;
      const method = line.matchMethod ?? null;
      return method != null && TRUSTED_LEARN_MATCH_METHODS.has(method);
    });
  }
  if (!ctx?.catalogResources.length) return mapped.filter((line) => line.mappingVerified === true);
  const index = buildCatalogMatchIndex(ctx.catalogResources);
  return mapped.filter((line) => {
    if (line.mappingVerified) return true;
    const auto = matchLineToCatalogTopK(
      line,
      ctx.catalogResources,
      ctx.aliasLookup,
      ctx.customerId,
      { index, suggestions: 'when_needed' },
    );
    return auto.resourceId !== line.resourceId;
  });
}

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

function registerDescriptionAliasKey(
  map: Map<string, DescriptionAliasVariantHit[]>,
  rowProbes: DescriptionAliasRowProbe[],
  aliasSpecById: Map<string, ProductSpecSnapshot | null>,
  storedKey: string,
  variantSource: string,
  resourceId: string,
  aliasId: string,
  spec: ProductSpecSnapshot | null,
): void {
  aliasSpecById.set(aliasId, spec);
  registerDescriptionAliasRowProbe(rowProbes, storedKey, variantSource, resourceId, aliasId);
  const hit: DescriptionAliasVariantHit = { resourceId, aliasId };
  const registerVariant = (variant: string) => {
    appendDescriptionAliasVariant(map, variant, hit);
  };
  for (const variant of aliasDescriptionLookupVariants(variantSource)) {
    registerVariant(variant);
  }
  registerVariant(storedKey);
}

export async function loadInboundCatalogAliasMaps(
  companyId: string,
  customerId?: string | null,
): Promise<InboundAliasLookup> {
  try {
    const rows = await prisma.inboundCatalogAlias.findMany({
      where: { companyId, status: 'ACTIVE' },
      select: {
        id: true,
        customerScopeKey: true,
        normalizedKey: true,
        displayDescription: true,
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
        const variantSource = row.displayDescription ?? row.normalizedKey;
        if (isCompany) {
          registerDescriptionAliasKey(
            lookup.companyByDescription,
            lookup.companyDescriptionProbes,
            lookup.aliasSpecById,
            row.normalizedKey,
            variantSource,
            row.resourceId,
            row.id,
            spec,
          );
        }
        if (isForCustomer) {
          registerDescriptionAliasKey(
            lookup.customerByDescription,
            lookup.customerDescriptionProbes,
            lookup.aliasSpecById,
            row.normalizedKey,
            variantSource,
            row.resourceId,
            row.id,
            spec,
          );
        }
      }
      if (row.skuKey) {
        lookup.aliasSpecById.set(row.id, spec);
        if (isCompany) {
          lookup.companyBySku.set(row.skuKey, row.resourceId);
          lookup.aliasIdByKey.set(`company:sku:${row.skuKey}`, row.id);
        }
        if (isForCustomer) {
          lookup.customerBySku.set(row.skuKey, row.resourceId);
          lookup.aliasIdByKey.set(`customer:sku:${row.skuKey}`, row.id);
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

/** Bump usage for aliases matched during ingest (one transaction, deduped IDs). */
export async function recordInboundAliasReuseBatch(
  companyId: string,
  aliasIds: Array<string | null | undefined>,
): Promise<void> {
  const unique = [...new Set(aliasIds.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return;
  try {
    await prisma.$transaction(async (tx) => {
      await Promise.all(
        unique.map((aliasId) =>
          tx.inboundCatalogAlias.updateMany({
            where: { id: aliasId, companyId, status: 'ACTIVE' },
            data: { usageCount: { increment: 1 }, lastUsedAt: new Date() },
          }),
        ),
      );
      await tx.inboundCatalogAliasEvent.createMany({
        data: unique.map((aliasId) => ({
          id: randomUUID(),
          companyId,
          aliasId,
          eventType: 'REUSED' as const,
          payload: { source: 'INGEST_BATCH' } as Prisma.InputJsonValue,
          actorUserId: null,
        })),
      });
    });
  } catch {
    /* Usage telemetry must not block PO processing. */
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
  learnMode?: 'PATCH' | 'ACCEPT';
  catalogResources?: CatalogRow[];
  aliasLookup?: InboundAliasLookup;
};

function customerAliasesFuzzyConflict(
  rows: Array<{ id: string; resourceId: string; normalizedKey: string }>,
  normalizedKey: string,
  resourceId: string,
): { id: string; resourceId: string } | null {
  for (const row of rows) {
    if (row.resourceId === resourceId) continue;
    if (aliasDescriptionKeysFuzzyEquivalent(row.normalizedKey, normalizedKey)) {
      return { id: row.id, resourceId: row.resourceId };
    }
  }
  return null;
}

export type PromotionCacheCustomerRow = {
  id: string;
  customerId: string | null;
  normalizedKey: string;
  displayDescription: string | null;
  resourceId: string;
  usageCount: number;
  skuKey: string | null;
  customerProductCode: string | null;
  specSnapshot: Prisma.JsonValue | null;
};

export type PromotionAliasCache = {
  customerActive: PromotionCacheCustomerRow[];
  /** COMPANY rows indexed by normalized description key (promotion uniqueness check). */
  companyByNormalizedKey: Map<
    string,
    { id: string; resourceId: string; status: string }
  >;
  /** COMPANY SKU alias owner by skuKey (ACTIVE + PENDING_REVIEW). */
  companySkuOwnerByKey: Map<string, { id: string; resourceId: string }>;
};

export async function loadPromotionAliasCache(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<PromotionAliasCache> {
  const [customerActive, companyRows] = await Promise.all([
    tx.inboundCatalogAlias.findMany({
      where: { companyId, scope: 'CUSTOMER', status: 'ACTIVE' },
      select: {
        id: true,
        customerId: true,
        normalizedKey: true,
        displayDescription: true,
        resourceId: true,
        usageCount: true,
        skuKey: true,
        customerProductCode: true,
        specSnapshot: true,
      },
    }),
    tx.inboundCatalogAlias.findMany({
      where: {
        companyId,
        scope: 'COMPANY',
        status: { in: ['ACTIVE', 'PENDING_REVIEW'] },
      },
      select: {
        id: true,
        normalizedKey: true,
        resourceId: true,
        status: true,
        skuKey: true,
      },
    }),
  ]);
  const companyByNormalizedKey = new Map<
    string,
    { id: string; resourceId: string; status: string }
  >();
  const companySkuOwnerByKey = new Map<string, { id: string; resourceId: string }>();
  for (const row of companyRows) {
    if (row.normalizedKey) {
      companyByNormalizedKey.set(row.normalizedKey, {
        id: row.id,
        resourceId: row.resourceId,
        status: row.status,
      });
    }
    if (row.skuKey) {
      companySkuOwnerByKey.set(row.skuKey, { id: row.id, resourceId: row.resourceId });
    }
  }
  return { customerActive, companyByNormalizedKey, companySkuOwnerByKey };
}

/** Apply customer alias upserts from the current transaction onto a loaded promotion cache. */
export function mergePromotionCacheCustomerUpserts(
  cache: PromotionAliasCache,
  upserts: PromotionCacheCustomerRow[],
): void {
  for (const row of upserts) {
    const idx = cache.customerActive.findIndex((r) => r.id === row.id);
    if (idx >= 0) cache.customerActive[idx] = row;
    else cache.customerActive.push(row);
  }
}

function activeCustomerAliasesForPromotionClass(
  cache: PromotionAliasCache,
  normalizedKey: string,
  resourceId: string,
) {
  return cache.customerActive.filter((row) => {
    if (row.resourceId !== resourceId) return false;
    return aliasDescriptionKeysFuzzyEquivalent(row.normalizedKey, normalizedKey);
  });
}

async function maybeAutoPromoteCompanyAliasFromCustomerConsensus(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string | null,
  keys: { normalizedKey: string; skuKey: string | null; resourceId: string },
  cache: PromotionAliasCache,
): Promise<void> {
  const linkedCustomerAliases = activeCustomerAliasesForPromotionClass(
    cache,
    keys.normalizedKey,
    keys.resourceId,
  );
  const distinctCustomerIds = [
    ...new Set(linkedCustomerAliases.map((r) => r.customerId).filter(Boolean)),
  ] as string[];
  if (distinctCustomerIds.length < DISTINCT_CUSTOMERS_FOR_AUTO_COMPANY_PROMOTION) return;

  const conflicting = customerAliasesFuzzyConflict(
    cache.customerActive,
    keys.normalizedKey,
    keys.resourceId,
  );
  if (conflicting) {
    await tx.inboundCatalogAliasEvent.create({
      data: {
        id: randomUUID(),
        companyId,
        aliasId: conflicting.id,
        eventType: 'SPEC_CONFLICT',
        payload: {
          conflictKey: 'CROSS_CUSTOMER_PROMOTION_BLOCKED',
          normalizedKey: keys.normalizedKey,
          attemptedResourceId: keys.resourceId,
          existingResourceId: conflicting.resourceId,
        } as Prisma.InputJsonValue,
        actorUserId: userId,
      },
    });
    return;
  }

  if (keys.skuKey) {
    const skuOwner = cache.companySkuOwnerByKey.get(keys.skuKey);
    if (skuOwner && skuOwner.resourceId !== keys.resourceId) {
      return;
    }
  }

  const existingCompany = cache.companyByNormalizedKey.get(keys.normalizedKey);
  if (existingCompany) {
    if (existingCompany.resourceId === keys.resourceId) return;
    await tx.inboundCatalogAliasEvent.create({
      data: {
        id: randomUUID(),
        companyId,
        aliasId: existingCompany.id,
        eventType: 'SPEC_CONFLICT',
        payload: {
          conflictKey: 'COMPANY_ALIAS_RESOURCE_MISMATCH',
          normalizedKey: keys.normalizedKey,
          attemptedResourceId: keys.resourceId,
          existingResourceId: existingCompany.resourceId,
        } as Prisma.InputJsonValue,
        actorUserId: userId,
      },
    });
    return;
  }

  const sample =
    [...linkedCustomerAliases].sort((a, b) => b.usageCount - a.usageCount)[0] ??
    linkedCustomerAliases[0];
  if (!sample) return;

  const pending = await tx.inboundCatalogAlias.create({
    data: {
      companyId,
      customerScopeKey: 'COMPANY',
      scope: 'COMPANY',
      status: 'PENDING_REVIEW',
      normalizedKey: keys.normalizedKey,
      skuKey: keys.skuKey ?? sample.skuKey,
      displayDescription: sample.displayDescription,
      customerProductCode: sample.customerProductCode,
      resourceId: keys.resourceId,
      specSnapshot: sample.specSnapshot ?? undefined,
      source: 'INBOUND_PO_ACCEPT',
      createdByUserId: userId,
      updatedByUserId: userId,
    },
  });
  cache.companyByNormalizedKey.set(keys.normalizedKey, {
    id: pending.id,
    resourceId: keys.resourceId,
    status: pending.status,
  });
  const promotedSku = keys.skuKey ?? sample.skuKey;
  if (promotedSku) {
    cache.companySkuOwnerByKey.set(promotedSku, { id: pending.id, resourceId: keys.resourceId });
  }
  await tx.inboundCatalogAliasEvent.create({
    data: {
      id: randomUUID(),
      companyId,
      aliasId: pending.id,
      eventType: 'PROMOTED_COMPANY',
      payload: {
        autoPromotion: true,
        distinctCustomers: distinctCustomerIds,
        normalizedKey: keys.normalizedKey,
        linkedCustomerAliasIds: linkedCustomerAliases.map((r) => r.id),
        linkedNormalizedKeys: [...new Set(linkedCustomerAliases.map((r) => r.normalizedKey))],
      } as Prisma.InputJsonValue,
      actorUserId: userId,
    },
  });
}

/** Persist verified mappings from human-approved lines (customer scope when customerId set). */
export async function upsertInboundCatalogAliasesFromLines(
  companyId: string,
  lines: InboundOrderLine[],
  opts?: Omit<LearnAliasFromLineOpts, 'companyId' | 'lines'>,
): Promise<void> {
  const customerId = opts?.customerId ?? null;
  const userId = opts?.userId ?? null;
  const defaultSource = opts?.source ?? 'INBOUND_PO_ACCEPT';
  const learnMode = opts?.learnMode ?? 'ACCEPT';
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
  const accepted = filterLinesForAliasLearning(lines, learnMode, {
    catalogResources: opts?.catalogResources ?? [],
    aliasLookup: opts?.aliasLookup ?? EMPTY_LOOKUP,
    customerId,
  });
  if (accepted.length === 0) return;

  try {
    await prisma.$transaction(async (tx) => {
      const promotionKeys = new Set<string>();
      const promotionCustomerUpserts: PromotionCacheCustomerRow[] = [];

      const resourceIds = [...new Set(accepted.map((line) => line.resourceId!))];
      const catalogRows = await tx.resource.findMany({
        where: { companyId, id: { in: resourceIds }, isDeleted: false },
        select: { id: true, name: true },
      });
      const catalogNameById = new Map(catalogRows.map((row) => [row.id, row.name]));

      for (const line of accepted) {
        const source = line.mappingVerified ? 'MANUAL' : defaultSource;
        const catalogName = catalogNameById.get(line.resourceId!);
        if (!catalogName) continue;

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
              select: { id: true, resourceId: true, source: true, specSnapshot: true },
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
              select: { id: true, resourceId: true, source: true, specSnapshot: true },
            })
          : null;
        const existing = existingByDescription ?? existingBySku;

        if (existing?.source === 'MANUAL' && !line.mappingVerified) {
          continue;
        }

        const existingSpecRow = existingByDescription ?? existingBySku;
        const storedSpec =
          existingSpecRow?.specSnapshot && typeof existingSpecRow.specSnapshot === 'object'
            ? (existingSpecRow.specSnapshot as ProductSpecSnapshot)
            : undefined;
        if (productSpecsConflict(line.description, catalogName, storedSpec)) {
          await tx.inboundCatalogAliasEvent.create({
            data: {
              id: randomUUID(),
              companyId,
              aliasId: existing?.id ?? null,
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
              mappingVerified: line.mappingVerified ?? false,
            } as Prisma.InputJsonValue,
            actorUserId: userId,
          },
        });

        if (scope === 'CUSTOMER' && status === 'ACTIVE') {
          promotionCustomerUpserts.push({
            id: alias.id,
            customerId: alias.customerId,
            normalizedKey: alias.normalizedKey,
            displayDescription: alias.displayDescription,
            resourceId: alias.resourceId,
            usageCount: alias.usageCount,
            skuKey: alias.skuKey,
            customerProductCode: alias.customerProductCode,
            specSnapshot: alias.specSnapshot,
          });
        }

        if (scope === 'CUSTOMER' && useDescriptionKey) {
          promotionKeys.add(
            `${descKey}\0${line.resourceId!}\0${skuKey.length >= 1 ? skuKey : ''}`,
          );
        }
      }

      if (promotionKeys.size > 0) {
        const promotionCacheAtEnd = await loadPromotionAliasCache(tx, companyId);
        mergePromotionCacheCustomerUpserts(promotionCacheAtEnd, promotionCustomerUpserts);
        for (const key of promotionKeys) {
          const [normalizedKey, resourceId, skuKeyRaw] = key.split('\0');
          await maybeAutoPromoteCompanyAliasFromCustomerConsensus(
            tx,
            companyId,
            userId,
            {
              normalizedKey: normalizedKey!,
              skuKey: skuKeyRaw ? skuKeyRaw : null,
              resourceId: resourceId!,
            },
            promotionCacheAtEnd,
          );
        }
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