import React from 'react';
import { Image, type ImageProps } from 'expo-image';

type Props = Omit<ImageProps, 'source' | 'cachePolicy'> & { uri: string };

export function PrivateMediaImage({ uri, ...props }: Props) {
  return <Image {...props} source={uri} recyclingKey={uri} cachePolicy="none" />;
}
