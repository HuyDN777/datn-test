import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Plus } from 'lucide-react-native';
import { FinanceIcon } from '../../core/components/FinanceIcon';
import { useAppTheme } from '../../../context/ThemeContext';
import { useAppDialog, AppAlert as Alert } from '../../../context/DialogContext';
import { useMobileQueryRevalidation } from '../../core/utils/useMobileQueryRevalidation';

const BG_INCOME_WAVE = require('../../../assets/icons/groups/family_banner_clean_bg.png');
const WALLET_3D_ICON = require('../../../assets/icons/hero_wallet_3d.png');
import {
  accountApi,
  type AccountItem,
  type AccountSummaryResponse,
  type AccountTypeCode,
} from '../api/accountApi';
import {
  POPULAR_BANKS_AND_WALLETS,
  findBankOrWalletPreset,
  type BankOrWalletPreset,
} from '../constants/banksData';

type Props = {
  onBack: () => void;
  onAddTransaction?: () => void;
};

// Loại tài khoản theo danh mục chính giống web
type ModalCategory = 'CASH' | 'BANK_ACCOUNT' | 'E_WALLET' | 'DEBIT_CARD' | 'CREDIT_CARD' | 'SAVINGS' | 'OTHER';

const ACCOUNT_CATEGORIES: Array<{ code: ModalCategory; label: string; icon: string; color: string; bg: string }> = [
  { code: 'CASH', label: 'Tiền mặt', icon: 'wallet', color: '#059669', bg: '#E8F8F0' },
  { code: 'BANK_ACCOUNT', label: 'Tài khoản ngân hàng', icon: 'bank', color: '#0284C7', bg: '#E0F2FE' },
  { code: 'E_WALLET', label: 'Ví điện tử', icon: 'credit-card', color: '#D97706', bg: '#FEF3C7' },
  { code: 'DEBIT_CARD', label: 'Thẻ ghi nợ (ATM)', icon: 'bank', color: '#0891B2', bg: '#ECFEFF' },
  { code: 'CREDIT_CARD', label: 'Thẻ tín dụng', icon: 'credit-card', color: '#E11D48', bg: '#FEE2E2' },
  { code: 'SAVINGS', label: 'Sổ tiết kiệm', icon: 'piggy-bank', color: '#7C3AED', bg: '#F3E8FF' },
  { code: 'OTHER', label: 'Khác', icon: 'wallet', color: '#64748B', bg: '#F1F5F9' },
];

// Tabs lọc chuẩn web kèm bộ icon tương ứng
const FILTER_TABS = [
  { key: 'ALL', label: 'Tất cả nguồn tiền', icon: 'layers' },
  { key: 'CASH', label: 'Tiền mặt', icon: 'wallet' },
  { key: 'BANK_ACCOUNT', label: 'Tài khoản ngân hàng', icon: 'bank' },
  { key: 'E_WALLET', label: 'Ví điện tử', icon: 'smartphone' },
  { key: 'DEBIT_CARD', label: 'Thẻ ghi nợ', icon: 'credit-card' },
  { key: 'CREDIT_CARD', label: 'Thẻ tín dụng', icon: 'credit-card' },
  { key: 'CRYPTO', label: 'Ví mã hóa', icon: 'coin-stack' },
] as const;

type FilterKey = typeof FILTER_TABS[number]['key'];

export function AccountsScreen({ onBack, onAddTransaction }: Props) {
  const { isDark, colors: themeColors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const cardWidth = Math.max(300, screenWidth - 32);
  const { confirmDelete, showSuccess, showError } = useAppDialog();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [summaryData, setSummaryData] = useState<AccountSummaryResponse | null>(null);

  // Tab lọc: ALL | CASH | BANK_ACCOUNT | E_WALLET | DEBIT_CARD | CREDIT_CARD | CRYPTO
  const [activeFilter, setActiveFilter] = useState<FilterKey>('ALL');

  // Modal tạo tài khoản mới
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [modalCategory, setModalCategory] = useState<ModalCategory>('BANK_ACCOUNT');
  const [selectedPreset, setSelectedPreset] = useState<BankOrWalletPreset | null>(null);
  const [bankSearchQuery, setBankSearchQuery] = useState('');
  const [isBankPickerOpen, setIsBankPickerOpen] = useState(false);

  const [newAccName, setNewAccName] = useState('');
  const [newAccBalance, setNewAccBalance] = useState('');
  const [newAccountNumber, setNewAccountNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Modal Xem chi tiết ví
  const [selectedAccountDetail, setSelectedAccountDetail] = useState<AccountItem | null>(null);

  // Modal Chỉnh sửa ví
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [selectedAccountForEdit, setSelectedAccountForEdit] = useState<AccountItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editBalance, setEditBalance] = useState('');
  const [editAccountNumber, setEditAccountNumber] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editIsActive, setEditIsActive] = useState(true);
  const [editSubmitting, setEditSubmitting] = useState(false);

  // Định dạng số có dấu chấm ngăn cách hàng nghìn
  const formatNumberWithDots = (val: string | number) => {
    if (val == null || val === '') return '';
    const cleanStr = String(val).replace(/\D/g, '');
    if (!cleanStr) return '';
    return cleanStr.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  };

  const formatVND = (val: number) => {
    return new Intl.NumberFormat('vi-VN').format(val);
  };

  // Nạp dữ liệu tài khoản
  const loadAccounts = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const [accs, sum] = await Promise.all([
        accountApi.getAccounts().catch(() => []),
        accountApi.getSummary().catch(() => null),
      ]);
      setAccounts(Array.isArray(accs) ? accs : []);
      setSummaryData(sum);
    } catch {
      // ignore
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadAccounts();
  }, []);

  useMobileQueryRevalidation('accounts:', () => {
    loadAccounts(true);
  });

  // Tính tổng tài sản thực tế và dư nợ (chuẩn web)
  const totalAssets = useMemo(() => {
    if (summaryData?.summary?.totalAssets !== undefined) {
      return summaryData.summary.totalAssets;
    }
    return accounts
      .filter((a) => a.isActive !== false && a.accountType !== 'CREDIT_CARD')
      .reduce((acc, curr) => acc + (Number(curr.balance) || 0), 0);
  }, [accounts, summaryData]);

  const totalLiabilities = useMemo(() => {
    if (summaryData?.summary?.totalLiabilities !== undefined) {
      return summaryData.summary.totalLiabilities;
    }
    return accounts
      .filter((a) => a.isActive !== false && a.accountType === 'CREDIT_CARD')
      .reduce((acc, curr) => acc + (Number(curr.balance) || 0), 0);
  }, [accounts, summaryData]);

  // Lọc tài khoản theo Tab chuẩn Web
  const filteredAccounts = useMemo(() => {
    if (activeFilter === 'ALL') return accounts;
    if (activeFilter === 'DEBIT_CARD') {
      return accounts.filter(
        (a) =>
          a.accountType === 'BANK_ACCOUNT' &&
          (Boolean(a.cardNumberLast4) ||
            a.name.toLowerCase().includes('thẻ ghi nợ') ||
            a.name.toLowerCase().includes('thẻ atm'))
      );
    }
    if (activeFilter === 'BANK_ACCOUNT') {
      return accounts.filter(
        (a) =>
          a.accountType === 'BANK_ACCOUNT' &&
          !a.cardNumberLast4 &&
          !a.name.toLowerCase().includes('thẻ ghi nợ') &&
          !a.name.toLowerCase().includes('thẻ atm')
      );
    }
    return accounts.filter((a) => a.accountType === activeFilter);
  }, [accounts, activeFilter]);

  const getAccountTypeMeta = (type: AccountTypeCode, item?: AccountItem) => {
    switch (type) {
      case 'CASH':
        return { label: 'Tiền mặt', icon: 'wallet', color: '#059669', bg: '#E8F8F0' };
      case 'BANK_ACCOUNT': {
        const isDebit = Boolean(
          item?.cardNumberLast4 ||
          item?.name?.toLowerCase().includes('thẻ ghi nợ') ||
          item?.name?.toLowerCase().includes('thẻ atm')
        );
        if (isDebit) {
          return { label: 'Thẻ ghi nợ', icon: 'bank', color: '#0891B2', bg: '#ECFEFF' };
        }
        return { label: 'Ngân hàng', icon: 'bank', color: '#0284C7', bg: '#E0F2FE' };
      }
      case 'E_WALLET':
        return { label: 'Ví điện tử', icon: 'credit-card', color: '#D97706', bg: '#FEF3C7' };
      case 'CREDIT_CARD':
        return { label: 'Thẻ tín dụng', icon: 'credit-card', color: '#E11D48', bg: '#FEE2E2' };
      case 'SAVINGS':
        return { label: 'Tiết kiệm', icon: 'piggy-bank', color: '#7C3AED', bg: '#F3E8FF' };
      case 'INVESTMENT':
        return { label: 'Đầu tư', icon: 'trending-up', color: '#2563EB', bg: '#DBEAFE' };
      case 'CRYPTO':
        return { label: 'Tiền mã hóa', icon: 'spark', color: '#F59E0B', bg: '#FEF3C7' };
      default:
        return { label: 'Khác', icon: 'wallet', color: '#64748B', bg: '#F1F5F9' };
    }
  };

  // Mở modal tạo mới
  const handleOpenAddModal = () => {
    setModalCategory('BANK_ACCOUNT');
    setSelectedPreset(null);
    setBankSearchQuery('');
    setIsBankPickerOpen(false);
    setNewAccName('');
    setNewAccBalance('');
    setNewAccountNumber('');
    setCreateModalVisible(true);
  };

  // Khi chọn danh mục thêm mới
  const handleSelectCategory = (cat: ModalCategory) => {
    setModalCategory(cat);
    setSelectedPreset(null);
    setBankSearchQuery('');
    setIsBankPickerOpen(false);

    if (cat === 'CASH') {
      setNewAccName('Tiền mặt');
    } else {
      setNewAccName('');
    }
  };

  // Khi chọn một preset ngân hàng / ví điện tử (có logo)
  const handleSelectPreset = (preset: BankOrWalletPreset) => {
    setSelectedPreset(preset);
    setIsBankPickerOpen(false);
    setBankSearchQuery('');

    let autoName = '';
    if (preset.kind === 'BANK') {
      if (modalCategory === 'DEBIT_CARD') {
        autoName = `Thẻ ghi nợ ${preset.shortName}`;
      } else if (modalCategory === 'CREDIT_CARD') {
        autoName = `Thẻ tín dụng ${preset.shortName}`;
      } else {
        autoName = `Ngân hàng ${preset.shortName}`;
      }
    } else {
      autoName = `Ví ${preset.shortName}`;
    }
    setNewAccName(autoName);
  };

  // Danh sách gợi ý ngân hàng / ví khi tìm kiếm
  const filteredPresets = useMemo(() => {
    const isWallet = modalCategory === 'E_WALLET';
    const targetKind = isWallet ? 'E_WALLET' : 'BANK';
    let list = POPULAR_BANKS_AND_WALLETS.filter((p) => p.kind === targetKind);

    if (bankSearchQuery.trim()) {
      const q = bankSearchQuery.trim().toUpperCase();
      list = list.filter(
        (p) =>
          p.code.toUpperCase().includes(q) ||
          p.shortName.toUpperCase().includes(q) ||
          p.name.toUpperCase().includes(q)
      );
    }
    return list;
  }, [modalCategory, bankSearchQuery]);

  // Xử lý tạo tài khoản gửi Backend
  const handleCreateAccount = async () => {
    if (!newAccName.trim()) {
      Alert.alert('Thông báo', 'Vui lòng nhập tên ví hoặc chọn ngân hàng');
      return;
    }

    try {
      setSubmitting(true);
      const cleanBalance = newAccBalance ? parseInt(newAccBalance.replace(/\D/g, '') || '0', 10) : 0;

      let backendType: AccountTypeCode = 'BANK_ACCOUNT';
      if (modalCategory === 'CASH') backendType = 'CASH';
      else if (modalCategory === 'E_WALLET') backendType = 'E_WALLET';
      else if (modalCategory === 'CREDIT_CARD') backendType = 'CREDIT_CARD';
      else if (modalCategory === 'SAVINGS') backendType = 'SAVINGS';
      else if (modalCategory === 'OTHER') backendType = 'OTHER';

      await accountApi.createAccount({
        name: newAccName.trim(),
        accountType: backendType,
        initialBalance: cleanBalance,
        currencyCode: 'VND',
      });

      setCreateModalVisible(false);
      loadAccounts();
      Alert.alert('Thành công', `Đã thêm "${newAccName.trim()}" vào danh sách tài khoản!`);
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Không thể tạo tài khoản vào lúc này.';
      Alert.alert('Lỗi', msg);
    } finally {
      setSubmitting(false);
    }
  };

  // Mở modal Sửa ví
  const handleOpenEdit = (acc: AccountItem) => {
    setSelectedAccountForEdit(acc);
    setEditName(acc.name || '');
    setEditBalance(formatNumberWithDots(acc.balance ?? 0));
    setEditAccountNumber(acc.accountNumberMasked || acc.accountNumber || '');
    setEditDescription(acc.description || '');
    setEditIsActive(acc.isActive !== false);
    setIsEditModalOpen(true);
  };

  // Lưu chỉnh sửa ví
  const handleSaveEdit = async () => {
    if (!selectedAccountForEdit) return;
    if (!editName.trim()) {
      Alert.alert('Thông báo', 'Tên ví không được để trống');
      return;
    }

    try {
      setEditSubmitting(true);
      const newCleanBalance = editBalance ? parseInt(editBalance.replace(/\D/g, '') || '0', 10) : 0;
      const isBalanceChanged = Math.abs(newCleanBalance - (selectedAccountForEdit.balance ?? 0)) > 0.001;

      // Cập nhật thông tin cơ bản kèm số dư trực tiếp
      const updatePayload: any = {
        name: editName.trim(),
        description: editDescription.trim(),
        isActive: editIsActive,
        balance: newCleanBalance,
        version: selectedAccountForEdit.version,
      };

      const res = await accountApi.updateAccount(selectedAccountForEdit.id, updatePayload);
      if (!res.success) {
        Alert.alert('Lỗi', res.message || 'Không thể cập nhật ví');
        return;
      }

      // Nếu có đổi số dư -> gọi thêm adjustBalance để đồng bộ hệ thống lịch sử/điều chỉnh nếu backend yêu cầu
      if (isBalanceChanged) {
        try {
          await accountApi.adjustBalance(selectedAccountForEdit.id, {
            newBalance: newCleanBalance,
            reason: 'Cập nhật lại số dư từ quản lý ví',
            createAdjustmentTransaction: false,
          });
        } catch {
          // Bỏ qua lỗi phụ nếu updateAccount đã thành công
        }
      }

      setIsEditModalOpen(false);
      // Cập nhật lại modal chi tiết nếu đang mở
      if (selectedAccountDetail?.id === selectedAccountForEdit.id) {
        setSelectedAccountDetail({
          ...selectedAccountDetail,
          name: editName.trim(),
          balance: newCleanBalance,
          description: editDescription.trim(),
          isActive: editIsActive,
        });
      }
      setSelectedAccountForEdit(null);
      await loadAccounts();
      Alert.alert('Thành công', 'Đã lưu thông tin ví thành công!');
    } catch (err: any) {
      Alert.alert('Lỗi', err?.message || 'Có lỗi xảy ra khi lưu ví');
    } finally {
      setEditSubmitting(false);
    }
  };

  return (
    <View style={[styles.screen, isDark && { backgroundColor: themeColors.background }]}>
      {/* ── 1. HEADER SÁNG TRẮNG ĐỒNG BỘ CÁC TRANG KHÁC ── */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 10) + 4 }, isDark && { backgroundColor: themeColors.background, borderBottomColor: themeColors.cardBorder }]}>
        <View style={styles.headerLeftCol}>
          <Pressable
            onPress={onBack}
            hitSlop={12}
            style={({ pressed }) => [
              styles.backBtn,
              isDark && { backgroundColor: themeColors.surfaceSubtle },
              pressed && styles.pressed,
            ]}
          >
            <FinanceIcon name="chevron-left" size={22} color={isDark ? themeColors.textPrimary : '#047857'} />
          </Pressable>
          <Text style={[styles.headerTitle, isDark && { color: themeColors.textPrimary }]} numberOfLines={1}>Ví & Tài khoản</Text>
        </View>
        <Pressable onPress={handleOpenAddModal} style={styles.addNavBtn} hitSlop={8}>
          <Plus size={16} color="#FFFFFF" strokeWidth={2.6} />
          <Text style={styles.addNavBtnText}>Thêm ví</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadAccounts(true)}
            colors={['#00A86B']}
            tintColor="#00A86B"
          />
        }
      >
        {/* ── 2. HERO CARD TỔNG TÀI SẢN NỀN SÓNG XANH 3D + ICON VÍ 3D NGOÀI TRANG CHỦ ── */}
        <View style={[styles.heroTotalCard, { width: cardWidth }, isDark && { backgroundColor: "#064E3B" }]}>
          <Image
            source={BG_INCOME_WAVE}
            style={[styles.heroWaveBgImg, { width: cardWidth }]}
            resizeMode="cover"
          />

          <View style={styles.heroTotalTop}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.heroTotalLabel}>TỔNG TÀI SẢN KHẢ DỤNG</Text>
              <Text style={styles.heroTotalValue} numberOfLines={1} adjustsFontSizeToFit>
                {formatVND(totalAssets)} <Text style={styles.unitSuffix}>₫</Text>
              </Text>
            </View>
            <Image
              source={WALLET_3D_ICON}
              style={styles.heroWallet3DImg}
              resizeMode="contain"
            />
          </View>

          {totalLiabilities > 0 && (
            <View style={[styles.liabilitiesRow, isDark && { backgroundColor: "rgba(225, 29, 72, 0.18)" }]}>
              <Text style={styles.liabilitiesLabel}>Dư nợ thẻ tín dụng:</Text>
              <Text style={styles.liabilitiesValue}>-{formatVND(totalLiabilities)} ₫</Text>
            </View>
          )}

          <View style={styles.heroTotalFooter}>
            <View style={styles.heroFooterLeftRow}>
              <FinanceIcon name="layers" size={18} color="#FFFFFF" />
              <Text style={styles.heroFooterLeft}>
                Đang quản lý{' '}
                <Text style={{ fontWeight: '800', color: '#FFFFFF' }}>{accounts.length} nguồn tiền</Text>
              </Text>
            </View>
            <View style={styles.readyBadgePill}>
              <Text style={styles.heroFooterRight}>● Sẵn sàng chi tiêu</Text>
            </View>
          </View>
        </View>

        {/* ── 3. TABS PHÂN LOẠI NGUỒN TIỀN (CHUẨN WEB: 7 MỤC KÈM BỘ ICON) ── */}
        <View style={styles.filterTabsContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterPillsScroll}
          >
            {FILTER_TABS.map((tab) => {
              const isSelected = activeFilter === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  onPress={() => setActiveFilter(tab.key)}
                  style={[styles.filterPill, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }, isSelected && (isDark ? { backgroundColor: "#059669", borderColor: "#059669" } : styles.filterPillActive)]}
                >
                  <FinanceIcon
                    name={tab.icon}
                    size={16}
                    color={isSelected ? '#FFFFFF' : '#15803D'}
                  />
                  <Text style={[styles.filterPillText, isDark && { color: themeColors.textSecondary }, isSelected && { color: "#FFFFFF" }]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* ── 4. DANH SÁCH CÁC TÀI KHOẢN / VÍ (ẤN VÀO CARD ĐỂ XEM CHI TIẾT & SỬA / XÓA) ── */}
        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color="#00A86B" />
            <Text style={styles.loadingText}>Đang nạp danh sách tài khoản...</Text>
          </View>
        ) : filteredAccounts.length === 0 ? (
          <View style={[styles.emptyCard, isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder }]}>
            <Text style={styles.emptyIcon}>💳</Text>
            <Text style={[styles.emptyTitle, isDark && { color: themeColors.textPrimary }]}>Chưa có tài khoản trong mục này</Text>
            <Text style={[styles.emptySub, isDark && { color: themeColors.textSecondary }]}>Nhấn nút "+ Thêm ví" ở góc trên để bổ sung nguồn tiền mới.</Text>
          </View>
        ) : (
          filteredAccounts.map((acc) => {
            const meta = getAccountTypeMeta(acc.accountType, acc);
            const brandPreset =
              findBankOrWalletPreset(acc.name) ||
              findBankOrWalletPreset(acc.bank?.name) ||
              findBankOrWalletPreset(acc.description);
            const resolvedLogoUrl = acc.bank?.logoUrl || brandPreset?.logoUrl;
            const isCredit = acc.accountType === 'CREDIT_CARD';
            const isWalletPreset = ['MOMO', 'ZALOPAY', 'VNPAY'].includes(brandPreset?.code || '');

            return (
              <Pressable
                key={acc.id}
                onPress={() => setSelectedAccountDetail(acc)}
                style={({ pressed }) => [
                  styles.accountCard,
                  isDark && { backgroundColor: themeColors.surface, borderColor: themeColors.cardBorder },
                  pressed && { opacity: 0.92, transform: [{ scale: 0.99 }] },
                  acc.isActive === false && (isDark ? { backgroundColor: themeColors.surfaceSubtle, opacity: 0.6 } : styles.accountCardInactive),
                ]}
              >
                <View style={styles.cardMainRow}>
                  {/* LOGO NGÂN HÀNG / VÍ ĐIỆN TỬ TRONG Ô VUÔNG BO GÓC TRẮNG SÁNG NHƯ GIAO DIỆN SÁNG */}
                  {resolvedLogoUrl ? (
                    <View style={[styles.brandLogoBox, isWalletPreset && { padding: 6 }]}>
                      <Image
                        source={{ uri: resolvedLogoUrl }}
                        style={[styles.brandLogoImg, isWalletPreset && { transform: [{ scale: 0.95 }] }]}
                        resizeMode="contain"
                      />
                    </View>
                  ) : brandPreset ? (
                    <View style={[styles.brandLogoBox, { backgroundColor: brandPreset.bgColor }]}>
                      <Text style={[styles.brandLogoFallbackText, { color: brandPreset.textColor }]}>
                        {brandPreset.shortName.slice(0, 3)}
                      </Text>
                    </View>
                  ) : (
                    <View style={[styles.accountTypeIconBox, { backgroundColor: meta.bg }]}>
                      <FinanceIcon name={meta.icon as any} size={22} color={meta.color} />
                    </View>
                  )}

                  {/* Thông tin tên & phân loại */}
                  <View style={styles.cardInfoCol}>
                    <Text style={[styles.accName, isDark && { color: themeColors.textPrimary }]} numberOfLines={1}>
                      {acc.name}
                    </Text>
                    <View style={styles.accBadgeRow}>
                      <View style={[styles.badgeTag, { backgroundColor: meta.bg }]}>
                        <Text style={[styles.badgeTagText, { color: meta.color }]}>
                          {brandPreset?.shortName || meta.label}
                        </Text>
                      </View>
                      {acc.accountNumberMasked ? (
                        <Text style={[styles.maskedNumText, isDark && { color: themeColors.textMuted }]}>• {acc.accountNumberMasked}</Text>
                      ) : null}
                    </View>
                  </View>

                  {/* Số dư to rõ ràng */}
                  <View style={styles.cardBalanceCol}>
                    <Text style={[styles.cardBalanceValue, isDark && { color: themeColors.textPrimary }, isCredit && { color: '#F87171' }]}>
                      {formatVND(acc.balance)} <Text style={[styles.currencySmall, isDark && { color: themeColors.textMuted }]}>₫</Text>
                    </Text>
                    <Text style={[styles.cardStatusText, isCredit && { color: '#F87171' }]}>
                      {isCredit ? 'Dư nợ' : 'Khả dụng'}
                    </Text>
                  </View>
                </View>

                {/* Footer thẻ: Trạng thái & Xem chi tiết */}
                <View style={[styles.cardFooterRow, isDark && { borderTopColor: themeColors.cardBorder }]}>
                  <View style={styles.statusIndicator}>
                    <View
                      style={[
                        styles.statusDot,
                        { backgroundColor: acc.isActive !== false ? '#10B981' : '#F43F5E' },
                      ]}
                    />
                    <Text
                      style={[
                        styles.statusText,
                        { color: acc.isActive !== false ? (isDark ? '#34D399' : '#059669') : '#F87171' },
                      ]}
                    >
                      {acc.isActive !== false ? 'Đang hoạt động' : 'Tạm tắt'}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <Text style={[styles.tapToDetailText, isDark && { color: themeColors.accentGreen }]}>Xem chi tiết</Text>
                    <FinanceIcon name="chevron-right" size={14} color={isDark ? themeColors.accentGreen : '#059669'} />
                  </View>
                </View>
              </Pressable>
            );
          })
        )}
      </ScrollView>

      {/* ── 5. MODAL XEM CHI TIẾT VÍ: CÓ NÚT SỬA VÍ & NÚT XÓA VÍ ── */}
      {selectedAccountDetail && (() => {
        const isCredit = selectedAccountDetail.accountType === 'CREDIT_CARD';
        const brandPreset = findBankOrWalletPreset(selectedAccountDetail.name);
        const meta = getAccountTypeMeta(selectedAccountDetail.accountType, selectedAccountDetail);
        const isWalletPreset = ['MOMO', 'ZALOPAY', 'VNPAY'].includes(brandPreset?.code || '');

        return (
          <Modal visible transparent animationType="slide">
            <View style={styles.modalOverlay}>
              <View style={[styles.detailSheet, isDark && { backgroundColor: themeColors.surface }]}>
                {/* Header chi tiết */}
                <View style={[styles.detailHeader, isDark && { borderBottomColor: themeColors.cardBorder }]}>
                  <View style={styles.detailHeaderLeft}>
                    {brandPreset?.logoUrl ? (
                      <View style={[styles.detailLogoWrap, isWalletPreset && { padding: 6 }]}>
                        <Image
                          source={{ uri: brandPreset.logoUrl }}
                          style={[styles.brandLogoImg, isWalletPreset && { transform: [{ scale: 0.95 }] }]}
                          resizeMode="contain"
                        />
                      </View>
                    ) : (
                      <View style={[styles.detailLogoWrap, { backgroundColor: meta.bg }]}>
                        <FinanceIcon name={meta.icon as any} size={24} color={meta.color} />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.detailTitle, isDark && { color: themeColors.textPrimary }]} numberOfLines={1}>
                        {selectedAccountDetail.name}
                      </Text>
                      <Text style={[styles.detailSub, isDark && { color: themeColors.textSecondary }]}>
                        {selectedAccountDetail.accountNumberMasked
                          ? `STK: ${selectedAccountDetail.accountNumberMasked}`
                          : selectedAccountDetail.phoneNumber || meta.label}
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    onPress={() => setSelectedAccountDetail(null)}
                    hitSlop={10}
                    style={[styles.modalCloseBtn, isDark && { backgroundColor: themeColors.surfaceSubtle }]}
                  >
                    <FinanceIcon name="close" size={18} color={isDark ? themeColors.textSecondary : "#475569"} />
                  </Pressable>
                </View>

                {/* Nội dung thông tin số dư & hạn mức */}
                <View style={styles.detailBody}>
                  <View style={[styles.detailCardBox, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder }]}>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailRowLabel}>
                        {isCredit ? 'Dư nợ hiện tại:' : 'Số dư khả dụng:'}
                      </Text>
                      <Text
                        style={[
                          styles.detailRowValueHighlight,
                          isCredit && { color: '#E11D48' },
                        ]}
                      >
                        {formatVND(selectedAccountDetail.balance)} ₫
                      </Text>
                    </View>

                    {isCredit && selectedAccountDetail.creditLimit && selectedAccountDetail.creditLimit > 0 && (
                      <>
                        <View style={styles.detailRow}>
                          <Text style={styles.detailRowLabel}>Hạn mức thẻ:</Text>
                          <Text style={styles.detailRowValue}>
                            {formatVND(selectedAccountDetail.creditLimit)} ₫
                          </Text>
                        </View>
                        <View style={styles.detailRow}>
                          <Text style={styles.detailRowLabel}>Hạn mức còn lại:</Text>
                          <Text style={[styles.detailRowValue, { color: '#059669' }]}>
                            {formatVND(
                              Math.max(0, selectedAccountDetail.creditLimit - selectedAccountDetail.balance)
                            )}{' '}
                            ₫
                          </Text>
                        </View>
                      </>
                    )}

                    <View style={styles.detailRow}>
                      <Text style={styles.detailRowLabel}>Phân loại nguồn tiền:</Text>
                      <View style={[styles.badgeTag, { backgroundColor: meta.bg }]}>
                        <Text style={[styles.badgeTagText, { color: meta.color }]}>{meta.label}</Text>
                      </View>
                    </View>

                    {selectedAccountDetail.description ? (
                      <View style={styles.detailRow}>
                        <Text style={styles.detailRowLabel}>Ghi chú:</Text>
                        <Text style={[styles.detailRowValue, { maxWidth: '60%' }]} numberOfLines={2}>
                          {selectedAccountDetail.description}
                        </Text>
                      </View>
                    ) : null}

                    <View style={styles.detailRow}>
                      <Text style={styles.detailRowLabel}>Trạng thái:</Text>
                      <Text
                        style={{
                          fontWeight: '800',
                          fontSize: 13,
                          color: selectedAccountDetail.isActive !== false ? '#059669' : '#E11D48',
                        }}
                      >
                        {selectedAccountDetail.isActive !== false
                          ? 'Đang hoạt động ✓'
                          : 'Đang tạm tắt'}
                      </Text>
                    </View>
                  </View>

                  {/* Nút hành động ở chân modal: Sửa ví & Xóa ví & Đóng */}
                  <View style={styles.detailActionRow}>
                    <Pressable
                      onPress={() => {
                        const acc = selectedAccountDetail;
                        setSelectedAccountDetail(null);
                        handleOpenEdit(acc);
                      }}
                      style={styles.editActionBtn}
                    >
                      <FinanceIcon name="edit" size={16} color="#074838" />
                      <Text style={styles.editActionBtnText}>Sửa ví</Text>
                    </Pressable>

                    <Pressable
                      onPress={() => {
                        const acc = selectedAccountDetail;
                        if (!acc) return;
                        setSelectedAccountDetail(null);
                        confirmDelete({
                          title: 'Xóa ví / tài khoản',
                          message: `Bạn có chắc chắn muốn xóa ví "${acc.name}" không?\nHành động này không thể hoàn tác.`,
                          itemName: acc.name,
                          onCancel: () => {
                            setSelectedAccountDetail(acc);
                          },
                          onConfirm: async () => {
                            try {
                              const res = await accountApi.deleteAccount(acc.id, acc.version);
                              if (res.success) {
                                showSuccess('Thành công', `Đã xóa ví "${acc.name}" thành công!`);
                                await loadAccounts();
                              } else {
                                showError('Lỗi', res.message || 'Không thể xóa ví này.');
                              }
                            } catch (err: any) {
                              showError('Lỗi', err?.message || 'Có lỗi xảy ra khi xóa ví.');
                            }
                          },
                        });
                      }}
                      style={styles.deleteActionBtn}
                    >
                      <FinanceIcon name="delete" size={16} color="#DC2626" />
                      <Text style={styles.deleteActionBtnText}>Xóa</Text>
                    </Pressable>

                    <Pressable
                      onPress={() => setSelectedAccountDetail(null)}
                      style={styles.closeActionBtn}
                    >
                      <Text style={styles.closeActionBtnText}>Đóng</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            </View>
          </Modal>
        );
      })()}

      {/* ── 6. MODAL CHỈNH SỬA VÍ (ĐỔI TÊN, SỐ DƯ, BẬT TẮT) ── */}
      {isEditModalOpen && selectedAccountForEdit && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setIsEditModalOpen(false)}>
          <KeyboardAvoidingView
            style={styles.modalOverlay}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
            <View style={[styles.modalSheet, isDark && { backgroundColor: themeColors.surface }]}>
              <View style={[styles.modalHeader, isDark && { borderBottomColor: themeColors.cardBorder }]}>
                <View style={styles.modalHeaderLeft}>
                  <View style={[styles.modalIconWrap, isDark ? { backgroundColor: 'rgba(2, 132, 199, 0.2)' } : { backgroundColor: '#E0F2FE' }]}>
                    <FinanceIcon name="edit" size={18} color={isDark ? '#38BDF8' : '#0284C7'} />
                  </View>
                  <View>
                    <Text style={[styles.modalTitle, isDark && { color: themeColors.textPrimary }]}>Sửa thông tin ví</Text>
                    <Text style={[styles.modalSubTitle, isDark && { color: themeColors.textMuted }]}>{selectedAccountForEdit.name}</Text>
                  </View>
                </View>
                <Pressable
                  onPress={() => setIsEditModalOpen(false)}
                  hitSlop={10}
                  style={[styles.modalCloseBtn, isDark && { backgroundColor: themeColors.surfaceSubtle }]}
                >
                  <FinanceIcon name="close" size={18} color={isDark ? themeColors.textSecondary : "#475569"} />
                </Pressable>
              </View>

              <ScrollView
                style={styles.modalBody}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {/* Tên ví */}
                <View style={styles.modalInputGroup}>
                  <Text style={[styles.modalInputLabel, isDark && { color: themeColors.textSecondary }]}>Tên hiển thị ví / tài khoản *</Text>
                  <TextInput
                    value={editName}
                    onChangeText={setEditName}
                    placeholder="Nhập tên ví..."
                    placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
                    style={[styles.modalTextInput, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder, color: themeColors.textPrimary }]}
                  />
                </View>

                {/* Số dư hiện tại */}
                <View style={styles.modalInputGroup}>
                  <Text style={[styles.modalInputLabel, isDark && { color: themeColors.textSecondary }]}>
                    {selectedAccountForEdit.accountType === 'CREDIT_CARD'
                      ? 'Dư nợ hiện tại (VNĐ) *'
                      : 'Số dư hiện tại (VNĐ) *'}
                  </Text>
                  <TextInput
                    value={editBalance}
                    onChangeText={(t) => setEditBalance(formatNumberWithDots(t))}
                    placeholder="0"
                    placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
                    keyboardType="numeric"
                    style={[styles.modalTextInput, { fontSize: 16, fontWeight: '800', color: isDark ? '#34D399' : '#059669' }, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder }]}
                  />
                  <Text style={[styles.inputHelperText, isDark && { color: themeColors.textMuted }]}>
                    Hệ thống sẽ tự động cập nhật số dư mới vào lịch sử ví.
                  </Text>
                </View>

                {/* Ghi chú / Mô tả */}
                <View style={styles.modalInputGroup}>
                  <Text style={[styles.modalInputLabel, isDark && { color: themeColors.textSecondary }]}>Mô tả / Ghi chú ví</Text>
                  <TextInput
                    value={editDescription}
                    onChangeText={setEditDescription}
                    placeholder="Ghi chú ví (ví dụ: Ví tiền tiêu vặt, tài khoản nhận lương...)"
                    placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
                    style={[styles.modalTextInput, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder, color: themeColors.textPrimary }]}
                  />
                </View>

                {/* Trạng thái hoạt động */}
                <View style={[styles.switchRowGroup, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.switchTitle, isDark && { color: themeColors.textPrimary }]}>Trạng thái hoạt động</Text>
                    <Text style={[styles.switchSub, isDark && { color: themeColors.textSecondary }]}>Bật hoặc tắt ghi nhận giao dịch của ví này</Text>
                  </View>
                  <Switch
                    value={editIsActive}
                    onValueChange={setEditIsActive}
                    trackColor={{ false: isDark ? '#334155' : '#CBD5E1', true: '#00A86B' }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                {/* Nút lưu */}
                <View style={styles.editModalButtonsRow}>
                  <Pressable
                    onPress={() => setIsEditModalOpen(false)}
                    style={[styles.editCancelBtn, isDark && { backgroundColor: themeColors.surfaceSubtle }]}
                  >
                    <Text style={[styles.editCancelBtnText, isDark && { color: themeColors.textSecondary }]}>Hủy</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleSaveEdit}
                    disabled={editSubmitting}
                    style={[styles.editSubmitBtn, editSubmitting && styles.disabled]}
                  >
                    {editSubmitting ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.editSubmitBtnText}>Lưu thay đổi</Text>
                    )}
                  </Pressable>
                </View>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}

      {/* ── 7. MODAL THÊM VÍ / TÀI KHOẢN MỚI CÓ BỘ CHỌN LOGO ── */}
      <Modal visible={createModalVisible} transparent animationType="slide">
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalSheet, isDark && { backgroundColor: themeColors.surface }]}>
            <View style={[styles.modalHeader, isDark && { borderBottomColor: themeColors.cardBorder }]}>
              <View style={styles.modalHeaderLeft}>
                <View style={[styles.modalIconWrap, isDark ? { backgroundColor: 'rgba(5, 150, 105, 0.2)' } : { backgroundColor: '#E8F8F0' }]}>
                  <FinanceIcon name="wallet" size={20} color={isDark ? '#34D399' : '#059669'} />
                </View>
                <View>
                  <Text style={[styles.modalTitle, isDark && { color: themeColors.textPrimary }]}>Thêm ví / Nguồn tiền mới</Text>
                  <Text style={[styles.modalSubTitle, isDark && { color: themeColors.textMuted }]}>Tạo tài khoản quản lý chi tiêu</Text>
                </View>
              </View>
              <Pressable
                onPress={() => setCreateModalVisible(false)}
                hitSlop={10}
                style={[styles.modalCloseBtn, isDark && { backgroundColor: themeColors.surfaceSubtle }]}
              >
                <FinanceIcon name="close" size={18} color={isDark ? themeColors.textSecondary : "#475569"} />
              </Pressable>
            </View>

            <ScrollView
              style={styles.modalBody}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {/* 1. Chọn loại tài khoản */}
              <View style={styles.modalInputGroup}>
                <Text style={[styles.modalInputLabel, isDark && { color: themeColors.textSecondary }]}>Loại tài khoản / ví *</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryScroll}>
                  {ACCOUNT_CATEGORIES.map((cat) => {
                    const isSelected = modalCategory === cat.code;
                    return (
                      <Pressable
                        key={cat.code}
                        onPress={() => handleSelectCategory(cat.code)}
                        style={[
                          styles.categoryPill,
                          isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder },
                          isSelected && (isDark ? { backgroundColor: '#059669', borderColor: '#059669' } : styles.categoryPillActive),
                        ]}
                      >
                        <Text
                          style={[
                            styles.categoryPillText,
                            isDark && { color: themeColors.textSecondary },
                            isSelected && styles.categoryPillTextActive,
                          ]}
                        >
                          {cat.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>

              {/* 2. Bộ chọn Ngân hàng / Ví điện tử có Logo chuẩn web */}
              {(modalCategory === 'BANK_ACCOUNT' ||
                modalCategory === 'DEBIT_CARD' ||
                modalCategory === 'CREDIT_CARD' ||
                modalCategory === 'E_WALLET') && (
                  <View style={styles.modalInputGroup}>
                    <View style={styles.presetLabelRow}>
                      <Text style={[styles.modalInputLabel, isDark && { color: themeColors.textSecondary }]}>
                        {modalCategory === 'E_WALLET' ? 'Chọn ví điện tử *' : 'Chọn ngân hàng *'}
                      </Text>
                      {selectedPreset && (
                        <Pressable
                          onPress={() => {
                            setSelectedPreset(null);
                            setIsBankPickerOpen(true);
                          }}
                        >
                          <Text style={styles.changePresetLink}>Đổi ngân hàng/ví</Text>
                        </Pressable>
                      )}
                    </View>

                    {selectedPreset ? (
                      <View style={[styles.selectedPresetCard, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder }]}>
                        <View style={styles.selectedPresetLeft}>
                          <View style={[styles.presetLogoSmall, ['MOMO', 'ZALOPAY', 'VNPAY'].includes(selectedPreset.code) && { padding: 5 }]}>
                            {selectedPreset.logoUrl ? (
                              <Image
                                source={{ uri: selectedPreset.logoUrl }}
                                style={[styles.brandLogoImg, ['MOMO', 'ZALOPAY', 'VNPAY'].includes(selectedPreset.code) && { transform: [{ scale: 0.95 }] }]}
                                resizeMode="contain"
                              />
                            ) : (
                              <Text style={{ fontSize: 11, fontWeight: '800', color: selectedPreset.textColor }}>
                                {selectedPreset.shortName.slice(0, 3)}
                              </Text>
                            )}
                          </View>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={[styles.selectedPresetName, isDark && { color: themeColors.textPrimary }]}>{selectedPreset.shortName}</Text>
                              <View style={[styles.codeTag, isDark && { backgroundColor: 'rgba(5, 150, 105, 0.25)' }]}>
                                <Text style={[styles.codeTagText, isDark && { color: '#34D399' }]}>{selectedPreset.code}</Text>
                              </View>
                            </View>
                            <Text style={[styles.selectedPresetFullName, isDark && { color: themeColors.textMuted }]} numberOfLines={1}>
                              {selectedPreset.name}
                            </Text>
                          </View>
                        </View>
                      </View>
                    ) : (
                      <View>
                        <View style={[styles.searchPresetBox, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder }]}>
                          <FinanceIcon name="search" size={16} color="#94A3B8" />
                          <TextInput
                            value={bankSearchQuery}
                            onChangeText={(t) => {
                              setBankSearchQuery(t);
                              setIsBankPickerOpen(true);
                            }}
                            onFocus={() => setIsBankPickerOpen(true)}
                            placeholder={
                              modalCategory === 'E_WALLET'
                                ? 'Tìm ví: MoMo, ZaloPay, ShopeePay...'
                                : 'Tìm ngân hàng: VCB, MB, Techcombank...'
                            }
                            placeholderTextColor="#94A3B8"
                            style={[styles.searchPresetInput, isDark && { color: themeColors.textPrimary }]}
                          />
                          {bankSearchQuery ? (
                            <Pressable onPress={() => setBankSearchQuery('')} hitSlop={8}>
                              <FinanceIcon name="close" size={16} color="#94A3B8" />
                            </Pressable>
                          ) : null}
                        </View>

                        <View style={styles.presetListWrap}>
                          <Text style={[styles.presetListTitle, isDark && { color: themeColors.textSecondary }]}>Phổ biến nhất:</Text>
                          <ScrollView
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={styles.popularPresetsRow}
                          >
                            {filteredPresets.slice(0, 8).map((preset) => {
                              const isWallet = ['MOMO', 'ZALOPAY', 'VNPAY'].includes(preset.code);
                              return (
                                <Pressable
                                  key={preset.code}
                                  onPress={() => handleSelectPreset(preset)}
                                  style={styles.popularPresetItem}
                                >
                                  <View style={[styles.popularPresetLogo, isWallet && { padding: 5 }]}>
                                    {preset.logoUrl ? (
                                      <Image
                                        source={{ uri: preset.logoUrl }}
                                        style={[styles.brandLogoImg, isWallet && { transform: [{ scale: 0.95 }] }]}
                                        resizeMode="contain"
                                      />
                                    ) : (
                                      <Text style={{ fontSize: 10, fontWeight: '800', color: preset.textColor }}>
                                        {preset.shortName.slice(0, 3)}
                                      </Text>
                                    )}
                                  </View>
                                  <Text style={[styles.popularPresetName, isDark ? { color: '#F1F5F9' } : { color: '#334155' }]} numberOfLines={1}>
                                    {preset.shortName}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </ScrollView>
                        </View>
                      </View>
                    )}
                  </View>
                )}

              {/* 3. Tên ví / tài khoản hiển thị */}
              <View style={styles.modalInputGroup}>
                <Text style={[styles.modalInputLabel, isDark && { color: themeColors.textSecondary }]}>Tên tài khoản / ví *</Text>
                <TextInput
                  value={newAccName}
                  onChangeText={setNewAccName}
                  placeholder="Ví dụ: MB Bank, MoMo, Tiền mặt..."
                  placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
                  style={[styles.modalTextInput, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder, color: themeColors.textPrimary }]}
                />
              </View>

              {/* 4. Số tài khoản (Nếu là Bank/Card) */}
              {(modalCategory === 'BANK_ACCOUNT' ||
                modalCategory === 'DEBIT_CARD' ||
                modalCategory === 'CREDIT_CARD') && (
                  <View style={styles.modalInputGroup}>
                    <Text style={[styles.modalInputLabel, isDark && { color: themeColors.textSecondary }]}>Số tài khoản / Số thẻ (Tùy chọn)</Text>
                    <TextInput
                      value={newAccountNumber}
                      onChangeText={setNewAccountNumber}
                      placeholder="Ví dụ: 1903... hoặc 9704..."
                      placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
                      keyboardType="number-pad"
                      style={[styles.modalTextInput, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder, color: themeColors.textPrimary }]}
                    />
                  </View>
                )}

              {/* 5. Số dư ban đầu */}
              <View style={styles.modalInputGroup}>
                <Text style={[styles.modalInputLabel, isDark && { color: themeColors.textSecondary }]}>Số dư ban đầu (VNĐ)</Text>
                <TextInput
                  value={newAccBalance ? formatNumberWithDots(newAccBalance) : ''}
                  onChangeText={setNewAccBalance}
                  placeholder="0"
                  placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
                  keyboardType="numeric"
                  style={[styles.modalTextInput, { fontSize: 16, fontWeight: '800', color: isDark ? '#34D399' : '#059669' }, isDark && { backgroundColor: themeColors.surfaceSubtle, borderColor: themeColors.cardBorder }]}
                />
              </View>

              {/* Nút lưu */}
              <Pressable
                onPress={handleCreateAccount}
                disabled={submitting}
                style={({ pressed }) => [styles.submitModalBtn, pressed && styles.pressed, submitting && styles.disabled]}
              >
                {submitting ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitModalBtnText}>Xác nhận thêm ví</Text>
                )}
              </Pressable>
              <View style={{ height: 24 }} />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F6F8FA',
  },
  header: {
    backgroundColor: '#F6F8FA',
    paddingHorizontal: 16,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeftCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F0FDF4',
  },
  pressed: {
    opacity: 0.7,
  },
  backIcon: {
    color: '#0F172A',
    fontSize: 32,
    lineHeight: 32,
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  addNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#137A4B',
    paddingHorizontal: 13,
    paddingVertical: 7.5,
    borderRadius: 999,
    shadowColor: '#065F46',
    shadowOpacity: 0.22,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  addNavBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 40,
    gap: 14,
  },
  heroTotalCard: {
    backgroundColor: '#0A683B',
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#064E3B',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 5,
  },
  heroWaveBgImg: {
    position: 'absolute',
    top: 0,
    left: 0,
    height: 220,
    borderRadius: 22,
  },
  heroTotalTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 102,
  },
  heroTotalLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    color: 'rgba(255, 255, 255, 0.92)',
    letterSpacing: 0.6,
  },
  heroTotalValue: {
    fontSize: 31,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 5,
    letterSpacing: -0.5,
  },
  unitSuffix: {
    fontSize: 24,
    color: '#FFFFFF',
    fontWeight: '800',
    textDecorationLine: 'underline',
  },
  heroWallet3DImg: {
    width: 158,
    height: 122,
    marginRight: -10,
    marginTop: -10,
    marginBottom: -8,
  },
  liabilitiesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    borderRadius: 10,
    marginTop: 8,
  },
  liabilitiesLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#E11D48',
  },
  liabilitiesValue: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#E11D48',
  },
  heroTotalFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.22)',
    marginTop: 12,
    paddingTop: 11,
  },
  heroFooterLeftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  heroFooterLeft: {
    fontSize: 12.5,
    color: 'rgba(255, 255, 255, 0.95)',
  },
  readyBadgePill: {
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  heroFooterRight: {
    fontSize: 11.5,
    color: '#065F46',
    fontWeight: '800',
  },
  filterTabsContainer: {
    marginVertical: 2,
  },
  filterPillsScroll: {
    gap: 8,
    paddingVertical: 2,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8.5,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  filterPillActive: {
    backgroundColor: '#056A3F',
    borderColor: '#056A3F',
  },
  filterPillText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  accountCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 6,
    elevation: 2,
  },
  accountCardInactive: {
    opacity: 0.65,
    backgroundColor: '#F8FAFC',
  },
  cardMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  brandLogoBox: {
    width: 50,
    height: 50,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
    padding: 2,
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOpacity: 0.05,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  brandLogoImg: {
    width: '100%',
    height: '100%',
    transform: [{ scale: 1.18 }],
  },
  brandLogoFallbackText: {
    fontSize: 12,
    fontWeight: '800',
  },
  accountTypeIconBox: {
    width: 50,
    height: 50,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  cardInfoCol: {
    flex: 1,
    justifyContent: 'center',
    marginRight: 10,
  },
  accName: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  accBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  badgeTag: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
  },
  badgeTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  maskedNumText: {
    fontSize: 11,
    color: '#94A3B8',
  },
  cardBalanceCol: {
    alignItems: 'flex-end',
  },
  cardBalanceValue: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: -0.3,
  },
  currencySmall: {
    fontSize: 12,
    fontWeight: '800',
    color: '#64748B',
  },
  cardStatusText: {
    fontSize: 10.5,
    color: '#059669',
    fontWeight: '700',
    marginTop: 2,
  },
  cardFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    marginTop: 12,
    paddingTop: 10,
  },
  statusIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  tapToDetailText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#059669',
  },
  loadingBox: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingVertical: 36,
    paddingHorizontal: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginTop: 10,
  },
  emptyIcon: {
    fontSize: 34,
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1E293B',
    marginBottom: 4,
  },
  emptySub: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    maxHeight: '90%',
    paddingBottom: 26,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  modalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  modalIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#E8F8F0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSubTitle: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalCloseText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#64748B',
  },
  modalBody: {
    padding: 18,
  },
  modalInputGroup: {
    marginBottom: 16,
  },
  modalInputLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: '#334155',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 8,
  },
  categoryScroll: {
    gap: 8,
  },
  categoryPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  categoryPillActive: {
    backgroundColor: '#074838',
    borderColor: '#074838',
  },
  categoryPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  categoryPillTextActive: {
    color: '#FFFFFF',
  },
  presetLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  changePresetLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  selectedPresetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#E8F8F0',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  selectedPresetLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  presetLogoSmall: {
    width: 44,
    height: 44,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 0,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  selectedPresetName: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#064E3B',
  },
  codeTag: {
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  codeTagText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#065F46',
  },
  selectedPresetFullName: {
    fontSize: 11,
    color: '#047857',
    marginTop: 1,
  },
  searchPresetBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    height: 44,
    gap: 8,
  },
  searchPresetInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '500',
  },
  clearSearchBtn: {
    fontSize: 13,
    color: '#94A3B8',
    padding: 4,
  },
  presetListWrap: {
    marginTop: 10,
  },
  presetListTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
    marginBottom: 6,
  },
  popularPresetsRow: {
    gap: 10,
    paddingVertical: 4,
  },
  popularPresetItem: {
    alignItems: 'center',
    width: 66,
  },
  popularPresetLogo: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 0,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
    marginBottom: 4,
  },
  popularPresetName: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#334155',
    textAlign: 'center',
  },
  modalTextInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: '#0F172A',
    fontWeight: '600',
  },
  inputHelperText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 4,
  },
  switchRowGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    marginBottom: 18,
  },
  switchTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  switchSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  editModalButtonsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  editCancelBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  editCancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#64748B',
  },
  editSubmitBtn: {
    flex: 2,
    backgroundColor: '#074838',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  editSubmitBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  submitModalBtn: {
    backgroundColor: '#00A86B',
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 10,
    shadowColor: '#00A86B',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  submitModalBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  disabled: {
    opacity: 0.6,
  },
  /* ── CHI TIẾT VÍ MODAL ── */
  detailSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingBottom: 26,
    maxHeight: '85%',
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  detailHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    marginRight: 10,
  },
  detailLogoWrap: {
    width: 50,
    height: 50,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 0,
    overflow: 'hidden',
  },
  detailTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  detailSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  detailBody: {
    padding: 20,
    gap: 16,
  },
  detailCardBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 12,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  detailRowLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#64748B',
  },
  detailRowValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  detailRowValueHighlight: {
    fontSize: 18,
    fontWeight: '900',
    color: '#059669',
  },
  detailActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  editActionBtn: {
    flex: 1.2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#E8F8F0',
    borderRadius: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  editActionBtnText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#074838',
  },
  deleteActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#FEE2E2',
    borderRadius: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  deleteActionBtnText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#DC2626',
  },
  closeActionBtn: {
    flex: 1,
    backgroundColor: '#074838',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeActionBtnText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
