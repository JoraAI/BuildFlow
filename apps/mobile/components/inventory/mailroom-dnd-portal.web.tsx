/**
 * Reparent dragged mailroom cards to document.body so they paint above scrollable columns.
 */
import { createPortal } from 'react-dom';
import type { ReactElement, ReactPortal } from 'react';

export function portalMailroomDragChild(
  node: ReactElement,
  isDragging: boolean,
): ReactElement | ReactPortal {
  if (!isDragging || typeof document === 'undefined') return node;
  return createPortal(node, document.body) as ReactPortal;
}