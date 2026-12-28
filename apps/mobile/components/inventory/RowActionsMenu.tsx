import React from 'react';
import { OverflowMenu, type OverflowMenuItem } from '@/components/ui';

/** Single “Actions” control that opens a list of row or header actions. */
export function RowActionsMenu({
  items,
  title = 'Actions',
  accessibilityLabel = 'Actions',
  trigger = 'button',
  label = 'Actions',
}: {
  items: OverflowMenuItem[];
  title?: string;
  accessibilityLabel?: string;
  /** Phone rows: `outline` or `ghost` shows ⋯ instead of a wide “Actions” button. */
  trigger?: 'ghost' | 'outline' | 'button';
  label?: string;
}) {
  return (
    <OverflowMenu
      items={items}
      title={title}
      accessibilityLabel={accessibilityLabel}
      align="right"
      trigger={trigger}
      label={trigger === 'button' ? label : undefined}
    />
  );
}