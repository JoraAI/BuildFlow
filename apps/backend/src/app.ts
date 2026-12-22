/**
 * BuildFlow - Express app composition (no listen()).
 * Enterprise IM branch: inventory + auth only (construction ERP routes removed).
 */
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { env } from './config/env';
import { logger } from './config/logger';
import { errorHandler, notFoundHandler } from './middleware/error';
import { apiLimiter } from './middleware/rateLimiter';
import { authRouter } from './routes/auth.routes';
import { healthRouter } from './routes/health.routes';
import { projectRouter } from './routes/project.routes';
import { resourceRouter } from './routes/resource.routes';
import { invoiceRouter, invoiceProjectRouter } from './routes/invoice.routes';
import { billRouter, billProjectRouter } from './routes/bill.routes';
import chatbotRouter from './routes/chatbot.routes';
import notificationRouter from './routes/notification.routes';
import paymentRouter from './routes/payment.routes';
import pdfReportRouter from './routes/pdf-report.routes';
import settingsRouter from './routes/settings.routes';
import platformRouter from './routes/platform.routes';
import { procurementRouter } from './routes/procurement.routes';
import { partyRouter } from './routes/party.routes';
import { inventoryStockRouter } from './routes/inventory-stock.routes';
import { transactionRouter } from './routes/transaction.routes';
import { fleetVehicleRouter } from './routes/fleet-vehicle.routes';
import { warehouseRouter } from './routes/warehouse.routes';
import { reorderRouter } from './routes/reorder.routes';
import { inventoryAnalyticsRouter } from './routes/inventory-analytics.routes';
import { inventoryAiRouter } from './routes/inventory-ai.routes';
import { inboundOrderRouter } from './routes/inbound-order.routes';
import { productAliasRouter } from './routes/product-alias.routes';
import { inventoryGtmRouter } from './routes/inventory-gtm.routes';
import { inventoryCatalogRouter } from './routes/inventory-catalog.routes';
import { companyUnitRouter } from './routes/company-unit.routes';
import { buyerPublicRouter, b2bStaffRouter } from './routes/b2b.routes';
import { cashBookRouter } from './routes/cash-book.routes';
import { inventoryActivityRouter } from './routes/inventory-activity.routes';
import { inventoryBackupRouter } from './routes/inventory-backup.routes';
import { auditorRouter } from './routes/auditor.routes';
import { inventoryTraceabilityRouter } from './routes/inventory-traceability.routes';
import { accountingExportRouter } from './routes/accounting-export.routes';
import { i18nRouter } from './routes/i18n.routes';

const app = express();

app.set('trust proxy', 1);

app.disable('x-powered-by');
// Public API is called cross-origin from Vercel / Expo web. Default Helmet CORP
// (`same-origin`) can interfere with credentialed browser fetches.
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }),
);
const corsAllowlist = new Set(
  env.CORS_ORIGIN.split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
);

function isLocalDevOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

/** Enterprise / preview frontends on Vercel (exact host or deployment URLs). */
function isVercelFrontendOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return (
      host === 'buildflow-mobile.vercel.app' ||
      (host.endsWith('.vercel.app') && host.includes('buildflow-mobile'))
    );
  } catch {
    return false;
  }
}

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (
        corsAllowlist.has(origin) ||
        isVercelFrontendOrigin(origin) ||
        (env.NODE_ENV !== 'production' && isLocalDevOrigin(origin))
      ) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  }),
);
app.use(compression());
app.use('/api/auth', (_req, res, next) => {
  res.removeHeader('Content-Encoding');
  next();
});
app.use(cookieParser());

app.use('/api/webhooks/razorpay', express.raw({ type: '*/*', limit: '1mb' }));
app.use('/api/webhooks/saas', express.raw({ type: '*/*', limit: '1mb' }));
app.use('/api/webhooks/stripe', express.raw({ type: '*/*', limit: '1mb' }));

app.use(express.json({ limit: '12mb' }));
app.use(express.urlencoded({ extended: true, limit: '12mb' }));

const stream = { write: (msg: string) => logger.info(msg.trim()) };
app.use(
  morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev', {
    stream,
    skip: (req) => req.path === '/health',
  }),
);

app.use('/health', healthRouter);
app.use('/api', apiLimiter);

app.use('/api/buyer', buyerPublicRouter);
app.use('/api/auth', authRouter);
app.use('/api/platform', platformRouter);
app.use('/api', paymentRouter);
app.use('/api/projects', projectRouter);
app.use('/api/resources', resourceRouter);
app.use('/api/inventory/parties', partyRouter);
app.use('/api/inventory/units', companyUnitRouter);
app.use('/api/inventory/stock', inventoryStockRouter);
app.use('/api/inventory/transactions', transactionRouter);
app.use('/api/inventory/fleet-vehicles', fleetVehicleRouter);
app.use('/api/inventory', warehouseRouter);
app.use('/api/inventory', inventoryGtmRouter);
app.use('/api/inventory', inventoryCatalogRouter);
app.use('/api/inventory/auditor', auditorRouter);
app.use('/api/inventory/activity', inventoryActivityRouter);
app.use('/api/inventory/backup', inventoryBackupRouter);
app.use('/api/inventory/cash-book', cashBookRouter);
app.use('/api/inventory/b2b', b2bStaffRouter);
app.use('/api/inventory/reorder', reorderRouter);
app.use('/api/inventory/analytics', inventoryAnalyticsRouter);
app.use('/api/inventory/ai', inventoryAiRouter);
app.use('/api/inventory/inbound-orders', inboundOrderRouter);
app.use('/api/inventory/product-aliases', productAliasRouter);
app.use('/api/reports/pdf', pdfReportRouter);
app.use('/api/projects', invoiceProjectRouter);
app.use('/api/invoices', invoiceRouter);
app.use('/api/projects', billProjectRouter);
app.use('/api/bills', billRouter);
app.use('/api/chatbot', chatbotRouter);
app.use('/api/notifications', notificationRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/projects', procurementRouter);
app.use('/api/projects', inventoryTraceabilityRouter);
app.use('/api/export', accountingExportRouter);
app.use('/api/i18n', i18nRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export { app };
