/**
 * Learned PO line → catalog mappings (customer-specific and company-wide).
 */
import type { InboundOrderLine } from '@buildflow/shared';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';
import {
  normalizeKey,
  emptyInboundAliasLookup,
  type InboundAliasLookup,
} from './inbound-catalog-match';
import { parseProductSpecs } from './product-spec-parse';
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
  const scope =
    opts?.scope ?? (customerId ? 'CUSTOMER' : 'COMPANY');
  const scopeKey = scope === 'CUSTOMER' && customerId ? customerId : 'COMPANY';

  const ops: Array<ReturnType<typeof prisma.inboundCatalogAlias.upsert>> = [];
  for (const line of lines) {
    if (line.keep === false || !line.resourceId) continue;
    const descKey = normalizeKey(line.description);
    const skuRaw = line.sku?.trim();
    const skuKey = skuRaw ? normalizeKey(skuRaw) : '';
    const specSnapshot = parseProductSpecs(line.description);
    const status =
      scope === 'COMPANY' && source === 'ADMIN_UI' ? 'PENDING_REVIEW' : 'ACTIVE';

    if (descKey.length >= 2) {
      ops.push(
        prisma.inboundCatalogAlias.upsert({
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
            resourceId: line.resourceId,
            specSnapshot: specSnapshot as Prisma.InputJsonValue,
            source,
            createdByUserId: userId,
            updatedByUserId: userId,
          },
          update: {
            resourceId: line.resourceId,
            displayDescription: line.description.trim().slice(0, 500),
            customerProductCode: skuRaw ?? null,
            specSnapshot: specSnapshot as Prisma.InputJsonValue,
            status,
            source,
            updatedByUserId: userId,
          },
        }),
      );
      continue;
    }

    if (skuKey.length >= 1) {
      ops.push(
        prisma.inboundCatalogAlias.upsert({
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
            resourceId: line.resourceId,
            specSnapshot: specSnapshot as Prisma.InputJsonValue,
            source,
            createdByUserId: userId,
            updatedByUserId: userId,
          },
          update: {
            resourceId: line.resourceId,
            displayDescription: line.description.trim().slice(0, 500),
            specSnapshot: specSnapshot as Prisma.InputJsonValue,
            status,
            source,
            updatedByUserId: userId,
          },
        }),
      );
    }
  }
  if (ops.length === 0) return;
  try {
    await prisma.$transaction(ops);
    for (const line of lines) {
      if (line.keep === false || !line.resourceId) continue;
      await recordAliasEvent(
        companyId,
        null,
        'CREATED',
        {
          description: line.description,
          resourceId: line.resourceId,
          customerId,
          scopeKey,
        },
        userId,
      );
    }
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