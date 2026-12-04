import { authStorage } from '../../auth/api/authApi';
import {
  isMediaUploadBusy, MediaUploadBusyError, retryMediaUpload,
} from '../../../../../frontend-web/src/modules/core/utils/mediaUploadRetry';
import { imageUploadForm, withPreparedImageUpload, type ImageUploadFile } from './imageUpload';

export function postNativeMedia<T>(
  url: string, file: ImageUploadFile, policy: 'avatar' | 'attachment',
): Promise<T> {
  const epoch = authStorage.sessionEpoch();
  return withPreparedImageUpload(file, policy, async (prepared) => {
    const body = await imageUploadForm(prepared);
    return retryMediaUpload(() => new Promise<T>((resolve, reject) => {
      const token = authStorage.getToken();
      if (!token) {
        reject(new Error('Chưa đăng nhập'));
        return;
      }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.onload = () => {
        let payload;
        try {
          payload = JSON.parse(xhr.responseText);
        } catch {
          reject(new Error(`Máy chủ phản hồi HTTP ${xhr.status}`));
          return;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(payload?.data ?? payload);
        } else if (isMediaUploadBusy(xhr.status, payload?.errorCode)) {
          reject(new MediaUploadBusyError(xhr.getResponseHeader('Retry-After')
            ?? String(payload?.retryAfterSeconds ?? '')));
        } else {
          reject(new Error(payload?.message || `Lỗi tải ảnh (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('Lỗi kết nối khi tải ảnh lên.'));
      xhr.ontimeout = () => reject(new Error('Quá thời gian tải ảnh lên.'));
      xhr.timeout = 60000;
      xhr.send(body);
    }), () => authStorage.sessionEpoch() === epoch);
  });
}
