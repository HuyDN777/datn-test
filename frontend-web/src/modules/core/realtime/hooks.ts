import { useEffect, useLayoutEffect, useRef } from 'react';
import { realtime } from './client';

export function useTypingReporter(groupId: string | undefined, draft: string,
                                  fallback: (groupId: string, typing: boolean) => Promise<void>) {
  const report = useRef<(draft: string) => void>(() => {});
  useEffect(() => {
    if (!groupId) return;
    let last = 0;
    let typing = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = (value: boolean) => {
      if (!realtime.isForeground() || realtime.isRevoked(groupId)) return;
      if (!realtime.reportTyping(groupId, value)) void fallback(groupId, value);
    };
    const stop = (send: boolean) => {
      clearTimeout(timer);
      if (!typing) return;
      typing = false;
      last = 0;
      if (send) publish(false);
    };
    report.current = (value) => {
      if (!value.trim()) { stop(true); return; }
      if (!realtime.isForeground() || realtime.isRevoked(groupId)) return;
      const now = Date.now();
      if (!typing || now - last >= 2500) {
        typing = true;
        last = now;
        publish(true);
      }
      clearTimeout(timer);
      timer = setTimeout(() => stop(true), 1600);
    };
    const unsubscribe = realtime.subscribe((hint) => {
      if (hint === 'session' || (hint === 'state' && !realtime.isForeground())
        || (typeof hint === 'object' && hint.eventType === 'group.access.revoked' && hint.groupId === groupId)) stop(false);
    });
    return () => { unsubscribe(); stop(true); report.current = () => {}; };
  }, [fallback, groupId]);
  useEffect(() => { report.current(draft); }, [draft, fallback, groupId]);
}

export function useGroupRevocation(onRevoked: (groupId: string) => void, onSession?: () => void) {
  const callback = useRef({ onRevoked, onSession });
  useLayoutEffect(() => { callback.current = { onRevoked, onSession }; }, [onRevoked, onSession]);
  useEffect(() => realtime.subscribe(hint => {
    if (hint === 'session') callback.current.onSession?.();
    if (typeof hint === 'object' && hint.eventType === 'group.access.revoked' && hint.groupId) {
      callback.current.onRevoked(hint.groupId);
    }
  }), []);
}
