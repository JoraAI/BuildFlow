/**
 * BuildFlow - FormRow: side-by-side fields on tablet/desktop, stacked on phone.
 *
 * Each child is wrapped so `flex-1` only applies in row mode. A bare `flex-1`
 * in a phone column (auto height) collapses the child to zero height and its
 * content paints over the next field.
 */
import React from 'react';
import { View } from 'react-native';
import { useViewport } from '@/hooks/useViewport';

export function FormRow({
  children,
  gap = 'gap-2',
  className = '',
}: {
  children: React.ReactNode;
  /** Tailwind gap class between fields (row mode only). */
  gap?: string;
  className?: string;
}) {
  const { isPhone } = useViewport();
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <View className={`${isPhone ? '' : `flex-row ${gap}`} ${className}`.trim()}>
      {items.map((child, i) => (
        <View key={(child as React.ReactElement).key ?? i} className={isPhone ? '' : 'flex-1'}>
          {child}
        </View>
      ))}
    </View>
  );
}
