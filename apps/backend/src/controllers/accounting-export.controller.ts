import { Request, Response, NextFunction } from 'express';
import * as svc from '../services/accounting-export.service';

export async function exportJournal(req: Request, res: Response, next: NextFunction) {
  try {
    const csv = await svc.exportJournalEntriesCSV(req.user!.companyId, req.query as never);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="journal-entries.csv"');
    res.send(csv);
  } catch (e) { next(e); }
}
export async function exportSales(req: Request, res: Response, next: NextFunction) {
  try {
    const csv = await svc.exportSalesRegisterCSV(req.user!.companyId, req.query as never);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="sales-register.csv"');
    res.send(csv);
  } catch (e) { next(e); }
}
export async function exportPurchase(req: Request, res: Response, next: NextFunction) {
  try {
    const csv = await svc.exportPurchaseRegisterCSV(req.user!.companyId, req.query as never);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="purchase-register.csv"');
    res.send(csv);
  } catch (e) { next(e); }
}
export async function exportQuickBooks(req: Request, res: Response, next: NextFunction) {
  try {
    const csv = await svc.exportQuickBooksJournalCSV(req.user!.companyId, req.query as never);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="quickbooks-journal.csv"');
    res.send(csv);
  } catch (e) { next(e); }
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function exportOutstandingReceivable(req: Request, res: Response, next: NextFunction) {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const body = await svc.exportOutstandingReceivableXlsx(req.user!.companyId, { status, q });
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', 'attachment; filename="outstanding-receivable.xlsx"');
    res.send(body);
  } catch (e) {
    next(e);
  }
}

export async function exportOutstandingPayable(req: Request, res: Response, next: NextFunction) {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const body = await svc.exportOutstandingPayableXlsx(req.user!.companyId, { status, q });
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', 'attachment; filename="outstanding-payable.xlsx"');
    res.send(body);
  } catch (e) {
    next(e);
  }
}
