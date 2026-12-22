import { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder } from 'react-native';
import type { MailroomColumnPosition } from '@/components/inventory/mailroom-board-layout';
import type { MailroomCanvasHeaderBindings } from '@/components/inventory/mailroom-canvas-drag-context';

export function useMailroomColumnPositionDrag(
  position: MailroomColumnPosition,
  onCommit: (x: number, y: number) => void,
) {
  const [live, setLive] = useState(position);
  const [dragging, setDragging] = useState(false);
  const liveRef = useRef(live);
  const origin = useRef({ ox: 0, oy: 0 });

  liveRef.current = live;

  useEffect(() => {
    if (!dragging) setLive(position);
  }, [position.x, position.y, dragging, position]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 3 || Math.abs(g.dy) > 3,
        onPanResponderGrant: () => {
          origin.current = { ox: liveRef.current.x, oy: liveRef.current.y };
          setDragging(true);
        },
        onPanResponderMove: (_, g) => {
          setLive({
            x: Math.max(0, Math.round(origin.current.ox + g.dx)),
            y: Math.max(0, Math.round(origin.current.oy + g.dy)),
          });
        },
        onPanResponderRelease: () => {
          setDragging(false);
          const { x, y } = liveRef.current;
          onCommit(x, y);
        },
        onPanResponderTerminate: () => {
          setDragging(false);
          const { x, y } = liveRef.current;
          onCommit(x, y);
        },
      }),
    [onCommit],
  );

  const headerBindings: MailroomCanvasHeaderBindings = useMemo(
    () => ({
      panHandlers: pan.panHandlers,
      dragHint: 'Drag to move this lane on the board',
    }),
    [pan.panHandlers],
  );

  return { pos: live, dragging, headerBindings };
}