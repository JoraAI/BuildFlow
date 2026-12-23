import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MailroomColumnId } from './mailroom-queue-lanes';
import type { WorkflowDockState } from './workflow-dock-state';
import { receivingBoxLidOpenTarget } from './mailroom-receiving-box-lid';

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

const STATION_MIN_HEIGHT = 172;
const BIN_SCENE_HEIGHT = 124;
/** Hinge opens toward the user (~55°), matching mailroom reference art. */
const LID_OPEN_DEG = -56;

function destinationIcon(destination: MailroomColumnId): keyof typeof Ionicons.glyphMap {
  if (destination === 'po') return 'file-tray-full-outline';
  if (destination === 'packing') return 'cube-outline';
  if (destination === 'dispatched') return 'checkmark-done-outline';
  if (destination === 'partial_dispatched') return 'git-branch-outline';
  return 'archive-outline';
}

/** Frosted receiving can with hinged lid, cavity glow, and front label (mobile PO drag). */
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
  const sparkPulse = useRef(new Animated.Value(0)).current;

  const isVisible = state !== 'hidden';
  const lidTarget = receivingBoxLidOpenTarget(state);
  const isReceiving = state === 'receiving' || state === 'po-entering' || state === 'consuming';
  const highlighted = active || isReceiving || state === 'accepted';

  useEffect(() => {
    Animated.timing(lidOpen, {
      toValue: lidTarget,
      duration: lidTarget === 1 ? 420 : 380,
      easing: lidTarget === 1 ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [lidTarget, lidOpen]);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(lift, {
        toValue: highlighted ? 1 : 0,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(receiveGlow, {
        toValue: state === 'consuming' ? 1 : isReceiving ? 0.72 : highlighted ? 0.35 : 0,
        duration: 260,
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
      Animated.loop(
        Animated.sequence([
          Animated.timing(sparkPulse, { toValue: 1, duration: 900, useNativeDriver: true }),
          Animated.timing(sparkPulse, { toValue: 0.25, duration: 900, useNativeDriver: true }),
        ]),
      ),
    ]).start();
  }, [state, isReceiving, highlighted, lift, receiveGlow, successPulse, errorPulse, sparkPulse]);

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

  const scale = lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1.03] });
  const translateY = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -8] });

  const icon = destinationIcon(destination);
  const hingeMetal = '#cbd5e1';
  const binBody = '#ffffff';
  const binShadow = highlighted ? tone : '#64748b';

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        flex: 1,
        minWidth: 0,
        maxWidth: 340,
        minHeight: STATION_MIN_HEIGHT,
        alignSelf: 'center',
        opacity: isVisible ? 1 : 0,
        transform: [{ scale }, { translateY }],
      }}
    >
      <View
        ref={(node) => {
          onRef?.(node);
        }}
        onLayout={measureHitTarget}
        style={{ width: '100%', paddingHorizontal: 2, paddingTop: 2 }}
      >
        <View
          ref={hitTargetRef}
          onLayout={measureHitTarget}
          style={{
            borderRadius: 22,
            backgroundColor: binBody,
            borderWidth: 1.5,
            borderColor: state === 'error' ? '#fecaca' : highlighted ? `${tone}66` : '#e2e8f0',
            paddingTop: 8,
            paddingBottom: 10,
            paddingHorizontal: 10,
            shadowColor: binShadow,
            shadowOpacity: highlighted ? 0.28 : 0.12,
            shadowRadius: highlighted ? 22 : 12,
            shadowOffset: { width: 0, height: highlighted ? 12 : 6 },
            elevation: highlighted ? 18 : 10,
          }}
        >
          <View className="flex-row items-center justify-end absolute right-3 top-2 z-10">
            <View
              className="rounded-full px-2 py-0.5"
              style={{
                backgroundColor: state === 'error' ? 'rgba(254,242,242,0.95)' : 'rgba(255,255,255,0.92)',
                borderWidth: 1,
                borderColor: state === 'error' ? '#fecaca' : `${tone}44`,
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

          <View style={{ height: BIN_SCENE_HEIGHT, marginTop: 4, overflow: 'visible' }}>
            {/* Rear wall + interior well */}
            <View
              style={{
                position: 'absolute',
                left: 4,
                right: 4,
                top: 18,
                bottom: 36,
                borderRadius: 16,
                backgroundColor: '#f1f5f9',
                borderWidth: 1,
                borderColor: '#e2e8f0',
              }}
            />
            <View
              style={{
                position: 'absolute',
                left: 10,
                right: 10,
                top: 26,
                bottom: 44,
                borderRadius: 12,
                backgroundColor: cavityTint,
                borderWidth: 1,
                borderColor: 'rgba(148, 163, 184, 0.45)',
              }}
            />
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 12,
                right: 12,
                top: 30,
                bottom: 48,
                borderRadius: 10,
                backgroundColor: tone,
                opacity: receiveGlow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.42] }),
              }}
            />
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 18,
                right: 18,
                top: 38,
                bottom: 56,
                borderRadius: 8,
                backgroundColor: '#ecfeff',
                opacity: receiveGlow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.85] }),
              }}
            />

            {/* Hinge pins */}
            <View
              style={{
                position: 'absolute',
                left: 14,
                top: 20,
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: hingeMetal,
                borderWidth: 1,
                borderColor: '#94a3b8',
              }}
            />
            <View
              style={{
                position: 'absolute',
                right: 14,
                top: 20,
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: hingeMetal,
                borderWidth: 1,
                borderColor: '#94a3b8',
              }}
            />

            {/* Hinged lid */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 8,
                right: 8,
                top: 8,
                height: 36,
                ...(Platform.OS === 'web' ? ({ transformOrigin: '50% 100%' } as object) : null),
                transform: [{ perspective: 640 }, { rotateX: lidRotate }],
              }}
            >
              <View
                style={{
                  flex: 1,
                  borderRadius: 14,
                  backgroundColor: lidTint,
                  borderWidth: 1.5,
                  borderColor: highlighted ? tone : '#cbd5e1',
                  shadowColor: '#0f172a',
                  shadowOpacity: highlighted ? 0.22 : 0.12,
                  shadowRadius: highlighted ? 10 : 5,
                  shadowOffset: { width: 0, height: 4 },
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: '52%',
                    backgroundColor: '#e0f2fe',
                    borderTopWidth: 1,
                    borderTopColor: 'rgba(186, 230, 253, 0.9)',
                  }}
                />
                <View
                  style={{
                    position: 'absolute',
                    left: 10,
                    right: 10,
                    top: 6,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: 'rgba(255,255,255,0.85)',
                  }}
                />
              </View>
            </Animated.View>

            {highlighted ? (
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  right: 6,
                  top: 4,
                  opacity: sparkPulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }),
                  transform: [{ rotate: '12deg' }],
                }}
              >
                <Text style={{ color: tone, fontSize: 14, fontWeight: '800' }}>✦</Text>
              </Animated.View>
            ) : null}

            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 16,
                right: 16,
                bottom: 38,
                height: 3,
                borderRadius: 2,
                backgroundColor: tone,
                opacity: receiveGlow.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.95] }),
                shadowColor: tone,
                shadowOpacity: 0.9,
                shadowRadius: 8,
                shadowOffset: { width: 0, height: 0 },
              }}
            />

            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                right: 8,
                top: 6,
                opacity: successPulse,
                transform: [{ scale: successPulse.interpolate({ inputRange: [0, 1], outputRange: [0.65, 1] }) }],
              }}
            >
              <Ionicons name="checkmark-circle" size={20} color="#10b981" />
            </Animated.View>
            <Animated.View pointerEvents="none" style={{ position: 'absolute', right: 8, top: 6, opacity: errorPulse }}>
              <Ionicons name="alert-circle" size={20} color="#ef4444" />
            </Animated.View>
          </View>

          {/* Front label (reference: on the bin body) */}
          <View className="flex-row items-center gap-2.5 px-1 pt-1">
            <View
              className="w-10 h-10 rounded-2xl items-center justify-center"
              style={{
                backgroundColor: `${tone}18`,
                borderWidth: 1,
                borderColor: `${tone}33`,
              }}
            >
              <Ionicons name={icon} size={20} color={tone} />
            </View>
            <View className="flex-1 min-w-0 pr-12">
              <Text className="text-[13px] font-bold text-slate-900" numberOfLines={1}>
                {label}
              </Text>
              <Text className="text-[10px] text-slate-600 mt-0.5" numberOfLines={1}>
                {description}
              </Text>
            </View>
          </View>
        </View>
      </View>
    </Animated.View>
  );
}