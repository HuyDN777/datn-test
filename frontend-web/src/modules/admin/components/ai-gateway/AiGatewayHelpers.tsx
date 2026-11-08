import { useState } from 'react';
import { AdminBadge, type BadgeTone } from '../AdminPrimitives';
import { AdminDialog } from '../AdminDialog';
import { adminApi } from '../../api/adminApi';
import { aiGatewayApi, type GatewayAlertItem } from '../../api/aiGatewayApi';

export const ALERT_TYPE_LABELS: Record<string, string> = {
  QUOTA_WARNING: 'Sắp hết quota (Cảnh báo)',
  QUOTA_CRITICAL: 'Sắp hết quota (Nghiêm trọng)',
  QUOTA_EXHAUSTED: 'Đã hết quota',
  QUOTA_UNCONFIGURED: 'Chưa cấu hình hạn mức quota',
  CONFIGURATION_ERROR: 'Lỗi cấu hình AI Gateway',
  API_KEY_INVALID: 'API key không hợp lệ',
  API_KEY_COOLDOWN: 'API đang cooldown',
  API_KEY_UNAVAILABLE: 'API key không khả dụng',
  CIRCUIT_BREAKER_OPEN: 'Circuit Breaker đang mở',
  PROVIDER_RATE_LIMIT: 'Lỗi 429 / Giới hạn tốc độ',
  PROVIDER_ERROR: 'Lỗi 5xx / Nhà cung cấp',
  REQUEST_TIMEOUT: 'Lỗi Timeout',
  HIGH_LATENCY: 'Độ trễ tăng bất thường',
  HIGH_ERROR_RATE: 'Tỷ lệ lỗi cao',
  QUEUE_OVERLOAD: 'Hàng đợi quá tải',
  REDIS_UNAVAILABLE: 'Redis gặp sự cố',
  GATEWAY_UNAVAILABLE: 'AI Gateway mất kết nối',
};

export function formatAlertScope(al: GatewayAlertItem): string {
  const fpScope = al.fingerprint?.includes(':') ? al.fingerprint.split(':').slice(1).join(':') : '';
  const parts = Array.from(
    new Set(
      [al.scope, al.alias, al.quota_group, al.service]
        .map((v) => v?.trim())
        .filter((v): v is string => Boolean(v)),
    ),
  );
  if (parts.length === 0 && fpScope) {
    parts.push(fpScope === 'gateway' ? 'AI Gateway' : fpScope === 'production' ? 'Hệ thống' : fpScope);
  }
  const base = parts.join(' · ') || 'Hệ thống Gateway';
  return al.occurrences && al.occurrences > 1 ? `${base} (${al.occurrences} lần)` : base;
}

export function formatNum(val: number | null | undefined): string {
  if (val == null || Number.isNaN(Number(val))) return '0';
  return Math.round(Number(val)).toLocaleString('vi-VN');
}

export function formatMs(val: number | null | undefined): string {
  if (val == null || Number.isNaN(Number(val))) return '—';
  const n = Number(val);
  if (n >= 1000) return `${(n / 1000).toFixed(2)}s`;
  return `${Math.round(n)} ms`;
}

export function formatPct(val: number | null | undefined, digits = 1): string {
  if (val == null || Number.isNaN(Number(val))) return '—';
  return `${Number(val).toFixed(digits)}%`;
}

export function formatTimeShort(iso: string | null | undefined, includeDate = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const time = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  if (!includeDate) return time;
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}/${month} ${time}`;
}

function seriesSpansMultipleDays(series: Record<string, any>[]): boolean {
  if (series.length < 2) return false;
  const first = new Date(pBucket(series[0]) || '');
  const last = new Date(pBucket(series[series.length - 1]) || '');
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) return false;
  return (
    first.getFullYear() !== last.getFullYear() ||
    first.getMonth() !== last.getMonth() ||
    first.getDate() !== last.getDate()
  );
}

export function formatDateTime(iso: string | number | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function keyStatusBadge(status?: string): { tone: BadgeTone; label: string } {
  switch ((status || '').toUpperCase()) {
    case 'AVAILABLE':
    case 'ONLINE':
    case 'ACTIVE':
    case 'HEALTHY':
      return { tone: 'emerald', label: 'Online' };
    case 'COOLDOWN':
      return { tone: 'amber', label: 'Cooldown' };
    case 'UNKNOWN':
    case 'UNCHECKED':
      return { tone: 'amber', label: 'Chưa kiểm tra' };
    case 'INVALID':
    case 'UNAVAILABLE':
    case 'ERROR':
      return { tone: 'rose', label: status === 'INVALID' ? 'Không hợp lệ' : 'Offline' };
    case 'DISABLED':
      return { tone: 'slate', label: 'Đã tắt' };
    default:
      return { tone: 'slate', label: status || 'Không rõ' };
  }
}

export function severityBadge(severity?: string): { tone: BadgeTone; label: string } {
  switch (severity) {
    case 'CRITICAL':
      return { tone: 'rose', label: 'Nghiêm trọng' };
    case 'WARNING':
      return { tone: 'amber', label: 'Cảnh báo' };
    default:
      return { tone: 'sky', label: 'Thông tin' };
  }
}

export function alertStatusBadge(status?: string): { tone: BadgeTone; label: string } {
  switch (status) {
    case 'ACTIVE':
      return { tone: 'amber', label: 'Đang kích hoạt' };
    case 'ACKNOWLEDGED':
      return { tone: 'sky', label: 'Đã ghi nhận' };
    case 'RESOLVED':
      return { tone: 'emerald', label: 'Đã xử lý' };
    default:
      return { tone: 'slate', label: status || 'Không rõ' };
  }
}

export function gatewayErrorMessage(err: any, fallback = 'Không thể thực hiện thao tác.'): string {
  return err?.response?.data?.message || err?.message || fallback;
}

export const DONUT_COLORS = ['#007f53', '#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899'];

export function TrafficAreaChart({
  series,
  height = 190,
}: {
  series: Record<string, any>[];
  height?: number;
}) {
  if (!series || series.length === 0) {
    return (
      <div className="grid h-[190px] place-items-center rounded-xl border border-dashed border-[var(--admin-border)] text-xs text-[var(--admin-ink-muted)]">
        Chưa có dữ liệu lưu lượng trong khoảng thời gian này
      </div>
    );
  }

  const width = 640;
  const padL = 38;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const totals = series.map((p) => Number(p.provider_attempts ?? p.logical_requests ?? 0));
  const failures = series.map((p) => Number(p.failures ?? 0));
  const maxVal = Math.max(10, ...totals);

  const multiDay = seriesSpansMultipleDays(series);
  const pts = totals.map((val, idx) => {
    const x = padL + (series.length === 1 ? innerW / 2 : (idx / (series.length - 1)) * innerW);
    const y = padT + innerH - (val / maxVal) * innerH;
    return { x, y, val, label: formatTimeShort(pBucket(series[idx]), multiDay) };
  });

  const failPts = failures.map((val, idx) => {
    const x = padL + (series.length === 1 ? innerW / 2 : (idx / (series.length - 1)) * innerW);
    const y = padT + innerH - (val / maxVal) * innerH;
    return { x, y };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`;
  const failPath = failPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  const ticks = [0, 0.5, 1].map((r) => ({
    y: padT + innerH - r * innerH,
    label: Math.round(r * maxVal),
  }));

  const labelStep = Math.max(1, Math.floor(pts.length / 5));

  return (
    <div className="space-y-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible" role="img" aria-label="Biểu đồ lưu lượng AI">
        <defs>
          <linearGradient id="gwTrafficFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#007f53" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#007f53" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={padL} y1={t.y} x2={width - padR} y2={t.y} stroke="var(--admin-border)" strokeDasharray="3 3" />
            <text x={padL - 6} y={t.y + 3} textAnchor="end" fontSize="10" fill="var(--admin-ink-muted)">
              {t.label}
            </text>
          </g>
        ))}
        <path d={areaPath} fill="url(#gwTrafficFill)" />
        <path d={linePath} fill="none" stroke="#007f53" strokeWidth="2.2" strokeLinejoin="round" />
        <path d={failPath} fill="none" stroke="#e11d48" strokeWidth="1.6" strokeDasharray="4 3" />
        {pts.map((p, idx) =>
          idx % labelStep === 0 || idx === pts.length - 1 ? (
            <text key={idx} x={p.x} y={height - 6} textAnchor="middle" fontSize="10" fill="var(--admin-ink-muted)">
              {p.label}
            </text>
          ) : null,
        )}
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-5 text-[11px] text-[var(--admin-ink-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-5 rounded-full bg-[#007f53]" />
          <span>Tổng request</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-5 border-t-2 border-dashed border-rose-600" />
          <span>Request thất bại</span>
        </span>
      </div>
    </div>
  );
}

function pBucket(item: Record<string, any>): string {
  return item?.bucket || item?.completed_at || '';
}

export function QuotaUsageChart({
  series,
  windowRange = '24h',
  rpmLimit,
  tpmLimit,
  rpdLimit,
  height = 230,
}: {
  series: Record<string, any>[];
  windowRange?: string;
  rpmLimit?: number | null;
  tpmLimit?: number | null;
  rpdLimit?: number | null;
  height?: number;
}) {
  if (!series || series.length === 0) {
    return (
      <div className="grid h-[230px] place-items-center rounded-xl border border-dashed border-[var(--admin-border)] text-xs text-[var(--admin-ink-muted)]">
        Chưa có dữ liệu sử dụng quota trong khoảng thời gian này
      </div>
    );
  }

  const bucketMinutes =
    windowRange === '1h' ? 1 : windowRange === '24h' ? 5 : windowRange === '7d' ? 60 : 240;

  const width = 560;
  const padL = 40;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const hasLimits = Boolean(rpmLimit || tpmLimit || rpdLimit);
  let cumulativeReq = 0;

  const multiDay = seriesSpansMultipleDays(series);
  const pointsData = series.map((row) => {
    const reqs = Number(row.provider_attempts ?? row.logical_requests ?? 0);
    const toks = Number(row.input_tokens ?? 0) + Number(row.output_tokens ?? 0);
    const avgRpm = reqs / bucketMinutes;
    const avgTpm = toks / bucketMinutes;
    cumulativeReq += reqs;
    return {
      label: formatTimeShort(pBucket(row), multiDay),
      rpmVal: rpmLimit ? Math.min(100, (avgRpm * 100) / rpmLimit) : avgRpm,
      tpmVal: tpmLimit ? Math.min(100, (avgTpm * 100) / tpmLimit) : avgTpm / 1000,
      rpdVal: rpdLimit ? Math.min(100, (cumulativeReq * 100) / rpdLimit) : cumulativeReq,
    };
  });

  const peakPct = Math.max(0, ...pointsData.flatMap((d) => [d.rpmVal, d.tpmVal, d.rpdVal]));
  const maxY = hasLimits
    ? ([2, 5, 10, 20, 50, 100].find((cap) => peakPct <= cap * 0.9) ?? 100)
    : Math.max(10, peakPct);

  const buildPath = (getter: (d: (typeof pointsData)[0]) => number) =>
    pointsData
      .map((d, i) => {
        const x = padL + (pointsData.length === 1 ? innerW / 2 : (i / (pointsData.length - 1)) * innerW);
        const y = padT + innerH - (getter(d) / maxY) * innerH;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const ticks = [0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => {
    const val = r * maxY;
    const pctLabel = maxY < 10 ? `${Number(val.toFixed(1))}%` : `${Math.round(val)}%`;
    return {
      y: padT + innerH - r * innerH,
      label: hasLimits ? pctLabel : `${Math.round(val)}`,
    };
  });

  const labelStep = Math.max(1, Math.floor(pointsData.length / 5));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-4 text-xs font-medium text-[var(--admin-ink-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[#007f53]" />
          <span>RPM</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-sky-500" />
          <span>TPM {!hasLimits ? '(×1k)' : ''}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-amber-500" />
          <span>RPD (tích lũy)</span>
        </span>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible" role="img" aria-label="Biểu đồ sử dụng quota">
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={padL} y1={t.y} x2={width - padR} y2={t.y} stroke="var(--admin-border)" strokeDasharray="3 3" />
            <text x={padL - 6} y={t.y + 3} textAnchor="end" fontSize="10" fill="var(--admin-ink-muted)">
              {t.label}
            </text>
          </g>
        ))}
        <path d={buildPath((d) => d.rpdVal)} fill="none" stroke="#f59e0b" strokeWidth="2.2" strokeLinejoin="round" />
        <path d={buildPath((d) => d.tpmVal)} fill="none" stroke="#0ea5e9" strokeWidth="2.2" strokeLinejoin="round" />
        <path d={buildPath((d) => d.rpmVal)} fill="none" stroke="#007f53" strokeWidth="2.2" strokeLinejoin="round" />
        {pointsData.map((p, idx) =>
          idx % labelStep === 0 || idx === pointsData.length - 1 ? (
            <text
              key={idx}
              x={padL + (pointsData.length === 1 ? innerW / 2 : (idx / (pointsData.length - 1)) * innerW)}
              y={height - 6}
              textAnchor="middle"
              fontSize="10"
              fill="var(--admin-ink-muted)"
            >
              {p.label}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
}

export function KeyDistributionDonut({
  rows,
  totalRequests,
}: {
  rows: Record<string, any>[];
  totalRequests: number;
}) {
  if (!rows || rows.length === 0 || totalRequests <= 0) {
    return (
      <div className="grid h-[180px] place-items-center text-xs text-[var(--admin-ink-muted)]">
        Chưa có dữ liệu phân bổ theo API Key
      </div>
    );
  }

  const size = 148;
  const cx = size / 2;
  const cy = size / 2;
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative shrink-0">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--admin-surface-subtle)" strokeWidth="18" />
          {rows.map((row, idx) => {
            const count = Number(row.provider_attempts ?? 0);
            const frac = totalRequests > 0 ? count / totalRequests : 0;
            const dash = frac * c;
            const dashOffset = -offset;
            offset += dash;
            return (
              <circle
                key={String(row.dimension || idx)}
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={DONUT_COLORS[idx % DONUT_COLORS.length]}
                strokeWidth="18"
                strokeDasharray={`${dash} ${c - dash}`}
                strokeDashoffset={dashOffset}
                transform={`rotate(-90 ${cx} ${cy})`}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-base font-semibold tabular-nums text-[var(--admin-ink)]">{formatNum(totalRequests)}</span>
          <span className="text-[11px] text-[var(--admin-ink-muted)]">request</span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-2">
        {rows.map((row, idx) => {
          const count = Number(row.provider_attempts ?? 0);
          const pct = totalRequests > 0 ? (count * 100) / totalRequests : 0;
          return (
            <div key={String(row.dimension || idx)} className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="size-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                />
                <span className="truncate font-semibold text-[var(--admin-ink)]">{String(row.dimension)}</span>
              </div>
              <span className="tabular-nums font-medium text-[var(--admin-ink-secondary)]">
                {formatNum(count)} ({pct.toFixed(1)}%)
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SuperAdminUnlockModal({
  open,
  onClose,
  onUnlocked,
}: {
  open: boolean;
  onClose: () => void;
  onUnlocked: (token: string) => void;
}) {
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setError('Vui lòng nhập mật khẩu Super Admin để xác thực.');
      return;
    }
    try {
      setLoading(true);
      setError('');
      const res = await adminApi.unlockSystemAudit(password);
      setPassword('');
      onUnlocked(res.unlockToken);
    } catch (err: any) {
      setError(gatewayErrorMessage(err, 'Xác thực mật khẩu thất bại.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AdminDialog label="Xác thực thao tác AI Gateway" onClose={onClose} pending={loading}>
      <div className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--admin-border)]">
          <div className="space-y-1">
            <h3 className="m-0 text-base font-bold text-[var(--admin-ink)]">
              Xác thực thao tác AI Gateway
            </h3>
            <p className="m-0 text-xs text-[var(--admin-ink-muted)]">
              Yêu cầu quyền Super Admin để thực hiện thay đổi hệ thống
            </p>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-[var(--admin-border)] text-base font-semibold text-[var(--admin-ink-muted)] hover:bg-[var(--admin-surface-subtle)] hover:text-[var(--admin-ink)] transition"
            onClick={onClose}
            disabled={loading}
          >
            ×
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200">
            Các thao tác thay đổi cấu hình, quota, trạng thái API Key hoặc kiểm thử chịu tải LIVE yêu cầu xác thực mật khẩu Super Admin.
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--admin-ink)]">
              Mật khẩu quản trị
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Nhập mật khẩu tài khoản Super Admin..."
              className="admin-input w-full"
              autoFocus
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-[var(--admin-border)]">
            <button type="button" className="admin-btn-secondary px-4 py-1.5 text-xs" onClick={onClose} disabled={loading}>
              Hủy
            </button>
            <button type="submit" className="admin-btn-primary px-4 py-1.5 text-xs" disabled={loading}>
              {loading ? 'Đang xác thực...' : 'Xác nhận mở khóa'}
            </button>
          </div>
        </form>
      </div>
    </AdminDialog>
  );
}

export function LoadTestModal({
  open,
  onClose,
  unlockToken,
  requireUnlock,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  unlockToken: string | null;
  requireUnlock: (cb: (token: string) => void) => void;
  onCreated: (msg: string) => void;
}) {
  const [mode, setMode] = useState<'MOCK' | 'LIVE'>('MOCK');
  const [service, setService] = useState<'FINAI' | 'OCR_GEMINI_FALLBACK' | 'LOAD_TEST'>('LOAD_TEST');
  const [concurrency, setConcurrency] = useState(10);
  const [requests, setRequests] = useState(50);
  const [durationSeconds, setDurationSeconds] = useState(30);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const runTest = async (tokenToUse: string | null) => {
    try {
      setSubmitting(true);
      setError('');
      await aiGatewayApi.createLoadTest(
        {
          mode,
          service: mode === 'LIVE' ? 'FINAI' : service,
          concurrency: mode === 'LIVE' ? 1 : concurrency,
          requests: mode === 'LIVE' ? Math.min(5, requests) : requests,
          durationSeconds: mode === 'LIVE' ? Math.min(45, durationSeconds) : durationSeconds,
          maxRequests: mode === 'LIVE' ? Math.min(5, requests) : requests,
          maxTokens: mode === 'LIVE' ? Math.min(480, Math.max(96, requests * 96)) : 0,
        },
        tokenToUse,
      );
      onCreated(`Đã đưa tác vụ kiểm thử chịu tải (${mode}) vào hàng đợi.`);
      onClose();
    } catch (err: any) {
      setError(gatewayErrorMessage(err, 'Không thể tạo tác vụ kiểm thử chịu tải.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'LIVE' && !unlockToken) {
      requireUnlock((token) => runTest(token));
      return;
    }
    runTest(unlockToken);
  };

  return (
    <AdminDialog label="Kiểm thử khả năng chịu tải AI Gateway" onClose={onClose} pending={submitting}>
      <div className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--admin-border)]">
          <div className="space-y-1">
            <h3 className="m-0 text-base font-bold text-[var(--admin-ink)]">
              Kiểm thử khả năng chịu tải AI Gateway
            </h3>
            <p className="m-0 text-xs text-[var(--admin-ink-muted)]">
              Chạy mô phỏng hoặc kiểm thử trực tiếp để đo độ ổn định của các API Key
            </p>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-[var(--admin-border)] text-base font-semibold text-[var(--admin-ink-muted)] hover:bg-[var(--admin-surface-subtle)] hover:text-[var(--admin-ink)] transition"
            onClick={onClose}
            disabled={submitting}
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--admin-ink)]">Chế độ</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'MOCK' | 'LIVE')}
                className="admin-input w-full"
              >
                <option value="MOCK">MOCK (An toàn, không tốn quota)</option>
                <option value="LIVE">LIVE (Gọi thật, giới hạn ≤ 5 req)</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--admin-ink)]">Dịch vụ mục tiêu</label>
              <select
                value={mode === 'LIVE' ? 'FINAI' : service}
                disabled={mode === 'LIVE'}
                onChange={(e) => setService(e.target.value as any)}
                className="admin-input w-full"
              >
                <option value="LOAD_TEST">LOAD_TEST (Gateway tổng hợp)</option>
                <option value="FINAI">FINAI</option>
                <option value="OCR_GEMINI_FALLBACK">OCR_GEMINI_FALLBACK</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--admin-ink)]">Tổng request</label>
              <input
                type="number"
                min={1}
                max={mode === 'LIVE' ? 5 : 1000}
                value={mode === 'LIVE' ? Math.min(5, requests) : requests}
                onChange={(e) => setRequests(Number(e.target.value) || 1)}
                className="admin-input w-full"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--admin-ink)]">Đồng thời</label>
              <input
                type="number"
                min={1}
                max={mode === 'LIVE' ? 1 : 100}
                disabled={mode === 'LIVE'}
                value={mode === 'LIVE' ? 1 : concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value) || 1)}
                className="admin-input w-full"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--admin-ink)]">Thời lượng (giây)</label>
              <input
                type="number"
                min={1}
                max={mode === 'LIVE' ? 45 : 120}
                value={durationSeconds}
                onChange={(e) => setDurationSeconds(Number(e.target.value) || 1)}
                className="admin-input w-full"
              />
            </div>
          </div>

          <AdminBadge tone={mode === 'MOCK' ? 'emerald' : 'amber'}>
            {mode === 'MOCK'
              ? 'MOCK mô phỏng tải qua AI Gateway mà không tiêu tốn quota nhà cung cấp.'
              : 'LIVE chỉ cho phép tối đa 5 request tuần tự và yêu cầu xác thực Super Admin.'}
          </AdminBadge>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-[var(--admin-border)]">
            <button type="button" className="admin-btn-secondary px-4 py-1.5 text-xs" onClick={onClose} disabled={submitting}>
              Đóng
            </button>
            <button type="submit" className="admin-btn-primary px-4 py-1.5 text-xs" disabled={submitting}>
              {submitting ? 'Đang khởi chạy...' : 'Bắt đầu kiểm thử'}
            </button>
          </div>
        </form>
      </div>
    </AdminDialog>
  );
}
