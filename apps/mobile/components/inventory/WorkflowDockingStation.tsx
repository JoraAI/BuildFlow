import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomColumnId } from './mailroom-queue-lanes';
import type { WorkflowDockState } from './workflow-dock-state';
import { mailroomGlassSurface } from './mailroom-glass-surface';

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

const CHIP_MIN_HEIGHT = 76;

/**
 * Floating glass drop target shown during mobile PO drag (no bin/box chrome).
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
  const hitRef = useRef<View | null>(null);
  const measureFrame = useRef<number | null>(null);
  const lift = useRef(new Animated.Value(0)).current;
  const successPulse = useRef(new Animated.Value(0)).current;
  const errorPulse = useRef(new Animated.Value(0)).current;

  const isVisible = state !== 'hidden';
  const isReceiving = state === 'receiving' || state === 'po-entering' || state === 'consuming';
  const highlighted = active || isReceiving || state === 'accepted';

  useEffect(() => {
    Animated.parallel([
      Animated.timing(lift, {
        toValue: highlighted ? 1 : 0,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(successPulse, {
        toValue: state === 'accepted' ? 1 : 0,
        duration: 240,
        useNativeDriver: true,
      }),
      Animated.timing(errorPulse, {
        toValue: state === 'error' ? 1 : 0,
        duration: 200,
        useNativeDriver: true,
      }),
    ]).start();
  }, [state, highlighted, lift, successPulse, errorPulse]);

  const icon =
    destination === 'packing'
      ? 'cube-outline'
      : destination === 'dispatched'
        ? 'checkmark-done-outline'
        : 'git-branch-outline';

  const measureHitTarget = () => {
    if (measureFrame.current != null) cancelAnimationFrame(measureFrame.current);
    measureFrame.current = requestAnimationFrame(() => {
      measureFrame.current = null;
      hitRef.current?.measureInWindow((left, top, width, height) => {
        if (width <= 0 || height <= 0) return;
        onMeasured?.({ left, top, right: left + width, bottom: top + height });
      });
    });
  };

  useEffect(() => {
    measureHitTarget();
    return () => {
      if (measureFrame.current != null) cancelAnimationFrame(measureFrame.current);
      measureFrame.current = null;
    };
  }, [state, windowWidth, windowHeight, active, highlighted]);

  const statusLabel =
    state === 'error'
      ? 'Try again'
      : state === 'accepted'
        ? 'Received'
        : isReceiving
          ? 'Drop'
          : 'Ready';

  const scale = lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1.03] });
  const translateY = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -4] });

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        flex: 1,
        minWidth: 0,
        maxWidth: '50%',
        minHeight: CHIP_MIN_HEIGHT,
        opacity: isVisible ? 1 : 0,
        transform: [{ scale }, { translateY }],
      }}
    >
      <View
        ref={(node) => {
          hitRef.current = node;
          onRef?.(node);
        }}
        onLayout={measureHitTarget}
        className="flex-1 rounded-2xl px-3 py-3"
        style={[
          mailroomGlassSurface(highlighted ? 'firm' : 'soft'),
          {
            shadowColor: tone,
            shadowOpacity: highlighted ? 0.22 : 0.08,
            shadowRadius: highlighted ? 16 : 8,
            shadowOffset: { width: 0, height: highlighted ? 8 : 4 },
            elevation: highlighted ? 14 : 6,
            borderColor: state === 'error' ? '#fca5a5' : highlighted ? `${tone}99` : 'rgba(255,255,255,0.72)',
            borderWidth: highlighted || state === 'error' ? 1.5 : 1,
          },
        ]}
      >
        <View className="flex-row items-center gap-2.5 flex-1">
          <View
            className="w-10 h-10 rounded-xl items-center justify-center"
            style={{ backgroundColor: `${tone}18`, borderWidth: 1, borderColor: `${tone}33` }}
          >
            <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={20} color={tone} />
          </View>
          <View className="flex-1 min-w-0">
            <Text className="text-[12px] font-bold text-slate-900" numberOfLines={1}>
              {label}
            </Text>
            <Text className="text-[10px] text-slate-600" numberOfLines={1}>
              {description}
            </Text>
            <Text className="text-[9px] font-semibold mt-0.5" style={{ color: state === 'error' ? '#b91c1c' : tone }}>
              {statusLabel}
            </Text>
          </View>
          <Animated.View style={{ opacity: successPulse, position: 'absolute', right: 8, top: 8 }}>
            <Ionicons name="checkmark-circle" size={18} color="#10b981" />
          </Animated.View>
          <Animated.View style={{ opacity: errorPulse, position: 'absolute', right: 8, top: 8 }}>
            <Ionicons name="alert-circle" size={18} color="#ef4444" />
          </Animated.View>
        </View>
      </View>
    </Animated.View>
  );
}