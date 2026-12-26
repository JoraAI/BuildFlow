/**
 * Inventory shell - Sales invoices (AR).
 *
 * Lists client/sales invoices for the default STORE project, creates new
 * invoices, records payments, and exports the ledger to Tally.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Modal, Pressable } from 'react-native';
import { Button, Input, Select, DateField } from '@/components/ui';
import { useAuthStore } from '@/stores/auth.store';
import { useViewport } from '@/hooks/useViewport';
import { ProjectInvoicesList } from '@/components/accounting/InvoiceBillLists';
import { downloadOutstandingPdf, downloadTallyXml } from '@/services/report-download';
import { useCreateInvoice } from '@/services/accounting.queries';
import { useCustomers, type PartyRow } from '@/services/party.queries';
import { useResources } from '@/services/estimate.queries';
import { useEffectiveRates } from '@/services/inventory-gtm.queries';
import { useCompany } from '@/services/settings.queries';
import { toast, BusyOverlay, useBusy } from '@/components/ui';
import { inventoryInvoiceDetailHref } from '@/utils/navigation';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { InventoryFilterBar } from '@/components/inventory/InventoryFilterBar';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
import { InventoryScrollChrome } from '@/components/inventory/InventoryScreenList';
import { GstTaxModeToggle } from '@/components/inventory/GstTaxModeToggle';
import {
  LineEditor,
  ModalLineAddFab,
  emptyDraftLine,
  lineMrpIssue,
  type InvoiceDraftLine,
} from '@/components/inventory/TransactionModals';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const INVOICE_STATUS_TABS = [
  { value: 'ALL' as const, label: 'All' },
  { value: 'DRAFT' as const, label: 'Draft' },
  { value: 'SENT' as const, label: 'Sent' },
  { value: 'PAID' as const, label: 'Paid' },
  { value: 'OVERDUE' as const, label: 'Overdue' },
];

export default function InventoryInvoicesScreen() {
  const { translate } = useInventoryLanguage();
  const user = useAuthStore((s) => s.user);
  const { isPhone } = useViewport();
  const { busy, run } = useBusy();
  const projectId = user?.defaultProjectId ?? '';
  const [createOpen, setCreateOpen] = useState(false);
  const createInvoice = useCreateInvoice();
  const filters = useInventoryListFilters({ defaultStatus: 'ALL' });

  const pageChrome = (
    <>
      <View className="px-4 pt-4 pb-2 flex-row flex-wrap items-center justify-between">
        <View className="flex-1 mr-2 min-w-[160px]">
          <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>
            {translate('inventory.page.invoices', 'Sales invoices')}
          </Text>
          <Text className="text-sm text-muted mt-0.5">Client invoices (AR) · {user?.companyName}</Text>
          <Text className="text-xs text-muted mt-1">
            Checkout opens its invoice directly so you can mark it as sent and record payment.
          </Text>
        </View>
        <View className={`flex-row flex-wrap gap-2 ${isPhone ? 'mt-2 w-full' : ''}`}>
          <Button
            label="Export to Tally"
            variant="secondary"
            size="sm"
            className={isPhone ? 'flex-grow' : undefined}
            onPress={() => {
              if (projectId) void downloadTallyXml(projectId);
            }}
          />
          <Button
            label="Download outstanding"
            variant="secondary"
            size="sm"
            className={isPhone ? 'flex-grow' : undefined}
            onPress={() =>
              void downloadOutstandingPdf('receivable', {
                status: filters.status,
                q: filters.debouncedQuery,
              })
            }
          />
          <Button
            label="New invoice"
            variant="accent"
            size="sm"
            className={isPhone ? 'flex-grow' : undefined}
            onPress={() => setCreateOpen(true)}
          />
        </View>
      </View>

      <InventoryFilterBar
        query={filters.query}
        onQueryChange={filters.setQuery}
        placeholder="Search invoice #, client, phone…"
        statusTabs={INVOICE_STATUS_TABS}
        status={filters.status as (typeof INVOICE_STATUS_TABS)[number]['value']}
        onStatusChange={filters.setStatus}
        isFiltered={filters.isFiltered}
        onClear={filters.clearAll}
      />
    </>
  );

  return (
    <View className="flex-1 min-h-0 bg-surface">
      <BusyOverlay visible={busy} title={translate('inventory.page.invoices', 'Sales invoices')} />
      <InventoryScrollChrome slot="sticky">{pageChrome}</InventoryScrollChrome>
      <ProjectInvoicesList
        projectId={projectId}
        embedded
        returnTo="/inventory/invoices"
        buildDetailHref={inventoryInvoiceDetailHref}
        status={filters.status}
        onStatusChange={filters.setStatus}
        query={filters.debouncedQuery}
        focusId={filters.focusId}
        stickyFilters
        listChrome={<InventoryScrollChrome slot="scroll">{pageChrome}</InventoryScrollChrome>}
      />

      <NewInvoiceModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSubmit={async (input) => {
          await run(async () => {
            const inv = (await createInvoice.mutateAsync({ ...input, projectId })) as
              | { creditLimitWarning?: string }
              | undefined;
            if (inv?.creditLimitWarning) toast.warning(inv.creditLimitWarning);
            toast.success('Invoice created');
            setCreateOpen(false);
          });
        }}
      />
    </View>
  );
}

function NewInvoiceModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: {
    customerId?: string;
    clientName: string;
    clientPhone?: string;
    clientAddress?: string;
    invoiceDate: string;
    dueDate: string;
    discountPct?: number;
    taxMode?: 'GST' | 'NON_GST';
    gstRate?: number;
    cgstRate?: number | null;
    sgstRate?: number | null;
    lineItems: Array<{
      resourceId?: string;
      description: string;
      quantity: number;
      unit: string;
      rate: number;
      gstRate: number;
      hsnSacCode?: string;
    }>;
  }) => Promise<void>;
}) {
  const { isPhone } = useViewport();
  const { data: company } = useCompany();
  const { data: customers } = useCustomers();
  const { data: resourceData } = useResources();
  const resources: Array<{
    id: string;
    name: string;
    unit: string;
    mrp?: number | string | null;
    hsnSacCode?: string | null;
    units?: Array<{ unitName: string; isBase?: boolean; conversionToBase?: number }> | null;
  }> = Array.isArray(resourceData) ? resourceData : (resourceData?.data ?? []);

  const hasCompanyGstin = Boolean(company?.gstin?.trim());
  const [customerId, setCustomerId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientAddress, setClientAddress] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [discountPct, setDiscountPct] = useState('');
  const [taxMode, setTaxMode] = useState<'GST' | 'NON_GST'>('GST');
  const [headerGstRate, setHeaderGstRate] = useState('18');
  const [cgstRate, setCgstRate] = useState('9');
  const [sgstRate, setSgstRate] = useState('9');
  const [lines, setLines] = useState<InvoiceDraftLine[]>([emptyDraftLine()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { data: effectiveRates } = useEffectiveRates(customerId || undefined);
  const selectedParty = (customers ?? []).find((c: PartyRow) => c.id === customerId);
  // Walk-in / no party → retailer (CUSTOMER) prices; distributors opt in via party role.
  const buyerRole =
    selectedParty?.buyerRole === 'DISTRIBUTOR' ? ('DISTRIBUTOR' as const) : ('CUSTOMER' as const);

  useEffect(() => {
    if (open) {
      setCustomerId('');
      setClientName('');
      setClientPhone('');
      setClientAddress('');
      setInvoiceDate(new Date().toISOString().slice(0, 10));
      setDueDate(new Date().toISOString().slice(0, 10));
      setDiscountPct('');
      setTaxMode(hasCompanyGstin ? 'GST' : 'NON_GST');
      setHeaderGstRate('18');
      setCgstRate('9');
      setSgstRate('9');
      setLines([emptyDraftLine()]);
      setError('');
    }
  }, [open, hasCompanyGstin]);

  const onHeaderGstChange = (v: string) => {
    setHeaderGstRate(v);
    const n = Number(v);
    if (!Number.isFinite(n)) return;
    const half = round2(n / 2);
    setCgstRate(String(half));
    setSgstRate(String(round2(n - half)));
  };

  const onCgstChange = (v: string) => {
    setCgstRate(v);
    const c = Number(v);
    const s = Number(sgstRate);
    if (Number.isFinite(c) && Number.isFinite(s)) setHeaderGstRate(String(round2(c + s)));
  };

  const onSgstChange = (v: string) => {
    setSgstRate(v);
    const s = Number(v);
    const c = Number(cgstRate);
    if (Number.isFinite(c) && Number.isFinite(s)) setHeaderGstRate(String(round2(c + s)));
  };

  const totalsPreview = useMemo(() => {
    const good = lines.filter((l) => l.resourceId && Number(l.quantity) > 0);
    let taxable = 0;
    for (const l of good) {
      taxable += round2((Number(l.quantity) || 0) * (Number(l.rate) || 0));
    }
    const disc = Number(discountPct);
    if (Number.isFinite(disc) && disc > 0) {
      taxable = round2(taxable * (1 - disc / 100));
    }
    if (taxMode === 'NON_GST') {
      return { taxable, cgst: 0, sgst: 0, igst: 0, grand: taxable };
    }
    const rate = Number(headerGstRate) || 0;
    const cRate = Number(cgstRate);
    const sRate = Number(sgstRate);
    // Preview assumes intra-state (CGST+SGST); server uses client/company state.
    const cgst = round2((taxable * (Number.isFinite(cRate) ? cRate : rate / 2)) / 100);
    const sgst = round2((taxable * (Number.isFinite(sRate) ? sRate : rate / 2)) / 100);
    return { taxable, cgst, sgst, igst: 0, grand: round2(taxable + cgst + sgst) };
  }, [lines, discountPct, taxMode, headerGstRate, cgstRate, sgstRate]);

  const submit = async () => {
    setError('');
    const goodLines = lines.filter((l) => l.resourceId && Number(l.quantity) > 0 && Number(l.rate) >= 0);
    if (!clientName.trim()) {
      setError('Enter client name.');
      return;
    }
    if (goodLines.length === 0) {
      setError('Add at least one catalog item with quantity.');
      return;
    }
    for (const l of goodLines) {
      const r = resources.find((x) => x.id === l.resourceId);
      const mrpProblem = lineMrpIssue(r, l.unit || r?.unit || '', Number(l.rate) || 0);
      if (mrpProblem) {
        setError(mrpProblem);
        return;
      }
    }
    setSaving(true);
    try {
      const disc = discountPct.trim() === '' ? undefined : Number(discountPct);
      const gstN = Number(headerGstRate);
      const cgstN = Number(cgstRate);
      const sgstN = Number(sgstRate);
      const effectiveTaxMode: 'GST' | 'NON_GST' = hasCompanyGstin ? taxMode : 'NON_GST';
      await onSubmit({
        ...(customerId ? { customerId } : {}),
        clientName: clientName.trim(),
        clientPhone: clientPhone.trim() || undefined,
        clientAddress: clientAddress.trim() || undefined,
        invoiceDate,
        dueDate,
        taxMode: effectiveTaxMode,
        ...(effectiveTaxMode === 'GST' && Number.isFinite(gstN) ? { gstRate: gstN } : { gstRate: 0 }),
        ...(effectiveTaxMode === 'GST' && Number.isFinite(cgstN) ? { cgstRate: cgstN } : { cgstRate: null }),
        ...(effectiveTaxMode === 'GST' && Number.isFinite(sgstN) ? { sgstRate: sgstN } : { sgstRate: null }),
        ...(disc != null && Number.isFinite(disc) && disc > 0 ? { discountPct: disc } : {}),
        lineItems: goodLines.map((l) => {
          const r = resources.find((x) => x.id === l.resourceId);
          return {
            resourceId: l.resourceId,
            description: r?.name ?? 'Item',
            quantity: Number(l.quantity),
            unit: l.unit || r?.unit || 'no',
            rate: Number(l.rate) || 0,
            gstRate: effectiveTaxMode === 'NON_GST' ? 0 : Number(l.gstRate) || 0,
            ...(r?.hsnSacCode?.trim() ? { hsnSacCode: r.hsnSacCode.trim() } : {}),
          };
        }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create invoice');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={open}
      transparent
      animationType={isPhone ? 'slide' : 'fade'}
      onRequestClose={onClose}
    >
      <Pressable
        className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
        onPress={onClose}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className={`bg-card w-full overflow-hidden flex-1 ${
            isPhone ? 'rounded-t-2xl h-[96%]' : 'rounded-2xl max-w-2xl max-h-[85%]'
          }`}
        >
          <View className="px-5 pt-4 pb-3 border-b border-border flex-row items-center justify-between shrink-0">
            <Text className="text-base font-bold text-text">New sales invoice</Text>
            <Pressable onPress={onClose} className="p-1">
              <Text className="text-muted text-xl">×</Text>
            </Pressable>
          </View>
          <View className="flex-1 min-h-0 relative">
          <ScrollView
            className="flex-1 p-5"
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="pb-24"
          >
            <Select
              label="Customer (optional - from Parties)"
              value={customerId || undefined}
              onChange={(v) => {
                setCustomerId(v ?? '');
                const c = (customers ?? []).find((x: PartyRow) => x.id === v);
                if (c) {
                  setClientName(c.name);
                  setClientPhone(c.phone ?? '');
                  setClientAddress(c.billingAddress ?? '');
                }
              }}
              options={(customers ?? [])
                .filter((c: PartyRow) => c.isActive)
                .map((c: PartyRow) => ({
                  title: c.name,
                  subtitle: [c.phone, c.gstin].filter(Boolean).join(' · '),
                  value: c.id,
                }))}
              placeholder="Pick a saved customer"
            />
            <Input label="Client name" value={clientName} onChangeText={setClientName} />
            <Input
              label="Phone (optional)"
              value={clientPhone}
              onChangeText={setClientPhone}
              keyboardType="phone-pad"
              placeholder="e.g. 98XXXXXXXX"
            />
            <Input
              label="Address (optional)"
              value={clientAddress}
              onChangeText={setClientAddress}
              multiline
              placeholder="Street, city, state"
            />
            <DateField label="Invoice date" value={invoiceDate} onChange={setInvoiceDate} fullWidth />
            <DateField label="Due date" value={dueDate} onChange={setDueDate} minimumDate={invoiceDate || undefined} fullWidth />

            <Text className="text-xs font-semibold text-muted mb-1.5 mt-1">Tax type</Text>
            <GstTaxModeToggle
              value={taxMode}
              lockedNonGst={!hasCompanyGstin}
              onChange={(v) => {
                setError('');
                setTaxMode(v);
              }}
              className="mb-2"
            />
            {taxMode === 'GST' && hasCompanyGstin ? (
              <View className={`mb-3 gap-2 ${isPhone ? '' : 'flex-row'}`}>
                <View className={isPhone ? '' : 'flex-1'}>
                  <Input
                    label="GST %"
                    value={headerGstRate}
                    onChangeText={onHeaderGstChange}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View className={isPhone ? '' : 'flex-1'}>
                  <Input
                    label="CGST %"
                    value={cgstRate}
                    onChangeText={onCgstChange}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View className={isPhone ? '' : 'flex-1'}>
                  <Input
                    label="SGST %"
                    value={sgstRate}
                    onChangeText={onSgstChange}
                    keyboardType="decimal-pad"
                  />
                </View>
              </View>
            ) : (
              <View className="mb-2" />
            )}

            <LineEditor
              lines={lines}
              setLines={setLines}
              addLinePlacement="none"
              rateOverrides={effectiveRates}
              buyerRole={buyerRole}
              priceHint={
                taxMode === 'NON_GST'
                  ? 'Add catalog items — tax is ₹0 on Bill of Supply.'
                  : buyerRole === 'DISTRIBUTOR'
                    ? `Selling ₹ is the distributor price for ${selectedParty?.name ?? 'this party'}.`
                    : 'Add catalog items — HSN/SAC and GST come from the item master. Multi-unit items show a unit picker when enabled.'
              }
            />

            <Input
              label="Sheet discount % (optional)"
              value={discountPct}
              onChangeText={setDiscountPct}
              keyboardType="decimal-pad"
              placeholder="Applied after lines, before GST"
            />

            <View className="mt-3 mb-1 rounded-lg border border-border bg-surface px-3 py-2">
              <Text className="text-[11px] text-muted">
                Taxable ₹{totalsPreview.taxable.toFixed(2)}
                {' · '}CGST ₹{totalsPreview.cgst.toFixed(2)}
                {' · '}SGST ₹{totalsPreview.sgst.toFixed(2)}
                {' · '}IGST ₹{totalsPreview.igst.toFixed(2)}
                {' · '}Total ₹{totalsPreview.grand.toFixed(2)}
              </Text>
            </View>
            {error ? <Text className="text-danger text-sm mt-2">{error}</Text> : null}
            <View className="h-4" />
            <Button label="Create invoice" onPress={submit} loading={saving} fullWidth />
            {isPhone ? <View className="h-6" /> : null}
          </ScrollView>
          <ModalLineAddFab
            onPress={() => setLines((prev) => [...prev, emptyDraftLine()])}
            accessibilityLabel="Add item line"
            bottom={16}
          />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
