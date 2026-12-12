import React from 'react';
import { View } from 'react-native';
import { Button } from '@/components/ui';

type Props = {
  pickUpload: () => void | Promise<void>;
  pickPhoto: () => void | Promise<void>;
  size?: 'sm' | 'md';
  layout?: 'row' | 'stack';
};

export function InboundPoUploadButtons({ pickUpload, pickPhoto, size = 'sm', layout = 'row' }: Props) {
  return (
    <View className={layout === 'row' ? 'flex-row gap-2 flex-wrap' : 'gap-2'}>
      <Button label="Photo" variant="secondary" size={size} onPress={() => void pickPhoto()} />
      <Button label="Upload PO" variant="accent" size={size} onPress={() => void pickUpload()} />
    </View>
  );
}