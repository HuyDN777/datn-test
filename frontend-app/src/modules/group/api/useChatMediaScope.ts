import { useRef } from 'react';
import { authStorage } from '../../auth/api/authApi';
import { realtime } from '../../core/realtime/client';
import { getUsableChatAttachmentUrl } from './chatAttachmentUrls';

export function useChatMediaScope(roomId: string | undefined) {
  const epoch = authStorage.sessionEpoch();
  const scope = useRef({ roomId, epoch, previews: new Map<string, string>() });
  if (scope.current.roomId !== roomId || scope.current.epoch !== epoch) {
    scope.current = { roomId, epoch, previews: new Map() };
  }
  const current = scope.current;

  const active = (groupId: string) => scope.current === current && current.roomId === groupId
    && authStorage.sessionEpoch() === current.epoch && !realtime.isRevoked(groupId);

  return {
    remember(groupId: string, attachmentId: string | undefined, uri: string) {
      if (!attachmentId || !active(groupId)) return;
      if (current.previews.size >= 8) {
        const oldest = current.previews.keys().next().value;
        if (oldest) current.previews.delete(oldest);
      }
      current.previews.set(attachmentId, uri);
    },
    preview(groupId: string, attachmentId?: string) {
      return attachmentId && active(groupId) ? current.previews.get(attachmentId) : undefined;
    },
    async open(groupId: string, messageId: string, attachment: { id?: string; fileKey: string }) {
      if (!active(groupId)) return null;
      const uri = await getUsableChatAttachmentUrl(groupId, messageId, attachment);
      return active(groupId) ? uri : null;
    },
  };
}
