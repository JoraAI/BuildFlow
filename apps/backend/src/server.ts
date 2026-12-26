/**
 * BuildFlow - HTTP server entry point.
 */
import { applyReachableDatabaseUrl } from './config/reachable-database-url';

async function main(): Promise<void> {
  const { env } = await import('./config/env');
  await applyReachableDatabaseUrl();

  const { app } = await import('./app');
  const { logger } = await import('./config/logger');
  const { disconnectPrisma } = await import('./lib/prisma');
  const { disconnectRedis } = await import('./lib/redis');
  const { startSubscriptionCron } = await import('./jobs/subscription.cron');
  const { startNotificationWorker } = await import('./jobs/notification.worker');
  const { startInvoiceOverdueCron } = await import('./jobs/invoice-overdue.cron');
  const { startReportScheduleCron } = await import('./jobs/report-schedule.cron');
  const { startAuditLogRetentionCron } = await import('./jobs/audit-log-retention.cron');
  const { startDeliveryReminderCron } = await import('./jobs/delivery-reminder.cron');
  const { startEmailInboxCron } = await import('./services/email-inbox.worker');
  const { startWhatsAppBridges } = await import('./services/whatsapp-bridge.worker');

  const server = app.listen(env.PORT, () => {
    logger.info(`🚀 BuildFlow API listening on http://localhost:${env.PORT}`, {
      env: env.NODE_ENV,
      port: env.PORT,
    });
    startSubscriptionCron();
    startNotificationWorker();
    startInvoiceOverdueCron();
    startReportScheduleCron();
    startAuditLogRetentionCron();
    startDeliveryReminderCron();
    startEmailInboxCron();
    void startWhatsAppBridges();
  });

  let shuttingDown = false;

  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal}, shutting down gracefully...`);
    await new Promise<void>((resolve) => {
      server.close(() => {
        logger.info('HTTP server closed');
        resolve();
      });
    });
    await Promise.allSettled([disconnectPrisma(), disconnectRedis()]);
    if (signal === 'SIGINT') {
      process.exit(0);
    }
  }

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled promise rejection', { reason: String(reason) });
  });
  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception', { error: err.message, stack: err.stack });
    if (env.NODE_ENV === 'production') {
      process.exit(1);
    }
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});