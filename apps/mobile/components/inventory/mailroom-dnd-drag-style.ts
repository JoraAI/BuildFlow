import type { CSSProperties } from 'react';
import type { DraggableStateSnapshot } from '@hello-pangea/dnd';

/** Tighten drag preview on web (scrollable columns + outer page scroll). */
export function combineMailroomDragStyle(
  base: CSSProperties | undefined,
  snapshot: DraggableStateSnapshot,
): CSSProperties | undefined {
  if (!base || !snapshot.isDragging) return base;
  const style: CSSProperties = { ...base, margin: 0, zIndex: 10_000, boxSizing: 'border-box' };
  if (style.position !== 'fixed') {
    style.position = 'fixed';
  }
  return style;
}