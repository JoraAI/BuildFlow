import React from 'react';
import { View } from 'react-native';

type Props = {
  children: React.ReactNode;
};

/** Horizontal row for floating glass workflow destinations (no sheet/modal chrome). */
export function MailroomWorkflowFloatingDock({ children }: Props) {
  return (
    <View
      pointerEvents="none"
      className="w-full flex-row items-stretch justify-center gap-3 px-4"
      style={{ width: '100%' }}
    >
      {children}
    </View>
  );
}