import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomColumnId } from './mailroom-queue-lanes';

export type WorkflowDockState =
  | 'hidden'
  | 'entering'
  | 'idle'
  | 'receiving'
  | 'po-entering'
  | 'consuming'
  | 'closing'
  | 'accepted'
  | 'error';

type Bounds = { left: number; top: number; right: number; bottom: number };
type Props = {
  destination: MailroomColumnId;
  label: string;
  description: string;
  tone: string;
  active: boolean;
  state: WorkflowDockState;
  /** Reports the aperture bounds in window coordinates (not the station bounds). */
  onMeasured?: (bounds: Bounds) => void;
  onRef?: (node: View | null) => void;
};

const STATION_HEIGHT = 132;
const APERTURE_HEIGHT = 66;

/**
 * Fixed-size industrial receiving bay. The body and aperture never resize;
 * only the shutter, chamber illumination and status indicators animate.
 */
export function WorkflowDockingStation({
  destination,
  label,
  description,
  tone,
  active,
  state,
  onMeasured,
  onRef,
}: Props) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const apertureRef = useRef<View>(null);
  const measureFrame = useRef<number | null>(null);
  const trayTilt = useRef(new Animated.Value(0)).current;
  const chamberGlow = useRef(new Animated.Value(0)).current;
  const acceptPulse = useRef(new Animated.Value(0)).current;
  const errorPulse = useRef(new Animated.Value(0)).current;

  const isReceiving = state === 'receiving' || state === 'po-entering' || state === 'consuming';
  const isVisible = state !== 'hidden';

  useEffect(() => {
    const animations = [
      Animated.timing(trayTilt, {
        toValue: isReceiving ? 1 : 0,
        duration: isReceiving ? 420 : 520,
        easing: isReceiving ? Easing.out(Easing.back(1.08)) : Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(chamberGlow, {
        toValue: state === 'consuming' ? 1 : isReceiving ? 0.72 : 0,
        duration: state === 'consuming' ? 150 : 230,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(acceptPulse, {
        toValue: state === 'accepted' ? 1 : 0,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(errorPulse, {
        toValue: state === 'error' ? 1 : 0,
        duration: 180,
        useNativeDriver: true,
      }),
    ];
    const animation = Animated.parallel(animations);
    animation.start();
    return () => animation.stop();
  }, [state, isReceiving, trayTilt, chamberGlow, acceptPulse, errorPulse]);

  const icon = destination === 'packing'
    ? 'cube-outline'
    : destination === 'dispatched'
      ? 'truck-outline'
      : 'layers-outline';

  const measureAperture = () => {
    // Coalesce layout notifications so the last completed layout wins.
    if (measureFrame.current != null) cancelAnimationFrame(measureFrame.current);
    measureFrame.current = requestAnimationFrame(() => {
      measureFrame.current = null;
      apertureRef.current?.measureInWindow((left, top, width, height) => {
        if (width <= 0 || height <= 0) return;
        onMeasured?.({ left, top, right: left + width, bottom: top + height });
      });
    });
  };

  useEffect(() => {
    measureAperture();
    return () => {
      if (measureFrame.current != null) cancelAnimationFrame(measureFrame.current);
      measureFrame.current = null;
    };
  }, [state, windowWidth, windowHeight, active]);

  const trayRotation = trayTilt.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-45deg'] });
  const glowOpacity = chamberGlow.interpolate({ inputRange: [0, 1], outputRange: [0.10, 0.92] });
  const pulseScale = acceptPulse.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] });
  const pulseOpacity = acceptPulse.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 0] });
  const errorOpacity = errorPulse.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });

  return (
    <View
      ref={(node) => {
        onRef?.(node);
      }}
      onLayout={measureAperture}
      pointerEvents="none"
      className="flex-1 overflow-hidden rounded-[18px] border"
      style={{
        height: STATION_HEIGHT,
        backgroundColor: '#17212d',
        borderColor: state === 'error' ? '#ef4444' : active ? tone : '#475569',
        borderWidth: active || state === 'error' ? 1.8 : 1,
        shadowColor: state === 'error' ? '#ef4444' : tone,
        shadowOpacity: active || isReceiving || state === 'error' ? 0.42 : 0.12,
        shadowRadius: active || isReceiving ? 18 : 7,
        shadowOffset: { width: 0, height: 3 },
        elevation: active ? 8 : 3,
        opacity: isVisible ? 1 : 0,
      }}
    >
      <View className="flex-row items-center justify-between px-3 pt-2.5">
        <View className="flex-row items-center gap-2">
          <View className="w-8 h-8 rounded-lg items-center justify-center border" style={{ backgroundColor: '#263545', borderColor: '#405064' }}>
            <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={18} color={tone} />
          </View>
          <View>
            <Text className="text-[11px] font-bold text-white">{label}</Text>
            <Text className="text-[9px] text-slate-400">{description}</Text>
          </View>
        </View>
        <View className="rounded-md px-2 py-1 border" style={{ backgroundColor: state === 'error' ? '#451a1a' : '#263545', borderColor: state === 'error' ? '#7f1d1d' : '#405064' }}>
          <Text className="text-[8px] font-bold tracking-wide" style={{ color: state === 'error' ? '#fca5a5' : tone }}>
            {state === 'error' ? 'RETRY' : state === 'accepted' ? 'ACCEPTED' : state === 'po-entering' || state === 'consuming' ? 'DOCKING' : isReceiving ? 'OPEN' : active ? 'TARGET' : 'READY'}
          </Text>
        </View>
      </View>

      <View
        ref={apertureRef}
        onLayout={measureAperture}
        className="mx-3 mt-2 flex-1 rounded-t-xl overflow-hidden border"
        style={{
          borderColor: isReceiving ? '#5eead4' : active ? tone : '#64748b',
          borderBottomWidth: 0,
          backgroundColor: isReceiving ? '#123b43' : '#142632',
          height: APERTURE_HEIGHT,
        }}
      >
        <Animated.View pointerEvents="none" className="absolute inset-0" style={{ backgroundColor: tone, opacity: glowOpacity }} />
        <View className="absolute left-2 right-2 top-2 h-px bg-cyan-100/70" />
        <View className="absolute left-3 right-3 top-4 bottom-4 rounded-md border border-cyan-200/30" />
        <View className="absolute left-5 right-5 top-6 h-px bg-cyan-100/30" />
        <View className="absolute left-2 right-2 bottom-2 h-[3px] rounded-full bg-slate-700" />
        <View className="absolute left-0 top-0 bottom-0 w-1 bg-cyan-200/70" />
        <View className="absolute right-0 top-0 bottom-0 w-1 bg-cyan-200/70" />
        <View className="absolute left-3 right-3 bottom-4 h-1 rounded-full bg-cyan-200/50" />

        {/* Hinged receiving cradle rises toward an approaching PO. */}
        <Animated.View
          pointerEvents="none"
          className="absolute left-2 right-2 bottom-0 h-9 rounded-t-lg border-2 items-center justify-end pb-1"
          style={{
            transform: [{ perspective: 520 }, { rotateX: trayRotation }],
            backgroundColor: isReceiving ? '#d7f4f1' : '#9aaebe',
            borderColor: isReceiving ? '#5eead4' : '#647b8d',
            shadowColor: '#020617',
            shadowOpacity: 0.48,
            shadowRadius: 8,
            elevation: 9,
          }}
        >
          <View className="w-16 h-1 rounded-full bg-slate-600/80" />
          <View className="absolute left-2 right-2 top-1 h-px bg-white/80" />
        </Animated.View>

        <Animated.View pointerEvents="none" className="absolute right-2 top-1" style={{ opacity: pulseOpacity, transform: [{ scale: pulseScale }] }}>
          <Ionicons name="checkmark-circle" size={19} color="#34d399" />
        </Animated.View>
        <Animated.View pointerEvents="none" className="absolute right-2 top-1" style={{ opacity: errorOpacity }}>
          <Ionicons name="alert-circle" size={19} color="#f87171" />
        </Animated.View>
      </View>

      <View className="h-2 flex-row bg-slate-800 border-t border-slate-600">
        <View className="flex-1 bg-slate-700" />
        <View className="w-10 bg-slate-500" />
        <View className="flex-1 bg-slate-700" />
      </View>
    </View>
  );
}
