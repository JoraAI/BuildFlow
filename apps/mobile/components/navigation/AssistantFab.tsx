import React from 'react';
import { useAssistantStore } from '@/stores/assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import { AssistantEdgeHandle } from '@/components/assistant/AssistantEdgeHandle';

/** Logged-in inventory assistant launcher. */
export function AssistantFab() {
  const isOpen = useAssistantStore((s) => s.isOpen);
  const open = useAssistantStore((s) => s.open);
  const projectId = useAuthStore((s) => s.user?.defaultProjectId ?? undefined);

  if (isOpen) return null;

  return (
    <AssistantEdgeHandle
      onPress={() => open(projectId)}
      accessibilityLabel="Open BuildFlow Assistant"
    />
  );
}
