import React from 'react';
import { Image, type ImageProps } from 'expo-image';
import { API_BASE_URL } from '../../auth/api/authApi';

type Props = Omit<ImageProps, 'source' | 'cachePolicy'> & { uri: string };

export function PublicAvatarImage({ uri, ...props }: Props) {
  let publicUpload = false;
  try {
    const url = new URL(uri);
    publicUpload = url.origin === new URL(API_BASE_URL).origin
      && url.pathname.startsWith('/uploads/avatars/')
      && !url.search;
  } catch {
    // Local or bundled sources do not need a persistent network cache.
  }
  return (
    <Image
      {...props}
      source={uri}
      recyclingKey={uri}
      contentFit="cover"
      cachePolicy={publicUpload ? 'memory-disk' : 'none'}
    />
  );
}
