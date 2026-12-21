/**
 * Search and filters for the enterprise PO mailroom board (API-backed + stage focus).
 */
import React from 'react';
import { View, Text, Pressable, Switch } from 'react-native';
import { Input } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { HorizontalChipTabs } from '@/components/inventory/HorizontalChipTabs';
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
  delayedOnly: boolean;
  reasonCategory: '' | MailroomPartialReasonCategory;
};

export const DEFAULT_MAILROOM_BOARD_FILTERS: MailroomBoardFilterState = {
  q: '',
  channel: 'ALL',
  stage: 'all',
  delayedOnly: false,
  reasonCategory: '',
};

const STAGE_TABS = [
  { value: 'all' as const, label: 'All stages' },
  ...MAILROOM_COLUMNS.map((c) => ({ value: c.column, label: c.title })),
];

const CHANNEL_TABS = [
  { value: 'ALL' as const, label: 'All channels' },
  { value: 'EMAIL' as const, label: 'Email' },
  { value: 'WHATSAPP' as const, label: 'WhatsApp' },
];

const REASON_TABS = [
  { value: '' as const, label: 'Any reason' },
  ...(Object.entries(MAILROOM_PARTIAL_REASON_LABELS) as Array<
    [MailroomPartialReasonCategory, string]
  >).map(([value, label]) => ({ value, label })),
];

export function mailroomBoardFiltersToApi(
  state: MailroomBoardFilterState,
  debouncedQ: string,
): MailroomBoardFilters {
  const q = debouncedQ.trim();
  return {
    ...(q ? { q } : {}),
    ...(state.channel !== 'ALL' ? { channel: state.channel } : {}),
    ...(state.delayedOnly ? { delayedOnly: true } : {}),
    ...(state.reasonCategory ? { reasonCategory: state.reasonCategory } : {}),
  };
}

export function isMailroomBoardFiltered(state: MailroomBoardFilterState, debouncedQ: string): boolean {
  return (
    debouncedQ.trim().length > 0 ||
    state.channel !== 'ALL' ||
    state.stage !== 'all' ||
    state.delayedOnly ||
    state.reasonCategory !== ''
  );
}

export function MailroomBoardFilterBar({
  value,
  onChange,
  onClear,
  resultCount,
}: {
  value: MailroomBoardFilterState;
  onChange: (next: MailroomBoardFilterState) => void;
  onClear: () => void;
  resultCount?: { shown: number; total: number };
}) {
  const { isPhone } = useViewport();
  const filtered = isMailroomBoardFiltered(value, value.q);

  return (
    <View className="mb-3 gap-2">
      <Input
        label=""
        compact
        fullWidth
        value={value.q}
        onChangeText={(q) => onChange({ ...value, q })}
        placeholder="Search PO #, customer, or item"
        autoCapitalize="none"
        accessibilityLabel="Search mailroom board"
      />

      <HorizontalChipTabs
        tabs={STAGE_TABS}
        value={value.stage}
        onChange={(stage) => onChange({ ...value, stage })}
        size="sm"
        inset={0}
      />

      <HorizontalChipTabs
        tabs={CHANNEL_TABS}
        value={value.channel}
        onChange={(channel) => onChange({ ...value, channel })}
        size="sm"
        inset={0}
      />

      <View className="flex-row flex-wrap items-center gap-2">
        <Pressable
          onPress={() => onChange({ ...value, delayedOnly: !value.delayedOnly })}
          className={`flex-row items-center gap-2 px-3 py-2 rounded-full border ${
            value.delayedOnly ? 'border-amber-600 bg-amber-500/15' : 'border-border bg-card'
          }`}
          accessibilityRole="switch"
          accessibilityState={{ checked: value.delayedOnly }}
        >
          <Text className="text-xs font-semibold text-text">Delayed partial items</Text>
          <Switch
            value={value.delayedOnly}
            onValueChange={(delayedOnly) => onChange({ ...value, delayedOnly })}
            accessibilityLabel="Filter delayed partial items"
          />
        </Pressable>
      </View>

      {(value.stage === 'all' || value.stage === 'partial_dispatched') && (
        <View>
          <Text className="text-[10px] font-semibold text-muted uppercase tracking-wide mb-1">
            Partial hold reason
          </Text>
          <HorizontalChipTabs
            tabs={REASON_TABS}
            value={value.reasonCategory}
            onChange={(reasonCategory) => onChange({ ...value, reasonCategory })}
            size="sm"
            inset={0}
          />
        </View>
      )}

      <View className="flex-row items-center justify-between gap-2">
        {resultCount ? (
          <Text className="text-[11px] text-muted">
            Showing {resultCount.shown} of {resultCount.total} PO cards
          </Text>
        ) : (
          <View />
        )}
        {filtered ? (
          <Pressable onPress={onClear} accessibilityRole="button">
            <Text className={`font-bold text-primary ${isPhone ? 'text-xs' : 'text-sm'}`}>
              Clear filters
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}