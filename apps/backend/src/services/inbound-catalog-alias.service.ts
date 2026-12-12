/**
 * Learned PO line → catalog mappings for repeat uploads.
 */
import type { InboundOrderLine } from '@buildflow/shared';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';
import { normalizeKey, type InboundAliasMaps } from './inbound-catalog-match';

const EMPTY_ALIASES: InboundAliasMaps = {
  byDescription: new Map(),
  bySku: new Map(),
};

function isInboundAliasTableMissing(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2021') return true;
  }
  const msg = String(err);
  return msg.includes('inbound_catalog_aliases') && msg.includes('does not exist');
}

export async function loadInboundCatalogAliasMaps(companyId: string): Promise<InboundAliasMaps> {
  try {
    const rows = await prisma.inboundCatalogAlias.findMany({
      where: { companyId },
      select: { normalizedKey: true, skuKey: true, resourceId: true },
    });
    const byDescription = new Map<string, string>();
    const bySku = new Map<string, string>();
    for (const row of rows) {
      if (row.normalizedKey) byDescription.set(row.normalizedKey, row.resourceId);
      if (row.skuKey) bySku.set(row.skuKey, row.resourceId);
    }
    return { byDescription, bySku };
  } catch (err) {
    if (isInboundAliasTableMissing(err)) {
      logger.warn('inbound_catalog_aliases table missing; run DB migrations. Skipping learned mappings.');
      return EMPTY_ALIASES;
    }
    throw err;
  }
}

export async function upsertInboundCatalogAliasesFromLines(
  companyId: string,
  lines: InboundOrderLine[],
): Promise<void> {
  const ops: Array<ReturnType<typeof prisma.inboundCatalogAlias.upsert>> = [];
  for (const line of lines) {
    if (line.keep === false || !line.resourceId) continue;
    const descKey = normalizeKey(line.description);
    if (descKey.length >= 2) {
      ops.push(
        prisma.inboundCatalogAlias.upsert({
          where: {
            companyId_normalizedKey: { companyId, normalizedKey: descKey },
          },
          create: {
            companyId,
            normalizedKey: descKey,
            resourceId: line.resourceId,
            source: 'INBOUND_PO_ACCEPT',
          },
          update: {
            resourceId: line.resourceId,
            source: 'INBOUND_PO_ACCEPT',
          },
        }),
      );
    }
    const skuRaw = line.sku?.trim();
    if (skuRaw) {
      const skuKey = normalizeKey(skuRaw);
      if (skuKey.length >= 1) {
        ops.push(
          prisma.inboundCatalogAlias.upsert({
            where: {
              companyId_skuKey: { companyId, skuKey },
            },
            create: {
              companyId,
              normalizedKey: descKey || skuKey,
              skuKey,
              resourceId: line.resourceId,
              source: 'INBOUND_PO_ACCEPT',
            },
            update: {
              resourceId: line.resourceId,
              normalizedKey: descKey || skuKey,
              source: 'INBOUND_PO_ACCEPT',
            },
          }),
        );
      }
    }
  }
  if (ops.length === 0) return;
  try {
    await prisma.$transaction(ops);
  } catch (err) {
    if (isInboundAliasTableMissing(err)) {
      logger.warn('inbound_catalog_aliases table missing; could not save learned mappings.');
      return;
    }
    throw err;
  }
}