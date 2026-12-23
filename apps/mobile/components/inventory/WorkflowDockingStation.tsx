import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomColumnId } from './mailroom-queue-lanes';

export type WorkflowDockState =
  | 'hidden' | 'entering' | 'idle' | 'receiving' | 'po-entering'
  | 'consuming' | 'closing' | 'accepted' | 'error';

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

export function WorkflowDockingStation({
  destination, label, description, tone, active, state, onMeasured, onRef,
}: Props) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const apertureRef = useRef<View>(null);
  const measureFrame = useRef<number | null>(null);
  const lidProgress = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;
  const success = useRef(new Animated.Value(0)).current;
  const failure = useRef(new Animated.Value(0)).current;

  const isReceiving = state === 'receiving' || state === 'po-entering' || state === 'consuming';
  const isVisible = state !== 'hidden';

  useEffect(() => {
    const animation = Animated.parallel([
      Animated.spring(lidProgress, {
        toValue: isReceiving ? 1 : 0,
        speed: isReceiving ? 18 : 13,
        bounciness: isReceiving ? 5 : 2,
        useNativeDriver: true,
      }),
      Animated.timing(glow, {
        toValue: state === 'consuming' ? 1 : isReceiving ? 0.55 : 0,
        duration: 220,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(success, { toValue: state === 'accepted' ? 1 : 0, duration: 220, useNativeDriver: true }),
      Animated.timing(failure, { toValue: state === 'error' ? 1 : 0, duration: 180, useNativeDriver: true }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [state, isReceiving, lidProgress, glow, success, failure]);

  const measure = () => {
    if (measureFrame.current != null) cancelAnimationFrame(measureFrame.current);
    measureFrame.current = requestAnimationFrame(() => {
      measureFrame.current = null;
      apertureRef.current?.measureInWindow((left, top, width, height) => {
        if (width > 0 && height > 0) onMeasured?.({ left, top, right: left + width, bottom: top + height });
      });
    });
  };

  useEffect(() => {
    measure();
    return () => {
      if (measureFrame.current != null) cancelAnimationFrame(measureFrame.current);
      measureFrame.current = null;
    };
  }, [state, windowWidth, windowHeight, active]);

  const lidAngle = lidProgress.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-55deg'] });
  const lidLift = lidProgress.interpolate({ inputRange: [0, 1], outputRange: [0, -5] });
  const glowOpacity = glow.interpolate({ inputRange: [0, 1], outputRange: [0.05, 0.5] });
  const successOpacity = success.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const failureOpacity = failure.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });

  const icon = destination === 'packing' ? 'cube-outline' : destination === 'dispatched' ? 'truck-outline' : 'layers-outline';
  const accent = destination === 'dispatched' ? '#059669' : destination === 'partial-dispatched' ? '#d97706' : tone;

  return (
    <View
      ref={onRef}
      onLayout={measure}
      pointerEvents="none"
      className="flex-1 overflow-hidden rounded-[18px] border"
      style={{
        height: STATION_HEIGHT,
        backgroundColor: '#f8fafc',
        borderColor: state === 'error' ? '#ef4444' : active ? accent : '#cbd5e1',
        borderWidth: active || state === 'error' ? 2 : 1,
        shadowColor: accent,
        shadowOpacity: active || isReceiving ? 0.24 : 0.08,
        shadowRadius: active || isReceiving ? 14 : 5,
        shadowOffset: { width: 0, height: 3 },
        elevation: active ? 7 : 2,
        opacity: isVisible ? 1 : 0,
      }}
    >
      <View className="flex-row items-center justify-between px-3 pt-2.5">
        <View className="flex-row items-center gap-2">
          <View className="w-8 h-8 rounded-xl items-center justify-center border" style={{ backgroundColor: destination === 'dispatched' ? '#ecfdf5' : '#fff7ed', borderColor: destination === 'dispatched' ? '#a7f3d0' : '#fed7aa' }}>
            <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={17} color={accent} />
          </View>
          <View>
            <Text className="text-[11px] font-bold text-slate-900">{label}</Text>
            <Text className="text-[9px] text-slate-500">{description}</Text>
          </View>
        </View>
        <View className="rounded-full px-2 py-1 border" style={{ backgroundColor: isReceiving ? '#ecfdf5' : '#f1f5f9', borderColor: isReceiving ? '#a7f3d0' : '#e2e8f0' }}>
          <Text className="text-[8px] font-bold tracking-wide" style={{ color: state === 'error' ? '#dc2626' : state === 'accepted' ? '#047857' : isReceiving ? accent : '#64748b' }}>
            {state === 'error' ? 'RETRY' : state === 'accepted' ? 'DONE' : state === 'po-entering' || state === 'consuming' ? 'RECEIVING' : isReceiving ? 'OPEN' : active ? 'TARGET' : 'READY'}
          </Text>
        </View>
      </View>

      <View
        ref={apertureRef}
        onLayout={measure}
        className="mx-3 mt-2 flex-1 rounded-xl overflow-hidden border"
        style={{ borderColor: isReceiving ? accent : '#cbd5e1', backgroundColor: '#eaf1f6', height: 70 }}
      >
        <Animated.View pointerEvents="none" className="absolute inset-0" style={{ backgroundColor: destination === 'dispatched' ? '#a7f3d0' : '#fed7aa', opacity: glowOpacity }} />

        {/* Receiving bin body: broad, light front wall and visible inner cavity. */}
        <View className="absolute left-3 right-3 bottom-1 h-10 rounded-b-xl border-2 overflow-hidden" style={{ backgroundColor: '#dbe7ef', borderColor: '#8da3b5' }}>
          <View className="absolute left-2 right-2 top-1 h-1 rounded-full" style={{ backgroundColor: '#b4c6d4' }} />
          <View className="absolute left-0 right-0 bottom-0 h-2" style={{ backgroundColor: '#c4d3df' }} />
          <View className="absolute self-center top-2 w-1 h-5 rounded-full" style={{ backgroundColor: '#7890a3' }} />
        </View>

        {/* Wide lid rotates around the rear hinge. The large face makes the
            open angle legible at phone width (rather than a tiny lid strip). */}
        <View className="absolute left-3 right-3 bottom-[48px] h-1 rounded-full" style={{ backgroundColor: '#647b8d', zIndex: 4 }} />
        <Animated.View
          pointerEvents="none"
          className="absolute left-3 right-3 bottom-[48px] h-7 rounded-t-xl border-2 items-center justify-center"
          style={{
            zIndex: 5,
            transform: [{ perspective: 260 }, { translateY: lidLift }, { rotateX: lidAngle }],
            backgroundColor: isReceiving ? '#d1fae5' : '#cbd8e2',
            borderColor: isReceiving ? '#059669' : '#8197a8',
            shadowColor: accent,
            shadowOpacity: isReceiving ? 0.45 : 0.18,
            shadowRadius: 7,
            elevation: 9,
          }}
        >
          <View className="w-12 h-1 rounded-full" style={{ backgroundColor: isReceiving ? '#047857' : '#71879a' }} />
          <View className="absolute left-2 right-2 bottom-1 h-px" style={{ backgroundColor: '#ffffff' }} />
        </Animated.View>
        <View className="absolute left-5 bottom-[45px] w-2.5 h-2.5 rounded-full border-2 border-white" style={{ backgroundColor: '#647b8d', zIndex: 6 }} />
        <View className="absolute right-5 bottom-[45px] w-2.5 h-2.5 rounded-full border-2 border-white" style={{ backgroundColor: '#647b8d', zIndex: 6 }} />

        <Animated.View pointerEvents="none" className="absolute right-2 top-2" style={{ opacity: successOpacity }}>
          <Ionicons name="checkmark-circle" size={19} color="#059669" />
        </Animated.View>
        <Animated.View pointerEvents="none" className="absolute right-2 top-2" style={{ opacity: failureOpacity }}>
          <Ionicons name="alert-circle" size={19} color="#dc2626" />
        </Animated.View>
      </View>

      <View className="h-2 flex-row border-t" style={{ backgroundColor: '#cbd5e1', borderTopColor: '#94a3b8' }}>
        <View className="flex-1" style={{ backgroundColor: '#dbe4eb' }} />
        <View className="w-10" style={{ backgroundColor: '#9aabba' }} />
        <View className="flex-1" style={{ backgroundColor: '#dbe4eb' }} />
      </View>
    </View>
  );
}
