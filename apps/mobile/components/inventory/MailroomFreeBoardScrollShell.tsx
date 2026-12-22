import React from 'react';
import { ScrollView, View } from 'react-native';

/** Bidirectional scroll around a sized canvas (native + web). */
export function MailroomFreeBoardScrollShell({
  canvasWidth,
  canvasHeight,
  children,
}: {
  canvasWidth: number;
  canvasHeight: number;
  children: React.ReactNode;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator
      showsVerticalScrollIndicator={false}
      nestedScrollEnabled
      className="w-full flex-1"
      contentContainerStyle={{ flexGrow: 1 }}
    >
      <ScrollView
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={{ width: canvasWidth }}
        contentContainerStyle={{
          minHeight: canvasHeight,
          paddingBottom: 16,
        }}
      >
        <View style={{ width: canvasWidth, minHeight: canvasHeight }}>{children}</View>
      </ScrollView>
    </ScrollView>
  );
}