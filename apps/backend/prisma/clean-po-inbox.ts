/**
 * Remove all customer PO inbox rows for a company (testing / reset).
 *
 *   pnpm exec tsx prisma/clean-po-inbox.ts --name "Sree Vijaya Sales"
 */
import { PrismaClient } from '@prisma/client';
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

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  return process.argv[i + 1];
}

async function main(): Promise<void> {
  const name = arg('name') ?? arg('company');
  if (!name?.trim()) throw new Error('Pass --name "Company name"');

  await ensureReachableDatabaseUrl();
  const prisma = new PrismaClient();

  try {
    const company = await prisma.company.findFirst({
      where: { name: { equals: name.trim(), mode: 'insensitive' } },
    });
    if (!company) throw new Error(`Company not found: ${name}`);

    const rows = await prisma.inboundOrderMessage.findMany({
      where: { companyId: company.id },
      select: { id: true, salesOrderId: true, subject: true, status: true },
    });

    const owner = await prisma.user.findFirst({
      where: { companyId: company.id, role: 'OWNER', isActive: true },
      select: { id: true, role: true },
    });

    let draftsCancelled = 0;
    for (const row of rows) {
      if (!row.salesOrderId || !owner) continue;
      const so = await prisma.salesOrder.findFirst({
        where: { id: row.salesOrderId, companyId: company.id },
        select: { status: true },
      });
      if (so?.status === 'DRAFT') {
        await updateSalesOrderStatus(company.id, owner.id, owner.role, row.salesOrderId, 'cancel').catch(
          () => undefined,
        );
        draftsCancelled += 1;
      }
    }

    const deleted = await prisma.inboundOrderMessage.deleteMany({ where: { companyId: company.id } });

    // eslint-disable-next-line no-console
    console.log(`PO inbox cleared for ${company.name}`);
    // eslint-disable-next-line no-console
    console.log(`  inbound rows removed: ${deleted.count}`);
    // eslint-disable-next-line no-console
    console.log(`  draft sales orders cancelled: ${draftsCancelled}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});