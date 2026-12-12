/**
 * Learned PO line → catalog mappings for repeat uploads.
 */
import type { InboundOrderLine } from '@buildflow/shared';
import { prisma } from '../lib/prisma';
import { normalizeKey, type InboundAliasMaps } from './inbound-catalog-match';

export async function loadInboundCatalogAliasMaps(companyId: string): Promise<InboundAliasMaps> {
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
  if (ops.length > 0) await prisma.$transaction(ops);
}