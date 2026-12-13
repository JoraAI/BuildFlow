/**
 * Wipe enterprise IM order / fulfillment test data for a company.
 *
 * Default: remove ALL sales orders, inbound customer POs, vendor POs, GRNs,
 * delivery runs, challans, and related stock movements; rebuild on-hand from
 * remaining movements (opening stock, adjustments, etc.).
 *
 *   pnpm db:clean-enterprise-fulfillment --name "Sree Vijaya Sales" --yes
 *
 * Draft-only (legacy): --draft-only (no --yes required)
 */
import { Prisma, PrismaClient } from '@prisma/client';
import { updateSalesOrderStatus } from '../src/services/sales-order.service';

async function ensureReachableDatabaseUrl(): Promise<void> {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error('DATABASE_URL is required');
  const u = new URL(raw);
  const hostname = u.hostname;
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
  ) {
    return;
  }
  let ip: string | undefined;
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
      { headers: { accept: 'application/dns-json' } },
    );
    const data = (await res.json()) as { Answer?: Array<{ type: number; data: string }> };
    ip = data.Answer?.find((a) => a.type === 1)?.data;
  } catch {
    ip = undefined;
  }
  if (!ip) throw new Error(`Could not resolve ${hostname} via Cloudflare DNS`);
  u.hostname = ip;
  if (!u.searchParams.get('options')) {
    u.searchParams.set('options', `endpoint=${hostname.split('.')[0]}`);
  }
  if (!u.searchParams.get('sslmode')) u.searchParams.set('sslmode', 'require');
  process.env.DATABASE_URL = u.toString();
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  return process.argv[i + 1];
}

async function rebuildStockBalances(tx: Prisma.TransactionClient, companyId: string): Promise<number> {
  const locations = await tx.stockLocation.findMany({
    where: { companyId },
    select: { id: true },
  });
  let updated = 0;
  for (const { id: locationId } of locations) {
    const movements = await tx.stockMovement.findMany({
      where: { locationId },
      select: { resourceId: true, quantity: true, type: true },
    });
    const net = new Map<string, number>();
    for (const m of movements) {
      const q = Number(m.quantity);
      const signed =
        m.type === 'OUT' ? -q : m.type === 'IN' ? q : q;
      net.set(m.resourceId, (net.get(m.resourceId) ?? 0) + signed);
    }
    const existing = await tx.stockBalance.findMany({ where: { locationId } });
    const seen = new Set<string>();
    for (const bal of existing) {
      const quantity = net.get(bal.resourceId) ?? 0;
      await tx.stockBalance.update({
        where: { id: bal.id },
        data: { quantity },
      });
      seen.add(bal.resourceId);
      updated += 1;
    }
    for (const [resourceId, quantity] of net) {
      if (seen.has(resourceId)) continue;
      if (quantity === 0) continue;
      await tx.stockBalance.create({
        data: { locationId, resourceId, quantity },
      });
      updated += 1;
    }
  }
  return updated;
}

async function purgeDraftOnly(prisma: PrismaClient, companyId: string): Promise<void> {
  const owner = await prisma.user.findFirst({
    where: { companyId, role: 'OWNER', isActive: true },
    select: { id: true, role: true },
  });

  const draftRuns = await prisma.deliveryRun.deleteMany({
    where: { companyId, status: 'DRAFT' },
  });
  const draftChallansRemoved = await prisma.deliveryChallan.deleteMany({
    where: { companyId, status: 'DRAFT' },
  });

  let draftsCancelled = 0;
  if (owner) {
    const draftOrders = await prisma.salesOrder.findMany({
      where: { companyId, status: 'DRAFT' },
      select: { id: true },
    });
    for (const { id } of draftOrders) {
      await updateSalesOrderStatus(companyId, owner.id, owner.role, id, 'cancel').catch(() => undefined);
      draftsCancelled += 1;
    }
  }

  const inboxRemoved = await prisma.inboundOrderMessage.deleteMany({ where: { companyId } });

  // eslint-disable-next-line no-console
  console.log('Enterprise fulfillment reset (draft-only)');
  // eslint-disable-next-line no-console
  console.log(`  draft delivery runs removed: ${draftRuns.count}`);
  // eslint-disable-next-line no-console
  console.log(`  draft challans removed: ${draftChallansRemoved.count}`);
  // eslint-disable-next-line no-console
  console.log(`  draft sales orders cancelled: ${draftsCancelled}`);
  // eslint-disable-next-line no-console
  console.log(`  inbound PO rows removed: ${inboxRemoved.count}`);
}

async function purgeAllOrders(prisma: PrismaClient, companyId: string, companyName: string): Promise<void> {
  const stats = await prisma.$transaction(
    async (tx) => {
    const challanIds = (
      await tx.deliveryChallan.findMany({ where: { companyId }, select: { id: true } })
    ).map((c) => c.id);
    const grnIds = (
      await tx.goodsReceiptNote.findMany({ where: { companyId }, select: { id: true } })
    ).map((g) => g.id);

    const salesReturnIds = (
      await tx.salesReturn.findMany({ where: { companyId }, select: { id: true } })
    ).map((r) => r.id);

    const creditNotes = await tx.creditNote.findMany({
      where: { OR: [{ companyId }, { salesReturnId: { in: salesReturnIds } }] },
      select: { id: true },
    });
    if (creditNotes.length > 0) {
      await tx.creditNoteLine.deleteMany({
        where: { creditNoteId: { in: creditNotes.map((n) => n.id) } },
      });
      await tx.creditNote.deleteMany({
        where: { id: { in: creditNotes.map((n) => n.id) } },
      });
    }
    const salesReturnsRemoved = await tx.salesReturn.deleteMany({ where: { companyId } });

    const invoiceIds = (
      await tx.invoice.findMany({ where: { companyId }, select: { id: true } })
    ).map((i) => i.id);
    if (invoiceIds.length > 0) {
      await tx.inventoryCashBookEntry.deleteMany({
        where: { companyId, invoiceId: { in: invoiceIds } },
      });
      await tx.invoice.updateMany({
        where: { companyId },
        data: { stockMovementId: null },
      });
      await tx.invoiceLineItem.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
    }
    const invoicesRemoved = await tx.invoice.deleteMany({ where: { companyId } });

    const movementFilter: Prisma.StockMovementWhereInput = {
      location: { companyId },
      OR: [
        ...(challanIds.length
          ? [{ referenceType: 'DELIVERY_CHALLAN', referenceId: { in: challanIds } }]
          : []),
        ...(grnIds.length ? [{ referenceType: 'GRN', referenceId: { in: grnIds } }] : []),
      ],
    };
    const movementIds =
      challanIds.length || grnIds.length
        ? (
            await tx.stockMovement.findMany({
              where: movementFilter,
              select: { id: true },
            })
          ).map((m) => m.id)
        : [];

    if (movementIds.length > 0) {
      await tx.invoice.updateMany({
        where: { companyId, stockMovementId: { in: movementIds } },
        data: { stockMovementId: null },
      });
      await tx.stockMovement.deleteMany({ where: { id: { in: movementIds } } });
    }

    const purchaseReturns = await tx.purchaseReturn.findMany({
      where: { companyId },
      select: { id: true },
    });
    if (purchaseReturns.length > 0) {
      const debitNotes = await tx.debitNote.findMany({
        where: { purchaseReturnId: { in: purchaseReturns.map((p) => p.id) } },
        select: { id: true },
      });
      if (debitNotes.length > 0) {
        await tx.debitNoteLine.deleteMany({
          where: { debitNoteId: { in: debitNotes.map((d) => d.id) } },
        });
        await tx.debitNote.deleteMany({ where: { id: { in: debitNotes.map((d) => d.id) } } });
      }
      await tx.purchaseReturnLine.deleteMany({
        where: { purchaseReturnId: { in: purchaseReturns.map((p) => p.id) } },
      });
    }
    const purchaseReturnsRemoved = await tx.purchaseReturn.deleteMany({ where: { companyId } });

    const challansRemoved = await tx.deliveryChallan.deleteMany({ where: { companyId } });
    const runsRemoved = await tx.deliveryRun.deleteMany({ where: { companyId } });
    const inboxRemoved = await tx.inboundOrderMessage.deleteMany({ where: { companyId } });

    await tx.quote.updateMany({
      where: { companyId, salesOrderId: { not: null } },
      data: { salesOrderId: null },
    });

    const salesOrdersRemoved = await tx.salesOrder.deleteMany({ where: { companyId } });

    await tx.bill.updateMany({
      where: { companyId },
      data: { purchaseOrderId: null, goodsReceiptId: null },
    });

    const grnsRemoved = await tx.goodsReceiptNote.deleteMany({ where: { companyId } });
    const posRemoved = await tx.purchaseOrder.deleteMany({ where: { companyId } });

    const companyUsers = await tx.user.findMany({
      where: { companyId },
      select: { id: true },
    });
    const userIds = companyUsers.map((u) => u.id);
    const notificationsRemoved =
      userIds.length > 0
        ? await tx.notification.deleteMany({
            where: {
              userId: { in: userIds },
              type: {
                in: [
                  'SALES_ORDER_PARTIAL_DISPATCH',
                  'SALES_ORDER_FULLY_DELIVERED',
                  'INBOUND_PO_RECEIVED',
                  'INBOUND_PO_DRAFT_READY',
                ],
              },
            },
          })
        : { count: 0 };

    const balancesUpdated = await rebuildStockBalances(tx, companyId);

    return {
      invoicesRemoved: invoicesRemoved.count,
      salesReturnsRemoved: salesReturnsRemoved.count,
      creditNotesRemoved: creditNotes.length,
      stockMovementsRemoved: movementIds.length,
      purchaseReturnsRemoved: purchaseReturnsRemoved.count,
      challansRemoved: challansRemoved.count,
      runsRemoved: runsRemoved.count,
      inboxRemoved: inboxRemoved.count,
      salesOrdersRemoved: salesOrdersRemoved.count,
      grnsRemoved: grnsRemoved.count,
      posRemoved: posRemoved.count,
      notificationsRemoved: notificationsRemoved.count,
      balancesUpdated,
    };
  },
    { timeout: 120_000 },
  );

  // eslint-disable-next-line no-console
  console.log(`Enterprise orders purged for ${companyName}`);
  for (const [key, val] of Object.entries(stats)) {
    // eslint-disable-next-line no-console
    console.log(`  ${key}: ${val}`);
  }
}

async function main(): Promise<void> {
  const name = arg('name') ?? arg('company');
  if (!name?.trim()) throw new Error('Pass --name "Company name"');

  const draftOnly = hasFlag('draft-only');
  if (!draftOnly && !hasFlag('yes')) {
    throw new Error('Full purge deletes ALL sales orders and POs. Re-run with --yes to confirm.');
  }

  await ensureReachableDatabaseUrl();
  const prisma = new PrismaClient();

  try {
    const company = await prisma.company.findFirst({
      where: { name: { equals: name.trim(), mode: 'insensitive' } },
    });
    if (!company) throw new Error(`Company not found: ${name}`);

    if (draftOnly) {
      await purgeDraftOnly(prisma, company.id);
    } else {
      await purgeAllOrders(prisma, company.id, company.name);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});