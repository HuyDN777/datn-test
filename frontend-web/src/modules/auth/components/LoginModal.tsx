import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff } from 'lucide-react';
import { authApi, type AuthResponse, type LoginRequest } from '../api/authApi';
import { FinanceIcon } from '../../core/components/FinanceIcon';
import { GoogleSignInButton } from './GoogleSignInButton';
import './AuthModal.css';

interface LoginModalProps {
  onClose: () => void;
  onSuccess: (authRes?: AuthResponse) => void;
  onSwitchToRegister: () => void;
  onForgotPassword?: () => void;
}

export function LoginModal({ onClose, onSuccess, onSwitchToRegister, onForgotPassword }: LoginModalProps) {
  const [formData, setFormData] = useState<LoginRequest>({
    login: '',
    password: '',
  });
  const [otp, setOtp] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.SyntheticEvent, resend = false) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const result = await authApi.login({ ...formData, otp: resend ? undefined : otp ?? undefined });
      if (result.data.requires2fa) {
        setOtp('');
        return;
      }
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tài khoản hoặc mật khẩu không chính xác');
    } finally {
      setLoading(false);
    }
  };

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close-btn" onClick={onClose} aria-label="Đóng cửa sổ">
          ✕
        </button>

        <h2 className="modal-header-title">Đăng nhập</h2>
        <p className="modal-subtitle">Truy cập không gian quản lý tài chính và trợ lý AI của bạn</p>

        {error && (
          <div className="form-alert error" role="alert">
            <span style={{ fontSize: '16px' }}>⚠️</span>
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="form-field">
            <label className="form-label" htmlFor="login-identity">
              Email hoặc Tên tài khoản
            </label>
            <div className="form-input-wrapper">
              <span className="input-icon">
                <FinanceIcon name="user" size={17} />
              </span>
              <input
                id="login-identity"
                type="text"
                value={formData.login}
                onChange={(e) => { setOtp(null); setFormData({ ...formData, login: e.target.value }); }}
                placeholder="VD: nguyenvan@gmail.com hoặc username"
                required
                autoComplete="username"
                autoFocus
              />
            </div>
          </div>

          <div className="form-field">
            <div className="form-label flex justify-between items-center">
              <label htmlFor="login-pass">Mật khẩu</label>
              {onForgotPassword && (
                <button
                  type="button"
                  onClick={onForgotPassword}
                  className="btn-text-emerald"
                  style={{ fontSize: '12px', fontWeight: 'normal', cursor: 'pointer' }}
                >
                  Quên mật khẩu?
                </button>
              )}
            </div>
            <div className="form-input-wrapper">
              <span className="input-icon">
                <FinanceIcon name="shield" size={17} />
              </span>
              <input
                id="login-pass"
                type={showPassword ? 'text' : 'password'}
                className="with-toggle"
                value={formData.password}
                onChange={(e) => { setOtp(null); setFormData({ ...formData, password: e.target.value }); }}
                placeholder="Nhập mật khẩu của bạn"
                required
                autoComplete="current-password"
              />
              <button
                type="button"
                className="input-icon-btn"
                onClick={() => setShowPassword(!showPassword)}
                title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-label="Ẩn hiện mật khẩu"
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          {otp !== null && (
            <div className="form-field">
              <label htmlFor="login-otp">Mã xác thực qua email</label>
              <input id="login-otp" className="form-input" value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required />
              <button type="button" className="btn-text-emerald" disabled={loading} onClick={(e) => void handleSubmit(e, true)}>Gửi lại mã</button>
            </div>
          )}

          <button
            type="submit"
            className="btn-submit-emerald"
            disabled={loading}
          >
            {loading ? (
              <>
                <span className="spinner" />
                <span>Đang xử lý đăng nhập...</span>
              </>
            ) : (
              <>
                <span>Đăng nhập</span>
                <FinanceIcon name="arrow" size={17} />
              </>
            )}
          </button>
        </form>

        {/* Hoặc tiếp tục với Google */}
        <div className="mt-4 mb-2">
          <div className="relative flex py-2 items-center">
            <div className="flex-grow border-t border-gray-200 dark:border-slate-700"></div>
            <span className="flex-shrink mx-3 text-gray-400 text-xs font-semibold uppercase">Hoặc</span>
            <div className="flex-grow border-t border-gray-200 dark:border-slate-700"></div>
          </div>
          <GoogleSignInButton
            onSuccess={(res) => onSuccess(res)}
            onError={(msg) => setError(msg)}
            text="signin_with"
          />
        </div>

        <div className="modal-footer-box">
          <p className="modal-footer-text">
            Chưa có tài khoản Finora?{' '}
            <button
              type="button"
              className="btn-text-emerald"
              onClick={onSwitchToRegister}
            >
              Đăng ký tài khoản mới
            </button>
          </p>
        </div>
      </div>
    </div>,
    document.body
  );
}
