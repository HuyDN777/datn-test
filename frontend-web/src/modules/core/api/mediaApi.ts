import axios from 'axios';
import { api } from './api';
import { getWebSessionEpoch } from './sessionSignal';
import { compressImageForUpload } from '../utils/imageCompress';
import { IMAGE_UPLOAD_POLICIES } from '../utils/imageUploadPolicy';
import { isMediaUploadBusy, MediaUploadBusyError, retryMediaUpload } from '../utils/mediaUploadRetry';

export async function postMedia<T>(path: string, file: File, policy: 'avatar' | 'attachment'): Promise<T> {
  const epoch = getWebSessionEpoch();
  const prepared = await compressImageForUpload(file, IMAGE_UPLOAD_POLICIES[policy]);
  const body = new FormData();
  body.append('file', prepared);

  return retryMediaUpload(async () => {
    try {
      const res = await api.post<T>(path, body, { headers: { 'Content-Type': undefined } });
      return res.data;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response
          && isMediaUploadBusy(error.response.status, error.response.data?.errorCode)) {
        throw new MediaUploadBusyError(error.response.headers['retry-after']
          ?? String(error.response.data?.retryAfterSeconds ?? ''));
      }
      throw error;
    }
  }, () => getWebSessionEpoch() === epoch);
}
