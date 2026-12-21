/**
 * Dropdown-style filters for the enterprise PO mailroom board.
 */
import React, { useMemo } from 'react';
import { View, Text, Pressable } from 'react-native';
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

export type MailroomBoardFilterState = {
  q: string;
  channel: 'ALL' | 'EMAIL' | 'WHATSAPP';
  stage: 'all' | MailroomColumnId;
  customers: string[];
  receivedFrom: string;
  receivedTo: string;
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
  delayedOnly: false,
  reasonCategory: '',
};

const STAGE_OPTIONS: SelectOption[] = [
  { value: 'all', title: 'All stages' },
  ...MAILROOM_COLUMNS.map((c) => ({ value: c.column, title: c.title, subtitle: c.subtitle })),
];

const CHANNEL_OPTIONS: SelectOption[] = [
  { value: 'ALL', title: 'All channels' },
  { value: 'EMAIL', title: 'Email' },
  { value: 'WHATSAPP', title: 'WhatsApp' },
];

const DELAYED_OPTIONS: SelectOption[] = [
  { value: 'any', title: 'Any partial delay' },
  { value: 'delayed', title: 'Delayed partial items only' },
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
    state.delayedOnly ||
    state.reasonCategory !== ''
  );
}

export function MailroomBoardFilterBar({
  value,
  onChange,
  onClear,
  resultCount,
  customerOptions,
}: {
  value: MailroomBoardFilterState;
  onChange: (next: MailroomBoardFilterState) => void;
  onClear: () => void;
  resultCount?: { shown: number; total: number };
  customerOptions: string[];
}) {
  const { isPhone, isDesktop } = useViewport();
  const filtered = isMailroomBoardFiltered(value, value.q);

  const customerSelectOptions = useMemo(
    () =>
      customerOptions.map((name) => ({
        value: name,
        title: name,
      })),
    [customerOptions],
  );

  const filterCell = isDesktop && !isPhone ? 'flex-1 min-w-[160px] max-w-[280px]' : 'w-full';

  const dropdownRow = (child: React.ReactNode) => (
    <View className={filterCell}>{child}</View>
  );

  return (
    <View className="mb-3 gap-3 rounded-2xl border border-border bg-card/50 p-3">
      <Input
        label="Search"
        compact
        fullWidth
        value={value.q}
        onChangeText={(q) => onChange({ ...value, q })}
        placeholder="PO #, customer, or item"
        autoCapitalize="none"
        accessibilityLabel="Search mailroom board"
      />

      <View className={`gap-3 ${isDesktop && !isPhone ? 'flex-row flex-wrap items-end' : ''}`}>
        {dropdownRow(
          <Select
            label="Stage"
            compact
            clearable
            value={value.stage === 'all' ? undefined : value.stage}
            options={STAGE_OPTIONS.filter((o) => o.value !== 'all')}
            placeholder="All stages"
            title="Stage"
            onChange={(stage) =>
              onChange({
                ...value,
                stage: (stage ?? 'all') as MailroomBoardFilterState['stage'],
              })
            }
          />,
        )}
        {dropdownRow(
          <MultiSelect
            label="Customers"
            compact
            values={value.customers}
            options={customerSelectOptions}
            placeholder={
              customerSelectOptions.length ? 'All customers' : 'No customers on board'
            }
            title="Customers"
            searchPlaceholder="Search customer…"
            disabled={customerSelectOptions.length === 0}
            onChange={(customers) => onChange({ ...value, customers })}
          />,
        )}
        {dropdownRow(
          <Select
            label="Channel"
            compact
            clearable
            value={value.channel === 'ALL' ? undefined : value.channel}
            options={CHANNEL_OPTIONS.filter((o) => o.value !== 'ALL')}
            placeholder="All channels"
            title="Channel"
            onChange={(channel) =>
              onChange({
                ...value,
                channel: (channel ?? 'ALL') as MailroomBoardFilterState['channel'],
              })
            }
          />,
        )}
        {dropdownRow(
          <Select
            label="Partial delay"
            compact
            value={value.delayedOnly ? 'delayed' : 'any'}
            options={DELAYED_OPTIONS}
            placeholder="Any"
            title="Partial delay"
            onChange={(v) => onChange({ ...value, delayedOnly: v === 'delayed' })}
          />,
        )}
        {dropdownRow(
          <Select
            label="Partial hold reason"
            compact
            clearable
            value={value.reasonCategory || undefined}
            options={REASON_OPTIONS.filter((o) => o.value !== '')}
            placeholder="Any hold reason"
            title="Partial hold reason"
            onChange={(reasonCategory) =>
              onChange({
                ...value,
                reasonCategory: (reasonCategory ?? '') as MailroomBoardFilterState['reasonCategory'],
              })
            }
          />,
        )}
      </View>

      <View className={`gap-3 ${isDesktop && !isPhone ? 'flex-row flex-wrap items-end' : ''}`}>
        {dropdownRow(
          <DateField
            label="Received from"
            compact
            clearable
            fullWidth
            value={value.receivedFrom}
            maximumDate={value.receivedTo || undefined}
            placeholder="Any date"
            onChange={(receivedFrom) => onChange({ ...value, receivedFrom })}
          />,
        )}
        {dropdownRow(
          <DateField
            label="Received to"
            compact
            clearable
            fullWidth
            value={value.receivedTo}
            minimumDate={value.receivedFrom || undefined}
            placeholder="Any date"
            onChange={(receivedTo) => onChange({ ...value, receivedTo })}
          />,
        )}
      </View>

      <View className="flex-row items-center justify-between gap-2 pt-1">
        {resultCount ? (
          <Text className="text-[11px] text-muted">
            Showing {resultCount.shown} of {resultCount.total} PO cards
          </Text>
        ) : (
          <View />
        )}
        {filtered ? (
          <Pressable onPress={onClear} accessibilityRole="button">
            <Text className="text-xs font-bold text-primary">Clear filters</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}