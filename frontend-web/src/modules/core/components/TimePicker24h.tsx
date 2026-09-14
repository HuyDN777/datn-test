import { useEffect, useRef, useState } from 'react'
import { FinanceIcon } from './FinanceIcon'

type Props = {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  readOnly?: boolean
  placeholder?: string
  inputClassName?: string
  buttonClassName?: string
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'))

function normalizeTime24(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  if (!digits) return null
  let h = 0
  let m = 0
  if (raw.includes(':')) {
    const [hPart = '', mPart = ''] = raw.split(':')
    h = Number.parseInt(hPart.replace(/\D/g, ''), 10)
    m = Number.parseInt(mPart.replace(/\D/g, '') || '0', 10)
  } else if (digits.length <= 2) {
    h = Number.parseInt(digits, 10)
    m = 0
  } else if (digits.length === 3) {
    h = Number.parseInt(digits.slice(0, 1), 10)
    m = Number.parseInt(digits.slice(1, 3), 10)
  } else {
    h = Number.parseInt(digits.slice(0, 2), 10)
    m = Number.parseInt(digits.slice(2, 4), 10)
  }
  if (Number.isNaN(h) || Number.isNaN(m)) return null
  const clampedH = Math.min(23, Math.max(0, h))
  const clampedM = Math.min(59, Math.max(0, m))
  return `${String(clampedH).padStart(2, '0')}:${String(clampedM).padStart(2, '0')}`
}

export function TimePicker24h({
  value,
  onChange,
  disabled = false,
  readOnly = false,
  placeholder = 'HH:mm',
  inputClassName = 'ocr-field-control !text-sm !font-medium',
  buttonClassName = 'ocr-input-icon-btn',
}: Props) {
  const [isOpen, setIsOpen] = useState(false)
  const [draft, setDraft] = useState(value || '')
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setDraft(value || '')
  }, [value])

  useEffect(() => {
    if (!isOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])

  const [selectedHour = '00', selectedMinute = '00'] = (value || '00:00').split(':')
  const isLocked = disabled || readOnly

  const handleInputChange = (next: string) => {
    const cleaned = next.replace(/[^\d:]/g, '').slice(0, 5)
    setDraft(cleaned)
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(cleaned)) {
      onChange(cleaned)
    }
  }

  const handleBlur = () => {
    if (isLocked) return
    const normalized = normalizeTime24(draft)
    if (normalized) {
      setDraft(normalized)
      onChange(normalized)
    } else {
      setDraft(value || '')
    }
  }

  return (
    <div ref={containerRef} className="ocr-input-icon-group">
      <input
        type="text"
        inputMode="numeric"
        maxLength={5}
        value={draft}
        onChange={(e) => !isLocked && handleInputChange(e.target.value)}
        onBlur={handleBlur}
        readOnly={readOnly}
        disabled={disabled}
        placeholder={placeholder}
        className={inputClassName}
      />
      <button
        type="button"
        disabled={isLocked}
        onClick={() => !isLocked && setIsOpen((prev) => !prev)}
        className={buttonClassName}
        aria-label="Chọn giờ (24h)"
      >
        <FinanceIcon name="clock" size={15} />
      </button>

      {isOpen && !isLocked && (
        <div className="absolute right-0 top-full z-50 mt-1.5 w-44 rounded-2xl border border-[#E2E8F0] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-2 shadow-2xl">
          <div className="mb-1.5 grid grid-cols-2 gap-1 border-b border-[#E2E8F0] dark:border-white/10 pb-1 text-center text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            <span>Giờ</span>
            <span>Phút</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="max-h-44 overflow-y-auto space-y-0.5 pr-0.5 custom-scrollbar">
              {HOURS.map((hr) => {
                const active = hr === selectedHour
                return (
                  <button
                    key={hr}
                    type="button"
                    onClick={() => onChange(`${hr}:${selectedMinute}`)}
                    className={`w-full rounded-lg py-1 text-xs font-mono font-semibold transition ${
                      active
                        ? 'bg-[#007F53] text-white dark:bg-emerald-600'
                        : 'text-[#0F172A] dark:text-slate-200 hover:bg-[#F1F5F9] dark:hover:bg-white/10'
                    }`}
                  >
                    {hr}
                  </button>
                )
              })}
            </div>
            <div className="max-h-44 overflow-y-auto space-y-0.5 pr-0.5 custom-scrollbar">
              {MINUTES.map((min) => {
                const active = min === selectedMinute
                return (
                  <button
                    key={min}
                    type="button"
                    onClick={() => {
                      onChange(`${selectedHour}:${min}`)
                      setIsOpen(false)
                    }}
                    className={`w-full rounded-lg py-1 text-xs font-mono font-semibold transition ${
                      active
                        ? 'bg-[#007F53] text-white dark:bg-emerald-600'
                        : 'text-[#0F172A] dark:text-slate-200 hover:bg-[#F1F5F9] dark:hover:bg-white/10'
                    }`}
                  >
                    {min}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
