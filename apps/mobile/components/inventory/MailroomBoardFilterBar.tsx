/**
 * Compact enterprise filter toolbar for the PO mailroom board.
 */
import React, { useState } from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Input, Select, MultiSelect, DateField, type SelectOption } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  MAILROOM_COLUMNS,
  type MailroomColumnId,
} from '@/components/inventory/mailroom-queue-lanes';
import {
  MAILROOM_PARTIAL_REASON_LABELS,
  type MailroomPartialReasonCategory,
} from '@buildflow/shared';
import type { MailroomBoardFilters } from '@/services/inbound-orders.queries';
import type { MailroomBoardFlow } from '@/components/inventory/mailroom-board-layout';

export type MailroomBoardFilterState = {
  q: string;
  channel: 'ALL' | 'EMAIL' | 'WHATSAPP' | 'UPLOAD' | 'QUOTE' | 'MANUAL' | 'CHECKOUT';
  stage: 'all' | MailroomColumnId;
  customers: string[];
  receivedFrom: string;
  receivedTo: string;
  shipByFrom: string;
  shipByTo: string;
  dueSoonOnly: boolean;
  overdueOnly: boolean;
  partialAgingOnly: boolean;
  delayedOnly: boolean;
  reasonCategory: '' | MailroomPartialReasonCategory;
};

export const DEFAULT_MAILROOM_BOARD_FILTERS: MailroomBoardFilterState = {
  q: '',
  channel: 'ALL',
  stage: 'all',
  customers: [],
  receivedFrom: '',
  receivedTo: '',
  shipByFrom: '',
  shipByTo: '',
  dueSoonOnly: false,
  overdueOnly: false,
  partialAgingOnly: false,
  delayedOnly: false,
  reasonCategory: '',
};

/** Compact mailroom defaults to PO inbox lane, not “all stages”. */
export function defaultMailroomBoardFilters(compactStages: boolean): MailroomBoardFilterState {
  return {
    ...DEFAULT_MAILROOM_BOARD_FILTERS,
    stage: compactStages ? 'po' : 'all',
  };
}

const STAGE_OPTIONS: SelectOption[] = [
  { value: 'all', title: 'All stages' },
  ...MAILROOM_COLUMNS.map((c) => ({ value: c.column, title: c.title, subtitle: c.subtitle })),
];

const CHANNEL_OPTIONS: SelectOption[] = [
  { value: 'ALL', title: 'All channels' },
  { value: 'EMAIL', title: 'Email' },
  { value: 'WHATSAPP', title: 'WhatsApp' },
  { value: 'QUOTE', title: 'Quote' },
  { value: 'MANUAL', title: 'Manual order' },
  { value: 'CHECKOUT', title: 'Checkout' },
  { value: 'UPLOAD', title: 'Upload' },
];

const DELAYED_OPTIONS: SelectOption[] = [
  { value: 'any', title: 'Any partial delay' },
  { value: 'delayed', title: 'Delayed (>4d)' },
  { value: 'aging', title: 'Aging (3–4d)' },
];

const REASON_OPTIONS: SelectOption[] = [
  { value: '', title: 'Any hold reason' },
  ...(Object.entries(MAILROOM_PARTIAL_REASON_LABELS) as Array<
    [MailroomPartialReasonCategory, string]
  >).map(([value, title]) => ({ value, title })),
];

export function mailroomBoardFiltersToApi(
  state: MailroomBoardFilterState,
  debouncedQ: string,
): MailroomBoardFilters {
  const q = debouncedQ.trim();
  return {
    ...(q ? { q } : {}),
    ...(state.channel !== 'ALL' ? { channel: state.channel } : {}),
    ...(state.customers.length ? { customers: state.customers } : {}),
    ...(state.receivedFrom ? { receivedFrom: state.receivedFrom } : {}),
    ...(state.receivedTo ? { receivedTo: state.receivedTo } : {}),
    ...(state.delayedOnly ? { delayedOnly: true } : {}),
    ...(state.partialAgingOnly ? { partialAgingOnly: true } : {}),
    ...(state.dueSoonOnly ? { dueSoonOnly: true } : {}),
    ...(state.overdueOnly ? { overdueOnly: true } : {}),
    ...(state.shipByFrom ? { shipByFrom: state.shipByFrom } : {}),
    ...(state.shipByTo ? { shipByTo: state.shipByTo } : {}),
    ...(state.reasonCategory ? { reasonCategory: state.reasonCategory } : {}),
  };
}

export function isMailroomBoardFiltered(
  state: MailroomBoardFilterState,
  debouncedQ: string,
): boolean {
  return (
    debouncedQ.trim().length > 0 ||
    state.channel !== 'ALL' ||
    state.stage !== 'all' ||
    state.customers.length > 0 ||
    !!state.receivedFrom ||
    !!state.receivedTo ||
    !!state.shipByFrom ||
    !!state.shipByTo ||
    state.dueSoonOnly ||
    state.overdueOnly ||
    state.partialAgingOnly ||
    state.delayedOnly ||
    state.reasonCategory !== ''
  );
}

function filterSummaryChips(state: MailroomBoardFilterState, debouncedQ: string): string[] {
  const chips: string[] = [];
  const q = debouncedQ.trim();
  if (q) chips.push(`Search: ${q}`);
  if (state.stage !== 'all') {
    const t = MAILROOM_COLUMNS.find((c) => c.column === state.stage)?.title;
    if (t) chips.push(`Stage: ${t}`);
  }
  if (state.customers.length) chips.push(`${state.customers.length} customer(s)`);
  if (state.channel !== 'ALL') chips.push(state.channel);
  if (state.dueSoonOnly) chips.push('Due soon');
  if (state.overdueOnly) chips.push('Overdue');
  if (state.partialAgingOnly) chips.push('Partial aging');
  if (state.delayedOnly) chips.push('Partial delayed');
  if (state.reasonCategory) chips.push('Hold reason');
  if (state.receivedFrom || state.receivedTo) chips.push('Received dates');
  if (state.shipByFrom || state.shipByTo) chips.push('Ship-by dates');
  return chips;
}

export function MailroomBoardFilterBar({
  value,
  onChange,
  onClear,
  resultCount,
  customerOptions,
  onResetLayout,
  boardFlow,
  onBoardFlowChange,
  showLayoutToggle = true,
  onOpenDispatchStock,
  onDownloadAll,
  searchHint,
}: {
  value: MailroomBoardFilterState;
  onChange: (next: MailroomBoardFilterState) => void;
  onClear: () => void;
  resultCount?: { shown: number; total: number };
  customerOptions: string[];
  onResetLayout?: () => void;
  boardFlow?: MailroomBoardFlow;
  onBoardFlowChange?: (flow: MailroomBoardFlow, seedStack?: 'vertical' | 'horizontal' | 'auto') => void;
  showLayoutToggle?: boolean;
  onOpenDispatchStock?: () => void;
  /** Excel workbook — one sheet per mailroom lane (server filters). */
  onDownloadAll?: () => void;
  searchHint?: string;
}) {
  const { isPhone, isDesktop } = useViewport();
  const searchHintRow = searchHint ? (
    <Text className="text-xs text-muted px-0.5">{searchHint}</Text>
  ) : null;
  const compactToolbar = !isDesktop;
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const filtered = isMailroomBoardFiltered(value, value.q);
  const chips = filterSummaryChips(value, value.q);

  const customerSelectOptions = React.useMemo(
    () =>
      customerOptions.map((name) => ({
        value: name,
        title: name,
      })),
    [customerOptions],
  );

  const compactCell = isDesktop && !isPhone ? 'min-w-[140px] max-w-[220px] flex-1' : 'w-full';

  const layoutToggle = onBoardFlowChange ? (
    <Pressable
      onPress={() => {
        const current = boardFlow ?? 'horizontal';
        const next: MailroomBoardFlow =
          current === 'horizontal' ? 'vertical' : current === 'vertical' ? 'free' : 'horizontal';
        onBoardFlowChange(next);
      }}
      className="px-3 py-2 rounded-xl border border-border bg-card shrink-0"
      accessibilityRole="button"
    >
      <Text className="text-xs font-semibold text-text">
        {boardFlow === 'free' ? 'Free' : boardFlow === 'vertical' ? 'Stacked' : 'Side by side'}
      </Text>
    </Pressable>
  ) : null;

  const filtersToggle = (
    <Pressable
      onPress={() => setAdvancedOpen((o) => !o)}
      className="flex-row items-center gap-1 px-3 py-2 rounded-xl border border-border bg-card shrink-0"
      accessibilityRole="button"
    >
      <Ionicons name="options-outline" size={18} color="#64748b" />
      <Text className="text-xs font-semibold text-text">Filters</Text>
      {filtered ? <View className="w-2 h-2 rounded-full bg-primary" /> : null}
    </Pressable>
  );

  const downloadAllButton = onDownloadAll ? (
    <Pressable
      onPress={onDownloadAll}
      className="flex-row items-center gap-1 px-3 py-2 rounded-xl border border-border bg-card shrink-0"
      accessibilityRole="button"
      accessibilityLabel="Download filtered PO mailroom workbook"
    >
      <Ionicons name="download-outline" size={18} color="#64748b" />
      <Text className="text-xs font-semibold text-text">Download</Text>
    </Pressable>
  ) : null;

  const toggleUrgency = (key: 'dueSoonOnly' | 'overdueOnly' | 'partialAgingOnly') => {
    onChange({ ...value, [key]: !value[key] });
  };

  const partialDelayValue = value.delayedOnly
    ? 'delayed'
    : value.partialAgingOnly
      ? 'aging'
      : 'any';

  const urgencyChips = (
    <>
      <Pressable
        onPress={() => toggleUrgency('dueSoonOnly')}
        className={`px-2.5 py-1 rounded-full border shrink-0 ${value.dueSoonOnly ? 'bg-amber-500/15 border-amber-500' : 'border-border bg-card'}`}
      >
        <Text className={`text-[11px] font-semibold ${value.dueSoonOnly ? 'text-amber-800' : 'text-muted'}`}>
          Due soon
        </Text>
      </Pressable>
      <Pressable
        onPress={() => toggleUrgency('overdueOnly')}
        className={`px-2.5 py-1 rounded-full border shrink-0 ${value.overdueOnly ? 'bg-danger/10 border-danger' : 'border-border bg-card'}`}
      >
        <Text className={`text-[11px] font-semibold ${value.overdueOnly ? 'text-danger' : 'text-muted'}`}>
          Overdue
        </Text>
      </Pressable>
      <Pressable
        onPress={() => toggleUrgency('partialAgingOnly')}
        className={`px-2.5 py-1 rounded-full border shrink-0 ${value.partialAgingOnly ? 'bg-amber-600/15 border-amber-600' : 'border-border bg-card'}`}
      >
        <Text className={`text-[11px] font-semibold ${value.partialAgingOnly ? 'text-amber-900' : 'text-muted'}`}>
          Partial aging
        </Text>
      </Pressable>
      {filtered ? (
        <Pressable onPress={onClear} accessibilityRole="button" className="shrink-0 px-1">
          <Text className="text-xs font-bold text-primary">Clear</Text>
        </Pressable>
      ) : null}
    </>
  );

  if (compactToolbar) {
    return (
      <View className="mb-2 gap-1.5 border-b border-border pb-2">
        {isPhone ? (
          <View className="gap-2">
            <View className="w-full">
              <Input
                compact
                fullWidth
                value={value.q}
                onChangeText={(q) => onChange({ ...value, q })}
                placeholder="Search PO, customer…"
                autoCapitalize="none"
                accessibilityLabel="Search mailroom board"
              />
              {searchHintRow}
            </View>
            <View className="w-full flex-row items-center gap-2">
              <View className="flex-1 min-w-0">
                <Select
                  compact
                  clearable={false}
                  value={value.stage === 'all' ? 'po' : value.stage}
                  options={STAGE_OPTIONS.filter((o) => o.value !== 'all')}
                  placeholder="Stage"
                  title="Stage"
                  onChange={(stage) =>
                    onChange({
                      ...value,
                      stage: (stage ?? 'po') as MailroomBoardFilterState['stage'],
                    })
                  }
                />
              </View>
              {downloadAllButton}
              {filtersToggle}
            </View>
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 8, alignItems: 'center', paddingRight: 4 }}
          >
            <View style={{ width: 260 }}>
              <Input
                compact
                fullWidth
                value={value.q}
                onChangeText={(q) => onChange({ ...value, q })}
                placeholder="Search PO, customer…"
                autoCapitalize="none"
                accessibilityLabel="Search mailroom board"
              />
              {searchHintRow}
            </View>
            <View style={{ width: 148 }}>
              <Select
                compact
                clearable
                value={value.stage === 'all' ? undefined : value.stage}
                options={STAGE_OPTIONS}
                placeholder="Stage"
                title="Stage"
                onChange={(stage) =>
                  onChange({
                    ...value,
                    stage: (stage ?? 'all') as MailroomBoardFilterState['stage'],
                  })
                }
              />
            </View>
            {downloadAllButton}
            {filtersToggle}
            {showLayoutToggle ? layoutToggle : null}
            {onResetLayout ? (
              <Pressable
                onPress={onResetLayout}
                className="px-3 py-2 rounded-xl border border-border bg-card shrink-0"
                accessibilityRole="button"
              >
                <Text className="text-xs font-semibold text-muted">Reset</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        )}

        {advancedOpen ? (
          <View className="gap-2 pt-0.5">
            {onOpenDispatchStock ? (
              <Pressable
                onPress={onOpenDispatchStock}
                className="self-start px-3 py-2 rounded-xl border border-border bg-card"
                accessibilityRole="button"
              >
                <Text className="text-xs font-semibold text-primary">Dispatch vs stock (30d)</Text>
              </Pressable>
            ) : null}
            <MultiSelect
              compact
              values={value.customers}
              options={customerSelectOptions}
              placeholder={customerSelectOptions.length ? 'Recipients' : 'No customers'}
              title="Recipients"
              searchPlaceholder="Search…"
              disabled={customerSelectOptions.length === 0}
              onChange={(customers) => onChange({ ...value, customers })}
            />
            <View className="flex-row flex-wrap gap-2">
              <View className="flex-1 min-w-[140px]">
                <Select
                  compact
                  clearable
                  value={value.channel === 'ALL' ? undefined : value.channel}
                  options={CHANNEL_OPTIONS.filter((o) => o.value !== 'ALL')}
                  placeholder="Channel"
                  title="Channel"
                  onChange={(channel) =>
                    onChange({
                      ...value,
                      channel: (channel ?? 'ALL') as MailroomBoardFilterState['channel'],
                    })
                  }
                />
              </View>
              <View className="flex-1 min-w-[140px]">
                <Select
                  compact
                  value={partialDelayValue}
                  options={DELAYED_OPTIONS}
                  placeholder="Partial delay"
                  title="Partial delay"
                  onChange={(v) =>
                    onChange({
                      ...value,
                      delayedOnly: v === 'delayed',
                      partialAgingOnly: v === 'aging',
                    })
                  }
                />
              </View>
            </View>
            <View className="flex-row flex-wrap gap-2">
              <View className="flex-1 min-w-[140px]">
                <DateField
                  compact
                  clearable
                  fullWidth
                  value={value.receivedFrom}
                  maximumDate={value.receivedTo || undefined}
                  placeholder="Received from"
                  onChange={(receivedFrom) => onChange({ ...value, receivedFrom })}
                />
              </View>
              <View className="flex-1 min-w-[140px]">
                <DateField
                  compact
                  clearable
                  fullWidth
                  value={value.receivedTo}
                  minimumDate={value.receivedFrom || undefined}
                  placeholder="Received to"
                  onChange={(receivedTo) => onChange({ ...value, receivedTo })}
                />
              </View>
            </View>
            <View className="flex-row flex-wrap gap-2">
              <View className="flex-1 min-w-[140px]">
                <DateField
                  compact
                  clearable
                  fullWidth
                  value={value.shipByFrom}
                  maximumDate={value.shipByTo || undefined}
                  placeholder="Ship-by from"
                  onChange={(shipByFrom) => onChange({ ...value, shipByFrom })}
                />
              </View>
              <View className="flex-1 min-w-[140px]">
                <DateField
                  compact
                  clearable
                  fullWidth
                  value={value.shipByTo}
                  minimumDate={value.shipByFrom || undefined}
                  placeholder="Ship-by to"
                  onChange={(shipByTo) => onChange({ ...value, shipByTo })}
                />
              </View>
            </View>
            <Select
              compact
              clearable
              value={value.reasonCategory || undefined}
              options={REASON_OPTIONS.filter((o) => o.value !== '')}
              placeholder="Hold reason"
              title="Partial hold reason"
              onChange={(reasonCategory) =>
                onChange({
                  ...value,
                  reasonCategory: (reasonCategory ?? '') as MailroomBoardFilterState['reasonCategory'],
                })
              }
            />
          </View>
        ) : null}

        <View className="flex-row flex-wrap items-center gap-2">
          {urgencyChips}
        </View>

        {resultCount ? (
          <Text className="text-[10px] text-muted px-0.5" numberOfLines={1}>
            {resultCount.shown} PO cards
            {resultCount.total !== resultCount.shown ? ` · ${resultCount.total} active` : ''}
            {chips.length > 0 ? ` · ${chips.join(' · ')}` : ''}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View className="mb-3 gap-2 border-b border-border pb-3">
      <View className={`gap-2 ${isDesktop && !isPhone ? 'flex-row items-end' : ''}`}>
        <View className={isDesktop && !isPhone ? 'flex-[2] min-w-[200px]' : 'w-full'}>
          <Input
            compact
            fullWidth
            value={value.q}
            onChangeText={(q) => onChange({ ...value, q })}
            placeholder="Search PO #, customer, item…"
            autoCapitalize="none"
            accessibilityLabel="Search mailroom board"
          />
          {searchHintRow}
        </View>
        <View className={compactCell}>
          <MultiSelect
            compact
            values={value.customers}
            options={customerSelectOptions}
            placeholder={customerSelectOptions.length ? 'Recipients' : 'No customers'}
            title="Recipients"
            searchPlaceholder="Search…"
            disabled={customerSelectOptions.length === 0}
            onChange={(customers) => onChange({ ...value, customers })}
          />
        </View>
        {downloadAllButton}
        {filtersToggle}
        {layoutToggle}
        {onResetLayout ? (
          <Pressable
            onPress={onResetLayout}
            className="px-3 py-2 rounded-xl border border-border bg-card"
            accessibilityRole="button"
          >
            <Text className="text-xs font-semibold text-muted">Reset layout</Text>
          </Pressable>
        ) : null}
      </View>
      <Text className="text-[10px] text-muted px-0.5">
        Tap layout to cycle side-by-side, stacked, or free position (web and native). In free position, drag the lane
        title area to place sections anywhere; scroll the canvas on small screens.
      </Text>

      {advancedOpen ? (
        <View className={`gap-2 pt-1 ${isDesktop && !isPhone ? 'flex-row flex-wrap items-end' : ''}`}>
          <View className={compactCell}>
            <Select
              compact
              clearable
              value={value.channel === 'ALL' ? undefined : value.channel}
              options={CHANNEL_OPTIONS.filter((o) => o.value !== 'ALL')}
              placeholder="Channel"
              title="Channel"
              onChange={(channel) =>
                onChange({
                  ...value,
                  channel: (channel ?? 'ALL') as MailroomBoardFilterState['channel'],
                })
              }
            />
          </View>
          <View className={compactCell}>
            <Select
              compact
              value={partialDelayValue}
              options={DELAYED_OPTIONS}
              placeholder="Partial delay"
              title="Partial delay"
              onChange={(v) =>
                onChange({
                  ...value,
                  delayedOnly: v === 'delayed',
                  partialAgingOnly: v === 'aging',
                })
              }
            />
          </View>
          <View className={compactCell}>
            <Select
              compact
              clearable
              value={value.reasonCategory || undefined}
              options={REASON_OPTIONS.filter((o) => o.value !== '')}
              placeholder="Hold reason"
              title="Partial hold reason"
              onChange={(reasonCategory) =>
                onChange({
                  ...value,
                  reasonCategory: (reasonCategory ?? '') as MailroomBoardFilterState['reasonCategory'],
                })
              }
            />
          </View>
          <View className={compactCell}>
            <DateField
              compact
              clearable
              fullWidth
              value={value.receivedFrom}
              maximumDate={value.receivedTo || undefined}
              placeholder="Received from"
              onChange={(receivedFrom) => onChange({ ...value, receivedFrom })}
            />
          </View>
          <View className={compactCell}>
            <DateField
              compact
              clearable
              fullWidth
              value={value.receivedTo}
              minimumDate={value.receivedFrom || undefined}
              placeholder="Received to"
              onChange={(receivedTo) => onChange({ ...value, receivedTo })}
            />
          </View>
          <View className={compactCell}>
            <DateField
              compact
              clearable
              fullWidth
              value={value.shipByFrom}
              maximumDate={value.shipByTo || undefined}
              placeholder="Ship-by from"
              onChange={(shipByFrom) => onChange({ ...value, shipByFrom })}
            />
          </View>
          <View className={compactCell}>
            <DateField
              compact
              clearable
              fullWidth
              value={value.shipByTo}
              minimumDate={value.shipByFrom || undefined}
              placeholder="Ship-by to"
              onChange={(shipByTo) => onChange({ ...value, shipByTo })}
            />
          </View>
        </View>
      ) : null}

      <View className="flex-row flex-wrap gap-2 items-center">
        <Pressable
          onPress={() => toggleUrgency('dueSoonOnly')}
          className={`px-2.5 py-1 rounded-full border ${value.dueSoonOnly ? 'bg-amber-500/15 border-amber-500' : 'border-border bg-card'}`}
        >
          <Text className={`text-[11px] font-semibold ${value.dueSoonOnly ? 'text-amber-800' : 'text-muted'}`}>
            Due soon
          </Text>
        </Pressable>
        <Pressable
          onPress={() => toggleUrgency('overdueOnly')}
          className={`px-2.5 py-1 rounded-full border ${value.overdueOnly ? 'bg-danger/10 border-danger' : 'border-border bg-card'}`}
        >
          <Text className={`text-[11px] font-semibold ${value.overdueOnly ? 'text-danger' : 'text-muted'}`}>
            Overdue
          </Text>
        </Pressable>
        <Pressable
          onPress={() => toggleUrgency('partialAgingOnly')}
          className={`px-2.5 py-1 rounded-full border ${value.partialAgingOnly ? 'bg-amber-600/15 border-amber-600' : 'border-border bg-card'}`}
        >
          <Text className={`text-[11px] font-semibold ${value.partialAgingOnly ? 'text-amber-900' : 'text-muted'}`}>
            Partial aging
          </Text>
        </Pressable>
        {filtered ? (
          <Pressable onPress={onClear} accessibilityRole="button" className="ml-auto">
            <Text className="text-xs font-bold text-primary">Clear all</Text>
          </Pressable>
        ) : null}
      </View>

      <View className="flex-row flex-wrap items-center justify-between gap-2">
        {resultCount ? (
          <Text className="text-[11px] text-muted">
            {resultCount.shown} matching PO cards
            {resultCount.total !== resultCount.shown ? ` (of ${resultCount.total} active)` : ''}
          </Text>
        ) : (
          <View />
        )}
        {chips.length > 0 ? (
          <Text className="text-[10px] text-muted flex-1 text-right" numberOfLines={2}>
            {chips.join(' · ')}
          </Text>
        ) : null}
      </View>
    </View>
  );
}