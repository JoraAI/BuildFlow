import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Text, View, useWindowDimensions } from 'react-native';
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

const BIN_BODY_H = 52;
const BIN_MAX_W = 156;
const LID_H = 18;
/** Hinge at the left end of the back edge; lid swings in the screen plane. */
const LID_OPEN_DEG = -64;

function destinationIcon(destination: MailroomColumnId): keyof typeof Ionicons.glyphMap {
  if (destination === 'po') return 'file-tray-full-outline';
  if (destination === 'packing') return 'cube-outline';
  if (destination === 'dispatched') return 'checkmark-done-outline';
  if (destination === 'partial_dispatched') return 'git-branch-outline';
  return 'archive-outline';
}

/**
 * Compact floating glass bin — caption sits outside; no full-width white chrome.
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
      duration: lidTarget === 1 ? 380 : 340,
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
        toValue: state === 'consuming' ? 1 : isReceiving ? 0.85 : highlighted ? 0.4 : 0,
        duration: 240,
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

  const scale = lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] });
  const translateY = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -4] });

  const icon = destinationIcon(destination);
  const glassStrength = highlighted ? 'firm' : 'soft';

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        flexShrink: 1,
        minWidth: 0,
        maxWidth: BIN_MAX_W + 24,
        alignSelf: 'center',
        opacity: isVisible ? 1 : 0,
        transform: [{ scale }, { translateY }],
      }}
    >
      <View
        ref={(node) => {
          onRef?.(node);
          hitTargetRef.current = node;
        }}
        onLayout={measureHitTarget}
        style={{ alignItems: 'center', width: '100%' }}
      >
        <View
          style={[
            mailroomGlassSurface(glassStrength),
            {
              width: BIN_MAX_W,
              borderRadius: 16,
              paddingHorizontal: 10,
              paddingTop: 8,
              paddingBottom: 10,
              borderColor: state === 'error' ? '#fecaca' : highlighted ? `${tone}55` : 'rgba(255,255,255,0.55)',
              borderWidth: highlighted || state === 'error' ? 1.5 : 1,
              shadowColor: highlighted ? tone : '#0f172a',
              shadowOpacity: highlighted ? 0.18 : 0.08,
              shadowRadius: highlighted ? 16 : 10,
              shadowOffset: { width: 0, height: highlighted ? 10 : 6 },
              elevation: highlighted ? 12 : 6,
              overflow: 'visible',
            },
          ]}
        >
          <View className="absolute right-2 top-1.5 z-20">
            <View
              className="rounded-full px-2 py-px"
              style={{
                backgroundColor: 'rgba(255,255,255,0.75)',
                borderWidth: 1,
                borderColor: state === 'error' ? '#fecaca' : `${tone}35`,
              }}
            >
              <Text
                className="text-[7px] font-bold tracking-wide"
                style={{ color: state === 'error' ? '#b91c1c' : tone }}
              >
                {statusLabel}
              </Text>
            </View>
          </View>

          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: '22%',
              right: '22%',
              bottom: 4,
              height: 8,
              borderRadius: 999,
              backgroundColor: 'rgba(15, 23, 42, 0.08)',
            }}
          />

          <View style={{ width: '100%', height: BIN_BODY_H + LID_H + 4, overflow: 'visible' }}>
            <View
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                height: BIN_BODY_H,
                borderBottomLeftRadius: 12,
                borderBottomRightRadius: 12,
                borderTopLeftRadius: 8,
                borderTopRightRadius: 8,
                backgroundColor: 'rgba(255, 255, 255, 0.42)',
                borderWidth: 1,
                borderColor: highlighted ? `${tone}77` : 'rgba(203, 213, 225, 0.9)',
              }}
            >
              <View
                style={{
                  position: 'absolute',
                  left: -1,
                  right: -1,
                  top: -2,
                  height: 5,
                  borderRadius: 4,
                  backgroundColor: 'rgba(255, 255, 255, 0.85)',
                  borderWidth: 1,
                  borderColor: highlighted ? `${tone}55` : '#e2e8f0',
                }}
              />
              <View
                style={{
                  position: 'absolute',
                  left: 7,
                  right: 7,
                  top: 7,
                  bottom: 8,
                  borderRadius: 7,
                  backgroundColor: '#334155',
                  borderWidth: 1,
                  borderColor: '#1e293b',
                }}
              />
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 9,
                  right: 9,
                  top: 9,
                  bottom: 10,
                  borderRadius: 6,
                  backgroundColor: cavityTint,
                  opacity: receiveGlow.interpolate({ inputRange: [0, 1], outputRange: [0.15, 0.95] }),
                }}
              />
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 12,
                  right: 12,
                  top: 12,
                  bottom: 13,
                  borderRadius: 4,
                  backgroundColor: tone,
                  opacity: receiveGlow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.35] }),
                }}
              />
            </View>

            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: 0,
                height: LID_H,
                zIndex: 5,
                transformOrigin: '0% 100%',
                transform: [{ rotate: lidRotate }],
              }}
            >
              <View
                style={{
                  flex: 1,
                  borderRadius: 9,
                  backgroundColor: lidTint,
                  borderWidth: 1,
                  borderColor: highlighted ? tone : '#cbd5e1',
                  shadowColor: '#0f172a',
                  shadowOpacity: 0.1,
                  shadowRadius: 4,
                  shadowOffset: { width: 0, height: 2 },
                }}
              >
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: 2,
                    bottom: -1,
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: '#e2e8f0',
                    borderWidth: 1,
                    borderColor: '#94a3b8',
                  }}
                />
                <View
                  style={{
                    position: 'absolute',
                    left: '38%',
                    right: '22%',
                    top: 4,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: '#e2e8f0',
                    borderWidth: 1,
                    borderColor: '#cbd5e1',
                  }}
                />
              </View>
            </Animated.View>

            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                right: -4,
                top: -2,
                opacity: successPulse,
                transform: [{ scale: successPulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
              }}
            >
              <Ionicons name="checkmark-circle" size={18} color="#10b981" />
            </Animated.View>
            <Animated.View
              pointerEvents="none"
              style={{ position: 'absolute', right: -4, top: -2, opacity: errorPulse }}
            >
              <Ionicons name="alert-circle" size={18} color="#ef4444" />
            </Animated.View>
          </View>
        </View>

        <View className="flex-row items-center gap-2 mt-2 px-1" style={{ maxWidth: BIN_MAX_W + 8 }}>
          <View
            className="w-7 h-7 rounded-lg items-center justify-center"
            style={{
              backgroundColor: 'rgba(255,255,255,0.55)',
              borderWidth: 1,
              borderColor: `${tone}28`,
            }}
          >
            <Ionicons name={icon} size={14} color={tone} />
          </View>
          <View className="flex-1 min-w-0">
            <Text className="text-[10px] font-bold text-slate-900" numberOfLines={1}>
              {label}
            </Text>
            <Text className="text-[9px] text-slate-600 mt-px" numberOfLines={1}>
              {description}
            </Text>
          </View>
        </View>
      </View>
    </Animated.View>
  );
}