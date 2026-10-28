import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { AppState, type LayoutRectangle, type NativeScrollEvent } from 'react-native';
import { groupApi, type GroupMessageResponse } from './groupApi';

export function useVisibleMessageReceipts(
  groupId: string | undefined,
  userId: string | undefined,
  messages: GroupMessageResponse[],
  setMessages: Dispatch<SetStateAction<GroupMessageResponse[]>>,
) {
  const viewport = useMemo(() => ({
    top: 0, height: 0, rowsTop: 0, paused: false,
    rows: new Map<string, LayoutRectangle>(), submitted: new Set<string>(),
  }), [groupId, userId]);
  const frame = useRef<number | undefined>(undefined);
  const [visibleImages, setVisibleImages] = useState(() => ({ viewport, ids: new Set<string>() }));
  const latest = useRef(messages);
  latest.current = messages;

  function queueReceiptCheck() {
    if (!groupId || !userId || frame.current !== undefined) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      const visibleRows = new Set<string>();
      const canRead = AppState.currentState === 'active' && viewport.height > 0 && !viewport.paused;
      if (canRead) {
        viewport.rows.forEach((layout, id) => {
          const top = viewport.rowsTop + layout.y;
          if (layout.height > 0 && top < viewport.top + viewport.height && top + layout.height > viewport.top) {
            visibleRows.add(id);
          }
        });
      }
      const images = new Set(latest.current.filter(message => message.groupId === groupId
        && message.attachments?.length && visibleRows.has(message.id)).map(message => message.id));
      setVisibleImages(previous => previous.viewport === viewport && previous.ids.size === images.size
        && [...images].every(id => previous.ids.has(id)) ? previous : { viewport, ids: images });
      if (!canRead) return;
      const ids = latest.current.filter((message) => {
        if (message.groupId !== groupId || message.senderId === userId ||
            message.readByUserIds?.includes(userId) || viewport.submitted.has(message.id)) return false;
        return visibleRows.has(message.id);
      }).slice(0, 100).map((message) => message.id);
      if (!ids.length) return;
      ids.forEach((id) => viewport.submitted.add(id));
      groupApi.markMessagesAsRead(groupId, ids).then(() => {
        setMessages((current) => current.map((message) =>
          ids.includes(message.id) && !message.readByUserIds?.includes(userId)
            ? { ...message, readByUserIds: [...(message.readByUserIds || []), userId] }
            : message));
      }).catch(() => ids.forEach((id) => viewport.submitted.delete(id)));
    });
  }

  useEffect(() => {
    const subscription = AppState.addEventListener('change', queueReceiptCheck);
    return () => {
      subscription.remove();
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
    };
  }, [viewport]);

  useEffect(() => {
    const currentIds = new Set(messages.map((message) => message.id));
    viewport.rows.forEach((_, id) => { if (!currentIds.has(id)) viewport.rows.delete(id); });
    viewport.submitted.forEach((id) => { if (!currentIds.has(id)) viewport.submitted.delete(id); });
    queueReceiptCheck();
  }, [messages, viewport]);

  return {
    isImageVisible(id: string) { return visibleImages.viewport === viewport && visibleImages.ids.has(id); },
    pauseUntilScroll() { viewport.paused = true; queueReceiptCheck(); },
    viewportLayout(layout: LayoutRectangle) {
      viewport.height = layout.height;
      queueReceiptCheck();
    },
    scroll(event: NativeScrollEvent) {
      viewport.paused = false;
      viewport.top = event.contentOffset.y;
      viewport.height = event.layoutMeasurement.height;
      queueReceiptCheck();
    },
    rowsLayout(layout: LayoutRectangle) {
      viewport.rowsTop = layout.y;
      queueReceiptCheck();
    },
    rowLayout(id: string, layout: LayoutRectangle) {
      viewport.rows.set(id, layout);
      queueReceiptCheck();
    },
  };
}
