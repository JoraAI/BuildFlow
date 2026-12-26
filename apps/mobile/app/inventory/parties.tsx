/**
 * Inventory shell - Parties (INVENTORY_HORIZONTAL_PLATFORM Phase 1.1).
 * Customer (AR) + Vendor (AP) master. Responsive: phone bottom sheets, desktop centered.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, Modal, ScrollView, Platform, Share, Alert } from 'react-native';
import {
  Card,
  Badge,
  Button,
  EmptyState,
  LoadingSkeleton,
  toast,
  BusyOverlay,
  useBusy,
  OverflowMenu,
  type OverflowMenuItem,
} from '@/components/ui';
import {
  useCustomers, useCreateCustomer, useUpdateCustomer, useDeleteCustomer,
  useVendors, useCreateVendor, useUpdateVendor, useDeleteVendor,
  useCustomerLedger, useVendorLedger, downloadPartyLedgerExcel,
  type PartyRow, type PartyInput, type PartyLedger, type LedgerEntry,
} from '@/services/party.queries';
import { confirmAsync } from '@/utils/confirm';
import { PartyModal } from '@/components/inventory/PartyModal';
import { InviteBuyerModal } from '@/components/inventory/InviteBuyerModal';
import { useViewport } from '@/hooks/useViewport';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { InventoryScreenList } from '@/components/inventory/InventoryScreenList';
import { InventoryFilterBar } from '@/components/inventory/InventoryFilterBar';
import { SegmentedTabsInline } from '@/components/inventory/SegmentedTabs';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
import { inventorySearchHint } from '@/hooks/useInventoryServerSearch';
import { useFocusedRow } from '@/hooks/useFocusedRow';
import { formatINR, formatDate } from '@/utils/format';
import { Ionicons } from '@expo/vector-icons';
import { matchesStatus, matchesText } from '@/utils/inventory-filters';
import {
  useBuyers,
  useBuyerInvites,
  useRevokeBuyer,
  useRegenerateBuyerInvite,
  type BuyerInviteRow,
  type BuyerUserRow,
} from '@/services/b2b-buyer.queries';
import { useBuyerInviteFeatures, useRoleBasedPricing } from '@/hooks/useInventoryVertical';

type Kind = 'customer' | 'vendor';

const PARTY_STATUS_TABS = [
  { value: 'ALL' as const, label: 'All' },
  { value: 'ACTIVE' as const, label: 'Active' },
  { value: 'INACTIVE' as const, label: 'Inactive' },
];
type PartyStatus = (typeof PARTY_STATUS_TABS)[number]['value'];

export default function InventoryPartiesScreen() {
  const { translate } = useInventoryLanguage();
  const { busy, run } = useBusy();
  const canInviteBuyers = useBuyerInviteFeatures();
  const rolePricing = useRoleBasedPricing();
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop/tablet table rows.
  const { isPhone, isTablet, isDesktop } = useViewport();
  const tableMode = isTablet || isDesktop;
  const filters = useInventoryListFilters({ defaultTab: 'customer' });
  const kind: Kind = filters.tab === 'vendor' ? 'vendor' : 'customer';
  const [modal, setModal] = useState<{ kind: Kind; editing: PartyRow | null } | null>(null);
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 5.3): party ledger modal.
  const [ledgerParty, setLedgerParty] = useState<PartyRow | null>(null);
  const [inviteCustomer, setInviteCustomer] = useState<PartyRow | null>(null);
  const buyersQ = useBuyers(canInviteBuyers && kind === 'customer');
  const invitesQ = useBuyerInvites(canInviteBuyers && kind === 'customer');
  const revokeBuyer = useRevokeBuyer();
  const regenerateInvite = useRegenerateBuyerInvite();

  const customers = useCustomers();
  const vendors = useVendors();
  const createCustomer = useCreateCustomer();
  const updateCustomer = useUpdateCustomer(modal?.editing?.id ?? '');
  const deleteCustomer = useDeleteCustomer();
  const createVendor = useCreateVendor();
  const updateVendor = useUpdateVendor(modal?.editing?.id ?? '');
  const deleteVendor = useDeleteVendor();

  const allRows: PartyRow[] = kind === 'customer' ? (customers.data ?? []) : (vendors.data ?? []);
  const loading = kind === 'customer' ? customers.isLoading : vendors.isLoading;

  const rows = useMemo(() => {
    if (filters.isSearchReloading) return [];
    const q = filters.apiSearchQuery;
    return allRows.filter(
      (p) =>
        (!q ||
          matchesText([p.name, p.businessName, p.phone, p.email, p.gstin], q)) &&
        matchesStatus(p.isActive ? 'ACTIVE' : 'INACTIVE', filters.status),
    );
  }, [allRows, filters.apiSearchQuery, filters.status, filters.isSearchReloading]);

  const { listRef, focusedClassName } = useFocusedRow<PartyRow>({
    focusId: filters.focusId,
    data: rows,
    clearFocus: filters.clearFocus,
  });

  const pendingByCustomer = useMemo(() => {
    const map = new Map<string, BuyerInviteRow>();
    for (const inv of invitesQ.data ?? []) {
      if (!inv.acceptedAt && new Date(inv.expiresAt) > new Date()) {
        map.set(inv.customer.id, inv);
      }
    }
    return map;
  }, [invitesQ.data]);

  const buyerByCustomer = useMemo(() => {
    const map = new Map<string, BuyerUserRow>();
    for (const b of buyersQ.data ?? []) {
      if (b.isActive) map.set(b.customer.id, b);
    }
    return map;
  }, [buyersQ.data]);

  const onRevokeBuyer = (buyerId: string) =>
    void run(async () => {
      try {
        await revokeBuyer.mutateAsync(buyerId);
        toast.success('Buyer access revoked');
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not revoke');
      }
    });

  const onRegenerateInvite = (inviteId: string) =>
    void (async () => {
      let data = null as { code: string; expiresAt: string } | null;
      try {
        // Mutate under busy; show Alert/Share after overlay clears — Alert under
        // BusyOverlay never resolves and leaves the screen stuck.
        await run(async () => {
          data = await regenerateInvite.mutateAsync(inviteId);
        });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not regenerate');
        return;
      }
      if (!data) return;
      const msg = `New code ${data.code} (expires ${new Date(data.expiresAt).toLocaleString()})`;
      try {
        if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
          await navigator.clipboard.writeText(msg);
          Alert.alert('Regenerated', msg);
        } else {
          await Share.share({ message: msg });
        }
      } catch {
        toast.success(msg);
      }
    })();

  const onDelete = async (party: PartyRow) => {
    const ok = await confirmAsync(
      `Delete ${party.name}?`,
      'This permanently removes the party. Existing invoices/bills keep their names; buyer app access for this customer is removed.',
    );
    if (!ok) return;
    await run(async () => {
      try {
        if (kind === 'customer') await deleteCustomer.mutateAsync(party.id);
        else await deleteVendor.mutateAsync(party.id);
        toast.success(`${kind === 'customer' ? 'Customer' : 'Vendor'} deleted`);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not delete');
      }
    });
  };

  const partyActions = (item: PartyRow) => {
    const pending = canInviteBuyers && kind === 'customer' ? pendingByCustomer.get(item.id) : undefined;
    const buyer = canInviteBuyers && kind === 'customer' ? buyerByCustomer.get(item.id) : undefined;
    const items: OverflowMenuItem[] = [
      {
        key: 'ledger',
        label: 'Ledger',
        icon: 'book-outline',
        onPress: () => setLedgerParty(item),
      },
      {
        key: 'edit',
        label: 'Edit',
        icon: 'create-outline',
        onPress: () => setModal({ kind, editing: item }),
      },
      {
        key: 'invite',
        label: pending ? 'Re-invite buyer' : 'Invite buyer',
        icon: pending ? 'send-outline' : 'person-add-outline',
        tone: 'accent',
        hidden: !(canInviteBuyers && kind === 'customer' && item.isActive && !buyer),
        onPress: () => setInviteCustomer(item),
      },
      {
        key: 'regenerate',
        label: 'Regenerate invite',
        icon: 'refresh-outline',
        hidden: !pending,
        onPress: () => onRegenerateInvite(pending!.id),
      },
      {
        key: 'revoke',
        label: 'Revoke buyer access',
        icon: 'ban-outline',
        tone: 'danger',
        hidden: !buyer,
        onPress: () => onRevokeBuyer(buyer!.id),
      },
      {
        key: 'remove',
        label: `Remove ${kind}`,
        icon: 'trash-outline',
        tone: 'danger',
        hidden: !item.isActive,
        onPress: () => void onDelete(item),
      },
    ];
    return (
      <OverflowMenu
        items={items}
        title={item.name}
        accessibilityLabel={`Actions for ${item.name}`}
        align="right"
      />
    );
  };

  const onSave = async (input: PartyInput) => {
    await run(async () => {
      if (modal?.editing) {
        if (kind === 'customer') await updateCustomer.mutateAsync(input);
        else await updateVendor.mutateAsync(input);
        toast.success(`${kind === 'customer' ? 'Customer' : 'Vendor'} updated`);
      } else {
        if (kind === 'customer') await createCustomer.mutateAsync(input);
        else await createVendor.mutateAsync(input);
        toast.success(`${kind === 'customer' ? 'Customer' : 'Vendor'} created`);
      }
      setModal(null);
    });
  };

  const pageChrome = (
    <>
      <View className="px-4 pt-4 pb-2 flex-row items-center justify-between gap-3">
        <View className="flex-1 min-w-0">
          <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`} numberOfLines={1}>
            {translate('inventory.page.parties', 'Parties')}
          </Text>
          <Text className="text-sm text-muted mt-0.5" numberOfLines={isPhone ? 1 : 2}>
            Customers & vendors for invoices and bills
          </Text>
        </View>
        {!isDesktop ? (
          <View className="flex-row items-center gap-2 shrink-0">
            <Button
              label="Add"
              variant="accent"
              size="sm"
              accessibilityLabel={`Add ${kind === 'customer' ? 'customer' : 'vendor'}`}
              onPress={() => setModal({ kind, editing: null })}
            />
          </View>
        ) : (
          <View className="flex-row items-center gap-2 shrink-0">
            <Button
              label={`Add ${kind === 'customer' ? 'customer' : 'vendor'}`}
              variant="accent"
              size="sm"
              onPress={() => setModal({ kind, editing: null })}
            />
          </View>
        )}
      </View>

      <SegmentedTabsInline
        tabs={[
          { value: 'customer' as const, label: translate('inventory.parties.customers', 'Customers') },
          { value: 'vendor' as const, label: translate('inventory.parties.vendors', 'Vendors') },
        ]}
        value={kind}
        onChange={filters.setTab}
        className="px-4 pb-2 gap-2"
      />

      <InventoryFilterBar
        query={filters.query}
        onQueryChange={filters.setQuery}
        placeholder={
          kind === 'customer'
            ? 'Search customer, business, phone, email, GSTIN…'
            : 'Search vendor, business, phone, email, GSTIN…'
        }
        statusTabs={PARTY_STATUS_TABS}
        status={filters.status as PartyStatus}
        onStatusChange={filters.setStatus}
        resultCount={{ shown: rows.length, total: allRows.length }}
        isFiltered={filters.isFiltered}
        onClear={filters.clearAll}
        searchHint={inventorySearchHint(
          filters.query,
          filters.isSearchBelowMin,
          filters.isSearchReloading,
        )}
      />
    </>
  );

  return (
    <View className="flex-1 min-h-0 bg-surface">
      <BusyOverlay visible={busy} title={translate('inventory.page.parties', 'Parties')} />
      <InventoryScreenList
        listRef={listRef}
        className="flex-1"
        chrome={pageChrome}
        data={loading ? [] : rows}
        keyExtractor={(p) => p.id}
        onScrollToIndexFailed={() => undefined}
          renderItem={({ item }) => {
            // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop row.
            const accessLabel =
              canInviteBuyers && kind === 'customer'
                ? buyerByCustomer.has(item.id)
                  ? 'Buyer active'
                  : pendingByCustomer.has(item.id)
                    ? 'Invite pending'
                    : null
                : null;

            if (tableMode) {
              return (
                <View className={`mb-2 flex-row items-center rounded-xl border border-border bg-card px-4 py-4 ${focusedClassName(item.id)}`}>
                  <View className="flex-[1.6] min-w-0 pr-2">
                    <Text className="text-sm font-semibold text-text" numberOfLines={1}>{item.name}</Text>
                    {item.businessName ? <Text className="text-[11px] text-muted mt-0.5">{item.businessName}</Text> : null}
                    {accessLabel ? <Text className="text-[10px] text-primary mt-0.5">{accessLabel}</Text> : null}
                    {rolePricing && kind === 'customer' ? (
                      <Text className="text-[10px] text-muted mt-0.5">
                        {item.buyerRole === 'DISTRIBUTOR' ? 'Distributor' : 'Customer'}
                        {item.tradeDiscountPct != null
                          ? ` · ${Number(item.tradeDiscountPct)}% override`
                          : ''}
                      </Text>
                    ) : null}
                  </View>
                  <Text className="flex-[1.4] text-sm text-muted pr-2" numberOfLines={1}>
                    {[item.phone, item.email].filter(Boolean).join(' · ') || '-'}
                  </Text>
                  <Text className="flex-1 text-sm text-muted" numberOfLines={1}>{item.gstin ?? '-'}</Text>
                  <View className="w-20 items-end mr-1">
                    <Badge color={item.isActive ? 'success' : 'neutral'} label={item.isActive ? 'Active' : 'Inactive'} />
                  </View>
                  <View className="w-11 items-end pl-2">{partyActions(item)}</View>
                </View>
              );
            }
            return (
              <Card className={`mb-2 p-4 ${focusedClassName(item.id)}`}>
              <View className="flex-row items-start justify-between">
                <View className="flex-1 min-w-0 mr-2">
                  <Text className="text-sm font-semibold text-text">{item.name}</Text>
                  {item.businessName ? <Text className="text-xs text-muted">{item.businessName}</Text> : null}
                  <Text className="text-[11px] text-muted mt-1">
                    {[item.phone, item.email, item.gstin].filter(Boolean).join(' · ') || 'No contact'}
                  </Text>
                  {item.creditLimit != null && kind === 'customer' ? (
                    <Text className="text-[11px] text-muted mt-0.5">Credit limit ₹{Number(item.creditLimit)}</Text>
                  ) : null}
                  {accessLabel ? <Text className="text-[11px] text-primary mt-1">{accessLabel}</Text> : null}
                  {rolePricing && kind === 'customer' ? (
                    <Text className="text-[11px] text-muted mt-1">
                      Role: {item.buyerRole === 'DISTRIBUTOR' ? 'Distributor' : 'Customer'}
                      {item.tradeDiscountPct != null
                        ? ` · ${Number(item.tradeDiscountPct)}% override`
                        : ''}
                    </Text>
                  ) : null}
                </View>
                <View className="items-end gap-2 shrink-0">
                  <Badge color={item.isActive ? 'success' : 'neutral'} label={item.isActive ? 'Active' : 'Inactive'} />
                  {partyActions(item)}
                </View>
              </View>
            </Card>
          );
          }}
          stickySubheader={
            tableMode && rows.length > 0 ? (
              <View className="flex-row items-center px-4 py-2">
                <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase">Party</Text>
                <Text className="flex-[1.4] text-[11px] font-bold text-muted uppercase">Contact</Text>
                <Text className="flex-1 text-[11px] font-bold text-muted uppercase">GSTIN</Text>
                <Text className="w-20 text-[11px] font-bold text-muted uppercase text-right mr-1">Status</Text>
                <Text className="w-11 text-[11px] font-bold text-muted uppercase text-right"> </Text>
              </View>
            ) : null
          }
          ListEmptyComponent={
            loading ? (
              <View className="gap-3">
                {[1, 2, 3].map((i) => <LoadingSkeleton key={i} className="rounded-xl h-16" />)}
              </View>
            ) : filters.isFiltered ? (
              <EmptyState
                title={`No matching ${kind}s`}
                description="Try a different search term or clear the filters."
              />
            ) : (
              <EmptyState
                title={`No ${kind}s yet`}
                description={`Add ${kind}s so invoices and bills can pick them instead of retyping names.`}
              />
            )
          }
        />

      {modal ? (
        <PartyModal
          kind={modal.kind}
          editing={modal.editing}
          onClose={() => setModal(null)}
          onSave={onSave}
          showBuyerRole={rolePricing && modal.kind === 'customer'}
        />
      ) : null}

      {ledgerParty ? (
        <PartyLedgerModal
          kind={kind}
          party={ledgerParty}
          onClose={() => setLedgerParty(null)}
        />
      ) : null}

      {inviteCustomer ? (
        <InviteBuyerModal customer={inviteCustomer} onClose={() => setInviteCustomer(null)} />
      ) : null}

    </View>
  );
}

type LedgerDocumentGroup = {
  refNumber: string;
  date: string;
  docType: 'INVOICE' | 'BILL';
  gross: number;
  paid: number;
  balance: number;
};

type LedgerNoteGroup = { entry: LedgerEntry };

type LedgerGroup = { kind: 'document'; doc: LedgerDocumentGroup } | { kind: 'note'; note: LedgerNoteGroup };

/** Collapse invoice/bill + payment lines into one statement card per document. */
function groupLedgerEntries(entries: LedgerEntry[]): LedgerGroup[] {
  const out: LedgerGroup[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.type === 'INVOICE' || e.type === 'BILL') {
      const next = entries[i + 1];
      const hasPay =
        next?.type === 'PAYMENT' && next.refNumber === e.refNumber;
      const paid = hasPay ? Math.abs(next.amount) : 0;
      const balance = hasPay ? next.balance : e.balance;
      out.push({
        kind: 'document',
        doc: {
          refNumber: e.refNumber,
          date: e.date,
          docType: e.type,
          gross: e.amount,
          paid,
          balance,
        },
      });
      if (hasPay) i += 1;
    } else {
      out.push({ kind: 'note', note: { entry: e } });
    }
  }
  return out;
}

function ledgerTotals(entries: LedgerEntry[]) {
  let charged = 0;
  let payments = 0;
  let adjustments = 0;
  for (const e of entries) {
    if (e.type === 'INVOICE' || e.type === 'BILL') charged += e.amount;
    else if (e.type === 'PAYMENT') payments += Math.abs(e.amount);
    else adjustments += Math.abs(e.amount);
  }
  return { charged, payments, adjustments };
}

function docStatus(balance: number, paid: number): { label: string; color: 'success' | 'warning' | 'neutral' } {
  if (balance <= 0.01 && paid > 0) return { label: 'Settled', color: 'success' };
  if (paid > 0 && balance > 0.01) return { label: 'Part paid', color: 'warning' };
  if (balance > 0.01) return { label: 'Open', color: 'warning' };
  return { label: 'Open', color: 'neutral' };
}

/** INVENTORY_HORIZONTAL_PLATFORM (Phase 5.3): responsive party ledger modal. */
function PartyLedgerModal({
  kind,
  party,
  onClose,
}: {
  kind: Kind;
  party: PartyRow;
  onClose: () => void;
}) {
  const { isPhone } = useViewport();
  const customerLedger = useCustomerLedger(kind === 'customer' ? party.id : '');
  const vendorLedger = useVendorLedger(kind === 'vendor' ? party.id : '');
  const ledger: PartyLedger | undefined = kind === 'customer' ? customerLedger.data : vendorLedger.data;
  const loading = kind === 'customer' ? customerLedger.isLoading : vendorLedger.isLoading;
  const [exporting, setExporting] = useState(false);

  const isCustomer = kind === 'customer';

  const onDownloadExcel = () => {
    void (async () => {
      setExporting(true);
      try {
        await downloadPartyLedgerExcel(kind, party.id, party.name);
      } finally {
        setExporting(false);
      }
    })();
  };
  const groups = useMemo(
    () => (ledger?.entries?.length ? groupLedgerEntries(ledger.entries) : []),
    [ledger?.entries],
  );
  const totals = useMemo(
    () => (ledger?.entries?.length ? ledgerTotals(ledger.entries) : null),
    [ledger?.entries],
  );

  const noteLabel = (t: LedgerEntry['type']) =>
    t === 'CREDIT_NOTE' ? 'Credit note' : 'Debit note';

  return (
    <Modal visible transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={onClose}>
      <Pressable
        className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
        onPress={onClose}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className={`bg-card w-full ${isPhone ? 'rounded-t-2xl max-h-[92%]' : 'rounded-2xl max-w-lg max-h-[85%]'}`}
        >
          <View className="px-4 pt-4 pb-2 flex-row items-start justify-between gap-2 border-b border-border">
            <View className="flex-1 min-w-0">
              <Text className="text-lg font-bold text-text" numberOfLines={2}>
                {party.name}
              </Text>
              <View className="flex-row items-center gap-2 mt-1">
                <Badge
                  color={isCustomer ? 'primary' : 'accent'}
                  label={isCustomer ? 'Receivables (AR)' : 'Payables (AP)'}
                />
                <Text className="text-xs text-muted">Account statement</Text>
              </View>
            </View>
            <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close ledger">
              <Ionicons name="close" size={22} color="#64748B" />
            </Pressable>
          </View>

          <ScrollView
            className="px-4"
            style={{ flexGrow: 0, flexShrink: 1 }}
            contentContainerStyle={{ paddingTop: 12, paddingBottom: 16 }}
          >
            {loading ? (
              <View className="gap-2">
                {[1, 2, 3].map((i) => (
                  <LoadingSkeleton key={i} className="rounded-xl h-24" />
                ))}
              </View>
            ) : ledger && ledger.entries.length > 0 ? (
              <>
                <View className="rounded-xl border border-border overflow-hidden mb-4">
                  <View className="bg-surface px-4 py-3 border-b border-border">
                    <Text className="text-xs font-semibold text-muted uppercase tracking-wide">
                      Balance due
                    </Text>
                    <Text
                      className={`text-2xl font-bold mt-0.5 ${
                        ledger.outstanding > 0.01 ? 'text-primary' : 'text-success'
                      }`}
                    >
                      {formatINR(ledger.outstanding)}
                    </Text>
                    {ledger.outstanding <= 0.01 ? (
                      <Text className="text-xs text-muted mt-1">Nothing outstanding on this account.</Text>
                    ) : (
                      <Text className="text-xs text-muted mt-1">
                        {isCustomer
                          ? 'Amount still to collect from this customer.'
                          : 'Amount still to pay this vendor.'}
                      </Text>
                    )}
                  </View>
                  {totals ? (
                    <View className="flex-row flex-wrap px-3 py-2 gap-2">
                      <View className="flex-1 min-w-[100px] px-2 py-1.5">
                        <Text className="text-[10px] font-semibold text-muted uppercase">
                          {isCustomer ? 'Invoiced' : 'Billed'}
                        </Text>
                        <Text className="text-sm font-semibold text-text">{formatINR(totals.charged)}</Text>
                      </View>
                      <View className="flex-1 min-w-[100px] px-2 py-1.5">
                        <Text className="text-[10px] font-semibold text-muted uppercase">
                          {isCustomer ? 'Received' : 'Paid'}
                        </Text>
                        <Text className="text-sm font-semibold text-success">{formatINR(totals.payments)}</Text>
                      </View>
                      {totals.adjustments > 0.01 ? (
                        <View className="flex-1 min-w-[100px] px-2 py-1.5">
                          <Text className="text-[10px] font-semibold text-muted uppercase">Adjustments</Text>
                          <Text className="text-sm font-semibold text-text">
                            {formatINR(totals.adjustments)}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>

                <Button
                  label={exporting ? 'Preparing Excel…' : 'Download Excel statement'}
                  variant="accent"
                  size="sm"
                  fullWidth
                  loading={exporting}
                  disabled={exporting}
                  onPress={onDownloadExcel}
                  className="mb-4"
                />
                <Text className="text-[11px] text-muted mb-3 -mt-2">
                  Excel includes every payment date, PO/GRN links on bills, partial payments, and a
                  running balance.
                </Text>

                <Text className="text-xs font-bold text-muted uppercase tracking-wide mb-2">
                  Documents ({groups.length})
                </Text>

                {groups.map((g, i) => {
                  if (g.kind === 'note') {
                    const e = g.note.entry;
                    return (
                      <View
                        key={`note-${e.refNumber}-${i}`}
                        className="mb-3 rounded-xl border border-border bg-surface p-3"
                      >
                        <View className="flex-row items-center justify-between gap-2 mb-2">
                          <Badge color="neutral" label={noteLabel(e.type)} />
                          <Text className="text-xs text-muted">{formatDate(e.date)}</Text>
                        </View>
                        <Text className="text-sm font-mono font-semibold text-text">{e.refNumber}</Text>
                        <View className="flex-row justify-between mt-2 pt-2 border-t border-border/60">
                          <Text className="text-xs text-muted">Reduces balance</Text>
                          <Text className="text-sm font-bold text-success">−{formatINR(Math.abs(e.amount))}</Text>
                        </View>
                      </View>
                    );
                  }

                  const d = g.doc;
                  const status = docStatus(d.balance, d.paid);
                  const docTitle = d.docType === 'INVOICE' ? 'Sales invoice' : 'Vendor bill';
                  const grossLabel = d.docType === 'INVOICE' ? 'Invoice total' : 'Bill total';
                  const paidLabel = isCustomer ? 'Payment received' : 'Payment made';

                  return (
                    <View
                      key={`doc-${d.refNumber}-${i}`}
                      className="mb-3 rounded-xl border border-border bg-card overflow-hidden"
                    >
                      <View className="flex-row items-center justify-between gap-2 px-3 py-2.5 bg-surface border-b border-border">
                        <View className="flex-1 min-w-0">
                          <Text className="text-[11px] font-semibold text-muted uppercase">{docTitle}</Text>
                          <Text className="text-sm font-mono font-bold text-text" numberOfLines={1}>
                            {d.refNumber}
                          </Text>
                        </View>
                        <Badge color={status.color} label={status.label} />
                      </View>
                      <View className="px-3 py-2 gap-2">
                        <Text className="text-xs text-muted">{formatDate(d.date)}</Text>
                        <View className="flex-row justify-between items-center">
                          <Text className="text-sm text-muted">{grossLabel}</Text>
                          <Text className="text-sm font-semibold text-text">{formatINR(d.gross)}</Text>
                        </View>
                        {d.paid > 0.01 ? (
                          <View className="flex-row justify-between items-center">
                            <Text className="text-sm text-muted">{paidLabel}</Text>
                            <Text className="text-sm font-semibold text-success">−{formatINR(d.paid)}</Text>
                          </View>
                        ) : null}
                        <View className="flex-row justify-between items-center pt-2 mt-1 border-t border-border/60">
                          <Text className="text-sm font-bold text-text">
                            {d.balance <= 0.01 ? 'Closed' : 'Still due'}
                          </Text>
                          <Text
                            className={`text-base font-bold ${
                              d.balance <= 0.01 ? 'text-success' : 'text-primary'
                            }`}
                          >
                            {formatINR(Math.max(0, d.balance))}
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </>
            ) : (
              <EmptyState
                title="No transactions yet"
                description={
                  isCustomer
                    ? 'Sent invoices, payments received and issued credit notes show here. Draft invoices are not included until you confirm them.'
                    : 'Approved vendor bills, payments made and debit notes show here. PO/GRN alone does not post to this ledger.'
                }
              />
            )}
            <Button label="Close" variant="secondary" onPress={onClose} fullWidth className="mt-2" />
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
