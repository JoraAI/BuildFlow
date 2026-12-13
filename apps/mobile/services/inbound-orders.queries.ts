/**
 * Inbound customer POs → draft Sales Orders.
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { invalidateTransactions } from '@/services/sales.queries';

function invalidateInboundAndSalesOrders(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: KEY });
  invalidateTransactions(qc);
  void qc.refetchQueries({ queryKey: ['transactions', 'sales-orders'] });
}

export type InboundOrderChannel = 'WHATSAPP' | 'EMAIL' | 'UPLOAD';
export type InboundOrderStatus =
  | 'RECEIVED'
  | 'EXTRACTING'
  | 'NEEDS_REVIEW'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'FAILED';

export type InboundCatalogCandidate = {
  id: string;
  name: string;
  score: number;
};

export type InboundOrderLine = {
  description: string;
  sku?: string | null;
  quantity: number;
  unit?: string | null;
  rate?: number | null;
  gstRate?: number | null;
  resourceId?: string | null;
  resourceName?: string | null;
  confidence?: number | null;
  unmatchedReason?: string | null;
  keep?: boolean;
  catalogCandidates?: InboundCatalogCandidate[];
  docQuantity?: number | null;
  quantityMismatch?: boolean;
  lineNotes?: string | null;
};

export type InboundExtractionMeta = {
  method?: 'text' | 'vision' | 'vision+text';
  visionModel?: string;
  reconcileUsed?: boolean;
  validationWarnings?: string[];
};

export type InboundOrderExtract = {
  customerName?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerGstin?: string | null;
  customerId?: string | null;
  externalPoNumber?: string | null;
  orderDate?: string | null;
  expectedDelivery?: string | null;
  notes?: string | null;
  confidence?: number;
  lines: InboundOrderLine[];
  extractionMeta?: InboundExtractionMeta;
};

export type InboundOrderMessage = {
  id: string;
  channel: InboundOrderChannel;
  externalId: string;
  fromAddress?: string | null;
  fromPhone?: string | null;
  subject?: string | null;
  receivedAt: string;
  rawText?: string | null;
  status: InboundOrderStatus;
  extractJson?: InboundOrderExtract | null;
  errorNotes?: string | null;
  salesOrderId?: string | null;
  salesOrder?: {
    id: string;
    soNumber: string;
    status: string;
    customerName: string;
    total?: number | string;
    lines?: unknown[];
  } | null;
};

export type EmailInboxSettings = {
  configured: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  folder: string;
  enabled: boolean;
  lastUid: number | null;
  lastSyncAt: string | null;
  lastError: string | null;
};

export type SaveEmailInboxBody = Partial<EmailInboxSettings> & {
  host: string;
  user: string;
  ingestFromNow?: boolean;
};

export type WhatsAppBridgeStatus = {
  configured: boolean;
  /** False after cancel/disconnect — no pairing actions until Connect again. */
  enabled?: boolean;
  status: string;
  phone: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  qr: string | null;
  disclaimer: string;
};

const KEY = ['inbound-orders'] as const;

export function useInboundOrders(status?: InboundOrderStatus) {
  return useQuery({
    queryKey: [...KEY, status ?? 'all'],
    queryFn: () =>
      apiFetch<InboundOrderMessage[]>(
        `/inventory/inbound-orders${status ? `?status=${status}` : ''}`,
      ),
  });
}

export function useInboundOrder(id: string | null) {
  return useQuery({
    queryKey: [...KEY, id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<InboundOrderMessage>(`/inventory/inbound-orders/${id}`),
  });
}

export function useUploadInboundOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      fileContent: string;
      filename: string;
      contentType: string;
      subject?: string;
      fromAddress?: string;
      fromPhone?: string;
      rawText?: string;
    }) =>
      apiFetch<InboundOrderMessage>('/inventory/inbound-orders/upload', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      invalidateInboundAndSalesOrders(qc);
    },
  });
}

export function usePatchInboundOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<InboundOrderMessage>(`/inventory/inbound-orders/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      invalidateInboundAndSalesOrders(qc);
    },
  });
}

function mergeAcceptedInboundRow(
  qc: ReturnType<typeof useQueryClient>,
  accepted: InboundOrderMessage,
) {
  qc.setQueriesData<InboundOrderMessage[] | InboundOrderMessage>(
    { queryKey: KEY },
    (data: InboundOrderMessage[] | InboundOrderMessage | undefined) => {
      if (!Array.isArray(data)) return data;
      return data.map((row) => (row.id === accepted.id ? { ...row, ...accepted } : row));
    },
  );
  qc.setQueryData([...KEY, accepted.id], accepted);
}

export function useAcceptInboundOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<InboundOrderMessage>(`/inventory/inbound-orders/${id}/accept`, { method: 'POST' }),
    onSuccess: (accepted) => {
      mergeAcceptedInboundRow(qc, accepted);
      invalidateInboundAndSalesOrders(qc);
    },
  });
}

export function useRejectInboundOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<InboundOrderMessage>(`/inventory/inbound-orders/${id}/reject`, { method: 'POST' }),
    onSuccess: () => {
      invalidateInboundAndSalesOrders(qc);
    },
  });
}

export function useDeleteInboundOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ id: string; salesOrderId?: string | null }>(`/inventory/inbound-orders/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      invalidateInboundAndSalesOrders(qc);
    },
  });
}

export function useEmailInboxSettings(enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'email-inbox'],
    enabled,
    queryFn: () => apiFetch<EmailInboxSettings>('/inventory/inbound-orders/email-inbox'),
  });
}

export function useSaveEmailInboxSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SaveEmailInboxBody) =>
      apiFetch<EmailInboxSettings>('/inventory/inbound-orders/email-inbox', {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...KEY, 'email-inbox'] });
    },
  });
}

export function useTestEmailInbox() {
  return useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; message: string }>('/inventory/inbound-orders/email-inbox/test', {
        method: 'POST',
      }),
  });
}

export function useStopEmailInbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<EmailInboxSettings>('/inventory/inbound-orders/email-inbox/stop', {
        method: 'POST',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...KEY, 'email-inbox'] });
    },
  });
}

export function useSkipEmailInboxHistory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; message: string; lastUid: number }>(
        '/inventory/inbound-orders/email-inbox/skip-history',
        { method: 'POST' },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...KEY, 'email-inbox'] });
    },
  });
}

export function useWhatsAppBridgeStatus(poll = false) {
  return useQuery({
    queryKey: [...KEY, 'whatsapp'],
    queryFn: () => apiFetch<WhatsAppBridgeStatus>('/inventory/inbound-orders/whatsapp'),
    refetchInterval: poll ? 2500 : false,
  });
}

export function useRequestWhatsAppQr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<WhatsAppBridgeStatus>('/inventory/inbound-orders/whatsapp/qr', { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...KEY, 'whatsapp'] });
    },
  });
}

export function useDisconnectWhatsApp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<WhatsAppBridgeStatus>('/inventory/inbound-orders/whatsapp/disconnect', {
        method: 'POST',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...KEY, 'whatsapp'] });
    },
  });
}
