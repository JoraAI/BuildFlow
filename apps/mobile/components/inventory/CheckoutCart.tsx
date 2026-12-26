/**
 * BuildFlow - POS-style counter checkout cart
 * (INVENTORY_KIRANA_RETAIL_WHOLESALE Phase 11.3, K7–K8).
 *
 * Evolves the walk-in multi-item stock issue into a cart surface on the SAME
 * `issueStockManual` API:
 *   - Desktop/tablet: searchable catalog list LEFT + persistent cart RIGHT
 *     (qty, price, GST, line/subtotal/tax/grand total, low-stock warnings).
 *   - Phone (M7 / 11.8): Browse | Cart (N) - full-height catalog vs compact cart + sticky Charge.
 *   - Barcode while checkout is open adds / increments the cart line (reused
 *     BarcodeScannerOverlay + direct barcode lookup). The Stock-home "Find"
 *     input keeps navigating only when the checkout is CLOSED.
 *   - FEFO: the server allocates lots (11.2); this UI only warns (low stock,
 *     over-quantity, batch note) and surfaces the allocations returned in the
 *     issue response. It NEVER chooses lot quantities.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  ScrollView,
  Platform,
  TextInput,
  KeyboardAvoidingView,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Input, Select, Badge, toast } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { useKeyboardOpen } from '@/hooks/useKeyboardOpen';
import { BarcodeScannerOverlay } from '@/components/inventory/BarcodeScannerOverlay';
import { SegmentedTrack } from '@/components/inventory/SegmentedTabs';
import { GstTaxModeToggle } from '@/components/inventory/GstTaxModeToggle';
import { useCustomers, type PartyRow } from '@/services/party.queries';
import { useEffectiveRates } from '@/services/inventory-gtm.queries';
import { useCommittedQuantities } from '@/services/sales.queries';
import { DateField } from '@/components/ui/DateField';
import { todayDateOnly } from '@/utils/date-field';
import { useCompany } from '@/services/settings.queries';
import { useMaterialsInfinite, MATERIALS_PAGE_SIZE, type Resource } from '@/services/estimate.queries';
import { useInventoryServerSearch } from '@/hooks/useInventoryServerSearch';
import { matchesInventoryResourceSearch } from '@/utils/inventory-filters';
import { useResourcePickCache } from '@/components/inventory/ResourcePickerSelect';
import { mrpCapForUnit, resolveSellRate, toBaseQty } from '@buildflow/shared';
import { apiFetch } from '@/lib/api-client';
import type { BarcodeItem } from '@/services/warehouse.queries';
import type { StockSummaryRow } from '@/services/expansion.queries';

type CartLine = { key: string; resourceId: string; quantity: string; unit: string; unitPrice: string };

// INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.7.6): compact numeric cell for
// table rows - no labeled Input (tall rows) inside a table.
function CellInput({
  value,
  onChangeText,
  keyboardType = 'decimal-pad',
  accessibilityLabel,
  placeholder,
}: {
  value: string;
  onChangeText: (t: string) => void;
  keyboardType?: 'decimal-pad' | 'numeric';
  accessibilityLabel?: string;
  placeholder?: string;
}) {
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      keyboardType={keyboardType}
      accessibilityLabel={accessibilityLabel}
      placeholder={placeholder ?? '0'}
      placeholderTextColor="#94A3B8"
      className="w-full rounded-md border border-border bg-card px-2 py-1.5 text-sm text-text text-center"
    />
  );
}

export interface CheckoutSubmitInput {
  lines: Array<{ resourceId: string; quantity: number; unit?: string; unitPrice?: number }>;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  notes?: string;
  allowExpired?: boolean;
  taxMode?: 'GST' | 'NON_GST';
  cgstRate?: number | null;
  sgstRate?: number | null;
  /** Set when "Delivery will be later" is checked: schedule instead of issuing stock now. */
  delivery?: {
    /** YYYY-MM-DD, today or later. */
    date: string;
    advanceAmount?: number;
    advanceMethod?: 'CASH' | 'UPI' | 'BANK';
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function syntheticStockRow(r: Resource, balance = 0): StockSummaryRow {
  return {
    resourceId: r.id,
    name: r.name,
    unit: r.unit,
    catalogRate: Number(r.rate) || 0,
    mrp: r.mrp == null ? null : Number(r.mrp),
    costPrice: r.costPrice == null ? null : Number(r.costPrice),
    sku: r.sku ?? null,
    itemCode: r.itemCode ?? null,
    barcode: r.barcode ?? null,
    reorderPoint: r.reorderPoint == null ? 0 : Number(r.reorderPoint),
    received: 0,
    issued: 0,
    balance,
    gstRate: Number(r.gstRate) || 0,
    trackingMode: r.trackingMode ?? 'NONE',
  };
}

function syntheticFromBarcode(item: BarcodeItem, balance = 0): StockSummaryRow {
  return {
    resourceId: item.id,
    name: item.name,
    unit: item.unit,
    catalogRate: Number(item.rate) || 0,
    mrp: null,
    costPrice: null,
    sku: item.sku,
    itemCode: item.itemCode,
    barcode: item.barcode,
    reorderPoint: 0,
    received: 0,
    issued: 0,
    balance,
    gstRate: Number(item.gstRate) || 0,
    trackingMode: 'NONE',
  };
}

export function CheckoutCart({
  open,
  submitting,
  rows,
  itemLabel,
  initialResourceId,
  onClose,
  onSubmit,
  submitMode = 'issue',
}: {
  open: boolean;
  submitting: boolean;
  rows: StockSummaryRow[];
  itemLabel: string;
  /** Set when the cart is opened from a stock row, so it starts with that item. */
  initialResourceId?: string | null;
  onClose: () => void;
  onSubmit: (input: CheckoutSubmitInput) => Promise<void>;
  /** Enterprise IM queues mailroom dispatch instead of issuing stock immediately. */
  submitMode?: 'issue' | 'mailroom';
}) {
  const { isPhone } = useViewport();
  const insets = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const { data: customers } = useCustomers();
  const { data: company } = useCompany();
  const { remember, get: pickedResource } = useResourcePickCache();
  const multiUnitOn = Boolean(company?.multiUnitEnabled);
  const [extraBrowseRows, setExtraBrowseRows] = useState<Map<string, StockSummaryRow>>(() => new Map());
  const [lines, setLines] = useState<CartLine[]>([]);
  const [search, setSearch] = useState('');
  const { apiSearchQuery, debouncedQuery, isSearchReloading } = useInventoryServerSearch(search);
  const {
    data: materialsInfinite,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useMaterialsInfinite({
    search: apiSearchQuery,
    limit: MATERIALS_PAGE_SIZE,
    enabled: open && !isSearchReloading,
    type: 'MATERIAL',
  });
  const stockByResourceId = useMemo(() => new Map(rows.map((r) => [r.resourceId, r])), [rows]);
  const catalogMaterialsRaw = useMemo(() => {
    if (isSearchReloading) return [];
    return materialsInfinite?.pages.flatMap((p) => p.data) ?? [];
  }, [materialsInfinite, isSearchReloading]);
  const catalogMaterials = useMemo(() => {
    const q = apiSearchQuery || debouncedQuery;
    if (!q) return catalogMaterialsRaw;
    return catalogMaterialsRaw.filter((r: Resource) => matchesInventoryResourceSearch(r, q));
  }, [catalogMaterialsRaw, apiSearchQuery, debouncedQuery]);
  const catalogMaterialById = useMemo(() => {
    const map = new Map<string, Resource>();
    for (const r of catalogMaterials) map.set(r.id, r);
    return map;
  }, [catalogMaterials]);
  const loadMoreCatalog = useCallback(() => {
    if (isSearchReloading) return;
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, isSearchReloading]);
  const onCatalogScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
      if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 160) {
        loadMoreCatalog();
      }
    },
    [loadMoreCatalog],
  );
  const rowFor = (resourceId: string) =>
    rows.find((r) => r.resourceId === resourceId) ?? extraBrowseRows.get(resourceId);
  const catalogFor = (resourceId: string) => pickedResource(resourceId);
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.8 / UX polish M7.1): phone POS
  // uses two modes - Browse (full-height catalog) | Cart (lines + Charge).
  const [mode, setMode] = useState<'browse' | 'cart'>('browse');
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.7.6): customer block stays
  // collapsed behind "Add customer" until the shopkeeper needs it.
  const [customerOpen, setCustomerOpen] = useState(false);
  const [customerId, setCustomerId] = useState('');
  // ICE_CREAM / B2B: role SKU + price-list rates for the selected party.
  const { data: effectiveRates } = useEffectiveRates(customerId || undefined);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [allowExpired, setAllowExpired] = useState(false);
  const [taxMode, setTaxMode] = useState<'GST' | 'NON_GST'>('GST');
  const [scannerOpen, setScannerOpen] = useState(false);
  // Scheduled delivery ("sell now, deliver later"): stock stays until delivery day.
  const [deliverLater, setDeliverLater] = useState(false);
  const [deliveryDate, setDeliveryDate] = useState(todayDateOnly());
  const [advance, setAdvance] = useState('');
  const [advanceMethod, setAdvanceMethod] = useState<'CASH' | 'UPI' | 'BANK'>('CASH');
  const skipStockGate = deliverLater || submitMode === 'mailroom';
  const { data: committedData } = useCommittedQuantities(open && deliverLater);
  const [error, setError] = useState<string | null>(null);
  const hasCompanyGstin = Boolean(company?.gstin?.trim());
  const taxModeLocked = !hasCompanyGstin;

  const selectedParty = (customers ?? []).find((c: PartyRow) => c.id === customerId);
  // Walk-in / no party → retailer (CUSTOMER) prices; distributors opt in via party role.
  const buyerRole =
    selectedParty?.buyerRole === 'DISTRIBUTOR' ? ('DISTRIBUTOR' as const) : ('CUSTOMER' as const);

  const unitOptionsFor = (resourceId: string) => {
    const r = catalogFor(resourceId);
    const row = rowFor(resourceId);
    if (!r) return row?.unit ? [{ title: row.unit, value: row.unit }] : [];
    const units = r.units ?? [];
    if (multiUnitOn && units.length > 0) {
      return units.map((u) => ({
        title:
          u.isBase || Number(u.conversionToBase) === 1
            ? `${u.unitName} (base)`
            : `${u.unitName} (= ${u.conversionToBase} ${r.unit})`,
        value: u.unitName,
      }));
    }
    return [{ title: r.unit, value: r.unit }];
  };
  const factorFor = (resourceId: string, unitName: string) => {
    const r = catalogFor(resourceId);
    if (!r) return 1;
    const u = (r.units ?? []).find((x) => x.unitName === unitName);
    return u ? Number(u.conversionToBase) || 1 : 1;
  };
  const priceForResource = (resourceId: string, unitName?: string): string => {
    const override = effectiveRates?.[resourceId];
    const r = catalogFor(resourceId);
    const row = rowFor(resourceId);
    const unit = unitName || r?.unit || row?.unit || '';
    if (!r) {
      if (override != null && override > 0) return String(override);
      if (row?.catalogRate != null && Number(row.catalogRate) > 0) return String(row.catalogRate);
      return '';
    }
    const n = resolveSellRate({
      resource: {
        unit: r.unit,
        rate: Number(r.rate) || 0,
        distributorRate: r.distributorRate == null ? null : Number(r.distributorRate),
        customerRate: r.customerRate == null ? null : Number(r.customerRate),
        units: r.units ?? undefined,
      },
      unitName: unit,
      buyerRole,
      priceListOverride: override != null && override > 0 ? override : null,
    });
    return n > 0 ? String(n) : '';
  };

  useEffect(() => {
    if (!open) return;
    const seed = initialResourceId ? rows.find((r) => r.resourceId === initialResourceId) : undefined;
    const unit = seed?.unit || catalogFor(seed?.resourceId ?? '')?.unit || '';
    setLines(
      seed && Number(seed.balance) > 0
        ? [
            {
              key: `cart-${Date.now()}-seed`,
              resourceId: seed.resourceId,
              quantity: '1',
              unit,
              unitPrice: priceForResource(seed.resourceId, unit),
            },
          ]
        : [],
    );
    // 11.8/M7.1: opened from a stock row → land on Cart (line already seeded);
    // otherwise start on Browse so the cashier can pick items fast.
    setMode(seed && Number(seed.balance) > 0 ? 'cart' : 'browse');
    setSearch('');
    setExtraBrowseRows(new Map());
    setCustomerId('');
    setCustomerName('');
    setCustomerPhone('');
    setCustomerAddress('');
    setNotes('');
    setAllowExpired(false);
    setTaxMode(hasCompanyGstin ? 'GST' : 'NON_GST');
    setDeliverLater(false);
    setDeliveryDate(todayDateOnly());
    setAdvance('');
    setAdvanceMethod('CASH');
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialResourceId, hasCompanyGstin]);

  // Re-tag cart line prices when the party / role / unit rates change.
  useEffect(() => {
    if (!open) return;
    setLines((prev) =>
      prev.map((l) => {
        if (!l.resourceId) return l;
        const unit = l.unit || catalogFor(l.resourceId)?.unit || rowFor(l.resourceId)?.unit || '';
        return { ...l, unit, unitPrice: priceForResource(l.resourceId, unit) };
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId, effectiveRates, buyerRole]);

  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.1): explicit Esc close on web
  // (backdrop dismiss stays disabled while submitting).
  useEffect(() => {
    if (!open || Platform.OS !== 'web' || submitting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  // Item master pages (50 per API call); merge on-hand from stock summary. Immediate
  // sales hide zero-balance rows; scheduled delivery may add out-of-stock SKUs.
  const catalog = useMemo(() => {
    if (isSearchReloading) return [];
    const out = catalogMaterials.map((r: Resource) => {
      const fromStock = stockByResourceId.get(r.id);
      if (fromStock) return fromStock;
      return extraBrowseRows.get(r.id) ?? syntheticStockRow(r, 0);
    });
    if (skipStockGate) return out;
    return out.filter((r) => Number(r.balance) > 0);
  }, [catalogMaterials, stockByResourceId, extraBrowseRows, skipStockGate, isSearchReloading]);

  /** Base-unit qty already in the cart for a resource (all rows). */
  const cartBaseNeedFor = (resourceId: string, extra?: { unit: string; qty: number }) => {
    let need = 0;
    for (const l of lines) {
      if (l.resourceId !== resourceId) continue;
      const unit = l.unit || rowFor(resourceId)?.unit || '';
      need += toBaseQty(Number(l.quantity) || 0, factorFor(resourceId, unit));
    }
    if (extra) need += toBaseQty(extra.qty, factorFor(resourceId, extra.unit));
    return need;
  };

  const ensureBrowseRow = (resource: Resource) => {
    remember(resource);
    const fromStock = rows.find((r) => r.resourceId === resource.id);
    if (fromStock) return fromStock;
    const syn = syntheticStockRow(resource, 0);
    setExtraBrowseRows((prev) => {
      if (prev.has(resource.id)) return prev;
      const next = new Map(prev);
      next.set(resource.id, syn);
      return next;
    });
    return syn;
  };

  const addFromCatalogRow = (row: StockSummaryRow) => {
    addItem(row.resourceId, catalogMaterialById.get(row.resourceId));
  };

  const addItem = (resourceId: string, picked?: Resource) => {
    if (picked) ensureBrowseRow(picked);
    else {
      const fromCatalog = catalogMaterialById.get(resourceId);
      if (fromCatalog) ensureBrowseRow(fromCatalog);
    }
    const row = rowFor(resourceId);
    const balance = Number(row?.balance ?? 0);
    // Single-unit shops: merge into one row and bump qty.
    // Multi-unit: always append a new row so the same SKU can appear in another unit.
    if (!multiUnitOn) {
      const existing = lines.find((l) => l.resourceId === resourceId);
      if (existing) {
        const next = (Number(existing.quantity) || 0) + 1;
        const unit = existing.unit || row?.unit || '';
        const stockNeed = toBaseQty(next, factorFor(resourceId, unit));
        if (row && !skipStockGate && stockNeed > balance + 1e-9) {
          toast.error(`Only ${balance} ${row.unit} of ${row.name} in stock`);
          return;
        }
        setLines((prev) =>
          prev.map((l) => (l.key === existing.key ? { ...l, quantity: String(next) } : l)),
        );
        return;
      }
    }
    if (row && !skipStockGate && balance <= 0) {
      toast.error(`${row.name} is out of stock`);
      return;
    }
    const unit = catalogFor(resourceId)?.unit || row?.unit || '';
    if (row && !skipStockGate && cartBaseNeedFor(resourceId, { unit, qty: 1 }) > balance + 1e-9) {
      toast.error(`Only ${balance} ${row.unit} of ${row.name} in stock`);
      return;
    }
    setLines((prev) => [
      ...prev,
      {
        key: `cart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        resourceId,
        quantity: '1',
        unit,
        unitPrice: priceForResource(resourceId, unit),
      },
    ]);
  };
  const updateLine = (key: string, patch: Partial<CartLine>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const applyUnit = (lineKey: string, unitName: string) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== lineKey) return l;
        if (!l.resourceId) return { ...l, unit: unitName };
        return {
          ...l,
          unit: unitName,
          unitPrice: priceForResource(l.resourceId, unitName),
        };
      }),
    );
  };
  const removeLine = (key: string) => setLines((prev) => prev.filter((l) => l.key !== key));
  // 11.8/M7.1: phone qty stepper - decrement, removing the line at 0.
  const decrementLine = (key: string, row: StockSummaryRow) => {
    const existing = lines.find((l) => l.key === key);
    if (!existing) return;
    const next = (Number(existing.quantity) || 0) - 1;
    if (next <= 0) {
      removeLine(key);
      return;
    }
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, quantity: String(next) } : l)));
  };

  // Barcode add/increment while checkout is open (11.3.4). Direct call (no
  // query cache) so the same code can be scanned repeatedly.
  const onScannedCode = async (code: string) => {
    try {
      const item = await apiFetch<BarcodeItem>(`/inventory/items/by-barcode/${encodeURIComponent(code.trim())}`);
      let row = rowFor(item.id);
      if (!row) {
        if (!skipStockGate) {
          toast.error(`${item.name} is not in stock at this store`);
          return;
        }
        row = syntheticFromBarcode(item, 0);
        setExtraBrowseRows((prev) => {
          const next = new Map(prev);
          next.set(item.id, row!);
          return next;
        });
        const full = await apiFetch<Resource>(`/resources/${item.id}`);
        remember(full);
      }
      addItem(item.id);
      toast.success(`${row?.name ?? item.name} added to cart`);
    } catch {
      toast.error('No item found with this barcode');
    }
  };
  /**
   * Per-line problem shown next to the line as the cashier types, and re-checked
   * on submit. Enterprise mailroom confirm does not block on current on-hand.
   */
  const lineIssue = (l: CartLine): string | null => {
    const row = rowFor(l.resourceId);
    if (!row) return 'This item is no longer in the stock list.';
    const qty = Number(l.quantity);
    if (l.quantity.trim() === '' || !Number.isFinite(qty) || qty <= 0) {
      return 'Enter a quantity greater than 0.';
    }
    const unit = l.unit || row.unit;
    const balance = Number(row.balance);
    // Multi-unit carts can have several rows of the same SKU — validate summed base qty.
    const stockNeed = multiUnitOn
      ? cartBaseNeedFor(l.resourceId)
      : toBaseQty(qty, factorFor(l.resourceId, unit));
    // Scheduled ("deliver later") orders may exceed current stock: stock only has
    // to exist on delivery day (see stockNote for the soft warning).
    if (!skipStockGate && stockNeed > balance + 1e-9) {
      return stockNeed !== qty
        ? `Only ${balance} ${row.unit} in stock (need ${stockNeed} ${row.unit}).`
        : `Only ${balance} ${row.unit} in stock.`;
    }
    if (l.unitPrice !== '') {
      const price = Number(l.unitPrice);
      if (!Number.isFinite(price) || price < 0) return 'Enter a valid selling price.';
      // MRP is stored per base unit; scale to the line unit before comparing.
      const factor = factorFor(l.resourceId, unit);
      const mrpForUnit = mrpCapForUnit(row.mrp, factor);
      if (mrpForUnit != null && price > mrpForUnit + 1e-9) {
        return `Selling price cannot be above MRP ₹${mrpForUnit.toFixed(2)}${
          factor !== 1 ? ` / ${unit}` : ''
        }.`;
      }
    }
    return null;
  };
  /** Soft warning (never blocks) for scheduled orders that exceed current stock. */
  const stockNote = (l: CartLine): string | null => {
    if (!deliverLater) return null;
    const row = rowFor(l.resourceId);
    const qty = Number(l.quantity);
    if (!row || !Number.isFinite(qty) || qty <= 0) return null;
    const unit = l.unit || row.unit;
    const balance = Number(row.balance);
    const stockNeed = multiUnitOn
      ? cartBaseNeedFor(l.resourceId)
      : toBaseQty(qty, factorFor(l.resourceId, unit));
    if (stockNeed <= balance + 1e-9) return null;
    const short = round2(stockNeed - Math.max(0, balance));
    return `Only ${Math.max(0, balance)} ${row.unit} in stock now (short by ${short}). Stock must be available by ${deliveryDate}.`;
  };
  const shortLineCount = deliverLater
    ? new Set(lines.filter((l) => stockNote(l) != null).map((l) => l.resourceId)).size
    : 0;

  const blockingLines = lines
    .map((l) => {
      const problem = lineIssue(l);
      if (!problem) return null;
      const row = rowFor(l.resourceId);
      return { name: row?.name ?? 'Item', problem };
    })
    .filter((x): x is { name: string; problem: string } => x != null);
  const blockingIssues = blockingLines.length;

  // GST math for the cart display (informational; the draft invoice is the
  // authoritative GST computation server-side).
  const totals = useMemo(() => {
    let subtotal = 0;
    let gst = 0;
    for (const l of lines) {
      const row = rowFor(l.resourceId);
      const qty = Number(l.quantity) || 0;
      const price = l.unitPrice === '' ? undefined : Number(l.unitPrice);
      const lineNet = (price ?? 0) * qty;
      subtotal += lineNet;
      if (taxMode !== 'NON_GST') {
        const rate = Number(row?.gstRate ?? 0);
        gst += round2((lineNet * rate) / 100);
      }
    }
    return { subtotal: round2(subtotal), gst: round2(gst), grandTotal: round2(subtotal + gst) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, taxMode]);

  const advanceNum = advance.trim() === '' ? 0 : Number(advance);
  const advanceInvalid =
    deliverLater && (!Number.isFinite(advanceNum) || advanceNum < 0 || advanceNum > totals.grandTotal + 0.005);
  const balanceDue = round2(Math.max(0, totals.grandTotal - (Number.isFinite(advanceNum) ? advanceNum : 0)));

  /** Soft warning only: stock already promised to other scheduled orders. */
  const committedWarnings = useMemo(() => {
    if (!deliverLater || !committedData) return [] as string[];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const l of lines) {
      if (seen.has(l.resourceId)) continue;
      seen.add(l.resourceId);
      const row = rowFor(l.resourceId);
      if (!row) continue;
      const committed = Number(committedData.committed[l.resourceId] ?? 0);
      if (committed <= 0) continue;
      const need = cartBaseNeedFor(l.resourceId);
      const free = Number(row.balance) - committed;
      if (need > free + 1e-9) {
        out.push(
          `${row.name}: ${committed} ${row.unit} already promised to other orders - only ${Math.max(0, round2(free))} ${row.unit} free, this order needs ${need}.`,
        );
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deliverLater, committedData, lines]);

  const submit = () => {
    setError(null);
    if (lines.length === 0) {
      setError('Add at least one item to the cart.');
      return;
    }
    if (deliverLater) {
      if (!deliveryDate || deliveryDate < todayDateOnly()) {
        setError('Pick a delivery date from today onwards.');
        return;
      }
      if (!customerId && !customerName.trim() && !customerPhone.trim()) {
        setCustomerOpen(true);
        setError('Add the customer name or phone for a scheduled delivery.');
        return;
      }
      if (advanceInvalid) {
        setError(`Advance must be between 0 and ₹${totals.grandTotal.toFixed(2)}.`);
        return;
      }
    }
    const payload: Array<{ resourceId: string; quantity: number; unit?: string; unitPrice?: number }> = [];
    for (const l of lines) {
      const row = rowFor(l.resourceId);
      const problem = lineIssue(l);
      if (!row || problem) {
        setError(row ? `${row.name}: ${problem}` : 'A cart line is missing from the item list.');
        return;
      }
      const price = l.unitPrice === '' ? undefined : Number(l.unitPrice);
      const unit = l.unit || row.unit;
      payload.push({
        resourceId: row.resourceId,
        quantity: Number(l.quantity),
        ...(unit ? { unit } : {}),
        ...(price !== undefined ? { unitPrice: price } : {}),
      });
    }
    void onSubmit({
      lines: payload,
      ...(customerId ? { customerId } : {}),
      customerName: customerName.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
      customerAddress: customerAddress.trim() || undefined,
      notes: notes.trim() || undefined,
      // 11.3.5 / 11.2: FEFO is server-side; this only permits expired lots when
      // no fresh stock remains (authorized override).
      allowExpired,
      taxMode: taxModeLocked ? 'NON_GST' : taxMode,
      ...(deliverLater
        ? {
            delivery: {
              date: deliveryDate,
              ...(advanceNum > 0 ? { advanceAmount: round2(advanceNum), advanceMethod } : {}),
            },
          }
        : {}),
    });
  };

  const taxModeBlock = (
    <View className="mt-2 mb-1">
      <Text className="text-xs font-semibold text-muted mb-1.5">Tax type</Text>
      <GstTaxModeToggle
        value={taxMode}
        lockedNonGst={taxModeLocked}
        onChange={setTaxMode}
      />
    </View>
  );
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.7.6): collapsed behind an
  // "Add customer" toggle - cash sales never see the extra fields.
  const customerBlock = (
    <>
      <Pressable
        className="flex-row items-center justify-between py-2.5"
        onPress={() => setCustomerOpen((v) => !v)}
        accessibilityRole="button"
      >
        <Text className="text-sm font-semibold text-text">
          {customerOpen ? 'Customer' : 'Add customer (optional)'}
        </Text>
        <Text className="text-lg text-muted">{customerOpen ? '−' : '+'}</Text>
      </Pressable>
      {customerOpen ? (
        <>
          <Select
            label="Customer (optional - cash sale if blank)"
            value={customerId || undefined}
            options={(customers ?? []).map((c: { id: string; name: string }) => ({ title: c.name, value: c.id }))}
            onChange={(v) => {
              setCustomerId(v ?? '');
              const c = (customers ?? []).find(
                (x: { id: string; name: string; phone?: string | null; billingAddress?: string | null }) => x.id === v,
              );
              if (c) {
                if (!customerName) setCustomerName(c.name);
                if (!customerPhone && c.phone) setCustomerPhone(c.phone);
                if (!customerAddress && c.billingAddress) setCustomerAddress(c.billingAddress);
              }
            }}
            placeholder="Cash sale (no customer)"
          />
          <Input label="Customer name" value={customerName} onChangeText={setCustomerName} placeholder="Walk-in customer" />
          <Input label="Phone" value={customerPhone} onChangeText={setCustomerPhone} keyboardType="phone-pad" placeholder="+91 …" />
          <Input label="Address" value={customerAddress} onChangeText={setCustomerAddress} placeholder="Billing address" />
          <Input label="Notes" value={notes} onChangeText={setNotes} placeholder="e.g. counter sale" />
        </>
      ) : null}
    </>
  );

  const deliveryBlock = (
    <View className="mt-2 mb-1 rounded-xl border border-border p-3 bg-card">
      <Pressable
        className="flex-row items-center gap-2"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: deliverLater }}
        accessibilityLabel="Delivery will be later"
        disabled={submitting}
        onPress={() => {
          const next = !deliverLater;
          setDeliverLater(next);
          if (next) setCustomerOpen(true);
        }}
      >
        <View
          className={`w-5 h-5 rounded border items-center justify-center ${
            deliverLater ? 'bg-accent border-accent' : 'border-border'
          }`}
        >
          {deliverLater ? <Text className="text-white text-xs font-bold">✓</Text> : null}
        </View>
        <View className="flex-1">
          <Text className="text-sm font-semibold text-text">Delivery will be later</Text>
          <Text className="text-[11px] text-muted">
            Stock leaves on delivery day, not now.
          </Text>
        </View>
      </Pressable>
      {deliverLater ? (
        <View className="mt-3">
          <DateField
            label="Delivery date"
            value={deliveryDate}
            onChange={setDeliveryDate}
            minimumDate={todayDateOnly()}
            fullWidth
            compact
            disabled={submitting}
          />
          <View className="mt-3">
            <Input
              label="Advance received (optional)"
              value={advance}
              onChangeText={(t) => setAdvance(t.replace(/[^0-9.]/g, ''))}
              keyboardType="decimal-pad"
              placeholder="0"
              error={advanceInvalid ? `Between 0 and ₹${totals.grandTotal.toFixed(2)}` : undefined}
            />
          </View>
          {advanceNum > 0 ? (
            <SegmentedTrack
              tabs={[
                { value: 'CASH' as const, label: 'Cash' },
                { value: 'UPI' as const, label: 'UPI' },
                { value: 'BANK' as const, label: 'Bank' },
              ]}
              value={advanceMethod}
              onChange={setAdvanceMethod}
            />
          ) : null}
          <View className="flex-row justify-between mt-3">
            <Text className="text-xs text-muted">Balance due on delivery</Text>
            <Text className="text-xs font-bold text-text">₹{balanceDue.toFixed(2)}</Text>
          </View>
          <Text className="text-[11px] text-muted mt-1.5">
            An invoice dated {deliveryDate} is created now. Stock is deducted when you mark the order delivered.
            You will get a reminder 2 days before the delivery date.
          </Text>
          {shortLineCount > 0 ? (
            <Text className="text-[11px] text-warning mt-1.5">
              {shortLineCount} item{shortLineCount === 1 ? ' is' : 's are'} not fully in stock right now. You can still
              schedule; make sure stock is in before {deliveryDate}.
            </Text>
          ) : null}
          {committedWarnings.map((w) => (
            <Text key={w} className="text-[11px] text-warning mt-1.5">
              {w}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );

  // 11.8/M7.1: PHONE cart content - compact qty stepper + sell CellInput, no
  // tall labeled Input pairs. Used only in the phone Cart mode.
  const cart = (
    <View className="flex-1">
      {lines.length === 0 ? (
        <View className="py-10 items-center">
          <Text className="text-sm text-muted">Cart is empty - tap items to add.</Text>
        </View>
      ) : (
        lines.map((l) => {
          const row = rowFor(l.resourceId);
          if (!row) return null;
          const qty = Number(l.quantity) || 0;
          const price = l.unitPrice === '' ? undefined : Number(l.unitPrice);
          const lineNet = (price ?? 0) * qty;
          const lowStock = Number(row.balance) <= Number(row.reorderPoint ?? 0) && Number(row.reorderPoint ?? 0) > 0;
          const issue = lineIssue(l);
          return (
            <View
              key={l.key}
              className={`rounded-xl border p-3 mb-2 ${issue ? 'border-danger' : 'border-border'}`}
            >
              <View className="flex-row items-center justify-between">
                <Text className="text-sm text-text font-semibold flex-1 mr-2" numberOfLines={1}>
                  {row.name}
                </Text>
                <Pressable disabled={submitting} onPress={() => removeLine(l.key)} className="px-2 py-1">
                  <Text className="text-xs font-semibold text-danger">Remove</Text>
                </Pressable>
              </View>
              {multiUnitOn && unitOptionsFor(l.resourceId).length > 1 ? (
                <View className="mt-2">
                  <Select
                    compact
                    label="Unit"
                    value={l.unit || undefined}
                    options={unitOptionsFor(l.resourceId)}
                    onChange={(v) => v && applyUnit(l.key, v)}
                    placeholder="Unit"
                    disabled={submitting}
                  />
                </View>
              ) : (
                <Text className="text-[11px] text-muted mt-1">{l.unit || row.unit}</Text>
              )}
              <View className="flex-row items-center gap-2 mt-2">
                {/* Compact qty stepper (decrement at 0 removes the line). */}
                <View className="flex-row items-center rounded-lg border border-border overflow-hidden">
                  <Pressable
                    disabled={submitting}
                    onPress={() => decrementLine(l.key, row)}
                    accessibilityRole="button"
                    accessibilityLabel={`Decrease quantity of ${row.name}`}
                    className="w-9 h-9 items-center justify-center bg-surface"
                  >
                    <Text className="text-lg text-text">−</Text>
                  </Pressable>
                  <View className="w-14">
                    <TextInput
                      value={l.quantity}
                      onChangeText={(t) => updateLine(l.key, { quantity: t })}
                      keyboardType="decimal-pad"
                      accessibilityLabel={`Quantity of ${row.name}`}
                      placeholder="0"
                      placeholderTextColor="#94A3B8"
                      className="h-9 text-center text-sm text-text"
                    />
                  </View>
                  <Pressable
                    disabled={submitting}
                    onPress={() => {
                      const row = rowFor(l.resourceId);
                      if (row) addFromCatalogRow(row);
                      else addItem(l.resourceId);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Increase quantity of ${row.name}`}
                    className="w-9 h-9 items-center justify-center bg-surface"
                  >
                    <Text className="text-lg text-text">+</Text>
                  </Pressable>
                </View>
                <View className="flex-1">
                  <CellInput
                    accessibilityLabel={`Selling price of ${row.name}`}
                    value={l.unitPrice}
                    onChangeText={(t) => updateLine(l.key, { unitPrice: t })}
                    placeholder={row.catalogRate != null ? `₹${row.catalogRate}` : '₹0'}
                  />
                </View>
              </View>
              <Text className="text-[11px] text-muted mt-1.5">
                Line ₹{round2(lineNet)} · {row.gstRate ?? 0}% GST · max {row.balance} {row.unit}
                {Number(factorFor(l.resourceId, l.unit || row.unit)) !== 1
                  ? ` · stock ${toBaseQty(qty, factorFor(l.resourceId, l.unit || row.unit))} ${row.unit}`
                  : ''}
                {row.costPrice != null && Number(row.costPrice) > 0 ? ` · Cost ₹${Number(row.costPrice).toFixed(2)}` : ''}
              </Text>
              {row.trackingMode === 'BATCH_EXPIRY' ? (
                <Text className="text-[10px] text-muted mt-0.5">Batches closest to expiry are sold first</Text>
              ) : null}
              {lowStock ? <Badge color="warning" label={`Low stock: ${row.balance} ${row.unit}`} /> : null}
              {issue ? <Text className="text-[11px] text-danger mt-1">{issue}</Text> : null}
              {!issue && stockNote(l) ? (
                <Text className="text-[11px] text-warning mt-1">{stockNote(l)}</Text>
              ) : null}
            </View>
          );
        })
      )}
      <View className="rounded-xl border border-border p-3 bg-surface">
        <View className="flex-row justify-between py-0.5">
          <Text className="text-xs text-muted">Taxable</Text>
          <Text className="text-xs text-text">₹{totals.subtotal.toFixed(2)}</Text>
        </View>
        <View className="flex-row justify-between py-0.5">
          <Text className="text-xs text-muted">{taxMode === 'NON_GST' ? 'Tax' : 'GST'}</Text>
          <Text className="text-xs text-text">₹{totals.gst.toFixed(2)}</Text>
        </View>
        <View className="flex-row justify-between py-1 border-t border-border mt-1">
          <Text className="text-sm font-bold text-text">Grand total</Text>
          <Text className="text-sm font-bold text-primary">₹{totals.grandTotal.toFixed(2)}</Text>
        </View>
      </View>
      {taxModeBlock}
      {deliveryBlock}
      {/* Customer fields scroll with the cart so the pinned button stays reachable. */}
      <View className="mt-1">{customerBlock}</View>
      <Pressable className="flex-row items-center gap-2 mt-2" onPress={() => setAllowExpired((v) => !v)}>
        <View className={`w-5 h-5 rounded border items-center justify-center ${allowExpired ? 'bg-accent border-accent' : 'border-border'}`}>
          {allowExpired ? <Text className="text-white text-xs font-bold">✓</Text> : null}
        </View>
        <Text className="text-xs text-muted flex-1">Include expired lots (only if no fresh stock)</Text>
      </Pressable>
    </View>
  );

  const checkoutButton = (
    <>
      {blockingIssues > 0 ? (
        <Text className="text-[11px] text-danger mb-2">
          {blockingIssues === 1
            ? `${blockingLines[0].name}: ${blockingLines[0].problem}`
            : `${blockingIssues} items need fixing before you can charge. ${blockingLines[0].name}: ${blockingLines[0].problem}`}
        </Text>
      ) : null}
      <Button
        label={
          submitting
            ? deliverLater
              ? 'Scheduling…'
              : submitMode === 'mailroom'
                ? 'Queuing…'
                : 'Completing sale…'
            : deliverLater
              ? 'Schedule order'
              : submitMode === 'mailroom'
                ? 'Confirm for dispatch'
                : 'Charge & issue stock'
        }
        accessibilityLabel={
          deliverLater
            ? 'Schedule order for later delivery'
            : submitMode === 'mailroom'
              ? 'Confirm sale for mailroom dispatch'
              : 'Charge and issue stock'
        }
        variant="accent"
        fullWidth
        loading={submitting}
        disabled={submitting || lines.length === 0 || blockingIssues > 0 || advanceInvalid}
        onPress={submit}
      />
    </>
  );
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.1/11.6.2): viewport-filling
  // workspace - no max-w-4xl / h-[85%] / outer gutter on tablet+desktop; phone
  // near-fullscreen. Backdrop dismiss is disabled while submitting; × / Esc close.
  return (
    <Modal visible={open} transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={submitting ? undefined : onClose}>
      <View className="flex-1 bg-black/40">
        <Pressable
          className="absolute inset-0"
          onPress={submitting ? undefined : onClose}
          accessibilityRole="button"
          accessibilityLabel="Close checkout"
        />
        <View className={`flex-1 bg-card ${isPhone ? 'rounded-t-2xl mt-4' : ''}`}>
          <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
            <Text className="text-lg font-bold text-text">Checkout</Text>
            <Pressable onPress={submitting ? undefined : onClose} className="p-2" accessibilityRole="button" accessibilityLabel="Close checkout">
              <Text className="text-muted text-2xl">×</Text>
            </Pressable>
          </View>

          {isPhone ? (
            /* 11.8 / UX polish M7.1: phone POS - segmented Browse | Cart (N).
               Browse = full-height catalog (search + Scan sticky); Cart =
               full-height lines + customer + sticky Charge. No more permanent
               max-h-[38%] catalog/cart split on one screen. */
            <View className="flex-1 min-h-0">
              <SegmentedTrack
                className="mx-4 mt-3"
                tabs={[
                  { value: 'browse' as const, label: 'Browse' },
                  { value: 'cart' as const, label: `Cart (${lines.length})` },
                ]}
                value={mode}
                onChange={setMode}
              />

              {mode === 'browse' ? (
                <View className="flex-1 min-h-0">
                  {/* Sticky search + Scan on top of the full-height catalog. */}
                  <View className="px-4 pt-3 pb-2 flex-row gap-2">
                    <View className="flex-1">
                      <Input label="" accessibilityLabel="Search items" value={search} onChangeText={setSearch} placeholder={`Search ${itemLabel}s (name, SKU, barcode)…`} />
                    </View>
                    <View className="w-24">
                      <Button label="Scan" accessibilityLabel="Scan barcode to add to cart" variant="secondary" onPress={() => setScannerOpen(true)} disabled={submitting} />
                    </View>
                  </View>
                  <ScrollView
                    className="flex-1"
                    keyboardShouldPersistTaps="handled"
                    onScroll={onCatalogScroll}
                    scrollEventThrottle={200}
                  >
                    {catalog.map((r: StockSummaryRow) => {
                      const inCart = lines.find((l) => l.resourceId === r.resourceId);
                      const inCartQty = inCart ? (Number(inCart.quantity) || 0) : 0;
                      const low = Number(r.balance) <= Number(r.reorderPoint ?? 0) && Number(r.reorderPoint ?? 0) > 0;
                      return (
                        <Pressable
                          key={r.resourceId}
                          onPress={() => addFromCatalogRow(r)}
                          className="flex-row items-center px-4 py-3 border-b border-border/60 bg-card active:bg-surface"
                          accessibilityRole="button"
                          accessibilityLabel={`Add ${r.name}`}
                        >
                          <View className="flex-1 min-w-0 mr-3">
                            <Text className="text-sm font-semibold text-text" numberOfLines={1}>{r.name}</Text>
                            <View className="flex-row items-center gap-1.5 mt-0.5 flex-wrap">
                              <Text className="text-[11px] text-muted">On hand {r.balance} {r.unit}</Text>
                              {r.mrp != null && Number(r.mrp) > 0 ? (
                                <Text className="text-[11px] text-muted">MRP ₹{Number(r.mrp).toFixed(2)}</Text>
                              ) : null}
                              {low ? <Badge color="warning" label="Low" /> : null}
                            </View>
                          </View>
                          <View className="items-end mr-3">
                            <Text className="text-sm font-bold text-text">
                              {r.catalogRate != null && Number(r.catalogRate) > 0 ? `₹${Number(r.catalogRate).toFixed(2)}` : '-'}
                            </Text>
                            {inCartQty > 0 ? (
                              <Text className="text-[11px] font-semibold text-accent">In cart · {inCartQty}</Text>
                            ) : null}
                          </View>
                          <View className="w-8 h-8 rounded-full bg-accent items-center justify-center shrink-0">
                            <Text className="text-white text-base font-bold">{inCartQty > 0 ? '＋' : '+'}</Text>
                          </View>
                        </Pressable>
                      );
                    })}
                    {catalog.length === 0 ? (
                      <Text className="text-xs text-muted py-8 text-center">No matching items with stock.</Text>
                    ) : isFetchingNextPage ? (
                      <Text className="text-xs text-muted py-3 text-center">Loading more…</Text>
                    ) : null}
                  </ScrollView>
                  {/* Floating mini cart bar once items are picked - switch to Cart. */}
                  {lines.length > 0 ? (
                    <Pressable
                      onPress={() => setMode('cart')}
                      accessibilityRole="button"
                      className="flex-row items-center justify-between px-4 py-3 border-t border-border bg-surface"
                      style={{ paddingBottom: Math.max(insets.bottom, keyboardOpen ? 20 : 8) }}
                    >
                      <Text className="text-sm font-semibold text-text">
                        {lines.length} item{lines.length === 1 ? '' : 's'} · ₹{totals.grandTotal.toFixed(2)}
                      </Text>
                      <Text className="text-sm font-bold text-accent">View cart →</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <KeyboardAvoidingView
                  className="flex-1 min-h-0"
                  behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                  keyboardVerticalOffset={0}
                >
                  <ScrollView className="flex-1 px-4 py-2" keyboardShouldPersistTaps="handled">
                    {cart}
                  </ScrollView>
                  <View
                    className="px-4 border-t border-border bg-surface"
                    style={{ paddingBottom: Math.max(insets.bottom, keyboardOpen ? 20 : 8) }}
                  >
                    {error ? <Text className="text-sm text-danger mt-1">{error}</Text> : null}
                    <View className="pt-3 pb-2">{checkoutButton}</View>
                  </View>
                </KeyboardAvoidingView>
              )}
            </View>
          ) : (
            <View className="flex-1 flex-row">
              {/* 11.6.2: left on-hand catalog TABLE (sticky header, row add). */}
              <View className="flex-1 border-r border-border">
                <View className="px-4 py-3 border-b border-border flex-row gap-2 items-center">
                  <View className="flex-1">
                    <Input label="" accessibilityLabel="Search items" value={search} onChangeText={setSearch} placeholder={`Search ${itemLabel}s…`} />
                  </View>
                  <Button label="Scan" accessibilityLabel="Scan barcode to add to cart" variant="secondary" onPress={() => setScannerOpen(true)} disabled={submitting} />
                </View>
                <View className="flex-row items-center px-4 py-2 bg-surface border-b border-border">
                  <Text className="flex-[2.2] text-[11px] font-bold text-muted uppercase">Item</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase">Unit</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">On hand</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">MRP</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Selling ₹</Text>
                  <Text className="flex-[1.2] text-[11px] font-bold text-muted uppercase text-right">Status</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Add</Text>
                </View>
                <ScrollView
                  className="flex-1"
                  keyboardShouldPersistTaps="handled"
                  onScroll={onCatalogScroll}
                  scrollEventThrottle={200}
                >
                  {catalog.map((r: StockSummaryRow) => (
                    <Pressable
                      key={r.resourceId}
                      onPress={() => addItem(r.resourceId)}
                      className="flex-row items-center px-4 py-2.5 bg-card border-b border-border/60"
                    >
                      <Text className="flex-[2.2] text-sm text-text" numberOfLines={1}>{r.name}</Text>
                      <Text className="flex-1 text-xs text-muted">{r.unit}</Text>
                      <Text className="flex-1 text-sm font-semibold text-primary text-right">{r.balance}</Text>
                      <Text className="flex-1 text-xs text-muted text-right">
                        {r.mrp != null && Number(r.mrp) > 0 ? `₹${Number(r.mrp).toFixed(2)}` : '-'}
                      </Text>
                      <Text className="flex-1 text-xs text-text text-right">
                        {r.catalogRate != null && Number(r.catalogRate) > 0 ? `₹${Number(r.catalogRate).toFixed(2)}` : '-'}
                      </Text>
                      <View className="flex-[1.2] items-end">
                        {Number(r.balance) <= Number(r.reorderPoint ?? 0) && Number(r.reorderPoint ?? 0) > 0 ? (
                          <Badge color="warning" label="Low" />
                        ) : r.trackingMode === 'BATCH_EXPIRY' ? (
                          <Badge color="neutral" label="FEFO" />
                        ) : null}
                      </View>
                      <View className="flex-1 items-end">
                        <Badge color="neutral" label="Add" />
                      </View>
                    </Pressable>
                  ))}
                  {catalog.length === 0 ? (
                    <Text className="text-xs text-muted py-8 text-center">No matching items with stock.</Text>
                  ) : isFetchingNextPage ? (
                    <Text className="text-xs text-muted py-3 text-center">Loading more…</Text>
                  ) : null}
                </ScrollView>
              </View>
              {/* 11.6.2: right cart TABLE (Item · Qty · Selling ₹ · GST% · Line ₹ · Remove). */}
              <View className="flex-1 min-h-0">
                <View className="flex-row items-center px-4 py-2 bg-surface border-b border-border shrink-0">
                  <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase">Item</Text>
                  {multiUnitOn ? (
                    <Text className="w-[96px] text-[11px] font-bold text-muted uppercase">Unit</Text>
                  ) : null}
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase">Qty</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase">Selling ₹</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">GST%</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Line ₹</Text>
                  <Text className="w-16 text-[11px] font-bold text-muted uppercase text-right">Remove</Text>
                </View>
                <ScrollView className="flex-1 min-h-0" keyboardShouldPersistTaps="handled">
                  {lines.length === 0 ? (
                    <Text className="text-sm text-muted py-10 text-center">Cart is empty - tap items to add.</Text>
                  ) : (
                    lines.map((l) => {
                      const row = rowFor(l.resourceId);
                      if (!row) return null;
                      const qty = Number(l.quantity) || 0;
                      const price = l.unitPrice === '' ? undefined : Number(l.unitPrice);
                      const lineNet = (price ?? 0) * qty;
                      const gstRate = Number(row.gstRate ?? 0);
                      const unitOpts = unitOptionsFor(l.resourceId);
                      const showUnitPicker = multiUnitOn && unitOpts.length > 1;
                      const issue = lineIssue(l);
                      return (
                        <View
                          key={l.key}
                          className={`px-4 py-2 bg-card border-b ${issue ? 'border-danger/60' : 'border-border/60'}`}
                        >
                          <View className="flex-row items-center">
                            <View className="flex-[1.6] min-w-0 mr-2">
                              <Text className="text-sm text-text" numberOfLines={1}>{row.name}</Text>
                              {/* 11.7.3: muted read-only cost hint (never edited here). */}
                              {row.costPrice != null && Number(row.costPrice) > 0 ? (
                                <Text className="text-[10px] text-muted">Cost ₹{Number(row.costPrice).toFixed(2)}</Text>
                              ) : null}
                            </View>
                            {multiUnitOn ? (
                              <View className="w-[96px] pr-2">
                                {showUnitPicker ? (
                                  <Select
                                    compact
                                    value={l.unit || undefined}
                                    options={unitOpts}
                                    onChange={(v) => v && applyUnit(l.key, v)}
                                    placeholder="Unit"
                                    disabled={submitting}
                                  />
                                ) : (
                                  <Text className="text-xs text-muted">{l.unit || row.unit}</Text>
                                )}
                              </View>
                            ) : null}
                            <View className="flex-1 pr-2">
                              <CellInput accessibilityLabel={`Quantity of ${row.name}`} value={l.quantity} onChangeText={(t) => updateLine(l.key, { quantity: t })} />
                            </View>
                            <View className="flex-1 pr-2">
                              <CellInput accessibilityLabel={`Selling price of ${row.name}`} value={l.unitPrice} onChangeText={(t) => updateLine(l.key, { unitPrice: t })} />
                            </View>
                            <Text className="flex-1 text-xs text-muted text-right">{gstRate}%</Text>
                            <Text className="flex-1 text-sm font-semibold text-text text-right">₹{round2(lineNet).toFixed(2)}</Text>
                            <View className="w-16 items-end">
                              <Pressable disabled={submitting} onPress={() => removeLine(l.key)} accessibilityRole="button" accessibilityLabel={`Remove ${row.name} from cart`} className="px-2 py-1">
                                <Text className="text-xs font-semibold text-danger">Remove</Text>
                              </Pressable>
                            </View>
                          </View>
                          {issue ? (
                            <Text className="text-[11px] text-danger mt-1">{issue}</Text>
                          ) : stockNote(l) ? (
                            <Text className="text-[11px] text-warning mt-1">{stockNote(l)}</Text>
                          ) : null}
                        </View>
                      );
                    })
                  )}
                  {/* Totals, tax, delivery and customer live in the SAME scroll as the
                      lines, so growing customer fields never push the button away. */}
                  <View className="border-t border-border px-4 py-3 bg-surface">
                    <View className="flex-row justify-between py-0.5">
                      <Text className="text-xs text-muted">Taxable</Text>
                      <Text className="text-xs text-text">₹{totals.subtotal.toFixed(2)}</Text>
                    </View>
                    <View className="flex-row justify-between py-0.5">
                      <Text className="text-xs text-muted">{taxMode === 'NON_GST' ? 'Tax' : 'GST'}</Text>
                      <Text className="text-xs text-text">₹{totals.gst.toFixed(2)}</Text>
                    </View>
                    <View className="flex-row justify-between py-1 border-t border-border mt-1">
                      <Text className="text-sm font-bold text-text">Grand total</Text>
                      <Text className="text-sm font-bold text-primary">₹{totals.grandTotal.toFixed(2)}</Text>
                    </View>
                    {taxModeBlock}
                    {deliveryBlock}
                    <View className="mt-2">{customerBlock}</View>
                  </View>
                </ScrollView>
                {/* Sticky Charge / Schedule footer: always on screen. */}
                <View className="border-t border-border px-4 pt-3 pb-3 bg-surface shrink-0">
                  {error ? <Text className="text-sm text-danger mb-2">{error}</Text> : null}
                  {checkoutButton}
                </View>
              </View>
            </View>
          )}
        </View>
      </View>
      <BarcodeScannerOverlay
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanned={(code) => {
          setScannerOpen(false);
          void onScannedCode(code);
        }}
      />
    </Modal>
  );
}
