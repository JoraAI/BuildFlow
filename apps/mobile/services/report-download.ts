/**
 * BuildFlow - Shared report PDF download helper.
 *
 * Centralizes the download + share pattern used by Reports Hub, Subcontracts,
 * Resources, and entity detail screens.
 */
import { apiDownload } from '@/lib/api-client';
import * as Sharing from 'expo-sharing';
import { Alert, Platform } from 'react-native';
import { toast } from '@/components/ui';

/**
 * Download a PDF from an authenticated API path and share it via the OS share
 * sheet (or trigger a browser download on web).
 */
export async function downloadReportPdf(apiPath: string, filename: string): Promise<void> {
  try {
    toast.info('Preparing PDF…');
    const uri = await apiDownload(apiPath, filename, 'application/pdf');
    if (uri && (await Sharing.isAvailableAsync())) {
      try {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
        toast.success('PDF ready to share');
      } catch (shareErr) {
        const msg = shareErr instanceof Error ? shareErr.message : '';
        if (/cancel|dismiss/i.test(msg)) {
          toast.success('PDF saved on this device');
          return;
        }
        throw shareErr;
      }
      return;
    }
    // Web: apiDownload already triggered the browser download (uri is null).
    toast.success(Platform.OS === 'web' ? 'PDF download started' : 'PDF saved to device');
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Could not download report';
    toast.error(message);
    // Alert is unreliable on web; keep it as a native fallback only.
    if (Platform.OS !== 'web') {
      Alert.alert('Download failed', message);
    }
  }
}

function mailroomExportQueryString(filters: Record<string, unknown>, stage?: string): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value == null || value === '') continue;
    if (typeof value === 'boolean') {
      if (value) params.set(key, 'true');
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, String(item));
    } else {
      params.set(key, String(value));
    }
  }
  if (stage) params.set('stage', stage);
  return params.toString();
}

/** Download all mailroom lanes as one workbook (five sheets, current server filters). */
export async function downloadMailroomBoardXlsx(filters: Record<string, unknown>): Promise<void> {
  const qs = mailroomExportQueryString(filters);
  try {
    toast.info('Preparing PO mailroom workbook…');
    const uri = await apiDownload(
      `/inventory/inbound-orders/mailroom-board/export.xlsx${qs ? `?${qs}` : ''}`,
      'po-mailroom.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    if (uri && (await Sharing.isAvailableAsync())) {
      await Sharing.shareAsync(uri, {
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        UTI: 'com.microsoft.excel.xlsx',
      });
    }
    toast.success(Platform.OS === 'web' ? 'Workbook download started' : 'Workbook saved to device');
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Could not download PO mailroom workbook');
  }
}

/** Download a filtered PO mailroom section as CSV. */
export async function downloadMailroomBoardCsv(
  filters: Record<string, unknown>,
  stage: string,
): Promise<void> {
  const qs = mailroomExportQueryString(filters, stage);
  try {
    toast.info('Preparing PO mailroom CSV…');
    const uri = await apiDownload(
      `/inventory/inbound-orders/mailroom-board/export.csv${qs ? `?${qs}` : ''}`,
      `po-mailroom-${stage}.csv`,
      'text/csv',
    );
    if (uri && (await Sharing.isAvailableAsync())) {
      await Sharing.shareAsync(uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text' });
    }
    toast.success(Platform.OS === 'web' ? 'CSV download started' : 'CSV saved to device');
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Could not download PO mailroom CSV');
  }
}

/**
 * Download Tally Prime import XML for a project and share / save it.
 * In the Inventory product this is the only data export - always framed as
 * "Exporting to Tally" so it is never mistaken for a generic backup.
 */
export async function downloadTallyXml(projectId: string): Promise<void> {
  toast.info('Exporting to Tally…');
  try {
    const uri = await apiDownload(
      `/projects/${projectId}/financials/export-tally`,
      `tally-${projectId}.xml`,
      'application/xml',
    );
    if (uri && (await Sharing.isAvailableAsync())) {
      try {
        await Sharing.shareAsync(uri, { mimeType: 'application/xml', UTI: 'public.xml' });
        toast.success('Tally XML exported - import it in Tally Prime.');
      } catch (shareErr) {
        const msg = shareErr instanceof Error ? shareErr.message : '';
        if (/cancel|dismiss/i.test(msg)) {
          toast.success('Tally XML saved on this device');
          return;
        }
        throw shareErr;
      }
    } else {
      toast.success('Tally XML downloaded to device - import it in Tally Prime.');
    }
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Could not export to Tally');
  }
}

/** Outstanding AR/AP PDF (unpaid + partial) with dates, items, and Total pending. */
export async function downloadOutstandingPdf(
  kind: 'receivable' | 'payable',
  opts?: { status?: string; q?: string },
): Promise<void> {
  const params = new URLSearchParams();
  if (opts?.status && opts.status !== 'ALL') params.set('status', opts.status);
  if (opts?.q?.trim()) params.set('q', opts.q.trim());
  const qs = params.toString();
  const path =
    kind === 'receivable'
      ? `/export/outstanding-receivable.pdf${qs ? `?${qs}` : ''}`
      : `/export/outstanding-payable.pdf${qs ? `?${qs}` : ''}`;
  const filename =
    kind === 'receivable' ? 'outstanding-receivable.pdf' : 'outstanding-payable.pdf';
  toast.info('Preparing outstanding PDF…');
  try {
    const uri = await apiDownload(path, filename, 'application/pdf');
    if (uri && (await Sharing.isAvailableAsync())) {
      try {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
        toast.success('Outstanding PDF ready (Total pending on first page)');
      } catch (shareErr) {
        const msg = shareErr instanceof Error ? shareErr.message : '';
        if (/cancel|dismiss/i.test(msg)) {
          toast.success('Outstanding PDF saved on this device');
          return;
        }
        throw shareErr;
      }
      return;
    }
    toast.success(
      Platform.OS === 'web'
        ? 'Outstanding PDF download started'
        : 'Outstanding PDF saved on this device',
    );
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Could not download outstanding');
  }
}

// ── Path helpers (named exports for every report type) ──────────────

export const reportPaths = {
  // Project-scoped
  projectProgress: (projectId: string) => `/reports/pdf/projects/${projectId}/progress`,
  estimateVsActual: (projectId: string) => `/reports/pdf/projects/${projectId}/estimate-vs-actual`,
  resourceUtilization: (projectId: string) => `/reports/pdf/projects/${projectId}/resource-utilization`,
  boqVsActual: (projectId: string) => `/reports/pdf/projects/${projectId}/boq-vs-actual`,
  profitLoss: (projectId: string) => `/reports/pdf/projects/${projectId}/profit-loss`,
  materialRates: (projectId: string) => `/reports/pdf/projects/${projectId}/material-rates`,
  measurementBook: (projectId: string) => `/reports/pdf/projects/${projectId}/measurement-book`,
  abstractSheet: (projectId: string) => `/reports/pdf/projects/${projectId}/abstract-sheet`,
  tallyExport: (projectId: string) => `/projects/${projectId}/financials/export-tally`,
  // Entity-scoped
  dailyReport: (reportId: string) => `/reports/pdf/reports/${reportId}`,
  invoice: (invoiceId: string) => `/reports/pdf/invoices/${invoiceId}`,
  bill: (billId: string) => `/reports/pdf/bills/${billId}`,
  estimateSummary: (estimateId: string) => `/reports/pdf/estimates/${estimateId}`,
  estimateComparison: (idA: string, idB: string) => `/reports/pdf/estimates/${idA}/compare/${idB}`,
  // Company-scoped
  gstSummary: () => '/reports/pdf/gst-summary',
  tds: () => '/reports/pdf/tds',
  materialPriceHistory: () => '/reports/pdf/material-price-history',
  // Subcontract-scoped
  subcontractMeasurementBook: (projectId: string, workOrderId: string) =>
    `/reports/pdf/projects/${projectId}/subcontract/work-orders/${workOrderId}/measurement-book`,
  subcontractAbstractSheet: (projectId: string, workOrderId: string) =>
    `/reports/pdf/projects/${projectId}/subcontract/work-orders/${workOrderId}/abstract-sheet`,
} as const;
