import React, { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { AppAlert as Alert } from '../../../context/DialogContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FinanceIcon } from '../../core/components/FinanceIcon';
import { userProfileApi, type LoginSessionOverview } from '../api/userProfileApi';
import { authStorage } from '../../auth/api/authApi';
import { useAppTheme } from '../../../context/ThemeContext';

interface SecurityScreenProps {
  onBack: () => void;
  userEmail?: string;
  onLogoutRequested?: () => void;
}

export function SecurityScreen({
  onBack,
  userEmail,
  onLogoutRequested,
}: SecurityScreenProps) {
  const insets = useSafeAreaInsets();
  const { isDark, colors: themeColors } = useAppTheme();

  // Trạng thái màn hình bên trong: 'OVERVIEW' | 'CHANGE_PASSWORD'
  const [currentView, setCurrentView] = useState<'OVERVIEW' | 'CHANGE_PASSWORD'>('OVERVIEW');

  // Form đổi mật khẩu
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPass, setShowCurrentPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [isSubmittingPass, setIsSubmittingPass] = useState(false);

  // Tùy chọn bảo mật nhanh (sinh trắc học, 2FA)
  const [biometricEnabled, setBiometricEnabled] = useState(true);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [loginAlertEnabled, setLoginAlertEnabled] = useState(true);

  const [sessions, setSessions] = useState<LoginSessionOverview | null>(null);
  const [sessionError, setSessionError] = useState(false);
  const [sessionRequest, setSessionRequest] = useState(0);
  const loadingSessions = sessions === null && !sessionError;
  const visibleSessions = sessions ? [...sessions.devices, ...sessions.history] : [];

  useEffect(() => {
    // 1. Nạp trạng thái 2FA và Cảnh báo đăng nhập từ thông tin profile
    userProfileApi.getProfile().then((data) => {
      if (data) {
        if (typeof data.mfaEnabled === 'boolean') {
          setTwoFactorEnabled(data.mfaEnabled);
        }
        if (typeof data.loginAlertEnabled === 'boolean') {
          setLoginAlertEnabled(data.loginAlertEnabled);
        }
      }
    });

  }, []);

  useEffect(() => {
    const controller = new AbortController();
    userProfileApi.getActiveDevices(controller.signal).then((devices) => {
      if (!controller.signal.aborted) setSessions(devices);
    }).catch(() => {
      if (!controller.signal.aborted) setSessionError(true);
    });
    return () => controller.abort();
  }, [sessionRequest]);

  const reloadSessions = () => {
    setSessionError(false);
    setSessions(null);
    setSessionRequest((value) => value + 1);
  };

  const resetPassForm = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowCurrentPass(false);
    setShowNewPass(false);
    setShowConfirmPass(false);
  };

  const handleChangePassword = async () => {
    if (!currentPassword.trim()) {
      Alert.alert('Lỗi', 'Vui lòng nhập mật khẩu hiện tại');
      return;
    }
    if (!newPassword.trim()) {
      Alert.alert('Lỗi', 'Vui lòng nhập mật khẩu mới');
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert('Lỗi', 'Mật khẩu mới phải có tối thiểu 8 ký tự');
      return;
    }
    if (newPassword === currentPassword) {
      Alert.alert('Lỗi', 'Mật khẩu mới không được trùng với mật khẩu hiện tại');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('Lỗi', 'Xác nhận mật khẩu mới không trùng khớp');
      return;
    }

    setIsSubmittingPass(true);
    try {
      const res = await userProfileApi.changePassword({
        currentPassword: currentPassword.trim(),
        newPassword: newPassword.trim(),
      });
      Alert.alert('Thành công', res.message || 'Mật khẩu của bạn đã được cập nhật thành công!');
      resetPassForm();
      setCurrentView('OVERVIEW');
    } catch (err: any) {
      Alert.alert('Thất bại', err.message || 'Không thể đổi mật khẩu, vui lòng kiểm tra lại');
    } finally {
      setIsSubmittingPass(false);
    }
  };

  return (
    <View style={[styles.container, isDark && { backgroundColor: themeColors.background }]}>
      <StatusBar
        barStyle={isDark ? 'light-content' : 'dark-content'}
        animated
      />
      {/* ── HEADER THANH ĐIỀU HƯỚNG TRANG ── */}
      <View style={[styles.headerBar, { paddingTop: Math.max(insets.top, 14) + 4 }, isDark && { backgroundColor: themeColors.surface, borderBottomColor: themeColors.cardBorder }]}>
        <Pressable
          onPress={() => {
            if (currentView === 'CHANGE_PASSWORD') {
              resetPassForm();
              setCurrentView('OVERVIEW');
            } else {
              onBack();
            }
          }}
          style={({ pressed }) => [
            styles.backBtn,
            isDark && { backgroundColor: themeColors.surfaceSubtle },
            pressed && styles.pressed,
          ]}
          hitSlop={10}
        >
          <FinanceIcon name="chevron-left" size={20} color={isDark ? themeColors.textPrimary : "#0F172A"} />
        </Pressable>

        <Text style={[styles.headerTitle, isDark && { color: themeColors.textPrimary }]}>
          {currentView === 'CHANGE_PASSWORD' ? 'Đổi mật khẩu' : 'Đăng nhập & Bảo mật'}
        </Text>

        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          style={styles.contentScroll}
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 20 }}
          showsVerticalScrollIndicator={false}
        >
          {currentView === 'OVERVIEW' ? (
            <>
              {/* 1. KHỐI TÀI KHOẢN ĐĂNG NHẬP */}
              <View style={[styles.infoBannerCard, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }]}>
                <View style={[styles.infoBannerIcon, isDark && { backgroundColor: 'rgba(16, 185, 129, 0.16)' }]}>
                  <FinanceIcon name="user" size={19} color={isDark ? '#34D399' : '#059669'} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.infoBannerLabel, isDark && { color: themeColors.textSecondary }]}>Tài khoản liên kết</Text>
                  <Text style={[styles.infoBannerValue, isDark && { color: themeColors.textPrimary }]} numberOfLines={1}>
                    {userEmail || authStorage.getUser()?.email || 'Chưa cập nhật email'}
                  </Text>
                </View>
                <View style={styles.badgeActive}>
                  <Text style={styles.badgeActiveText}>Đã xác minh</Text>
                </View>
              </View>

              {/* 2. NHÓM BẢO MẬT MẬT KHẨU */}
              <Text style={[styles.sectionTitle, isDark && { color: themeColors.accentGreen }]}>MẬT KHẨU & ĐĂNG NHẬP</Text>
              <View style={[styles.menuCard, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }]}>
                <Pressable
                  onPress={() => setCurrentView('CHANGE_PASSWORD')}
                  style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
                >
                  <View style={[styles.menuIconWrap, { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.16)' : '#EFF6FF' }]}>
                    <FinanceIcon name="shield" size={17} color={isDark ? '#60A5FA' : '#2563EB'} />
                  </View>
                  <View style={styles.menuTextWrap}>
                    <Text style={[styles.menuRowTitle, isDark && { color: themeColors.textPrimary }]}>Đổi mật khẩu</Text>
                    <Text style={[styles.menuRowSub, isDark && { color: themeColors.textSecondary }]}>Cập nhật mật khẩu định kỳ để an toàn</Text>
                  </View>
                  <Text style={styles.menuRowChevron}>›</Text>
                </Pressable>

                <View style={[styles.rowDivider, isDark && { backgroundColor: themeColors.cardBorder }]} />

                <View style={styles.menuRow}>
                  <View style={[styles.menuIconWrap, { backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5' }]}>
                    <FinanceIcon name="scan" size={17} color={isDark ? '#34D399' : '#059669'} />
                  </View>
                  <View style={styles.menuTextWrap}>
                    <Text style={[styles.menuRowTitle, isDark && { color: themeColors.textPrimary }]}>Mở khóa sinh trắc học</Text>
                    <Text style={[styles.menuRowSub, isDark && { color: themeColors.textSecondary }]}>Vân tay / FaceID khi mở Finora</Text>
                  </View>
                  <Switch
                    value={biometricEnabled}
                    onValueChange={setBiometricEnabled}
                    trackColor={{ false: '#CBD5E1', true: '#10B981' }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </View>

              {/* 3. NHÓM BẢO VỆ NÂNG CAO */}
              <Text style={[styles.sectionTitle, isDark && { color: themeColors.accentGreen }]}>BẢO VỆ NÂNG CAO</Text>
              <View style={[styles.menuCard, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }]}>
                <View style={styles.menuRow}>
                  <View style={[styles.menuIconWrap, { backgroundColor: isDark ? 'rgba(99, 102, 241, 0.16)' : '#EEF2FF' }]}>
                    <FinanceIcon name="shield" size={17} color={isDark ? '#818CF8' : '#4F46E5'} />
                  </View>
                  <View style={styles.menuTextWrap}>
                    <Text style={[styles.menuRowTitle, isDark && { color: themeColors.textPrimary }]}>Xác thực 2 yếu tố (2FA)</Text>
                    <Text style={[styles.menuRowSub, isDark && { color: themeColors.textSecondary }]}>Yêu cầu mã OTP qua Email khi đăng nhập máy lạ</Text>
                  </View>
                  <Switch
                    value={twoFactorEnabled}
                    onValueChange={async (val) => {
                      setTwoFactorEnabled(val);
                      try {
                        await userProfileApi.updateSecuritySettings({ twoFactorEnabled: val });
                        Alert.alert(
                          'Xác thực 2 bước (2FA)',
                          val
                            ? 'Đã BẬT xác thực 2 bước. Lần đăng nhập tiếp theo hệ thống sẽ gửi mã OTP xác nhận về Email của bạn.'
                            : 'Đã TẮT xác thực 2 bước.'
                        );
                      } catch (err: any) {
                        setTwoFactorEnabled(!val);
                        Alert.alert('Lỗi', err.message || 'Không thể cập nhật 2FA');
                      }
                    }}
                    trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                <View style={[styles.rowDivider, isDark && { backgroundColor: themeColors.cardBorder }]} />

                <View style={styles.menuRow}>
                  <View style={[styles.menuIconWrap, { backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FEF3C7' }]}>
                    <FinanceIcon name="bell" size={17} color={isDark ? '#FBBF24' : '#D97706'} />
                  </View>
                  <View style={styles.menuTextWrap}>
                    <Text style={[styles.menuRowTitle, isDark && { color: themeColors.textPrimary }]}>Cảnh báo đăng nhập lạ</Text>
                    <Text style={[styles.menuRowSub, isDark && { color: themeColors.textSecondary }]}>Gửi thông báo khi có thiết bị mới truy cập</Text>
                  </View>
                  <Switch
                    value={loginAlertEnabled}
                    onValueChange={async (val) => {
                      setLoginAlertEnabled(val);
                      try {
                        await userProfileApi.updateSecuritySettings({ loginAlertEnabled: val });
                      } catch (err: any) {
                        setLoginAlertEnabled(!val);
                        Alert.alert('Lỗi', err.message || 'Không thể cập nhật cảnh báo');
                      }
                    }}
                    trackColor={{ false: '#CBD5E1', true: '#D97706' }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </View>

              <View style={styles.sectionHeaderRow}>
                <Text style={[styles.sectionTitle, isDark && { color: themeColors.accentGreen }]}>
                  PHIÊN ĐĂNG NHẬP{sessions ? ` (${sessions.devices.length} còn hiệu lực)` : ''}
                </Text>
                {loadingSessions ? (
                  <ActivityIndicator size="small" color="#059669" />
                ) : (
                  <Pressable onPress={reloadSessions} accessibilityRole="button">
                    <Text style={[styles.deviceSub, { color: themeColors.accentGreen }]}>Làm mới</Text>
                  </Pressable>
                )}
              </View>

              {!loadingSessions && (
                <View style={[styles.menuCard, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }]}>
                  {(sessionError || visibleSessions.length === 0) && (
                    <View style={styles.deviceRow}>
                      <Text style={[styles.deviceSub, isDark && { color: themeColors.textSecondary }]}>
                        {sessionError ? 'Không tải được danh sách phiên. Vui lòng thử lại.' : 'Chưa có phiên đăng nhập còn hiệu lực.'}
                      </Text>
                    </View>
                  )}
                  {visibleSessions.map((session, index) => {
                    const ended = 'endedAt' in session;
                    const current = 'current' in session && session.current;
                    const dateLabel = ended
                      ? session.status === 'LOGGED_OUT' ? "Đã đăng xuất" : "Đã hết hạn"
                      : 'Cập nhật phiên lúc';
                    const date = ended ? session.endedAt : session.createdAt;
                    const name = session.deviceName && session.deviceName !== 'Unknown Device'
                      ? session.deviceName
                      : current
                        ? Platform.OS === 'ios' ? 'Finora iOS' : 'Finora Android'
                        : 'Phiên chưa nhận diện thiết bị';
                    return (
                      <React.Fragment key={session.id}>
                        {index > 0 && <View style={[styles.rowDivider, isDark && { backgroundColor: themeColors.cardBorder }]} />}
                        <View style={styles.deviceRow}>
                          <View style={[styles.deviceIconCircle, isDark && { backgroundColor: themeColors.surfaceSubtle }]}>
                            <FinanceIcon name="shield" size={16} color={themeColors.accentGreen} />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.deviceName, isDark && { color: themeColors.textPrimary }]}>{name}</Text>
                            <Text style={[styles.deviceSub, isDark && { color: themeColors.textSecondary }]}>
                              {dateLabel} {new Date(date).toLocaleString('vi-VN')}
                            </Text>
                          </View>
                          {current && (
                            <View style={styles.currentDeviceBadge}>
                              <Text style={styles.currentDeviceBadgeText}>Hiện tại</Text>
                            </View>
                          )}
                        </View>
                      </React.Fragment>
                    );
                  })}
                </View>
              )}

              <View style={[styles.sessionPolicyNotice, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }]}>
                <FinanceIcon name="leaf" size={14} color="#059669" />
                <Text style={[styles.sessionPolicyText, isDark && { color: themeColors.textSecondary }]}>
                  Một thiết bị có thể có nhiều phiên đăng nhập. Phiên còn hiệu lực có thể tồn tại cả khi ứng dụng đã đóng.
                </Text>
              </View>

              {/* Nút Đăng xuất thiết bị */}
              <Pressable
                onPress={() => {
                  Alert.alert(
                    'Đăng xuất phiên làm việc',
                    'Bạn có muốn đăng xuất khỏi tài khoản trên thiết bị này?',
                    [
                      { text: 'Hủy', style: 'cancel' },
                      {
                        text: 'Đăng xuất',
                        style: 'destructive',
                        onPress: () => {
                          onLogoutRequested?.();
                        },
                      },
                    ]
                  );
                }}
                style={({ pressed }) => [
                  styles.logoutCardBtn,
                  isDark && { backgroundColor: themeColors.surface, borderColor: '#EF4444' },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.logoutCardBtnText}>Đăng xuất khỏi thiết bị này</Text>
              </Pressable>
            </>
          ) : (
            /* VIEW: ĐỔI MẬT KHẨU */
            <View style={styles.formContainer}>
              <Text style={[styles.formGuideText, isDark && { color: themeColors.textSecondary }]}>
                Mật khẩu mới cần dài ít nhất 8 ký tự, kết hợp chữ cái và số để đảm bảo độ an toàn cao nhất cho tài khoản của bạn.
              </Text>

              {/* Mật khẩu hiện tại */}
              <View style={styles.inputGroup}>
                <Text style={[styles.inputLabel, isDark && { color: themeColors.textSecondary }]}>Mật khẩu hiện tại *</Text>
                <View style={[styles.inputWrap, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }]}>
                  <TextInput
                    style={[styles.textInput, isDark && { color: themeColors.textPrimary }]}
                    placeholder="Nhập mật khẩu đang sử dụng"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry={!showCurrentPass}
                    value={currentPassword}
                    onChangeText={setCurrentPassword}
                    autoCapitalize="none"
                  />
                  <Pressable
                    onPress={() => setShowCurrentPass(!showCurrentPass)}
                    hitSlop={10}
                    style={styles.eyeBtn}
                  >
                    <Text style={{ fontSize: 13, color: '#047857', fontWeight: '700' }}>
                      {showCurrentPass ? 'Ẩn' : 'Hiện'}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {/* Mật khẩu mới */}
              <View style={styles.inputGroup}>
                <Text style={[styles.inputLabel, isDark && { color: themeColors.textSecondary }]}>Mật khẩu mới *</Text>
                <View style={[styles.inputWrap, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }]}>
                  <TextInput
                    style={[styles.textInput, isDark && { color: themeColors.textPrimary }]}
                    placeholder="Tối thiểu 6 ký tự"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry={!showNewPass}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    autoCapitalize="none"
                  />
                  <Pressable
                    onPress={() => setShowNewPass(!showNewPass)}
                    hitSlop={10}
                    style={styles.eyeBtn}
                  >
                    <Text style={{ fontSize: 13, color: '#047857', fontWeight: '700' }}>
                      {showNewPass ? 'Ẩn' : 'Hiện'}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {/* Xác nhận mật khẩu mới */}
              <View style={styles.inputGroup}>
                <Text style={[styles.inputLabel, isDark && { color: themeColors.textSecondary }]}>Xác nhận mật khẩu mới *</Text>
                <View style={[styles.inputWrap, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }]}>
                  <TextInput
                    style={[styles.textInput, isDark && { color: themeColors.textPrimary }]}
                    placeholder="Nhập lại mật khẩu mới"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry={!showConfirmPass}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    autoCapitalize="none"
                  />
                  <Pressable
                    onPress={() => setShowConfirmPass(!showConfirmPass)}
                    hitSlop={10}
                    style={styles.eyeBtn}
                  >
                    <Text style={{ fontSize: 13, color: '#047857', fontWeight: '700' }}>
                      {showConfirmPass ? 'Ẩn' : 'Hiện'}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {/* NÚT CẬP NHẬT MẬT KHẨU */}
              <Pressable
                onPress={handleChangePassword}
                disabled={isSubmittingPass}
                style={({ pressed }) => [
                  styles.primarySubmitBtn,
                  pressed && styles.pressed,
                  isSubmittingPass && { opacity: 0.7 },
                ]}
              >
                {isSubmittingPass ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primarySubmitBtnText}>Cập nhật mật khẩu</Text>
                )}
              </Pressable>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  contentScroll: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  infoBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 12,
  },
  infoBannerIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoBannerLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    marginBottom: 2,
  },
  infoBannerValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  badgeActive: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  badgeActiveText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#059669',
  },
  sectionTitle: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
    marginBottom: 8,
    marginLeft: 4,
  },
  menuCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 18,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    gap: 12,
  },
  menuIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuTextWrap: {
    flex: 1,
  },
  menuRowTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 2,
  },
  menuRowSub: {
    fontSize: 11.5,
    color: '#64748B',
  },
  menuRowChevron: {
    fontSize: 20,
    color: '#CBD5E1',
    fontWeight: '700',
  },
  rowDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingRight: 4,
  },
  sessionPolicyNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#DCFCE7',
    padding: 12,
    borderRadius: 14,
    marginBottom: 16,
  },
  sessionPolicyText: {
    flex: 1,
    fontSize: 11.5,
    color: '#166534',
    lineHeight: 16,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 12,
  },
  deviceIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceDotOnline: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#10B981',
  },
  deviceName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 2,
  },
  deviceSub: {
    fontSize: 11,
    color: '#64748B',
  },
  currentDeviceBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  currentDeviceBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#475569',
  },
  logoutCardBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#EF4444',
    marginBottom: 10,
  },
  logoutCardBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#EF4444',
  },
  /* FORM ĐỔI MẬT KHẨU */
  formContainer: {
    paddingTop: 4,
  },
  formGuideText: {
    fontSize: 12.5,
    color: '#64748B',
    lineHeight: 18,
    marginBottom: 16,
  },
  inputGroup: {
    marginBottom: 14,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.2,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    paddingHorizontal: 12,
  },
  textInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#0F172A',
    paddingVertical: 11,
  },
  eyeBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  primarySubmitBtn: {
    backgroundColor: '#047857',
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
    shadowColor: '#047857',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 3,
  },
  primarySubmitBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.85,
    transform: [{ scale: 0.99 }],
  },
});

