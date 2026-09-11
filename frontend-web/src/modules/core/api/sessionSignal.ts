let epoch = 0;
export const getWebSessionEpoch = () => epoch;
export function announceWebSession(replaced = false) {
  if (replaced) epoch++;
  window.dispatchEvent(new Event('finora:session'));
}
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}

export const WEB_SESSION_KEY = 'finora:web-session';
let accessToken: string | null = null;
let accessTokenSession: string | null = null;
export const getWebAccessToken = () =>
  accessTokenSession === localStorage.getItem(WEB_SESSION_KEY) ? accessToken : null;
export function setWebAccessToken(token: string | null) {

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
