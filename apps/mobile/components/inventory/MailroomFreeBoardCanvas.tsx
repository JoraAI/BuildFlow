import React, { useMemo } from 'react';
import { View } from 'react-native';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';
import type { MailroomColumnPosition } from '@/components/inventory/mailroom-board-layout';
import { MailroomCanvasColumnFrame } from '@/components/inventory/MailroomCanvasColumnFrame';
import { MailroomFreeBoardScrollShell } from '@/components/inventory/MailroomFreeBoardScrollShell';
import { useViewport } from '@/hooks/useViewport';

export function MailroomFreeBoardCanvas({
  columnIds,
  positions,
  widthForColumn,
  heightEstimateForColumn,
  onPositionCommit,
  childrenByColumnId,
}: {
  columnIds: MailroomColumnId[];
  positions: Partial<Record<MailroomColumnId, MailroomColumnPosition>>;
  widthForColumn: (id: MailroomColumnId) => number;
  heightEstimateForColumn: (id: MailroomColumnId) => number;
  onPositionCommit: (id: MailroomColumnId, x: number, y: number) => void;
  childrenByColumnId: Record<MailroomColumnId, React.ReactNode>;
}) {
  const { width: viewportWidth, height: viewportHeight } = useViewport();

  const { canvasWidth, canvasHeight } = useMemo(() => {
    let w = Math.max(320, viewportWidth - 16);
    let h = Math.max(360, Math.min(560, viewportHeight * 0.55));
    for (const id of columnIds) {
      const p = positions[id] ?? { x: 0, y: 0 };
      const cw = widthForColumn(id);
      const ch = heightEstimateForColumn(id);
      w = Math.max(w, p.x + cw + 32);
      h = Math.max(h, p.y + ch + 32);
    }
    return { canvasWidth: w, canvasHeight: h };
  }, [columnIds, positions, widthForColumn, heightEstimateForColumn, viewportWidth, viewportHeight]);

  const canvas = (
    <View
      className="rounded-xl border border-dashed border-border/60 bg-surface/40"
      style={{ width: canvasWidth, minHeight: canvasHeight, position: 'relative' }}
    >
      {columnIds.map((id) => {
        const pos = positions[id] ?? { x: 0, y: 0 };
        return (
          <MailroomCanvasColumnFrame
            key={id}
            position={pos}
            widthPx={widthForColumn(id)}
            onPositionCommit={(x, y) => onPositionCommit(id, x, y)}
          >
            {childrenByColumnId[id]}
          </MailroomCanvasColumnFrame>
        );
      })}
    </View>
  );

  return (
    <MailroomFreeBoardScrollShell canvasWidth={canvasWidth} canvasHeight={canvasHeight}>
      {canvas}
    </MailroomFreeBoardScrollShell>
  );
}