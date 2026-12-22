/**
 * Native column height resize via vertical pan on the bottom edge.
 */
import React, { useMemo, useRef } from 'react';
import { View, PanResponder, Text } from 'react-native';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';

export function MailroomColumnBodyResizeHandle({
  columnId,
  currentHeightPx,
  onResize,
}: {
  columnId: MailroomColumnId;
  currentHeightPx: number;
  onResize: (columnId: MailroomColumnId, bodyHeightPx: number) => void;
}) {
  const startHeight = useRef(currentHeightPx);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          startHeight.current = currentHeightPx;
        },
        onPanResponderMove: (_, gestureState) => {
          onResize(columnId, Math.round(startHeight.current + gestureState.dy));
        },
      }),
    [columnId, currentHeightPx, onResize],
  );

  return (
    <View
      {...pan.panHandlers}
      className="h-3 w-full border-t border-border/60 bg-surface/80 items-center justify-center"
      accessibilityLabel="Resize column height"
    >
      <View className="w-10 h-1 rounded-full bg-muted/40" />
      <Text className="text-[9px] text-muted mt-0.5">Drag height</Text>
    </View>
  );
}