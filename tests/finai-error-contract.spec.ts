import { expect, test } from '@playwright/test';
import { getAiHttpError as webError } from '../frontend-web/src/modules/ai-assistant/api/aiHttpError';
import { getAiHttpError as appError } from '../frontend-app/src/modules/ai-assistant/api/aiHttpError';

test('Web and Mobile map the same safe HTTP messages', () => {
  const cases = [
    { status: 400, code: 'INVALID_REQUEST' },
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
    { status: 401, code: 'AUTHENTICATION_ERROR' },
    { status: 403, code: 'AUTHORIZATION_ERROR' },
    { status: 429, code: 'AI_RATE_LIMITED' },
    { status: 429, upstream: 'AI_QUOTA_EXCEEDED', code: 'AI_QUOTA_EXCEEDED' },
    { status: 500, code: 'AI_INTERNAL_ERROR' },
    { status: 503, code: 'AI_PROVIDER_UNAVAILABLE' },
    { status: 504, code: 'AI_TIMEOUT' },
    { status: 524, code: 'AI_TIMEOUT' },
  ];

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
