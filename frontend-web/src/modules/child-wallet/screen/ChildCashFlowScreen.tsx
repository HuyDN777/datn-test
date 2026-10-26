import { useEffect, useState } from 'react'
import { getStoredUser } from '../../auth/api/authApi'
import { groupApi, type SpendRequestItem } from '../../group/api/groupApi'
import { LazyMediaImage } from '../../core/components/LazyMediaImage'

type Props = { onNotify: (message: string) => void; onAddTransaction: () => void }
const money = (value: number) => `${Number(value || 0).toLocaleString('vi-VN')} ₫`

export function ChildCashFlowScreen({ onNotify, onAddTransaction }: Props) {
  const user = getStoredUser()
  const [items, setItems] = useState<SpendRequestItem[]>([])
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  useEffect(() => {
    if (!user?.childWalletGroupId || !user?.childWalletId) {
      setErrorMsg('Không tìm thấy thông tin ví của bé. Vui lòng đăng nhập lại.')
      setLoading(false)
      return
    }
    setErrorMsg(null)
    groupApi.getSpendRequests(user.childWalletGroupId, user.childWalletId)
      .then(setItems)
      .catch(() => {
        setErrorMsg('Không thể tải lịch sử thu chi của ví.')
        onNotify('Không thể tải lịch sử thu chi của ví')
      })
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
      .finally(() => setLoading(false))
  }, [])
  const moneyEvents = items.filter((item) => (item.description || '').startsWith('[MONEY_REQUEST] ') && item.status === 'APPROVED')
  const expenses = items.filter((item) => !(item.description || '').startsWith('[MONEY_REQUEST] '))
  const history = [...moneyEvents, ...expenses]
  return <main className="mx-auto w-full max-w-6xl p-4 sm:p-6">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold text-[#0F172A] dark:text-slate-100">Lịch sử thu & chi</h2><p className="text-sm text-slate-500 dark:text-slate-400">Các khoản thực tế của ví em</p></div><button onClick={onAddTransaction} className="rounded-xl bg-[#007F53] px-4 py-2 text-sm font-bold text-white hover:bg-[#004D3B] transition cursor-pointer">+ Thêm khoản chi</button></div>
    <section className="overflow-hidden rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
      {loading ? (
        <p className="p-10 text-center text-sm text-slate-400">Đang tải lịch sử...</p>
      ) : errorMsg ? (
        <p className="p-10 text-center text-sm text-rose-600">{errorMsg}</p>
      ) : history.length ? (
        history.map((item) => {
          const isDeposit = item.description?.startsWith('[INCOME_DEPOSIT] ');
          const isChoreReward = item.description?.startsWith('[INCOME_CHORE] ');
          const isGiftIncome = item.description?.startsWith('[INCOME_GIFT] ');
          const isMoneyReq = item.description?.startsWith('[MONEY_REQUEST] ');
          const income = isDeposit || isChoreReward || isGiftIncome || isMoneyReq;

          let displayTitle = item.description;
          let subText = 'Khoản chi · Ví của em';

          if (isDeposit) {
            displayTitle = `Bố/mẹ nạp ví: ${item.description.replace('[INCOME_DEPOSIT] ', '')}`;
            subText = 'Khoản thu · Bố/mẹ nạp vào ví';
          } else if (isChoreReward) {
            displayTitle = `Thưởng nhiệm vụ: ${item.description.replace('[INCOME_CHORE] ', '')}`;
            subText = 'Khoản thu · Thưởng làm việc nhà';

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
