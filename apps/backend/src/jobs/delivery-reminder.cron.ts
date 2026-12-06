/**
 * Scheduled-delivery reminder worker: notifies 2 days before a delivery date.
 * Runs every few hours; each order is reminded once (deliveryReminderSentAt).
 */
import { sendDueDeliveryReminders } from '../services/delivery-reminder.service';
import { logger } from '../config/logger';

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

export function startDeliveryReminderCron(): void {
  const run = () => {
    sendDueDeliveryReminders().catch((err) => {
      logger.error('Delivery reminder cron failed', { error: String(err) });
    });
  };

  // Initial run after startup (5 min delay for DB readiness).
  setTimeout(run, 300_000);
  setInterval(run, SIX_HOURS_MS);
  logger.info('Delivery reminder cron scheduled (every 6h)');
}
