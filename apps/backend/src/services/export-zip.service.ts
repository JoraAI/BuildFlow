/**
 * BuildFlow - Company Data ZIP Export service (IM branch).
 *
 * Gathers company-scoped IM data and streams a multi-file ZIP archive.
 * Construction ERP tables (WBS/tasks/estimates/BOQ/daily reports) are omitted.
 */
import archiver from 'archiver';
import type { Response } from 'express';
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';

export interface ExportSnapshot {
  exportedAt: string;
  counts: Record<string, number>;
}

/**
 * Pulls every company-scoped IM entity and returns an object keyed by filename.
 * Password hashes are redacted.
 */
export async function gatherCompanyData(companyId: string) {
  const [
    company,
    users,
    projects,
    resources,
    materialPriceHistory,
    invoices,
    invoiceLineItems,
    bills,
    journalEntries,
    notifications,
    auditLogs,
    chatMessages,
  ] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
    prisma.user.findMany({ where: { companyId } }),
    prisma.project.findMany({ where: { companyId } }),
    prisma.resource.findMany({ where: { companyId } }),
    prisma.materialPriceHistory.findMany({ where: { companyId } }),
    prisma.invoice.findMany({ where: { companyId, status: { not: 'DRAFT' } } }),
    prisma.invoiceLineItem.findMany({
      where: { invoice: { companyId, status: { not: 'DRAFT' } } },
    }),
    prisma.bill.findMany({
      where: { companyId, status: { notIn: ['DRAFT', 'REJECTED'] } },
    }),
    prisma.journalEntry.findMany({ where: { companyId } }),
    prisma.notification.findMany({ where: { user: { companyId } } }),
    prisma.auditLog.findMany({ where: { companyId } }),
    prisma.chatMessage.findMany({ where: { companyId } }),
  ]);

  const [
    customers,
    vendors,
    cashBookEntries,
    cashBookCategories,
    salesOrders,
    salesOrderLines,
    purchaseOrders,
    purchaseOrderLines,
    goodsReceipts,
    goodsReceiptLines,
    stockLocations,
  ] = await Promise.all([
    prisma.customer.findMany({ where: { companyId } }),
    prisma.vendor.findMany({ where: { companyId } }),
    prisma.inventoryCashBookEntry.findMany({ where: { companyId } }),
    prisma.inventoryCashBookCategory.findMany({ where: { companyId } }),
    prisma.salesOrder.findMany({ where: { companyId } }),
    prisma.salesOrderLine.findMany({ where: { salesOrder: { companyId } } }),
    prisma.purchaseOrder.findMany({ where: { companyId } }),
    prisma.purchaseOrderLine.findMany({ where: { purchaseOrder: { companyId } } }),
    prisma.goodsReceiptNote.findMany({ where: { companyId } }),
    prisma.goodsReceiptLine.findMany({ where: { grn: { companyId } } }),
    prisma.stockLocation.findMany({ where: { companyId } }),
  ]);

  const redactedUsers = users.map((u) => ({ ...u, passwordHash: '[REDACTED]' }));

  return {
    'company.json': company,
    'users.json': redactedUsers,
    'projects.json': projects,
    'resources.json': resources,
    'material-price-history.json': materialPriceHistory,
    'invoices.json': invoices,
    'invoice-line-items.json': invoiceLineItems,
    'bills.json': bills,
    'journal-entries.json': journalEntries,
    'notifications.json': notifications,
    'audit-logs.json': auditLogs,
    'chat-messages.json': chatMessages,
    'customers.json': customers,
    'vendors.json': vendors,
    'cash-book-entries.json': cashBookEntries,
    'cash-book-categories.json': cashBookCategories,
    'sales-orders.json': salesOrders,
    'sales-order-lines.json': salesOrderLines,
    'purchase-orders.json': purchaseOrders,
    'purchase-order-lines.json': purchaseOrderLines,
    'goods-receipts.json': goodsReceipts,
    'goods-receipt-lines.json': goodsReceiptLines,
    'stock-locations.json': stockLocations,
  };
}

function buildSummaryCsv(
  projects: Array<Record<string, unknown>>,
  invoices: Array<Record<string, unknown>>,
  bills: Array<Record<string, unknown>>,
): string {
  const header = [
    'project_id',
    'project_name',
    'status',
    'budget',
    'start_date',
    'end_date',
    'invoice_count',
    'bill_count',
  ].join(',');
  const invoiceByProject = new Map<string, number>();
  invoices.forEach((i) => {
    const pid = String(i.projectId ?? '');
    invoiceByProject.set(pid, (invoiceByProject.get(pid) ?? 0) + 1);
  });
  const billByProject = new Map<string, number>();
  bills.forEach((b) => {
    const pid = String(b.projectId ?? '');
    billByProject.set(pid, (billByProject.get(pid) ?? 0) + 1);
  });
  const rows = projects.map((p) =>
    [
      String(p.id ?? ''),
      `"${String(p.name ?? '').replace(/"/g, '""')}"`,
      String(p.status ?? ''),
      String(p.budget ?? 0),
      String(p.startDate ?? ''),
      String(p.endDate ?? ''),
      String(invoiceByProject.get(String(p.id)) ?? 0),
      String(billByProject.get(String(p.id)) ?? 0),
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

export async function streamCompanyZip(
  companyId: string,
  res: Response,
): Promise<ExportSnapshot> {
  const data = await gatherCompanyData(companyId);
  const counts: Record<string, number> = {};
  for (const [file, value] of Object.entries(data)) {
    counts[file] = Array.isArray(value) ? value.length : 1;
  }

  const company = data['company.json'] as { name?: string };
  const safeName = (company.name ?? 'company').replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `buildflow-export-${safeName}-${stamp}.zip`;

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');

  const archive = archiver('zip', { zlib: { level: 6 } });
  const manifest = {
    appName: 'BuildFlow',
    version: '2.0',
    exportedAt: new Date().toISOString(),
    companyId,
    fileCount: Object.keys(data).length,
    counts,
  };

  await new Promise<void>((resolve, reject) => {
    archive.on('error', (err: Error) => {
      logger.error('ZIP export error', { error: err.message, companyId });
      // If headers not sent, send 500; otherwise abort.
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: { code: 'EXPORT_FAILED', message: err.message } });
      } else {
        res.end();
      }
      reject(err);
    });
    archive.on('end', resolve);
    archive.pipe(res);

    // Add each JSON file
    for (const [file, value] of Object.entries(data)) {
      archive.append(JSON.stringify(value, null, 2), { name: file });
    }

    // Manifest
    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });

    // CSV summary
    const csv = buildSummaryCsv(
      (data['projects.json'] as Array<Record<string, unknown>>) ?? [],
      (data['invoices.json'] as Array<Record<string, unknown>>) ?? [],
      (data['bills.json'] as Array<Record<string, unknown>>) ?? [],
    );
    archive.append(csv, { name: 'project-summary.csv' });

    archive.finalize();
  });

  return { exportedAt: manifest.exportedAt, counts };
}
