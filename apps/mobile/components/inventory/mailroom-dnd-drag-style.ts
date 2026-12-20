import type { CSSProperties } from 'react';
import type { DraggableStateSnapshot } from '@hello-pangea/dnd';

/** Tighten drag preview on web (scrollable columns + outer page scroll). */
export function combineMailroomDragStyle(
  base: CSSProperties | undefined,
  snapshot: DraggableStateSnapshot,
): CSSProperties | undefined {
  if (!base || !snapshot.isDragging) return base;
  const style: CSSProperties = {
    ...base,
    margin: 0,
    zIndex: 2_147_483_640,
    boxSizing: 'border-box',
    pointerEvents: 'none',
    boxShadow: '0 12px 40px rgba(15, 23, 42, 0.28)',
  };
  if (style.position !== 'fixed') {
    style.position = 'fixed';
  }
  if (base.width != null) style.width = base.width;
  return style;
}