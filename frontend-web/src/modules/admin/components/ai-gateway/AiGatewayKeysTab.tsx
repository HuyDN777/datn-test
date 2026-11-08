import { useState } from 'react';
import { AdminBadge, AdminSurface, AdminNotice, AdminStatStrip } from '../AdminPrimitives';
import { AdminDialog } from '../AdminDialog';
import { aiGatewayApi, type GatewayKeyEntry, type GatewayMetricsSummary } from '../../api/aiGatewayApi';
import {
  formatMs,
  formatNum,
  formatPct,
  gatewayErrorMessage,
  keyStatusBadge,
} from './AiGatewayHelpers';

export function AiGatewayKeysTab({
  keys,
  metrics,
  configVersion,
  unlockToken,
  requireUnlock,
  onReload,
  onNotify,
}: {
  keys: GatewayKeyEntry[];
  metrics?: GatewayMetricsSummary;
  configVersion: number;
  unlockToken: string | null;
  requireUnlock: (cb: (token: string) => void) => void;
  onReload: () => void;
  onNotify: (msg: string) => void;
}) {
  const [editing, setEditing] = useState<GatewayKeyEntry | null>(null);
  const [label, setLabel] = useState('');
  const [weight, setWeight] = useState(100);
  const [note, setNote] = useState('');
  const [busyAlias, setBusyAlias] = useState<string | null>(null);
  const [probingAll, setProbingAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [probeResult, setProbeResult] = useState<string | null>(null);

  const activeCount = keys.filter((k) => k.credential.enabled !== false && k.credential.runtimeStatus !== 'INVALID').length;
  const groups = new Set(keys.map((k) => k.credential.quotaGroup).filter(Boolean)).size;
  const totalWeight = Math.max(
    1,
    keys.reduce((acc, k) => acc + (k.credential.enabled === false ? 0 : Number(k.credential.weight ?? 100)), 0),
  );

  const openEdit = (entry: GatewayKeyEntry) => {
    setEditing(entry);
    setLabel(entry.credential.label || entry.credential.id);
    setWeight(Number(entry.credential.weight ?? 100));
    setNote(entry.credential.note || '');
  };

  const handleToggle = (entry: GatewayKeyEntry) => {
    const nextEnabled = entry.credential.enabled === false;
    const run = async (token: string) => {
      try {
        setBusyAlias(entry.credential.id);
        await aiGatewayApi.toggleKeyStatus(entry.credential.id, configVersion, nextEnabled, token);
        onNotify(`${nextEnabled ? 'Đã bật' : 'Đã tắt'} API Key ${entry.credential.id}.`);
        onReload();
      } catch (err: unknown) {
        onNotify(gatewayErrorMessage(err, 'Không thể cập nhật trạng thái API Key.'));
      } finally {
        setBusyAlias(null);
      }
    };
    if (!unlockToken) requireUnlock(run);
    else run(unlockToken);
  };

  const handleProbe = (alias: string) => {
    const run = async (token: string) => {
      try {
        setBusyAlias(alias);
        const res = await aiGatewayApi.probeKey(alias, token);
        const ok = res?.ok !== false && !res?.errorCode;
        setProbeResult(
          `Kiểm tra ${alias}: ${ok ? 'Kết nối thành công' : `Lỗi (${res?.category || res?.errorCode || 'FAILED'})`}${res?.latencyMs ? ` · ${Math.round(res.latencyMs)} ms` : ''
          }`,
        );
        onReload();
      } catch (err: unknown) {
        setProbeResult(`Kiểm tra ${alias} thất bại: ${gatewayErrorMessage(err)}`);
      } finally {
        setBusyAlias(null);
      }
    };
    if (!unlockToken) requireUnlock(run);
    else run(unlockToken);
  };

  const handleProbeAll = () => {
    const run = async (token: string) => {
      try {
        setProbingAll(true);
        const res = await aiGatewayApi.probeAllKeys(token);
        const okCount = (res || []).filter(
          (r: { result?: { ok?: boolean }; errorCode?: string; status?: string }) =>
            r?.result?.ok !== false && !r?.errorCode && r?.status !== 'SKIPPED',
        ).length;
        setProbeResult(`Đã kiểm tra ${res?.length ?? 0} key: ${okCount} kết nối thành công.`);
        onReload();
      } catch (err: unknown) {
        setProbeResult(`Kiểm tra hàng loạt thất bại: ${gatewayErrorMessage(err)}`);
      } finally {
        setProbingAll(false);
      }
    };
    if (!unlockToken) requireUnlock(run);
    else run(unlockToken);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const run = async (token: string) => {
      try {
        setSaving(true);
        await aiGatewayApi.patchKey(
          editing.credential.id,
          configVersion,
          { label: label.trim(), weight: Math.max(1, Math.min(1000, weight)), note: note.trim() },
          token,
        );
        onNotify(`Đã cập nhật cấu hình phân phối tải cho ${editing.credential.id}.`);
        setEditing(null);
        onReload();
      } catch (err: unknown) {
        onNotify(gatewayErrorMessage(err, 'Không thể lưu cấu hình API Key.'));
      } finally {
        setSaving(false);
      }
    };
    if (!unlockToken) requireUnlock(run);
    else run(unlockToken);
  };

  return (
    <div className="space-y-4">
      <AdminStatStrip
        columns={5}
        variant="pastel"
        items={[
          { label: 'API Key hoạt động', value: `${activeCount}/${keys.length}`, tone: 'emerald', icon: 'shield' },
          { label: 'Quota Group', value: formatNum(groups), tone: 'violet', icon: 'wallet' },
          { label: 'Tổng lượt gọi', value: formatNum(metrics?.provider_attempts ?? 0), tone: 'sky', icon: 'trend' },
          { label: 'Độ trễ trung bình', value: formatMs(metrics?.average_provider_ms), tone: 'amber', icon: 'clock' },
          { label: 'Tỷ lệ thành công', value: formatPct(metrics?.success_rate, 2), tone: 'emerald', icon: 'check' },
        ]}
      />

      {probeResult && <AdminNotice tone="amber" message={probeResult} />}

      <AdminSurface>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--admin-ink)]">Danh sách API Key ({keys.length})</h3>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="admin-btn-secondary text-xs" onClick={handleProbeAll} disabled={probingAll}>
                {probingAll ? 'Đang kiểm tra...' : 'Kiểm tra tất cả'}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="admin-table w-full text-left text-xs [&_th]:!px-2 [&_td]:!px-2">
              <thead>
                <tr>
                  <th className="whitespace-nowrap">Tên / Nhãn</th>
                  <th className="whitespace-nowrap">Provider</th>
                  <th className="whitespace-nowrap">Project</th>
                  <th className="whitespace-nowrap">Model</th>
                  <th className="whitespace-nowrap">Phân bổ tải</th>
                  <th className="whitespace-nowrap text-right">Lượt gọi</th>
                  <th className="whitespace-nowrap text-right">Độ trễ TB</th>
                  <th className="whitespace-nowrap">Trạng thái</th>
                  <th className="whitespace-nowrap text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {keys.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-[var(--admin-ink-muted)]">
                      Chưa có API Key nào từ AI Gateway
                    </td>
                  </tr>
                ) : (
                  keys.map((entry) => {
                    const c = entry.credential;
                    const m = entry.metrics;
                    const badge = keyStatusBadge(c.enabled === false ? 'DISABLED' : c.runtimeStatus);
                    const w = Number(c.weight ?? 100);
                    const sharePct = c.enabled === false ? 0 : (w * 100) / totalWeight;
                    const isBusy = busyAlias === c.id;

                    return (
                      <tr key={c.id}>
                        <td>
                          <div className="font-semibold text-[var(--admin-ink)]">{c.id}</div>
                          {c.label && c.label !== c.id && (
                            <div className="text-[11px] text-[var(--admin-ink-muted)]">{c.label}</div>
                          )}
                        </td>
                        <td>
                          <AdminBadge tone="slate" dot={false}>{c.provider || 'GEMINI'}</AdminBadge>
                        </td>
                        <td className="text-[var(--admin-ink-secondary)]">{c.quotaGroup || '—'}</td>
                        <td className="font-mono text-[11px] text-[var(--admin-ink-secondary)] whitespace-nowrap">
                          {c.model ? (
                            <div>{c.model}</div>
                          ) : Array.isArray(c.models) && c.models.length > 0 ? (
                            <div className="flex flex-col gap-0.5">
                              {c.models.map((mName) => (
                                <span key={mName}>{mName}</span>
                              ))}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="min-w-[105px]">
                          <div className="flex items-center gap-2">
                            <span className="w-11 tabular-nums font-semibold">{sharePct.toFixed(1)}%</span>
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--admin-surface-subtle)]">
                              <div className="h-full rounded-full bg-[#007f53]" style={{ width: `${Math.min(100, sharePct)}%` }} />
                            </div>
                          </div>
                          <div className="text-[10.5px] text-[var(--admin-ink-muted)]">Trọng số: {w}</div>
                        </td>
                        <td className="text-right tabular-nums">{formatNum(m?.provider_attempts ?? 0)}</td>
                        <td className="text-right tabular-nums">{formatMs(m?.average_provider_ms)}</td>
                        <td className="whitespace-nowrap">
                          <AdminBadge tone={badge.tone}>{badge.label}</AdminBadge>
                          {c.cooldownRemainingSeconds ? (
                            <div className="mt-0.5 text-[10.5px] text-amber-600">
                              Cooldown: {Math.ceil(c.cooldownRemainingSeconds)}s
                            </div>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                            <button
                              type="button"
                              className="admin-btn-secondary px-2 py-1 text-[11px] whitespace-nowrap shrink-0"
                              disabled={isBusy}
                              onClick={() => handleProbe(c.id)}
                              title="Kiểm tra kết nối"
                            >
                              Kiểm tra
                            </button>
                            <button
                              type="button"
                              className="admin-btn-secondary px-2 py-1 text-[11px] whitespace-nowrap shrink-0"
                              disabled={isBusy}
                              onClick={() => openEdit(entry)}
                              title="Sửa trọng số & nhãn"
                            >
                              Sửa
                            </button>
                            <button
                              type="button"
                              className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition whitespace-nowrap shrink-0 ${c.enabled === false
                                ? 'border-emerald-500/40 text-[#007f53] hover:bg-emerald-500/10'
                                : 'border-rose-500/40 text-rose-600 hover:bg-rose-500/10'
                                }`}
                              disabled={isBusy}
                              onClick={() => handleToggle(entry)}
                            >
                              {c.enabled === false ? 'Bật' : 'Tắt'}
                            </button>
                          </div>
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

      {editing && (
        <AdminDialog
          label={`Cấu hình API Key: ${editing.credential.id}`}
          onClose={() => setEditing(null)}
          pending={saving}
        >
          <div className="admin-dialog-header">
            <h3>Cấu hình API Key: {editing.credential.id}</h3>
            <button type="button" className="admin-icon-button" onClick={() => setEditing(null)} disabled={saving}>×</button>
          </div>
          <form onSubmit={handleSaveEdit} className="admin-dialog-body space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">Nhãn hiển thị</label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="admin-input w-full"
                placeholder="VD: FinAI Primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">
                Trọng số phân phối tải (1 – 1000)
              </label>
              <input
                type="number"
                min={1}
                max={1000}
                value={weight}
                onChange={(e) => setWeight(Number(e.target.value) || 1)}
                className="admin-input w-full"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--admin-ink)]">Ghi chú</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="admin-input w-full"
                placeholder="Ghi chú vận hành..."
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="admin-btn-secondary" onClick={() => setEditing(null)} disabled={saving}>
                Hủy
              </button>
              <button type="submit" className="admin-btn-primary" disabled={saving}>
                {saving ? 'Đang lưu...' : 'Lưu cấu hình'}
              </button>
            </div>
          </form>
        </AdminDialog>
      )}
    </div>
  );
}
