import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MailroomColumnPosition } from '@/components/inventory/mailroom-board-layout';
import type { MailroomCanvasHeaderBindings } from '@/components/inventory/mailroom-canvas-drag-context';

export function useMailroomColumnPositionDrag(
  position: MailroomColumnPosition,
  onCommit: (x: number, y: number) => void,
) {
  const [live, setLive] = useState(position);
  const [dragging, setDragging] = useState(false);
  const origin = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    if (!dragging) setLive(position);
  }, [position.x, position.y, dragging, position]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      origin.current = { px: e.clientX, py: e.clientY, ox: live.x, oy: live.y };
      setDragging(true);
    },
    [live.x, live.y],
  );

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const o = origin.current;
      if (!o) return;
      setLive({
        x: Math.max(0, Math.round(o.ox + (e.clientX - o.px))),
        y: Math.max(0, Math.round(o.oy + (e.clientY - o.py))),
      });
    };
    const onUp = () => {
      origin.current = null;
      setDragging(false);
      setLive((current) => {
        onCommit(current.x, current.y);
        return current;
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragging, onCommit]);

  const headerBindings: MailroomCanvasHeaderBindings = useMemo(
    () => ({
      onPointerDown,
      className: 'cursor-move select-none touch-none',
      title: 'Drag header to move this lane anywhere on the board',
      dragHint: 'Drag to move this lane on the board',
    }),
    [onPointerDown],
  );

  return { pos: live, dragging, headerBindings };
}