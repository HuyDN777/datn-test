import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import { PrivateMediaImage } from '../../core/components/PrivateMediaImage';

type Props = {
  uri: string;
  fallbackUri?: string;
  visible: boolean;
  width?: number;
  height?: number;
  onPress: () => void;
  onLongPress?: () => void;
  containerStyle: StyleProp<ViewStyle>;
  imageStyle: StyleProp<ImageStyle>;
};

const MAX_ACTIVE_LOADS = 4;
const waiting = new Set<() => void>();
let activeLoads = 0;

function reserveLoad(grant: () => void) {
  let active = false;
  const start = () => {
    waiting.delete(start);
    active = true;
    activeLoads++;
    grant();
  };
  if (activeLoads < MAX_ACTIVE_LOADS) start();
  else waiting.add(start);

  return () => {
    if (waiting.delete(start) || !active) return;
    active = false;
    activeLoads--;
    waiting.values().next().value?.();
  };
}

export function ChatAttachmentImage({
  uri, fallbackUri, visible, width, height, onPress, onLongPress, containerStyle, imageStyle,
}: Props) {
  const aspectRatio = width && height && width > 0 && height > 0
    ? Math.max(0.6, Math.min(1.8, width / height))
    : 4 / 3;
  const [failure, setFailure] = useState<{ primary: string; source: string }>();
  const primaryFailed = failure?.primary === uri;
  const source = primaryFailed && fallbackUri ? fallbackUri : uri;
  const failed = primaryFailed && failure?.source === source;
  const networkImage = /^https?:\/\//i.test(source);
  const request = useMemo(() => ({ primary: uri, source, visible }), [uri, source, visible]);
  const [granted, setGranted] = useState<typeof request>();
  const load = useRef<{ request: typeof request; release: () => void } | null>(null);
  useEffect(() => {
    if (!networkImage || !request.visible || failed) return;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const release = reserveLoad(() => {
      setGranted(request);
      timeout = setTimeout(() => {
        setFailure(request);
        release();
      }, 15_000);
    });
    const slot = { request, release: () => {
      clearTimeout(timeout);
      release();
    } };
    load.current = slot;
    return () => {
      slot.release();
      if (load.current === slot) load.current = null;
    };
  }, [failed, networkImage, request]);

  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Xem ảnh đính kèm"
      onPress={onPress} onLongPress={onLongPress} style={[containerStyle, { aspectRatio }]}>
      {failed && <Text accessibilityRole="text">Không tải được ảnh</Text>}
      {!failed && (!networkImage || (visible && granted === request)) && (
        <PrivateMediaImage key={source} uri={source} style={imageStyle} contentFit="cover"
          onError={() => {
            setFailure(request);
            if (load.current?.request === request) load.current.release();
          }}
          onLoadEnd={() => {
            if (load.current?.request === request) load.current.release();
          }}
        />
      )}
    </Pressable>
  );
}
