import { useState } from 'react';
import { AdminBadge, AdminSurface, AdminStatStrip } from '../AdminPrimitives';
import { FinanceIcon } from '../../../core/components/FinanceIcon';
import {
  aiGatewayApi,
  type GatewayAlertItem,
  type GatewayOverviewResponse,
} from '../../api/aiGatewayApi';
import {
  ALERT_TYPE_LABELS,
  KeyDistributionDonut,
  TrafficAreaChart,
  alertStatusBadge,
  formatAlertScope,
  formatDateTime,
  formatMs,
  formatNum,
  formatPct,
  gatewayErrorMessage,
  keyStatusBadge,
  severityBadge,
} from './AiGatewayHelpers';

export function AiGatewayOverviewTab({
  overview,
  timeseries,
  keyDist,
  serviceDist,
  recentAlerts,
  windowRange,
  onChangeWindow,
  onGoAlerts,
  onGoQuota,
  unlockToken,
  requireUnlock,
  onReload,
  onNotify,
}: {
  overview: GatewayOverviewResponse | null;
  timeseries: Record<string, any>[];
  keyDist: Record<string, any>[];
  serviceDist: Record<string, any>[];
  recentAlerts: GatewayAlertItem[];
  windowRange: string;
  onChangeWindow: (w: string) => void;
  onGoAlerts: () => void;
  onGoQuota: () => void;
  unlockToken: string | null;
  requireUnlock: (cb: (token: string) => void) => void;
  onReload: () => void;
  onNotify: (msg: string) => void;
}) {
  const [probing, setProbing] = useState(false);
  const [probeSummary, setProbeSummary] = useState<
    { alias: string; ok: boolean; latencyMs?: number; detail?: string }[] | null
  >(null);

  const handleProbeAll = () => {
    const run = async (token: string) => {
      try {
        setProbing(true);
        const res = await aiGatewayApi.probeAllKeys(token);
        const items = (res || []).map((r: any) => {
          const ok = r?.status !== 'SKIPPED' && r?.result?.ok !== false && !r?.errorCode && !r?.result?.errorCode;
          return {
            alias: String(r?.alias || '—'),
            ok,
            latencyMs: r?.result?.latencyMs,
            detail: r?.status === 'SKIPPED' ? 'Đã bỏ qua' : r?.errorCode || r?.result?.category || (ok ? 'Sống' : 'Lỗi'),
          };
        });
        setProbeSummary(items);
        const okCount = items.filter((i) => i.ok).length;
        onNotify(`Đã kiểm tra ${items.length} API Key: ${okCount} Online.`);
        onReload();
      } catch (err: any) {
        onNotify(gatewayErrorMessage(err, 'Không thể kiểm tra kết nối API Key.'));
      } finally {
        setProbing(false);
      }
    };
    if (!unlockToken) requireUnlock(run);
    else run(unlockToken);
  };
  const gateway = overview?.gateway;
  const metrics = overview?.metrics;
  const keys = gateway?.keys ?? [];
  const onlineKeys = keys.filter((k) => k.enabled !== false && k.runtimeStatus !== 'INVALID' && k.runtimeStatus !== 'UNAVAILABLE').length;
  const totalRequests = Number(metrics?.provider_attempts ?? 0);
  const finaiCount = Number(serviceDist.find((s) => s.dimension === 'FINAI')?.provider_attempts ?? 0);
  const ocrCount = Number(serviceDist.find((s) => s.dimension === 'OCR_GEMINI_FALLBACK')?.provider_attempts ?? 0);
  const serviceTotal = Math.max(1, finaiCount + ocrCount);

  const primaryGroup =
    gateway?.quotaGroups?.find((g) => g.activeModel) ??
    gateway?.quotaGroups?.find(
      (g) =>
        g.metrics?.rpm?.effectiveLimit != null ||
        g.metrics?.rpd?.effectiveLimit != null ||
        Number(g.metrics?.rpd?.observedUsage ?? 0) > 0,
    ) ??
    gateway?.quotaGroups?.[0];
  const rpm = primaryGroup?.metrics?.rpm;
  const tpm = primaryGroup?.metrics?.tpm;
  const rpd = primaryGroup?.metrics?.rpd;

  return (
    <div className="space-y-4">
      <AdminStatStrip
        columns={5}
        variant="pastel"
        items={[
          {
            label: 'API khả dụng',
            value: `${onlineKeys}/${keys.length}`,
            meta: gateway?.gatewayStatus === 'DOWN' ? 'Gateway mất kết nối' : 'Key đang sẵn sàng',
            tone: gateway?.gatewayStatus === 'DOWN' ? 'rose' : 'emerald',
            icon: 'shield',
          },
          {
            label: 'Tổng request',
            value: formatNum(totalRequests),
            meta: `${formatNum(metrics?.logical_requests)} logical · ${formatNum(metrics?.retries)} retry`,
            tone: 'amber',
            icon: 'trend',
          },
          {
            label: 'Tỷ lệ thành công',
            value: formatPct(metrics?.success_rate),
            meta: `${formatNum(metrics?.successes)} thành công · ${formatNum(metrics?.failures)} lỗi`,
            tone: 'emerald',
            icon: 'check',
          },
          {
            label: 'Độ trễ trung bình',
            value: formatMs(metrics?.average_provider_ms),
            meta: `P50: ${formatMs(metrics?.p50_provider_ms)} · P95: ${formatMs(metrics?.p95_provider_ms)} · P99: ${formatMs(metrics?.p99_provider_ms)}`,
            tone: 'sky',
            icon: 'clock',
          },
          {
            label: 'Đang xử lý',
            value: formatNum(gateway?.inflight ?? 0),
            meta: `Đang chờ: ${formatNum(gateway?.queued ?? 0)} · Đỉnh: ${formatNum(metrics?.peak_group_concurrency ?? 0)}`,
            tone: 'violet',
            icon: 'bot',
          },
        ]}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <AdminSurface className="lg:col-span-7">
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[var(--admin-ink)]">Lưu lượng sử dụng AI theo thời gian</h3>
              <select
                value={windowRange}
                onChange={(e) => onChangeWindow(e.target.value)}
                className="admin-input h-8 px-2.5 text-xs"
              >
                <option value="all">Tất cả</option>
                <option value="1h">1 giờ</option>
                <option value="24h">24 giờ</option>
                <option value="7d">7 ngày</option>
                <option value="30d">30 ngày</option>
              </select>
            </div>
            <TrafficAreaChart series={timeseries} />
          </div>
        </AdminSurface>

        <AdminSurface className="lg:col-span-5">
          <div className="space-y-3.5">
            <h3 className="text-sm font-bold text-[var(--admin-ink)]">Phân bổ tải giữa các API Key</h3>
            <KeyDistributionDonut rows={keyDist} totalRequests={totalRequests} />
          </div>
        </AdminSurface>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <AdminSurface className="lg:col-span-7">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[var(--admin-ink)]">
                Quota sử dụng {primaryGroup ? `— ${primaryGroup.id}` : ''}
              </h3>
              <div className="flex items-center gap-2">
                {primaryGroup && (
                  <AdminBadge tone="emerald">{primaryGroup.aliases?.length ?? primaryGroup.keyCount ?? keys.length} key</AdminBadge>
                )}
                <button type="button" onClick={onGoQuota} className="text-xs font-semibold text-[#007f53] hover:underline">
                  Cấu hình →
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                { label: 'RPM', metric: rpm },
                { label: 'TPM', metric: tpm },
                { label: 'RPD', metric: rpd },
              ].map(({ label, metric }) => {
                const usedVal = metric?.observedUsage ?? metric?.used ?? 0;
                const limitVal = metric?.effectiveLimit ?? metric?.configuredLimit ?? metric?.limit ?? null;
                const pct = Math.min(100, Math.max(0, Number(metric?.usagePercentage ?? 0)));
                const barColor = pct >= 90 ? 'bg-rose-500' : pct >= 75 ? 'bg-amber-500' : 'bg-[#007f53]';
                return (
                  <div key={label} className="rounded-xl border border-[var(--admin-border)] p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-[var(--admin-ink-secondary)]">
                      <span>{label}</span>
                      <span>{limitVal != null ? `${pct.toFixed(0)}%` : '—'}</span>
                    </div>
                    <div className="text-xs font-bold tabular-nums text-[var(--admin-ink)]">
                      {formatNum(usedVal)} / {limitVal != null ? formatNum(limitVal) : 'Chưa cấu hình'}
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--admin-surface-subtle)]">
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </AdminSurface>

        <AdminSurface className="lg:col-span-5">
          <div className="space-y-3.5">
            <h3 className="text-sm font-bold text-[var(--admin-ink)]">Tỷ lệ sử dụng theo dịch vụ</h3>
            <div className="space-y-3">
              {[
                { name: 'FinAI', count: finaiCount, color: 'bg-[#007f53]' },
                { name: 'OCR (Gemini fallback)', count: ocrCount, color: 'bg-sky-500' },
              ].map((item) => {
                const pct = finaiCount + ocrCount > 0 ? (item.count * 100) / serviceTotal : 0;
                return (
                  <div key={item.name} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--admin-ink)]">{item.name}</span>
                      <span className="tabular-nums text-[var(--admin-ink-secondary)]">
                        {formatNum(item.count)} request ({pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--admin-surface-subtle)]">
                      <div className={`h-full rounded-full ${item.color}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </AdminSurface>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <AdminSurface className="lg:col-span-7">
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[var(--admin-ink)]">Trạng thái từng API Key</h3>
              <button
                type="button"
                onClick={handleProbeAll}
                disabled={probing}
                className="admin-btn-primary px-3 py-1.5 text-xs"
              >
                {probing ? 'Đang kiểm tra...' : 'Kiểm tra sống'}
              </button>
            </div>
            {probeSummary && (
              <div className="flex flex-wrap gap-2 rounded-xl border border-[var(--admin-border)] bg-[var(--admin-surface-subtle)] p-2.5 text-xs">
                {probeSummary.map((item) => (
                  <AdminBadge key={item.alias} tone={item.ok ? 'emerald' : 'rose'}>
                    {item.alias}: {item.ok ? `Online${item.latencyMs ? ` (${Math.round(item.latencyMs)}ms)` : ''}` : item.detail}
                  </AdminBadge>
                ))}
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="admin-table w-full text-left text-xs [&_th]:!px-2 [&_td]:!px-2 [&_th]:!py-2 [&_td]:!py-2">
                <thead>
                  <tr>
                    <th className="whitespace-nowrap">Key</th>
                    <th className="whitespace-nowrap">Project / Group</th>
                    <th className="whitespace-nowrap text-right">Request</th>
                    <th className="whitespace-nowrap text-right">Độ trễ TB</th>
                    <th className="whitespace-nowrap text-right">Tỷ lệ lỗi</th>
                    <th className="whitespace-nowrap">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-[var(--admin-ink-muted)]">
                        Không có API Key nào được cấu hình
                      </td>
                    </tr>
                  ) : (
                    keys.map((k) => {
                      const stat = keyDist.find((d) => d.dimension === k.id);
                      const attempts = Number(stat?.provider_attempts ?? 0);
                      const failures = Number(stat?.failures ?? 0);
                      const errPct = attempts > 0 ? (failures * 100) / attempts : 0;
                      const badge = keyStatusBadge(k.enabled === false ? 'DISABLED' : k.runtimeStatus);
                      return (
                        <tr key={k.id}>
                          <td className="whitespace-nowrap font-semibold text-[var(--admin-ink)]">
                            <span className="inline-flex items-center gap-2">
                              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-500/12 text-[#007f53] dark:text-emerald-300">
                                <FinanceIcon name="shield" size={12} />
                              </span>
                              <span>{k.label || k.id}</span>
                            </span>
                          </td>
                          <td className="whitespace-nowrap text-[var(--admin-ink-secondary)]">{k.quotaGroup || '—'}</td>
                          <td className="whitespace-nowrap text-right tabular-nums">{formatNum(attempts)}</td>
                          <td className="whitespace-nowrap text-right tabular-nums">{formatMs(stat?.average_provider_ms)}</td>
                          <td className={`whitespace-nowrap text-right tabular-nums font-medium ${errPct > 0 ? 'text-rose-600' : 'text-[var(--admin-ink-secondary)]'}`}>
                            {errPct.toFixed(1)}%
                          </td>
                          <td className="whitespace-nowrap">
                            <AdminBadge tone={badge.tone}>{badge.label}</AdminBadge>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </AdminSurface>

        <AdminSurface className="lg:col-span-5">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[var(--admin-ink)]">Cảnh báo & Sự kiện gần đây</h3>
              <button type="button" onClick={onGoAlerts} className="text-xs font-semibold text-[#007f53] hover:underline">
                Xem tất cả →
              </button>
            </div>
            <div className="space-y-2">
              {recentAlerts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--admin-border)] p-4 text-center text-xs text-[var(--admin-ink-muted)]">
                  Hệ thống ổn định, chưa có cảnh báo mới
                </div>
              ) : (
                recentAlerts.slice(0, 4).map((al) => {
                  const sev = severityBadge(al.severity);
                  const st = alertStatusBadge(al.status);
                  return (
                    <div
                      key={al.id}
                      className="flex items-start justify-between gap-2 rounded-xl border border-[var(--admin-border)] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <AdminBadge tone={sev.tone}>{sev.label}</AdminBadge>
                          <span className="truncate font-semibold text-[var(--admin-ink)]">
                            {ALERT_TYPE_LABELS[al.type] || al.title || al.type}
                          </span>
                        </div>
                        <p className="truncate text-[11px] text-[var(--admin-ink-muted)]">
                          {formatAlertScope(al)} · {formatDateTime(al.last_detected_at || al.first_detected_at || al.created_at)}
                        </p>
                      </div>
                      <AdminBadge tone={st.tone} dot={false}>{st.label}</AdminBadge>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </AdminSurface>
      </div>
    </div>
  );
}
