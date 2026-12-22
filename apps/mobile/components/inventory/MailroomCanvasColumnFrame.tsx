import React from 'react';
import { View } from 'react-native';
import type { MailroomColumnPosition } from '@/components/inventory/mailroom-board-layout';
import { MailroomCanvasDragProvider } from '@/components/inventory/mailroom-canvas-drag-context';
import { useMailroomColumnPositionDrag } from '@/components/inventory/useMailroomColumnPositionDrag';

export function MailroomCanvasColumnFrame({
  position,
  widthPx,
  onPositionCommit,
  children,
}: {
  position: MailroomColumnPosition;
  widthPx: number;
  onPositionCommit: (x: number, y: number) => void;
  children: React.ReactNode;
}) {
  const { pos, dragging, headerBindings } = useMailroomColumnPositionDrag(position, onPositionCommit);

  return (
    <MailroomCanvasDragProvider value={headerBindings}>
      <View
        style={{
          position: 'absolute',
          left: pos.x,
          top: pos.y,
          width: widthPx,
          zIndex: dragging ? 80 : 2,
        }}
      >
        {children}
      </View>
    </MailroomCanvasDragProvider>
  );
}