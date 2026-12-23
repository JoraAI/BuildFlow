import type { ReactNode } from 'react';

/** Native — overlays already render in a window-level Modal. */
export function portalMailroomMobileWorkflow(node: ReactNode, _open: boolean): ReactNode {
  return node;
}