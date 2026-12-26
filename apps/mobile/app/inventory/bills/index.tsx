/**
 * Inventory shell - Vendor bills (AP).
 *
 * Lists vendor bills for the default STORE project, creates new bills,
 * records payments, and exports the ledger to Tally.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Modal, Pressable } from 'react-native';
import { Button, Input, Select, FormRow, DateField } from '@/components/ui';
import { useAuthStore } from '@/stores/auth.store';
import { useViewport } from '@/hooks/useViewport';
import { ProjectBillsList } from '@/components/accounting/InvoiceBillLists';
import { downloadOutstandingPdf, downloadTallyXml } from '@/services/report-download';
import {
  useCreateBill,
  type Bill,
  type BillInput,
  type BillLineInput,
} from '@/services/accounting.queries';
import { useVendors, type PartyRow } from '@/services/party.queries';
import { toast, BusyOverlay, useBusy } from '@/components/ui';
import { inventoryBillDetailHref } from '@/utils/navigation';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { ScanInvoiceModal } from '@/components/inventory/ScanInvoiceModal';
import { InventoryFilterBar } from '@/components/inventory/InventoryFilterBar';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
import { InventoryScrollChrome } from '@/components/inventory/InventoryScreenList';
import { INVENTORY_VENDOR_BILL_CATEGORY_OPTIONS } from '@/constants/inventory-accounting';
import { useCompany } from '@/services/settings.queries';
import { resolveBuyCost } from '@buildflow/shared';
import { useResourcePickCache } from '@/components/inventory/ResourcePickerSelect';
import type { Resource } from '@/services/estimate.queries';
import {
  LineEditor,
  ModalLineAddFab,
  emptyDraftLine,
  type InvoiceDraftLine,
} from '@/components/inventory/TransactionModals';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const BILL_STATUS_TABS = [
  { value: 'ALL' as const, label: 'All' },
  { value: 'DRAFT' as const, label: 'Draft' },
  { value: 'PENDING' as const, label: 'Pending' },
  { value: 'APPROVED' as const, label: 'Approved' },
  { value: 'PAID' as const, label: 'Paid' },
  { value: 'REJECTED' as const, label: 'Rejected' },
];

type MiscDraftLine = {
  key: string;
  description: string;
  amount: string;
  gstRate: string;
};

function newMiscKey(): string {
  return `misc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function emptyMiscLine(defaultGst: string): MiscDraftLine {
  return { key: newMiscKey(), description: '', amount: '', gstRate: defaultGst };
}

export default function InventoryBillsScreen() {
  const { translate } = useInventoryLanguage();
  const user = useAuthStore((s) => s.user);
  const { isPhone } = useViewport();
  const { busy, run } = useBusy();
  const projectId = user?.defaultProjectId ?? '';
  const [createOpen, setCreateOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const createBill = useCreateBill();
  const filters = useInventoryListFilters({ defaultStatus: 'ALL' });

  const pageChrome = (
    <>
      <View className="px-4 pt-4 pb-2 flex-row flex-wrap items-center justify-between">
        <View className="flex-1 mr-2 min-w-[160px]">
          <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>
            {translate('inventory.page.bills', 'Vendor bills')}
          </Text>
          <Text className="text-sm text-muted mt-0.5">Supplier bills (AP) · {user?.companyName}</Text>
          <Text className="text-xs text-muted mt-1">
            Draft bills are created automatically when you record a GRN. Confirm them here before payment.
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
              void downloadOutstandingPdf('payable', {
                status: filters.status,
                q: filters.debouncedQuery,
              })
            }
          />
          <Button
            label="Scan invoice"
            variant="secondary"
            size="sm"
            className={isPhone ? 'flex-grow' : undefined}
            onPress={() => setScanOpen(true)}
          />
          <Button
            label="New bill"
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
        placeholder="Search bill #, vendor, category…"
        statusTabs={BILL_STATUS_TABS}
        status={filters.status as (typeof BILL_STATUS_TABS)[number]['value']}
        onStatusChange={filters.setStatus}
        isFiltered={filters.isFiltered}
        onClear={filters.clearAll}
      />
    </>
  );

  return (
    <View className="flex-1 min-h-0 bg-surface">
      <BusyOverlay visible={busy} title={translate('inventory.page.bills', 'Vendor bills')} />
      <InventoryScrollChrome slot="sticky">{pageChrome}</InventoryScrollChrome>
      <ProjectBillsList
        projectId={projectId}
        embedded
        returnTo="/inventory/bills"
        buildDetailHref={inventoryBillDetailHref}
        status={filters.status}
        onStatusChange={filters.setStatus}
        query={filters.debouncedQuery}
        focusId={filters.focusId}
        stickyFilters
        listChrome={<InventoryScrollChrome slot="scroll">{pageChrome}</InventoryScrollChrome>}
      />

      <NewBillModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSubmit={async (input) => {
          await run(async () => {
            await createBill.mutateAsync({
              ...input,
              projectId,
              category: input.category as Bill['category'],
            });
            toast.success('Vendor bill created');
            setCreateOpen(false);
          });
        }}
      />
      <ScanInvoiceModal open={scanOpen} onClose={() => setScanOpen(false)} />
    </View>
  );
}

function MiscLineEditor({
  lines,
  setLines,
  defaultGst,
  hasGstin,
}: {
  lines: MiscDraftLine[];
  setLines: React.Dispatch<React.SetStateAction<MiscDraftLine[]>>;
  defaultGst: string;
  hasGstin: boolean;
}) {
  const patch = (key: string, field: keyof MiscDraftLine, value: string) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, [field]: value } : l)));

  return (
    <View className="gap-2 mt-3">
      <View className="min-w-0">
        <Text className="text-sm font-bold text-text">Lines</Text>
        <Text className="text-[11px] text-muted mt-0.5">
          Add misc charges (freight, labour, etc.). Use notes below for context not tied to a line.
        </Text>
      </View>
      {lines.map((line, idx) => (
        <View key={line.key} className="rounded-lg border border-border p-3 gap-2">
          <Input
            label={idx === 0 ? 'Description' : undefined}
            value={line.description}
            onChangeText={(v) => patch(line.key, 'description', v)}
            placeholder="e.g. Freight, loading"
          />
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Input
                label="Amount (₹)"
                value={line.amount}
                onChangeText={(v) => patch(line.key, 'amount', v)}
                keyboardType="decimal-pad"
              />
            </View>
            {hasGstin ? (
              <View className="w-24">
                <Input
                  label="GST %"
                  value={line.gstRate}
                  onChangeText={(v) => patch(line.key, 'gstRate', v)}
                  keyboardType="decimal-pad"
                />
              </View>
            ) : null}
          </View>
          {lines.length > 1 ? (
            <Button
              label="Remove line"
              variant="ghost"
              size="sm"
              onPress={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
            />
          ) : null}
        </View>
      ))}
    </View>
  );
}

function NewBillModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: Omit<BillInput, 'projectId'>) => Promise<void>;
}) {
  const { isPhone } = useViewport();
  const { data: company } = useCompany();
  const hasGstin = Boolean(company?.gstin?.trim());
  const defaultGst = hasGstin ? '18' : '0';
  const { data: vendors } = useVendors();
  const { remember: rememberResource, cache: pickCache } = useResourcePickCache();
  const [buyRateOverrides, setBuyRateOverrides] = useState<Record<string, number>>({});
  const [vendorId, setVendorId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [billNumber, setBillNumber] = useState('');
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<'MATERIAL' | 'OTHER'>('MATERIAL');
  const [materialLines, setMaterialLines] = useState<InvoiceDraftLine[]>([emptyDraftLine()]);
  const [miscLines, setMiscLines] = useState<MiscDraftLine[]>([emptyMiscLine(defaultGst)]);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setVendorId('');
    setVendorName('');
    setBillNumber('');
    setBillDate(new Date().toISOString().slice(0, 10));
    setDueDate(new Date().toISOString().slice(0, 10));
    setCategory('MATERIAL');
    setMaterialLines([emptyDraftLine()]);
    setMiscLines([emptyMiscLine(defaultGst)]);
    setNotes('');
    setBuyRateOverrides({});
    setError('');
  }, [open, defaultGst]);

  const onResourcePicked = (resource: Resource) => {
    rememberResource(resource);
    const unit = resource.unit || 'nos';
    const baseCost = Number(resource.costPrice ?? 0);
    const wac = Number(resource.avgCost ?? 0);
    const buy = resolveBuyCost({
      resource: {
        unit,
        costPrice: baseCost > 0 ? baseCost : wac > 0 ? wac : null,
      },
      unitName: unit,
    });
    if (buy > 0) {
      setBuyRateOverrides((prev) => ({ ...prev, [resource.id]: buy }));
    }
  };

  const materialTotals = useMemo(() => {
    const good = materialLines.filter(
      (l) => l.resourceId && Number(l.quantity) > 0 && Number(l.rate) >= 0,
    );
    let subtotal = 0;
    let gstAmount = 0;
    for (const l of good) {
      const amount = round2((Number(l.quantity) || 0) * (Number(l.rate) || 0));
      subtotal = round2(subtotal + amount);
      const gstRate = hasGstin ? Number(l.gstRate) || 0 : 0;
      gstAmount = round2(gstAmount + amount * (gstRate / 100));
    }
    return { subtotal, gstAmount, grand: round2(subtotal + gstAmount) };
  }, [materialLines, hasGstin]);

  const miscTotals = useMemo(() => {
    const good = miscLines.filter((l) => l.description.trim() && Number(l.amount) > 0);
    let subtotal = 0;
    let gstAmount = 0;
    for (const l of good) {
      const amount = round2(Number(l.amount) || 0);
      subtotal = round2(subtotal + amount);
      const gstRate = hasGstin ? Number(l.gstRate) || 0 : 0;
      gstAmount = round2(gstAmount + amount * (gstRate / 100));
    }
    return { subtotal, gstAmount, grand: round2(subtotal + gstAmount) };
  }, [miscLines, hasGstin]);

  const buildMaterialPayload = (): BillLineInput[] => {
    return materialLines
      .filter((l) => l.resourceId && Number(l.quantity) > 0)
      .map((l) => {
        const resource = pickCache.get(l.resourceId!);
        const qty = Number(l.quantity) || 0;
        const rate = Number(l.rate) || 0;
        const amount = round2(qty * rate);
        return {
          resourceId: l.resourceId,
          description: resource?.name?.trim() || 'Item',
          quantity: qty,
          unit: l.unit || resource?.unit || 'nos',
          rate,
          amount,
          gstRate: hasGstin ? Number(l.gstRate) || 0 : 0,
          hsnSacCode: resource?.hsnSacCode ?? undefined,
        };
      });
  };

  const buildMiscPayload = (): BillLineInput[] => {
    return miscLines
      .filter((l) => l.description.trim() && Number(l.amount) > 0)
      .map((l) => ({
        description: l.description.trim(),
        amount: round2(Number(l.amount) || 0),
        gstRate: hasGstin ? Number(l.gstRate) || 0 : 0,
        quantity: 1,
        unit: 'nos',
        rate: round2(Number(l.amount) || 0),
      }));
  };

  const submit = async () => {
    setError('');
    if (!vendorName.trim() || !billNumber.trim()) {
      setError('Fill vendor and bill number.');
      return;
    }

    let payload: Omit<BillInput, 'projectId'>;

    if (category === 'MATERIAL') {
      const lines = buildMaterialPayload();
      if (lines.length === 0) {
        setError('Add at least one catalog line with quantity and rate.');
        return;
      }
      payload = {
        ...(vendorId ? { vendorId } : {}),
        vendorName: vendorName.trim(),
        billNumber: billNumber.trim(),
        billDate,
        dueDate,
        category: 'MATERIAL',
        subtotal: materialTotals.subtotal,
        gstAmount: materialTotals.gstAmount > 0 ? materialTotals.gstAmount : undefined,
        lines,
      };
    } else {
      const lines = buildMiscPayload();
      if (lines.length === 0) {
        setError('Add at least one misc line with description and amount.');
        return;
      }
      payload = {
        ...(vendorId ? { vendorId } : {}),
        vendorName: vendorName.trim(),
        billNumber: billNumber.trim(),
        billDate,
        dueDate,
        category: 'OTHER',
        subtotal: miscTotals.subtotal,
        gstAmount: miscTotals.gstAmount > 0 ? miscTotals.gstAmount : undefined,
        lines,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      };
    }

    setSaving(true);
    try {
      await onSubmit(payload);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create bill');
    } finally {
      setSaving(false);
    }
  };

  const preview =
    category === 'MATERIAL'
      ? materialTotals
      : miscTotals;

  const addLineFromFab = () => {
    if (category === 'MATERIAL') {
      setMaterialLines((prev) => [...prev, emptyDraftLine()]);
    } else {
      setMiscLines((prev) => [...prev, emptyMiscLine(defaultGst)]);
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
            <Text className="text-base font-bold text-text">New vendor bill</Text>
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
              label="Vendor (optional - from Parties)"
              value={vendorId || undefined}
              onChange={(v) => {
                setVendorId(v ?? '');
                const vd = (vendors ?? []).find((x: PartyRow) => x.id === v);
                if (vd) setVendorName(vd.name);
              }}
              options={(vendors ?? [])
                .filter((x: PartyRow) => x.isActive)
                .map((x: PartyRow) => ({
                  title: x.name,
                  subtitle: [x.phone, x.gstin].filter(Boolean).join(' · '),
                  value: x.id,
                }))}
              placeholder="Pick a saved vendor"
            />
            <Input label="Vendor name" value={vendorName} onChangeText={setVendorName} />
            <Input
              label="Bill number"
              value={billNumber}
              onChangeText={setBillNumber}
              autoCapitalize="characters"
            />
            <FormRow gap="gap-3">
              <DateField label="Bill date" value={billDate} onChange={setBillDate} fullWidth />
              <DateField
                label="Due date"
                value={dueDate}
                onChange={setDueDate}
                minimumDate={billDate || undefined}
                fullWidth
              />
            </FormRow>
            <Select
              label="Category"
              value={category}
              onChange={(v) => {
                if (v === 'MATERIAL' || v === 'OTHER') setCategory(v);
              }}
              options={[...INVENTORY_VENDOR_BILL_CATEGORY_OPTIONS]}
            />

            {category === 'MATERIAL' ? (
              <LineEditor
                lines={materialLines}
                setLines={setMaterialLines}
                addLinePlacement="none"
                rateLabel="Buy ₹"
                rateOverrides={buyRateOverrides}
                pickCache={pickCache}
                onResourcePicked={onResourcePicked}
                priceHint="Add catalog items — HSN/SAC and GST come from the item master. Buy ₹ defaults to cost; edit to match the supplier invoice."
              />
            ) : (
              <>
                <MiscLineEditor
                  lines={miscLines}
                  setLines={setMiscLines}
                  defaultGst={defaultGst}
                  hasGstin={hasGstin}
                />
                <View className="mt-3">
                  <Input
                    label="Notes (optional)"
                    value={notes}
                    onChangeText={setNotes}
                    multiline
                    placeholder="e.g. Monthly freight charges"
                  />
                </View>
              </>
            )}

            <View className="mt-3 mb-1 rounded-lg border border-border bg-surface px-3 py-2">
              <Text className="text-[11px] text-muted">
                Taxable ₹{preview.subtotal.toFixed(2)}
                {' · '}GST ₹{preview.gstAmount.toFixed(2)}
                {' · '}Total ₹{preview.grand.toFixed(2)}
              </Text>
            </View>

            {error ? <Text className="text-danger text-sm mt-2">{error}</Text> : null}
            <View className="h-4" />
            <Button label="Create bill" onPress={submit} loading={saving} fullWidth />
            {isPhone ? <View className="h-6" /> : null}
          </ScrollView>
          <ModalLineAddFab
            onPress={addLineFromFab}
            accessibilityLabel={category === 'MATERIAL' ? 'Add item line' : 'Add misc line'}
            bottom={16}
          />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}