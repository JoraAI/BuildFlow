/**
 * Native column width resize via horizontal pan on the column edge.
 */
import React, { useMemo, useRef } from 'react';
import { View, PanResponder } from 'react-native';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';
import { MAILROOM_COLUMN_MIN_PX } from '@/components/inventory/mailroom-board-layout';

export function MailroomColumnResizeHandle({
  columnId,
  currentWidthPx,
  onResize,
}: {
  columnId: MailroomColumnId;
  currentWidthPx: number;
  onResize: (columnId: MailroomColumnId, widthPx: number) => void;
}) {
  const startWidth = useRef(currentWidthPx);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          startWidth.current = currentWidthPx;
        },
        onPanResponderMove: (_, gestureState) => {
          const w = Math.min(
            640,
            Math.max(MAILROOM_COLUMN_MIN_PX, startWidth.current + gestureState.dx),
          );
          onResize(columnId, Math.round(w));
        },
      }),
    [columnId, currentWidthPx, onResize],
  );

  return (
    <View
      {...pan.panHandlers}
      className="absolute top-0 right-0 bottom-0 w-3 z-10"
      accessibilityLabel="Resize column"
    />
  );
}