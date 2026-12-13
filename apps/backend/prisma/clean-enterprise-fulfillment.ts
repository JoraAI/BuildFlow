/**
 * Wipe enterprise IM order / fulfillment test data for a company.
 *
 * Uses short DB steps (not one giant transaction) so Neon/serverless completes reliably.
 *
 *   pnpm db:clean-enterprise-fulfillment --name "Sree Vijaya Sales" --yes
 *
 * Draft-only: --draft-only (no --yes required)
 */
import { Prisma, PrismaClient } from '@prisma/client';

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

function logStep(msg: string): void {
  // eslint-disable-next-line no-console
  console.log(msg);
}

/** One SQL pass: set stock_balances from summed movements (fast on Neon). */
async function rebuildStockBalancesSql(prisma: PrismaClient, companyId: string): Promise<number> {
  const updated = await prisma.$executeRaw`
    UPDATE stock_balances sb
    SET quantity = COALESCE((
      SELECT SUM(
        CASE WHEN sm.type = 'OUT' THEN -sm.quantity ELSE sm.quantity END
      )
      FROM stock_movements sm
      WHERE sm.location_id = sb.location_id AND sm.resource_id = sb.resource_id
    ), 0)
  FROM stock_locations sl
  WHERE sb.location_id = sl.id AND sl.company_id = ${companyId}::uuid
  `;
  return Number(updated);
}

async function purgeDraftOnly(prisma: PrismaClient, companyId: string): Promise<void> {
  const draftRuns = await prisma.deliveryRun.deleteMany({
    where: { companyId, status: 'DRAFT' },
  });
  const orphanDraftChallans = await prisma.deliveryChallan.deleteMany({
    where: { companyId, status: 'DRAFT', deliveryRunId: null },
  });
  const draftChallansRemoved = await prisma.deliveryChallan.deleteMany({
    where: { companyId, status: 'DRAFT' },
  });

  await prisma.inboundOrderMessage.updateMany({
    where: { companyId },
    data: { salesOrderId: null },
  });
  const draftsRemoved = await prisma.salesOrder.deleteMany({
    where: { companyId, status: 'DRAFT' },
  });

  const inboxRemoved = await prisma.inboundOrderMessage.deleteMany({ where: { companyId } });

  logStep('Enterprise fulfillment reset (draft-only)');
  logStep(`  draft delivery runs removed: ${draftRuns.count}`);
  logStep(`  orphan draft challans (no ride): ${orphanDraftChallans.count}`);
  logStep(`  draft challans removed: ${draftChallansRemoved.count}`);
  logStep(`  draft sales orders removed: ${draftsRemoved.count}`);
  logStep(`  inbound PO rows removed: ${inboxRemoved.count}`);
}

async function purgeAllOrders(prisma: PrismaClient, companyId: string, companyName: string): Promise<void> {
  const stats: Record<string, number> = {};

  logStep('Purging returns and credit notes…');
  const salesReturnIds = (
    await prisma.salesReturn.findMany({ where: { companyId }, select: { id: true } })
  ).map((r) => r.id);
  const creditNotes = await prisma.creditNote.findMany({
    where: { OR: [{ companyId }, { salesReturnId: { in: salesReturnIds } }] },
    select: { id: true },
  });
  if (creditNotes.length > 0) {
    await prisma.creditNoteLine.deleteMany({
      where: { creditNoteId: { in: creditNotes.map((n) => n.id) } },
    });
    await prisma.creditNote.deleteMany({ where: { id: { in: creditNotes.map((n) => n.id) } } });
  }
  stats.creditNotesRemoved = creditNotes.length;
  stats.salesReturnsRemoved = (await prisma.salesReturn.deleteMany({ where: { companyId } })).count;

  logStep('Purging invoices…');
  const invoiceIds = (
    await prisma.invoice.findMany({ where: { companyId }, select: { id: true } })
  ).map((i) => i.id);
  if (invoiceIds.length > 0) {
    await prisma.inventoryCashBookEntry.deleteMany({
      where: { companyId, invoiceId: { in: invoiceIds } },
    });
    await prisma.invoice.updateMany({
      where: { companyId },
      data: { stockMovementId: null },
    });
    await prisma.invoiceLineItem.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
  }
  stats.invoicesRemoved = (await prisma.invoice.deleteMany({ where: { companyId } })).count;

  logStep('Purging dispatch / GRN stock movements…');
  const challanIds = (
    await prisma.deliveryChallan.findMany({ where: { companyId }, select: { id: true } })
  ).map((c) => c.id);
  const grnIds = (
    await prisma.goodsReceiptNote.findMany({ where: { companyId }, select: { id: true } })
  ).map((g) => g.id);

  const movementWhere: Prisma.StockMovementWhereInput = {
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
          await prisma.stockMovement.findMany({
            where: movementWhere,
            select: { id: true },
          })
        ).map((m) => m.id)
      : [];
  if (movementIds.length > 0) {
    await prisma.stockMovement.deleteMany({ where: { id: { in: movementIds } } });
  }
  stats.stockMovementsRemoved = movementIds.length;

  logStep('Purging purchase returns…');
  const purchaseReturns = await prisma.purchaseReturn.findMany({
    where: { companyId },
    select: { id: true },
  });
  if (purchaseReturns.length > 0) {
    const debitNotes = await prisma.debitNote.findMany({
      where: { purchaseReturnId: { in: purchaseReturns.map((p) => p.id) } },
      select: { id: true },
    });
    if (debitNotes.length > 0) {
      await prisma.debitNoteLine.deleteMany({
        where: { debitNoteId: { in: debitNotes.map((d) => d.id) } },
      });
      await prisma.debitNote.deleteMany({ where: { id: { in: debitNotes.map((d) => d.id) } } });
    }
    await prisma.purchaseReturnLine.deleteMany({
      where: { purchaseReturnId: { in: purchaseReturns.map((p) => p.id) } },
    });
  }
  stats.purchaseReturnsRemoved = (await prisma.purchaseReturn.deleteMany({ where: { companyId } })).count;

  logStep('Purging challans, runs, sales orders, POs…');
  stats.challansRemoved = (await prisma.deliveryChallan.deleteMany({ where: { companyId } })).count;
  stats.runsRemoved = (await prisma.deliveryRun.deleteMany({ where: { companyId } })).count;
  stats.inboxRemoved = (await prisma.inboundOrderMessage.deleteMany({ where: { companyId } })).count;

  await prisma.quote.updateMany({
    where: { companyId, salesOrderId: { not: null } },
    data: { salesOrderId: null },
  });

  stats.salesOrdersRemoved = (await prisma.salesOrder.deleteMany({ where: { companyId } })).count;

  logStep('Purging vendor bills…');
  const billIds = (await prisma.bill.findMany({ where: { companyId }, select: { id: true } })).map(
    (b) => b.id,
  );
  if (billIds.length > 0) {
    await prisma.inventoryCashBookEntry.deleteMany({
      where: { companyId, billId: { in: billIds } },
    });
  }
  const debitNoteIds = (
    await prisma.debitNote.findMany({ where: { companyId }, select: { id: true } })
  ).map((d) => d.id);
  if (debitNoteIds.length > 0) {
    await prisma.debitNoteLine.deleteMany({
      where: { debitNoteId: { in: debitNoteIds } },
    });
    await prisma.debitNote.deleteMany({ where: { companyId } });
  }
  stats.debitNotesRemoved = debitNoteIds.length;
  stats.billsRemoved = (await prisma.bill.deleteMany({ where: { companyId } })).count;

  stats.grnsRemoved = (await prisma.goodsReceiptNote.deleteMany({ where: { companyId } })).count;
  stats.posRemoved = (await prisma.purchaseOrder.deleteMany({ where: { companyId } })).count;

  logStep('Purging order notifications…');
  const userIds = (
    await prisma.user.findMany({ where: { companyId }, select: { id: true } })
  ).map((u) => u.id);
  stats.notificationsRemoved =
    userIds.length > 0
      ? (
          await prisma.notification.deleteMany({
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
        ).count
      : 0;

  logStep('Rebuilding stock balances from movements…');
  stats.balancesUpdated = await rebuildStockBalancesSql(prisma, companyId);

  logStep(`Enterprise orders purged for ${companyName}`);
  for (const [key, val] of Object.entries(stats)) {
    logStep(`  ${key}: ${val}`);
  }
  logStep('Done.');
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

main()
  .then(() => {
    process.exit(0);
  })
  .catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });