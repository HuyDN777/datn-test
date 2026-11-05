import { useEffect, useState } from 'react';
import { AdminBadge, AdminSurface } from '../AdminPrimitives';
import { aiGatewayApi, type GatewayConfigResponse } from '../../api/aiGatewayApi';
import { formatDateTime, gatewayErrorMessage } from './AiGatewayHelpers';

type ConfigSection = 'general' | 'alerts' | 'retention' | 'versions';

export function AiGatewayConfigTab({
  configRes,
  versions,
  unlockToken,
  requireUnlock,
  onReload,
  onNotify,
}: {
  configRes: GatewayConfigResponse | null;
  versions: any[];
  unlockToken: string | null;
  requireUnlock: (cb: (token: string) => void) => void;
  onReload: () => void;
  onNotify: (msg: string) => void;
}) {
  const [section, setSection] = useState<ConfigSection>('general');
  const desired = configRes?.configuration?.desired;
  const runtime = configRes?.runtime ?? {};
  const cfg = desired?.config ?? {};
  const version = desired?.version ?? 0;

  const [safetyMarginPercent, setSafetyMarginPercent] = useState<number>(0);
  const [quotaWarningPercent, setQuotaWarningPercent] = useState<number>(80);
  const [quotaCriticalPercent, setQuotaCriticalPercent] = useState<number>(95);
  const [latencyWarningMs, setLatencyWarningMs] = useState<string>('');
  const [errorWarningPercent, setErrorWarningPercent] = useState<string>('');
  const [queueWarningMs, setQueueWarningMs] = useState<string>('');
  const [historyDays, setHistoryDays] = useState<number>(35);
  const [alertDays, setAlertDays] = useState<number>(60);
  const [loadTestDays, setLoadTestDays] = useState<number>(30);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSafetyMarginPercent(Number(cfg.safetyMarginPercent ?? 0));
    setQuotaWarningPercent(Number(cfg.quotaWarningPercent ?? 80));
    setQuotaCriticalPercent(Number(cfg.quotaCriticalPercent ?? 95));
    setLatencyWarningMs(cfg.latencyWarningMs != null ? String(cfg.latencyWarningMs) : '');
    setErrorWarningPercent(cfg.errorWarningPercent != null ? String(cfg.errorWarningPercent) : '');
    setQueueWarningMs(cfg.queueWarningMs != null ? String(cfg.queueWarningMs) : '');
    setHistoryDays(Number(cfg.historyDays ?? 35));
    setAlertDays(Number(cfg.alertDays ?? 60));
    setLoadTestDays(Number(cfg.loadTestDays ?? 30));
  }, [desired?.version]);

  const handleSave = () => {
    const run = async (token: string) => {
      try {
        setSaving(true);
        const payload = {
          ...cfg,
          safetyMarginPercent,
          quotaWarningPercent,
          quotaCriticalPercent,
          latencyWarningMs: latencyWarningMs.trim() ? Number(latencyWarningMs) : null,
          errorWarningPercent: errorWarningPercent.trim() ? Number(errorWarningPercent) : null,
          queueWarningMs: queueWarningMs.trim() ? Number(queueWarningMs) : null,
          historyDays,
          alertDays,
          loadTestDays,
        };
        await aiGatewayApi.patchConfig(version, payload, token);
        onNotify('Đã lưu và áp dụng cấu hình AI Gateway.');
        onReload();
      } catch (err: any) {
        onNotify(gatewayErrorMessage(err, 'Không thể lưu cấu hình AI Gateway.'));
      } finally {
        setSaving(false);
      }
    };
    if (!unlockToken) requireUnlock(run);
    else run(unlockToken);
  };

  const handleReset = () => {
    const run = async (token: string) => {
      try {
        setSaving(true);
        await aiGatewayApi.resetConfig(version, token);
        onNotify('Đã khôi phục cấu hình mặc định.');
        onReload();
      } catch (err: any) {
        onNotify(gatewayErrorMessage(err, 'Không thể khôi phục cấu hình mặc định.'));
      } finally {
        setSaving(false);
      }
    };
    if (!unlockToken) requireUnlock(run);
    else run(unlockToken);
  };

  const handleRollback = (targetVersion: number) => {
    const run = async (token: string) => {
      try {
        setSaving(true);
        await aiGatewayApi.rollbackConfig(version, targetVersion, token);
        onNotify(`Đã khôi phục về phiên bản v${targetVersion}.`);
        onReload();
      } catch (err: any) {
        onNotify(gatewayErrorMessage(err, 'Không thể rollback phiên bản.'));
      } finally {
        setSaving(false);
      }
    };
    if (!unlockToken) requireUnlock(run);
    else run(unlockToken);
  };

  const menuItems: { id: ConfigSection; label: string }[] = [
    { id: 'general', label: 'Điều phối & Giới hạn' },
    { id: 'alerts', label: 'Ngưỡng cảnh báo' },
    { id: 'retention', label: 'Lưu trữ & Lịch sử' },
    { id: 'versions', label: 'Phiên bản cấu hình' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[var(--admin-ink)]">Cấu hình AI Gateway</h3>
          <p className="text-xs text-[var(--admin-ink-muted)]">
            Phiên bản hiện tại: <strong>v{version}</strong> · Trạng thái áp dụng:{' '}
            <AdminBadge tone={configRes?.configuration?.status === 'APPLIED' ? 'emerald' : 'amber'} dot={false}>
              {configRes?.configuration?.status || 'UNKNOWN'}
            </AdminBadge>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="admin-btn-secondary text-xs" onClick={handleReset} disabled={saving}>
            Khôi phục mặc định
          </button>
          <button type="button" className="admin-btn-primary text-xs" onClick={handleSave} disabled={saving}>
            {saving ? 'Đang lưu...' : 'Lưu cấu hình'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <AdminSurface className="lg:col-span-3 p-2 h-fit space-y-1">
          {menuItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`flex w-full items-center rounded-xl px-3 py-2 text-left text-xs font-semibold transition ${
                section === item.id
                  ? 'bg-emerald-500/12 text-[#007f53] dark:text-emerald-300'
                  : 'text-[var(--admin-ink-secondary)] hover:bg-[var(--admin-surface-subtle)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </AdminSurface>

        <AdminSurface className="lg:col-span-9">
          <div className="space-y-4">
          {section === 'general' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                    Thuật toán cân bằng tải
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={String(runtime.algorithm || 'Quota-Aware Weighted Least Connections')}
                    className="admin-input w-full opacity-80"
                  />
                  <p className="mt-1 text-[11px] text-[var(--admin-ink-muted)]">
                    Cân bằng tải theo request đang xử lý, quota còn lại, độ trễ và trọng số.
                  </p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                    Biên an toàn Quota (Safety Margin %)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={safetyMarginPercent}
                    onChange={(e) => setSafetyMarginPercent(Number(e.target.value) || 0)}
                    className="admin-input w-full"
                  />
                </div>
              </div>

              <div className="border-t border-[var(--admin-border)] pt-4">
                <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-[var(--admin-ink-muted)]">
                  Tham số vận hành Runtime (Quản lý qua môi trường Gateway)
                </h4>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {[
                    { label: 'Giới hạn hàng đợi (Queue)', value: runtime.queueSize ?? '—' },
                    { label: 'Thời gian chờ hàng đợi', value: runtime.queueSeconds != null ? `${runtime.queueSeconds}s` : '—' },
                    { label: 'Timeout Provider', value: runtime.providerTimeoutSeconds != null ? `${runtime.providerTimeoutSeconds}s` : '—' },
                    { label: 'Số lần retry tối đa', value: runtime.maxAttempts ?? '—' },
                    { label: 'Ngưỡng mở Circuit Breaker', value: runtime.circuitFailureThreshold ?? '—' },
                    { label: 'Thời gian Cooldown / Probe', value: runtime.halfOpenProbeLimit ?? '—' },
                  ].map((item) => (
                    <div key={item.label} className="rounded-xl border border-[var(--admin-border)] p-3">
                      <div className="text-[11px] text-[var(--admin-ink-muted)]">{item.label}</div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums text-[var(--admin-ink)]">
                        {String(item.value)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {section === 'alerts' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                  Ngưỡng cảnh báo Quota (%)
                </label>
                <input
                  type="number"
                  min={10}
                  max={99}
                  value={quotaWarningPercent}
                  onChange={(e) => setQuotaWarningPercent(Number(e.target.value) || 80)}
                  className="admin-input w-full"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                  Ngưỡng nghiêm trọng Quota (%)
                </label>
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={quotaCriticalPercent}
                  onChange={(e) => setQuotaCriticalPercent(Number(e.target.value) || 95)}
                  className="admin-input w-full"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                  Ngưỡng cảnh báo độ trễ P95 (ms)
                </label>
                <input
                  type="number"
                  min={100}
                  value={latencyWarningMs}
                  onChange={(e) => setLatencyWarningMs(e.target.value)}
                  placeholder="Để trống nếu không giới hạn"
                  className="admin-input w-full"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                  Ngưỡng cảnh báo tỷ lệ lỗi (%)
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={errorWarningPercent}
                  onChange={(e) => setErrorWarningPercent(e.target.value)}
                  placeholder="Để trống nếu không giới hạn"
                  className="admin-input w-full"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                  Ngưỡng cảnh báo thời gian chờ hàng đợi (ms)
                </label>
                <input
                  type="number"
                  min={50}
                  value={queueWarningMs}
                  onChange={(e) => setQueueWarningMs(e.target.value)}
                  placeholder="Để trống nếu không giới hạn"
                  className="admin-input w-full"
                />
              </div>
            </div>
          )}

          {section === 'retention' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                  Lưu lịch sử gọi API (ngày)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={historyDays}
                  onChange={(e) => setHistoryDays(Number(e.target.value) || 35)}
                  className="admin-input w-full"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                  Lưu lịch sử cảnh báo (ngày)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={alertDays}
                  onChange={(e) => setAlertDays(Number(e.target.value) || 60)}
                  className="admin-input w-full"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                  Lưu lịch sử kiểm thử tải (ngày)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={loadTestDays}
                  onChange={(e) => setLoadTestDays(Number(e.target.value) || 30)}
                  className="admin-input w-full"
                />
              </div>
            </div>
          )}

          {section === 'versions' && (
            <div className="overflow-x-auto">
              <table className="admin-table w-full text-left text-xs">
                <thead>
                  <tr>
                    <th>Phiên bản</th>
                    <th>Loại thay đổi</th>
                    <th>Thời gian</th>
                    <th className="text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {versions.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-[var(--admin-ink-muted)]">
                        Chưa có lịch sử phiên bản cấu hình
                      </td>
                    </tr>
                  ) : (
                    versions.map((v) => (
                      <tr key={v.version}>
                        <td className="font-bold text-[var(--admin-ink)]">v{v.version}</td>
                        <td>{v.changeType}</td>
                        <td className="text-[var(--admin-ink-secondary)]">{formatDateTime(v.createdAt)}</td>
                        <td className="text-right">
                          {v.version === version ? (
                            <AdminBadge tone="emerald">Đang dùng</AdminBadge>
                          ) : (
                            <button
                              type="button"
                              className="admin-btn-secondary px-2.5 py-1 text-[11px]"
                              onClick={() => handleRollback(v.version)}
                              disabled={saving}
                            >
                              Khôi phục
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </AdminSurface>
      </div>
    </div>
  );
}
