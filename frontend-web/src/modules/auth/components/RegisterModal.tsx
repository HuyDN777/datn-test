import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { authApi, type RegisterRequest } from '../api/authApi';
import { FinanceIcon } from '../../core/components/FinanceIcon';
import { DatePicker } from '../../core/components/DatePicker';
import { GoogleSignInButton } from './GoogleSignInButton';
import { LegalTermsModal } from '../../legal/components/LegalTermsModal';
import './AuthModal.css';

interface RegisterModalProps {
  onClose: () => void;
  onSuccess: (authRes?: any) => void;
  onSwitchToLogin: () => void;
}

export function RegisterModal({ onClose, onSuccess, onSwitchToLogin }: RegisterModalProps) {
  const [formData, setFormData] = useState<Omit<RegisterRequest, 'emailVerificationToken'> & { otp: string }>({
    email: '',
    password: '',
    fullName: '',
    username: '',
    dateOfBirth: '',
    otp: '',
  });
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [emailVerificationToken, setEmailVerificationToken] = useState<string | null>(null);
  const emailVerified = Boolean(emailVerificationToken);
  const [countdown, setCountdown] = useState(0);
  const [error, setError] = useState('');
  const [legalModalTab, setLegalModalTab] = useState<'privacy' | 'terms' | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  // Đếm ngược gửi lại mã OTP (60s)
  const startCountdown = () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    setCountdown(60);
    timerRef.current = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          if (timerRef.current) window.clearInterval(timerRef.current);
          timerRef.current = null;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const handleSendOtp = async () => {
    const cleanEmail = formData.email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Vui lòng nhập địa chỉ email hợp lệ trước khi gửi mã');
      return;
    }

    setError('');
    setSendingOtp(true);

    try {
      await authApi.sendRegisterOtp(cleanEmail);
      setOtpSent(true);
      setEmailVerificationToken(null);
      setFormData((current) => ({ ...current, otp: '' }));
      startCountdown();
    } catch (err: any) {
      setError(err?.message || 'Không thể gửi mã xác thực. Vui lòng kiểm tra lại');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyOtp = async () => {
    const cleanEmail = formData.email.trim();
    const cleanOtp = (formData.otp || '').trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Vui lòng nhập địa chỉ email hợp lệ');
      return;
    }
    if (cleanOtp.length < 6) {
      setError('Vui lòng nhập đủ 6 số mã OTP');
      return;
    }

    setError('');
    setVerifyingOtp(true);
    try {
      const result = await authApi.verifyRegisterOtp(cleanEmail, cleanOtp);
      setEmailVerificationToken(result.emailVerificationToken);
      setFormData((current) => ({ ...current, otp: '' }));
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setCountdown(0);
    } catch (err: any) {
      setError(err?.message || 'Mã OTP không đúng hoặc đã hết hạn');
    } finally {
      setVerifyingOtp(false);
    }
  };

  const validateForm = () => {
    if (!formData.fullName.trim()) {
      setError('Vui lòng nhập họ và tên của bạn');
      return false;
    }

    if (!formData.email.trim() || !formData.email.includes('@')) {
      setError('Email không hợp lệ');
      return false;
    }

    if (formData.password.length < 8) {
      setError('Mật khẩu phải có ít nhất 8 ký tự');
      return false;
    }

    if (!/[A-Z]/.test(formData.password) || !/[a-z]/.test(formData.password) || !/[0-9]/.test(formData.password) || !/[!@#$%^&*]/.test(formData.password)) {
      setError('Mật khẩu cần tối thiểu 8 ký tự (gồm chữ hoa, chữ thường, số và ký tự đặc biệt !@#$%^&*)');
      return false;
    }

    if (formData.password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp');
      return false;
    }

    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!validateForm()) {
      return;
    }
    if (!emailVerificationToken) {
      setError('Vui lòng lấy mã OTP và nhấn "Xác nhận" để xác thực email trước khi đăng ký');
      return;
    }

    setLoading(true);

    try {
      await authApi.register({
        email: formData.email.trim(),
        password: formData.password,
        fullName: formData.fullName.trim(),
        username: formData.username?.trim() || undefined,
        dateOfBirth: formData.dateOfBirth || undefined,
        emailVerificationToken,
      });
      onSuccess();
    } catch (err: any) {
      if (err?.errorCode === 'REGISTRATION_VERIFICATION_INVALID') {
        setEmailVerificationToken(null);
        setOtpSent(false);
      }
      setError(err?.message || 'Đăng ký thất bại, vui lòng thử lại');
    } finally {
      setLoading(false);
    }
  };

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet modal-register-sheet" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close-btn" onClick={onClose} aria-label="Đóng cửa sổ">
          ✕
        </button>

        <div className="modal-sheet-body">
          <div className="modal-top-header">
          <h2 className="modal-header-title">Đăng ký tài khoản</h2>
          <p className="modal-subtitle">Trải nghiệm quản lý chi tiêu và trợ lý thông minh ngay hôm nay</p>
        </div>

        {error && (
          <div className="form-alert error" role="alert">
            <span>⚠️</span>
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form compact-form">
          {/* Row 1: Họ và tên & Username */}
          <div className="form-row-2col">
            <div className="form-field">
              <label className="form-label" htmlFor="reg-fullname">Họ và tên *</label>
              <div className="form-input-wrapper">
                <span className="input-icon">
                  <FinanceIcon name="user" size={16} />
                </span>
                <input
                  id="reg-fullname"
                  type="text"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  placeholder="Nguyễn Văn A"
                  required
                  autoComplete="name"
                  autoFocus
                />
              </div>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="reg-username">
                <span>Username</span>
                <span className="form-optional-tag">(tùy chọn)</span>
              </label>
              <div className="form-input-wrapper">
                <span className="input-icon">@</span>
                <input
                  id="reg-username"
                  type="text"
                  value={formData.username}
                  onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                  placeholder="VD: nguyen_vana"
                  autoComplete="username"
                />
              </div>
            </div>
          </div>

          {/* Row 2: Email & Ngày sinh */}
          <div className="form-row-2col">
            <div className="form-field">
              <label className="form-label" htmlFor="reg-email">Email *</label>
              <div className="form-input-wrapper">
                <span className="input-icon">✉️</span>
                <input
                  id="reg-email"
                  type="email"
                  value={formData.email}
                  disabled={emailVerified || sendingOtp || verifyingOtp}
                  onChange={(e) => {
                    setFormData({ ...formData, email: e.target.value, otp: '' });
                    if (otpSent || emailVerified) {
                      setOtpSent(false);
                      setEmailVerificationToken(null);
                      setCountdown(0);
                    }
                  }}
                  placeholder="name@email.com"
                  required
                  autoComplete="email"
                />
              </div>
            </div>

            <div className="form-field">
              <label className="form-label">
                <span>Ngày sinh</span>
                <span className="form-optional-tag">(tùy chọn)</span>
              </label>
              <DatePicker
                value={formData.dateOfBirth}
                onChange={(val) => setFormData({ ...formData, dateOfBirth: val })}
                placeholder="dd/mm/yyyy"
                maxDate={new Date()}
                className="h-[42px] rounded-[11px] border-[#dfe5e1] text-[13px] shadow-none"
              />
            </div>
          </div>

          {/* Thông báo đã gửi OTP nằm ngay dưới dòng nhập Email */}
          {otpSent && !emailVerified && (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-[12px] leading-relaxed text-[#065f46]"
            >
              ✅ Đã gửi mã OTP 6 số đến <strong>{formData.email.trim()}</strong>. Nếu không tìm thấy trong hộp thư đến, vui lòng kiểm tra trong mục <strong>Thư rác (Spam)</strong>.
            </div>
          )}

          {/* Row 3: Mã OTP (ẩn khi đã xác nhận đúng OTP và thay bằng trạng thái đã xác nhận) */}
          {emailVerified ? (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-[#007F53]"
            >
              <span className="flex items-center gap-2">
                <CheckCircle2 size={16} />
                <span>Email đã được xác nhận thành công</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setEmailVerificationToken(null);
                  setOtpSent(false);
                  setFormData((prev) => ({ ...prev, otp: '' }));
                }}
                className="text-[11.5px] font-bold text-[#007F53] underline hover:text-[#065f46]"
              >
                Đổi email
              </button>
            </div>
          ) : (
            <div className="form-field">
              <label className="form-label" htmlFor="reg-otp">Mã OTP xác thực email *</label>
              <div className="flex items-center gap-2">
                <div className="form-input-wrapper flex-1">
                  <span className="input-icon">🔑</span>
                  <input
                    id="reg-otp"
                    type="text"
                    maxLength={6}
                    value={formData.otp}
                    onChange={(e) => setFormData({ ...formData, otp: e.target.value.replace(/\D/g, '') })}
                    placeholder="Nhập 6 số OTP"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={sendingOtp || verifyingOtp || countdown > 0}
                  className="btn-submit-emerald whitespace-nowrap"
                  style={{
                    width: 'auto',
                    marginTop: 0,
                    padding: '10px 12px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    borderRadius: '11px',
                    minWidth: '92px',
                  }}
                >
                  {sendingOtp
                    ? 'Đang gửi...'
                    : countdown > 0
                      ? `Gửi lại (${countdown}s)`
                      : otpSent
                        ? 'Gửi lại'
                        : 'Lấy mã'}
                </button>
                {otpSent && (
                  <button
                    type="button"
                    onClick={handleVerifyOtp}
                    disabled={sendingOtp || verifyingOtp || (formData.otp || '').trim().length < 6}
                    className="whitespace-nowrap rounded-[11px] border border-[#007F53] bg-emerald-50 px-3.5 py-2.5 text-[12.5px] font-bold text-[#007F53] transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {verifyingOtp ? 'Đang kiểm tra...' : 'Xác nhận'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Row 4: Password and Confirm password in 2 columns */}
          <div className="form-row-2col">
            <div className="form-field">
              <label className="form-label" htmlFor="reg-pass">Mật khẩu *</label>
              <div className="form-input-wrapper">
                <span className="input-icon">
                  <FinanceIcon name="shield" size={16} />
                </span>
                <input
                  id="reg-pass"
                  type={showPassword ? 'text' : 'password'}
                  className="with-toggle"
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder="Tối thiểu 8 ký tự"
                  required
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="input-icon-btn"
                  onClick={() => setShowPassword(!showPassword)}
                  title={showPassword ? 'Ẩn' : 'Hiện'}
                  aria-label="Ẩn hiện mật khẩu"
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="reg-confirm-pass">Xác nhận mật khẩu *</label>
              <div className="form-input-wrapper">
                <span className="input-icon">
                  <FinanceIcon name="shield" size={16} />
                </span>
                <input
                  id="reg-confirm-pass"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Nhập lại mật khẩu"
                  required
                  autoComplete="new-password"
                />
              </div>
            </div>
          </div>

          {/* Compact security notice */}
          <p className="password-policy-hint">
            🔒 Mật khẩu từ 8 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt (!@#$%^&*)
          </p>

          {/* Điều khoản dịch vụ & Chính sách bảo mật */}
          <p className="privacy-terms-agreement">
            Bằng việc nhấn đăng ký, bạn đồng ý với{' '}
            <button
              type="button"
              className="privacy-link-text-btn"
              onClick={() => setLegalModalTab('terms')}
            >
              Điều khoản dịch vụ
            </button>{' '}
            &{' '}
            <button
              type="button"
              className="privacy-link-text-btn"
              onClick={() => setLegalModalTab('privacy')}
            >
              Chính sách bảo mật
            </button>{' '}
            của Finora.
          </p>

          <button type="submit" className="btn-submit-emerald" disabled={loading}>
            {loading ? 'Đang tạo tài khoản...' : 'Đăng ký ngay'}
          </button>
        </form>

        <div className="mt-4 mb-2">
          <div className="relative flex py-2 items-center">
            <div className="flex-grow border-t border-gray-200 dark:border-slate-700"></div>
            <span className="flex-shrink mx-3 text-gray-400 text-xs font-semibold uppercase">Hoặc</span>
            <div className="flex-grow border-t border-gray-200 dark:border-slate-700"></div>
          </div>
          <GoogleSignInButton onSuccess={onSuccess} onError={setError} text="signup_with" />
        </div>

        <div className="modal-footer-box">
          <p className="modal-footer-text">
            Đã có tài khoản?{' '}
            <button
              type="button"
              onClick={onSwitchToLogin}
              className="btn-text-emerald"
            >
              Đăng nhập ngay
            </button>
          </p>
        </div>
        </div>
      </div>

      <LegalTermsModal
        isOpen={legalModalTab !== null}
        onClose={() => setLegalModalTab(null)}
        initialTab={legalModalTab || 'terms'}
      />
    </div>,
    document.body
  );
}
