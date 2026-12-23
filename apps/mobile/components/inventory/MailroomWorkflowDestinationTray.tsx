import React from 'react';
import { View, Text, Platform } from 'react-native';

type Props = {
  children: React.ReactNode;
  bottomInset?: number;
  fixedOnWeb?: boolean;
  webBottomOffset?: number;
};

/**
 * Frosted bottom tray for mobile workflow destinations.
 */
export function MailroomWorkflowDestinationTray({
  children,
  bottomInset = 0,
  fixedOnWeb = true,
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

  return (
    <View
      pointerEvents="none"
      className="absolute left-0 right-0 z-[9999]"
      style={
        fixedOnWeb && Platform.OS === 'web'
          ? ({
              position: 'fixed',
              bottom: webBottomOffset + bottomInset,
              zIndex: 9999,
            } as object)
          : { bottom: bottomInset }
      }
    >
      <View
        className="w-full rounded-t-[26px] border-t border-white/80 px-3 pt-3 pb-4"
        style={[
          frostedSurface,
          {
            shadowColor: '#0f172a',
            shadowOpacity: 0.12,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: -8 },
            elevation: 20,
          },
        ]}
      >
        <View className="flex-row items-center justify-between px-1 mb-2.5">
          <View>
            <Text className="text-[12px] font-bold text-slate-900">Workflow destinations</Text>
            <Text className="text-[10px] text-slate-600">Drop the PO into a receiving bin</Text>
          </View>
          <View className="rounded-full bg-white/90 border border-slate-200/80 px-2.5 py-1">
            <Text className="text-[8px] font-bold tracking-wide text-slate-500">DRAG & DROP</Text>
          </View>
        </View>
        <View className="flex-row gap-2">{children}</View>
      </View>
    </View>
  );
}