import React from 'react';
import { View } from 'react-native';
import { Button } from '@/components/ui';

type Props = {
  onUpload: () => void | Promise<void>;
  size?: 'sm' | 'md';
  layout?: 'row' | 'stack';
  label?: string;
};

/** Single entry: PDF, images, Excel, CSV, and text PO files. */
export function InboundPoUploadButtons({
  onUpload,
  size = 'sm',
  layout = 'row',
  label = 'Upload PO',
}: Props) {
  return (
    <View className={layout === 'row' ? 'flex-row gap-2 flex-wrap' : 'gap-2'}>
      <Button label={label} variant="accent" size={size} onPress={() => void onUpload()} />
    </View>
  );
}