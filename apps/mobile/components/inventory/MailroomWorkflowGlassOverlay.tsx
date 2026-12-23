import React, { useEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { mailroomGlassBackdrop } from './mailroom-glass-surface';

type Props = {
  visible: boolean;
};

/** Frosted full-screen backdrop while a PO is dragged on mobile mailroom. */
export function MailroomWorkflowGlassOverlay({ visible }: Props) {
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(opacity, {
      toValue: visible ? 1 : 0,
      duration: visible ? 260 : 180,
      useNativeDriver: true,
    }).start();
  }, [visible, opacity]);

  if (!visible) return null;

  const layerStyle =
    Platform.OS === 'web'
      ? ({ ...StyleSheet.absoluteFillObject, position: 'fixed' } as object)
      : StyleSheet.absoluteFillObject;

  return (
    <Animated.View pointerEvents="none" style={[layerStyle, { opacity, zIndex: 0 }]}>
      <View style={[StyleSheet.absoluteFillObject, mailroomGlassBackdrop()]} />
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFillObject, { backgroundColor: 'rgba(15, 23, 42, 0.08)' }]}
      />
    </Animated.View>
  );
}