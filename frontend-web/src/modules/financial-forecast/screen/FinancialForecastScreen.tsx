import { useState, useEffect, useRef } from 'react'
import { FinanceIcon, resolveCategoryIconName } from '../../core/components/FinanceIcon'
import {
  getBalanceForecast,
  getTopCategoryForecasts,
  getGoalsForecast,
  type BalanceForecastResponse,
  type CategoryForecastResponse,
  type GoalForecastResponse,
} from '../../ai-assistant/api/aiApi'

type Props = { onNotify: (message: string) => void }

function formatVND(amount: number): string {
  return Math.round(amount).toLocaleString('vi-VN') + ' đ'
}

const defaultFallbackForecast: BalanceForecastResponse = {
  status: 'LIMITED_DATA',
  current_balance: 0,
  projected_end_of_month_balance: 0,
  projected_range: {
    lower: 0,
    upper: 0,
  },
  summary: 'Chưa đủ dữ liệu lịch sử chi tiêu để FinAI mô hình hóa dự báo chuỗi thời gian cho bạn.',
  forecast_points: [],
  future_forecast: [],
}

export function FinancialForecastScreen({ onNotify }: Props) {
  const initialLoadStarted = useRef(false)
  const [isLoading, setIsLoading] = useState(true)
  const [hoveredPoint, setHoveredPoint] = useState<{ date: string; val: number; x: number; y: number } | null>(null)

  // AI Real Forecast State (100% từ mô hình AI thật)
  const [balanceForecast, setBalanceForecast] = useState<BalanceForecastResponse | null>(null)
  const [categoryForecasts, setCategoryForecasts] = useState<CategoryForecastResponse[]>([])
  const [goalsForecast, setGoalsForecast] = useState<GoalForecastResponse | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const loadForecast = async (showFeedback = false) => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const [balRes, categoriesRes, goalRes] = await Promise.allSettled([
        getBalanceForecast(30),
        getTopCategoryForecasts(3),
        getGoalsForecast(),
      ])

      const allRejected =
        balRes.status === 'rejected' &&
        categoriesRes.status === 'rejected' &&
        goalRes.status === 'rejected'

      if (allRejected) {
        const msg = 'Không thể kết nối đến AI Service để tải dự báo số dư.'
        setErrorMessage(msg)
        onNotify(msg)
        return
      }

      if (balRes.status === 'fulfilled' && balRes.value) {
        setBalanceForecast(balRes.value)
      } else {
        setBalanceForecast((prev) => prev || defaultFallbackForecast)
      }
      if (categoriesRes.status === 'fulfilled' && categoriesRes.value) {
        const val = categoriesRes.value as any
        if (Array.isArray(val)) {
          setCategoryForecasts(val)
        } else if (Array.isArray(val.forecasts)) {
          setCategoryForecasts(val.forecasts)
        } else {
          setCategoryForecasts([])
        }
      } else {
        setCategoryForecasts([])
      }
      if (goalRes.status === 'fulfilled') {
        setGoalsForecast(goalRes.value)
      }
      if (showFeedback) {
        onNotify('Đã cập nhật dự báo từ dữ liệu tài chính mới nhất.')
      }
    } catch (err) {
      console.error('Lỗi khi tải dự báo tài chính:', err)
      setErrorMessage('Không thể kết nối đến AI Service. Vui lòng thử lại.')
      onNotify('Không thể kết nối đến AI Service.')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    if (initialLoadStarted.current) return
    initialLoadStarted.current = true
    loadForecast()
  }, [])

  const currentBal = balanceForecast?.current_balance ?? 0
  const projectedBal = balanceForecast?.projected_end_of_month_balance ?? currentBal
  const netDiff = projectedBal - currentBal
  const chartPoints = (balanceForecast?.future_forecast || balanceForecast?.forecast_points || []).slice(0, 15)

  return (
    <main className="mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-[1560px] flex-col gap-5 bg-[#F8FAFC] dark:bg-[#0B0F19] px-3 pb-24 pt-4 text-[#0F172A] dark:text-[#F8FAFC] sm:px-[22px] lg:px-[34px] lg:pb-10" aria-label="Dự báo tài chính">
      {errorMessage && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => loadForecast(true)}
            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 transition cursor-pointer"
          >
            Thử lại
          </button>
        </div>
      )}
      {/* 3 THẺ TỔNG QUAN DỰ BÁO SỐ DƯ TỪ AI */}
      <section aria-label="Tổng quan dự báo" className="grid gap-3.5 md:grid-cols-3">
        <article className="flex min-h-[140px] flex-col justify-between rounded-2xl border border-[#e2e8f0] dark:border-[#1E293B] bg-white dark:bg-[#1F2937] p-5 shadow-sm dark:shadow-[0_8px_20px_rgba(0,0,0,0.35)] transition-all hover:border-[#cbd5e1] dark:hover:border-[#2b5170]">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold tracking-[.7px] text-[#64748b] dark:text-[#94a3b8]">SỐ DƯ THỰC TẾ HIỆN TẠI</span>
            <span className="grid size-9 place-items-center rounded-xl bg-[#E6F4EA] dark:bg-[#163f39] text-[#007F53] dark:text-[#34d399] shadow-inner">
              <FinanceIcon name="wallet" size={17} />
            </span>
          </div>
          <strong className="mt-2 text-[28px] font-bold tracking-normal text-[#1e293b] dark:text-white">
            {formatVND(currentBal)}
          </strong>
          <span className="text-[11px] text-[#64748b] dark:text-[#94A3B8]">Tổng hợp từ tất cả ví cá nhân</span>
        </article>

        <article className="flex min-h-[140px] flex-col justify-between rounded-2xl border border-[#e2e8f0] dark:border-[#1E293B] bg-white dark:bg-[#1F2937] p-5 shadow-sm dark:shadow-[0_8px_20px_rgba(0,0,0,0.35)] transition-all hover:border-[#cbd5e1] dark:hover:border-[#2b5170]">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold tracking-[.7px] text-[#64748b] dark:text-[#94a3b8]">DỰ BÁO SỐ DƯ CUỐI THÁNG</span>
            <span className="grid size-9 place-items-center rounded-xl bg-[#eaf0fb] dark:bg-[#1F2937] text-[#3b82f6] dark:text-[#38bdf8] shadow-inner">
              <FinanceIcon name="spark" size={17} />
            </span>
          </div>
          <strong className="mt-2 text-[28px] font-bold tracking-normal text-[#007F53] dark:text-[#34d399]">
            {formatVND(projectedBal)}
          </strong>
          <span className="text-[11px] text-[#64748b] dark:text-[#94A3B8]">
            {balanceForecast?.projected_range
              ? `Khoảng dao động: ${formatVND(balanceForecast.projected_range.lower)} ~ ${formatVND(balanceForecast.projected_range.upper)}`
              : 'Ước lượng theo xu hướng chi tiêu'}
          </span>
        </article>

// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
        <article className="flex min-h-[140px] flex-col justify-between rounded-2xl border border-[#e2e8f0] dark:border-[#1E293B] bg-white dark:bg-[#1F2937] p-5 shadow-sm dark:shadow-[0_8px_20px_rgba(0,0,0,0.35)] transition-all hover:border-[#cbd5e1] dark:hover:border-[#2b5170]">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold tracking-[.7px] text-[#64748b] dark:text-[#94a3b8]">BIẾN ĐỘNG DÒNG TIỀN DỰ KIẾN</span>
            <span className="grid size-9 place-items-center rounded-xl bg-[#f0fdf4] dark:bg-[#174431] text-[#10b981] dark:text-[#34d399] shadow-inner">
              <FinanceIcon name="trend" size={17} />
            </span>
          </div>
          <strong className={`mt-2 text-[28px] font-bold tracking-normal ${netDiff >= 0 ? 'text-[#007F53] dark:text-[#34d399]' : 'text-[#e11d48]'}`}>
            {netDiff >= 0 ? `+${formatVND(netDiff)}` : `-${formatVND(Math.abs(netDiff))}`}
          </strong>
          <span className="text-[11px] text-[#64748b] dark:text-[#94A3B8]">
            {netDiff >= 0 ? 'Dự kiến thặng dư vào cuối chu kỳ' : 'Dự kiến suy giảm số dư do chi tiêu'}
          </span>
        </article>
      </section>

      {/* BIỂU ĐỒ CHUỖI THỜI GIAN AI (TIME-SERIES CHART) */}
      <section className="rounded-2xl border border-[#e2e8f0] dark:border-[#1E293B] bg-white dark:bg-[#1F2937] p-4 shadow-sm dark:shadow-[0_12px_28px_rgba(0,0,0,0.38)] sm:p-5">
        <header className="flex flex-col justify-between gap-3 border-b border-[#E2E8F0] dark:border-[#1a3449] pb-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold text-[#1e293b] dark:text-[#f8fafc]">Đồ thị Dự phóng Số dư Ví (15 ngày tới)</h2>
            <p className="mt-1 text-[11px] text-[#64748b] dark:text-[#94a3b8]">
              {balanceForecast?.summary || 'Dự báo biến động số dư theo xu hướng chi tiêu thực tế hàng ngày.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadForecast(true)}
            disabled={isLoading}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#007F53] px-3 text-[11px] font-semibold text-white transition hover:bg-[#064a36] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <FinanceIcon name="refresh" size={14} className={isLoading ? 'animate-spin' : ''} />
            {isLoading ? 'Đang tính...' : 'Cập nhật dự báo'}
          </button>
        </header>

        {chartPoints.length > 0 ? (() => {
          const values = chartPoints.map((pt) => pt.predicted_balance ?? currentBal)
          const rawMin = Math.min(...values, currentBal)
          const rawMax = Math.max(...values, currentBal)
          // Để đồ thị dao động nhịp nhàng, rõ đường lên xuống như bảng chứng khoán
          const diff = rawMax - rawMin
          const margin = diff > 0 ? diff * 0.35 : Math.max(rawMax * 0.05, 100000)
          const yMin = Math.max(0, rawMin - margin)
          const yMax = rawMax + margin
          const yRange = yMax - yMin || 1

          const svgWidth = 800
          const svgHeight = 220
          const padLeft = 20
          const padRight = 20
          const padTop = 30
          const padBottom = 30
          const plotW = svgWidth - padLeft - padRight
          const plotH = svgHeight - padTop - padBottom

          const coords = chartPoints.map((pt, idx) => {
            const val = pt.predicted_balance ?? currentBal
            const x = padLeft + (idx / Math.max(chartPoints.length - 1, 1)) * plotW
            const y = padTop + plotH - ((val - yMin) / yRange) * plotH
            return { x, y, val, date: pt.date }
          })

          // Tạo đường cong Bezier mềm mại (Spline) cho giống TradingView / Bảng chứng khoán
          let linePath = ''
          if (coords.length > 0) {
            linePath = `M ${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`
            for (let i = 0; i < coords.length - 1; i++) {
              const curr = coords[i]
              const next = coords[i + 1]
              const cp1x = curr.x + (next.x - curr.x) / 2
              const cp1y = curr.y
              const cp2x = curr.x + (next.x - curr.x) / 2
              const cp2y = next.y
              linePath += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${next.x.toFixed(1)},${next.y.toFixed(1)}`
            }
          }

          const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)},${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`

          return (
            <div className="relative mt-5">
              {/* Thanh Header đồ thị: Chỉ số Đỉnh - Đáy & Biến động */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F19] px-3.5 py-2.5 border border-[#E2E8F0] dark:border-[#132c3f] text-xs">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-[#10b981] shadow-[0_0_8px_#10b981]" />
                  <span className="text-[#64748b] dark:text-[#94a3b8]">Cao nhất:</span>
                  <strong className="text-[#007F53] dark:text-[#34d399] font-semibold">{formatVND(rawMax)}</strong>
                </div>
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-[#0284c7] shadow-[0_0_8px_#38bdf8]" />
                  <span className="text-[#64748b] dark:text-[#94a3b8]">Thấp nhất:</span>
                  <strong className="text-[#0284c7] dark:text-[#38bdf8] font-semibold">{formatVND(rawMin)}</strong>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[#64748b] dark:text-[#94a3b8]">Biên độ:</span>
                  <strong className={`font-semibold ${rawMax >= rawMin ? 'text-[#10b981]' : 'text-[#f43f5e]'}`}>
                    {rawMax - rawMin > 0 ? `+${formatVND(rawMax - rawMin)}` : formatVND(rawMax - rawMin)}
                  </strong>
                </div>
              </div>

              {/* Khung đồ thị chứng khoán chuyên nghiệp */}
              <div className="relative w-full h-[230px] sm:h-[270px] select-none mt-2 rounded-xl bg-gradient-to-b from-[#F8FAFC]/50 to-white dark:from-[#0B0F19] dark:to-[#0B0F19] border border-[#e2e8f0]/60 dark:border-[#132c3f] p-2">
                <svg
                  viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                  preserveAspectRatio="none"
                  className="w-full h-full overflow-visible"
                  onMouseLeave={() => setHoveredPoint(null)}
                >
                  <defs>
                    <linearGradient id="tradingAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity="0.45" />
                      <stop offset="50%" stopColor="#10b981" stopOpacity="0.12" />
                      <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
                    </linearGradient>
                    <linearGradient id="tradingLineGrad" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#059669" />
                      <stop offset="40%" stopColor="#10b981" />
                      <stop offset="80%" stopColor="#34d399" />
                      <stop offset="100%" stopColor="#6ee7b7" />
                    </linearGradient>
                    <filter id="neonGlow" x="-30%" y="-30%" width="160%" height="160%">
                      <feDropShadow dx="0" dy="2" stdDeviation="4" floodColor="#10b981" floodOpacity="0.6" />
                    </filter>
                  </defs>

                  {/* Lưới ngang Gridlines mờ sang trọng */}
                  {[0.2, 0.4, 0.6, 0.8].map((ratio, idx) => {
                    const y = padTop + plotH * ratio
                    return (
                      <line
                        key={idx}
                        x1={padLeft}
                        y1={y}
                        x2={svgWidth - padRight}
                        y2={y}
                        stroke="currentColor"
                        className="text-[#cbd5e1]/40 dark:text-[#18364d]/60"
                        strokeDasharray="5 5"
                        strokeWidth="1"
                      />
                    )
                  })}

                  {/* Vùng bóng mờ gradient chuyển sắc */}
                  <path d={areaPath} fill="url(#tradingAreaGrad)" />

                  {/* Đường sóng lượn chứng khoán Neon Glow */}
                  <path
                    d={linePath}
                    fill="none"
                    stroke="url(#tradingLineGrad)"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    filter="url(#neonGlow)"
                  />

                  {/* Cột mốc hover và đường ngắm dọc (crosshair line) */}
                  {hoveredPoint && (
                    <line

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
