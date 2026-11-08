import { useMemo, useState } from 'react';
import { AdminBadge, AdminSurface, AdminStatStrip } from '../AdminPrimitives';
import { aiGatewayApi, type GatewayAlertItem } from '../../api/aiGatewayApi';
import {
  ALERT_TYPE_LABELS,
  alertStatusBadge,
  formatAlertScope,
  formatDateTime,
  formatNum,
  gatewayErrorMessage,
  severityBadge,
} from './AiGatewayHelpers';

export function AiGatewayAlertsTab({
  alerts,
  summary,
  onReload,
  onNotify,
}: {
  alerts: GatewayAlertItem[];
  summary: Record<string, any> | null;
  onReload: () => void;
  onNotify: (msg: string) => void;
}) {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);

  const filtered = useMemo(() => {
    return alerts.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (severityFilter !== 'ALL' && item.severity !== severityFilter) return false;
      if (typeFilter !== 'ALL' && item.type !== typeFilter) return false;
      return true;
    });
  }, [alerts, statusFilter, severityFilter, typeFilter]);

  const activeIds = useMemo(
    () => filtered.filter((a) => a.status === 'ACTIVE').map((a) => a.id),
    [filtered],
  );

  const criticalActive = alerts.filter((a) => a.severity === 'CRITICAL' && a.status === 'ACTIVE').length;
  const activeCount = alerts.filter((a) => a.status === 'ACTIVE').length;
  const resolvedCount = alerts.filter((a) => a.status === 'RESOLVED' || a.status === 'ACKNOWLEDGED').length;

  const handleAck = async (id: string) => {
    try {
      setBusyId(id);
      await aiGatewayApi.acknowledgeAlert(id);
      onNotify('Đã xác nhận xử lý cảnh báo.');
      onReload();
    } catch (err: any) {
      onNotify(gatewayErrorMessage(err, 'Không thể xác nhận cảnh báo.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleAckAll = async () => {
    if (activeIds.length === 0) return;
    try {
      setBatchBusy(true);
      await aiGatewayApi.acknowledgeAlertsBatch(activeIds);
      onNotify(`Đã ghi nhận ${activeIds.length} cảnh báo.`);
      onReload();
    } catch (err: any) {
      onNotify(gatewayErrorMessage(err, 'Không thể ghi nhận hàng loạt.'));
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <AdminStatStrip
        columns={4}
        variant="pastel"
        items={[
          { label: 'Đang nghiêm trọng', value: formatNum(summary?.critical ?? criticalActive), tone: 'rose', icon: 'shield' },
          { label: 'Đang kích hoạt', value: formatNum(summary?.active ?? activeCount), tone: 'amber', icon: 'bell' },
          { label: 'Đã xử lý / Ghi nhận', value: formatNum(summary?.resolved ?? resolvedCount), tone: 'emerald', icon: 'check' },
          { label: 'Tổng sự kiện', value: formatNum(summary?.total ?? alerts.length), tone: 'sky', icon: 'list' },
        ]}
      />

      <AdminSurface>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="admin-input h-8 px-2.5 text-xs">
              <option value="ALL">Mọi trạng thái</option>
              <option value="ACTIVE">Đang kích hoạt</option>
              <option value="ACKNOWLEDGED">Đã ghi nhận</option>
              <option value="RESOLVED">Đã xử lý</option>
            </select>
            <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} className="admin-input h-8 px-2.5 text-xs">
              <option value="ALL">Mọi mức độ</option>
              <option value="CRITICAL">Nghiêm trọng</option>
              <option value="WARNING">Cảnh báo</option>
              <option value="INFO">Thông tin</option>
            </select>
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="admin-input h-8 px-2.5 text-xs">
              <option value="ALL">Mọi loại cảnh báo</option>
              {Object.entries(ALERT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>

          {activeIds.length > 0 && (
            <button type="button" onClick={handleAckAll} disabled={batchBusy} className="admin-btn-primary text-xs">
              {batchBusy ? 'Đang xử lý...' : `Ghi nhận tất cả (${activeIds.length})`}
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="admin-table w-full text-left text-xs">
            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Mức độ</th>
                <th>Loại cảnh báo</th>
                <th>Phạm vi / Chi tiết</th>
                <th>Giá trị / Ngưỡng</th>
                <th>Trạng thái</th>
                <th className="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[var(--admin-ink-muted)]">
                    Không có cảnh báo nào khớp bộ lọc
                  </td>
                </tr>
              ) : (
                filtered.map((al) => {
                  const sev = severityBadge(al.severity);
                  const st = alertStatusBadge(al.status);
                  const detectedAt = al.last_detected_at || al.first_detected_at || al.created_at;
                  const metricVal = al.metric_value ?? al.value;
                  return (
                    <tr key={al.id}>
                      <td className="whitespace-nowrap text-[var(--admin-ink-secondary)]">
                        {formatDateTime(detectedAt)}
                      </td>
                      <td>
                        <AdminBadge tone={sev.tone}>{sev.label}</AdminBadge>
                      </td>
                      <td className="font-semibold text-[var(--admin-ink)]">
                        {ALERT_TYPE_LABELS[al.type] || al.title || al.type}
                      </td>
                      <td className="text-[var(--admin-ink-secondary)]">
                        {formatAlertScope(al)}
                      </td>
                      <td className="tabular-nums text-[var(--admin-ink-secondary)]">
                        {metricVal != null ? `${Number(metricVal).toFixed(1)}` : '—'}
                        {al.threshold != null ? ` / ${Number(al.threshold).toFixed(1)}` : ''}
                      </td>
                      <td>
                        <AdminBadge tone={st.tone} dot={false}>{st.label}</AdminBadge>
                      </td>
                      <td className="text-right">
                        {al.status === 'ACTIVE' ? (
                          <button
                            type="button"
                            disabled={busyId === al.id}
                            onClick={() => handleAck(al.id)}
                            className="admin-btn-secondary px-2.5 py-1 text-[11px]"
                          >
                            {busyId === al.id ? 'Đang xử lý...' : 'Đã xử lý'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-[var(--admin-ink-muted)]">
                            {al.status === 'RESOLVED' ? 'Đã đóng' : 'Đã ghi nhận'}
                          </span>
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
    </div>
  );
}
