import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomColumnId } from './mailroom-queue-lanes';
import { receivingBoxLidOpenTarget } from './mailroom-receiving-box-lid';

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
  lidTint: string;
  cavityTint: string;
  active: boolean;
  state: WorkflowDockState;
  onMeasured?: (bounds: Bounds) => void;
  onRef?: (node: View | null) => void;
};

const STATION_HEIGHT = 158;
const BOX_SCENE_HEIGHT = 86;
const LID_OPEN_DEG = -50;

/**
 * Light receiving bin with a hinged lid. Lid openness is driven by workflow dock state only.
 */
export function WorkflowDockingStation({
  destination,
  label,
  description,
  tone,
  lidTint,
  cavityTint,
  active,
  state,
  onMeasured,
  onRef,
}: Props) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const hitTargetRef = useRef<View>(null);
  const measureFrame = useRef<number | null>(null);
  const lidOpen = useRef(new Animated.Value(0)).current;
  const receiveGlow = useRef(new Animated.Value(0)).current;
  const successPulse = useRef(new Animated.Value(0)).current;
  const errorPulse = useRef(new Animated.Value(0)).current;

  const isVisible = state !== 'hidden';
  const lidTarget = receivingBoxLidOpenTarget(state);
  const isReceiving = state === 'receiving' || state === 'po-entering' || state === 'consuming';

  useEffect(() => {
    Animated.timing(lidOpen, {
      toValue: lidTarget,
      duration: lidTarget === 1 ? 380 : 420,
      easing: lidTarget === 1 ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [lidTarget, lidOpen]);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(receiveGlow, {
        toValue: state === 'consuming' ? 1 : isReceiving ? 0.55 : 0,
        duration: 220,
        useNativeDriver: false,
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
  }, [state, isReceiving, receiveGlow, successPulse, errorPulse]);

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
      hitTargetRef.current?.measureInWindow((left, top, width, height) => {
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
  }, [state, windowWidth, windowHeight, active, lidTarget]);

  const lidRotate = lidOpen.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', `${LID_OPEN_DEG}deg`],
  });

  const statusLabel =
    state === 'error'
      ? 'Try again'
      : state === 'accepted'
        ? 'Received'
        : isReceiving
          ? 'Open'
          : 'Ready';

  return (
    <View
      ref={(node) => onRef?.(node)}
      onLayout={measureHitTarget}
      pointerEvents="none"
      className="rounded-[20px] border"
      style={{
        flex: 1,
        minWidth: 0,
        maxWidth: '100%',
        minHeight: STATION_HEIGHT,
        backgroundColor: '#f8fafc',
        borderColor: state === 'error' ? '#fca5a5' : active || isReceiving ? tone : '#e2e8f0',
        borderWidth: active || state === 'error' ? 2 : 1,
        shadowColor: tone,
        shadowOpacity: active || isReceiving ? 0.16 : 0.06,
        shadowRadius: active ? 14 : 6,
        shadowOffset: { width: 0, height: 4 },
        elevation: active ? 10 : 4,
        opacity: isVisible ? 1 : 0,
        overflow: 'visible',
      }}
    >
      <View className="flex-row items-center justify-between px-2.5 pt-2.5 pb-1.5">
        <View className="flex-row items-center gap-2 flex-1 min-w-0">
          <View
            className="w-8 h-8 rounded-xl items-center justify-center border"
            style={{ backgroundColor: lidTint, borderColor: `${tone}44` }}
          >
            <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={17} color={tone} />
          </View>
          <View className="flex-1 min-w-0">
            <Text className="text-[11px] font-bold text-slate-900" numberOfLines={1}>
              {label}
            </Text>
            <Text className="text-[9px] text-slate-600" numberOfLines={1}>
              {description}
            </Text>
          </View>
        </View>
        <View
          className="rounded-full px-2 py-0.5 border"
          style={{
            backgroundColor: state === 'error' ? '#fef2f2' : '#ffffff',
            borderColor: state === 'error' ? '#fecaca' : '#e2e8f0',
          }}
        >
          <Text
            className="text-[8px] font-bold tracking-wide"
            style={{ color: state === 'error' ? '#b91c1c' : tone }}
          >
            {statusLabel}
          </Text>
        </View>
      </View>

      <View
        ref={hitTargetRef}
        onLayout={measureHitTarget}
        style={{ height: BOX_SCENE_HEIGHT, marginHorizontal: 10, marginBottom: 10, overflow: 'visible' }}
      >
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 62,
            borderRadius: 12,
            backgroundColor: '#eef2f6',
            borderWidth: 1,
            borderColor: '#dbe3ec',
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: 6,
            right: 6,
            bottom: 4,
            height: 54,
            borderRadius: 10,
            backgroundColor: cavityTint,
            borderWidth: 1,
            borderColor: '#cbd5e1',
          }}
        />
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 8,
            right: 8,
            bottom: 8,
            height: 46,
            borderRadius: 8,
            backgroundColor: tone,
            opacity: receiveGlow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.22] }),
          }}
        />

        <View
          style={{
            position: 'absolute',
            left: 10,
            width: 10,
            bottom: 6,
            height: 48,
            backgroundColor: '#e2e8f0',
            borderTopLeftRadius: 6,
            borderBottomLeftRadius: 8,
            borderWidth: 1,
            borderColor: '#cbd5e1',
            transform: [{ skewY: '-6deg' }],
          }}
        />
        <View
          style={{
            position: 'absolute',
            right: 10,
            width: 10,
            bottom: 6,
            height: 48,
            backgroundColor: '#f1f5f9',
            borderTopRightRadius: 6,
            borderBottomRightRadius: 8,
            borderWidth: 1,
            borderColor: '#dbe3ec',
            transform: [{ skewY: '6deg' }],
          }}
        />

        <View
          style={{
            position: 'absolute',
            left: 14,
            right: 14,
            top: 36,
            height: 5,
            borderRadius: 3,
            backgroundColor: active || isReceiving ? tone : '#94a3b8',
            opacity: 0.85,
          }}
        />

        <Animated.View
          style={{
            position: 'absolute',
            left: 8,
            right: 8,
            top: 6,
            height: 34,
            ...(Platform.OS === 'web'
              ? ({ transformOrigin: '50% 100%' } as object)
              : null),
            transform: [{ perspective: 560 }, { rotateX: lidRotate }],
          }}
        >
          <View
            style={{
              flex: 1,
              borderRadius: 10,
              backgroundColor: lidTint,
              borderWidth: 1.5,
              borderColor: active || isReceiving ? tone : '#cbd5e1',
              shadowColor: '#64748b',
              shadowOpacity: 0.25,
              shadowRadius: 6,
              shadowOffset: { width: 0, height: 3 },
            }}
          >
            <View
              style={{
                position: 'absolute',
                left: 8,
                right: 8,
                bottom: 4,
                height: 3,
                borderRadius: 2,
                backgroundColor: 'rgba(255,255,255,0.65)',
              }}
            />
          </View>
        </Animated.View>

        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            right: 6,
            top: 4,
            opacity: successPulse,
            transform: [{ scale: successPulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
          }}
        >
          <Ionicons name="checkmark-circle" size={20} color="#10b981" />
        </Animated.View>
        <Animated.View pointerEvents="none" style={{ position: 'absolute', right: 6, top: 4, opacity: errorPulse }}>
          <Ionicons name="alert-circle" size={20} color="#ef4444" />
        </Animated.View>
      </View>
    </View>
  );
}