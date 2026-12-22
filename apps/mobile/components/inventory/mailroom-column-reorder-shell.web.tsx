/**
 * Full-column HTML5 drop target for lane reorder (does not affect PO card DnD).
 */
import React from 'react';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';
import { MAILROOM_COLUMN_DRAG_MIME } from '@/components/inventory/mailroom-board-layout';

export function MailroomColumnReorderShell({
  columnId,
  onColumnReorder,
  vertical,
  children,
}: {
  columnId: MailroomColumnId;
  onColumnReorder: (draggedId: MailroomColumnId, targetColumnId: MailroomColumnId) => void;
  vertical?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      data-mailroom-column={columnId}
      className={`mailroom-column-shell flex flex-col min-h-0 h-full ${
        vertical ? 'w-full max-w-none' : 'min-w-0'
      }`}
      onDragOverCapture={(e) => {
        if ([...e.dataTransfer.types].includes(MAILROOM_COLUMN_DRAG_MIME)) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
        }
      }}
      onDropCapture={(e) => {
        if (![...e.dataTransfer.types].includes(MAILROOM_COLUMN_DRAG_MIME)) return;
        e.preventDefault();
        e.stopPropagation();
        const dragged = e.dataTransfer.getData(MAILROOM_COLUMN_DRAG_MIME) as MailroomColumnId;
        if (dragged && dragged !== columnId) onColumnReorder(dragged, columnId);
      }}
    >
      {children}
    </div>
  );
}