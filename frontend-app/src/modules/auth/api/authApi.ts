import { NativeModules, Platform } from 'react-native';

/**
 * Tự động phát hiện Host IP của máy tính đang chạy Metro Bundler (Ví dụ: exp://192.168.1.14:8081 -> IP: 192.168.1.14).
 * Giúp điện thoại thật chạy Expo Go kết nối thẳng tới Backend trên máy tính mà không sợ bị trỏ nhầm về localhost!
 */
function getAutoDetectedApiUrl(): string {
  // 1. Tuyệt đối ưu tiên 100% biến môi trường EXPO_PUBLIC_API_URL từ file .env nếu có
  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl) {
    return envUrl;
  }

  // 2. Nếu không đặt trong .env, tự động lấy IP/Host từ Metro Bundler server khi chạy Expo Go
  try {
    const scriptURL = NativeModules?.SourceCode?.scriptURL || '';
    if (scriptURL) {
      const match = scriptURL.match(/^https?:\/\/([^:/]+)/);
      if (match && match[1] && match[1] !== 'localhost' && match[1] !== '127.0.0.1') {
        return `http://${match[1]}:1116/api/v1`;
      }
    }
  } catch {}

  // 3. Fallback mặc định
  return Platform.OS === 'android' ? 'http://10.0.2.2:1116/api/v1' : 'http://localhost:1116/api/v1';
}

export const API_BASE_URL = getAutoDetectedApiUrl();
const deviceName = Platform.OS === 'ios' ? 'Finora iOS' : Platform.OS === 'android' ? 'Finora Android' : 'Finora';

export interface RegisterRequest {
  email: string;
  password: string;
  fullName: string;
  username?: string;
  dateOfBirth?: string;
  emailVerificationToken: string;
}

export interface LoginRequest {
  otp?: string;
  login: string; // Email hoặc username
  password: string;
}

export interface User {
  id: string;
  email: string;
  username?: string;
  fullName: string;
  dateOfBirth?: string | null;
  emailVerified: boolean;
  phone: string | null;
  avatarUrl: string | null;
  subscriptionTier: string;
  childAccount?: boolean;
  childWalletId?: string;
  childWalletGroupId?: string;
  childWalletName?: string;
  createdAt?: string;
}

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export interface AuthResponse {
  success: boolean;
  data: {
    user: User;
    tokens: AuthTokens;
    requires2fa?: boolean;
  };
  message?: string;
}

import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import { clearMobileQueryCache, setMobileCacheScopeResolver } from '../../core/utils/mobileQueryCache';

const AUTH_FILE_NAME = 'finora_auth_session.json';
const CREDENTIALS_KEY = 'finora.auth.credentials';
const SECURE_CHUNK_SIZE = 1800;
const SECURE_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const INACTIVITY_LIMIT_MS = 3 * 24 * 60 * 60 * 1000; // 3 ngày không vào app mới thu hồi

interface StoredSession {
  user: User;
  lastActiveTime: number; // Timestamp ms
  tokens?: AuthTokens; // Fallback only if SecureStore fails on device/Expo Go
}

// Memory cache token phục vụ phiên đăng nhập
let currentAccessToken: string | null = null;
let currentRefreshToken: string | null = null;
let currentUser: User | null = null;
let usedFileFallback = false;

let onSessionExpiredCallback: (() => void) | null = null;

// Quản lý refresh token tự động
let refreshInFlight: Promise<string | null> | null = null;

let sessionEpoch = 0;
const authListeners = new Set<() => void>();
export function subscribeMobileAuth(listener: () => void) {
  authListeners.add(listener);
  return () => { authListeners.delete(listener); };
}
const announce = () => authListeners.forEach(listener => listener());
let persistedSessionWork = Promise.resolve();
function writeSession(operation: () => Promise<void>) {
  persistedSessionWork = persistedSessionWork.then(operation).catch((err) => {
    console.warn('[Auth] writeSession error:', err);
  });
  return persistedSessionWork;
}

async function saveSecureCredentials(payload: string) {
  const chunks: string[] = [];
  for (let i = 0; i < payload.length; i += SECURE_CHUNK_SIZE) {
    chunks.push(payload.slice(i, i + SECURE_CHUNK_SIZE));
  }
  const prevRaw = await SecureStore.getItemAsync(CREDENTIALS_KEY, SECURE_OPTIONS).catch(() => null);
  let prevCount = 0;
  if (prevRaw) {
    try {
      const parsed = JSON.parse(prevRaw);
      if (typeof parsed?.count === 'number') prevCount = parsed.count;
    } catch { /* ignore */ }
  }
  for (let i = 0; i < chunks.length; i++) {
    await SecureStore.setItemAsync(`${CREDENTIALS_KEY}.chunk.${i}`, chunks[i], SECURE_OPTIONS);
  }
  await SecureStore.setItemAsync(CREDENTIALS_KEY, JSON.stringify({ count: chunks.length }), SECURE_OPTIONS);
  for (let i = chunks.length; i < prevCount; i++) {
    await SecureStore.deleteItemAsync(`${CREDENTIALS_KEY}.chunk.${i}`, SECURE_OPTIONS).catch(() => {});
  }
}

async function readSecureCredentials(): Promise<string | null> {
  const raw = await SecureStore.getItemAsync(CREDENTIALS_KEY, SECURE_OPTIONS);
  if (!raw) return null;
  try {
    const meta = JSON.parse(raw);
    if (typeof meta?.count === 'number' && meta.count > 0) {
      const parts: string[] = [];
      for (let i = 0; i < meta.count; i++) {
        const chunk = await SecureStore.getItemAsync(`${CREDENTIALS_KEY}.chunk.${i}`, SECURE_OPTIONS);
        if (chunk == null) return null;
        parts.push(chunk);
      }
      return parts.join('');
    }
  } catch { /* fallback to raw */ }
  return raw;
}

async function deleteSecureCredentials() {
  const raw = await SecureStore.getItemAsync(CREDENTIALS_KEY, SECURE_OPTIONS).catch(() => null);
  if (raw) {
    try {
      const meta = JSON.parse(raw);
      if (typeof meta?.count === 'number') {
        for (let i = 0; i < meta.count; i++) {
          await SecureStore.deleteItemAsync(`${CREDENTIALS_KEY}.chunk.${i}`, SECURE_OPTIONS).catch(() => {});
        }
      }
    } catch { /* ignore */ }
  }
  await SecureStore.deleteItemAsync(CREDENTIALS_KEY, SECURE_OPTIONS);
}

async function saveSessionMetadata(user: User, fallbackTokens?: AuthTokens) {
  try {
    const dir = FileSystem.documentDirectory;
    if (dir) {
      const session: StoredSession = {
        user,
        lastActiveTime: Date.now(),
        ...(fallbackTokens ? { tokens: fallbackTokens } : {}),
      };
      await FileSystem.writeAsStringAsync(`${dir}${AUTH_FILE_NAME}`, JSON.stringify(session));
    }
  } catch (err) {
    console.warn('[Auth] FileSystem save failed:', err);
  }
}

async function deletePersistedSession() {
  const dir = FileSystem.documentDirectory;
  try {
    await deleteSecureCredentials();
  } finally {
    if (dir) await FileSystem.deleteAsync(`${dir}${AUTH_FILE_NAME}`, { idempotent: true });
  }
}


export const authStorage = {
  sessionEpoch: () => sessionEpoch,
  setAuth(user: User, tokens: AuthTokens, rotated = false) {
    if (!rotated) {
      sessionEpoch++;
      refreshInFlight = null;
      clearMobileQueryCache();
    }
    currentUser = user;
    currentAccessToken = tokens.access_token;
    currentRefreshToken = tokens.refresh_token;
    setMobileCacheScopeResolver(() => (currentUser?.id ? String(currentUser.id) : 'anon'));
    announce();

    void writeSession(async () => {
      let secureSaved = false;
      try {
        await saveSecureCredentials(
          JSON.stringify({ userId: user.id, user, lastActiveTime: Date.now(), tokens })
        );
        const verified = await readSecureCredentials();
        secureSaved = Boolean(verified);
      } catch (err) {
        console.warn('[Auth] SecureStore save failed, using FileSystem fallback:', err);
      }
      usedFileFallback = !secureSaved;
      await saveSessionMetadata(user, secureSaved ? undefined : tokens);
    });
  },

  setOnSessionExpired(cb: () => void) {
    onSessionExpiredCallback = cb;
  },

  triggerSessionExpired() {
    console.warn('[Auth] triggerSessionExpired called');
    this.clear();
    if (onSessionExpiredCallback) {
      onSessionExpiredCallback();
    }
  },

  getToken() {
    return currentAccessToken;
  },

  getRefreshToken() {
    return currentRefreshToken;
  },

  getUser() {
    return currentUser;
  },

  /**
   * Cập nhật thông tin user cục bộ (ví dụ avatarUrl) mà KHÔNG ghi đè access_token / refresh_token
   * để tránh race condition khi token đang được rotate song song.
   */
  updateUser(partial: Partial<User>) {
    if (!currentUser) return;
    currentUser = { ...currentUser, ...partial };
    const user = currentUser;
    const fallbackTokens =
      usedFileFallback && currentAccessToken && currentRefreshToken
        ? { access_token: currentAccessToken, refresh_token: currentRefreshToken, token_type: 'Bearer', expires_in: 900 }
        : undefined;
    if (currentAccessToken) void writeSession(() => saveSessionMetadata(user, fallbackTokens));
  },

  /**
   * Tự động làm mới access token khi hết hạn (15 phút) sử dụng refresh token
   */
  async refreshAccessToken(): Promise<string | null> {
    if (refreshInFlight) return refreshInFlight;

    const epoch = sessionEpoch;
    const promise = (async () => {
      const rfToken = currentRefreshToken;
      if (!rfToken) {
        this.triggerSessionExpired();
        return null;
      }

      const controller = new AbortController();
      const deadline = setTimeout(() => controller.abort(), 10000);
      try {
        const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-Device-Name': deviceName,
            Accept: 'application/json',
          },
          body: JSON.stringify({ refreshToken: rfToken }),
        });

        if (sessionEpoch !== epoch || rfToken !== currentRefreshToken) return null;
        if (!res.ok) {
          // Refresh token cũng hết hạn -> Bắt buộc chuyển về màn hình đăng nhập
          if ([400, 401, 403].includes(res.status)) this.triggerSessionExpired();
          return null;
        }

        const json = await res.json();
        if (sessionEpoch !== epoch || rfToken !== currentRefreshToken) return null;
        const data = json?.data;
        const newAccessToken = data?.access_token || data?.tokens?.access_token;
        const newRefreshToken = data?.refresh_token || data?.tokens?.refresh_token || rfToken;

        if (newAccessToken && currentUser) {
          this.setAuth(currentUser, {
            access_token: newAccessToken,
            refresh_token: newRefreshToken,
            token_type: 'Bearer',
            expires_in: 900,
          }, true);
          return newAccessToken;
        }

        this.triggerSessionExpired();
        return null;
      } catch {
        return null;
      } finally {
        clearTimeout(deadline);
      }
    })();
    refreshInFlight = promise;
    return promise.finally(() => { if (refreshInFlight === promise) refreshInFlight = null; });
  },

  touchActivity() {
    const user = currentUser;
    const fallbackTokens =
      usedFileFallback && currentAccessToken && currentRefreshToken
        ? { access_token: currentAccessToken, refresh_token: currentRefreshToken, token_type: 'Bearer', expires_in: 900 }
        : undefined;
    if (user && currentAccessToken) void writeSession(() => saveSessionMetadata(user, fallbackTokens));
  },

  async loadPersistedSession(): Promise<{ user: User; tokens: AuthTokens } | null> {
    const epoch = sessionEpoch;
    try {
      await persistedSessionWork;
      if (epoch !== sessionEpoch) return null;

      let fileSession: StoredSession | null = null;
      try {
        const dir = FileSystem.documentDirectory;
        if (dir) {
          const path = `${dir}${AUTH_FILE_NAME}`;
          const info = await FileSystem.getInfoAsync(path);
          if (info.exists) {
            const content = await FileSystem.readAsStringAsync(path);
            if (content) {
              fileSession = JSON.parse(content);
            }
          }
        }
      } catch (err) {
        console.warn('[Auth] FileSystem read failed:', err);
      }

      let secureCreds: { userId?: string; user?: User; lastActiveTime?: number; tokens?: AuthTokens } | null = null;
      try {
        const stored = await readSecureCredentials();
        if (epoch !== sessionEpoch) return null;
        if (stored) {
          secureCreds = JSON.parse(stored);
        }
      } catch (err) {
        console.warn('[Auth] SecureStore read failed:', err);
      }

      const resolvedUser = fileSession?.user?.id ? fileSession.user : secureCreds?.user;
      const lastActive = fileSession?.lastActiveTime || secureCreds?.lastActiveTime || 0;

      if (!resolvedUser?.id || (lastActive > 0 && Date.now() - lastActive > INACTIVITY_LIMIT_MS)) {
        if (fileSession || secureCreds) {
          console.warn('[Auth] loadPersistedSession: missing user or inactivity expired');
          await writeSession(deletePersistedSession);
        }
        return null;
      }

      let tokens: AuthTokens | null = null;
      if (
        secureCreds?.tokens?.access_token &&
        secureCreds?.tokens?.refresh_token &&
        (!secureCreds.userId || secureCreds.userId === resolvedUser.id)
      ) {
        tokens = secureCreds.tokens;
      } else if (fileSession?.tokens?.access_token && fileSession?.tokens?.refresh_token) {
        tokens = fileSession.tokens;
      }

      if (!tokens) {
        console.warn('[Auth] loadPersistedSession: no valid tokens found');
        await writeSession(deletePersistedSession);
        return null;
      }

      this.setAuth(resolvedUser, tokens);
      return { user: resolvedUser, tokens };
    } catch (err) {
      console.warn('[Auth] loadPersistedSession error:', err);
      return null;
    }
  },

  clear() {
    sessionEpoch++;
    refreshInFlight = null;
    clearMobileQueryCache();
    currentUser = null;
    currentAccessToken = null;
    currentRefreshToken = null;
    announce();
    void writeSession(deletePersistedSession);
  },
};

/**
 * Hàm gọi API an toàn tích hợp tự động Refresh Token khi gặp lỗi 401
 */
export async function authFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const epoch = sessionEpoch;
  const token = authStorage.getToken();
  const headers: Record<string, string> = {
    ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    Accept: 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let response = await fetch(url, { ...options, headers });

  // Chỉ tự động refresh token khi nhận 401 Unauthorized; 403 Forbidden là từ chối quyền.
  if (response.status === 401 && epoch === sessionEpoch && !options.signal?.aborted) {
    const signal = options.signal;
    const latest = authStorage.getToken();
    const refresh = latest && latest !== token ? Promise.resolve(latest) : authStorage.refreshAccessToken();
    let newToken: string | null;
    if (signal) {
      let stopWaiting: () => void = () => {};
      try {
        const aborted = new Promise<null>((resolve) => {
          stopWaiting = () => resolve(null);
          signal.addEventListener('abort', stopWaiting, { once: true });
          if (signal.aborted) stopWaiting();
        });
        newToken = await Promise.race([refresh, aborted]);
      } finally {
        signal.removeEventListener('abort', stopWaiting);
      }
    } else {
      newToken = await refresh;
    }
    if (newToken && !signal?.aborted) {
      headers['Authorization'] = `Bearer ${newToken}`;
      // Thử lại request với token mới
      response = await fetch(url, { ...options, headers });
    }
  }

  return response;
}

export const authApi = {
  /**
   * Gửi mã OTP xác thực đăng ký qua email (/api/v1/auth/send-register-otp)
   */
  async sendRegisterOtp(email: string): Promise<{ success: boolean; message: string }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(`${API_BASE_URL}/auth/send-register-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ email }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const resData = await response.json();

      if (!response.ok) {
        throw new Error(resData.message || 'Không thể gửi mã xác thực. Vui lòng kiểm tra lại');
      }

      return resData;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error('Hết thời gian yêu cầu gửi OTP (Timeout). Vui lòng thử lại.');
      }
      throw err;
    }
  },

  /**
   * Xác nhận mã OTP đăng ký trước khi hoàn tất (/api/v1/auth/verify-register-otp)
   */
  async verifyRegisterOtp(email: string, otp: string): Promise<{ emailVerificationToken: string }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(`${API_BASE_URL}/auth/verify-register-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ email, otp }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const resData = await response.json();

      if (!response.ok) {
        throw new Error(resData.message || 'Mã OTP không đúng hoặc đã hết hạn.');
      }

      return resData;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error('Hết thời gian xác thực OTP (Timeout). Vui lòng thử lại.');
      }
      throw err;
    }
  },

  /**
   * Gọi API đăng ký backend Spring Boot (/api/v1/auth/register)
   */
  async register(data: RegisterRequest): Promise<AuthResponse> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(`${API_BASE_URL}/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Name': deviceName,
          Accept: 'application/json',
        },
        body: JSON.stringify(data),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const resData = await response.json();

      if (!response.ok) {
        throw Object.assign(new Error(resData.message || 'Đăng ký tài khoản thất bại'), {
          errorCode: resData.errorCode,
        });
      }

      if (resData.data?.user && resData.data?.tokens) {
        authStorage.setAuth(resData.data.user, resData.data.tokens);
      }

      return resData;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error('Kết nối máy chủ quá hạn (timeout).');
      }
      throw err;
    }
  },

  /**
   * Gọi API đăng nhập backend Spring Boot (/api/v1/auth/login)
   */
  async login(data: LoginRequest): Promise<AuthResponse> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000); // 25s timeout

    try {
      const response = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Name': deviceName,
          Accept: 'application/json',
        },
        body: JSON.stringify(data),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      const resData = await response.json();

      if (!response.ok) {
        throw new Error(resData.message || 'Tài khoản hoặc mật khẩu không chính xác');
      }

      if (resData.data?.user && resData.data?.tokens) {
        authStorage.setAuth(resData.data.user, resData.data.tokens);
      }

      return resData;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (
        controller.signal.aborted ||
        err?.name === 'AbortError' ||
        String(err?.message || '').toLowerCase().includes('canceled')
      ) {
        throw new Error('Kết nối máy chủ quá hạn (timeout). Vui lòng kiểm tra mạng hoặc thử lại.');
      }
      throw err;
    }
  },

  /**
   * Bước 1 Quên mật khẩu: Gửi OTP khôi phục qua email (/api/v1/auth/forgot-password)
   */
  async forgotPassword(email: string): Promise<{ success: boolean; message: string }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(`${API_BASE_URL}/auth/forgot-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ email }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const resData = await response.json();

      if (!response.ok) {
        throw new Error(resData.message || 'Gửi mã khôi phục thất bại');
      }

      return resData;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error('Kết nối máy chủ quá hạn (timeout).');
      }
      throw err;
    }
  },

  /**
   * Bước 2 Quên mật khẩu: Xác thực mã OTP 6 số (/api/v1/auth/verify-reset-otp)
   */
  async verifyResetOtp(email: string, otp: string): Promise<{ success: boolean; message: string }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(`${API_BASE_URL}/auth/verify-reset-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ email, otp }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const resData = await response.json();

      if (!response.ok) {
        throw new Error(resData.message || 'Mã OTP không hợp lệ hoặc đã hết hạn');
      }

      return resData;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error('Kết nối máy chủ quá hạn (timeout).');
      }
      throw err;
    }
  },

  /**
   * Bước 3 Quên mật khẩu: Thiết lập mật khẩu mới (/api/v1/auth/reset-password)
   */
  async resetPassword(data: { email?: string; token: string; newPassword: string }): Promise<{ success: boolean; message: string }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(`${API_BASE_URL}/auth/reset-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(data),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const resData = await response.json();

      if (!response.ok) {
        throw new Error(resData.message || 'Đặt lại mật khẩu thất bại');
      }

      return resData;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error('Kết nối máy chủ quá hạn (timeout).');
      }
      throw err;
    }
  },

  /**
   * Đăng nhập hoặc đăng ký nhanh bằng Google ID Token (/api/v1/auth/google)
   */
  async loginWithGoogle(idToken: string): Promise<any> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    try {
      const response = await fetch(`${API_BASE_URL}/auth/google`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Name': deviceName,
          Accept: 'application/json',
        },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const resData = await response.json();

      if (!response.ok) {
        throw new Error(resData.message || 'Đăng nhập bằng Google thất bại');
      }

      if (resData.data?.user && resData.data?.tokens) {
        authStorage.setAuth(resData.data.user, resData.data.tokens);
      }

      return resData;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error('Kết nối máy chủ xác thực Google quá hạn (timeout).');
      }
      throw err;
    }
  },

  /**
   * Đăng xuất khỏi hệ thống (/api/v1/auth/logout)
   */
  async logout(allDevices = false): Promise<void> {
    const epoch = authStorage.sessionEpoch();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      if (authStorage.getToken()) {
        await authFetch(`${API_BASE_URL}/auth/logout`, {
          method: 'POST',
          body: JSON.stringify({ all_devices: allDevices }),
          signal: controller.signal,
        });
      }
    } catch {
      // A network failure should still sign out on this device.
    } finally {
      clearTimeout(timeout);
      if (authStorage.sessionEpoch() === epoch) authStorage.clear();
    }
  },
};

