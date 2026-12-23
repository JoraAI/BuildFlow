import React from 'react';
import { View, Text, Platform } from 'react-native';

type Props = {
  children: React.ReactNode;
  /** When true, tray fills a parent fixed footer (no nested fixed positioning). */
  docked?: boolean;
  bottomInset?: number;
  webBottomOffset?: number;
};

/**
 * Frosted bottom tray for mobile workflow destinations.
 */
export function MailroomWorkflowDestinationTray({
  children,
  docked = false,
  bottomInset = 0,
  webBottomOffset = 88,
}: Props) {
  const frostedSurface =
    Platform.OS === 'web'
      ? ({
          backgroundColor: 'rgba(255, 255, 255, 0.78)',
          backdropFilter: 'saturate(180%) blur(20px)',
          WebkitBackdropFilter: 'saturate(180%) blur(20px)',
        } as object)
      : { backgroundColor: 'rgba(255, 255, 255, 0.96)' };

  const outerStyle = docked
    ? { width: '100%' as const }
    : Platform.OS === 'web'
      ? ({
          position: 'fixed',
          left: 0,
          right: 0,
          width: '100%',
          bottom: webBottomOffset + bottomInset,
          zIndex: 9999,
        } as object)
      : { width: '100%' as const, bottom: bottomInset };

  return (
    <View pointerEvents="none" style={outerStyle}>
      <View
        className="w-full rounded-t-[26px] border-t border-white/80 px-3 pt-3 pb-4"
        style={[
          frostedSurface,
          {
            width: '100%',
            shadowColor: '#0f172a',
            shadowOpacity: 0.12,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: -8 },
            elevation: 20,
          },
        ]}
      >
        <View className="flex-row items-center justify-between px-1 mb-2.5">
          <View className="flex-1 min-w-0 pr-2">
            <Text className="text-[12px] font-bold text-slate-900">Workflow destinations</Text>
            <Text className="text-[10px] text-slate-600">Drop the PO into a receiving bin</Text>
          </View>
          <View className="rounded-full bg-white/90 border border-slate-200/80 px-2.5 py-1 shrink-0">
            <Text className="text-[8px] font-bold tracking-wide text-slate-500">DRAG & DROP</Text>
          </View>
        </View>
        <View className="flex-row gap-2 w-full" style={{ width: '100%' }}>
          {children}
        </View>
      </View>
    </View>
  );
}