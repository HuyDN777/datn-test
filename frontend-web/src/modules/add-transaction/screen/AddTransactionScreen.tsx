import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { FinanceIcon, resolveCategoryIconName, getCategoryCanonicalKey } from '../../core/components/FinanceIcon'
import {
  transactionApi,
  type TransactionType,
  type CategoryItem,
  type TransactionItem
} from '../../cash-flow-management/api/transactionApi'
import { accountApi, type AccountItem } from '../../account-management/api/accountApi'
import { findBankOrWalletPreset } from '../../account-management/constants/banksData'
import { formatDate } from '../../core/utils/dateUtils'
import { DatePicker } from '../../core/components/DatePicker'
import { groupApi, type GroupFundResponse, type GroupMemberResponse, type GroupResponse, type ChildWalletResponse } from '../../group/api/groupApi'
import { getStoredUser } from '../../auth/api/authApi'

type Props = {
  onCancel: () => void;
  onNotify: (message: string) => void;
  onOpenInvoiceScanner: () => void;
  onCreateWallet?: () => void;
}

const presets = [
  { label: '+5k', value: 5_000 },
  { label: '+10k', value: 10_000 },
  { label: '+20k', value: 20_000 },
  { label: '+50k', value: 50_000 },
  { label: '+100k', value: 100_000 },
  { label: '+200k', value: 200_000 },
  { label: '+500k', value: 500_000 },
]

// Kid Income Categories
const KID_INCOME_CATEGORIES: (CategoryItem & { systemCodes: string[] })[] = [
  { id: 'kid_gift', systemCodes: ['GIFT_SYS'], name: 'Người thân cho / Quà tặng', icon: 'gift', color: '#ec4899', kind: 'INCOME' },
  { id: 'kid_lixi', systemCodes: ['GIFT_SYS'], name: 'Tiền lì xì Tết', icon: 'coins', color: '#ef4444', kind: 'INCOME' },
  { id: 'kid_award', systemCodes: ['BONUS', 'BONUS_SYS'], name: 'Thưởng học tập & thành tích', icon: 'spark', color: '#f59e0b', kind: 'INCOME' },
  { id: 'kid_other', systemCodes: ['OTHER_INCOME', 'OTHER_INCOME_SYS'], name: 'Thu nhập khác của bé', icon: 'wallet', color: '#10b981', kind: 'INCOME' },
]

export function AddTransactionScreen({ onCancel, onNotify, onOpenInvoiceScanner, onCreateWallet }: Props) {
  const currentUser = getStoredUser()
  const isChildAccount = Boolean(currentUser?.childAccount && currentUser.childWalletId && currentUser.childWalletGroupId)
  // Types
  const [type, setType] = useState<TransactionType>('EXPENSE')

  // Real database states
  const [categories, setCategories] = useState<CategoryItem[]>([])
  const [accounts, setAccounts] = useState<AccountItem[]>([])
  const [groups, setGroups] = useState<GroupResponse[]>([])
  const [groupFunds, setGroupFunds] = useState<Record<string, GroupFundResponse>>({})
  const [childWallet, setChildWallet] = useState<ChildWalletResponse | null>(null)
  const [selectedGroupFundId, setSelectedGroupFundId] = useState<string>('')
  const [selectedGroupMembers, setSelectedGroupMembers] = useState<GroupMemberResponse[]>([])
  const [recentTransactions, setRecentTransactions] = useState<TransactionItem[]>([])
  const [loadingMetadata, setLoadingMetadata] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  // Custom Dropdown Open States
  const [isCategoryPickerOpen, setIsCategoryPickerOpen] = useState(false)
  const [isAccountPickerOpen, setIsAccountPickerOpen] = useState(false)
  const [isToAccountPickerOpen, setIsToAccountPickerOpen] = useState(false)
  const categoryPickerRef = useRef<HTMLDivElement>(null)
  const accountPickerRef = useRef<HTMLDivElement>(null)
  const toAccountPickerRef = useRef<HTMLDivElement>(null)

  // Form Fields
  const [amount, setAmount] = useState<string>('')
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('')
  const [selectedAccountId, setSelectedAccountId] = useState<string>('')
  const [toAccountId, setToAccountId] = useState<string>('') // for TRANSFER
  const [date, setDate] = useState<string>(() => new Date().toISOString().split('T')[0])
  const [time, setTime] = useState<string>(() => {
    const now = new Date()
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  })
  const [isCustomDateTime, setIsCustomDateTime] = useState<boolean>(false)
  const [description, setDescription] = useState<string>('')
  const [recurring, setRecurring] = useState<boolean>(false)
  const [fileName, setFileName] = useState<string>('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [pendingReceipt, setPendingReceipt] = useState<{ transactionId: string; file: File } | null>(null)
  const [error, setError] = useState<string>('')

  const fileRef = useRef<HTMLInputElement>(null)
  const numericAmount = Number(amount) || 0

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (categoryPickerRef.current && !categoryPickerRef.current.contains(e.target as Node)) {
        setIsCategoryPickerOpen(false)
      }
      if (accountPickerRef.current && !accountPickerRef.current.contains(e.target as Node)) {
        setIsAccountPickerOpen(false)
      }
      if (toAccountPickerRef.current && !toAccountPickerRef.current.contains(e.target as Node)) {
        setIsToAccountPickerOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Fetch real categories, accounts and recent transactions
  const loadData = async () => {
    try {
      setLoadingMetadata(true)
      const [catsRes, accsRes, txsRes, groupsRes, childWalletRes] = await Promise.all([
        transactionApi.getCategories().catch(() => []),
        accountApi.getAccounts().catch(() => []),
        transactionApi.getTransactions({ pageSize: 5 }).catch(() => ({ transactions: [] })),
        groupApi.getGroups().catch(() => []),
        isChildAccount
          ? groupApi.getChildWallet(currentUser!.childWalletGroupId!, currentUser!.childWalletId!).catch(() => null)
          : Promise.resolve(null),
      ])

      setCategories(catsRes)
      setChildWallet(childWalletRes)
      const usableAccounts = childWalletRes ? [{
        id: childWalletRes.id,
        name: `Ví của ${childWalletRes.childName}`,
        balance: childWalletRes.balance,
        currencyCode: childWalletRes.currency || 'VND',
        accountType: 'CASH',
        isActive: true,
        description: 'Ví do bố mẹ tạo và quản lý',
      } as AccountItem] : accsRes
      setAccounts(usableAccounts)
      setGroups(groupsRes)
      const funds = await Promise.all(groupsRes.map(async (group) => [group.id, await groupApi.getFund(group.id).catch(() => null)] as const))
      setGroupFunds(Object.fromEntries(funds.filter((entry): entry is readonly [string, GroupFundResponse] => entry[1] !== null)))
      if (isChildAccount && childWalletRes) {
        const ledger = await groupApi.getSpendRequests(currentUser!.childWalletGroupId!, childWalletRes.id)
        setRecentTransactions(ledger.filter((item) => item.status === 'APPROVED').map((item) => {
          const isDeposit = item.description?.startsWith('[INCOME_DEPOSIT] ');
          const isChoreReward = item.description?.startsWith('[INCOME_CHORE] ');
          const isGiftIncome = item.description?.startsWith('[INCOME_GIFT] ');
          const isMoneyReq = item.description?.startsWith('[MONEY_REQUEST] ');
          const income = isDeposit || isChoreReward || isGiftIncome || isMoneyReq;

          let displayDesc = item.description || 'Giao dịch';
          if (isDeposit) {
            displayDesc = `Bố/mẹ nạp ví: ${item.description.replace('[INCOME_DEPOSIT] ', '')}`;
          } else if (isChoreReward) {
            displayDesc = `Thưởng nhiệm vụ: ${item.description.replace('[INCOME_CHORE] ', '')}`;
          } else if (isGiftIncome) {
            displayDesc = item.description.replace('[INCOME_GIFT] ', '');
          } else if (isMoneyReq) {
            displayDesc = `Bố/mẹ cấp tiền: ${item.description.replace('[MONEY_REQUEST] ', '')}`;
          }

          const categoryItem = income
            ? (item.category && item.category.name !== 'Lương'
                ? item.category
                : { id: 'family_sys', name: 'Gia đình & Con cái', icon: 'users', color: '#10b981' })
            : item.category;

          return {
            id: item.id,
            transactionType: income ? 'INCOME' : 'EXPENSE',
            accountId: childWalletRes.id,
            accountName: `Ví của ${childWalletRes.childName}`,
            amount: item.amount,
            currencyCode: childWalletRes.currency,
            description: displayDesc,
            transactionDate: item.createdAt?.slice(0, 10) || new Date().toISOString().slice(0, 10),
            createdAt: item.createdAt,
            category: categoryItem,
          } as TransactionItem;
        }))
      } else if (txsRes?.transactions) {
        setRecentTransactions(txsRes.transactions)
      }

      // Default selections
      if (usableAccounts.length > 0) {
        setSelectedAccountId(usableAccounts[0].id)
        if (usableAccounts.length > 1) {
          setToAccountId(usableAccounts[1].id)
        }
      }
    } catch {
      onNotify('Không thể nạp dữ liệu danh mục & tài khoản từ máy chủ')
    } finally {
      setLoadingMetadata(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  useEffect(() => {
    // Tài khoản trẻ em có thể ghi cả Tiền chi (EXPENSE) lẫn Tiền thu (INCOME), mặc định bắt đầu bằng Tiền chi
    if (isChildAccount && type === 'TRANSFER') {
      setType('EXPENSE')
    }
  }, [isChildAccount])

  useEffect(() => {
    if (type !== 'TRANSFER' || accounts.length === 0) return
    if (selectedGroupFundId) {
      setSelectedGroupFundId('')
    }
    const effectiveSourceId = selectedAccountId && accounts.some((a) => a.id === selectedAccountId)
      ? selectedAccountId
      : accounts[0].id
    if (effectiveSourceId !== selectedAccountId) {
      setSelectedAccountId(effectiveSourceId)
    }
    if (accounts.length > 1 && (!toAccountId || toAccountId === effectiveSourceId)) {
      const nextTo = accounts.find((a) => a.id !== effectiveSourceId)
      if (nextTo) setToAccountId(nextTo.id)
    }
  }, [type, accounts, selectedAccountId, toAccountId, selectedGroupFundId])

  useEffect(() => {
    if (!selectedGroupFundId) {
      setSelectedGroupMembers([])
      return
    }
    groupApi.getMembers(selectedGroupFundId).then(setSelectedGroupMembers).catch(() => setSelectedGroupMembers([]))
  }, [selectedGroupFundId])

  // Deduplicate categories by normalized canonical key & kind to prevent duplicate seeded data (e.g. Di chuyển / Đi lại)
  const uniqueCategories = categories.filter((cat, index, self) => {
    const key = getCategoryCanonicalKey(cat.kind, cat.name)
    return index === self.findIndex((c) => getCategoryCanonicalKey(c.kind, c.name) === key)
  })

  // Categories available for current mode & role
  const availableCategories = isChildAccount && type === 'INCOME'
    ? KID_INCOME_CATEGORIES
    : uniqueCategories

  // Auto pick default category based on transaction type
  useEffect(() => {
    if (type === 'TRANSFER') {
      setSelectedCategoryId('')
      return
    }
    const filtered = availableCategories.filter((c) => c.kind === type)
    if (filtered.length > 0) {
      const exists = filtered.some((c) => c.id === selectedCategoryId)
      if (!exists) {
        setSelectedCategoryId(filtered[0].id)
      }
    } else {
      setSelectedCategoryId('')
    }
  }, [type, availableCategories, selectedCategoryId])

  const filteredCategories = availableCategories.filter((c) => c.kind === type)
  const selectedAccountObj = accounts.find((a) => a.id === selectedAccountId)
  const selectedGroupFund = groups.find((group) => group.id === selectedGroupFundId)
  const selectedGroupFundBalance = selectedGroupFundId ? (groupFunds[selectedGroupFundId]?.balance || 0) : 0
  const toAccountObj = accounts.find((a) => a.id === toAccountId)
  const selectedCategoryObj = (isChildAccount && type === 'INCOME' ? KID_INCOME_CATEGORIES : uniqueCategories).find((c) => c.id === selectedCategoryId)

  const formatAmount = (val: number) => new Intl.NumberFormat('vi-VN').format(val)

  const renderCategoryIcon = (iconName?: string, fallbackKind?: string, size = 16, categoryName?: string, color?: string) => {
    const resolved = resolveCategoryIconName(iconName, fallbackKind, categoryName)
    return <FinanceIcon name={resolved} size={size} color={color} />
  }

  const renderAccountLogo = (
    acc?: AccountItem | null,
    sizeClass = 'size-8',
    fallbackIcon: 'wallet' | 'arrows' = 'wallet',
    fallbackSize = 16,
    fallbackClass = 'bg-emerald-50 text-[#007F53] border border-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800/40',
  ) => {
    const preset = acc ? findBankOrWalletPreset(acc.bank?.id || acc.name) : undefined
    if (preset?.logoUrl) {
      return (
        <span className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-lg !bg-white dark:!bg-white p-0.5 border border-gray-200 dark:border-white/20 overflow-hidden shadow-xs`}>
          <img src={preset.logoUrl} alt={preset.shortName} className="size-full object-contain scale-110" />
        </span>
      )
    }
    return (
      <span className={`grid ${sizeClass} shrink-0 place-items-center rounded-lg ${fallbackClass}`}>
        <FinanceIcon name={fallbackIcon} size={fallbackSize} />
      </span>
    )
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (file.size > 15 * 1024 * 1024) {
      setError('Tệp đính kèm cần nhỏ hơn 15 MB.')
      event.target.value = ''
      setSelectedFile(null)
      setFileName('')
      return
    }
    setError('')
    setSelectedFile(file)
    setFileName(file.name)
    onNotify(`Đã chọn hóa đơn: ${file.name}`)
  }

  const handleSaveTransaction = async (continueAdding = false) => {
    if (submitting) return
    if (pendingReceipt) {
      setSubmitting(true)
      setError('')
      try {
        await transactionApi.uploadAttachment(pendingReceipt.transactionId, pendingReceipt.file)
        onNotify('Đã tải ảnh đính kèm cho giao dịch.')
        onCancel()
      } catch (uploadError) {
        setError(uploadError instanceof Error ? uploadError.message : 'Không tải được ảnh đính kèm.')
      } finally {
        setSubmitting(false)
      }
      return
    }
    if (numericAmount <= 0) {
      setError('Vui lòng nhập số tiền lớn hơn 0.')
      return
    }
    if (!selectedAccountId && !selectedGroupFundId) {
      setError('Vui lòng chọn tài khoản thanh toán.')
      return
    }
    if (isChildAccount && type === 'TRANSFER') {
      setError('Ví trẻ em không hỗ trợ tính năng chuyển ví.')
      return
    }
    if (selectedGroupFundId && type !== 'EXPENSE') {
      setError('Quỹ nhóm chỉ dùng để ghi khoản chi chung.')
      return
    }
    if (!isChildAccount && (type === 'EXPENSE' || type === 'TRANSFER') && numericAmount > selectedSourceBalance) {
      const sourceLabel = selectedGroupFund ? `quỹ chung “${selectedGroupFund.name}”` : `ví “${selectedAccountObj?.name || 'đã chọn'}”`
      setError(`Số tiền trong ${sourceLabel} không đủ để thực hiện giao dịch.`)
      return
    }
    if (type !== 'TRANSFER' && !selectedCategoryId) {
      setError('Vui lòng chọn danh mục cho giao dịch.')
      return
    }
    if (type === 'TRANSFER' && (!toAccountId || toAccountId === selectedAccountId)) {
      setError('Vui lòng chọn tài khoản nhận khác với tài khoản chuyển.')
      return
    }

    try {
      setSubmitting(true)
      setError('')

      if (isChildAccount && childWallet && currentUser?.childWalletGroupId) {
        const prefix = type === 'INCOME' ? '[INCOME_GIFT] ' : ''
        const descText = description.trim() || selectedCategoryObj?.name || (type === 'INCOME' ? 'Tiền người thân cho / quà tặng' : 'Chi tiêu của em')
        let resolvedCategoryId: string | undefined = selectedCategoryId
        if (type === 'INCOME') {
          const systemCodes = KID_INCOME_CATEGORIES.find((category) => category.id === selectedCategoryId)?.systemCodes
          resolvedCategoryId = categories.find((category) =>
            category.kind === 'INCOME' && category.isSystem && category.code && systemCodes?.includes(category.code),
          )?.id
        }
        if (!resolvedCategoryId) {
          setError('Không tìm thấy danh mục thu nhập này trên hệ thống. Vui lòng tải lại trang hoặc chọn danh mục khác.')
          return
        }
        await groupApi.createChildTransaction(currentUser.childWalletGroupId, childWallet.id, {
          amount: numericAmount,
          categoryId: resolvedCategoryId,
          description: prefix + descText,
        })
      } else if (selectedGroupFundId && selectedGroupFund) {
        // API members only returns current group members; it does not expose an ACTIVE status field.
        const members = selectedGroupMembers
        if (!members.length) throw new Error('Không tìm thấy thành viên đang hoạt động trong nhóm')
        const baseShare = Math.floor(numericAmount / members.length)
        const remainder = numericAmount - baseShare * members.length
        await groupApi.createExpense(selectedGroupFundId, {
          description: description.trim() || selectedCategoryObj?.name || 'Khoản chi nhóm', amount: numericAmount,
          currency: selectedGroupFund.baseCurrency, paidByUserId: getStoredUser()?.id || members[0].userId,
          paymentSource: 'GROUP_FUND', categoryId: selectedCategoryId, splitMethod: 'EQUAL', expenseDate: date,
          splits: members.map((member, index) => ({ userId: member.userId, amount: baseShare + (index === 0 ? remainder : 0) })),
        })
      } else {
        // Nếu không bật tùy chỉnh ngày giờ trong quá khứ (isCustomDateTime === false), tự động lấy chính xác ngày và giờ hiện tại
        let finalDate = date;
        let finalTime = time ? `${time}:00` : undefined;
        if (!isCustomDateTime) {
          const now = new Date();
          finalDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
          finalTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
        }

        const createdTx = await transactionApi.createTransaction({
          transactionType: type, accountId: selectedAccountId,
          toAccountId: type === 'TRANSFER' ? toAccountId : undefined, amount: numericAmount,
          currencyCode: selectedAccountObj?.currencyCode || 'VND',
          description: description.trim() || (type === 'INCOME' ? 'Khoản thu' : type === 'TRANSFER' ? 'Chuyển tiền nội bộ' : 'Khoản chi'),
          transactionDate: finalDate, transactionTime: finalTime,
          categoryId: type !== 'TRANSFER' ? selectedCategoryId : undefined,
        });

        const fileToUpload = selectedFile || fileRef.current?.files?.[0];
        if (fileToUpload && createdTx?.id) {
          try {
            await transactionApi.uploadAttachment(createdTx.id, fileToUpload);
          } catch (uploadError) {
            setPendingReceipt({ transactionId: createdTx.id, file: fileToUpload })
            const message = uploadError instanceof Error ? uploadError.message : 'Không tải được ảnh đính kèm.'
            setError(`Đã lưu giao dịch. ${message}`)
            return
          }
        }
      }

      const typeLabel = isChildAccount
        ? (type === 'INCOME' ? 'Đã ghi nhận tiền thu vào ví của em' : 'Đã ghi nhận khoản chi từ ví của em')
        : selectedGroupFund ? `Khoản chi từ quỹ ${selectedGroupFund.name}` : type === 'EXPENSE' ? 'Khoản chi' : type === 'INCOME' ? 'Khoản thu' : 'Chuyển khoản'
      onNotify(`Thành công! ${typeLabel} ${formatAmount(numericAmount)} ₫`)

      // Refresh recent transactions & accounts balance
      const [accsRes, txsRes] = await Promise.all([
        accountApi.getAccounts().catch(() => accounts),
        transactionApi.getTransactions({ pageSize: 5 }).catch(() => ({ transactions: [] })),
      ])
      if (!isChildAccount) setAccounts(accsRes)
      if (isChildAccount && childWallet && currentUser?.childWalletGroupId) {
        const ledger = await groupApi.getSpendRequests(currentUser.childWalletGroupId, childWallet.id)
        setRecentTransactions(ledger.filter((item) => item.status === 'APPROVED').map((item) => {
          const isDeposit = item.description?.startsWith('[INCOME_DEPOSIT] ');
          const isChoreReward = item.description?.startsWith('[INCOME_CHORE] ');
          const isGiftIncome = item.description?.startsWith('[INCOME_GIFT] ');
          const isMoneyReq = item.description?.startsWith('[MONEY_REQUEST] ');
          const income = isDeposit || isChoreReward || isGiftIncome || isMoneyReq;

          let displayDesc = item.description || 'Giao dịch';
          if (isDeposit) {
            displayDesc = `Bố/mẹ nạp ví: ${item.description.replace('[INCOME_DEPOSIT] ', '')}`;
          } else if (isChoreReward) {
            displayDesc = `Thưởng nhiệm vụ: ${item.description.replace('[INCOME_CHORE] ', '')}`;
          } else if (isGiftIncome) {
            displayDesc = item.description.replace('[INCOME_GIFT] ', '');
          } else if (isMoneyReq) {
            displayDesc = `Bố/mẹ cấp tiền: ${item.description.replace('[MONEY_REQUEST] ', '')}`;
          }

          const categoryItem = income
            ? (item.category && item.category.name !== 'Lương'
                ? item.category
                : { id: 'family_sys', name: 'Gia đình & Con cái', icon: 'users', color: '#10b981' })
            : item.category;

          return {
            id: item.id,
            transactionType: income ? 'INCOME' : 'EXPENSE',
            accountId: childWallet.id,
            accountName: `Ví của ${childWallet.childName}`,
            amount: item.amount,
            currencyCode: childWallet.currency,
            description: displayDesc,
            transactionDate: item.createdAt?.slice(0, 10) || date,
            createdAt: item.createdAt,
            category: categoryItem,
          } as TransactionItem;
        }))
      } else if (txsRes?.transactions) {
        setRecentTransactions(txsRes.transactions)
      }

      if (continueAdding) {
        setAmount('')
        setDescription('')
        setFileName('')
        setSelectedFile(null)
        if (fileRef.current) fileRef.current.value = ''
      } else {
        onCancel()
      }
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Có lỗi xảy ra khi lưu giao dịch vào cơ sở dữ liệu'
      setError(msg)
      onNotify(msg)
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    handleSaveTransaction(false)
  }

  const selectedSourceBalance = selectedGroupFund ? selectedGroupFundBalance : (selectedAccountObj?.balance || 0)
  const projectedBalance = selectedSourceBalance + (type === 'INCOME' ? numericAmount : -numericAmount)

  if (loadingMetadata) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-4xl items-center justify-center p-8 text-xs text-[#64748B]">
        <div className="flex flex-col items-center gap-3">
          <FinanceIcon name="refresh" size={28} className="animate-spin text-[#007F53]" />
          <span className="font-semibold text-sm text-[#0F172A]">Đang tải dữ liệu ví & danh mục...</span>
        </div>
      </main>
    )
  }

  if (!isChildAccount && accounts.length === 0) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-68px)] w-full items-center justify-center bg-[#F8FAFC] p-6 dark:bg-[#0B0F19]">
        <div className="w-full max-w-md rounded-3xl border border-[#E2E8F0] bg-white p-8 text-center shadow-lg dark:border-slate-800 dark:bg-[#111827]">
          <div className="mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-emerald-50 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-400">
            <FinanceIcon name="wallet" size={32} />
          </div>
          <h2 className="m-0 text-lg font-semibold text-[#0F172A] dark:text-slate-100">
            Bạn chưa có ví nào trong tài khoản
          </h2>
          <p className="mt-2 mb-6 text-xs leading-relaxed text-[#64748B] dark:text-slate-400">
            Hãy tạo ít nhất một ví tiền mặt, tài khoản ngân hàng hoặc ví điện tử để bắt đầu ghi nhận các khoản thu chi và chuyển khoản.
          </p>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={() => onCreateWallet?.()}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#007F53] px-5 text-xs font-bold text-white shadow-sm transition hover:bg-[#006341]"
            >
              <FinanceIcon name="plus" size={16} />
              <span>Tạo ví ngay</span>
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex h-11 items-center justify-center rounded-xl border border-[#CBD5E1] bg-white px-5 text-xs font-semibold text-[#475569] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              Quay lại
            </button>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-68px)] lg:h-[calc(100vh-68px)] lg:max-h-[calc(100vh-68px)] w-full flex-1 flex-col bg-[#F8FAFC] dark:bg-[#0B0F19] p-3 text-[#0F172A] dark:text-slate-100 sm:p-4 lg:p-5 overflow-y-auto lg:overflow-hidden">
      {/* Two-Column Responsive Workspace: fills 100% height without trailing empty space */}
      <div className="grid grid-cols-1 w-full flex-1 gap-4 lg:grid-cols-12 items-stretch min-h-0">
        {/* LEFT COLUMN: Main Form Container (chiếm tỷ lệ rộng 58% - 66%) */}
        <div className="min-w-0 lg:col-span-7 xl:col-span-7 2xl:col-span-8 flex flex-col h-full justify-between rounded-2xl border border-[#E2E8F0] dark:border-white/10 bg-white dark:bg-[#111827] shadow-md overflow-hidden min-h-0">
          {/* HERO BANNER: Type Toggle & Big Amount Display */}
          <div className={`relative px-3.5 sm:px-6 py-4 text-white transition-all duration-300 shrink-0 overflow-hidden ${
              type === 'EXPENSE'
                ? 'bg-gradient-to-br from-[#dc2626] via-[#b91c1c] to-[#991b1b]'
                : type === 'INCOME'
                  ? 'bg-gradient-to-br from-[#059669] via-[#007F53] to-[#065f46]'
                  : 'bg-gradient-to-br from-[#0284c7] via-[#0369a1] to-[#075985]'
            }`}>
            {/* Ảnh nền sóng 3D theo loại giao dịch giống hệt Mobile App */}
            <img
              src={
                type === 'EXPENSE'
                  ? '/bg-expense-wave.jpg'
                  : type === 'INCOME'
                    ? '/bg-income-wave.jpg'
                    : '/bg-transfer-wave.jpg'
              }
              alt="Background wave"
              className="absolute inset-0 size-full object-cover opacity-90 pointer-events-none"
            />

            {/* Top Bar: 3-Way Toggle on the Left, OCR Scanner on the Right */}
            <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
              {/* Segmented 3-Way Pill Switch on Left */}
              <div className={`grid ${isChildAccount ? 'grid-cols-2' : 'grid-cols-3'} sm:flex h-9 w-full sm:w-auto items-center rounded-xl bg-black/20 p-0.5 backdrop-blur-md border border-white/20 shadow-inner`}>
                <button
                  type="button"
                  onClick={() => setType('EXPENSE')}
                  className={`h-full min-w-0 sm:flex-none rounded-lg px-2 sm:px-3.5 text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap ${
                    type === 'EXPENSE'
                      ? '!bg-white !text-rose-600 shadow-md'
                      : 'text-white/90 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <FinanceIcon name="expense" size={13} color={type === 'EXPENSE' ? '#e11d48' : 'currentColor'} />
                  <span>Tiền chi</span>
                </button>

                <button
                  type="button"
                  onClick={() => setType('INCOME')}
                  className={`h-full min-w-0 sm:flex-none rounded-lg px-2 sm:px-3.5 text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap ${
                    type === 'INCOME'
                      ? '!bg-white !text-emerald-700 shadow-md'
                      : 'text-white/90 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <FinanceIcon name="income" size={13} color={type === 'INCOME' ? '#007F53' : 'currentColor'} />
                  <span>Tiền thu</span>
                </button>

                {!isChildAccount && (
                  <button
                    type="button"
                    onClick={() => setType('TRANSFER')}
                    className={`h-full min-w-0 sm:flex-none rounded-lg px-2 sm:px-3.5 text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap ${
                      type === 'TRANSFER'
                        ? '!bg-white !text-sky-700 shadow-md'
                        : 'text-white/90 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <FinanceIcon name="arrows" size={13} color={type === 'TRANSFER' ? '#0284c7' : 'currentColor'} />
                    <span>Chuyển ví</span>
                  </button>
                )}
              </div>

              {/* OCR Scanner Button on Right */}
              <button
                type="button"
                onClick={onOpenInvoiceScanner}
                className="inline-flex h-9 items-center gap-2 rounded-xl bg-white/20 hover:bg-white/30 px-3.5 text-xs font-bold !text-white backdrop-blur-md border border-white/30 active:scale-95 transition shadow-sm cursor-pointer"
                title="Tự động nhận diện số tiền, ngày và thông tin từ hóa đơn"
              >
                <FinanceIcon name="scan" size={16} strokeWidth={2.2} />
                <span>Quét hóa đơn OCR</span>
              </button>
            </div>

            {/* Large Hero Amount Input ở chính giữa */}
            <div className="relative z-10 mt-3.5 flex flex-col items-center justify-center">
              <span className="text-xs font-bold uppercase tracking-wider text-white/90">
                {type === 'EXPENSE' ? 'Số tiền muốn chi' : type === 'INCOME' ? 'Số tiền nhận được' : 'Số tiền muốn chuyển'}
              </span>
              <div className="mt-1.5 flex items-center justify-center">
                <div className="relative inline-flex items-center justify-center">
                  <input
                    id="hero-amount-input"
                    type="text"
                    inputMode="numeric"
                    placeholder="0"
                    value={amount ? Number(amount).toLocaleString('vi-VN') : ''}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/\D/g, '')
                      setAmount(raw)
                    }}
                    style={{
                      width: `${Math.max(1, (amount ? Number(amount).toLocaleString('vi-VN') : '0').length)}ch`,
                      fontSize: 'clamp(34px, 3.8vw, 46px)',
                      fontWeight: '700',
                      lineHeight: '1.1',
                      outline: 'none',
                      border: 'none',
                      boxShadow: 'none',
                      textShadow: '0 2px 4px rgba(0,0,0,0.15)',
                    }}
                    className="bg-transparent text-center font-bold text-white outline-none border-none ring-0 tracking-normal placeholder:text-white/30 drop-shadow-md"
                    autoFocus
                  />
                  <span
                    style={{ fontSize: 'clamp(22px, 2.6vw, 30px)', fontWeight: '700', textShadow: '0 2px 4px rgba(0,0,0,0.15)' }}
                    className="absolute left-full ml-1.5 font-bold text-white select-none self-center leading-none"
                  >
                    ₫
                  </span>
                </div>
              </div>

              {/* Quick Increment Presets */}
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {presets.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setAmount(String((Number(amount) || 0) + preset.value))}
                    className={`rounded-full !bg-white px-3.5 py-1 text-xs font-bold shadow-md hover:scale-105 active:scale-95 transition cursor-pointer ${
                      type === 'EXPENSE'
                        ? '!text-rose-600 hover:bg-rose-50'
                        : type === 'INCOME'
                          ? '!text-emerald-700 hover:bg-emerald-50'
                          : '!text-sky-700 hover:bg-sky-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
                {numericAmount > 0 && (
                  <button
                    type="button"
                    onClick={() => setAmount('')}
                    className="rounded-full border border-white/40 bg-black/30 hover:bg-black/45 px-3 py-1 text-xs font-bold text-white hover:scale-105 active:scale-95 transition shadow-sm cursor-pointer"
                  >
                    Xóa
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* FORM BODY: Scrollable body so footer buttons & inputs are accessible on all screens */}
          <form onSubmit={handleSubmit} className="flex flex-1 flex-col justify-between overflow-hidden min-h-0 min-w-0">
            <div className="flex-1 p-3.5 sm:p-5 flex flex-col gap-3.5 overflow-y-auto min-w-0">
              {/* Row 1: Source Account & Category Selection */}
              <div className="grid grid-cols-1 gap-3.5 sm:gap-4 sm:grid-cols-2">
                {/* Account / Wallet Dropdown Picker */}
                <div className="relative min-w-0" ref={accountPickerRef}>
                  <label className="mb-1.5 flex items-center justify-between text-xs font-bold text-[#0F172A] dark:text-slate-200">
                    <span>{type === 'TRANSFER' ? 'Từ tài khoản (Nguồn)' : 'Nguồn tiền thanh toán'}</span>
                    {(selectedAccountObj || selectedGroupFund) && (
                      <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                        Số dư: <strong className="text-[#007F53] dark:text-emerald-400">{formatAmount(selectedSourceBalance)} ₫</strong>
                      </span>
                    )}
                  </label>

                  <button
                    type="button"
                    disabled={isChildAccount}
                    onClick={() => {
                      if (isChildAccount) return
                      setIsAccountPickerOpen((prev) => !prev)
                      setIsCategoryPickerOpen(false)
                      setIsToAccountPickerOpen(false)
                    }}
                    className={`flex h-11 w-full items-center justify-between rounded-xl border bg-[#F8FAFC] dark:!bg-white/5 px-3.5 text-left transition ${
                      isChildAccount
                        ? 'border-[#CBD5E1] bg-[#F1F5F9] dark:border-white/10 dark:!bg-white/5 cursor-default'
                        : isAccountPickerOpen
                        ? 'border-[#007F53] bg-white ring-2 ring-[#007F53]/20 dark:border-emerald-500 dark:!bg-white/10 dark:ring-emerald-500/20'
                        : 'border-[#CBD5E1] hover:border-[#94A3B8] dark:border-white/10 dark:hover:border-white/20 dark:hover:!bg-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {selectedGroupFund ? (
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-50 text-[#007F53] border border-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800/40">
                          <FinanceIcon name="users" size={16} />
                        </span>
                      ) : (
                        renderAccountLogo(selectedAccountObj, 'size-8', 'wallet', 16)
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-[#0F172A] dark:text-slate-100">
                          {selectedGroupFund ? `Quỹ chung · ${selectedGroupFund.name}` : selectedAccountObj?.name || (isChildAccount ? 'Ví của bé' : 'Chọn nguồn tiền')}
                        </p>
                        <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                          {selectedGroupFund ? `Số dư quỹ: ${formatAmount(selectedGroupFundBalance)} ₫ · Ghi trong nhóm` : `${selectedAccountObj?.currencyCode || 'VND'} · Số dư: ${formatAmount(selectedAccountObj?.balance || 0)} ₫`}
                        </p>
                      </div>
                    </div>

                    {!isChildAccount && (
                      <FinanceIcon name="chevron-down" size={14} className={`text-gray-400 dark:text-slate-400 transition-transform ${isAccountPickerOpen ? 'rotate-180' : ''}`} />
                    )}
                  </button>

                  {/* Account Dropdown Menu */}
                  {!isChildAccount && isAccountPickerOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 z-40 max-h-56 overflow-y-auto rounded-2xl border border-[#CBD5E1] dark:border-slate-700 bg-white dark:bg-[#111827] p-1.5 shadow-2xl animate-fadeIn">
                      {accounts.map((acc) => {
                        const isSelected = selectedAccountId === acc.id
                        return (
                          <button
                            key={acc.id}
                            type="button"
                            onClick={() => {
                              setSelectedAccountId(acc.id)
                              setSelectedGroupFundId('')
                              if (acc.id === toAccountId) {
                                const alt = accounts.find((a) => a.id !== acc.id)
                                setToAccountId(alt?.id || '')
                              }
                              setIsAccountPickerOpen(false)
                            }}
                            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${isSelected ? 'bg-emerald-50 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-300' : 'hover:bg-[#F1F5F9] text-[#0F172A] dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
                              }`}
                          >
                            <div className="flex items-center gap-2.5 truncate">
                              {renderAccountLogo(
                                acc,
                                'size-7',
                                'wallet',
                                14,
                                'bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-300',
                              )}
                              <div className="truncate">
                                <p className="truncate text-xs font-bold">{acc.name}</p>
                                <p className="text-[10px] text-gray-500 dark:text-slate-400">{formatAmount(acc.balance)} ₫</p>
                              </div>
                            </div>
                            {isSelected && <span className="font-bold text-[#007F53] dark:text-emerald-400 ml-2">✓</span>}
                          </button>
                        )
                      })}
                      {type === 'EXPENSE' && groups.length > 0 && <div>
                        <p className="px-3 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wide text-[#64748B] dark:text-slate-400">Quỹ chung của nhóm</p>
                        {groups.map((group) => {
                          const isSelected = selectedGroupFundId === group.id
                          return (
                            <button key={group.id} type="button" onClick={() => { setSelectedGroupFundId(group.id); setSelectedAccountId(''); setIsAccountPickerOpen(false) }} className={isSelected ? 'flex w-full items-center justify-between rounded-xl bg-emerald-50 px-3 py-2 text-left text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-300' : 'flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[#0F172A] dark:text-slate-200 hover:bg-[#F1F5F9] dark:hover:bg-slate-800 dark:hover:text-white'}>
                              <div className="flex items-center gap-2.5 truncate"><span className="grid size-7 place-items-center rounded-lg bg-emerald-50 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-400 shrink-0"><FinanceIcon name="users" size={14} /></span><div className="truncate"><p className="truncate text-xs font-bold">Quỹ · {group.name}</p><p className="text-[10px] text-gray-500 dark:text-slate-400">Số dư quỹ: {formatAmount(groupFunds[group.id]?.balance || 0)} ₫</p></div></div>{isSelected && <span className="font-bold text-[#007F53] dark:text-emerald-400 ml-2">✓</span>}
                            </button>
                          )
                        })}
                      </div>}
                    </div>
                  )}
                </div>

                {/* If TRANSFER: Destination Account. If EXPENSE/INCOME: Category Picker */}
                {type === 'TRANSFER' ? (
                  <div className="relative" ref={toAccountPickerRef}>
                    <label className="mb-1.5 flex items-center justify-between text-xs font-bold text-[#0F172A] dark:text-slate-200">
                      <span>Đến tài khoản (Đích)</span>
                      {toAccountObj && (

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
