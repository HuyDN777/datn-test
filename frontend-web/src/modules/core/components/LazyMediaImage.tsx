import { useEffect, useRef, useState, type CSSProperties, type ImgHTMLAttributes } from 'react';

type Props = ImgHTMLAttributes<HTMLImageElement> & { placeholderStyle?: CSSProperties; fallbackSrc?: string };

export function LazyMediaImage({ placeholderStyle, fallbackSrc, ...image }: Props) {
  const placeholder = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [failure, setFailure] = useState<{ primary?: string; source?: string }>();

  useEffect(() => {
    if (visible || !placeholder.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && entry.intersectionRatio > 0) {
        setVisible(true);
        observer.disconnect();
      }
    }, { threshold: 0.01 });
    observer.observe(placeholder.current);
    return () => observer.disconnect();
  }, [visible]);

  const primaryFailed = Boolean(failure && failure.primary === image.src);
  const source = primaryFailed && fallbackSrc ? fallbackSrc : image.src;
  const failed = primaryFailed && failure?.source === source;
  return visible && !failed
    ? <img {...image} src={source} decoding="async" onError={event => {
      setFailure({ primary: image.src, source });
      image.onError?.(event);
    }} />
    : <span ref={placeholder} className={image.className}
        style={{ display: 'block', ...placeholderStyle }}
        aria-hidden={!failed} aria-label={failed ? 'Không tải được ảnh' : undefined} />;
}
