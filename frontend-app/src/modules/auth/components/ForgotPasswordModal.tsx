import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyRound, X, AlertTriangle, CheckCircle2, Eye, EyeOff, Lock } from 'lucide-react-native';
import { authApi } from '../api/authApi';
import { useAppTheme } from '../../../context/ThemeContext';

interface ForgotPasswordModalProps {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function ForgotPasswordModal({
  visible,
  onClose,
  onSuccess,
}: ForgotPasswordModalProps) {
  const { isDark, colors: themeColors } = useAppTheme();
  // 3 bước rõ ràng: 1. email -> 2. otp -> 3. new_password
  const [step, setStep] = useState<'email' | 'otp' | 'new_password'>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [emailFocused, setEmailFocused] = useState(false);
  const [otpFocused, setOtpFocused] = useState(false);
  const [newPasswordFocused, setNewPasswordFocused] = useState(false);
  const [confirmPasswordFocused, setConfirmPasswordFocused] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const countdownRef = React.useRef<any>(null);

  // Reset state mỗi khi mở modal
  React.useEffect(() => {
    if (visible) {
      setStep('email');
      setError('');
      setSuccessMsg('');
      setOtp('');
      setNewPassword('');
      setConfirmPassword('');
      setCountdown(0);
    }
    return () => {
      if (countdownRef.current) clearInterval(countdownRef.current);
    };
  }, [visible]);

  const startCountdown = () => {
    setCountdown(60);
    if (countdownRef.current) clearInterval(countdownRef.current);
    countdownRef.current = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(countdownRef.current);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  // Bước 1: Gửi OTP khôi phục
  const handleSendOtp = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return setError('Vui lòng nhập địa chỉ email hợp lệ');
    }

    setError('');
    setSuccessMsg('');
    setLoading(true);

    try {
      const res = await authApi.forgotPassword(cleanEmail);
      setSuccessMsg(res.message || 'Mã xác thực 6 số đã được gửi tới email của bạn');
      setStep('otp');
      startCountdown();
    } catch (err: any) {
      setError(err?.message || 'Không thể gửi mã xác thực. Vui lòng kiểm tra lại');
    } finally {
      setLoading(false);
    }
  };

  // Bước 2: Xác nhận OTP
  const handleVerifyOtp = async () => {
    setError('');
    setSuccessMsg('');

    if (otp.trim().length !== 6) {
      return setError('Vui lòng nhập đủ 6 chữ số mã OTP');
    }

    setLoading(true);
    try {
      await authApi.verifyResetOtp(email.trim(), otp.trim());
      setSuccessMsg('Mã xác thực chính xác! Vui lòng thiết lập mật khẩu mới.');
      setStep('new_password');
    } catch (err: any) {
      setError(err?.message || 'Mã OTP không chính xác hoặc đã hết hạn');
    } finally {
      setLoading(false);
    }
  };

  // Gửi lại mã OTP
  const handleResendOtp = async () => {
    if (countdown > 0 || resending) return;
    setError('');
    setSuccessMsg('');
    setResending(true);

    try {
      await authApi.forgotPassword(email.trim());
      setSuccessMsg('Mã OTP mới đã được gửi vào email của bạn!');
      startCountdown();
    } catch (err: any) {
      setError(err?.message || 'Không thể gửi lại mã OTP');
    } finally {
      setResending(false);
    }
  };

  // Bước 3: Đổi mật khẩu mới
  const handleResetPassword = async () => {
    setError('');
    setSuccessMsg('');

    if (newPassword.length < 8) {
      return setError('Mật khẩu mới phải có ít nhất 8 ký tự');
    }

    if (
      !/[A-Z]/.test(newPassword) ||
      !/[a-z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword) ||
      !/[!@#$%^&*]/.test(newPassword)
    ) {
      return setError('Mật khẩu cần tối thiểu 8 ký tự (chữ hoa, chữ thường, số, ký tự đặc biệt)');
    }

    if (newPassword !== confirmPassword) {
      return setError('Mật khẩu xác nhận không khớp');
    }

    setLoading(true);

    try {
      await authApi.resetPassword({
        email: email.trim(),
        token: otp.trim(),
        newPassword,
      });
      setSuccessMsg('Đặt lại mật khẩu thành công!');
      setTimeout(() => {
        onClose();
        if (onSuccess) onSuccess();
      }, 1500);
    } catch (err: any) {
      setError(err?.message || 'Không thể đặt lại mật khẩu. Vui lòng thử lại');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent={true}
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.keyboardWrap}
        >
          <View style={[styles.sheet, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder, borderWidth: 1 }]}>
            {/* Header popup */}
            <View style={[styles.header, isDark && { borderBottomColor: themeColors.cardBorder }]}>
              <View style={styles.titleWrap}>
                <View style={[styles.keyIconBox, isDark && { backgroundColor: themeColors.surfaceSubtle }]}>
                  <KeyRound size={20} color={isDark ? themeColors.accentGreen : '#006747'} strokeWidth={2.2} />
                </View>
                <View>
                  <Text style={[styles.title, isDark && { color: themeColors.textPrimary }]}>Quên mật khẩu</Text>
                  <Text style={[styles.subtitle, isDark && { color: themeColors.textSecondary }]}>
                    {step === 'email' && 'Nhập email để nhận mã OTP 6 số khôi phục'}
                    {step === 'otp' && `Nhập mã OTP 6 số đã gửi tới ${email}`}
                    {step === 'new_password' && 'Thiết lập mật khẩu mới cho tài khoản'}
                  </Text>
                </View>
              </View>

              <Pressable onPress={onClose} style={[styles.closeBtn, isDark && { backgroundColor: themeColors.surfaceSubtle }]} hitSlop={12}>
                <X size={18} color={isDark ? themeColors.textSecondary : '#475569'} strokeWidth={2.2} />
              </Pressable>
            </View>

            {/* Stepper Dots */}
            <View style={styles.stepIndicatorRow}>
              <View style={[styles.stepDot, styles.stepDotActive]} />
              <View style={[styles.stepLine, step !== 'email' && styles.stepLineActive]} />
              <View
                style={[
                  styles.stepDot,
                  (step === 'otp' || step === 'new_password') && styles.stepDotActive,
                ]}
              />
              <View style={[styles.stepLine, step === 'new_password' && styles.stepLineActive]} />
              <View
                style={[styles.stepDot, step === 'new_password' && styles.stepDotActive]}
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
              />
            </View>

            {/* Alert thông báo */}
            {error ? (
              <View style={styles.alertBox}>
                <AlertTriangle size={16} color="#DC2626" strokeWidth={2.2} />
                <Text style={styles.alertText}>{error}</Text>
              </View>
            ) : null}

            {successMsg ? (
              <View style={styles.successBox}>
                <CheckCircle2 size={16} color="#00A86B" strokeWidth={2.2} />
                <Text style={styles.successText}>{successMsg}</Text>
              </View>
            ) : null}

            <View style={styles.scrollBody}>
              {/* BƯỚC 1: NHẬP EMAIL */}
              {step === 'email' && (
                <View style={styles.stepGroup}>
                  <Text style={styles.formLabel}>
                    Địa chỉ Email <Text style={styles.required}>*</Text>
                  </Text>
                  <View
                    style={[
                      styles.inputWrap,
                      emailFocused && styles.inputWrapFocused,
                    ]}
                  >
                    <TextInput
                      value={email}
                      onChangeText={(val) => {
                        setEmail(val);
                        if (error) setError('');
                      }}
                      onFocus={() => setEmailFocused(true)}
                      onBlur={() => setEmailFocused(false)}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="email-address"
                      placeholder="name@email.com"
                      placeholderTextColor="#9ca3af"
                      style={styles.input}
                      returnKeyType="done"
                      onSubmitEditing={handleSendOtp}
                    />
                  </View>

                  <Pressable
                    onPress={handleSendOtp}
                    disabled={loading}
                    style={({ pressed }) => [
                      styles.ctaBtn,
                      loading && styles.ctaBtnDisabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    {loading ? (
                      <ActivityIndicator color="#ffffff" size="small" />
                    ) : (
                      <Text style={styles.ctaBtnText}>Gửi mã xác thực OTP →</Text>
                    )}
                  </Pressable>
                </View>
              )}

              {/* BƯỚC 2: NHẬP MÃ OTP 6 SỐ */}
              {step === 'otp' && (
                <View style={styles.stepGroup}>
                  <Text style={styles.formLabel}>
                    Mã xác thực OTP (6 chữ số) <Text style={styles.required}>*</Text>
                  </Text>
                  <View
                    style={[
                      styles.inputWrap,
                      otpFocused && styles.inputWrapFocused,
                    ]}
                  >
                    <TextInput
                      value={otp}
                      onChangeText={(val) => {
                        setOtp(val.replace(/\D/g, ''));
                        if (error) setError('');
                      }}
                      onFocus={() => setOtpFocused(true)}
                      onBlur={() => setOtpFocused(false)}
                      keyboardType="number-pad"
                      maxLength={6}
                      placeholder="123456"
                      placeholderTextColor="#9ca3af"
                      style={[styles.input, styles.otpInput]}
                      returnKeyType="done"
                      onSubmitEditing={handleVerifyOtp}
                    />
                  </View>

                  <View style={styles.otpActionRow}>
                    <Pressable
                      onPress={() => {
                        setError('');
                        setSuccessMsg('');
                        setStep('email');
                      }}
                      hitSlop={8}
                    >
                      <Text style={styles.changeEmailText}>← Đổi email khác</Text>
                    </Pressable>

                    <Pressable
                      onPress={handleResendOtp}
                      disabled={countdown > 0 || resending}
                      hitSlop={8}
                    >
                      <Text
                        style={[
                          styles.resendOtpText,
                          (countdown > 0 || resending) && styles.resendOtpDisabled,
                        ]}
                      >
                        {resending
                          ? 'Đang gửi...'
                          : countdown > 0
                            ? `Gửi lại (${countdown}s)`
                            : 'Gửi lại mã OTP'}
                      </Text>
                    </Pressable>
                  </View>

                  <Pressable
                    onPress={handleVerifyOtp}
                    disabled={loading}
                    style={({ pressed }) => [
                      styles.ctaBtn,
                      loading && styles.ctaBtnDisabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    {loading ? (
                      <ActivityIndicator color="#ffffff" size="small" />
                    ) : (
                      <Text style={styles.ctaBtnText}>Xác thực OTP →</Text>
                    )}
                  </Pressable>
                </View>
              )}

              {/* BƯỚC 3: THIẾT LẬP MẬT KHẨU MỚI */}
              {step === 'new_password' && (
                <View style={styles.stepGroup}>
                  <Text style={styles.formLabel}>
                    Mật khẩu mới <Text style={styles.required}>*</Text>
                  </Text>
                  <View
                    style={[
                      styles.inputWrap,
                      newPasswordFocused && styles.inputWrapFocused,
                    ]}
                  >
                    <TextInput
                      value={newPassword}
                      onChangeText={(val) => {
                        setNewPassword(val);
                        if (error) setError('');
                      }}
                      onFocus={() => setNewPasswordFocused(true)}
                      onBlur={() => setNewPasswordFocused(false)}
                      secureTextEntry={!showPassword}
                      placeholder="Tối thiểu 8 ký tự"
                      placeholderTextColor="#9ca3af"
                      style={styles.input}
                      returnKeyType="next"
                    />
                    <Pressable
                      onPress={() => setShowPassword(!showPassword)}
                      style={styles.eyeBtn}
                      hitSlop={8}
                    >
                      {showPassword ? (
                        <Eye size={20} color="#6b7571" strokeWidth={1.8} />
                      ) : (
                        <EyeOff size={20} color="#8c9c93" strokeWidth={1.8} />
                      )}
                    </Pressable>
                  </View>

                  <Text style={styles.formLabel}>
                    Xác nhận mật khẩu mới <Text style={styles.required}>*</Text>
                  </Text>
                  <View
                    style={[
                      styles.inputWrap,
                      confirmPasswordFocused && styles.inputWrapFocused,
                    ]}
                  >
                    <TextInput
                      value={confirmPassword}
                      onChangeText={(val) => {
                        setConfirmPassword(val);
                        if (error) setError('');
                      }}
                      onFocus={() => setConfirmPasswordFocused(true)}
                      onBlur={() => setConfirmPasswordFocused(false)}
                      secureTextEntry={!showConfirmPassword}
                      placeholder="Nhập lại mật khẩu mới"
                      placeholderTextColor="#9ca3af"
                      style={styles.input}
                      returnKeyType="done"
                      onSubmitEditing={handleResetPassword}
                    />
                    <Pressable
                      onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                      style={styles.eyeBtn}
                      hitSlop={8}
                    >
                      {showConfirmPassword ? (
                        <Eye size={20} color="#6b7571" strokeWidth={1.8} />
                      ) : (
                        <EyeOff size={20} color="#8c9c93" strokeWidth={1.8} />
                      )}
                    </Pressable>
                  </View>

                  <View style={styles.passwordHintBox}>
                    <Lock size={14} color="#006747" strokeWidth={2} />
                    <Text style={styles.passwordHintText}>
                      Mật khẩu từ 8 ký tự (chữ hoa, chữ thường, số, ký tự đặc biệt).
                    </Text>
                  </View>

                  <Pressable
                    onPress={handleResetPassword}
                    disabled={loading}
                    style={({ pressed }) => [
                      styles.ctaBtn,
                      loading && styles.ctaBtnDisabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    {loading ? (
                      <ActivityIndicator color="#ffffff" size="small" />
                    ) : (
                      <Text style={styles.ctaBtnText}>Lưu mật khẩu mới →</Text>
                    )}
                  </Pressable>
                </View>
              )}
            </View>

            {/* Footer popup */}

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
