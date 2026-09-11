let epoch = 0;
export const getWebSessionEpoch = () => epoch;
export function announceWebSession(replaced = false) {
  if (replaced) epoch++;
  window.dispatchEvent(new Event('finora:session'));
}

export const WEB_SESSION_KEY = 'finora:web-session';
let accessToken: string | null = null;
let accessTokenSession: string | null = null;
export const getWebAccessToken = () =>
  accessTokenSession === localStorage.getItem(WEB_SESSION_KEY) ? accessToken : null;
export function setWebAccessToken(token: string | null) {
  accessToken = token;
  accessTokenSession = token ? localStorage.getItem(WEB_SESSION_KEY) : null;
}

export function withWebSessionLock<T>(operation: () => T | Promise<T>): Promise<T> {
  return navigator.locks
    ? navigator.locks.request('finora-auth-refresh', async () => operation())
    : Promise.resolve().then(operation);
}
