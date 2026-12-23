import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomColumnId } from './mailroom-queue-lanes';
import type { WorkflowDockState } from './workflow-dock-state';
import { receivingBoxLidOpenTarget } from './mailroom-receiving-box-lid';
import { mailroomGlassSurface } from './mailroom-glass-surface';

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

const STATION_MIN_HEIGHT = 148;
const BOX_SCENE_HEIGHT = 78;
const LID_OPEN_DEG = -48;

/**
 * Floating glass destination card with a hinged receiving-bin lid (mobile PO drag).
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
  const hitTargetRef = useRef<View | null>(null);
  const measureFrame = useRef<number | null>(null);
  const lidOpen = useRef(new Animated.Value(0)).current;
  const lift = useRef(new Animated.Value(0)).current;
  const receiveGlow = useRef(new Animated.Value(0)).current;
  const successPulse = useRef(new Animated.Value(0)).current;
  const errorPulse = useRef(new Animated.Value(0)).current;

  const isVisible = state !== 'hidden';
  const lidTarget = receivingBoxLidOpenTarget(state);
  const isReceiving = state === 'receiving' || state === 'po-entering' || state === 'consuming';
  const highlighted = active || isReceiving || state === 'accepted';

  useEffect(() => {
    Animated.timing(lidOpen, {
      toValue: lidTarget,
      duration: lidTarget === 1 ? 360 : 400,
      easing: lidTarget === 1 ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [lidTarget, lidOpen]);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(lift, {
        toValue: highlighted ? 1 : 0,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(receiveGlow, {
        toValue: state === 'consuming' ? 1 : isReceiving ? 0.5 : 0,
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
  }, [state, isReceiving, highlighted, lift, receiveGlow, successPulse, errorPulse]);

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
  }, [state, windowWidth, windowHeight, active, lidTarget, highlighted]);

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

  const scale = lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1.02] });
  const translateY = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -6] });

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: STATION_MIN_HEIGHT,
        opacity: isVisible ? 1 : 0,
        transform: [{ scale }, { translateY }],
      }}
    >
      <View
        ref={(node) => onRef?.(node)}
        onLayout={measureHitTarget}
        className="flex-1 rounded-[22px] pt-2.5 pb-2.5 px-2"
        style={[
          mailroomGlassSurface(highlighted ? 'firm' : 'soft'),
          {
            overflow: 'visible',
            shadowColor: tone,
            shadowOpacity: highlighted ? 0.2 : 0.09,
            shadowRadius: highlighted ? 18 : 10,
            shadowOffset: { width: 0, height: highlighted ? 10 : 5 },
            elevation: highlighted ? 16 : 8,
            borderColor: state === 'error' ? '#fca5a5' : highlighted ? `${tone}aa` : 'rgba(255,255,255,0.75)',
            borderWidth: highlighted || state === 'error' ? 1.5 : 1,
          },
        ]}
      >
        <View className="flex-row items-center justify-between px-1 pb-2">
          <View className="flex-row items-center gap-2 flex-1 min-w-0">
            <View
              className="w-8 h-8 rounded-xl items-center justify-center"
              style={{ backgroundColor: `${lidTint}cc`, borderWidth: 1, borderColor: `${tone}33` }}
            >
              <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={16} color={tone} />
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
            className="rounded-full px-2 py-0.5"
            style={{
              backgroundColor: state === 'error' ? 'rgba(254,242,242,0.9)' : 'rgba(255,255,255,0.72)',
              borderWidth: 1,
              borderColor: state === 'error' ? '#fecaca' : 'rgba(226,232,240,0.9)',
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
          style={{ height: BOX_SCENE_HEIGHT, marginHorizontal: 4, overflow: 'visible' }}
        >
          <View
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: 56,
              borderRadius: 14,
              backgroundColor: 'rgba(255,255,255,0.55)',
              borderWidth: 1,
              borderColor: 'rgba(226,232,240,0.85)',
            }}
          />
          <View
            style={{
              position: 'absolute',
              left: 5,
              right: 5,
              bottom: 3,
              height: 50,
              borderRadius: 11,
              backgroundColor: cavityTint,
              borderWidth: 1,
              borderColor: 'rgba(203,213,225,0.75)',
            }}
          />
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 7,
              right: 7,
              bottom: 6,
              height: 42,
              borderRadius: 9,
              backgroundColor: tone,
              opacity: receiveGlow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.2] }),
            }}
          />

          <View
            style={{
              position: 'absolute',
              left: 12,
              right: 12,
              top: 32,
              height: 4,
              borderRadius: 2,
              backgroundColor: highlighted ? tone : '#94a3b8',
              opacity: 0.75,
            }}
          />

          <Animated.View
            style={{
              position: 'absolute',
              left: 6,
              right: 6,
              top: 4,
              height: 30,
              ...(Platform.OS === 'web' ? ({ transformOrigin: '50% 100%' } as object) : null),
              transform: [{ perspective: 520 }, { rotateX: lidRotate }],
            }}
          >
            <View
              style={{
                flex: 1,
                borderRadius: 11,
                backgroundColor: lidTint,
                borderWidth: 1.5,
                borderColor: highlighted ? tone : 'rgba(203,213,225,0.95)',
                shadowColor: '#64748b',
                shadowOpacity: highlighted ? 0.28 : 0.14,
                shadowRadius: highlighted ? 8 : 4,
                shadowOffset: { width: 0, height: 3 },
              }}
            >
              <View
                style={{
                  position: 'absolute',
                  left: 6,
                  right: 6,
                  top: 5,
                  height: 3,
                  borderRadius: 2,
                  backgroundColor: 'rgba(255,255,255,0.72)',
                }}
              />
              <View
                style={{
                  position: 'absolute',
                  left: 10,
                  right: 10,
                  bottom: 5,
                  height: 2,
                  borderRadius: 1,
                  backgroundColor: 'rgba(15,23,42,0.06)',
                }}
              />
            </View>
          </Animated.View>

          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              right: 4,
              top: 2,
              opacity: successPulse,
              transform: [{ scale: successPulse.interpolate({ inputRange: [0, 1], outputRange: [0.65, 1] }) }],
            }}
          >
            <Ionicons name="checkmark-circle" size={18} color="#10b981" />
          </Animated.View>
          <Animated.View pointerEvents="none" style={{ position: 'absolute', right: 4, top: 2, opacity: errorPulse }}>
            <Ionicons name="alert-circle" size={18} color="#ef4444" />
          </Animated.View>
        </View>
      </View>
    </Animated.View>
  );
}