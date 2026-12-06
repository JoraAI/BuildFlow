/**
 * Audit / activity log retention.
 *
 * Permanently deletes audit_logs rows older than the retention window
 * (default 30 days, override with AUDIT_LOG_RETENTION_DAYS). Runs daily and
 * deletes in batches so a large backlog never holds a long table lock.
 */
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 5000;

export const DEFAULT_AUDIT_RETENTION_DAYS = 30;

export function auditRetentionDays(): number {
  const raw = Number(process.env.AUDIT_LOG_RETENTION_DAYS);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : DEFAULT_AUDIT_RETENTION_DAYS;
}

export async function purgeOldAuditLogs(
  retentionDays: number = auditRetentionDays(),
  now: Date = new Date(),
): Promise<{ deleted: number }> {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  let deleted = 0;

  for (;;) {
    const batch = await prisma.auditLog.findMany({
      where: { createdAt: { lt: cutoff } },
      select: { id: true },
      take: BATCH_SIZE,
    });
    if (batch.length === 0) break;
    const res = await prisma.auditLog.deleteMany({
      where: { id: { in: batch.map((r) => r.id) } },
    });
    deleted += res.count;
    if (batch.length < BATCH_SIZE) break;
  }

  if (deleted > 0) {
    logger.info(`Audit log retention removed ${deleted} entries older than ${retentionDays} days`);
  }
  return { deleted };
}

export function startAuditLogRetentionCron(): void {
  const run = () => {
    purgeOldAuditLogs().catch((err) => {
      logger.error('Audit log retention cron failed', { error: String(err) });
    });
  };

  // Initial run after startup (4 min delay for DB readiness), then daily.
  setTimeout(run, 240_000);
  setInterval(run, DAY_MS);
  logger.info(`Audit log retention cron scheduled (daily, keep ${auditRetentionDays()} days)`);
}
