import React, { useMemo, useState } from 'react';
import { View, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Badge, Button, EmptyState, LoadingSkeleton, toast, BusyOverlay, useBusy } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { useAuthStore } from '@/stores/auth.store';
import {
  useQuotes, useCreateQuote, useQuoteAction, useQuoteToSalesOrder, type Quote,
} from '@/services/inventory-gtm.queries';
import { NewQuoteModal } from '@/components/inventory/TransactionModals';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { InventoryFilterBar } from '@/components/inventory/InventoryFilterBar';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
import { inventorySearchHint } from '@/hooks/useInventoryServerSearch';
import { useFocusedRow } from '@/hooks/useFocusedRow';
import { matchesStatus, matchesText } from '@/utils/inventory-filters';
import { inventorySalesHref } from '@/utils/navigation-paths';
import { downloadReportPdf } from '@/services/report-download';
import { generateWhatsAppQuoteShare } from '@/utils/whatsapp-share';
import { formatINR } from '@/utils/format';
import { usesEventLightingCopy } from '@buildflow/shared';
import { InventoryScreenList } from '@/components/inventory/InventoryScreenList';
import { DocumentLines, ExpandHint, type PreviewLine } from '@/components/inventory/DocumentLinePreview';

const QUOTE_STATUS_TABS = [
  { value: 'ALL' as const, label: 'All' },
  { value: 'DRAFT' as const, label: 'Draft' },
  { value: 'SENT' as const, label: 'Sent' },
  { value: 'ACCEPTED' as const, label: 'Accepted' },
  { value: 'REJECTED' as const, label: 'Rejected' },
];
type StatusFilter = (typeof QUOTE_STATUS_TABS)[number]['value'];

const STATUS_COLOR: Record<string, 'success' | 'warning' | 'neutral' | 'danger'> = {
  DRAFT: 'neutral',
  SENT: 'warning',
  ACCEPTED: 'success',
  REJECTED: 'danger',
};

export default function InventoryQuotesScreen() {
  const { translate } = useInventoryLanguage();
  const router = useRouter();
  const { busy, run } = useBusy();
  const { isPhone, isTablet, isDesktop } = useViewport();
  const tableMode = isTablet || isDesktop;
  const user = useAuthStore((s) => s.user);
  const eventLightingCopy = usesEventLightingCopy(user?.inventoryProfile, user?.inventoryVertical);

  const filters = useInventoryListFilters({ searchMode: 'server' });
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const toggleExpanded = (id: string) => setExpandedId((cur) => (cur === id ? null : id));

  const quotes = useQuotes();
  const createQuote = useCreateQuote();
  const quoteAction = useQuoteAction();
  const quoteToSO = useQuoteToSalesOrder();

  const allQuotes = useMemo(() => quotes.data ?? [], [quotes.data]);

  const filteredQuotes = useMemo(() => {
    if (filters.isSearchReloading) return [];
    const q = filters.apiSearchQuery;
    return allQuotes.filter(
      (item: Quote) =>
        matchesStatus(item.status, filters.status) &&
        (!q ||
          matchesText(
            [item.quoteNumber, item.customerName, item.notes, ...item.lines.map((l) => l.itemName)],
            q,
          )),
    );
  }, [allQuotes, filters.status, filters.apiSearchQuery, filters.isSearchReloading]);

  const { listRef, focusedClassName } = useFocusedRow<Quote>({
    focusId: filters.focusId,
    data: filteredQuotes,
    clearFocus: filters.clearFocus,
  });

  const metrics = useMemo(() => {
    const totalCount = allQuotes.length;
    const totalValue = allQuotes.reduce((acc: number, q: Quote) => acc + Number(q.total || 0), 0);
    const acceptedValue = allQuotes
      .filter((q: Quote) => q.status === 'ACCEPTED')
      .reduce((acc: number, q: Quote) => acc + Number(q.total || 0), 0);
    const pendingValue = allQuotes
      .filter((q: Quote) => q.status === 'SENT' || q.status === 'DRAFT')
      .reduce((acc: number, q: Quote) => acc + Number(q.total || 0), 0);

    return { totalCount, totalValue, acceptedValue, pendingValue };
  }, [allQuotes]);

  const handleShareWhatsApp = (item: Quote) => {
    generateWhatsAppQuoteShare({
      quoteNumber: item.quoteNumber,
      customerName: item.customerName,
      eventName: item.notes,
      quoteDate: item.quoteDate,
      validUntil: item.validUntil,
      items: item.lines.map((l) => ({
        name: l.itemName,
        qty: Number(l.quantity),
        unit: l.unit,
        rate: Number(l.rate),
        amount: Number(l.amount),
      })),
      total: Number(item.total),
      eventLighting: eventLightingCopy,
    });
  };

  const quoteLines = (item: Quote): PreviewLine[] =>
    item.lines.map((l) => ({
      key: l.id,
      name: l.itemName,
      qty: `${Number(l.quantity)} ${l.unit}`,
      meta: formatINR(Number(l.amount)),
    }));

  const renderQuoteItem = ({ item }: { item: Quote }) => {
    const isAccepted = item.status === 'ACCEPTED';
    const hasSalesOrder = Boolean(item.salesOrderId);
    const expanded = expandedId === item.id;
    const linesPreview = (
      <View className={tableMode ? 'px-4 pb-3' : 'mt-3 pt-2.5 border-t border-border/60'}>
        <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggleExpanded(item.id)} />
        {expanded ? <DocumentLines lines={quoteLines(item)} /> : null}
      </View>
    );

    if (tableMode) {
      return (
        <View className={`mb-2 rounded-xl border border-border bg-card overflow-hidden ${focusedClassName(item.id)}`}>
        <View className="flex-row items-center px-4 py-4">
          <View className="flex-[1.2] min-w-0 pr-2">
            <Text className="text-sm font-mono font-semibold text-text">{item.quoteNumber}</Text>
            <Text className="text-[11px] text-muted mt-0.5">{item.quoteDate}</Text>
          </View>
          <View className="flex-[1.4] min-w-0 pr-2">
            <Text className="text-sm font-semibold text-text" numberOfLines={1}>{item.customerName}</Text>
            {item.notes ? (
              <Text className="text-[11px] text-muted mt-0.5" numberOfLines={1}>
                {item.notes}
              </Text>
            ) : null}
          </View>
          <View className="flex-1">
            <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
          </View>
          <View className="flex-1 items-end pr-2">
            <Text className="text-sm font-semibold text-text">{formatINR(Number(item.total))}</Text>
            <Text className="text-[11px] text-muted mt-0.5">{item.lines.length} item(s)</Text>
          </View>
          <View className="flex-[1.6] flex-row flex-wrap justify-end gap-2 pl-2">
            <Button
              label="WhatsApp"
              size="sm"
              variant="secondary"
              onPress={() => handleShareWhatsApp(item)}
            />
            <Button
              label="PDF"
              size="sm"
              variant="ghost"
              onPress={() => void downloadReportPdf(`/inventory/pdf/quote/${item.id}`, `quote-${item.quoteNumber}.pdf`)}
            />
            {item.status === 'DRAFT' ? (
              <Button
                label="Send"
                size="sm"
                variant="secondary"
                disabled={busy}
                onPress={() => void run(async () => {
                  await quoteAction.mutateAsync({ id: item.id, action: 'send' });
                  toast.success(`Quote ${item.quoteNumber} marked as Sent`);
                })}
              />
            ) : null}
            {item.status === 'SENT' ? (
              <>
                <Button
                  label="Accept"
                  size="sm"
                  variant="accent"
                  disabled={busy}
                  onPress={() => void run(async () => {
                    await quoteAction.mutateAsync({ id: item.id, action: 'accept' });
                    toast.success('Quote accepted! Ready to convert to sales order.');
                  })}
                />
                <Button
                  label="Reject"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => void run(async () => {
                    await quoteAction.mutateAsync({ id: item.id, action: 'reject' });
                    toast.info('Quote rejected');
                  })}
                />
              </>
            ) : null}
            {isAccepted && !hasSalesOrder ? (
              <Button
                label="Create SO"
                size="sm"
                variant="accent"
                disabled={busy}
                onPress={() => void run(async () => {
                  const r = await quoteToSO.mutateAsync(item.id);
                  toast.success('Sales order created from quote!');
                  const soId =
                    r.quote?.salesOrderId ??
                    (r.salesOrder && typeof r.salesOrder === 'object' && 'id' in r.salesOrder
                      ? String((r.salesOrder as { id: string }).id)
                      : undefined);
                  router.push(inventorySalesHref({ tab: 'orders', focus: soId }) as never);
                })}
              />
            ) : null}
            {hasSalesOrder ? (
              <Button
                label="View in Sales"
                size="sm"
                variant="secondary"
                onPress={() =>
                  router.push(inventorySalesHref({ tab: 'orders', focus: item.salesOrderId }) as never)
                }
              />
            ) : null}
          </View>
        </View>
        {linesPreview}
        </View>
      );
    }

    // Mobile Card Mode
    return (
      <Card className={`mb-3 p-4 ${focusedClassName(item.id)}`}>
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <View className="flex-row items-center gap-2">
              <Text className="text-base font-bold text-text">{item.quoteNumber}</Text>
              <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
            </View>
            <Text className="text-sm font-semibold text-text mt-1">{item.customerName}</Text>
            {item.notes ? (
              <Text className="text-xs text-muted mt-0.5" numberOfLines={2}>
                {item.notes}
              </Text>
            ) : null}
            <View className="flex-row items-center gap-2 mt-2 flex-wrap">
              <Text className="text-[11px] text-muted">Date: {item.quoteDate}</Text>
              {item.validUntil ? <Text className="text-[11px] text-muted">· Valid till: {item.validUntil}</Text> : null}
            </View>
          </View>
          <View className="items-end">
            <Text className="text-base font-bold text-primary">{formatINR(Number(item.total))}</Text>
            <Text className="text-xs text-muted">{item.lines.length} items</Text>
          </View>
        </View>

        {linesPreview}

        {/* Actions Row */}
        <View className="flex-row flex-wrap items-center gap-2 mt-3 pt-2.5 border-t border-border">
          <Button
            label="WhatsApp"
            size="sm"
            variant="secondary"
            onPress={() => handleShareWhatsApp(item)}
          />
          <Button
            label="PDF"
            size="sm"
            variant="ghost"
            onPress={() => void downloadReportPdf(`/inventory/pdf/quote/${item.id}`, `quote-${item.quoteNumber}.pdf`)}
          />
          {item.status === 'DRAFT' ? (
            <Button
              label="Send"
              size="sm"
              variant="secondary"
              disabled={busy}
              onPress={() => void run(async () => {
                await quoteAction.mutateAsync({ id: item.id, action: 'send' });
                toast.success('Quote marked as Sent');
              })}
            />
          ) : null}
          {item.status === 'SENT' ? (
            <>
              <Button
                label="Accept"
                size="sm"
                variant="accent"
                disabled={busy}
                onPress={() => void run(async () => {
                  await quoteAction.mutateAsync({ id: item.id, action: 'accept' });
                  toast.success('Quote accepted! Ready to convert to sales order.');
                })}
              />
              <Button
                label="Reject"
                size="sm"
                variant="secondary"
                disabled={busy}
                onPress={() => void run(async () => {
                  await quoteAction.mutateAsync({ id: item.id, action: 'reject' });
                  toast.info('Quote rejected');
                })}
              />
            </>
          ) : null}
          {isAccepted && !hasSalesOrder ? (
            <Button
              label="Create Sales Order"
              size="sm"
              variant="accent"
              disabled={busy}
              onPress={() => void run(async () => {
                const r = await quoteToSO.mutateAsync(item.id);
                toast.success('Sales order created from quote!');
                const soId =
                  r.quote?.salesOrderId ??
                  (r.salesOrder && typeof r.salesOrder === 'object' && 'id' in r.salesOrder
                    ? String((r.salesOrder as { id: string }).id)
                    : undefined);
                router.push(inventorySalesHref({ tab: 'orders', focus: soId }) as never);
              })}
            />
          ) : null}
          {hasSalesOrder ? (
            <Button
              label="Go to Sales"
              size="sm"
              variant="secondary"
              onPress={() =>
                router.push(inventorySalesHref({ tab: 'orders', focus: item.salesOrderId }) as never)
              }
            />
          ) : null}
        </View>
      </Card>
    );
  };

  const pageChrome = (
    <>
      <View className="px-4 pt-4 pb-2 flex-row flex-wrap items-center justify-between gap-2">
        <View className="flex-1 min-w-[200px] mr-2">
          <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>
            {eventLightingCopy ? 'Quotes & Event Estimates' : 'Quotes'}
          </Text>
          <Text className="text-sm text-muted mt-0.5">
            {eventLightingCopy
              ? 'Prepare itemized quotations for events, lighting setups, and client proposals. Convert accepted quotes directly to Sales Orders.'
              : 'Prepare itemized quotations for customers and convert accepted quotes directly to Sales Orders.'}
          </Text>
        </View>
        <Button
          label={eventLightingCopy ? '+ New Event Quote' : '+ New Quote'}
          variant="accent"
          size="sm"
          disabled={busy}
          onPress={() => setQuoteModalOpen(true)}
        />
      </View>

      <View className="px-4 py-2 flex-row flex-wrap gap-2">
        <Card className="flex-1 min-w-[140px] p-3">
          <Text className="text-xs text-muted">Total Quotes</Text>
          <Text className="text-lg font-bold text-text mt-0.5">{metrics.totalCount}</Text>
          <Text className="text-[11px] text-muted mt-0.5">{formatINR(metrics.totalValue)} total</Text>
        </Card>
        <Card className="flex-1 min-w-[140px] p-3 border-success/30 bg-success/5">
          <Text className="text-xs text-success font-medium">Accepted Pipeline</Text>
          <Text className="text-lg font-bold text-success mt-0.5">{formatINR(metrics.acceptedValue)}</Text>
          <Text className="text-[11px] text-muted mt-0.5">Ready for dispatch</Text>
        </Card>
        <Card className="flex-1 min-w-[140px] p-3 border-warning/30 bg-warning/5">
          <Text className="text-xs text-warning font-medium">Open Proposals</Text>
          <Text className="text-lg font-bold text-warning mt-0.5">{formatINR(metrics.pendingValue)}</Text>
          <Text className="text-[11px] text-muted mt-0.5">Draft & Sent</Text>
        </Card>
      </View>

      <InventoryFilterBar
        query={filters.query}
        onQueryChange={filters.setQuery}
        placeholder={
          eventLightingCopy
            ? 'Search by client, event, quote #, or item…'
            : 'Search by customer, quote #, notes, or item…'
        }
        statusTabs={QUOTE_STATUS_TABS}
        status={filters.status as StatusFilter}
        onStatusChange={filters.setStatus}
        resultCount={{ shown: filteredQuotes.length, total: allQuotes.length }}
        searchHint={inventorySearchHint(
          filters.query,
          filters.isSearchBelowMin,
          filters.isSearchReloading,
        )}
        isFiltered={filters.isFiltered}
        onClear={filters.clearAll}
      />
    </>
  );

  return (
    <View className="flex-1 min-h-0 bg-surface">
      <BusyOverlay visible={busy} title={eventLightingCopy ? 'Quotes & Event Estimates' : 'Quotes'} />

      <InventoryScreenList
        listRef={listRef}
        className="flex-1"
        chrome={pageChrome}
        data={quotes.isLoading ? [] : filteredQuotes}
        keyExtractor={(item) => item.id}
        renderItem={renderQuoteItem}
        onScrollToIndexFailed={() => undefined}
        ListEmptyComponent={
          quotes.isLoading ? (
            <View className="gap-3 mt-2">
              {[1, 2, 3].map((i) => <LoadingSkeleton key={i} className="rounded-xl h-24" />)}
            </View>
          ) : (
            <EmptyState
              title={filters.isFiltered ? 'No matching quotes found' : 'No quotes yet'}
              description={
                filters.isFiltered
                  ? 'Try searching with different keywords or clear the filter.'
                  : eventLightingCopy
                    ? 'Create an event estimate or lighting quotation for your client, share it on WhatsApp, and convert it to a Sales Order when approved.'
                    : 'Create a quote for your customer, share it on WhatsApp, and convert it to a Sales Order when accepted.'
              }
            />
          )
        }
        stickySubheader={
          tableMode && filteredQuotes.length > 0 ? (
            <View className="flex-row items-center px-4 py-2">
              <Text className="flex-[1.2] text-[11px] font-bold text-muted uppercase">Quote #</Text>
              <Text className="flex-[1.4] text-[11px] font-bold text-muted uppercase">
                {eventLightingCopy ? 'Client / Event' : 'Customer'}
              </Text>
              <Text className="flex-1 text-[11px] font-bold text-muted uppercase">Status</Text>
              <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Total</Text>
              <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase text-right">Actions</Text>
            </View>
          ) : null
        }
      />

      {/* New Event Quote Modal */}
      {quoteModalOpen ? (
        <NewQuoteModal
          open={quoteModalOpen}
          onClose={() => setQuoteModalOpen(false)}
          onSubmit={async (input) => {
            await run(async () => {
              await createQuote.mutateAsync(input);
              toast.success(eventLightingCopy ? 'Event quote created successfully' : 'Quote created successfully');
              setQuoteModalOpen(false);
            });
          }}
        />
      ) : null}
    </View>
  );
}
