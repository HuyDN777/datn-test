import { groupApi } from './groupApi';
import { singleFlight } from './restPolling';
import { realtime } from '../../core/realtime/client';
import { authStorage } from '../../auth/api/authApi';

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
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
  groupId: string, messageId: string, attachment: Attachment,
): Promise<string | null> {
  const viewerId = authStorage.getUser()?.id;
  const epoch = authStorage.sessionEpoch();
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
    if (authStorage.sessionEpoch() !== epoch || realtime.isRevoked(groupId)) return null;
    const next = message?.attachments?.find(item => item.id === attachment.id)?.fileKey;
    const fresh = next && claim(next);
    return fresh && fresh.viewer === viewerId && fresh.path === signed.path
      && fresh.expires > Date.now() / 1000 ? next ?? null : null;
  } catch {

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
