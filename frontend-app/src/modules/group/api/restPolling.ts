import { useEffect, useLayoutEffect, useRef } from 'react';
import { realtime } from '../../core/realtime/client';
import { createResources, type Refresh } from '../../../../../frontend-web/src/modules/core/realtime/resources';

const polling = createResources(realtime);
export const singleFlight = polling.singleFlight;
export const pollingDiagnostics = polling.diagnostics;
export const refreshResource = polling.refreshResource;

export function usePolledResource<T>(
  key: string | undefined, interval: number, load: (refresh: Refresh) => Promise<T>,
  onValue: (value: T) => void, onError?: (error: unknown) => void,
) {
  const latest = useRef({ key, load, onValue, onError });
  useLayoutEffect(() => { latest.current = { key, load, onValue, onError }; }, [key, load, onValue, onError]);
  useEffect(() => {
    if (!key) return;
    return polling.attach(key, {
      interval, load: request => latest.current.load(request),
      update: value => { if (latest.current.key === key) latest.current.onValue(value as T); },
      error: error => { if (latest.current.key === key) latest.current.onError?.(error); },
    });
  }, [interval, key]);
}
