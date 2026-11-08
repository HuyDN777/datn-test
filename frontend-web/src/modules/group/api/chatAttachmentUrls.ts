import { groupApi } from './groupApi';
import { singleFlight } from '../../core/utils/restPolling';
import { realtime } from '../../core/realtime/client';
import { getStoredUser, getWebSessionEpoch } from '../../auth/api/authApi';

type Attachment = { id?: string; fileKey: string; thumbnailKey?: string };
type Message = { id: string; groupId: string; attachments?: Attachment[] };

function claim(fileKey: string) {
  if (!fileKey.startsWith('/api/v1/groups/')) return null;
  const [path, query] = fileKey.split('?', 2);
  const params = new URLSearchParams(query);
  const viewer = params.get('viewer');
  const expires = Number(params.get('expires'));
  if (!viewer || !params.get('signature') || !Number.isFinite(expires)) return null;
  return { path, viewer, expires, thumbnail: params.get('thumbnail') === 'true' };
}

export async function getUsableChatAttachmentUrl(
  groupId: string, messageId: string, attachment: Attachment,
): Promise<string | null> {
  const viewerId = getStoredUser()?.id;
  const epoch = getWebSessionEpoch();
  if (!viewerId || realtime.isRevoked(groupId)) return null;
  const signed = claim(attachment.fileKey);
  if (!signed) return attachment.fileKey;
  if (signed.viewer !== viewerId) return null;
  if (signed.expires > Date.now() / 1000 + 15) return attachment.fileKey;
  if (!attachment.id) return null;
  try {
    const message = await singleFlight(
      `media:${viewerId}:${epoch}:${groupId}:${messageId}`,
      () => groupApi.getChatMessage(groupId, messageId, new AbortController().signal),
    );
    if (getWebSessionEpoch() !== epoch || realtime.isRevoked(groupId)) return null;
    const next = message?.attachments?.find(item => item.id === attachment.id)?.fileKey;
    const fresh = next && claim(next);
    return fresh && fresh.viewer === viewerId && fresh.path === signed.path
      && fresh.expires > Date.now() / 1000 ? next ?? null : null;
  } catch {
    return null;
  }
}

export function reuseChatAttachmentUrls<T extends Message>(incoming: T, previous: T | undefined, viewerId: string | undefined): T {
  if (!viewerId || !previous?.attachments?.length || !incoming.attachments?.length
      || previous.id !== incoming.id || previous.groupId !== incoming.groupId) return incoming;
  const oldById = new Map(previous.attachments.filter(item => item.id).map(item => [item.id, item]));
  const expiryFloor = Date.now() / 1000 + 15;
  function keepCurrent(nextKey: string | undefined, oldKey: string | undefined) {
    if (!nextKey || !oldKey || nextKey === oldKey) return nextKey;
    const old = claim(oldKey);
    const next = claim(nextKey);
    return old && next && old.viewer === viewerId && next.viewer === viewerId
      && old.path === next.path && old.thumbnail === next.thumbnail && old.expires > expiryFloor
      ? oldKey : nextKey;
  }
  const attachments = incoming.attachments.map(item => {
    const prior = oldById.get(item.id);
    if (!prior) return item;
    return { ...item, fileKey: keepCurrent(item.fileKey, prior.fileKey) ?? item.fileKey,
      thumbnailKey: keepCurrent(item.thumbnailKey, prior.thumbnailKey) };
  });
  return { ...incoming, attachments };
}
