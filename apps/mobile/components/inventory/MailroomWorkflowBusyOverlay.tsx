import React from 'react';
import { View, Text, ActivityIndicator, Platform, StyleSheet, Pressable } from 'react-native';

type Props = {
  visible: boolean;
  message?: string;
};

const WEB_FULL_VIEWPORT: object =
  Platform.OS === 'web'
    ? {
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: '100vw',
        height: '100vh',
        // Above app shell, sidebars, and mailroom sticky headers on web.
        zIndex: 2147483000,
      }
    : {};

/** Blocks interaction while mailroom lane moves / board refresh are in flight. */
export function MailroomWorkflowBusyOverlay({ visible, message = 'Updating mailroom…' }: Props) {
  if (!visible) return null;

  const layer = (
    <Pressable
      accessibilityLabel={message}
      onPress={() => {}}
      style={[
        Platform.OS === 'web' ? WEB_FULL_VIEWPORT : StyleSheet.absoluteFillObject,
        {
          elevation: 99990,
          backgroundColor: 'rgba(15, 23, 42, 0.35)',
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: 24,
        },
      ]}
    >
      <View className="bg-card rounded-2xl px-6 py-5 items-center border border-border shadow-lg max-w-xs">
        <ActivityIndicator size="large" />
        <Text className="text-sm font-semibold text-text mt-3 text-center">{message}</Text>
      </View>
    </Pressable>
  );

  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const { createPortal } = require('react-dom') as typeof import('react-dom');
    return createPortal(layer, document.body);
  }

  return layer;
}