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

const STATION_MIN_HEIGHT = 156;
const BIN_BODY_H = 76;
const BIN_WIDTH_PCT = '88%';
/** Lid swings in the screen plane (2D hinge along full width at the back edge). */
const LID_OPEN_DEG = -58;

function destinationIcon(destination: MailroomColumnId): keyof typeof Ionicons.glyphMap {
  if (destination === 'po') return 'file-tray-full-outline';
  if (destination === 'packing') return 'cube-outline';
  if (destination === 'dispatched') return 'checkmark-done-outline';
  if (destination === 'partial_dispatched') return 'git-branch-outline';
  return 'archive-outline';
}

/**
 * Premium 2D receiving bin on frosted glass — hinged lid only (no skewed 3D box).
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

  const scale = lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1.02] });
  const translateY = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -6] });

  const icon = destinationIcon(destination);
  const glassStrength = highlighted ? 'firm' : 'soft';

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        flex: 1,
        minWidth: 0,
        maxWidth: 320,
        minHeight: STATION_MIN_HEIGHT,
        alignSelf: 'center',
        opacity: isVisible ? 1 : 0,
        transform: [{ scale }, { translateY }],
      }}
    >
      <View
        ref={(node) => onRef?.(node)}
        onLayout={measureHitTarget}
        style={{ width: '100%', alignItems: 'center' }}
      >
        <View
          ref={hitTargetRef}
          onLayout={measureHitTarget}
          style={[
            mailroomGlassSurface(glassStrength),
            {
              width: '100%',
              borderRadius: 22,
              paddingTop: 12,
              paddingBottom: 12,
              paddingHorizontal: 14,
              borderColor: state === 'error' ? '#fecaca' : highlighted ? `${tone}55` : 'rgba(255,255,255,0.72)',
              borderWidth: highlighted || state === 'error' ? 1.5 : 1,
              shadowColor: highlighted ? tone : '#0f172a',
              shadowOpacity: highlighted ? 0.22 : 0.1,
              shadowRadius: highlighted ? 24 : 14,
              shadowOffset: { width: 0, height: highlighted ? 14 : 8 },
              elevation: highlighted ? 16 : 8,
            },
          ]}
        >
          <View className="absolute right-3 top-2.5 z-20">
            <View
              className="rounded-full px-2.5 py-0.5"
              style={{
                backgroundColor: 'rgba(255,255,255,0.88)',
                borderWidth: 1,
                borderColor: state === 'error' ? '#fecaca' : `${tone}40`,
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

          {/* Soft pool shadow under bin */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: '18%',
              right: '18%',
              top: BIN_BODY_H + 18,
              height: 14,
              borderRadius: 999,
              backgroundColor: 'rgba(15, 23, 42, 0.1)',
            }}
          />

          <View style={{ alignItems: 'center', width: '100%', paddingTop: 4, overflow: 'visible' }}>
            <View style={{ width: BIN_WIDTH_PCT, maxWidth: 248, height: BIN_BODY_H + 28, overflow: 'visible' }}>
              {/* Bin body — front-facing 2D wastebasket */}
              <View
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: BIN_BODY_H,
                  borderBottomLeftRadius: 18,
                  borderBottomRightRadius: 18,
                  borderTopLeftRadius: 10,
                  borderTopRightRadius: 10,
                  backgroundColor: '#f8fafc',
                  borderWidth: 1.5,
                  borderColor: highlighted ? `${tone}88` : '#cbd5e1',
                  shadowColor: '#0f172a',
                  shadowOpacity: 0.14,
                  shadowRadius: 10,
                  shadowOffset: { width: 0, height: 5 },
                  elevation: 6,
                }}
              >
                {/* Lip */}
                <View
                  style={{
                    position: 'absolute',
                    left: -1,
                    right: -1,
                    top: -3,
                    height: 8,
                    borderRadius: 6,
                    backgroundColor: '#ffffff',
                    borderWidth: 1,
                    borderColor: highlighted ? `${tone}66` : '#e2e8f0',
                  }}
                />
                {/* Interior opening */}
                <View
                  style={{
                    position: 'absolute',
                    left: 10,
                    right: 10,
                    top: 10,
                    bottom: 12,
                    borderRadius: 10,
                    backgroundColor: '#334155',
                    borderWidth: 1,
                    borderColor: '#1e293b',
                  }}
                />
                <Animated.View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: 12,
                    right: 12,
                    top: 12,
                    bottom: 14,
                    borderRadius: 8,
                    backgroundColor: cavityTint,
                    opacity: receiveGlow.interpolate({ inputRange: [0, 1], outputRange: [0.15, 0.95] }),
                  }}
                />
                <Animated.View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: 16,
                    right: 16,
                    top: 16,
                    bottom: 18,
                    borderRadius: 6,
                    backgroundColor: tone,
                    opacity: receiveGlow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.35] }),
                  }}
                />
              </View>

              {/* Hinged lid — full width; rotates in screen plane around bottom edge */}
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: 0,
                  height: 26,
                  zIndex: 5,
                  transformOrigin: '50% 100%',
                  transform: [{ rotate: lidRotate }],
                }}
              >
                <View
                  style={{
                    flex: 1,
                    borderRadius: 12,
                    backgroundColor: lidTint,
                    borderWidth: 1.5,
                    borderColor: highlighted ? tone : '#cbd5e1',
                    shadowColor: '#0f172a',
                    shadowOpacity: highlighted ? 0.2 : 0.12,
                    shadowRadius: 8,
                    shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: 6,
                      bottom: -1,
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: '#e2e8f0',
                      borderWidth: 1,
                      borderColor: '#94a3b8',
                    }}
                  />
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      right: 6,
                      bottom: -1,
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: '#e2e8f0',
                      borderWidth: 1,
                      borderColor: '#94a3b8',
                    }}
                  />
                  <View
                    style={{
                      position: 'absolute',
                      left: '36%',
                      right: '36%',
                      top: 5,
                      height: 5,
                      borderRadius: 3,
                      backgroundColor: '#e2e8f0',
                      borderWidth: 1,
                      borderColor: '#cbd5e1',
                    }}
                  />
                  <View
                    style={{
                      position: 'absolute',
                      left: 8,
                      right: 8,
                      bottom: 4,
                      height: 3,
                      borderRadius: 2,
                      backgroundColor: 'rgba(255,255,255,0.7)',
                    }}
                  />
                </View>
              </Animated.View>

              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  right: -2,
                  top: -4,
                  opacity: successPulse,
                  transform: [{ scale: successPulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
                }}
              >
                <Ionicons name="checkmark-circle" size={22} color="#10b981" />
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                style={{ position: 'absolute', right: -2, top: -4, opacity: errorPulse }}
              >
                <Ionicons name="alert-circle" size={22} color="#ef4444" />
              </Animated.View>
            </View>
          </View>

          <View className="flex-row items-center gap-2.5 mt-3 px-0.5">
            <View
              className="w-9 h-9 rounded-xl items-center justify-center"
              style={{
                backgroundColor: `${tone}14`,
                borderWidth: 1,
                borderColor: `${tone}30`,
              }}
            >
              <Ionicons name={icon} size={18} color={tone} />
            </View>
            <View className="flex-1 min-w-0 pr-10">
              <Text className="text-[12px] font-bold text-slate-900" numberOfLines={1}>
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