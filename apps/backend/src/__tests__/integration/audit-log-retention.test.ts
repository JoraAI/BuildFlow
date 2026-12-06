/**
 * Audit log retention: entries older than the window are deleted, newer kept.
 * Uses a fake "now" in 1991 so real/seed audit rows are never touched.
 */
import { prisma } from '../../lib/prisma';
import { purgeOldAuditLogs, auditRetentionDays } from '../../jobs/audit-log-retention.cron';

describe('Audit log retention', () => {
  const ENTITY = `RetentionTest${Date.now()}`;
  let companyId: string;
  let userId: string;

  const NOW = new Date('1991-02-01T00:00:00Z');
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

  beforeAll(async () => {
    const user = await prisma.user.findFirst({ where: { email: 'owner@reddyconst.com' } });
    if (!user) throw new Error('seed owner missing');
    companyId = user.companyId;
    userId = user.id;
    await prisma.auditLog.createMany({
      data: [
        { companyId, userId, action: 'CREATE', entityType: ENTITY, entityId: 'old-1', createdAt: daysAgo(45) },
        { companyId, userId, action: 'UPDATE', entityType: ENTITY, entityId: 'old-2', createdAt: daysAgo(31) },
        { companyId, userId, action: 'UPDATE', entityType: ENTITY, entityId: 'keep-1', createdAt: daysAgo(29) },
        { companyId, userId, action: 'DELETE', entityType: ENTITY, entityId: 'keep-2', createdAt: daysAgo(1) },
      ],
    });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { entityType: ENTITY } });
  });

  it('defaults to 30 days and honours the env override', () => {
    const prev = process.env.AUDIT_LOG_RETENTION_DAYS;
    delete process.env.AUDIT_LOG_RETENTION_DAYS;
    expect(auditRetentionDays()).toBe(30);
    process.env.AUDIT_LOG_RETENTION_DAYS = '90';
    expect(auditRetentionDays()).toBe(90);
    process.env.AUDIT_LOG_RETENTION_DAYS = 'junk';
    expect(auditRetentionDays()).toBe(30);
    if (prev === undefined) delete process.env.AUDIT_LOG_RETENTION_DAYS;
    else process.env.AUDIT_LOG_RETENTION_DAYS = prev;
  });

  it('deletes entries older than 30 days and keeps the rest', async () => {
    const { deleted } = await purgeOldAuditLogs(30, NOW);
    expect(deleted).toBeGreaterThanOrEqual(2);

    const left = await prisma.auditLog.findMany({
      where: { entityType: ENTITY },
      select: { entityId: true },
      orderBy: { entityId: 'asc' },
    });
    expect(left.map((r) => r.entityId)).toEqual(['keep-1', 'keep-2']);
  });

  it('is idempotent', async () => {
    const { deleted } = await purgeOldAuditLogs(30, NOW);
    expect(deleted).toBe(0);
  });
});
