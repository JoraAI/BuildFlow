/**
 * Inventory cash book + daily sales summary (all verticals).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Platform, View, Text, FlatList, Modal, Pressable, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Button,
  Card,
  DateField,
  EmptyState,
  Input,
  LoadingSkeleton,
  OverflowMenu,
  Select,
  toast,
  useBusy,
} from '@/components/ui';
import { useClearErrorOnChange } from '@/hooks/useClearErrorOnChange';
import { useViewport } from '@/hooks/useViewport';
import { inventoryPageListPadding } from '@/components/inventory/InventoryScreenList';
import { compareDateOnly, dateOnlyFromDate, parseDateOnlyToLocalDate, todayDateOnly } from '@/utils/date-field';
import {
  useCashBookCategories,
  useCashBookDay,
  useCreateCashBookCategory,
  useCreateCashBookEntry,
  useDailySalesSummary,
  useDeleteCashBookCategory,
  useDeleteCashBookEntry,
  useUpdateCashBookCategory,
  type CashBookCategory,
  type CashBookEntry,
} from '@/services/ice-cream.queries';

function shiftDate(dateOnly: string, days: number): string {
  const next = parseDateOnlyToLocalDate(dateOnly);
  next.setDate(next.getDate() + days);
  return dateOnlyFromDate(next);
}

async function confirmDelete(message: string): Promise<boolean> {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return window.confirm(message);
  }
  return new Promise((resolve) => {
    Alert.alert('Delete category', message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Delete', style: 'destructive', onPress: () => resolve(true) },
    ]);
  });
}

export function CashBookPanel({ leadingChrome }: { leadingChrome?: React.ReactNode } = {}) {
  const { isPhone } = useViewport();
  const { busy, run } = useBusy();
  const today = todayDateOnly();
  const [date, setDate] = useState(today);
  const [entryOpen, setEntryOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [direction, setDirection] = useState('');
  const [entryType, setEntryType] = useState('');
  const [category, setCategory] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const dayQ = useCashBookDay(date);
  const categoriesQ = useCashBookCategories();
  const summaryQ = useDailySalesSummary(date, summaryOpen);
  const createEntry = useCreateCashBookEntry();
  const deleteEntry = useDeleteCashBookEntry();

  const entries: CashBookEntry[] = dayQ.data?.entries ?? [];
  const categories = categoriesQ.data ?? [];
  const filtersActive = Boolean(query.trim() || direction || entryType || category || paymentMode);
  const advancedFiltersActive = Boolean(direction || entryType || category || paymentMode);
  const advancedFilterCount = [direction, entryType, category, paymentMode].filter(Boolean).length;
  const showAdvancedFilters = !isPhone || filtersOpen || advancedFiltersActive;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (direction && e.direction !== direction) return false;
      if (entryType && e.entryType !== entryType) return false;
      if (category && e.category !== category) return false;
      if (paymentMode && e.paymentMode !== paymentMode) return false;
      if (!q) return true;
      const hay = [
        e.description,
        e.reference ?? '',
        e.entryType,
        e.categoryName ?? e.category ?? '',
        e.paymentMode,
        e.recordedByName ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [entries, query, direction, entryType, category, paymentMode]);

  const typeOptions = useMemo(() => {
    const types = Array.from(new Set(entries.map((e) => e.entryType))).sort();
    return [
      { title: 'All types', value: '' },
      ...types.map((t) => ({ title: t.replace(/_/g, ' '), value: t })),
    ];
  }, [entries]);

  const categoryOptions = useMemo(
    () => [
      { title: 'All categories', value: '' },
      ...categories.map((c: CashBookCategory) => ({ title: c.name, value: c.slug })),
    ],
    [categories],
  );

  const clearFilters = useCallback(() => {
    setQuery('');
    setDirection('');
    setEntryType('');
    setCategory('');
    setPaymentMode('');
    setFiltersOpen(false);
  }, []);

  const header = useMemo(
    () => (
      <View className={`${isPhone ? 'gap-2' : 'gap-3'} mb-3`}>
        {leadingChrome ? <View className="-mx-4">{leadingChrome}</View> : null}
        <View className={isPhone ? 'gap-2' : 'flex-row flex-wrap items-end gap-2 w-full'}>
          <View className={isPhone ? 'w-full' : 'flex-1 min-w-[260px]'}>
            <View className="flex-row items-end gap-1">
              <Pressable
                onPress={() => setDate((d) => shiftDate(d, -1))}
                accessibilityLabel="Previous day"
                hitSlop={6}
                className="w-11 h-[46px] rounded-lg border border-border bg-card items-center justify-center active:bg-surface"
              >
                <Ionicons name="chevron-back" size={20} color="#1E3A5F" />
              </Pressable>
              <View className="flex-1 min-w-0">
                <DateField
                  label={isPhone ? undefined : 'Date'}
                  value={date}
                  onChange={setDate}
                  maximumDate={today}
                  compact
                  fullWidth
                />
              </View>
              <Pressable
                onPress={() => setDate((d) => shiftDate(d, 1))}
                disabled={compareDateOnly(date, today) >= 0}
                accessibilityLabel="Next day"
                hitSlop={6}
                className={`w-11 h-[46px] rounded-lg border border-border bg-card items-center justify-center ${
                  compareDateOnly(date, today) >= 0 ? 'opacity-40' : 'active:bg-surface'
                }`}
              >
                <Ionicons name="chevron-forward" size={20} color="#1E3A5F" />
              </Pressable>
            </View>
          </View>
          {isPhone ? (
            <View className="flex-row items-center gap-2">
              <Button
                label="Add entry"
                size="sm"
                variant="accent"
                className="flex-1"
                onPress={() => setEntryOpen(true)}
              />
              <OverflowMenu
                trigger="outline"
                title="Cash book"
                accessibilityLabel="More cash book actions"
                items={[
                  ...(compareDateOnly(date, today) !== 0
                    ? [
                        {
                          key: 'today',
                          label: 'Jump to today',
                          icon: 'today-outline' as const,
                          onPress: () => setDate(today),
                        },
                      ]
                    : []),
                  {
                    key: 'categories',
                    label: 'Expense categories',
                    icon: 'pricetags-outline',
                    onPress: () => setCategoriesOpen(true),
                  },
                  {
                    key: 'summary',
                    label: 'Daily sales summary',
                    icon: 'stats-chart-outline',
                    onPress: () => setSummaryOpen(true),
                  },
                ]}
              />
            </View>
          ) : (
            <View className="flex-row flex-wrap gap-2">
              {compareDateOnly(date, today) !== 0 ? (
                <Button label="Today" size="sm" variant="ghost" onPress={() => setDate(today)} />
              ) : null}
              <Button label="Add entry" size="sm" variant="accent" onPress={() => setEntryOpen(true)} />
              <Button label="Categories" size="sm" variant="secondary" onPress={() => setCategoriesOpen(true)} />
              <Button label="Daily summary" size="sm" variant="secondary" onPress={() => setSummaryOpen(true)} />
            </View>
          )}
        </View>
        <View className={isPhone ? 'flex-row gap-1.5 w-full' : 'flex-row gap-2 w-full'}>
          <Stat label="Opening" value={dayQ.data?.opening} compact={isPhone} className="flex-1" />
          <Stat label="In" value={dayQ.data?.inTotal} compact={isPhone} className="flex-1" />
          <Stat label="Out" value={dayQ.data?.outTotal} compact={isPhone} className="flex-1" />
          <Stat label="Closing" value={dayQ.data?.closing} compact={isPhone} className="flex-1" />
        </View>
        <Input
          label={isPhone ? '' : 'Search'}
          value={query}
          onChangeText={setQuery}
          placeholder="Search description, person, category…"
          compact
          fullWidth
        />
        {isPhone ? (
          <Pressable
            onPress={() => setFiltersOpen((o) => !o)}
            accessibilityRole="button"
            className="flex-row items-center justify-between rounded-lg border border-border bg-card px-3 py-2.5 active:bg-surface"
          >
            <View className="flex-row items-center gap-2">
              <Ionicons name="options-outline" size={18} color="#1E3A5F" />
              <Text className="text-sm font-semibold text-text">
                {showAdvancedFilters ? 'Hide filters' : 'More filters'}
              </Text>
              {advancedFilterCount > 0 ? (
                <View className="bg-primary/15 rounded-full px-2 py-0.5">
                  <Text className="text-[10px] font-bold text-primary">{advancedFilterCount}</Text>
                </View>
              ) : null}
            </View>
            <Ionicons name={showAdvancedFilters ? 'chevron-up' : 'chevron-down'} size={18} color="#64748B" />
          </Pressable>
        ) : null}
        {showAdvancedFilters ? (
          <View
            className={
              isPhone ? 'flex-row flex-wrap gap-2' : 'flex-row flex-wrap items-end gap-2 w-full'
            }
          >
            <View className={isPhone ? 'w-[48%] grow' : 'flex-1 min-w-[120px]'}>
              <Select
                label={isPhone ? undefined : 'Direction'}
                placeholder="Direction"
                value={direction}
                onChange={(v) => setDirection(v ?? '')}
                compact
                options={[
                  { title: 'All directions', value: '' },
                  { title: 'Money in', value: 'IN' },
                  { title: 'Money out', value: 'OUT' },
                ]}
              />
            </View>
            <View className={isPhone ? 'w-[48%] grow' : 'flex-1 min-w-[130px]'}>
              <Select
                label={isPhone ? undefined : 'Type'}
                placeholder="Type"
                value={entryType}
                onChange={(v) => setEntryType(v ?? '')}
                compact
                options={typeOptions}
              />
            </View>
            <View className={isPhone ? 'w-[48%] grow' : 'flex-1 min-w-[130px]'}>
              <Select
                label={isPhone ? undefined : 'Category'}
                placeholder="Category"
                value={category}
                onChange={(v) => setCategory(v ?? '')}
                compact
                options={categoryOptions}
              />
            </View>
            <View className={isPhone ? 'w-[48%] grow' : 'flex-1 min-w-[110px]'}>
              <Select
                label={isPhone ? undefined : 'Mode'}
                placeholder="Payment mode"
                value={paymentMode}
                onChange={(v) => setPaymentMode(v ?? '')}
                compact
                options={[
                  { title: 'All modes', value: '' },
                  { title: 'Cash', value: 'CASH' },
                  { title: 'UPI', value: 'UPI' },
                  { title: 'Bank', value: 'BANK' },
                  { title: 'Other', value: 'OTHER' },
                ]}
              />
            </View>
          </View>
        ) : null}
        {filtersActive ? (
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-xs text-muted flex-1" numberOfLines={1}>
              {filtered.length} of {entries.length} entries
            </Text>
            <Button label="Clear" size="sm" variant="ghost" onPress={clearFilters} />
          </View>
        ) : null}
      </View>
    ),
    [
      date,
      today,
      dayQ.data,
      isPhone,
      query,
      direction,
      entryType,
      category,
      paymentMode,
      typeOptions,
      categoryOptions,
      filtersActive,
      advancedFilterCount,
      showAdvancedFilters,
      filtered.length,
      entries.length,
      leadingChrome,
      clearFilters,
    ],
  );

  return (
    <View className="flex-1 min-h-0 w-full px-4">
      {dayQ.isLoading ? (
        <View className="gap-2 mt-2">
          {leadingChrome ? <View className="-mx-4">{leadingChrome}</View> : null}
          {[1, 2, 3].map((i) => (
            <LoadingSkeleton key={i} className="h-14 rounded-xl" />
          ))}
        </View>
      ) : (
        <FlatList
          className="flex-1"
          data={filtered}
          keyExtractor={(e) => e.id}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          ListHeaderComponent={header}
          ListEmptyComponent={
            <EmptyState
              title={filtersActive ? 'No matching entries' : 'No cash entries'}
              description={
                filtersActive
                  ? 'Try a different search or clear filters.'
                  : 'Add opening, expense, or bank deposit (cash out) for this day.'
              }
            />
          }
          contentContainerStyle={{ paddingBottom: inventoryPageListPadding(), flexGrow: 1 }}
          renderItem={({ item }) => (
            <Card className={`mb-2 ${isPhone ? 'p-2.5' : 'p-3'}`}>
              <View className="flex-row justify-between gap-2">
                <View className="flex-1 min-w-0">
                  <Text className="text-sm font-semibold text-text" numberOfLines={isPhone ? 1 : 2}>
                    {item.description}
                  </Text>
                  <Text className="text-[11px] text-muted mt-0.5" numberOfLines={1}>
                    {item.entryType.replace(/_/g, ' ')}
                    {item.categoryName || item.category
                      ? ` · ${item.categoryName ?? String(item.category).replace(/_/g, ' ')}`
                      : ''}
                    {' · '}
                    {item.paymentMode} · {item.direction}
                    {isPhone ? '' : ` · ${item.recordedByName ?? 'Team member'}`}
                  </Text>
                  {!isPhone ? (
                    <Text className="text-[11px] text-muted mt-0.5">
                      By {item.recordedByName ?? 'Team member'}
                    </Text>
                  ) : null}
                </View>
                <View className="items-end">
                  <Text
                    className={`text-sm font-bold ${item.direction === 'IN' ? 'text-success' : 'text-danger'}`}
                  >
                    {item.direction === 'IN' ? '+' : '-'}₹{item.amount.toFixed(2)}
                  </Text>
                  {item.entryType !== 'SALE_COLLECTION' && item.entryType !== 'VENDOR_PAYMENT' ? (
                    <Button
                      label="Delete"
                      size="sm"
                      variant="secondary"
                      className="mt-1"
                      onPress={() =>
                        void run(async () => {
                          try {
                            await deleteEntry.mutateAsync(item.id);
                            toast.success('Entry deleted');
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : 'Could not delete');
                          }
                        })
                      }
                    />
                  ) : null}
                </View>
              </View>
            </Card>
          )}
        />
      )}

      <CashEntryModal
        open={entryOpen}
        date={date}
        busy={busy}
        categories={categories}
        onClose={() => setEntryOpen(false)}
        onSave={async (body) => {
          await createEntry.mutateAsync(body);
          toast.success('Entry saved');
          setEntryOpen(false);
        }}
      />

      <CategoriesModal open={categoriesOpen} onClose={() => setCategoriesOpen(false)} />

      <Modal visible={summaryOpen} transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={() => setSummaryOpen(false)}>
        <Pressable
          className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
          onPress={() => setSummaryOpen(false)}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            className={`bg-card w-full ${isPhone ? 'rounded-t-2xl max-h-[92%] p-4' : 'rounded-2xl max-w-lg max-h-[85%] p-4'}`}
          >
            <Text className="text-lg font-bold text-text mb-2">Daily sale summary · {date}</Text>
            {summaryQ.isLoading ? (
              <LoadingSkeleton className="h-40 rounded-xl" />
            ) : summaryQ.data ? (
              <ScrollView>
                <Text className="text-sm font-semibold text-text mb-1">Sales</Text>
                <Text className="text-xs text-muted mb-2">
                  {summaryQ.data.sales.invoiceCount} invoices · Gross ₹{summaryQ.data.sales.gross.toFixed(2)} ·
                  Discount ₹{summaryQ.data.sales.discount.toFixed(2)} · GST ₹{summaryQ.data.sales.gst.toFixed(2)} ·
                  Net ₹{summaryQ.data.sales.net.toFixed(2)}
                </Text>
                <Text className="text-xs text-muted mb-3">
                  Collected ₹{summaryQ.data.sales.collected.toFixed(2)} · Outstanding ₹
                  {summaryQ.data.sales.outstanding.toFixed(2)}
                </Text>
                <Text className="text-sm font-semibold text-text mb-1">Cash</Text>
                <Text className="text-xs text-muted mb-1">
                  Opening ₹{summaryQ.data.cash.opening.toFixed(2)} · Closing ₹{summaryQ.data.cash.closing.toFixed(2)}
                </Text>
                <Text className="text-xs text-muted mb-1">
                  Collections — Cash ₹{summaryQ.data.cash.collectionsByMode.CASH.toFixed(2)} · UPI ₹
                  {summaryQ.data.cash.collectionsByMode.UPI.toFixed(2)} · Bank ₹
                  {summaryQ.data.cash.collectionsByMode.BANK.toFixed(2)}
                </Text>
                <Text className="text-xs text-muted mb-4">
                  Expenses ₹{summaryQ.data.cash.expenses.toFixed(2)} · Deposits ₹
                  {summaryQ.data.cash.deposits.toFixed(2)}
                </Text>
                <Button label="Close" variant="secondary" onPress={() => setSummaryOpen(false)} />
              </ScrollView>
            ) : (
              <Text className="text-sm text-muted">Could not load summary.</Text>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function ModalErrorBanner({ message }: { message: string }) {
  if (!message) return null;
  return (
    <View className="mb-3 px-3 py-2 rounded-lg bg-danger/10 border border-danger/30">
      <Text className="text-sm text-danger">{message}</Text>
    </View>
  );
}

function Stat({
  label,
  value,
  className,
  compact,
}: {
  label: string;
  value?: number;
  className?: string;
  compact?: boolean;
}) {
  return (
    <View
      className={`bg-card border border-border rounded-xl min-w-0 ${
        compact ? 'px-2 py-1.5' : 'px-3 py-2 min-w-[72px]'
      } ${className ?? ''}`}
    >
      <Text className={`uppercase text-muted font-bold ${compact ? 'text-[9px]' : 'text-[10px]'}`}>
        {label}
      </Text>
      <Text className={`font-semibold text-text ${compact ? 'text-xs' : 'text-sm'}`} numberOfLines={1}>
        ₹{(value ?? 0).toFixed(2)}
      </Text>
    </View>
  );
}

function CategoriesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { isPhone } = useViewport();
  const { busy, run } = useBusy();
  const categoriesQ = useCashBookCategories();
  const createCat = useCreateCashBookCategory();
  const updateCat = useUpdateCashBookCategory();
  const deleteCat = useDeleteCashBookCategory();
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [error, setError] = useState('');

  const rows = categoriesQ.data ?? [];

  useClearErrorOnChange(error, () => setError(''), [name, editName, editingId]);

  useEffect(() => {
    if (open) return;
    setName('');
    setEditingId(null);
    setEditName('');
    setError('');
  }, [open]);

  return (
    <Modal visible={open} transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={onClose}>
      <Pressable
        className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
        onPress={onClose}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className={`bg-card w-full ${isPhone ? 'rounded-t-2xl max-h-[92%] p-4' : 'rounded-2xl max-w-lg max-h-[85%] p-4'}`}
        >
          <Text className="text-lg font-bold text-text mb-1">Expense categories</Text>
          <Text className="text-xs text-muted mb-3">
            Add shop-specific labels. Hidden categories stay on older entries.
          </Text>
          <ModalErrorBanner message={error} />
          <View className="flex-row items-end gap-2 mb-3">
            <View className="flex-1 min-w-0">
              <Input
                label="New category"
                value={name}
                onChangeText={setName}
                placeholder="e.g. Shop rent"
                compact
                fullWidth
              />
            </View>
            <Button
              label="Add"
              size="sm"
              variant="accent"
              loading={busy}
              onPress={() =>
                void run(async () => {
                  setError('');
                  if (!name.trim()) {
                    setError('Enter a category name');
                    return;
                  }
                  try {
                    await createCat.mutateAsync({ name: name.trim() });
                    toast.success('Category added');
                    onClose();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : 'Could not add');
                  }
                })
              }
            />
          </View>
          <ScrollView className={isPhone ? 'max-h-[60%]' : 'max-h-96'}>
            {categoriesQ.isLoading ? (
              <LoadingSkeleton className="h-20 rounded-xl" />
            ) : rows.length === 0 ? (
              <Text className="text-sm text-muted">No categories yet.</Text>
            ) : (
              rows.map((c: CashBookCategory) => (
                <View key={c.id} className="border border-border rounded-xl p-3 mb-2">
                  {editingId === c.id ? (
                    <>
                      <Input label="Name" value={editName} onChangeText={setEditName} />
                      <View className="flex-row gap-2 mt-2">
                        <Button
                          label="Save"
                          size="sm"
                          variant="accent"
                          className="flex-1"
                          onPress={() =>
                            void run(async () => {
                              setError('');
                              if (!editName.trim()) {
                                setError('Enter a category name');
                                return;
                              }
                              try {
                                await updateCat.mutateAsync({ id: c.id, name: editName.trim() });
                                toast.success('Category updated');
                                onClose();
                              } catch (e) {
                                setError(e instanceof Error ? e.message : 'Could not update');
                              }
                            })
                          }
                        />
                        <Button
                          label="Cancel"
                          size="sm"
                          variant="secondary"
                          className="flex-1"
                          onPress={() => setEditingId(null)}
                        />
                      </View>
                    </>
                  ) : (
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="flex-1 min-w-0">
                        <Text className="text-sm font-semibold text-text">{c.name}</Text>
                        <Text className="text-[11px] text-muted">{c.isPreset ? 'Preset' : 'Custom'}</Text>
                      </View>
                      <View className="flex-row gap-1">
                        <Button
                          label="Edit"
                          size="sm"
                          variant="ghost"
                          onPress={() => {
                            setEditingId(c.id);
                            setEditName(c.name);
                          }}
                        />
                        <Button
                          label="Delete"
                          size="sm"
                          variant="ghost"
                          onPress={() =>
                            void run(async () => {
                              setError('');
                              const ok = await confirmDelete(
                                `Remove “${c.name}”? Entries that already use it will keep the old label.`,
                              );
                              if (!ok) return;
                              try {
                                const result = await deleteCat.mutateAsync(c.id);
                                toast.success(
                                  result.archived
                                    ? 'Category hidden (still used on older entries)'
                                    : 'Category deleted',
                                );
                                onClose();
                              } catch (e) {
                                setError(e instanceof Error ? e.message : 'Could not delete');
                              }
                            })
                          }
                        />
                      </View>
                    </View>
                  )}
                </View>
              ))
            )}
          </ScrollView>
          <Button label="Done" variant="secondary" className="mt-3" onPress={onClose} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function CashEntryModal({
  open,
  date,
  busy,
  categories,
  onClose,
  onSave,
}: {
  open: boolean;
  date: string;
  busy: boolean;
  categories: CashBookCategory[];
  onClose: () => void;
  onSave: (body: {
    entryDate: string;
    direction: 'IN' | 'OUT';
    entryType: 'OPENING' | 'EXPENSE' | 'DEPOSIT' | 'ADJUSTMENT';
    paymentMode: 'CASH' | 'UPI' | 'BANK' | 'OTHER';
    amount: number;
    description: string;
    reference?: string;
    category?: string;
  }) => Promise<void>;
}) {
  const { isPhone } = useViewport();
  const [entryType, setEntryType] = useState<'OPENING' | 'EXPENSE' | 'DEPOSIT' | 'ADJUSTMENT'>('EXPENSE');
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'UPI' | 'BANK' | 'OTHER'>('CASH');
  const [category, setCategory] = useState<string>('MISC');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');

  const categoryOptions = categories.map((c) => ({ title: c.name, value: c.slug }));

  useClearErrorOnChange(error, () => setError(''), [
    entryType,
    paymentMode,
    category,
    amount,
    description,
    reference,
  ]);

  useEffect(() => {
    if (!open) return;
    setError('');
  }, [open]);

  useEffect(() => {
    if (!categories.length) return;
    if (!categories.some((c) => c.slug === category)) {
      setCategory(categories.find((c) => c.slug === 'MISC')?.slug ?? categories[0].slug);
    }
  }, [categories, category]);

  useEffect(() => {
    if (entryType === 'DEPOSIT') setPaymentMode('CASH');
  }, [entryType]);

  const direction: 'IN' | 'OUT' =
    entryType === 'EXPENSE' || entryType === 'DEPOSIT' ? 'OUT' : entryType === 'OPENING' ? 'IN' : 'IN';

  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError('');
    if (!Number(amount) || !description.trim()) {
      setError('Amount and description are required.');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        entryDate: date,
        direction: entryType === 'ADJUSTMENT' ? 'OUT' : direction,
        entryType,
        paymentMode: entryType === 'DEPOSIT' ? 'CASH' : paymentMode,
        amount: Number(amount),
        description: description.trim(),
        reference: reference.trim() || undefined,
        category: entryType === 'EXPENSE' ? category : undefined,
      });
      setAmount('');
      setDescription('');
      setReference('');
      setCategory(categories.find((c) => c.slug === 'MISC')?.slug ?? category);
      setEntryType('EXPENSE');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={open} transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={onClose}>
      <Pressable
        className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
        onPress={onClose}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className={`bg-card w-full ${isPhone ? 'rounded-t-2xl max-h-[92%] p-4' : 'rounded-2xl max-w-lg p-4'}`}
        >
          <Text className="text-lg font-bold text-text mb-2">Cash book entry</Text>
          <ModalErrorBanner message={error} />
          <ScrollView keyboardShouldPersistTaps="handled">
            <Select
              label="Type"
              value={entryType}
              onChange={(v) => v && setEntryType(v as typeof entryType)}
              options={[
                { title: 'Expense', value: 'EXPENSE' },
                { title: 'Bank deposit (cash out)', value: 'DEPOSIT' },
                { title: 'Opening', value: 'OPENING' },
                { title: 'Adjustment', value: 'ADJUSTMENT' },
              ]}
            />
            {entryType === 'DEPOSIT' ? (
              <Text className="text-xs text-muted mb-2 -mt-1">
                Cash removed from the drawer and deposited in the bank.
              </Text>
            ) : null}
            {entryType !== 'DEPOSIT' ? (
              <Select
                label="Payment mode"
                value={paymentMode}
                onChange={(v) => v && setPaymentMode(v as typeof paymentMode)}
                options={[
                  { title: 'Cash', value: 'CASH' },
                  { title: 'UPI', value: 'UPI' },
                  { title: 'Bank', value: 'BANK' },
                  { title: 'Other', value: 'OTHER' },
                ]}
              />
            ) : null}
            {entryType === 'EXPENSE' ? (
              <Select
                label="Expense category"
                value={category}
                onChange={(v) => v && setCategory(v)}
                options={
                  categoryOptions.length
                    ? categoryOptions
                    : [{ title: 'Other', value: 'OTHER' }]
                }
              />
            ) : null}
            <Input label="Amount ₹" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
            <Input
              label="Description"
              value={description}
              onChangeText={setDescription}
              placeholder={
                entryType === 'DEPOSIT' ? 'e.g. HDFC branch drop, evening banking' : undefined
              }
            />
            <Input label="Reference (optional)" value={reference} onChangeText={setReference} />
            <View className="flex-row gap-2 mt-4 mb-4">
              <Button
                label="Cancel"
                variant="secondary"
                className="flex-1"
                onPress={onClose}
                disabled={busy || saving}
              />
              <Button
                label="Save"
                variant="accent"
                className="flex-1"
                loading={busy || saving}
                onPress={submit}
              />
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
