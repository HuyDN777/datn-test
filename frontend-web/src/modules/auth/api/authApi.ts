import { refreshAccessToken } from '../../core/api/api';
import { announceWebSession, getWebSessionEpoch, withWebSessionLock, getWebAccessToken, setWebAccessToken, WEB_SESSION_KEY } from '../../core/api/sessionSignal';
export { getWebSessionEpoch } from '../../core/api/sessionSignal';
import { clearQueryCache } from '../../core/utils/queryCache';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api/v1';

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
  login: string; // Can be email or username
  password: string;
}

export interface AuthTokens {
  access_token: string;
  token_type: string;
  expires_in: number;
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
  mfaEnabled: boolean;
  userStatus: string;
  systemRole: string;
  subscriptionTier: string;
  preferredCurrency: string;
  timezone: string;
  language: string;
  lastLoginAt: string;
  createdAt: string;
  childAccount?: boolean;
  childWalletId?: string;
  childWalletGroupId?: string;
  childWalletName?: string;
}

export interface AuthResponse {
  success: boolean;
  data: {
    user: User;
    tokens: AuthTokens;
    requires2fa?: boolean;
    isNewUser?: boolean;
  };
  message?: string;
}

export const authApi = {
  async sendRegisterOtp(email: string): Promise<{ success: boolean; message: string }> {
    const response = await fetch(`${API_BASE_URL}/auth/send-register-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Không thể gửi mã xác thực');
    }

    return response.json();
  },

  async verifyRegisterOtp(email: string, otp: string): Promise<{ emailVerificationToken: string }> {
    const response = await fetch(`${API_BASE_URL}/auth/verify-register-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, otp }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || 'Mã OTP không đúng hoặc đã hết hạn');
    }

    return response.json();
  },

  async register(data: RegisterRequest): Promise<AuthResponse> {
    return openWebSession('register', data, 'Đăng ký thất bại');
  },

  async login(data: LoginRequest): Promise<AuthResponse> {
    return openWebSession('login', data, 'Đăng nhập thất bại');
  },

  async loginWithGoogle(idToken: string): Promise<AuthResponse> {
    return openWebSession('google', { idToken }, 'Đăng nhập Google thất bại');
  },

  async logout(allDevices = false): Promise<void> {
    const epoch = getWebSessionEpoch();
    const marker = localStorage.getItem(WEB_SESSION_KEY);
    const send = (token: string) => fetch(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Finora-Session': 'web',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ all_devices: allDevices }),
    });

    try {
      let token = getWebAccessToken() || await refreshAccessToken();
      let response = await withWebSessionLock(() =>
        getWebSessionEpoch() === epoch && localStorage.getItem(WEB_SESSION_KEY) === marker ? send(token) : undefined);
      if (response?.status === 401) {
        token = await refreshAccessToken();
        response = await withWebSessionLock(() =>
          getWebSessionEpoch() === epoch && localStorage.getItem(WEB_SESSION_KEY) === marker ? send(token) : undefined);
      }
      if (response && !response.ok) throw new Error('Logout failed');
    } finally {
      if (getWebSessionEpoch() === epoch && localStorage.getItem(WEB_SESSION_KEY) === marker) clearAuthData();
    }
  },

  async verifyEmail(data: { email?: string; token: string }): Promise<{ success: boolean; message: string }> {
    const response = await fetch(`${API_BASE_URL}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Xác thực email thất bại');
    }

    return response.json();
  },

  async resendVerification(email: string): Promise<{ success: boolean; message: string }> {
    const response = await fetch(`${API_BASE_URL}/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Gửi lại mã xác thực thất bại');
    }

    return response.json();
  },

  async forgotPassword(email: string): Promise<{ success: boolean; message: string }> {
    const response = await fetch(`${API_BASE_URL}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Gửi mã khôi phục thất bại');
    }

    return response.json();
  },

  async verifyResetOtp(email: string, otp: string): Promise<{ success: boolean; message: string }> {
    const response = await fetch(`${API_BASE_URL}/auth/verify-reset-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, otp }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Mã OTP không hợp lệ');
    }

    return response.json();
  },

  async resetPassword(data: { email?: string; token: string; newPassword: string }): Promise<{ success: boolean; message: string }> {
    const response = await fetch(`${API_BASE_URL}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Đặt lại mật khẩu thất bại');
    }

    return response.json();
  },
};

async function openWebSession(path: string, payload: unknown, errorMessage: string): Promise<AuthResponse> {
  return withWebSessionLock(async () => {
    const response = await fetch(`${API_BASE_URL}/auth/${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-Finora-Session': 'web' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw Object.assign(new Error(error.message || errorMessage), { errorCode: error.errorCode });
    }
    const result: AuthResponse = await response.json();
    if (result.data.requires2fa) return result;
    clearQueryCache();
    localStorage.setItem('user', JSON.stringify(result.data.user));
    localStorage.setItem(WEB_SESSION_KEY, globalThis.crypto?.randomUUID?.() ?? String(Date.now()));
    setWebAccessToken(result.data.tokens.access_token);
    announceWebSession(true);
    return result;
  });
}

export const clearAuthData = () => {
  clearQueryCache();
  setWebAccessToken(null);
  localStorage.removeItem('user');
  localStorage.removeItem(WEB_SESSION_KEY);
  announceWebSession(true);
};

export const getStoredUser = (): User | null => {
  const userData = localStorage.getItem('user');
  return userData ? JSON.parse(userData) : null;
};

export const isAuthenticated = (): boolean => !!getWebAccessToken();
