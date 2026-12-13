/**
 * Reset enterprise IM fulfillment test data for a company:
 * PO inbox, draft sales orders, draft delivery runs, draft challans.
 * Does not reverse stock for dispatched challans — use only on demo/test tenants.
 *
 *   pnpm db:clean-enterprise-fulfillment --name "Sree Vijaya Sales"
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

    const owner = await prisma.user.findFirst({
      where: { companyId: company.id, role: 'OWNER', isActive: true },
      select: { id: true, role: true },
    });

    const draftRuns = await prisma.deliveryRun.deleteMany({
      where: { companyId: company.id, status: 'DRAFT' },
    });

    const draftChallansRemoved = await prisma.deliveryChallan.deleteMany({
      where: { companyId: company.id, status: 'DRAFT' },
    });

    let draftsCancelled = 0;
    if (owner) {
      const draftOrders = await prisma.salesOrder.findMany({
        where: { companyId: company.id, status: 'DRAFT' },
        select: { id: true },
      });
      for (const { id } of draftOrders) {
        await updateSalesOrderStatus(company.id, owner.id, owner.role, id, 'cancel').catch(
          () => undefined,
        );
        draftsCancelled += 1;
      }
    }

    const inboxRemoved = await prisma.inboundOrderMessage.deleteMany({
      where: { companyId: company.id },
    });

    // eslint-disable-next-line no-console
    console.log(`Enterprise fulfillment reset for ${company.name}`);
    // eslint-disable-next-line no-console
    console.log(`  draft delivery runs removed: ${draftRuns.count}`);
    // eslint-disable-next-line no-console
    console.log(`  draft challans removed: ${draftChallansRemoved.count}`);
    // eslint-disable-next-line no-console
    console.log(`  draft sales orders cancelled: ${draftsCancelled}`);
    // eslint-disable-next-line no-console
    console.log(`  inbound PO rows removed: ${inboxRemoved.count}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});