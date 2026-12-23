/**
 * Mount mobile mailroom drag overlays on document.body so fixed positioning
 * is not trapped by ScrollView/transform ancestors on React Native Web.
 */
import { createPortal } from 'react-dom';
import type { ReactNode, ReactPortal } from 'react';

export function portalMailroomMobileWorkflow(
  node: ReactNode,
  open: boolean,
): ReactNode | ReactPortal {
  if (!open || typeof document === 'undefined') return node;
  return createPortal(node, document.body) as ReactPortal;
}