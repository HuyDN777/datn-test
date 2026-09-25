import { useEffect, useMemo, useRef, useState } from 'react';
import { FinanceIcon, resolveCategoryIconName, getCategoryCanonicalKey } from '../../core/components/FinanceIcon';
import { DatePicker } from '../../core/components/DatePicker';
import { LazyMediaImage } from '../../core/components/LazyMediaImage';
import { subscribeFinAiActionCompleted } from '../../core/utils/finaiSyncEvents';
import { subscribeQueryRevalidated } from '../../core/utils/queryCache';
import {
  transactionApi,
  type TransactionItem,
  type TransactionSummaryData,
  type CategoryItem
} from '../api/transactionApi';
import { accountApi, type AccountItem } from '../../account-management/api/accountApi';
import { findBankOrWalletPreset } from '../../account-management/constants/banksData';
import { getStoredUser } from '../../auth/api/authApi';
import { groupApi } from '../../group/api/groupApi';
import { childWalletTransactions } from '../../group/utils/childWalletTransactions';
import './CashFlowManagementScreen.css';

type Props = {
  onNotify: (message: string) => void;
  onAddTransaction: () => void;
};

export function CashFlowManagementScreen({ onNotify, onAddTransaction }: Props) {
  const currentUser = getStoredUser();
  const isChildAccount = Boolean(currentUser?.childAccount && currentUser.childWalletId && currentUser.childWalletGroupId);
  // Data states
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [summary, setSummary] = useState<TransactionSummaryData>({
    totalIncome: 0,
    totalExpense: 0,
    netCashFlow: 0,
    transactionCount: 0,
  });
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters state
  const [activeTab, setActiveTab] = useState<'ALL' | 'INCOME' | 'EXPENSE' | 'TRANSFER'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedAccount, setSelectedAccount] = useState<string>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);

  // Custom Dropdown Open States
  const [isCategoryDropdownOpen, setIsCategoryDropdownOpen] = useState(false);
  const [isAccountDropdownOpen, setIsAccountDropdownOpen] = useState(false);
  const [isMonthDropdownOpen, setIsMonthDropdownOpen] = useState(false);
  const categoryDropdownRef = useRef<HTMLDivElement>(null);
  const accountDropdownRef = useRef<HTMLDivElement>(null);
  const monthDropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (categoryDropdownRef.current && !categoryDropdownRef.current.contains(event.target as Node)) {
        setIsCategoryDropdownOpen(false);
      }
      if (accountDropdownRef.current && !accountDropdownRef.current.contains(event.target as Node)) {
        setIsAccountDropdownOpen(false);
      }
      if (monthDropdownRef.current && !monthDropdownRef.current.contains(event.target as Node)) {
        setIsMonthDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Category Manager Modal state
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [categoryKindTab, setCategoryKindTab] = useState<'EXPENSE' | 'INCOME'>('EXPENSE');
  const [newCatName, setNewCatName] = useState('');
  const [isCreatingCat, setIsCreatingCat] = useState(false);



  // Delete transaction modal state
  const [transactionToDelete, setTransactionToDelete] = useState<TransactionItem | null>(null);
  const [isDeletingTx, setIsDeletingTx] = useState(false);

  // Detail transaction modal state
  const [selectedTxDetail, setSelectedTxDetail] = useState<TransactionItem | null>(null);
  const [receiptUploadPending, setReceiptUploadPending] = useState(false);
  const [receiptUploadError, setReceiptUploadError] = useState('');
  const [viewingReceiptImage, setViewingReceiptImage] = useState<string | null>(null);

  // Edit transaction state inside Detail modal
  const [isEditingTx, setIsEditingTx] = useState(false);
  const [editAmount, setEditAmount] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');
  const [editAccountId, setEditAccountId] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const handleStartEditTx = (tx: TransactionItem) => {
    setEditAmount(String(tx.amount || ''));
    setEditDescription(tx.description || '');
    setEditNote(tx.note || '');
    setEditDate(tx.transactionDate || new Date().toISOString().slice(0, 10));
    setEditTime(tx.transactionTime ? tx.transactionTime.slice(0, 5) : '12:00');
    setEditCategoryId(tx.category?.id || '');
    setEditAccountId(tx.accountId || '');
    setIsEditingTx(true);
  };

  const handleSaveEditTx = async () => {
    if (!selectedTxDetail) return;
    const numericAmount = parseFloat(editAmount.replace(/\D/g, ''));
    if (isNaN(numericAmount) || numericAmount <= 0) {
      onNotify('Vui lòng nhập số tiền hợp lệ lớn hơn 0.');
      return;
    }

    setIsSavingEdit(true);
    try {
      const updated = await transactionApi.updateTransaction(selectedTxDetail.id, {
        amount: numericAmount,
        description: editDescription.trim() || 'Giao dịch',
        note: editNote.trim(),
        transactionDate: editDate,
        transactionTime: editTime ? `${editTime.slice(0, 5)}:00` : undefined,
        categoryId:
          selectedTxDetail.transactionType !== 'TRANSFER' && editCategoryId
            ? editCategoryId
            : undefined,
        accountId: editAccountId || selectedTxDetail.accountId,
        version: selectedTxDetail.version,
      });

      setSelectedTxDetail({
        ...selectedTxDetail,
        ...updated,
      });
      setIsEditingTx(false);
      onNotify('Đã cập nhật thông tin giao dịch và số dư ví thành công.');
      await Promise.all([loadTransactions(), loadMetadata()]);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Không thể cập nhật giao dịch.';
      onNotify(msg);
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Load Categories & Accounts
  const loadMetadata = async () => {
    if (isChildAccount) {
      const [cats, wallet] = await Promise.all([
        transactionApi.getCategories().catch(() => []),
        groupApi.getChildWallet(currentUser!.childWalletGroupId!, currentUser!.childWalletId!).catch(() => null),
      ]);
      setCategories(cats);
      const childWalletName = wallet?.childName ? `Ví của ${wallet.childName}` : 'Ví của em';
      const childWalletId = wallet?.id || currentUser!.childWalletId!;
      setAccounts([{
        id: childWalletId,
        name: childWalletName,
        balance: wallet?.balance || 0,
        currencyCode: wallet?.currency || 'VND',
        accountType: 'CASH',
        isActive: true,
      } as AccountItem]);
      setSelectedAccount(childWalletId);
      return;
    }
    try {
      const [catsRes, accsRes] = await Promise.all([
        transactionApi.getCategories().catch(() => []),
        accountApi.getAccounts().catch(() => []),
      ]);
      setCategories(catsRes);
      setAccounts(accsRes);
    } catch {
      // ignore
    }
  };

  // Exporting state
  const [isExporting, setIsExporting] = useState(false);

  // Debounce search query so users don't have to manually press Enter or wait
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Load Transactions with active filters
  const loadTransactions = async () => {
    try {
      setLoading(true);
      if (isChildAccount) {
        const groupId = currentUser!.childWalletGroupId!;
        const walletId = currentUser!.childWalletId!;
        const [entries, wallet] = await Promise.all([
          groupApi.getSpendRequests(groupId, walletId),
          groupApi.getChildWallet(groupId, walletId).catch(() => null),
        ]);
        const mapped = childWalletTransactions(entries, {
          id: walletId,
          name: 'Ví của em',
          currencyCode: wallet?.currency || 'VND',
          balance: wallet?.balance == null ? undefined : Number(wallet.balance),
        }).filter((entry) => activeTab === 'ALL' || entry.transactionType === activeTab)
          .filter((entry) => !debouncedSearch || entry.description.toLowerCase().includes(debouncedSearch.toLowerCase()));
        // Lọc theo bộ lọc Tháng
        let filtered = mapped;
        if (selectedMonth !== 'ALL') {
          filtered = filtered.filter((entry) => entry.transactionDate.startsWith(selectedMonth));
        }

        // Lọc theo Danh mục
        if (selectedCategory !== 'ALL') {
          filtered = filtered.filter((entry) => entry.category?.id === selectedCategory);
        }

        // Lọc theo Nguồn tiền
        if (selectedAccount !== 'ALL') {
          filtered = filtered.filter((entry) => entry.accountId === selectedAccount);
        }

        const income = filtered.filter((entry) => entry.transactionType === 'INCOME').reduce((sum, entry) => sum + entry.amount, 0);
        const expense = filtered.filter((entry) => entry.transactionType === 'EXPENSE').reduce((sum, entry) => sum + entry.amount, 0);

        // Phân trang trên client cho ví của bé (10 giao dịch mỗi trang)
        const pageSize = 10;
        const totalItemsCount = filtered.length;
        const totalPagesCount = Math.max(1, Math.ceil(totalItemsCount / pageSize));
        const startIndex = (currentPage - 1) * pageSize;
        const paginated = filtered.slice(startIndex, startIndex + pageSize);

        setTransactions(paginated);
        setSummary({ totalIncome: income, totalExpense: expense, netCashFlow: income - expense, transactionCount: totalItemsCount });
        setTotalItems(totalItemsCount);
        setTotalPages(totalPagesCount);
        return;
      }
      let fromDate: string | undefined = undefined;
      let toDate: string | undefined = undefined;

      if (selectedMonth !== 'ALL') {
        const [yearStr, monthStr] = selectedMonth.split('-');
        const y = parseInt(yearStr, 10);
        const m = parseInt(monthStr, 10);
        fromDate = `${selectedMonth}-01`;
        const lastDay = new Date(y, m, 0).getDate();
        toDate = `${selectedMonth}-${String(lastDay).padStart(2, '0')}`;
      }

      const res = await transactionApi.getTransactions({
        page: currentPage,
        pageSize: 10,
        search: debouncedSearch || undefined,
        transactionType: activeTab === 'ALL' ? undefined : activeTab,
        categoryId: selectedCategory === 'ALL' ? undefined : selectedCategory,
        accountId: selectedAccount === 'ALL' ? undefined : selectedAccount,
        fromDate,
        toDate,
        sortBy: 'transactionDate',
        sortOrder: 'desc',
      });

      if (res && res.transactions) {
        setTransactions(res.transactions);
        if (res.summary) {
          setSummary(res.summary);
        }
        if (res.pagination) {
          setTotalPages(res.pagination.totalPages || 1);
          setTotalItems(Number(res.pagination.totalItems) || res.transactions.length);
        }
      }
    } catch {
      onNotify('Không thể tải danh sách giao dịch từ máy chủ');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMetadata();
  }, []);

  useEffect(() => {
    loadTransactions();
  }, [activeTab, selectedCategory, selectedAccount, selectedMonth, currentPage, debouncedSearch]);

  // Tự động tải lại giao dịch khi quay trở lại tab hoặc trang web (sau khi thêm giao dịch)
  useEffect(() => {
    let lastRefreshAt = 0;
    const triggerRefresh = () => {
      const now = Date.now();
      if (now - lastRefreshAt < 1000) return;
      lastRefreshAt = now;
      loadTransactions();
      loadMetadata();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerRefresh();
      }
    };
    window.addEventListener('focus', triggerRefresh);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const unsubscribeFinAi = subscribeFinAiActionCompleted(() => {
      loadTransactions();
      loadMetadata();
    });
    const unsubscribeSwr = subscribeQueryRevalidated(
      ['transactions:', 'categories:', 'accounts:'],
      () => {
        loadTransactions();
        loadMetadata();
      }
    );

    return () => {
      window.removeEventListener('focus', triggerRefresh);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubscribeFinAi();
      unsubscribeSwr();
    };
  }, [activeTab, selectedCategory, selectedAccount, selectedMonth, currentPage, debouncedSearch]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setCurrentPage(1);
    setDebouncedSearch(searchQuery.trim());
  };

  // Xuất file Báo cáo Excel chuẩn đẹp theo đúng bộ lọc và yêu cầu thiết kế
  const handleExportExcel = async () => {
    try {
      setIsExporting(true);
      onNotify('Đang chuẩn bị dữ liệu xuất báo cáo...');

      let fromDate: string | undefined = undefined;
      let toDate: string | undefined = undefined;

      if (selectedMonth !== 'ALL') {
        const [yearStr, monthStr] = selectedMonth.split('-');
        const y = parseInt(yearStr, 10);
        const m = parseInt(monthStr, 10);
        fromDate = `${selectedMonth}-01`;
        const lastDay = new Date(y, m, 0).getDate();
        toDate = `${selectedMonth}-${String(lastDay).padStart(2, '0')}`;
      }

      // Lấy toàn bộ giao dịch khớp với bộ lọc (tối đa 2000 bản ghi)
      const res = await transactionApi.getTransactions({
        page: 1,
        pageSize: 2000,
        search: debouncedSearch || undefined,
        transactionType: activeTab === 'ALL' ? undefined : activeTab,
        categoryId: selectedCategory === 'ALL' ? undefined : selectedCategory,
        accountId: selectedAccount === 'ALL' ? undefined : selectedAccount,
        fromDate,
        toDate,
        sortBy: 'transactionDate',
        sortOrder: 'desc',
      });

      const exportList = res?.transactions || [];
      if (exportList.length === 0) {
        onNotify('Không có giao dịch nào phù hợp với bộ lọc để xuất báo cáo');
        setIsExporting(false);
        return;
      }

      // Xác định tiêu đề báo cáo linh hoạt theo bộ lọc
      let baseTitle = 'BÁO CÁO LỊCH SỬ THU & CHI CHI TIẾT';
      let filePrefix = 'Bao_cao_lich_su_thu_chi';
      if (activeTab === 'INCOME') {
        baseTitle = 'BÁO CÁO KHOẢN THU CHI TIẾT';
        filePrefix = 'Bao_cao_khoan_thu';
      } else if (activeTab === 'EXPENSE') {
        baseTitle = 'BÁO CÁO KHOẢN CHI CHI TIẾT';
        filePrefix = 'Bao_cao_khoan_chi';
      } else if (activeTab === 'TRANSFER') {
        baseTitle = 'BÁO CÁO CHUYỂN VÍ CHI TIẾT';
        filePrefix = 'Bao_cao_chuyen_vi';
      }

      let monthLabel = '';
      if (selectedMonth !== 'ALL') {
        const parts = selectedMonth.split('-');
        monthLabel = `Tháng ${parts[1]}/${parts[0]}`;
      } else {
        monthLabel = 'Tất cả các tháng';
      }

      const activeWalletName = selectedAccount !== 'ALL'
        ? accounts.find((a) => a.id === selectedAccount)?.name || 'Ví đã chọn'
        : 'Tất cả ví';

      const tabLabel = activeTab === 'INCOME'
        ? 'Tiền thu'
        : activeTab === 'EXPENSE'
        ? 'Tiền chi'
        : activeTab === 'TRANSFER'
        ? 'Chuyển khoản'
        : 'Tất cả';

      // Tính toán tổng thu, tổng chi và thặng dư riêng biệt
      const totalIncome = exportList
        .filter((tx) => tx.transactionType === 'INCOME')
        .reduce((sum, tx) => sum + (tx.amount || 0), 0);

      const totalExpense = exportList
        .filter((tx) => tx.transactionType === 'EXPENSE')
        .reduce((sum, tx) => sum + (tx.amount || 0), 0);

      const totalTransfer = exportList
        .filter((tx) => tx.transactionType === 'TRANSFER')
        .reduce((sum, tx) => sum + (tx.amount || 0), 0);

      const netBalance = totalIncome - totalExpense;
      const exportTime = new Date().toLocaleString('vi-VN');

      // Xây dựng phần tfoot chi tiết theo bộ lọc với màu sắc trực quan nổi bật
      let footerRows = '';
      if (activeTab === 'INCOME') {
        footerRows = `
        <tr class="total-row" style="background-color: #f0fdf4;">
          <td colspan="6" style="text-align: right; padding-right: 14px; font-weight: bold; border: 1px solid #86efac; color: #166534; height: 38px; white-space: nowrap; background-color: #f0fdf4; font-size: 11pt;">TỔNG KHOẢN THU:</td>
          <td class="td-amount" style="border: 1px solid #86efac; font-size: 12pt; color: #16a34a; font-weight: bold; background-color: #f0fdf4;">+${totalIncome}</td>
        </tr>`;
      } else if (activeTab === 'EXPENSE') {
        footerRows = `
        <tr class="total-row" style="background-color: #fef2f2;">
          <td colspan="6" style="text-align: right; padding-right: 14px; font-weight: bold; border: 1px solid #fca5a5; color: #991b1b; height: 38px; white-space: nowrap; background-color: #fef2f2; font-size: 11pt;">TỔNG KHOẢN CHI:</td>
          <td class="td-amount" style="border: 1px solid #fca5a5; font-size: 12pt; color: #dc2626; font-weight: bold; background-color: #fef2f2;">-${totalExpense}</td>
        </tr>`;
      } else if (activeTab === 'TRANSFER') {
        footerRows = `
        <tr class="total-row" style="background-color: #f0f9ff;">
          <td colspan="6" style="text-align: right; padding-right: 14px; font-weight: bold; border: 1px solid #7dd3fc; color: #075985; height: 38px; white-space: nowrap; background-color: #f0f9ff; font-size: 11pt;">TỔNG TIỀN CHUYỂN VÍ:</td>
          <td class="td-amount" style="border: 1px solid #7dd3fc; font-size: 12pt; color: #0284c7; font-weight: bold; background-color: #f0f9ff;">${totalTransfer}</td>
        </tr>`;
      } else {
        // Cả thu và chi: Hàng tổng thu xanh nhạt, tổng chi hồng nhạt, thặng dư xanh đậm
        footerRows = `
        <tr class="total-row" style="background-color: #f0fdf4;">
          <td colspan="6" style="text-align: right; padding-right: 14px; font-weight: bold; border: 1px solid #86efac; color: #166534; height: 38px; white-space: nowrap; background-color: #f0fdf4; font-size: 11pt;">TỔNG THU:</td>
          <td class="td-amount" style="border: 1px solid #86efac; font-size: 12pt; color: #16a34a; font-weight: bold; background-color: #f0fdf4;">+${totalIncome}</td>
        </tr>
        <tr class="total-row" style="background-color: #fef2f2;">
          <td colspan="6" style="text-align: right; padding-right: 14px; font-weight: bold; border: 1px solid #fca5a5; color: #991b1b; height: 38px; white-space: nowrap; background-color: #fef2f2; font-size: 11pt;">TỔNG CHI:</td>
          <td class="td-amount" style="border: 1px solid #fca5a5; font-size: 12pt; color: #dc2626; font-weight: bold; background-color: #fef2f2;">-${totalExpense}</td>
        </tr>
        <tr class="total-row" style="background-color: #f1f5f9;">
          <td colspan="6" style="text-align: right; padding-right: 14px; font-weight: bold; border: 1px solid #94a3b8; color: #1e3a8a; height: 40px; white-space: nowrap; background-color: #e2e8f0; font-size: 11pt;">THẶNG DƯ RÒNG (THU - CHI):</td>
          <td class="td-amount" style="border: 1px solid #94a3b8; font-size: 12.5pt; color: ${netBalance >= 0 ? '#16a34a' : '#dc2626'}; font-weight: bold; background-color: #e2e8f0;">${netBalance >= 0 ? '+' : ''}${netBalance}</td>
        </tr>`;
      }

      const subInfo = `Kỳ: ${monthLabel}  |  Ví: ${activeWalletName}  |  Phân loại: ${tabLabel}  |  Xuất lúc: ${exportTime}`;

      // Tạo nội dung bảng HTML Excel với header chuẩn nhận diện Finora và màu mè đẹp mắt
      const excelHtml = `
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
  <!--[if gte mso 9]>
  <xml>
    <x:ExcelWorkbook>
      <x:ExcelWorksheets>
        <x:ExcelWorksheet>
          <x:Name>BaoCaoChiTieu</x:Name>
          <x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
        </x:ExcelWorksheet>
      </x:ExcelWorksheets>
    </x:ExcelWorkbook>
  </xml>
  <![endif]-->
  <style>
    body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11pt; color: #1E293B; }
    .brand-title { font-size: 11pt; font-weight: bold; color: #08503C; text-align: center; height: 32px; vertical-align: middle; background-color: #FFFFFF; border: 2px solid #08503C; letter-spacing: 0.5px; }
    .main-title { font-size: 16pt; font-weight: bold; color: #FFFFFF; text-align: center; height: 48px; vertical-align: middle; background-color: #08503C; letter-spacing: 1px; }
    .sub-title { font-size: 9.5pt; font-style: italic; color: #334155; text-align: center; height: 30px; vertical-align: middle; background-color: #E6F4EA; border-bottom: 1px solid #A7F3D0; }
    .th-blue { background-color: #1d4ed8; color: #ffffff; font-weight: bold; text-align: center; border: 1px solid #1e40af; height: 40px; vertical-align: middle; font-size: 11pt; }
    .td-stt { text-align: center; border: 1px solid #e2e8f0; height: 36px; vertical-align: middle; color: #64748B; }
    .td-text { text-align: left; border: 1px solid #e2e8f0; height: 36px; vertical-align: middle; padding-left: 12px; padding-right: 8px; color: #0F172A; }
    .td-cat { text-align: left; border: 1px solid #e2e8f0; height: 36px; vertical-align: middle; padding-left: 10px; padding-right: 8px; color: #0369A1; font-weight: 600; }
    .td-wallet { text-align: left; border: 1px solid #e2e8f0; height: 36px; vertical-align: middle; padding-left: 10px; padding-right: 8px; color: #334155; }
    .td-center { text-align: center; border: 1px solid #e2e8f0; height: 36px; vertical-align: middle; }
    .td-date { text-align: center; border: 1px solid #e2e8f0; height: 36px; vertical-align: middle; color: #007F53; font-weight: 600; mso-number-format: "\\@"; }
    .td-type { text-align: center; border: 1px solid #e2e8f0; height: 36px; vertical-align: middle; font-weight: 600; }
    .td-amount { text-align: right; border: 1px solid #e2e8f0; height: 36px; vertical-align: middle; padding-right: 12px; font-weight: bold; mso-number-format:"\\#,##0"; }
    .row-even { background-color: #FFFFFF; }
    .row-odd { background-color: #F8FAFC; }
    .total-row { font-weight: bold; height: 38px; vertical-align: middle; }
  </style>
</head>
<body>
  <table>
    <!-- Hàng 1: Brand Title FINORA chuẩn theo ảnh đính kèm -->
    <tr>
      <td colspan="7" class="brand-title">FINORA · NỀN TẢNG QUẢN LÝ TÀI CHÍNH CÁ NHÂN</td>
    </tr>
    <!-- Hàng 2: Main Title Nền Xanh Đậm Emerald chuẩn ảnh -->
    <tr>
      <td colspan="7" class="main-title">${baseTitle}</td>
    </tr>
    <!-- Hàng 3: Subtitle Kỳ | Ví | Phân loại | Xuất lúc -->
    <tr>
      <td colspan="7" class="sub-title">${subInfo}</td>
    </tr>
    <tr><td colspan="7" style="height: 14px;"></td></tr>

    <!-- Hàng Tiêu đề Cột: 7 Cột Độc Lập - Giao Dịch & Hạng Mục Tách Rời, Thời Gian (Giờ trước Ngày sau) -->
    <thead>
      <tr>
        <th class="th-blue" style="width: 50px;">STT</th>
        <th class="th-blue" style="width: 250px;">GIAO DỊCH</th>
        <th class="th-blue" style="width: 170px;">HẠNG MỤC</th>
        <th class="th-blue" style="width: 210px;">TÀI KHOẢN / VÍ</th>
        <th class="th-blue" style="width: 160px;">THỜI GIAN</th>
        <th class="th-blue" style="width: 130px;">PHÂN LOẠI</th>
        <th class="th-blue" style="width: 180px;">SỐ TIỀN (VND)</th>
      </tr>
    </thead>
    <tbody>
      ${exportList.map((tx, index) => {
        const typeLabel = tx.transactionType === 'INCOME'
          ? 'Thu nhập'
          : tx.transactionType === 'EXPENSE'
            ? 'Chi tiêu'
            : 'Chuyển ví';
        const formattedAmount = tx.amount || 0;
        const desc = tx.description || (tx.transactionType === 'INCOME' ? 'Khoản thu' : tx.transactionType === 'TRANSFER' ? 'Chuyển ví' : 'Khoản chi');
        const catName = tx.category?.name || 'Khác';
        const accInfo = tx.accountName ? (tx.transactionType === 'TRANSFER' && tx.toAccountName ? `${tx.accountName} → ${tx.toAccountName}` : `${tx.accountName} - ${getAccountTypeLabel(tx.accountId)}`) : 'Tài khoản chính';
        const dt = formatTxDateTime(tx.transactionDate, tx.transactionTime);
        const timeDisplay = dt.time ? `${dt.time}  ${dt.date}` : dt.date;
        const amtColor = tx.transactionType === 'INCOME' ? '#16a34a' : tx.transactionType === 'EXPENSE' ? '#dc2626' : '#0284c7';
        const rowBgClass = index % 2 === 0 ? 'row-even' : 'row-odd';

        return `
        <tr class="${rowBgClass}">
          <td class="td-stt">${index + 1}</td>
          <td class="td-text" style="font-weight: 500;">${desc}</td>
          <td class="td-cat">${catName}</td>
          <td class="td-wallet">${accInfo}</td>
          <td class="td-date" style="mso-number-format: '\\@';">${timeDisplay}</td>
          <td class="td-type" style="color: ${amtColor};">${typeLabel}</td>
          <td class="td-amount" style="color: ${amtColor};">${formattedAmount}</td>
        </tr>
        `;
      }).join('')}
    </tbody>
    <tfoot>
      ${footerRows}
    </tfoot>
  </table>
</body>
</html>
      `;

      const blob = new Blob([excelHtml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const timeStamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.setAttribute('download', `${filePrefix}_${selectedMonth !== 'ALL' ? selectedMonth : 'Tat_ca'}_${timeStamp}.xls`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      onNotify(`Đã xuất thành công ${exportList.length} giao dịch ra file Báo cáo Excel!`);
    } catch {
      onNotify('Lỗi trong quá trình xuất báo cáo');
    } finally {
      setIsExporting(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) {
      onNotify('Vui lòng nhập tên danh mục');
      return;
    }
    try {
      setIsCreatingCat(true);
      const detectedIcon = resolveCategoryIconName(undefined, categoryKindTab, newCatName.trim());
      await transactionApi.createCategory({
        name: newCatName.trim(),
        kind: categoryKindTab,
        icon: detectedIcon,
        color: categoryKindTab === 'EXPENSE' ? '#f43f5e' : '#10b981',
      });
      onNotify(`Đã tạo danh mục "${newCatName.trim()}" thành công!`);
      setNewCatName('');
      const updated = await transactionApi.getCategories();
      setCategories(updated);
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Lỗi khi tạo danh mục';
      onNotify(msg);
    } finally {
      setIsCreatingCat(false);
    }
  };

  const handleDeleteCategory = async (cat: CategoryItem) => {
    if (cat.isSystem) {
      onNotify('Không thể xóa danh mục mặc định của hệ thống');
      return;
    }
    try {
      await transactionApi.deleteCategory(cat.id);
      onNotify(`Đã xóa danh mục "${cat.name}"`);
      const updated = await transactionApi.getCategories();
      setCategories(updated);
    } catch (err: any) {
      onNotify(err.response?.data?.message || 'Lỗi khi xóa danh mục');
    }
  };

  const confirmDeleteTransaction = async () => {
    if (!transactionToDelete) return;
    try {
      setIsDeletingTx(true);
      if (isChildAccount && currentUser?.childWalletGroupId && currentUser?.childWalletId) {
        await groupApi.deleteChildTransaction(
          currentUser.childWalletGroupId,
          currentUser.childWalletId,
          transactionToDelete.id
        );
      } else {
        await transactionApi.deleteTransaction(transactionToDelete.id, transactionToDelete.version);
      }
      onNotify('Đã xóa giao dịch thành công!');
      setTransactionToDelete(null);
      loadTransactions();
    } catch (err: any) {
      onNotify(err.response?.data?.message || 'Lỗi khi xóa giao dịch');
    } finally {
      setIsDeletingTx(false);
    }
  };

  const formatVND = (val?: number) => {
    return new Intl.NumberFormat('vi-VN').format(val || 0) + ' ₫';
  };

  const formatTxDateTime = (dateStr?: string, timeStr?: string) => {
    if (!dateStr) return { date: '--/--/----', time: '' };
    // dateStr is typically YYYY-MM-DD
    const parts = dateStr.split('-');
    const formattedDate = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateStr;

    let formattedTime = '';
    if (timeStr) {
      const timeParts = timeStr.slice(0, 5).split(':');
      if (timeParts.length === 2) {
        const hour = parseInt(timeParts[0], 10);
        const minute = timeParts[1];
        const period = hour < 12 ? 'Sáng' : hour < 18 ? 'Chiều' : 'Tối';
        formattedTime = `${timeParts[0]}:${minute} ${period}`;
      } else {
        formattedTime = timeStr.slice(0, 5);
      }
    }
    return { date: formattedDate, time: formattedTime };
  };

  // Lấy tên loại tài khoản rõ ràng (Tiền mặt, Tài khoản ngân hàng, Ví điện tử, v.v.)
  const getAccountTypeLabel = (accId?: string, fallback = 'Ví / Nguồn tiền') => {
    if (!accId) return fallback;
    const acc = accounts.find((a) => a.id === accId);
    if (!acc) return fallback;
    switch (acc.accountType) {
      case 'CASH':
        return 'Tiền mặt';
      case 'BANK_ACCOUNT':
        return 'Tài khoản ngân hàng';
      case 'CREDIT_CARD':
        return 'Thẻ tín dụng';
      case 'E_WALLET':
        return 'Ví điện tử';
      case 'SAVINGS':
        return 'Sổ tiết kiệm';
      case 'INVESTMENT':
        return 'Tài khoản đầu tư';
      case 'CRYPTO':
        return 'Tiền điện tử';
      default:
        return 'Tài khoản tài chính';
    }
  };

  // Render icon thẻ vuông/ví điện tử bo góc mềm mại viền sắc nét theo đúng ảnh mẫu
  const renderAccountBadgeIcon = (accountName?: string, accId?: string) => {
    const acc = accounts.find((a) => a.id === accId);
    const brandPreset = findBankOrWalletPreset(acc?.bank?.id || accountName || acc?.name);
    if (brandPreset?.logoUrl) {
      return (
        <span className="flex size-7.5 shrink-0 items-center justify-center rounded-lg !bg-white p-0.5 border border-gray-200 dark:border-slate-600 shadow-2xs overflow-hidden">
          <img
            src={brandPreset.logoUrl}
            alt={brandPreset.shortName}
            className="size-full object-contain"
          />
        </span>
      );
    }

    const nameLower = `${accountName || ''} ${acc?.name || ''}`.toLowerCase();
    const type = acc?.accountType;

    // Ví điện tử MoMo / ShopeePay / ZaloPay
    if (nameLower.includes('momo') || nameLower.includes('shopee') || nameLower.includes('zalo') || type === 'E_WALLET') {
      return (
        <span className="grid size-7.5 shrink-0 place-items-center rounded-lg bg-[#eff6ff] text-[#2563eb] border border-[#dbeafe] shadow-2xs">
          <FinanceIcon name="wallet" size={15} />
        </span>
      );
    }

    // Tiền mặt
    if (nameLower.includes('tiền mặt') || type === 'CASH') {
      return (
        <span className="grid size-7.5 shrink-0 place-items-center rounded-lg bg-[#ecfdf5] text-[#059669] border border-[#a7f3d0] shadow-2xs">
          <FinanceIcon name="banknote" size={15} />
        </span>
      );
    }

    // Mặc định hoặc thẻ ngân hàng (Techcombank, Vietcombank, MB, v.v.)
    return (
      <span className="grid size-7.5 shrink-0 place-items-center rounded-lg bg-[#f0f9ff] text-[#0284c7] border border-[#e0f2fe] shadow-2xs">
        <FinanceIcon name="credit-card" size={15} />
      </span>
    );
  };

  // Generate past 12 months for date filter
  const availableMonths = useMemo(() => {
    const list: { key: string; label: string }[] = [];
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      list.push({
        key: `${y}-${m}`,
        label: `Tháng ${m}/${y}`,
      });
    }
    return list;
  }, []);

  // Deduplicate categories by normalized canonical key & kind to prevent duplicate seeded data (e.g. Di chuyển / Đi lại)
  const uniqueCategories = useMemo(() => {
    return categories.filter((cat, index, self) => {
      const key = getCategoryCanonicalKey(cat.kind, cat.name);
      return index === self.findIndex((c) => getCategoryCanonicalKey(c.kind, c.name) === key);
    });
  }, [categories]);

  // Only show categories matching the currently selected tab (or both if ALL)
  const availableCategories = useMemo(() => {
    if (activeTab === 'INCOME') {
      return uniqueCategories.filter((c) => c.kind === 'INCOME');
    }
    if (activeTab === 'EXPENSE') {
      return uniqueCategories.filter((c) => c.kind === 'EXPENSE');
    }
    if (activeTab === 'TRANSFER') {
      return [];
    }
    return uniqueCategories;
  }, [uniqueCategories, activeTab]);

  const filteredCategoriesForTab = useMemo(() => {
    return uniqueCategories.filter((c) => c.kind === categoryKindTab);
  }, [uniqueCategories, categoryKindTab]);

  const renderCategoryIcon = (iconName?: string, kind?: string, size = 16, categoryName?: string) => {
    const resolved = resolveCategoryIconName(iconName, kind, categoryName);
    return <FinanceIcon name={resolved} size={size} />;
  };

  return (
    <main
      className="cashflow-management-page mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-[1560px] flex-col gap-6 bg-[#F8FAFC] px-4 pb-24 pt-6 text-[#0F172A] sm:px-6 lg:px-8 lg:pb-12"
      aria-label="Quản lý Thu & Chi"
    >
      {/* 2. Top Summary Ribbon */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {/* Tổng thu */}
        <div
          className="cashflow-metric-card is-income"
          style={{ '--card-accent': '#10b981' } as React.CSSProperties}
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B]">TỔNG THU NHẬP</span>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200 shrink-0">
                Dòng tiền vào
              </span>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700 shadow-xs border border-emerald-100">
                <FinanceIcon name="income" size={18} />
              </span>
              <h3 className="text-xl font-bold text-emerald-700 sm:text-2xl truncate">
                +{formatVND(summary.totalIncome)}
              </h3>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-[#f0f4f1] pt-3 text-[11px] text-[#64748B]">
            <span>Đã ghi nhận trong kỳ</span>
            <span className="font-semibold text-[#0F172A]">{summary.transactionCount} giao dịch</span>
          </div>
        </div>

        {/* Tổng chi */}
        <div
          className="cashflow-metric-card is-expense"
          style={{ '--card-accent': '#f43f5e' } as React.CSSProperties}
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B]">TỔNG CHI TIÊU</span>
              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 border border-rose-200 shrink-0">
                Dòng tiền ra
              </span>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-rose-50 text-rose-600 shadow-xs border border-rose-100">
                <FinanceIcon name="expense" size={18} />
              </span>
              <h3 className="text-xl font-bold text-rose-600 sm:text-2xl truncate">
                -{formatVND(summary.totalExpense)}
              </h3>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-[#f0f4f1] pt-3 text-[11px] text-[#64748B]">
            <span>Tỷ lệ chi / thu</span>
            <span className="font-semibold text-rose-600">
              {summary.totalIncome > 0 ? Math.round((summary.totalExpense / summary.totalIncome) * 100) : 0}%
            </span>
          </div>
        </div>

        {/* Thặng dư ròng */}
        <div className="cashflow-metric-hero sm:col-span-2 lg:col-span-1">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-200">
                THẶNG DƯ RÒNG (NET CASHFLOW)
              </span>
              <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-md border border-white/20 shrink-0">
                {summary.netCashFlow >= 0 ? 'Thặng dư tích lũy' : 'Thâm hụt dòng tiền'}
              </span>
            </div>
            <h3 className="text-2xl font-bold text-white sm:text-3xl mt-2 drop-shadow-sm truncate">
              {summary.netCashFlow >= 0 ? `+${formatVND(summary.netCashFlow)}` : `-${formatVND(Math.abs(summary.netCashFlow))}`}
            </h3>
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-white/15 pt-3 text-[11px] text-emerald-100">
            <span>Trạng thái tài chính:</span>
            <span className="font-bold text-white">
              {summary.netCashFlow >= 0 ? 'Dương tiền an toàn' : 'Cần thắt chặt chi tiêu'}
            </span>
          </div>
        </div>
      </section>

      {/* 3. Filters & Search Section */}
      <section className="rounded-2xl border border-[#e2e8f0] bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3.5">
          {/* Hàng 1: Tabs phân loại màu xanh ngọc bên trái + Ô tìm kiếm kéo dài sát cạnh Chuyển ví tới hết */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            {/* Tab Pills - Các nút đều mang màu xanh đặc trưng như ban đầu */}
            <div className="inline-flex items-center rounded-xl bg-[#F1F5F9] dark:bg-slate-800/90 p-1 gap-1 shrink-0 overflow-x-auto">
              <button
                type="button"
                onClick={() => { setActiveTab('ALL'); setSelectedCategory('ALL'); setCurrentPage(1); }}
                className={`rounded-lg px-4 py-2 text-[13px] font-bold transition flex items-center justify-center whitespace-nowrap ${activeTab === 'ALL'
                    ? 'bg-[#007F53] text-white shadow-xs'
                    : 'text-[#475569] dark:text-slate-300 hover:text-[#007F53] dark:hover:text-emerald-400 hover:bg-[#e4ede7] dark:hover:bg-slate-700/70'
                  }`}
              >
                <span>Tất cả</span>
              </button>

              <button
                type="button"
                onClick={() => { setActiveTab('INCOME'); setSelectedCategory('ALL'); setCurrentPage(1); }}
                className={`rounded-lg px-4 py-2 text-[13px] font-bold transition flex items-center justify-center whitespace-nowrap ${activeTab === 'INCOME'
                    ? 'bg-[#007F53] text-white shadow-xs'
                    : 'text-[#475569] dark:text-slate-300 hover:text-[#007F53] dark:hover:text-emerald-400 hover:bg-[#e4ede7] dark:hover:bg-slate-700/70'
                  }`}
              >
                <span>Khoản thu</span>
              </button>

              <button
                type="button"
                onClick={() => { setActiveTab('EXPENSE'); setSelectedCategory('ALL'); setCurrentPage(1); }}
                className={`rounded-lg px-4 py-2 text-[13px] font-bold transition flex items-center justify-center whitespace-nowrap ${activeTab === 'EXPENSE'
                    ? 'bg-[#007F53] text-white shadow-xs'
                    : 'text-[#475569] dark:text-slate-300 hover:text-[#007F53] dark:hover:text-emerald-400 hover:bg-[#e4ede7] dark:hover:bg-slate-700/70'
                  }`}
              >
                <span>Khoản chi</span>
              </button>

              {!isChildAccount && (
                <button
                  type="button"
                  onClick={() => { setActiveTab('TRANSFER'); setSelectedCategory('ALL'); setCurrentPage(1); }}
                  className={`rounded-lg px-4 py-2 text-[13px] font-bold transition flex items-center justify-center whitespace-nowrap ${activeTab === 'TRANSFER'
                      ? 'bg-[#007F53] text-white shadow-xs'
                      : 'text-[#475569] dark:text-slate-300 hover:text-[#007F53] dark:hover:text-emerald-400 hover:bg-[#e4ede7] dark:hover:bg-slate-700/70'
                    }`}
                >
                  <span>Chuyển ví</span>
                </button>
              )}
            </div>

            {/* Ô tìm kiếm kéo dài ngay sát sau tab Chuyển ví tới hết hàng */}
            <form
              onSubmit={handleSearchSubmit}
              className="relative flex-1 min-w-[180px]"
            >
              <input
                type="text"
                placeholder="Tìm theo đối tác, hạng mục, số tiền..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-10.5 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] pl-9.5 pr-16 text-[13px] font-medium text-[#0F172A] placeholder:text-[#8a9e93] outline-none focus:border-[#007F53] focus:bg-white focus:ring-2 focus:ring-[#007F53]/10 transition"
              />
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8a9e93]">
                <FinanceIcon name="search" size={16} />
              </span>

              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setDebouncedSearch('');
                      setCurrentPage(1);
                    }}
                    title="Xóa tìm kiếm"
                    className="flex size-7 items-center justify-center rounded-lg text-[#8a9e93] hover:bg-slate-200/60 hover:text-slate-700 transition"
                  >
                    <FinanceIcon name="close" size={15} />
                  </button>
                )}
                <button
                  type="submit"
                  title="Tìm kiếm"
                  className="flex size-7.5 items-center justify-center rounded-lg text-[#64748b] hover:text-[#007F53] hover:bg-slate-100 transition"
                >
                  <FinanceIcon name="search" size={16} />
                </button>
              </div>
            </form>
          </div>

          {/* Hàng 2: Các ô thả xuống & nút chức năng */}
          <div className="flex flex-col gap-2.5 pt-3 border-t border-[#E2E8F0] lg:flex-row lg:items-center lg:justify-between">
            {/* Cụm các ô dropdown kéo dài chiếm đều không gian */}
            <div className={`grid grid-cols-1 gap-2.5 flex-1 ${activeTab === 'TRANSFER' ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
              {/* 1. Lọc danh mục */}
              {activeTab !== 'TRANSFER' ? (
                <div className="relative w-full" ref={categoryDropdownRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCategoryDropdownOpen((prev) => !prev);
                      setIsAccountDropdownOpen(false);
                      setIsMonthDropdownOpen(false);
                    }}
                    className={`flex h-10 w-full items-center justify-between rounded-xl border px-3.5 text-[13px] font-semibold transition ${isCategoryDropdownOpen || selectedCategory !== 'ALL'
                        ? 'border-[#007F53] bg-[#eef7f2] text-[#007F53] dark:border-emerald-500/60 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#475569] hover:bg-[#f1f5f9] hover:border-[#94A3B8] dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:border-slate-600'
                      }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <FinanceIcon name="grid" size={15} className="text-[#007F53] shrink-0" />
                      <span className="truncate">
                        Danh mục: {selectedCategory === 'ALL'
                          ? 'Tất cả'
                          : availableCategories.find((c) => c.id === selectedCategory)?.name || 'Tất cả'}
                      </span>
                    </div>
                    <FinanceIcon
                      name="chevron-down"
                      size={15}
                      className={`text-[#8a9e93] shrink-0 transition-transform ${isCategoryDropdownOpen ? 'rotate-180 text-[#007F53]' : ''}`}
                    />
                  </button>

                  {/* Menu thả xuống */}
                  {isCategoryDropdownOpen && (
                    <div className="absolute left-0 top-full mt-1.5 z-40 w-full min-w-[210px] max-h-60 overflow-y-auto rounded-xl border border-[#CBD5E1] dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-xl animate-fadeIn">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCategory('ALL');
                          setIsCategoryDropdownOpen(false);
                          setCurrentPage(1);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] transition ${selectedCategory === 'ALL'
                            ? 'bg-emerald-50 font-bold text-[#007F53]'
                            : 'text-[#1e293b] hover:bg-[#f8fafc]'
                          }`}
                      >
                        <span>Tất cả danh mục</span>
                        {selectedCategory === 'ALL' && <span className="text-[#007F53]">✓</span>}
                      </button>

                      <div className="my-1 border-t border-[#E2E8F0]" />

                      {availableCategories.length === 0 ? (
                        <div className="px-2.5 py-2 text-center text-[12.5px] text-[#94a3b8]">
                          Không có danh mục nào
                        </div>
                      ) : (
                        availableCategories.map((c) => {
                          const isSelected = selectedCategory === c.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSelectedCategory(c.id);
                                setIsCategoryDropdownOpen(false);
                                setCurrentPage(1);
                              }}
                              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] transition ${isSelected
                                  ? 'bg-emerald-50 font-bold text-[#007F53]'
                                  : 'text-[#1e293b] hover:bg-[#f8fafc]'
                                }`}
                            >
                              <div className="flex items-center gap-2.5 truncate">
                                <span
                                  className="grid size-6 shrink-0 place-items-center rounded-lg"
                                  style={{
                                    backgroundColor: c.color ? `${c.color}20` : (c.kind === 'INCOME' ? '#dcfce7' : '#fee2e2'),
                                    color: c.color || (c.kind === 'INCOME' ? '#15803d' : '#dc2626'),
                                  }}
                                >
                                  {renderCategoryIcon(c.icon, c.kind, 13, c.name)}
                                </span>
                                <span className="truncate">{c.name}</span>
                              </div>
                              {isSelected && <span className="text-[#007F53] ml-1 shrink-0">✓</span>}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              ) : null}

              {/* 2. Lọc nguồn tiền */}
              <div className="relative w-full" ref={accountDropdownRef}>
                <button
                  type="button"
                  disabled={isChildAccount}
                  onClick={() => {
                    if (isChildAccount) return;
                    setIsAccountDropdownOpen((prev) => !prev);
                    setIsCategoryDropdownOpen(false);
                    setIsMonthDropdownOpen(false);
                  }}
                  className={`flex h-10 w-full items-center justify-between rounded-xl border px-3.5 text-[13px] font-semibold transition ${
                    isChildAccount
                      ? 'border-[#CBD5E1] bg-[#F1F5F9] text-[#007F53] dark:border-slate-700 dark:bg-slate-800/80 dark:text-emerald-400 cursor-default'
                      : isAccountDropdownOpen || selectedAccount !== 'ALL'
                      ? 'border-[#007F53] bg-[#eef7f2] text-[#007F53] dark:border-emerald-500/60 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#475569] hover:bg-[#f1f5f9] hover:border-[#94A3B8] dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <FinanceIcon name="credit-card" size={15} className="text-[#007F53] shrink-0" />
                    <span className="truncate">
                      Nguồn tiền: {isChildAccount
                        ? (accounts[0]?.name || 'Ví của bé')
                        : selectedAccount === 'ALL'
                        ? 'Tất cả'
                        : accounts.find((a) => a.id === selectedAccount)?.name || 'Tất cả'}
                    </span>
                  </div>
                  {!isChildAccount && (
                    <FinanceIcon
                      name="chevron-down"
                      size={15}
                      className={`text-[#8a9e93] shrink-0 transition-transform ${isAccountDropdownOpen ? 'rotate-180 text-[#007F53]' : ''}`}
                    />
                  )}
                </button>

                {/* Menu thả xuống */}
                {!isChildAccount && isAccountDropdownOpen && (
                  <div className="absolute left-0 top-full mt-1.5 z-40 w-full min-w-[210px] max-h-60 overflow-y-auto rounded-xl border border-[#CBD5E1] dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-xl animate-fadeIn">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAccount('ALL');
                        setIsAccountDropdownOpen(false);
                        setCurrentPage(1);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] transition ${selectedAccount === 'ALL'
                          ? 'bg-emerald-50 font-bold text-[#007F53]'
                          : 'text-[#1e293b] hover:bg-[#f8fafc]'
                        }`}
                    >
                      <span>Tất cả tài khoản / Ví</span>
                      {selectedAccount === 'ALL' && <span className="text-[#007F53]">✓</span>}
                    </button>

                    <div className="my-1 border-t border-[#E2E8F0]" />

                    {accounts.length === 0 ? (
                      <div className="px-2.5 py-2 text-center text-[12.5px] text-[#94a3b8]">
                        Không có tài khoản nào
                      </div>
                    ) : (
                      accounts.map((acc) => {
                        const isSelected = selectedAccount === acc.id;
                        return (
                          <button
                            key={acc.id}
                            type="button"
                            onClick={() => {
                              setSelectedAccount(acc.id);
                              setIsAccountDropdownOpen(false);
                              setCurrentPage(1);
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] transition ${isSelected
                                ? 'bg-emerald-50 font-bold text-[#007F53]'
                                : 'text-[#1e293b] hover:bg-[#f8fafc]'
                              }`}
                          >
                            <div className="flex items-center gap-2.5 truncate">
                              {renderAccountBadgeIcon(acc.name, acc.id)}
                              <span className="truncate">{acc.name}</span>
                            </div>
                            {isSelected && <span className="text-[#007F53] ml-1 shrink-0">✓</span>}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* 3. Lọc thời gian */}
              <div className="relative w-full" ref={monthDropdownRef}>
                <button
                  type="button"
                  onClick={() => {
                    setIsMonthDropdownOpen((prev) => !prev);
                    setIsCategoryDropdownOpen(false);
                    setIsAccountDropdownOpen(false);
                  }}
                  className={`flex h-10 w-full items-center justify-between rounded-xl border px-3.5 text-[13px] font-semibold transition ${isMonthDropdownOpen || selectedMonth !== 'ALL'
                      ? 'border-[#007F53] bg-[#eef7f2] text-[#007F53]'
                      : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#475569] hover:bg-[#f1f5f9] hover:border-[#94A3B8]'
                    }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <FinanceIcon name="calendar" size={15} className="text-[#007F53] shrink-0" />
                    <span className="truncate">
                      Thời gian: {selectedMonth === 'ALL'
                        ? 'Tất cả'
                        : availableMonths.find((m) => m.key === selectedMonth)?.label || selectedMonth}
                    </span>
                  </div>
                  <FinanceIcon
                    name="chevron-down"
                    size={15}
                    className={`text-[#8a9e93] shrink-0 transition-transform ${isMonthDropdownOpen ? 'rotate-180 text-[#007F53]' : ''}`}
                  />
                </button>

                {/* Menu thả xuống */}
                {isMonthDropdownOpen && (
                  <div className="absolute left-0 top-full mt-1.5 z-40 w-full min-w-[190px] max-h-60 overflow-y-auto rounded-xl border border-[#CBD5E1] dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-xl animate-fadeIn">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMonth('ALL');
                        setIsMonthDropdownOpen(false);
                        setCurrentPage(1);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] transition ${selectedMonth === 'ALL'
                          ? 'bg-emerald-50 font-bold text-[#007F53]'
                          : 'text-[#1e293b] hover:bg-[#f8fafc]'
                        }`}
                    >
                      <span>Tất cả thời gian</span>
                      {selectedMonth === 'ALL' && <span className="text-[#007F53]">✓</span>}
                    </button>

                    <div className="my-1 border-t border-[#E2E8F0]" />

                    {availableMonths.map((m) => {
                      const isSelected = selectedMonth === m.key;
                      return (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => {
                            setSelectedMonth(m.key);
                            setIsMonthDropdownOpen(false);
                            setCurrentPage(1);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] transition ${isSelected
                              ? 'bg-emerald-50 font-bold text-[#007F53]'
                              : 'text-[#1e293b] hover:bg-[#f8fafc]'
                            }`}
                        >
                          <span>{m.label}</span>
                          {isSelected && <span className="text-[#007F53]">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 2 Nút chức năng bên phải */}
            <div className="flex items-center gap-2 shrink-0 self-end lg:self-auto">
              <button
                type="button"
                onClick={() => setIsCategoryModalOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#007F53] px-4 text-[13px] font-semibold text-white shadow-xs hover:bg-[#009663] transition"
              >
                <FinanceIcon name="receipt" size={15} />
                <span>Danh mục thu chi</span>
              </button>

              <button
                type="button"
                disabled={isExporting}
                onClick={handleExportExcel}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#007F53] px-4 text-[13px] font-semibold text-white shadow-xs hover:bg-[#009663] transition disabled:opacity-60"
              >
                <FinanceIcon name={isExporting ? 'refresh' : 'download'} size={15} className={isExporting ? 'animate-spin' : ''} />
                <span>{isExporting ? 'Đang xuất...' : 'Xuất báo cáo'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Transactions Table */}
      <section className="cashflow-table-container">
        {loading ? (
          <div className="flex min-h-[260px] items-center justify-center p-8 text-center text-xs text-[#64748B]">
            <FinanceIcon name="refresh" size={24} className="animate-spin text-[#007F53]" />
            <span className="ml-3 font-semibold text-sm">Đang tải lịch sử thu chi...</span>
          </div>
        ) : transactions.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <div className="grid size-14 place-items-center rounded-2xl bg-[#E6F4EA] text-[#007F53]">
              <FinanceIcon name="receipt" size={28} />
            </div>
            <h3 className="mt-4 text-base font-bold text-[#0F172A]">Không tìm thấy giao dịch nào</h3>
            <p className="mt-1 text-xs text-[#64748B] max-w-sm">
              Bạn chưa có giao dịch nào phù hợp với bộ lọc hiện tại hoặc chưa ghi chép chi tiêu.
            </p>
            <button
              type="button"
              onClick={onAddTransaction}
              className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#007F53] px-4 text-xs font-bold text-white shadow hover:bg-[#09694e]"
            >
              <FinanceIcon name="plus" size={14} />
              Ghi chép giao dịch ngay
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="cashflow-table w-full min-w-[960px] table-fixed text-left">
              <thead className="bg-[#f8fafc] text-[11px] font-bold tracking-wider text-[#64748b] border-b border-[#e2e8f0]">
                <tr>
                  <th className="w-[26%] px-4 py-3.5">GIAO DỊCH &amp; HẠNG MỤC</th>
                  <th className="w-[20%] px-3 py-3.5">TÀI KHOẢN / NGUỒN TIỀN</th>
                  <th className="w-[14%] px-3 py-3.5">THỜI GIAN</th>
                  <th className="w-[18%] px-3 py-3.5 text-center">PHÂN LOẠI</th>
                  <th className="w-[16%] px-4 py-3.5 text-right">SỐ TIỀN</th>
                  <th className="w-[6%] px-2 py-3.5 text-center"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f1f5f9] text-xs">
                {transactions.map((tx) => {
                  const isIncome = tx.transactionType === 'INCOME';
                  const isTransfer = tx.transactionType === 'TRANSFER';
                  const dt = formatTxDateTime(tx.transactionDate, tx.transactionTime);

                  // Colors for icon box
                  const iconBg = isIncome
                    ? (tx.category?.color ? `${tx.category.color}20` : '#dcfce7')
                    : isTransfer
                      ? '#e0f2fe'
                      : '#fee2e2';
                  const iconColor = isIncome
                    ? (tx.category?.color || '#15803d')
                    : isTransfer
                      ? '#0369a1'
                      : '#dc2626';

                  const iconBoxDarkClass = isIncome
                    ? 'dark:bg-emerald-950/70 dark:border-emerald-800/60 dark:text-emerald-400'
                    : isTransfer
                      ? 'dark:bg-sky-950/70 dark:border-sky-800/60 dark:text-sky-400'
                      : 'dark:bg-rose-950/70 dark:border-rose-800/60 dark:text-rose-400';

                  return (
                    <tr
                      key={tx.id}
                      onClick={() => setSelectedTxDetail(tx)}
                      className="transition-colors hover:bg-[#f6faf7] dark:hover:bg-slate-800/60 cursor-pointer group"
                    >
                      {/* 1. GIAO DỊCH & HẠNG MỤC */}
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-3">
                          <span
                            className={`tx-category-icon-box ${isIncome ? 'is-income' : isTransfer ? 'is-transfer' : 'is-expense'} grid size-10 shrink-0 place-items-center rounded-2xl shadow-xs transition-transform group-hover:scale-105 border border-transparent ${iconBoxDarkClass}`}
                            style={{
                              ['--custom-icon-bg' as any]: iconBg,
                              ['--custom-icon-color' as any]: iconColor
                            }}
                          >
                            {tx.category ? (
                              renderCategoryIcon(tx.category.icon, tx.transactionType, 18, tx.category.name)
                            ) : (
                              <FinanceIcon
                                name={isIncome ? 'income' : isTransfer ? 'arrows' : 'expense'}
                                size={18}
                              />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <p className="truncate font-bold text-[#0f172a] dark:text-slate-100 text-[13px] group-hover:text-[#007F53] dark:group-hover:text-emerald-400 transition-colors" title={tx.description || 'Giao dịch'}>
                                {tx.description || (isIncome ? 'Khoản thu' : isTransfer ? 'Chuyển tiền' : 'Khoản chi')}
                              </p>
                              {tx.receiptUrl && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-100/80 dark:bg-emerald-950 text-[10px] font-bold text-[#007F53] dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-800/60 shrink-0" title="Có hóa đơn đính kèm">
                                  {tx.receiptThumbnailUrl ? (
                                    <LazyMediaImage src={tx.receiptThumbnailUrl} alt=""
                                      className="size-6 rounded object-cover" />
                                  ) : <FinanceIcon name="receipt" size={10} />}
                                  <span>Hóa đơn</span>
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[#64748b] dark:text-slate-400 truncate mt-0.5">
                              {tx.category?.name
                                ? (tx.merchant?.name ? `${tx.category.name} • ${tx.merchant.name}` : tx.category.name)
                                : isIncome ? 'Thu nhập' : isTransfer ? 'Chuyển quỹ' : 'Chi tiêu'}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* 2. TÀI KHOẢN / NGUỒN TIỀN: Sát lại cột trước, hiển thị icon thẻ/ví cố định như ảnh mẫu */}
                      <td className="px-3 py-3.5">
                        <div className="flex items-center gap-2.5">
                          {renderAccountBadgeIcon(tx.accountName, tx.accountId)}
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-[#0f172a] dark:text-slate-100 text-[12.5px] truncate" title={tx.accountName}>
                              {tx.accountName}
                            </p>
                            <p className="text-[10.5px] text-[#64748B] dark:text-slate-400 font-medium truncate mt-0.5" title={isTransfer && tx.toAccountName ? `Chuyển sang: ${tx.toAccountName}` : getAccountTypeLabel(tx.accountId)}>
                              {isTransfer && tx.toAccountName
                                ? `→ ${tx.toAccountName}`
                                : getAccountTypeLabel(tx.accountId)}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* 3. THỜI GIAN */}
                      <td className="px-3 py-3.5">
                        <p className="font-bold text-[#0f172a] dark:text-slate-100 text-[12px] leading-tight">{dt.date}</p>
                        {dt.time && (
                          <p className="text-[10.5px] text-[#64748b] dark:text-slate-400 mt-0.5 leading-tight">{dt.time}</p>
                        )}
                      </td>

                      {/* 4. PHÂN LOẠI BADGE: Không bị cắt ngắn, hiển thị rõ ràng */}
                      <td className="px-3 py-3.5 text-center">
                        {isIncome ? (
                          <span className="inline-flex max-w-full items-center justify-center gap-1 rounded-full bg-[#dcfce7] dark:bg-emerald-950/70 px-3 py-1 text-[11px] font-bold text-[#15803d] dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/60 shadow-2xs">
                            <span className="text-[12px] shrink-0">↓</span>
                            <span className="truncate">Thu nhập</span>
                          </span>
                        ) : isTransfer ? (
                          <span className="inline-flex max-w-full items-center justify-center gap-1 rounded-full bg-[#e0f2fe] dark:bg-sky-950/70 px-3 py-1 text-[11px] font-bold text-[#0284c7] dark:text-sky-400 border border-sky-200/60 dark:border-sky-800/60 shadow-2xs">
                            <span className="text-[11px] shrink-0">⇄</span>
                            <span className="truncate">Chuyển ví</span>
                          </span>
                        ) : (
                          <span
                            className="cashflow-expense-badge inline-flex max-w-full items-center justify-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold border shadow-2xs"
                            title={tx.category?.name || 'Chi tiêu'}
                          >
                            <span className="text-[12px] shrink-0">↑</span>
                            <span className="truncate">{tx.category?.name || 'Chi tiêu'}</span>
                          </span>
                        )}
                      </td>

                      {/* 5. SỐ TIỀN */}
                      <td className="px-4 py-3.5 text-right font-bold text-sm">
                        <span
                          className={`text-[14px] font-semibold tracking-normal ${isIncome
                              ? 'text-[#16a34a]'
                              : isTransfer
                                ? 'text-[#0284c7]'
                                : 'text-[#dc2626]'
                            }`}
                        >
                          {isIncome ? '+' : isTransfer ? '' : '-'}{formatVND(tx.amount)}
                        </span>
                        <p className="text-[10px] font-medium text-[#94a3b8] mt-0.5">Hoàn tất</p>
                      </td>

                      {/* 6. HÀNH ĐỘNG: Xem chi tiết & Xóa */}
                      <td className="px-2 py-3.5 text-center" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedTxDetail(tx)}
                            className="grid size-7 place-items-center rounded-lg text-slate-400 hover:bg-emerald-50 hover:text-[#007F53] transition"
                            title="Xem chi tiết giao dịch"
                          >
                            <FinanceIcon name="eye" size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setTransactionToDelete(tx)}
                            className="grid size-7 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition"
                            title="Xóa giao dịch"
                          >
                            <FinanceIcon name="delete" size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Pagination Footer */}
            <footer className="flex flex-col items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#fafcfb] px-5 py-3 text-xs text-[#64748B] sm:flex-row">
              <span>
                Hiển thị <strong className="text-[#0F172A]">{transactions.length}</strong> trong tổng số{' '}
                <strong className="text-[#0F172A]">{totalItems}</strong> giao dịch
              </span>

              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#495b50] hover:bg-[#F1F5F9] disabled:opacity-40"
                  >
                    <FinanceIcon name="chevron-left" size={14} /> Trước
                  </button>
                  <span className="px-2 font-bold text-[#0F172A]">
                    Trang {currentPage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#495b50] hover:bg-[#F1F5F9] disabled:opacity-40"
                  >
                    Sau <FinanceIcon name="chevron-right" size={14} />
                  </button>
                </div>
              )}
            </footer>
          </div>
        )}
      </section>

      {/* 5. Custom Category Management Drawer/Modal */}
      {isCategoryModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-fadeIn"
          onClick={() => setIsCategoryModalOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-3xl bg-white p-6 shadow-2xl border border-[#e2eae4] max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-4">
              <div className="flex items-center gap-3">
                <span className="grid size-11 place-items-center rounded-2xl bg-emerald-50 text-[#007F53] border border-emerald-100 shadow-xs">
                  <FinanceIcon name="receipt" size={20} />
                </span>
                <div>
                  <h2 className="text-base font-bold text-[#0F172A]">Danh mục Thu &amp; Chi</h2>
                  <p className="text-xs text-[#64748B]">Tùy biến và quản lý các danh mục phân loại giao dịch</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCategoryModalOpen(false)}
                className="grid size-8 place-items-center rounded-xl text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition"
              >
                <FinanceIcon name="close" size={18} />
              </button>
            </div>

            {/* Segmented Tabs: Chi tiêu / Thu nhập */}
            <div className="mt-4 grid grid-cols-2 rounded-2xl bg-[#F1F5F9] p-1">
              <button
                type="button"
                onClick={() => setCategoryKindTab('EXPENSE')}
                className={`flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-bold transition ${categoryKindTab === 'EXPENSE'
                    ? 'bg-white text-rose-600 shadow-sm'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
              >
                <span className="size-2 rounded-full bg-rose-500" />
                <span>Khoản chi ({categories.filter((c) => c.kind === 'EXPENSE').length})</span>
              </button>
              <button
                type="button"
                onClick={() => setCategoryKindTab('INCOME')}
                className={`flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-bold transition ${categoryKindTab === 'INCOME'
                    ? 'bg-white text-emerald-700 shadow-sm'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
              >
                <span className="size-2 rounded-full bg-emerald-500" />
                <span>Khoản thu ({categories.filter((c) => c.kind === 'INCOME').length})</span>
              </button>
            </div>

            {/* Create new category form */}
            <form onSubmit={handleCreateCategory} className="mt-4 rounded-2xl bg-[#F8FAFC] p-3.5 border border-[#e5ede7]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-[#0F172A]">
                  Tạo danh mục {categoryKindTab === 'EXPENSE' ? 'chi tiêu' : 'thu nhập'} mới
                </span>
                <span className="text-[10px] text-[#64748B]">
                  {categoryKindTab === 'EXPENSE' ? 'Tự động nhận diện biểu tượng' : 'Tự động nhận diện biểu tượng'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder={
                    categoryKindTab === 'EXPENSE'
                      ? 'Ví dụ: Nuôi thú cưng, Quỹ hiếu hỷ...'
                      : 'Ví dụ: Cổ tức chứng khoán, Thuê nhà...'
                  }
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  className="h-9 flex-1 rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs outline-none focus:border-[#007F53] focus:ring-1 focus:ring-[#007F53] transition"
                />
                <button
                  type="submit"
                  disabled={isCreatingCat}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#007F53] px-4 text-xs font-bold text-white shadow-sm hover:bg-[#009663] disabled:opacity-50 transition"
                >
                  <FinanceIcon name="plus" size={13} />
                  <span>{isCreatingCat ? 'Đang tạo...' : 'Thêm'}</span>
                </button>
              </div>
            </form>

            {/* Category list */}
            <div className="mt-4 flex-1 overflow-y-auto pr-1">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  Danh sách ({filteredCategoriesForTab.length})
                </span>
                <span className="text-[10px] text-[#8fa296]">
                  * Danh mục hệ thống không thể xóa
                </span>
              </div>

              {filteredCategoriesForTab.length === 0 ? (
                <div className="py-8 text-center text-xs text-gray-400">
                  Chưa có danh mục nào trong mục này.
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {filteredCategoriesForTab.map((cat) => (
                    <div
                      key={cat.id}
                      className="group flex items-center justify-between rounded-xl border border-[#e5ece7] bg-white px-3 py-2.5 shadow-2xs hover:border-[#b8cfc1] hover:bg-[#F8FAFC] transition"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="grid size-8 place-items-center rounded-xl shrink-0"
                          style={{
                            backgroundColor: cat.color ? `${cat.color}15` : '#F1F5F9',
                            color: cat.color || (cat.kind === 'INCOME' ? '#10b981' : '#f43f5e'),
                            border: `1px solid ${cat.color ? `${cat.color}35` : '#d9e4dd'}`,
                          }}
                        >
                          {renderCategoryIcon(cat.icon, cat.kind, 16, cat.name)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#0F172A]" title={cat.name}>
                            {cat.name}
                          </p>
                          <span className="text-[9.5px] text-[#86978e]">
                            {cat.isSystem ? 'Hệ thống' : 'Người dùng'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 ml-2">
                        {cat.isSystem ? (
                          <span className="rounded-md bg-[#edf4f0] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#475569]">
                            Mặc định
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDeleteCategory(cat)}
                            className="grid size-6.5 place-items-center rounded-lg text-gray-400 hover:bg-rose-50 hover:text-rose-600 transition"
                            title="Xóa danh mục này"
                          >
                            <FinanceIcon name="delete" size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="mt-4 flex items-center justify-end border-t border-[#E2E8F0] pt-3.5">
              <button
                type="button"
                onClick={() => setIsCategoryModalOpen(false)}
                className="h-9 rounded-xl bg-gray-100 px-5 text-xs font-semibold text-gray-700 hover:bg-gray-200 transition"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. Custom Delete Transaction Modal */}
      {transactionToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm animate-fadeIn"
          onClick={() => !isDeletingTx && setTransactionToDelete(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl border border-gray-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3.5">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-rose-50 text-rose-600 border border-rose-100">
                <FinanceIcon name="delete" size={22} />
              </span>
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">Xóa giao dịch này?</h3>
                <p className="text-xs text-[#64748B] mt-0.5">Số dư tài khoản liên quan sẽ được tự động hoàn lại</p>
              </div>
            </div>

            <div className="mt-4 rounded-xl bg-[#fafbfa] p-3.5 border border-[#E2E8F0]">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#64748B]">Mô tả:</span>
                <span className="font-bold text-[#0F172A] truncate max-w-[180px]">
                  {transactionToDelete.description || 'Giao dịch'}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-xs">
                <span className="text-[#64748B]">Số tiền:</span>
                <span className="font-bold text-rose-600">{formatVND(transactionToDelete.amount)}</span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-xs">
                <span className="text-[#64748B]">Tài khoản:</span>
                <span className="font-semibold text-[#0F172A]">{transactionToDelete.accountName}</span>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isDeletingTx}
                onClick={() => setTransactionToDelete(null)}
                className="h-9 rounded-xl border border-[#CBD5E1] bg-white px-4 text-xs font-semibold text-[#495b50] hover:bg-[#F1F5F9] disabled:opacity-50"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                disabled={isDeletingTx}
                onClick={confirmDeleteTransaction}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-50"
              >
                {isDeletingTx ? (
                  <>
                    <FinanceIcon name="refresh" size={14} className="animate-spin" />
                    <span>Đang xóa...</span>
                  </>
                ) : (
                  <>
                    <FinanceIcon name="delete" size={14} />
                    <span>Xác nhận xóa</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 7. Custom Transaction Detail Modal (Xem & Chỉnh sửa chi tiết giao dịch - Hỗ trợ 2 cột khi có hóa đơn) */}
      {selectedTxDetail && (() => {
        const needsReceiptUpload = selectedTxDetail.receiptImageStatus === 'UNVERIFIED'
          || selectedTxDetail.receiptImageStatus === 'MISSING';
        const editCategories = categories.filter((c) => c.kind === selectedTxDetail.transactionType);
        const renderDetailOrEditBody = (isTwoCol: boolean) => (
          <>
            {/* Số tiền nổi bật */}
            <div className={`${isTwoCol ? 'my-3 p-3' : 'my-5 p-4'} rounded-2xl bg-[#F8FAFC] dark:bg-[#111827] border border-[#e5eee8] dark:border-white/10 text-center shrink-0`}>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">Số tiền giao dịch</span>
              {isEditingTx ? (
                <div className="mt-2 flex items-center justify-center">
                  <input
                    type="text"
                    value={editAmount ? Number(editAmount.replace(/\D/g, '') || 0).toLocaleString('vi-VN') : ''}
                    onChange={(e) => setEditAmount(e.target.value.replace(/\D/g, ''))}
                    placeholder="Nhập số tiền..."
                    className="w-56 text-center text-2xl font-bold rounded-xl border border-emerald-500 bg-white dark:bg-[#111827] px-3 py-1.5 text-[#0F172A] dark:text-white focus:outline-none"
                  />
                </div>
              ) : (
                <div
                  className={`mt-1 ${isTwoCol ? 'text-2xl sm:text-3xl' : 'text-3xl'} font-bold tracking-normal ${
                    selectedTxDetail.transactionType === 'INCOME'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : selectedTxDetail.transactionType === 'TRANSFER'
                        ? 'text-sky-600 dark:text-sky-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {selectedTxDetail.transactionType === 'INCOME' ? '+' : selectedTxDetail.transactionType === 'TRANSFER' ? '' : '-'}
                  {formatVND(selectedTxDetail.amount)}
                </div>
              )}
              <div className="mt-2 flex items-center justify-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold bg-white dark:bg-[#111827] border border-[#dce6e0] dark:border-white/10 text-[#0F172A] dark:text-slate-200">
                  {selectedTxDetail.transactionType === 'INCOME'
                    ? 'Thu nhập'
                    : selectedTxDetail.transactionType === 'TRANSFER'
                      ? 'Chuyển ví'
                      : 'Chi tiêu'}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/70 dark:bg-emerald-950/80 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/60">
                  ✓ Đã ghi sổ
                </span>
              </div>
            </div>

            {isEditingTx ? (
              <div className="flex flex-col gap-3 text-xs flex-1">
                <div>
                  <label className="block text-[11px] font-bold text-[#64748B] dark:text-slate-400 mb-1">Mô tả / Nội dung giao dịch</label>
                  <input
                    type="text"
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="w-full h-9 rounded-xl border border-[#dce6e0] dark:border-white/15 bg-white dark:bg-[#111827] px-3 text-xs font-semibold text-[#0F172A] dark:text-white"
                  />
                </div>

                {selectedTxDetail.transactionType !== 'TRANSFER' && (
                  <div>
                    <label className="block text-[11px] font-bold text-[#64748B] dark:text-slate-400 mb-1">Hạng mục</label>
                    <select
                      value={editCategoryId}
                      onChange={(e) => setEditCategoryId(e.target.value)}
                      className="w-full h-9 rounded-xl border border-[#dce6e0] dark:border-white/15 bg-white dark:bg-[#111827] px-3 text-xs font-semibold text-[#0F172A] dark:text-white"
                    >
                      {editCategories.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-[#64748B] dark:text-slate-400 mb-1">Tài khoản / Ví</label>
                  {isChildAccount ? (
                    <div className="w-full h-9 rounded-xl border border-[#dce6e0] dark:border-white/15 bg-[#F1F5F9] dark:bg-slate-800/80 px-3 flex items-center text-xs font-bold text-[#007F53] dark:text-emerald-400">
                      {accounts[0]?.name || 'Ví của bé'}
                    </div>
                  ) : (
                    <select
                      value={editAccountId}
                      onChange={(e) => setEditAccountId(e.target.value)}
                      className="w-full h-9 rounded-xl border border-[#dce6e0] dark:border-white/15 bg-white dark:bg-[#111827] px-3 text-xs font-semibold text-[#0F172A] dark:text-white"
                    >
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>{acc.name} ({formatVND(acc.balance)})</option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-[#64748B] dark:text-slate-400 mb-1">Giờ</label>
                    <input
                      type="time"
                      value={editTime}
                      onChange={(e) => setEditTime(e.target.value)}
                      className="w-full h-9 rounded-xl border border-[#dce6e0] dark:border-white/15 bg-white dark:bg-[#111827] px-3 text-xs font-semibold text-[#0F172A] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#64748B] dark:text-slate-400 mb-1">Ngày</label>
                    <DatePicker
                      value={editDate}
                      onChange={(newVal) => setEditDate(newVal)}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#64748B] dark:text-slate-400 mb-1">Ghi chú bổ sung</label>
                  <textarea
                    rows={2}
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    placeholder="Ghi chú thêm (không bắt buộc)..."
                    className="w-full rounded-xl border border-[#dce6e0] dark:border-white/15 bg-white dark:bg-[#111827] p-2.5 text-xs font-medium text-[#0F172A] dark:text-white"
                  />
                </div>
              </div>
            ) : (
              /* Bảng thông tin chi tiết */
              <div className="divide-y divide-[#E2E8F0] dark:divide-white/10 text-xs flex-1">
                {/* Mô tả / Tiêu đề */}
                <div className="py-2.5 flex items-center justify-between">
                  <span className="text-[#64748B] dark:text-slate-400 font-medium">Mô tả / Đối tác:</span>
                  <span className="font-bold text-[#0F172A] dark:text-white text-right max-w-[260px] break-words">
                    {selectedTxDetail.description || 'Giao dịch thông thường'}
                  </span>
                </div>

                {/* Hạng mục */}
                <div className="py-2.5 flex items-center justify-between">
                  <span className="text-[#64748B] dark:text-slate-400 font-medium">Hạng mục:</span>
                  <span className="font-semibold text-[#0F172A] dark:text-white flex items-center gap-1.5">
                    {selectedTxDetail.category ? (
                      <>
                        <span className="size-2 rounded-full" style={{ backgroundColor: selectedTxDetail.category.color || '#007F53' }} />
                        <span>{selectedTxDetail.category.name}</span>
                      </>
                    ) : (
                      <span>Chung / Không phân loại</span>
                    )}
                  </span>
                </div>

                {/* Tài khoản nguồn */}
                <div className="py-2.5 flex items-center justify-between">
                  <span className="text-[#64748B] dark:text-slate-400 font-medium">Tài khoản / Ví trích tiền:</span>
                  <div className="text-right">
                    <p className="font-bold text-[#0F172A] dark:text-white">{selectedTxDetail.accountName}</p>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400 font-medium">{getAccountTypeLabel(selectedTxDetail.accountId)}</p>
                  </div>
                </div>

                {/* Tài khoản đích nếu là Chuyển ví */}
                {selectedTxDetail.transactionType === 'TRANSFER' && selectedTxDetail.toAccountName && (
                  <div className="py-2.5 flex items-center justify-between bg-sky-50/50 dark:bg-sky-950/40 px-2 rounded-lg">
                    <span className="text-sky-800 dark:text-sky-300 font-medium">Tài khoản đích nhận:</span>
                    <div className="text-right">
                      <p className="font-bold text-sky-900 dark:text-sky-200">{selectedTxDetail.toAccountName}</p>
                      <p className="text-[11px] text-sky-700 dark:text-sky-400">{getAccountTypeLabel(selectedTxDetail.toAccountId)}</p>
                    </div>
                  </div>
                )}

                {/* Số dư ví trước & sau giao dịch */}
                {(isChildAccount || selectedTxDetail.balanceBefore != null || selectedTxDetail.balanceAfter != null) && (
                  <div className="py-2.5 grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-[#E2E8F0] dark:border-white/10 bg-[#F8FAFC] dark:bg-[#111827] px-3 py-2">
                      <span className="block text-[10.5px] font-semibold text-[#64748B] dark:text-slate-400">
                        Số dư trước giao dịch
                      </span>
                      <span className="mt-0.5 block text-xs font-bold text-[#0F172A] dark:text-white tabular-nums">
                        {selectedTxDetail.balanceBefore != null ? formatVND(selectedTxDetail.balanceBefore) : '—'}
                      </span>
                    </div>
                    <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 px-3 py-2">
                      <span className="block text-[10.5px] font-semibold text-[#007F53] dark:text-emerald-400">
                        Số dư sau giao dịch
                      </span>
                      <span className="mt-0.5 block text-xs font-bold text-[#007F53] dark:text-emerald-300 tabular-nums">
                        {selectedTxDetail.balanceAfter != null ? formatVND(selectedTxDetail.balanceAfter) : '—'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Thời gian giao dịch */}
                <div className="py-2.5 flex items-center justify-between">
                  <span className="text-[#64748B] dark:text-slate-400 font-medium">Thời gian thực hiện:</span>
                  <span className="font-bold text-[#0F172A] dark:text-white">
                    {selectedTxDetail.transactionTime ? `${selectedTxDetail.transactionTime.slice(0, 5)} • ` : ''}
                    {formatTxDateTime(selectedTxDetail.transactionDate, selectedTxDetail.transactionTime).date}
                  </span>
                </div>

                {/* Ghi chú nếu có */}
                {selectedTxDetail.note && (
                  <div className="py-2.5 flex flex-col gap-1">
                    <span className="text-[#64748B] dark:text-slate-400 font-medium">Ghi chú bổ sung:</span>
                    <p className="p-2.5 rounded-xl bg-[#fafafa] dark:bg-[#1F2937] border border-[#f0f0f0] dark:border-white/10 text-[#334155] dark:text-slate-200 whitespace-pre-wrap">
                      {selectedTxDetail.note}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Nút tác vụ dưới cùng */}
            <div className={`${isTwoCol ? 'mt-3 pt-3' : 'mt-5 pt-4'} flex items-center justify-between border-t border-[#E2E8F0] dark:border-white/10 shrink-0`}>
              {isEditingTx ? (
                <div className="flex w-full items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsEditingTx(false)}
                    disabled={isSavingEdit}
                    className="h-10 rounded-xl px-5 text-xs font-bold text-gray-700 dark:text-slate-300 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 transition cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEditTx}
                    disabled={isSavingEdit}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#007F53] hover:bg-[#005238] px-6 text-xs font-bold text-white transition shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    <FinanceIcon name="check" size={15} />
                    <span>{isSavingEdit ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
                  </button>
                </div>
              ) : (
                <div className={`grid ${isChildAccount ? 'grid-cols-2' : 'grid-cols-3'} w-full gap-2.5`}>
                  <button
                    type="button"
                    onClick={() => {
                      const tx = selectedTxDetail;
                      setIsEditingTx(false);
                      setSelectedTxDetail(null);
                      setTransactionToDelete(tx);
                    }}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50/80 dark:bg-rose-950/50 border border-rose-200/70 dark:border-rose-900/50 hover:bg-rose-100/80 transition cursor-pointer shadow-xs"
                  >
                    <FinanceIcon name="delete" size={14} color="#e11d48" />
                    <span>Xóa giao dịch</span>
                  </button>
                  {!isChildAccount && (
                    <button
                      type="button"
                      onClick={() => handleStartEditTx(selectedTxDetail)}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800/60 hover:bg-emerald-100/80 transition cursor-pointer shadow-xs"
                    >
                      <FinanceIcon name="edit" size={14} color="#059669" />
                      <span>Sửa giao dịch</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditingTx(false);
                      setSelectedTxDetail(null);
                    }}
                    className="inline-flex h-10 items-center justify-center rounded-xl bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 text-xs font-bold text-gray-700 dark:text-gray-200 transition cursor-pointer border border-transparent"
                  >
                    Đóng
                  </button>
                </div>
              )}
            </div>
          </>
        );

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-4 backdrop-blur-md animate-fadeIn"
            onClick={() => {
              setIsEditingTx(false);
              setSelectedTxDetail(null);
            }}
          >
            <div
              className={`w-full ${selectedTxDetail.receiptUrl ? 'max-w-4xl lg:max-w-5xl' : 'max-w-lg'
                } rounded-3xl bg-white dark:bg-[#111827] shadow-2xl border border-[#e2eae4] dark:border-white/10 max-h-[92vh] flex flex-col overflow-hidden transition-all`}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Body: 2 Columns if receiptUrl exists, 1 Column if not */}
              {selectedTxDetail.receiptUrl ? (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-6 min-h-0 flex-1 overflow-hidden p-4 sm:p-6">
                  {/* CỘT TRÁI: ẢNH HÓA ĐƠN GỐC TO RÕ (Tương tự OCR Scanner) */}
                  <div className="md:col-span-6 lg:col-span-6 flex flex-col min-h-0 rounded-2xl border border-[#d8e3dc] dark:border-white/10 bg-[#F8FAFC] dark:bg-[#0B0F19] overflow-hidden">
                    {/* Thanh công cụ xem ảnh */}
                    <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#E2E8F0] dark:border-white/10 bg-white dark:bg-[#111827] shrink-0">
                      <div className="flex items-center gap-2">
                        <span className="grid size-6 place-items-center rounded-lg bg-emerald-100/80 dark:bg-emerald-950 text-[#007F53] dark:text-emerald-300">
                          <FinanceIcon name="receipt" size={13} />
                        </span>
                        <span className="text-xs font-bold text-gray-800 dark:text-white uppercase tracking-wider">
                          Hóa đơn đính kèm
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setViewingReceiptImage(selectedTxDetail.receiptUrl!)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold text-[#007F53] dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition cursor-pointer border border-emerald-200/60 dark:border-emerald-800/60"
                        title="Xem ảnh phóng to toàn màn hình"
                      >
                        <FinanceIcon name="eye" size={13} />
                        <span>Phóng to</span>
                      </button>
                    </div>

                    {/* Vùng hiển thị ảnh lớn */}
                    <div
                      className="relative flex-1 p-4 bg-slate-100/80 dark:bg-slate-900/70 flex items-center justify-center min-h-[320px] md:min-h-[420px] max-h-[66vh] overflow-hidden cursor-pointer group select-none"
                      onClick={() => setViewingReceiptImage(selectedTxDetail.receiptUrl!)}
                      title="Bấm để xem ảnh kích thước đầy đủ"
                    >
                      <img
                        src={selectedTxDetail.receiptUrl}
                        alt="Hóa đơn giao dịch"
                        className="max-h-[62vh] w-full object-contain rounded-xl shadow-sm transition-transform duration-200 group-hover:scale-[1.015]"
                      />
                      <div className="absolute inset-0 m-3 rounded-xl bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-bold gap-2 backdrop-blur-xs">
                        <FinanceIcon name="eye" size={16} />
                        <span>Bấm để phóng to toàn màn hình</span>
                      </div>
                    </div>
                  </div>

                  {/* CỘT PHẢI: CHI TIẾT THÔNG TIN GIAO DỊCH */}
                  <div className="md:col-span-6 lg:col-span-6 flex flex-col min-h-0 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {/* Header */}
                    <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-white/10 pb-3.5 shrink-0">
                      <div className="flex items-center gap-3">
                        <span
                          className="grid size-11 shrink-0 place-items-center rounded-2xl shadow-xs"
                          style={{
                            backgroundColor: selectedTxDetail.category?.color
                              ? `${selectedTxDetail.category.color}20`
                              : selectedTxDetail.transactionType === 'INCOME'
                                ? '#dcfce7'
                                : selectedTxDetail.transactionType === 'TRANSFER'
                                  ? '#e0f2fe'
                                  : '#fee2e2',
                            color: selectedTxDetail.category?.color
                              ? selectedTxDetail.category.color
                              : selectedTxDetail.transactionType === 'INCOME'
                                ? '#15803d'
                                : selectedTxDetail.transactionType === 'TRANSFER'
                                  ? '#0369a1'
                                  : '#dc2626'
                          }}
                        >
                          {selectedTxDetail.category ? (
                            renderCategoryIcon(selectedTxDetail.category.icon, selectedTxDetail.transactionType, 20, selectedTxDetail.category.name)
                          ) : (
                            <FinanceIcon
                              name={selectedTxDetail.transactionType === 'INCOME' ? 'income' : selectedTxDetail.transactionType === 'TRANSFER' ? 'arrows' : 'expense'}
                              size={20}
                            />
                          )}
                        </span>
                        <div>
                          <h3 className="text-base font-bold text-[#0F172A] dark:text-white leading-tight">
                            {isEditingTx ? 'Chỉnh sửa giao dịch' : 'Chi tiết giao dịch'}
                          </h3>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingTx(false);
                          setSelectedTxDetail(null);
                        }}
                        className="grid size-8 place-items-center rounded-xl text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition cursor-pointer"
                        title="Đóng"
                      >
                        <FinanceIcon name="close" size={15} />
                      </button>
                    </div>

                    {renderDetailOrEditBody(true)}
                  </div>
                </div>
              ) : (
                /* DẠNG 1 CỘT GỌN GÀNG KHI KHÔNG CÓ HÓA ĐƠN ĐÍNH KÈM */
                <div className="flex flex-col min-h-0">
                  {/* Header */}
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-white/10 p-5 sm:p-6 pb-4 shrink-0">
                    <div className="flex items-center gap-3">
                      <span
                        className="grid size-12 shrink-0 place-items-center rounded-2xl shadow-xs"
                        style={{
                          backgroundColor: selectedTxDetail.category?.color
                            ? `${selectedTxDetail.category.color}20`
                            : selectedTxDetail.transactionType === 'INCOME'
                              ? '#dcfce7'
                              : selectedTxDetail.transactionType === 'TRANSFER'
                                ? '#e0f2fe'
                                : '#fee2e2',
                          color: selectedTxDetail.category?.color
                            ? selectedTxDetail.category.color
                            : selectedTxDetail.transactionType === 'INCOME'
                              ? '#15803d'
                              : selectedTxDetail.transactionType === 'TRANSFER'
                                ? '#0369a1'
                                : '#dc2626'
                        }}
                      >
                        {selectedTxDetail.category ? (
                          renderCategoryIcon(selectedTxDetail.category.icon, selectedTxDetail.transactionType, 22, selectedTxDetail.category.name)
                        ) : (
                          <FinanceIcon
                            name={selectedTxDetail.transactionType === 'INCOME' ? 'income' : selectedTxDetail.transactionType === 'TRANSFER' ? 'arrows' : 'expense'}
                            size={22}
                          />
                        )}
                      </span>
                      <div>
                        <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                          {isEditingTx ? 'Chỉnh sửa giao dịch' : 'Chi tiết giao dịch'}
                        </h3>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingTx(false);
                        setSelectedTxDetail(null);
                      }}
                      className="grid size-8 place-items-center rounded-xl text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition cursor-pointer"
                    >
                      <FinanceIcon name="close" size={15} />
                    </button>
                  </div>

                  <div className="overflow-y-auto px-5 sm:px-6 pb-5 sm:pb-6">
                    {needsReceiptUpload && !isEditingTx && (
                      <div className="mb-4 space-y-2 text-sm text-slate-700 dark:text-slate-200">
                        <p>{selectedTxDetail.receiptImageStatus === 'UNVERIFIED'
                          ? 'Ảnh đính kèm chưa được xác minh.'
                          : 'Không tìm thấy tệp ảnh đính kèm.'}</p>
                        <label className="block font-medium">
                          {receiptUploadPending ? 'Đang tải ảnh lên…' : 'Tải lại ảnh đính kèm'}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            disabled={receiptUploadPending}
                            className="mt-1 block max-w-full text-sm"
                            onChange={async (event) => {
                              const file = event.currentTarget.files?.[0];
                              event.currentTarget.value = '';
                              if (!file || receiptUploadPending) return;
                              const id = selectedTxDetail.id;
                              setReceiptUploadPending(true);
                              setReceiptUploadError('');
                              try {
                                const result = await transactionApi.uploadAttachment(id, file);
                                setSelectedTxDetail(current => current?.id === id ? { ...current, ...result } : current);
                                await loadTransactions();
                              } catch {
                                setReceiptUploadError('Không tải được ảnh. Vui lòng thử lại.');
                              } finally {
                                setReceiptUploadPending(false);
                              }
                            }}
                          />
                        </label>
                        {receiptUploadError && <p role="alert">{receiptUploadError}</p>}
                      </div>
                    )}
                    {renderDetailOrEditBody(false)}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}
      {/* Fullscreen Lightbox Modal for Receipt Image */}
      {viewingReceiptImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-md cursor-zoom-out animate-fadeIn"
          onClick={() => setViewingReceiptImage(null)}
        >
          <div
            className="fixed top-4 right-4 z-50 flex items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setViewingReceiptImage(null)}
              className="size-9 rounded-full bg-white/20 hover:bg-white/35 text-white grid place-items-center transition backdrop-blur-sm cursor-pointer shadow-lg"
              title="Đóng"
            >
              <FinanceIcon name="close" size={16} />
            </button>
          </div>
          <img
            src={viewingReceiptImage}
            alt="Hóa đơn phóng to"
            className="max-h-[90vh] max-w-[95vw] rounded-xl object-contain shadow-2xl cursor-default"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </main>
  );
}
