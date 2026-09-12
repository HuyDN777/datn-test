import { announceWebSession, getWebSessionEpoch, getWebAccessToken, setWebAccessToken, WEB_SESSION_KEY, withWebSessionLock } from './sessionSignal';
import axios, { type AxiosInstance } from 'axios';
import { clearQueryCache } from '../utils/queryCache';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api/v1';

// Create axios instance
const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000,
});

// Refresh tokens are rotated by the server. Multiple expired requests must share
// one refresh call; otherwise the later calls look like token reuse and revoke the session.
let refreshInFlight: { epoch: number; result: Promise<string> } | undefined;

export function refreshAccessToken(): Promise<string> {
  const epoch = getWebSessionEpoch();
  if (refreshInFlight?.epoch === epoch) return refreshInFlight.result;
  const marker = localStorage.getItem(WEB_SESSION_KEY);
  const stillCurrent = () => getWebSessionEpoch() === epoch && localStorage.getItem(WEB_SESSION_KEY) === marker;
  const endSession = () => {
    if (!stillCurrent()) return;
    clearQueryCache();
    setWebAccessToken(null);
    localStorage.removeItem('user');
    localStorage.removeItem(WEB_SESSION_KEY);
    announceWebSession(true);
    window.dispatchEvent(new Event('auth:logout'));
  };
  const rotate = async () => {
    if (!stillCurrent() || !marker) throw new Error('Session changed');
    try {
      const response = await axios.post(API_BASE_URL + '/auth/refresh', {}, {
        timeout: 10000,
        withCredentials: true,
        headers: { 'X-Finora-Session': 'web' },
      });
      if (!stillCurrent()) throw new Error('Session changed');
      const data = response.data?.data;
      if (!data?.access_token || !data?.user?.id) { endSession(); throw new Error('Missing session data'); }
      localStorage.setItem('user', JSON.stringify(data.user));
      setWebAccessToken(data.access_token);
      announceWebSession();
      return data.access_token as string;
    } catch (error) {
      if (axios.isAxiosError(error) && [400, 401, 403].includes(error.response?.status ?? 0)) endSession();
      throw error;
    }
  };
  const result = withWebSessionLock(rotate)
    .finally(() => { if (refreshInFlight?.result === result) refreshInFlight = undefined; });
  refreshInFlight = { epoch, result };
  return result;
}

// Request interceptor - add token to all requests
apiClient.interceptors.request.use(
  (config) => {
    Object.assign(config, { finoraSession: getWebSessionEpoch() });
    const token = getWebAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response interceptor - handle token expiration
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Only 401 Unauthorized indicates an expired/invalid access token.
    // 403 Forbidden (permission/RBAC denial) must not trigger token refresh or force logout.
    const isRefreshRequest = originalRequest?.url?.includes('/auth/refresh');
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isRefreshRequest
        && originalRequest.finoraSession === getWebSessionEpoch() && !originalRequest.signal?.aborted) {
      originalRequest._retry = true;

      try {
        const latest = getWebAccessToken();
        const accessToken = latest && originalRequest.headers.Authorization !== 'Bearer ' + latest
          ? latest : await refreshAccessToken();
        if (originalRequest.finoraSession !== getWebSessionEpoch() || originalRequest.signal?.aborted) throw error;
        originalRequest.headers.Authorization = `Bearer ${accessToken}`;
        return apiClient(originalRequest);
      } catch (refreshError) {
        return Promise.reject(originalRequest?.url?.startsWith('/finai/') ? error : refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export const api = apiClient;
