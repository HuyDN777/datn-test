import { AdminBadge, AdminSurface } from '../AdminPrimitives';
import { type GatewayQuotaGroup } from '../../api/aiGatewayApi';
import {
  QuotaUsageChart,
  formatDateTime,
  formatNum,
} from './AiGatewayHelpers';

export function AiGatewayQuotaTab({
  groups,
  timeseries,
  configData,
  windowRange,
  onChangeWindow,
}: {
  groups: GatewayQuotaGroup[];
  timeseries: Record<string, any>[];
  configVersion: number;
  configData: Record<string, any>;
  windowRange: string;
  onChangeWindow: (w: string) => void;
  unlockToken: string | null;
  requireUnlock: (cb: (token: string) => void) => void;
  onReload: () => void;
  onNotify: (msg: string) => void;
}) {
  const activeOnly = groups.filter((g) => g.activeModel !== false);
  const visibleGroups = activeOnly.length > 0 ? activeOnly : groups;

  const primaryQuota = visibleGroups[0];
  const rpmCeiling = primaryQuota?.metrics?.rpm?.effectiveLimit ?? primaryQuota?.metrics?.rpm?.configuredLimit ?? primaryQuota?.metrics?.rpm?.limit ?? null;
  const tpmCeiling = primaryQuota?.metrics?.tpm?.effectiveLimit ?? primaryQuota?.metrics?.tpm?.configuredLimit ?? primaryQuota?.metrics?.tpm?.limit ?? null;
  const rpdCeiling = primaryQuota?.metrics?.rpd?.effectiveLimit ?? primaryQuota?.metrics?.rpd?.configuredLimit ?? primaryQuota?.metrics?.rpd?.limit ?? null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-6 flex flex-col gap-4">
          {visibleGroups.length === 0 ? (
            <AdminSurface className="flex-1 flex flex-col justify-center">
              <div className="py-6 text-center text-xs text-[var(--admin-ink-muted)]">
                Chưa có nhóm quota nào từ AI Gateway
              </div>
            </AdminSurface>
          ) : (
            visibleGroups.map((group) => {
              const items = [
                { key: 'rpm', title: 'RPM (Requests/Minute)', m: group.metrics?.rpm, color: 'bg-[#007f53]' },
                { key: 'tpm', title: 'TPM (Tokens/Minute)', m: group.metrics?.tpm, color: 'bg-[#007f53]' },
                { key: 'rpd', title: 'RPD (Requests/Day)', m: group.metrics?.rpd, color: 'bg-amber-500' },
              ];
              return (
                <AdminSurface
                  key={`${group.id}-${group.model}`}
                  className={visibleGroups.length === 1 ? 'flex-1 flex flex-col' : ''}
                >
                  <div className="flex flex-1 flex-col justify-between gap-4">
                    <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--admin-border)]">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-[var(--admin-border)] bg-white shadow-2xs dark:bg-slate-900">
                          <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
                            <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                            <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                          </svg>
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <h4 className="text-sm font-bold text-[var(--admin-ink)]">
                            {group.id} ({group.provider === 'GEMINI' ? 'Gemini' : group.provider || 'Gemini'})
                          </h4>
                          <p className="text-xs text-[var(--admin-ink-muted)]">
                            Nhóm: {group.id} · {group.aliases?.length ?? group.keyCount ?? 0} API Key ·{' '}
                            <span className="font-mono">{group.model || '—'}</span>
                          </p>
                        </div>
                      </div>
                      <AdminBadge tone={group.activeModel ? 'emerald' : 'slate'}>
                        {group.activeModel ? 'Đang hoạt động' : 'Dự phòng'}
                      </AdminBadge>
                    </div>

                    <div className="space-y-3.5">
                      {items.map(({ key, title, m, color }) => {
                        const usedVal = m?.observedUsage ?? m?.used ?? 0;
                        const limitVal = m?.effectiveLimit ?? m?.configuredLimit ?? m?.limit ?? null;
                        const pct = Math.min(100, Math.max(0, Number(m?.usagePercentage ?? 0)));
                        const barColor = pct >= 90 ? 'bg-rose-500' : pct >= 75 ? 'bg-amber-500' : color;
                        return (
                          <div key={key} className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                              <span className="font-semibold text-[var(--admin-ink)]">{title}</span>
                              <span className="tabular-nums font-bold text-[var(--admin-ink)]">
                                {formatNum(usedVal)} /{' '}
                                {limitVal != null ? `${formatNum(limitVal)} (${pct.toFixed(0)}%)` : 'Chưa cấu hình'}
                              </span>
                            </div>
                            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                              <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--admin-border)]">
                      <span className="text-[11px] text-[var(--admin-ink-muted)]">
                        {group.metrics?.rpd?.resetAt
                          ? `Reset RPD lúc: ${formatDateTime(group.metrics.rpd.resetAt)} (00:00 giờ Thái Bình Dương)`
                          : `Ngưỡng an toàn: ${configData?.safetyMarginPercent ?? 0}%`}
                      </span>
                    </div>
                  </div>
                </AdminSurface>
              );
            })
          )}
        </div>

        <AdminSurface className="lg:col-span-6 h-full">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-[var(--admin-ink)]">
                Biểu đồ sử dụng quota ({windowRange})
              </h4>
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
            <QuotaUsageChart
              series={timeseries}
              windowRange={windowRange}
              rpmLimit={rpmCeiling}
              tpmLimit={tpmCeiling}
              rpdLimit={rpdCeiling}
              height={235}
            />
          </div>
        </AdminSurface>
      </div>
    </div>
  );
}
