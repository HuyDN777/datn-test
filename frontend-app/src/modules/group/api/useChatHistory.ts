import { useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { groupApi, type GroupMessageResponse } from './groupApi';
import { singleFlight, usePolledResource } from './restPolling';
import { compareMessages, HISTORY_LIMIT, reconcileHistory, type HistoryState } from '../../../../../frontend-web/src/modules/core/realtime/history';
import { realtime } from '../../core/realtime/client';
import { reuseChatAttachmentUrls } from './chatAttachmentUrls';
import { authStorage } from '../../auth/api/authApi';

export function useChatHistory(
  userId: string | undefined, groupId: string | undefined, interval: number,
  setMessages: Dispatch<SetStateAction<GroupMessageResponse[]>>,
) {
  const key = userId && groupId ? `room:${userId}:${groupId}` : undefined;
  const sessionEpoch = authStorage.sessionEpoch();
  const latest = useRef<HistoryState & { key?: string } | undefined>(undefined);
  const olderRequest = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => {
    const view = { key, cursor: null, active: true, paging: false, paged: false, rev: 0, lastHead: [], count: 0 };
    latest.current = view;
    // Clear the previous room before the new screen can render its messages.
    setMessages([]);
    return () => { olderRequest.current?.abort(); latest.current = undefined; };
  }, [key, sessionEpoch, setMessages]);

  usePolledResource(key, interval, (request) => {
    const view = latest.current;
    if (!view || view.key !== key) return Promise.reject(new Error('Chat room changed'));
    return reconcileHistory(request, view, {
      page: (cursor, signal) => groupApi.getChatHistory(groupId!, cursor, signal),
      message: (id, signal) => groupApi.getChatMessage(groupId!, id, signal),
    });
  }, (page) => {
    const view = latest.current;
    if (!view || view.key !== key) return;
    view.lastHead = page.head;
    const replace = page.replace || !view.paged;
    if (replace) {
      view.rev++;
      view.cursor = page.cursor;
      view.paged = page.pages > 1;
      view.oldest = page.items[0]?.id;
      view.count = page.items.length;
    }
    const oldest = page.items[0];
    setMessages(current => {
      const previous = new Map(current.map(item => [item.id, item]));
      const merged = new Map<string, GroupMessageResponse>();
      if (!replace) {
        current.filter(item => item.groupId === groupId && oldest && compareMessages(item, oldest) < 0)
          .forEach(item => merged.set(item.id, item));
      }
      page.items.forEach(item => merged.set(item.id, reuseChatAttachmentUrls(item, previous.get(item.id), userId)));
      for (const [id, patch] of page.patches) {
        if (patch && merged.has(id)) merged.set(id, reuseChatAttachmentUrls(patch, previous.get(id), userId));
        if (!patch) merged.delete(id);
      }
      return [...merged.values()].sort(compareMessages).slice(-HISTORY_LIMIT);
    });
  }, (error) => {
    const view = latest.current;
    if (!view || view.key !== key) return;
    const e = error as { status?: number; response?: { status?: number } };
    if ([401, 403, 404].includes(e?.status ?? e?.response?.status ?? 0)) {
      olderRequest.current?.abort();
      Object.assign(view, { rev: view.rev + 1, cursor: null, lastHead: [], oldest: undefined, count: 0, paged: false });
      setMessages([]);
    }
  });

  return async (beforePrepend?: () => void) => {
    const view = latest.current;
    if (!view || view.key !== key) return;
    const cursor = view.cursor;
    if (!key || !groupId || !cursor || view.paging || view.count >= HISTORY_LIMIT || realtime.isRevoked(groupId)) return;
    view.paging = true;
    const revision = view.rev;
    const epoch = realtime.generation;
    const controller = new AbortController();
    olderRequest.current = controller;
    try {
      const page = await singleFlight(`${key}:${cursor}`, () => groupApi.getChatHistory(groupId, cursor, controller.signal));
      if (controller.signal.aborted || latest.current !== view || view.cursor !== cursor
        || view.rev !== revision || realtime.generation !== epoch || realtime.isRevoked(groupId)) return;
      view.cursor = page.nextCursor;
      view.paged = true;
      if (!page.items.length) return;
      view.count += page.items.length;
      view.oldest = [...page.items].sort(compareMessages)[0]?.id;
      beforePrepend?.();
      setMessages(current => {
        const merged = new Map(page.items.map(item => [item.id, item]));
        current.forEach(item => merged.set(item.id, item));
        return [...merged.values()].sort(compareMessages).slice(-HISTORY_LIMIT);
      });
    } catch {
      // A transient history error leaves the currently displayed page intact.
    } finally {
      if (olderRequest.current === controller) olderRequest.current = undefined;
      view.paging = false;
    }
  };
}
