import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomColumnId } from './mailroom-queue-lanes';

export type WorkflowDockState =
  | 'hidden' | 'entering' | 'idle' | 'receiving'
  | 'po-entering' | 'consuming' | 'closing' | 'accepted' | 'error';

type Bounds = { left: number; top: number; right: number; bottom: number };
type Props = {
  destination: MailroomColumnId;
  label: string;
  description: string;
  tone: string;
  active: boolean;
  state: WorkflowDockState;
  onMeasured?: (bounds: Bounds) => void;
  onRef?: (node: View | null) => void;
};

const STATION_HEIGHT = 132;

/** Fixed-size enterprise docking bay; only its shutter and chamber light animate. */
export function WorkflowDockingStation({ destination, label, description, tone, active, state, onMeasured, onRef }: Props) {
  const stationRef = useRef<View>(null);
  const shutterY = useRef(new Animated.Value(0)).current;
  const chamberGlow = useRef(new Animated.Value(0)).current;
  const acceptPulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const opening = state === 'receiving' || state === 'po-entering' || state === 'consuming';
    Animated.parallel([
      Animated.timing(shutterY, { toValue: opening ? -25 : 0, duration: opening ? 230 : 260, easing: opening ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic), useNativeDriver: true }),
      Animated.timing(chamberGlow, { toValue: opening ? 1 : 0, duration: opening ? 180 : 220, useNativeDriver: true }),
      Animated.timing(acceptPulse, { toValue: state === 'accepted' ? 1 : 0, duration: 220, useNativeDriver: true }),
    ]).start();
  }, [state, shutterY, chamberGlow, acceptPulse]);

  const icon = destination === 'packing' ? 'cube-outline' : destination === 'dispatched' ? 'truck-outline' : 'layers-outline';
  const measure = () => requestAnimationFrame(() => stationRef.current?.measureInWindow((left, top, width, height) => {
    onMeasured?.({ left, top, right: left + width, bottom: top + height });
  }));
  const glowOpacity = chamberGlow.interpolate({ inputRange: [0, 1], outputRange: [0.04, 0.28] });
  const pulseScale = acceptPulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] });
  const pulseOpacity = acceptPulse.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 0] });

  return (
    <View ref={(node) => { stationRef.current = node; onRef?.(node); }} onLayout={measure} className="flex-1 overflow-hidden rounded-[18px] border bg-white"
      style={{ height: STATION_HEIGHT, borderColor: active ? tone : '#d5dde8', borderWidth: active ? 1.8 : 1,
        shadowColor: tone, shadowOpacity: active ? 0.2 : 0.05, shadowRadius: active ? 12 : 4,
        shadowOffset: { width: 0, height: 3 }, elevation: active ? 7 : 2 }}>
      <View className="flex-row items-center justify-between px-3 pt-2.5">
        <View className="flex-row items-center gap-2">
          <View className="w-8 h-8 rounded-lg items-center justify-center" style={{ backgroundColor: `${tone}12` }}>
            <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={18} color={tone} />
          </View>
          <View>
            <Text className="text-[11px] font-bold text-slate-900">{label}</Text>
            <Text className="text-[9px] text-slate-500">{description}</Text>
          </View>
        </View>
        <View className="rounded-md px-2 py-1" style={{ backgroundColor: active ? `${tone}16` : '#f1f5f9' }}>
          <Text className="text-[8px] font-bold tracking-wide" style={{ color: active ? tone : '#64748b' }}>{active ? 'RECEIVE' : 'READY'}</Text>
        </View>
      </View>
      <View className="mx-3 mt-2 flex-1 rounded-t-xl overflow-hidden border border-slate-300 bg-slate-900" style={{ borderBottomWidth: 0 }}>
        <Animated.View pointerEvents="none" className="absolute inset-0" style={{ backgroundColor: tone, opacity: glowOpacity }} />
        <View className="absolute left-2 right-2 top-2 h-px bg-white/20" />
        <View className="absolute left-3 right-3 bottom-2 h-1 rounded-full bg-slate-700" />
        <Animated.View className="absolute left-0 right-0 top-0 h-8 border-b items-center justify-center"
          style={{ transform: [{ translateY: shutterY }], backgroundColor: '#e8edf3', borderBottomColor: '#b8c3d0',
            shadowColor: '#020617', shadowOpacity: 0.24, shadowRadius: 5, elevation: 5 }}>
          <View className="w-10 h-1 rounded-full bg-slate-400" />
        </Animated.View>
        <View className="absolute left-2 top-2 flex-row items-center gap-1">
          <View className="w-1 h-1 rounded-full" style={{ backgroundColor: tone }} />
          <View className="w-1 h-1 rounded-full bg-slate-500" />
          <View className="w-1 h-1 rounded-full bg-slate-500" />
        </View>
        <Animated.View pointerEvents="none" className="absolute right-2 top-1" style={{ opacity: pulseOpacity, transform: [{ scale: pulseScale }] }}>
          <Ionicons name="checkmark-circle" size={18} color="#34d399" />
        </Animated.View>
      </View>
      <View className="h-2 bg-slate-100 border-t border-slate-200" />
    </View>
  );
}
