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

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Outstanding AR/AP Excel (unpaid + partial) with Summary Total pending. */
export async function downloadOutstandingXlsx(
  kind: 'receivable' | 'payable',
  opts?: { status?: string; q?: string },
): Promise<void> {
  const params = new URLSearchParams();
  if (opts?.status && opts.status !== 'ALL') params.set('status', opts.status);
  if (opts?.q?.trim()) params.set('q', opts.q.trim());
  const qs = params.toString();
  const path =
    kind === 'receivable'
      ? `/export/outstanding-receivable.xlsx${qs ? `?${qs}` : ''}`
      : `/export/outstanding-payable.xlsx${qs ? `?${qs}` : ''}`;
  const filename =
    kind === 'receivable' ? 'outstanding-receivable.xlsx' : 'outstanding-payable.xlsx';
  toast.info('Preparing outstanding Excel…');
  try {
    const uri = await apiDownload(path, filename, XLSX_MIME);
    if (uri && (await Sharing.isAvailableAsync())) {
      try {
        await Sharing.shareAsync(uri, {
          mimeType: XLSX_MIME,
          UTI: 'org.openxmlformats.spreadsheetml.sheet',
        });
        toast.success('Outstanding file ready (see Summary for Total pending)');
      } catch (shareErr) {
        const msg = shareErr instanceof Error ? shareErr.message : '';
        if (/cancel|dismiss/i.test(msg)) {
          toast.success('Outstanding Excel saved on this device');
          return;
        }
        throw shareErr;
      }
      return;
    }
    toast.success(
      Platform.OS === 'web'
        ? 'Outstanding download started (Summary has Total pending)'
        : 'Outstanding Excel saved (Summary has Total pending)',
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
