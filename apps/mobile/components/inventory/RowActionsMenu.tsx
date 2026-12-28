import React from 'react';
import { OverflowMenu, type OverflowMenuItem } from '@/components/ui';

/** Single “Actions” control that opens a list of row or header actions. */
export function RowActionsMenu({
  items,
  title = 'Actions',
  accessibilityLabel = 'Actions',
}: {
  items: OverflowMenuItem[];
  title?: string;
  accessibilityLabel?: string;
}) {
  return (
    <OverflowMenu
      items={items}
      title={title}
      accessibilityLabel={accessibilityLabel}
      align="right"
      trigger="button"
      label="Actions"
    />
  );
}