import React, { useState, useEffect } from 'react';
import { Modal, View, Text, StyleSheet, Pressable, TextInput, ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Dimensions } from 'react-native';
import { AppAlert as Alert } from '../../../../context/DialogContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FinanceIcon } from '../../../core/components/FinanceIcon';
import type { AccountItem } from '../../../add-transaction/api/transactionApi';
import { AccountBadge } from '../../../accounts/components/AccountBadge';
import { useAppTheme } from '../../../../context/ThemeContext';

export interface DepositFundModalProps {
  visible: boolean;
  onClose: () => void;
  accounts: AccountItem[];
  groupName?: string;
  currentFundAmount?: number;
  period?: { id: string; name: string } | null;
  onSubmit: (data: {
    sourceType: 'MANAGED_ACCOUNT' | 'CASH' | 'EXTERNAL_TRANSFER';
    sourceAccountId: string; periodId?: string; amount: number; note?: string; key: string;
  }) => Promise<void>;
}

const QUICK_AMOUNTS = [50000, 100000, 200000, 500000];

function formatVND(val: number) {
  return new Intl.NumberFormat('vi-VN').format(val || 0);
}

export const DepositFundModal: React.FC<DepositFundModalProps> = ({
  visible,
  onClose,
  accounts,
  groupName = 'Nhóm',
  currentFundAmount = 0,
  period,
  onSubmit,
}) => {
  const insets = useSafeAreaInsets();
  const { isDark, colors: themeColors } = useAppTheme();
  const [amount, setAmount] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const sourceType = 'MANAGED_ACCOUNT' as const;
  const [periodId, setPeriodId] = useState('');
  const submission = React.useRef<{ signature: string; key: string; busy: boolean } | null>(null);
  const [showAccountDropdown, setShowAccountDropdown] = useState(false);
  const [showPeriodDropdown, setShowPeriodDropdown] = useState(false);
  const [isAmountFocused, setIsAmountFocused] = useState(false);
  const scrollRef = React.useRef<any>(null);

  useEffect(() => {
    if (visible && period?.id) {
      setPeriodId(period.id);
    } else if (visible && !period) {
      setPeriodId('');
    }
  }, [visible, period?.id]);

  useEffect(() => {
    if (accounts.length > 0 && !selectedAccountId) {
      setSelectedAccountId(accounts[0].id);
    }
  }, [accounts, selectedAccountId]);

  const handleSubmit = async () => {
    if (submission.current?.busy) return;
    const amountNum = parseInt(amount.replace(/\D/g, '') || '0', 10);
    if (!Number.isSafeInteger(amountNum) || amountNum <= 0) {
      Alert.alert('Thông báo', 'Vui lòng nhập số tiền muốn nộp vào quỹ');
      return;
    }
    const selectedAcc = accounts.find((account) => account.id === selectedAccountId);
    if (sourceType === 'MANAGED_ACCOUNT' && !selectedAcc) {
      Alert.alert('Thông báo', 'Vui lòng chọn ví/tài khoản nguồn trích tiền');
      return;
    }
    if (sourceType === 'MANAGED_ACCOUNT' && selectedAcc && (selectedAcc.balance ?? 0) < amountNum) {
      Alert.alert(
        'Số dư không đủ',
        `Ví "${selectedAcc.name}" hiện chỉ còn ${formatVND(selectedAcc.balance ?? 0)} đ, không đủ để nộp ${formatVND(amountNum)} đ.`
      );
      return;
    }

    const payload = {
      sourceType, sourceAccountId: selectedAccountId, amount: amountNum,
      periodId: periodId === period?.id ? periodId || undefined : undefined,
      note: note.trim() || undefined,
    };
    const signature = JSON.stringify(payload);
    const key = submission.current?.signature === signature ? submission.current.key : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    submission.current = { signature, key, busy: true };
    setSubmitting(true);
    try {
      await onSubmit({ ...payload, key });
      submission.current = null;
      setPeriodId('');
      setAmount('');
      setNote('');
      onClose();
    } catch (err: any) {
      Alert.alert('Lỗi', err?.message || 'Không thể nộp quỹ');
    } finally {
      if (submission.current) submission.current.busy = false;
      setSubmitting(false);
    }
  };

  const handleSelectQuickAmount = (val: number) => {
    setAmount(formatVND(val));
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1 }}>
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 12), position: 'relative' },
            isDark && { backgroundColor: themeColors.surface },
          ]}
        >
          {/* Thanh gạch nhỏ kéo modal */}
          <View style={[styles.dragBar, isDark && { backgroundColor: themeColors.cardBorder }]} />

          {/* Header */}
          <View style={styles.header}>
            <View>
              <Text style={[styles.title, isDark && { color: themeColors.textPrimary }]}>Nộp quỹ nhóm</Text>
              <Text style={[styles.subtitle, isDark && { color: themeColors.textSecondary }]}>
                Góp thêm tiền vào quỹ chung {groupName}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              style={[styles.closeBtn, isDark && { backgroundColor: themeColors.surfaceSubtle }]}
            >
              <FinanceIcon name="close" size={16} color={isDark ? themeColors.textSecondary : '#64748B'} />
            </Pressable>
          </View>

          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 20 }}
          >
            {/* Banner tóm tắt số dư hiện tại */}
            <View
              style={[
                styles.currentFundBox,
                isDark && {
                  backgroundColor: 'rgba(16, 185, 129, 0.12)',
                  borderColor: themeColors.cardBorder,
                },
              ]}
            >
              <View
                style={[
                  styles.currentFundIconWrap,
                  isDark && { backgroundColor: themeColors.surfaceSubtle },
                ]}
              >
                <FinanceIcon name="piggy-bank" size={20} color={isDark ? themeColors.accentGreen : '#059669'} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.currentFundLabel, isDark && { color: themeColors.accentGreen }]}>Quỹ hiện tại của nhóm</Text>
                <Text style={[styles.currentFundVal, isDark && { color: themeColors.accentGreen }]}>{formatVND(currentFundAmount)} đ</Text>
              </View>
            </View>

            {/* Ô nhập số tiền lớn hiện đại */}
            <View
              style={[
                styles.amountInputCard,
                isDark && {
                  backgroundColor: themeColors.surfaceSubtle,
                  borderColor: themeColors.cardBorder,
                },
                isAmountFocused && styles.amountInputCardFocused,
                isDark && isAmountFocused && {
                  backgroundColor: 'rgba(16, 185, 129, 0.12)',
                  borderColor: themeColors.accentGreen,
                },
              ]}
            >
              <Text style={[styles.amountInputLabel, isDark && { color: themeColors.textSecondary }]}>SỐ TIỀN MUỐN NỘP</Text>
              <View style={styles.amountInputRow}>
                <TextInput
                  value={
                    amount
                      ? formatVND(parseInt(amount.replace(/\D/g, '') || '0', 10))
                      : ''
                  }
                  onChangeText={setAmount}
                  onFocus={() => {
                    setIsAmountFocused(true);
                    setTimeout(() => {
                      scrollRef.current?.scrollTo({ y: 120, animated: true });
                    }, 100);
                  }}
                  onBlur={() => setIsAmountFocused(false)}
                  placeholder="0"
                  placeholderTextColor={isDark ? '#475569' : '#CBD5E1'}
                  cursorColor={isDark ? themeColors.accentGreen : '#059669'}
                  selectionColor={isDark ? themeColors.accentGreen : '#059669'}
                  keyboardType="numeric"
                  style={[
                    styles.amountTextInput,
                    isDark && { color: themeColors.accentGreen },
                  ]}
                />
                <Text style={[styles.amountCurrency, isDark && { color: themeColors.accentGreen }]}>đ</Text>
              </View>

              {/* Các nút chọn nhanh mức tiền */}
              <View style={styles.quickAmountRow}>
                {QUICK_AMOUNTS.map((val) => (
                  <Pressable
                    key={val}
                    onPress={() => handleSelectQuickAmount(val)}
                    style={[
                      styles.quickAmountBtn,
                      isDark && {
                        backgroundColor: themeColors.surface,
                        borderColor: themeColors.cardBorder,
                      },
                    ]}
                  >
                    <Text style={[styles.quickAmountBtnText, isDark && { color: themeColors.textPrimary }]}>+{formatVND(val / 1000)}k</Text>
                  </Pressable>
                ))}
              </View>
            </View>

            {period && (
              <View style={styles.sectionBox}>
                <Text style={[styles.sectionLabel, isDark && { color: themeColors.textSecondary }]}>Kỳ đóng quỹ</Text>
                <Pressable
                  onPress={() => setShowPeriodDropdown(true)}
                  style={[
                    styles.dropdownSelectorCard,
                    isDark && {
                      backgroundColor: themeColors.surfaceSubtle,
                      borderColor: themeColors.cardBorder,
                    },
                  ]}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                    <View
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: 10,
                        backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <FinanceIcon
                        name={periodId === period.id ? 'calendar' : 'spark'}
                        size={16}
                        color={isDark ? themeColors.accentGreen : '#059669'}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.dropdownTitle, isDark && { color: themeColors.textPrimary }]} numberOfLines={1}>
                        {periodId === period.id ? period.name : 'Đóng góp ngoài kỳ'}
                      </Text>
                      <Text style={[styles.dropdownSub, isDark && { color: themeColors.textSecondary }]}>
                        {periodId === period.id ? 'Tính vào tiến độ kỳ hiện tại' : 'Cộng trực tiếp vào quỹ chung'}
                      </Text>
                    </View>
                  </View>
                  <FinanceIcon name="chevron-down" size={18} color={isDark ? themeColors.accentGreen : '#059669'} />
                </Pressable>
              </View>
            )}
            <View style={styles.sectionBox}>
              <Text style={[styles.sectionLabel, isDark && { color: themeColors.textSecondary }]}>Nguồn tiền trích</Text>
              {(() => {
                const selAcc = accounts.find((a) => a.id === selectedAccountId) || accounts[0];
                return (
                  <Pressable
                    onPress={() => setShowAccountDropdown(true)}
                    style={[
                      styles.dropdownSelectorCard,
                      isDark && {
                        backgroundColor: themeColors.surfaceSubtle,
                        borderColor: themeColors.cardBorder,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                      <AccountBadge account={selAcc} size={28} />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.dropdownTitle, isDark && { color: themeColors.textPrimary }]} numberOfLines={1}>
                          {selAcc?.name || 'Chọn ví thanh toán'}
                        </Text>
                        <Text style={[styles.dropdownSub, isDark && { color: themeColors.textSecondary }]}>
                          Số dư: <Text style={{ color: isDark ? themeColors.accentGreen : '#059669', fontWeight: '800' }}>{formatVND(selAcc?.balance || 0)} đ</Text>
                        </Text>
                      </View>
                    </View>
                    <FinanceIcon name="chevron-down" size={18} color={isDark ? themeColors.accentGreen : '#059669'} />
                  </Pressable>
                );
              })()}
            </View>

            {/* Ghi chú */}
            <View style={styles.sectionBox}>
              <Text style={[styles.sectionLabel, isDark && { color: themeColors.textSecondary }]}>Ghi chú nộp tiền</Text>
              <TextInput
                value={note}
                onChangeText={setNote}
                placeholder="VD: Đóng quỹ tháng này, Tiền ăn chung..."
                placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
                style={[
                  styles.noteInput,
                  isDark && {
                    backgroundColor: themeColors.surfaceSubtle,
                    borderColor: themeColors.cardBorder,
                    color: themeColors.textPrimary,
                  },
                ]}
              />
            </View>

            {/* Nút nộp quỹ chính */}
            <Pressable
              style={({ pressed }) => [
                styles.submitBtn,
                isDark && { backgroundColor: '#10B981' },
                pressed && { opacity: 0.85 },
                submitting && { opacity: 0.6 },
              ]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <FinanceIcon name="wallet" size={18} color="#FFFFFF" />
                  <Text style={styles.submitBtnText}>Xác nhận nộp quỹ</Text>
                </>
              )}
            </Pressable>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>

          {/* OVERLAY POPUP CHỌN KỲ ĐÓNG QUỸ */}
          {showPeriodDropdown && period && (
            <View style={styles.pickerModalBackdrop}>
              <Pressable
                style={StyleSheet.absoluteFillObject}
                onPress={() => setShowPeriodDropdown(false)}
              />
              <View
                style={[
                  styles.pickerModalBox,
                  isDark && {
                    backgroundColor: themeColors.surface,
                    borderColor: themeColors.cardBorder,
                    borderWidth: 1,
                  },
                ]}
              >
                <View
                  style={[
                    styles.pickerModalHeader,
                    isDark && { borderBottomColor: themeColors.divider },
                  ]}
                >
                  <Text style={[styles.pickerModalTitle, isDark && { color: themeColors.textPrimary }]}>Chọn kỳ đóng quỹ</Text>
                  <Pressable onPress={() => setShowPeriodDropdown(false)} hitSlop={10}>
                    <FinanceIcon name="close" size={18} color={isDark ? themeColors.textSecondary : '#64748B'} />
                  </Pressable>
                </View>

                {[
                  { id: period.id, name: period.name, sub: 'Tính vào tiến độ kỳ hiện tại', icon: 'calendar' as const },
                  { id: '', name: 'Đóng góp ngoài kỳ', sub: 'Cộng trực tiếp vào quỹ chung', icon: 'spark' as const },
                ].map((opt) => {
                  const isSelected = periodId === opt.id;
                  return (
                    <Pressable
                      key={opt.id || 'outside'}
                      onPress={() => {
                        setPeriodId(opt.id);
                        setShowPeriodDropdown(false);
                      }}
                      style={[
                        styles.pickerItemRow,
                        isDark && { borderBottomColor: themeColors.divider },
                        isSelected && (isDark ? { backgroundColor: themeColors.surfaceSubtle } : styles.pickerItemRowActive),
                      ]}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                        <View
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 10,
                            backgroundColor: isSelected
                              ? isDark
                                ? 'rgba(16, 185, 129, 0.2)'
                                : '#DCFCE7'
                              : isDark
                              ? themeColors.surfaceSubtle
                              : '#F1F5F9',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <FinanceIcon
                            name={opt.icon}
                            size={16}
                            color={isSelected ? (isDark ? themeColors.accentGreen : '#059669') : '#64748B'}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text
                            style={[
                              styles.pickerItemText,
                              isDark && { color: themeColors.textPrimary },
                              isSelected && (isDark ? { color: themeColors.accentGreen, fontWeight: '800' } : styles.pickerItemTextActive),
                            ]}
                          >
                            {opt.name}
                          </Text>
                          <Text style={[styles.pickerItemSub, isDark && { color: themeColors.textSecondary }]}>
                            {opt.sub}
                          </Text>
                        </View>
                      </View>
                      {isSelected && <FinanceIcon name="check" size={16} color={isDark ? themeColors.accentGreen : '#059669'} />}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {/* OVERLAY POPUP CHỌN TÀI KHOẢN (Chuẩn Dropdown Quản lý nợ) */}
          {showAccountDropdown && (
            <View style={styles.pickerModalBackdrop}>
              <Pressable
                style={StyleSheet.absoluteFillObject}
                onPress={() => setShowAccountDropdown(false)}
              />
              <View
                style={[
                  styles.pickerModalBox,
                  isDark && {
                    backgroundColor: themeColors.surface,
                    borderColor: themeColors.cardBorder,
                    borderWidth: 1,
                  },
                ]}
              >
                <View
                  style={[
                    styles.pickerModalHeader,
                    isDark && { borderBottomColor: themeColors.divider },
                  ]}
                >
                  <Text style={[styles.pickerModalTitle, isDark && { color: themeColors.textPrimary }]}>Chọn ví thanh toán</Text>
                  <Pressable onPress={() => setShowAccountDropdown(false)} hitSlop={10}>
                    <FinanceIcon name="close" size={18} color={isDark ? themeColors.textSecondary : '#64748B'} />
                  </Pressable>
                </View>

                <ScrollView style={{ maxHeight: 340 }} showsVerticalScrollIndicator={false}>
                  {accounts.map((acc) => {
                    const isSelected = selectedAccountId === acc.id;
                    return (
                      <Pressable
                        key={acc.id}
                        onPress={() => {
                          setSelectedAccountId(acc.id);
                          setShowAccountDropdown(false);
                        }}
                        style={[
                          styles.pickerItemRow,
                          isDark && { borderBottomColor: themeColors.divider },
                          isSelected && (isDark ? { backgroundColor: themeColors.surfaceSubtle } : styles.pickerItemRowActive),
                        ]}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                          <AccountBadge account={acc} size={34} />
                          <View style={{ flex: 1 }}>
                            <Text
                              style={[
                                styles.pickerItemText,
                                isDark && { color: themeColors.textPrimary },
                                isSelected && (isDark ? { color: themeColors.accentGreen, fontWeight: '800' } : styles.pickerItemTextActive),
                              ]}
                            >
                              {acc.name}
                            </Text>
                            <Text style={[styles.pickerItemSub, isDark && { color: themeColors.textSecondary }]}>
                              Số dư: {formatVND(acc.balance || 0)} đ
                            </Text>
                          </View>
                        </View>
                        {isSelected && <FinanceIcon name="check" size={16} color={isDark ? themeColors.accentGreen : '#059669'} />}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            </View>
          )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  keyboardContainer: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 12,
    maxHeight: '90%',
  },
  dragBar: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E2E8F0',
    alignSelf: 'center',
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  currentFundBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#ECFDF5',
    padding: 12,
    borderRadius: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  currentFundIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  currentFundLabel: {
    fontSize: 12,
    color: '#047857',
    fontWeight: '600',
  },
  currentFundVal: {
    fontSize: 15,
    fontWeight: '800',
    color: '#065F46',
    marginTop: 1,
  },
  amountInputCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    marginBottom: 16,
    alignItems: 'center',
  },
  amountInputCardFocused: {
    backgroundColor: '#F0FDF4',
    borderColor: '#10B981',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 3,
  },
  amountInputLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  amountTextInput: {
    fontSize: 34,
    fontWeight: '900',
    color: '#059669',
    textAlign: 'center',
    paddingVertical: 0,
    paddingHorizontal: 4,
    includeFontPadding: false,
  },
  amountCurrency: {
    fontSize: 24,
    fontWeight: '800',
    color: '#059669',
    marginLeft: 4,
    includeFontPadding: false,
  },
  quickAmountRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 14,
    justifyContent: 'center',
  },
  quickAmountBtn: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  quickAmountBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  sectionBox: {
    marginBottom: 16,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 8,
  },
  accountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
  },
  accountCardSelected: {
    backgroundColor: '#ECFDF5',
    borderColor: '#10B981',
  },
  accountIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    maxWidth: 120,
  },
  accountNameSelected: {
    color: '#059669',
  },
  accountBal: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  noteInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    height: 46,
    fontSize: 13.5,
    color: '#0F172A',
  },
  submitBtn: {
    flexDirection: 'row',
    backgroundColor: '#059669',
    borderRadius: 16,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 6,
    marginBottom: 12,
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  submitBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },

  /* DROPDOWN SELECTOR & OVERLAY POPUP CHUẨN */
  dropdownSelectorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  dropdownIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdownTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  dropdownSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
  },
  pickerModalBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: Dimensions.get('window').width,
    height: Dimensions.get('window').height,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 99999,
    elevation: 99999,
  },
  pickerModalBox: {
    width: '100%',
    maxHeight: 400,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 8,
  },
  pickerModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 6,
  },
  pickerModalTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  pickerItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
    borderRadius: 8,
  },
  pickerItemRowActive: {
    backgroundColor: '#F0FDF4',
  },
  pickerItemText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#334155',
  },
  pickerItemTextActive: {
    color: '#059669',
    fontWeight: '800',
  },
  pickerItemSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
});

export default DepositFundModal;
