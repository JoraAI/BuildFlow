/**
 * Inventory shell - Vendor bills (AP).
 *
 * Lists vendor bills for the default STORE project, creates new bills,
 * records payments, and exports the ledger to Tally.
 */
import React, { useState } from 'react';
import { View, Text, ScrollView, Modal, Pressable } from 'react-native';
import { Button, Input, Select } from '@/components/ui';
import { useAuthStore } from '@/stores/auth.store';
import { useViewport } from '@/hooks/useViewport';
import { ProjectBillsList } from '@/components/accounting/InvoiceBillLists';
import { downloadOutstandingXlsx, downloadTallyXml } from '@/services/report-download';
import { useCreateBill, type Bill } from '@/services/accounting.queries';
import { useVendors, type PartyRow } from '@/services/party.queries';
import { toast, BusyOverlay, useBusy } from '@/components/ui';
import { inventoryBillDetailHref } from '@/utils/navigation';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { ScanInvoiceModal } from '@/components/inventory/ScanInvoiceModal';
import { InventoryFilterBar } from '@/components/inventory/InventoryFilterBar';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
import { InventoryScrollChrome } from '@/components/inventory/InventoryScreenList';

const BILL_CATEGORIES = [
  { title: 'Material', value: 'MATERIAL' },
  { title: 'Labour', value: 'LABOUR' },
  { title: 'Equipment', value: 'EQUIPMENT' },
  { title: 'Subcontractor', value: 'SUBCONTRACTOR' },
  { title: 'Other', value: 'OTHER' },
];

const BILL_STATUS_TABS = [
  { value: 'ALL' as const, label: 'All' },
  { value: 'DRAFT' as const, label: 'Draft' },
  { value: 'PENDING' as const, label: 'Pending' },
  { value: 'APPROVED' as const, label: 'Approved' },
  { value: 'PAID' as const, label: 'Paid' },
  { value: 'REJECTED' as const, label: 'Rejected' },
];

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
              void downloadOutstandingXlsx('payable', {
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

function NewBillModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: {
    vendorId?: string;
    vendorName: string;
    billNumber: string;
    billDate: string;
    dueDate?: string;
    category: string;
    subtotal: number;
    gstAmount?: number;
  }) => Promise<void>;
}) {
  const { isPhone } = useViewport();
  const { data: vendors } = useVendors();
  const [vendorId, setVendorId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [billNumber, setBillNumber] = useState('');
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState('MATERIAL');
  const [subtotal, setSubtotal] = useState('');
  const [gstRate, setGstRate] = useState('18');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    if (!vendorName || !billNumber || !Number(subtotal)) {
      setError('Fill vendor, bill number and subtotal.');
      return;
    }
    setSaving(true);
    try {
      const gstAmount = (Number(subtotal) * Number(gstRate || 0)) / 100;
      await onSubmit({
        // INVENTORY_HORIZONTAL_PLATFORM (Phase 1.1): optional party-master link.
        ...(vendorId ? { vendorId } : {}),
        vendorName,
        billNumber,
        billDate,
        dueDate,
        category,
        subtotal: Number(subtotal),
        gstAmount: gstAmount > 0 ? gstAmount : undefined,
      });
      setVendorId('');
      setVendorName('');
      setBillNumber('');
      setSubtotal('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create bill');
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
          className={`bg-card w-full overflow-hidden ${
            isPhone ? 'rounded-t-2xl h-[96%]' : 'rounded-2xl max-w-lg max-h-[85%]'
          }`}
        >
          <View className="px-5 pt-4 pb-3 border-b border-border flex-row items-center justify-between shrink-0">
            <Text className="text-base font-bold text-text">New vendor bill</Text>
            <Pressable onPress={onClose} className="p-1">
              <Text className="text-muted text-xl">×</Text>
            </Pressable>
          </View>
          <ScrollView className="flex-1 p-5" keyboardShouldPersistTaps="handled">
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
                .map((x: PartyRow) => ({ title: x.name, subtitle: [x.phone, x.gstin].filter(Boolean).join(' · '), value: x.id }))}
              placeholder="Pick a saved vendor"
            />
            <Input label="Vendor name" value={vendorName} onChangeText={setVendorName} />
            <Input
              label="Bill number"
              value={billNumber}
              onChangeText={setBillNumber}
              autoCapitalize="characters"
            />
            <View className="flex-row gap-3">
              <View className="flex-1">
                <Input label="Bill date" value={billDate} onChangeText={setBillDate} />
              </View>
              <View className="flex-1">
                <Input label="Due date" value={dueDate} onChangeText={setDueDate} />
              </View>
            </View>
            <Select
              label="Category"
              value={category}
              onChange={(v) => v && setCategory(v)}
              options={BILL_CATEGORIES}
            />
            <View className="flex-row gap-3">
              <View className="flex-1">
                <Input
                  label="Subtotal (₹)"
                  value={subtotal}
                  onChangeText={setSubtotal}
                  keyboardType="numeric"
                />
              </View>
              <View className="flex-1">
                <Input label="GST %" value={gstRate} onChangeText={setGstRate} keyboardType="numeric" />
              </View>
            </View>
            {error ? <Text className="text-danger text-sm mt-2">{error}</Text> : null}
            <View className="h-4" />
            <Button label="Create bill" onPress={submit} loading={saving} fullWidth />
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
