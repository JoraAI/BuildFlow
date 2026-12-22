import React, { createContext, useContext } from 'react';
import type { GestureResponderHandlers } from 'react-native';
import type { PointerEvent as ReactPointerEvent } from 'react';

export type MailroomCanvasHeaderBindings = {
  /** Web: pointer drag on header */
  onPointerDown?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  className?: string;
  title?: string;
  /** Native: pan to move lane on canvas */
  panHandlers?: GestureResponderHandlers;
  dragHint?: string;
};

const MailroomCanvasDragContext = createContext<MailroomCanvasHeaderBindings | null>(null);

export function useMailroomCanvasHeaderDrag(): MailroomCanvasHeaderBindings | null {
  return useContext(MailroomCanvasDragContext);
}

export const MailroomCanvasDragProvider = MailroomCanvasDragContext.Provider;