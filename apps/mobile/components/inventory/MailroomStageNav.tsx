/**
 * PO mailroom — mobile stage switcher (replaces hidden horizontal columns).
 */
import React from 'react';
import { HorizontalChipTabs } from '@/components/inventory/HorizontalChipTabs';
import type { SegmentedTab } from '@/components/inventory/SegmentedTabs';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';

export function MailroomStageNav({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: readonly SegmentedTab<MailroomColumnId>[];
  value: MailroomColumnId;
  onChange: (next: MailroomColumnId) => void;
  className?: string;
}) {
  return (
    <HorizontalChipTabs
      tabs={tabs}
      value={value}
      onChange={onChange}
      size="sm"
      className={className ?? 'py-1'}
    />
  );
}