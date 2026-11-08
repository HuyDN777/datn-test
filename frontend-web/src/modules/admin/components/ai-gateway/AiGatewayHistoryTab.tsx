import { useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import { AdminBadge, AdminSurface } from '../AdminPrimitives';
import { AdminDialog } from '../AdminDialog';
import {
  aiGatewayApi,
  type GatewayHistoryItem,
  type GatewayKeyEntry,
  type GatewayLoadTestJob,
} from '../../api/aiGatewayApi';
import {
  formatDateTime,
  formatMs,
  formatNum,
  gatewayErrorMessage,
} from './AiGatewayHelpers';

export function AiGatewayHistoryTab({
  historyRows,
  totalElements,
  page,
  size,
  keys,
  loadTests,
  filters,
  onChangeFilters,
  onChangePage,
  unlockToken,
  requireUnlock,
  onReload,
  onNotify,
}: {
  historyRows: GatewayHistoryItem[];
  totalElements: number;
  page: number;
  size: number;
  keys: GatewayKeyEntry[];
  loadTests: GatewayLoadTestJob[];
  filters: { window: string; service: string; alias: string; eventType: string };
  onChangeFilters: (next: { window: string; service: string; alias: string; eventType: string }) => void;
  onChangePage: (p: number) => void;
  unlockToken: string | null;
  requireUnlock: (cb: (token: string) => void) => void;
  onReload: () => void;
  onNotify: (msg: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [selectedEvent, setSelectedEvent] = useState<GatewayHistoryItem | null>(null);
  const [exporting, setExporting] = useState(false);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return historyRows;
    return historyRows.filter((r) =>
      [r.request_id, r.alias, r.model, r.service, r.outcome, String(r.http_status ?? '')]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [historyRows, search]);

  const totalPages = Math.max(1, Math.ceil(totalElements / size));

  const handleExportExcel = async () => {
    try {
      setExporting(true);
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('LichSuAIGateway');
      ws.columns = [
        { header: 'Thời gian', key: 'completed_at', width: 22 },
        { header: 'Dịch vụ', key: 'service', width: 20 },
        { header: 'API Key', key: 'alias', width: 16 },
        { header: 'Model', key: 'model', width: 24 },
        { header: 'Token vào', key: 'input_tokens', width: 12 },
        { header: 'Token ra', key: 'output_tokens', width: 12 },
        { header: 'Độ trễ (ms)', key: 'provider_ms', width: 14 },
        { header: 'Kết quả', key: 'outcome', width: 14 },
        { header: 'HTTP Status', key: 'http_status', width: 12 },
        { header: 'Lần thử', key: 'attempt', width: 10 },
        { header: 'Fallback từ', key: 'fallback_from', width: 16 },
        { header: 'Request ID', key: 'request_id', width: 32 },
      ];
      visibleRows.forEach((r) => {
        ws.addRow({
          completed_at: formatDateTime(r.completed_at),
          service: r.service || '—',
          alias: r.alias || '—',
          model: r.model || '—',
          input_tokens: r.input_tokens ?? 0,
          output_tokens: r.output_tokens ?? 0,
          provider_ms: r.provider_ms != null ? Math.round(r.provider_ms) : '',
          outcome: r.outcome || '—',
          http_status: r.http_status ?? '',
          attempt: r.attempt ?? 1,
          fallback_from: r.fallback_from || '',
          request_id: r.request_id || '',
        });
      });
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ai-gateway-history-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Đã xuất file Excel lịch sử AI Gateway.');
    } catch (err: any) {
      onNotify(gatewayErrorMessage(err, 'Không thể xuất file Excel.'));
    } finally {
      setExporting(false);
    }
  };

  const handleCancelLoadTest = (job: GatewayLoadTestJob) => {
    const run = async (token: string | null) => {
      try {
        await aiGatewayApi.cancelLoadTest(job.id, token);
        onNotify('Đã gửi yêu cầu hủy tác vụ kiểm thử.');
        onReload();
      } catch (err: any) {
        onNotify(gatewayErrorMessage(err, 'Không thể hủy tác vụ kiểm thử.'));
      }
    };
    if (job.mode === 'LIVE' && !unlockToken) requireUnlock(run);
    else run(unlockToken);
  };

  return (
    <div className="space-y-4">
      <AdminSurface>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--admin-ink)]">Lịch sử sử dụng AI API</h3>
            <button type="button" onClick={handleExportExcel} disabled={exporting} className="admin-btn-primary text-xs">
              {exporting ? 'Đang xuất...' : 'Xuất Excel (.xlsx)'}
            </button>
          </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm Request ID, Key, Model..."
            className="admin-input h-8 text-xs"
          />
          <select
            value={filters.service}
            onChange={(e) => onChangeFilters({ ...filters, service: e.target.value })}
            className="admin-input h-8 text-xs"
          >
            <option value="">Dịch vụ: Tất cả</option>
            <option value="FINAI">FinAI</option>
            <option value="OCR_GEMINI_FALLBACK">OCR (Gemini fallback)</option>
            <option value="HEALTH_CHECK">Health Check</option>
            <option value="LOAD_TEST">Load Test</option>
          </select>
          <select
            value={filters.alias}
            onChange={(e) => onChangeFilters({ ...filters, alias: e.target.value })}
            className="admin-input h-8 text-xs"
          >
            <option value="">API Key: Tất cả</option>
            {keys.map((k) => (
              <option key={k.credential.id} value={k.credential.id}>
                {k.credential.id}
              </option>
            ))}
          </select>
          <select
            value={filters.eventType}
            onChange={(e) => onChangeFilters({ ...filters, eventType: e.target.value })}
            className="admin-input h-8 text-xs"
          >
            <option value="">Kết quả: Tất cả</option>
            <option value="REQUEST_SUCCESS">Thành công</option>
            <option value="REQUEST_FAILED">Thất bại</option>
            <option value="RATE_LIMITED">Lỗi 429 / Quota</option>
            <option value="RETRY">Có Retry</option>
            <option value="KEY_FALLBACK">Có Fallback</option>
            <option value="TIMEOUT">Timeout</option>
          </select>
          <select
            value={filters.window}
            onChange={(e) => onChangeFilters({ ...filters, window: e.target.value })}
            className="admin-input h-8 text-xs"
          >
            <option value="all">Thời gian: Tất cả</option>
            <option value="1h">1 giờ gần nhất</option>
            <option value="24h">24 giờ gần nhất</option>
            <option value="7d">7 ngày gần nhất</option>
            <option value="30d">30 ngày gần nhất</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="admin-table w-full text-left text-xs">
            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Nguồn</th>
                <th>API Key</th>
                <th>Model</th>
                <th className="text-right">Tokens (In/Out)</th>
                <th className="text-right">Độ trễ</th>
                <th>Retry / Fallback</th>
                <th>Kết quả</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[var(--admin-ink-muted)]">
                    Không có lịch sử gọi API nào phù hợp
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => {
                  const ok = row.outcome === 'success';
                  return (
                    <tr
                      key={row.event_id}
                      onClick={() => setSelectedEvent(row)}
                      className="cursor-pointer hover:bg-[var(--admin-surface-subtle)]"
                    >
                      <td className="whitespace-nowrap text-[var(--admin-ink-secondary)]">
                        {formatDateTime(row.completed_at)}
                      </td>
                      <td>
                        <AdminBadge tone={row.service === 'OCR_GEMINI_FALLBACK' ? 'sky' : 'emerald'} dot={false}>
                          {row.service || 'FINAI'}
                        </AdminBadge>
                      </td>
                      <td className="font-semibold text-[var(--admin-ink)]">{row.alias || '—'}</td>
                      <td className="font-mono text-[11px] text-[var(--admin-ink-secondary)]">{row.model || '—'}</td>
                      <td className="text-right tabular-nums">
                        {formatNum(row.input_tokens)} / {formatNum(row.output_tokens)}
                      </td>
                      <td className="text-right tabular-nums">{formatMs(row.provider_ms)}</td>
                      <td className="text-[11px] text-[var(--admin-ink-secondary)]">
                        {row.attempt && row.attempt > 1 ? `Retry #${row.attempt}` : '—'}
                        {row.fallback_from ? ` · Fallback từ ${row.fallback_from}` : ''}
                      </td>
                      <td>
                        <AdminBadge tone={ok ? 'emerald' : 'rose'}>
                          {row.http_status || (ok ? '200' : row.outcome || 'ERR')}
                        </AdminBadge>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[var(--admin-ink-muted)]">
          <span>
            Trang {page + 1} / {totalPages} ({formatNum(totalElements)} bản ghi)
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              className="admin-btn-secondary px-2.5 py-1 text-xs"
              disabled={page <= 0}
              onClick={() => onChangePage(page - 1)}
            >
              Trước
            </button>
            <button
              type="button"
              className="admin-btn-secondary px-2.5 py-1 text-xs"
              disabled={page + 1 >= totalPages}
              onClick={() => onChangePage(page + 1)}
            >
              Sau
            </button>
          </div>
          </div>
        </div>
      </AdminSurface>

      <AdminSurface>
        <div className="space-y-4">
          <h3 className="text-sm font-bold text-[var(--admin-ink)]">Lịch sử kiểm thử chịu tải</h3>
        <div className="overflow-x-auto">
          <table className="admin-table w-full text-left text-xs">
            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Chế độ</th>
                <th>Dịch vụ</th>
                <th>Cấu hình</th>
                <th className="text-right">Throughput</th>
                <th className="text-right">Độ trễ TB / P95</th>
                <th>Trạng thái</th>
                <th className="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loadTests.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-[var(--admin-ink-muted)]">
                    Chưa có phiên kiểm thử chịu tải nào
                  </td>
                </tr>
              ) : (
                loadTests.map((job) => {
                  const tone =
                    job.status === 'SUCCEEDED'
                      ? 'emerald'
                      : job.status === 'FAILED'
                      ? 'rose'
                      : job.status === 'CANCELLED'
                      ? 'slate'
                      : 'amber';
                  return (
                    <tr key={job.id}>
                      <td className="whitespace-nowrap text-[var(--admin-ink-secondary)]">
                        {formatDateTime(job.createdAt)}
                      </td>
                      <td>
                        <AdminBadge tone={job.mode === 'LIVE' ? 'amber' : 'sky'} dot={false}>
                          {job.mode}
                        </AdminBadge>
                      </td>
                      <td>{job.service}</td>
                      <td className="tabular-nums text-[var(--admin-ink-secondary)]">
                        {job.config?.requests ?? 0} req · {job.config?.concurrency ?? 1} đồng thời
                      </td>
                      <td className="text-right tabular-nums">
                        {job.result?.throughputPerSecond != null
                          ? `${Number(job.result.throughputPerSecond).toFixed(2)} req/s`
                          : '—'}
                      </td>
                      <td className="text-right tabular-nums">
                        {formatMs(job.result?.averageLatencyMs)} / {formatMs(job.result?.p95LatencyMs)}
                      </td>
                      <td>
                        <AdminBadge tone={tone}>{job.status}</AdminBadge>
                      </td>
                      <td className="text-right">
                        {job.status === 'QUEUED' || job.status === 'RUNNING' ? (
                          <button
                            type="button"
                            onClick={() => handleCancelLoadTest(job)}
                            className="admin-btn-secondary px-2 py-1 text-[11px] text-rose-600"
                          >
                            Hủy
                          </button>
                        ) : (
                          '—'
                        )}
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

      {selectedEvent && (() => {
        const isOk = selectedEvent.outcome === 'success';
        return (
          <AdminDialog
            label="Chi tiết sự kiện AI Gateway"
            onClose={() => setSelectedEvent(null)}
          >
            <div className="p-5 space-y-4">
              {/* Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--admin-border)]">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="m-0 text-base font-bold text-[var(--admin-ink)]">
                      Chi tiết sự kiện AI Gateway
                    </h3>
                    <AdminBadge tone={isOk ? 'emerald' : 'rose'}>
                      {isOk ? 'Thành công' : selectedEvent.outcome || 'Lỗi'} · {selectedEvent.http_status || '—'}
                    </AdminBadge>
                  </div>
                  <p className="m-0 text-xs text-[var(--admin-ink-muted)]">
                    Ghi nhận lúc {formatDateTime(selectedEvent.completed_at)}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Đóng"
                  className="grid size-8 shrink-0 place-items-center rounded-lg border border-[var(--admin-border)] text-base font-semibold text-[var(--admin-ink-muted)] hover:bg-[var(--admin-surface-subtle)] hover:text-[var(--admin-ink)] transition"
                  onClick={() => setSelectedEvent(null)}
                >
                  ×
                </button>
              </div>

              {/* Request ID Banner */}
              <div className="rounded-xl border border-[var(--admin-border)] bg-[var(--admin-surface-subtle)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--admin-ink-muted)]">
                  Request ID
                </span>
                <span className="font-mono text-xs font-semibold text-[var(--admin-ink)] break-all">
                  {selectedEvent.request_id || '—'}
                </span>
              </div>

              {/* Info Grid */}
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-[var(--admin-border)] p-3 space-y-1">
                  <span className="block text-[11px] text-[var(--admin-ink-muted)]">Dịch vụ & Model</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <AdminBadge tone="sky" dot={false}>{selectedEvent.service || '—'}</AdminBadge>
                    <span className="font-mono font-semibold text-[var(--admin-ink)]">{selectedEvent.model || '—'}</span>
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--admin-border)] p-3 space-y-1">
                  <span className="block text-[11px] text-[var(--admin-ink-muted)]">API Key & Nhóm</span>
                  <div className="font-semibold text-[var(--admin-ink)]">
                    {selectedEvent.alias || '—'}
                    {selectedEvent.quota_group ? (
                      <span className="font-normal text-[var(--admin-ink-muted)]"> · {selectedEvent.quota_group}</span>
                    ) : null}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--admin-border)] p-3 space-y-1">
                  <span className="block text-[11px] text-[var(--admin-ink-muted)]">Tokens (Đầu vào / Đầu ra)</span>
                  <div className="font-bold tabular-nums text-[var(--admin-ink)]">
                    {formatNum(selectedEvent.input_tokens)} <span className="font-normal text-[var(--admin-ink-muted)]">/</span> {formatNum(selectedEvent.output_tokens)}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--admin-border)] p-3 space-y-1">
                  <span className="block text-[11px] text-[var(--admin-ink-muted)]">Độ trễ (Provider / Hàng đợi)</span>
                  <div className="font-bold tabular-nums text-[var(--admin-ink)]">
                    {formatMs(selectedEvent.provider_ms)} <span className="font-normal text-[var(--admin-ink-muted)]">/</span> {formatMs(selectedEvent.queue_ms)}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--admin-border)] p-3 space-y-1">
                  <span className="block text-[11px] text-[var(--admin-ink-muted)]">Lần thử</span>
                  <div className="font-semibold tabular-nums text-[var(--admin-ink)]">
                    Lần {selectedEvent.attempt ?? 1}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--admin-border)] p-3 space-y-1">
                  <span className="block text-[11px] text-[var(--admin-ink-muted)]">Fallback từ</span>
                  <div className="font-semibold text-[var(--admin-ink)]">
                    {selectedEvent.fallback_from || 'Không'}
                  </div>
                </div>
              </div>

              {selectedEvent.error_code && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
                  <strong>Mã lỗi:</strong> <span className="font-mono">{selectedEvent.error_code}</span>
                </div>
              )}

              {/* Footer */}
              <div className="flex justify-end pt-3 border-t border-[var(--admin-border)]">
                <button type="button" className="admin-btn-primary px-4 py-1.5 text-xs" onClick={() => setSelectedEvent(null)}>
                  Đóng
                </button>
              </div>
            </div>
          </AdminDialog>
        );
      })()}
    </div>
  );
}
