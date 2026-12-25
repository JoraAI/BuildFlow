/**
 * Inbound customer POs → draft Sales Orders.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { INBOUND_PO_POLL_MS, inventoryLiveQueryOptions } from '@/lib/inventory-live';
import { invalidateTransactions } from '@/services/sales.queries';

const KEY = ['inbound-orders'] as const;
const MAILROOM_KEY = ['inbound-orders', 'mailroom-board'] as const;

function invalidateMailroom(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: MAILROOM_KEY });
  invalidateTransactions(qc);
}

function invalidateInboundAndSalesOrders(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: KEY });
  invalidateMailroom(qc);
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
  connectingSince?: string | null;
  qr: string | null;
  disclaimer: string;
};

export type ShipBySla = 'ok' | 'due_soon' | 'overdue';

export type MailroomLane = 'OPEN' | 'PACKAGING' | 'DISPATCHED' | 'PARTIAL_DISPATCHED';

export type MailroomPartialHoldView = {
  reasonCategory: string;
  explanation: string;
  partialSinceAt: string;
  outstandingDays: number;
  delayed: boolean;
  expectedResolutionAt: string | null;
  assignedTo: string | null;
};

export type MailroomBoardLine = {
  salesOrderLineId: string;
  itemName: string;
  remainingQty: number;
  unit: string;
  reservedQty: number;
  shipBy: string;
  sla: ShipBySla;
  mailroomLane: MailroomLane;
  deliveredQty: number;
  orderedQty: number;
  partialHold?: MailroomPartialHoldView;
};

export type MailroomPoCard = {
  inboundId: string;
  salesOrderId: string;
  soNumber: string;
  customerName: string;
  channel: string;
  externalPoNumber: string | null;
  receivedAt: string;
  shipBy: string;
  sla: ShipBySla;
  lines: MailroomBoardLine[];
  lineCount: number;
  dispatchedLineQty: number;
  remainingLineQty: number;
  fulfillmentPercent: number;
  hasDelayedLine: boolean;
};

export type MailroomIncomingRow = {
  id: string;
  channel: string;
  subject: string | null;
  status: string;
  receivedAt: string;
  fromPhone: string | null;
  fromAddress: string | null;
  customerName?: string | null;
  externalPoNumber?: string | null;
  lineCount?: number;
  itemPreview?: string[];
};

export type MailroomBoard = {
  summary: {
    totalActivePoCount: number;
    incomingPoCount: number;
    poCount: number;
    openPoCount: number;
    toBeDispatchedCount: number;
    packagingPoCount: number;
    packingCount: number;
    partialDispatchedCount: number;
    dispatchedPoCount: number;
    openLineCount: number;
    packagingLineCount: number;
    partialLineCount: number;
    dispatchedLineCount: number;
    overduePartialItems: number;
    overdueLineCount: number;
    dueSoonCount: number;
  };
  needsReview: MailroomIncomingRow[];
  openPos: MailroomPoCard[];
  yetToDispatch: MailroomPoCard[];
  partialDispatched: MailroomPoCard[];
  dispatched: MailroomPoCard[];
  filterOptions?: {
    customers: string[];
  };
  meta?: {
    acceptedInboundTotal: number;
    incomingTotal: number;
    acceptedInboundLoaded: number;
    incomingLoaded: number;
    truncated: boolean;
    pageInfo: {
      accepted: { hasMore: boolean; nextCursor: string | null };
      incoming: { hasMore: boolean; nextCursor: string | null };
    };
  };
};

export type MailroomBoardFilters = {
  q?: string;
  receivedFrom?: string;
  receivedTo?: string;
  shipByFrom?: string;
  shipByTo?: string;
  customers?: string[];
  channel?: 'EMAIL' | 'WHATSAPP' | 'ALL';
  reasonCategory?: string;
  delayedOnly?: boolean;
  partialAgingOnly?: boolean;
  dueSoonOnly?: boolean;
  overdueOnly?: boolean;
  stage?: MailroomColumnId;
};

export type MailroomColumnId =
  | 'po'
  | 'to_be_dispatched'
  | 'packing'
  | 'dispatched'
  | 'partial_dispatched';

export type ExternalInvoiceMatchRow = {
  salesOrderLineId: string;
  itemName: string;
  suggestedQty: number;
  maxQty: number;
  confidence: number;
  invoiceDescription: string;
  /** True when AI linked this PO line to a line on the uploaded invoice. */
  invoiceMatched?: boolean;
};

export type MailroomDispatchStockReconciliation = {
  summary: {
    runCount: number;
    lineCount: number;
    shortageLineCount: number;
    from: string;
    to: string;
  };
  rows: Array<{
    externalDocumentId: string | null;
    deliveryRunId: string;
    runNumber: string;
    dispatchedAt: string;
    dcId: string;
    dcNumber: string;
    salesOrderId: string | null;
    soNumber: string | null;
    customerName: string | null;
    salesOrderLineId: string;
    itemName: string;
    unit: string;
    resourceId: string;
    dispatchQty: number;
    stockOutQty: number;
    shortageQty: number;
  }>;
};

export function useMailroomDispatchStockReconciliation(enabled = true) {
  return useQuery({
    queryKey: ['inbound-orders', 'mailroom-dispatch-stock'],
    enabled,
    queryFn: () =>
      apiFetch<MailroomDispatchStockReconciliation>(
        '/inventory/inbound-orders/mailroom-board/dispatch-stock-reconciliation',
      ),
    staleTime: 60_000,
  });
}

const MAILROOM_ACCEPTED_PAGE_SIZE = 100;
const MAILROOM_INCOMING_PAGE_SIZE = 50;

import { mergeMailroomBoardPages } from '@/components/inventory/mailroom-board-merge';
export { mergeMailroomBoardPages } from '@/components/inventory/mailroom-board-merge';

function mailroomBoardQueryString(
  filters?: MailroomBoardFilters,
  cursors?: { acceptedCursor?: string; incomingCursor?: string },
): string {
  const params = new URLSearchParams();
  if (filters?.q) params.set('q', filters.q);
  if (filters?.receivedFrom) params.set('receivedFrom', filters.receivedFrom);
  if (filters?.receivedTo) params.set('receivedTo', filters.receivedTo);
  if (filters?.channel) params.set('channel', filters.channel);
  if (filters?.reasonCategory) params.set('reasonCategory', filters.reasonCategory);
  if (filters?.delayedOnly) params.set('delayedOnly', 'true');
  if (filters?.partialAgingOnly) params.set('partialAgingOnly', 'true');
  if (filters?.dueSoonOnly) params.set('dueSoonOnly', 'true');
  if (filters?.overdueOnly) params.set('overdueOnly', 'true');
  if (filters?.shipByFrom) params.set('shipByFrom', filters.shipByFrom);
  if (filters?.shipByTo) params.set('shipByTo', filters.shipByTo);
  if (filters?.stage) params.set('stage', filters.stage);
  if (filters?.customers?.length) {
    for (const name of filters.customers) params.append('customers', name);
  }
  params.set('singlePage', 'true');
  params.set('acceptedLimit', String(MAILROOM_ACCEPTED_PAGE_SIZE));
  params.set('incomingLimit', String(MAILROOM_INCOMING_PAGE_SIZE));
  if (cursors?.acceptedCursor) params.set('acceptedCursor', cursors.acceptedCursor);
  if (cursors?.incomingCursor) params.set('incomingCursor', cursors.incomingCursor);
  const qs = params.toString();
  return `/inventory/inbound-orders/mailroom-board?${qs}`;
}

export function useMailroomBoard(enabled = true, filters?: MailroomBoardFilters) {
  const [tailPages, setTailPages] = useState<MailroomBoard[]>([]);
  const [loadingMore, setLoadingMore] = useState<'accepted' | 'incoming' | null>(null);
  const [hasMoreAccepted, setHasMoreAccepted] = useState(false);
  const [hasMoreIncoming, setHasMoreIncoming] = useState(false);
  const [acceptedNextCursor, setAcceptedNextCursor] = useState<string | null>(null);
  const [incomingNextCursor, setIncomingNextCursor] = useState<string | null>(null);
  const filterKey = useMemo(() => JSON.stringify(filters ?? {}), [filters]);

  useEffect(() => {
    setTailPages([]);
    setHasMoreAccepted(false);
    setHasMoreIncoming(false);
    setAcceptedNextCursor(null);
    setIncomingNextCursor(null);
  }, [filterKey]);

  const query = useQuery({
    queryKey: [...MAILROOM_KEY, filters ?? {}, 'single-page'],
    enabled,
    queryFn: () => apiFetch<MailroomBoard>(mailroomBoardQueryString(filters)),
    ...inventoryLiveQueryOptions(INBOUND_PO_POLL_MS),
  });

  useEffect(() => {
    if (!query.data?.meta?.pageInfo) return;
    if (tailPages.length === 0) {
      setHasMoreAccepted(query.data.meta.pageInfo.accepted.hasMore);
      setHasMoreIncoming(query.data.meta.pageInfo.incoming.hasMore);
      setAcceptedNextCursor(query.data.meta.pageInfo.accepted.nextCursor);
      setIncomingNextCursor(query.data.meta.pageInfo.incoming.nextCursor);
    }
  }, [query.data, tailPages.length]);

  const data = useMemo(() => {
    if (!query.data) return undefined;
    return tailPages.reduce((acc, page) => mergeMailroomBoardPages(acc, page), query.data);
  }, [query.data, tailPages]);

  const loadMoreAccepted = useCallback(async () => {
    if (!acceptedNextCursor || loadingMore) return;
    setLoadingMore('accepted');
    try {
      const page = await apiFetch<MailroomBoard>(
        mailroomBoardQueryString(filters, { acceptedCursor: acceptedNextCursor }),
      );
      setTailPages((prev) => [...prev, page]);
      setHasMoreAccepted(page.meta?.pageInfo?.accepted?.hasMore ?? false);
      setAcceptedNextCursor(page.meta?.pageInfo?.accepted?.nextCursor ?? null);
    } finally {
      setLoadingMore(null);
    }
  }, [acceptedNextCursor, filters, loadingMore]);

  const loadMoreIncoming = useCallback(async () => {
    if (!incomingNextCursor || loadingMore) return;
    setLoadingMore('incoming');
    try {
      const page = await apiFetch<MailroomBoard>(
        mailroomBoardQueryString(filters, { incomingCursor: incomingNextCursor }),
      );
      setTailPages((prev) => [...prev, page]);
      setHasMoreIncoming(page.meta?.pageInfo?.incoming?.hasMore ?? false);
      setIncomingNextCursor(page.meta?.pageInfo?.incoming?.nextCursor ?? null);
    } finally {
      setLoadingMore(null);
    }
  }, [incomingNextCursor, filters, loadingMore]);

  return {
    ...query,
    data,
    loadMoreAccepted,
    loadMoreIncoming,
    hasMoreAccepted,
    hasMoreIncoming,
    loadingMore,
  };
}

export function usePatchPoShipBy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { salesOrderId?: string; salesOrderLineId?: string; shipBy: string }) =>
      apiFetch<{ shipBy: string }>('/inventory/inbound-orders/mailroom-board/ship-by', {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateMailroom(qc),
  });
}

export function usePatchMailroomLane() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      salesOrderLineIds: string[];
      lane: MailroomLane;
      partialReason?: {
        reasonCategory: string;
        explanation: string;
        expectedResolutionAt?: string | null;
        assignedTo?: string | null;
      };
      /** @deprecated Legacy per-line reasons. */
      partialReasons?: Array<{
        salesOrderLineId: string;
        reasonCategory: string;
        explanation: string;
        expectedResolutionAt?: string | null;
        assignedTo?: string | null;
      }>;
    }) =>
      apiFetch<{ updated: number; lane: string }>('/inventory/inbound-orders/mailroom-board/lane', {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateMailroom(qc),
  });
}

export function useUploadExternalInvoice() {
  return useMutation({
    mutationFn: (body: {
      salesOrderId: string;
      inboundOrderMessageId?: string;
      fileContent: string;
      filename: string;
      contentType: string;
    }) =>
      apiFetch<{
        documentId: string;
        matches: ExternalInvoiceMatchRow[];
        extractedLines: Array<{ description: string; quantity: number; unit?: string | null }>;
        extractionMethod?: 'text' | 'vision' | 'vision+text' | 'none';
        extractWarning?: string;
      }>('/inventory/inbound-orders/mailroom-board/external-invoice', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  });
}

export function useConfirmMailroomDispatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      documentId: string;
      fleetVehicleId: string;
      driverName?: string | null;
      transportMode?: 'OWN' | 'THIRD_PARTY';
      transporterName?: string | null;
      matches: Array<{ salesOrderLineId: string; quantity: number; selected?: boolean }>;
      partialReason?: {
        reasonCategory: string;
        explanation: string;
        expectedResolutionAt?: string | null;
        assignedTo?: string | null;
      };
      partialReasons?: Array<{
        salesOrderLineId: string;
        reasonCategory: string;
        explanation: string;
        expectedResolutionAt?: string | null;
      }>;
    }) =>
      apiFetch(`/inventory/inbound-orders/mailroom-board/mailroom-dispatch/${input.documentId}/confirm`, {
        method: 'POST',
        body: JSON.stringify({
          fleetVehicleId: input.fleetVehicleId,
          driverName: input.driverName,
          transportMode: input.transportMode,
          transporterName: input.transporterName,
          matches: input.matches,
          partialReason: input.partialReason,
          partialReasons: input.partialReasons,
        }),
      }),
    onSuccess: () => invalidateMailroom(qc),
  });
}

export function useRejectMailroomDispatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) =>
      apiFetch(`/inventory/inbound-orders/mailroom-board/mailroom-dispatch/${documentId}/reject`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: () => invalidateMailroom(qc),
  });
}

export function useDirectVehicleDispatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      salesOrderId: string;
      fleetVehicleId: string;
      driverName?: string | null;
      transportMode?: 'OWN' | 'THIRD_PARTY';
      transporterName?: string | null;
      matches: Array<{ salesOrderLineId: string; quantity: number; selected?: boolean }>;
      partialReason?: {
        reasonCategory: string;
        explanation: string;
        expectedResolutionAt?: string | null;
        assignedTo?: string | null;
      };
    }) =>
      apiFetch('/inventory/inbound-orders/mailroom-board/direct-dispatch', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateMailroom(qc),
  });
}

export function useInboundOrders(status?: InboundOrderStatus) {
  return useQuery({
    queryKey: [...KEY, status ?? 'all'],
    queryFn: () =>
      apiFetch<InboundOrderMessage[]>(
        `/inventory/inbound-orders${status ? `?status=${status}` : ''}`,
      ),
    ...inventoryLiveQueryOptions(INBOUND_PO_POLL_MS),
  });
}

export function useInboundOrder(id: string | null) {
  return useQuery({
    queryKey: [...KEY, id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<InboundOrderMessage>(`/inventory/inbound-orders/${id}`),
    ...inventoryLiveQueryOptions(INBOUND_PO_POLL_MS),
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
