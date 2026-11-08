import { useCallback, useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import type { IconName } from '../../core/components/FinanceIcon';
import { AdminNotice } from '../components/AdminPrimitives';
import { AdminTabs } from '../components/AdminTabs';
import {
  aiGatewayApi,
  type GatewayAlertItem,
  type GatewayConfigResponse,
  type GatewayHistoryItem,
  type GatewayKeyEntry,
  type GatewayLoadTestJob,
  type GatewayOverviewResponse,
  type GatewayQuotaGroup,
} from '../api/aiGatewayApi';
import {
  LoadTestModal,
  SuperAdminUnlockModal,
  gatewayErrorMessage,
} from '../components/ai-gateway/AiGatewayHelpers';
import { AiGatewayOverviewTab } from '../components/ai-gateway/AiGatewayOverviewTab';
import { AiGatewayKeysTab } from '../components/ai-gateway/AiGatewayKeysTab';
import { AiGatewayQuotaTab } from '../components/ai-gateway/AiGatewayQuotaTab';
import { AiGatewayAlertsTab } from '../components/ai-gateway/AiGatewayAlertsTab';
import { AiGatewayHistoryTab } from '../components/ai-gateway/AiGatewayHistoryTab';

type TabKey = 'overview' | 'keys' | 'quota' | 'alerts' | 'history';

const TABS: readonly { id: TabKey; name: string; icon: IconName }[] = [
  { id: 'overview', name: 'Tổng quan', icon: 'chart' },
  { id: 'keys', name: 'API Key', icon: 'shield' },
  { id: 'quota', name: 'Quota', icon: 'wallet' },
  { id: 'alerts', name: 'Cảnh báo', icon: 'bell' },
  { id: 'history', name: 'Lịch sử', icon: 'clock' },
];

export function AdminAiGatewayScreen() {
  const outletCtx = useOutletContext<{ onNotify?: (msg: string) => void } | null>();
  const [tab, setTab] = useState<TabKey>('overview');
  const [windowRange, setWindowRange] = useState('all');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const notify = useCallback(
    (msg: string) => {
      if (outletCtx?.onNotify) outletCtx.onNotify(msg);
    },
    [outletCtx],
  );

  const [overview, setOverview] = useState<GatewayOverviewResponse | null>(null);
  const [timeseries, setTimeseries] = useState<Record<string, any>[]>([]);
  const [keyDist, setKeyDist] = useState<Record<string, any>[]>([]);
  const [serviceDist, setServiceDist] = useState<Record<string, any>[]>([]);
  const [keys, setKeys] = useState<GatewayKeyEntry[]>([]);
  const [quotaGroups, setQuotaGroups] = useState<GatewayQuotaGroup[]>([]);
  const [alerts, setAlerts] = useState<GatewayAlertItem[]>([]);
  const [alertSummary, setAlertSummary] = useState<Record<string, any> | null>(null);
  const [historyRows, setHistoryRows] = useState<GatewayHistoryItem[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(0);
  const [historyFilters, setHistoryFilters] = useState({
    window: 'all',
    service: '',
    alias: '',
    eventType: '',
  });
  const [configRes, setConfigRes] = useState<GatewayConfigResponse | null>(null);
  const [configVersions, setConfigVersions] = useState<any[]>([]);
  const [loadTests, setLoadTests] = useState<GatewayLoadTestJob[]>([]);

  const [loadTestOpen, setLoadTestOpen] = useState(false);
  const [unlockToken, setUnlockToken] = useState<string | null>(null);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const pendingActionRef = useRef<((token: string) => void) | null>(null);

  const requireUnlock = (cb: (token: string) => void) => {
    pendingActionRef.current = cb;
    setUnlockOpen(true);
  };

  const loadAll = useCallback(async () => {
    try {
      setError('');
      const histQuery: Record<string, any> = {
        window: historyFilters.window,
        page: historyPage,
        size: 20,
        sort: 'newest',
        includeTests: 'true',
      };
      if (historyFilters.service) histQuery.service = historyFilters.service;
      if (historyFilters.alias) histQuery.alias = historyFilters.alias;
      if (historyFilters.eventType) histQuery.eventType = historyFilters.eventType;

      const [ov, ts, kd, sd, ks, qg, al, as, hist, cfg, cv, lt] = await Promise.all([
        aiGatewayApi.getOverview(windowRange),
        aiGatewayApi.getTimeseries({ window: windowRange }),
        aiGatewayApi.getDistribution('alias', windowRange),
        aiGatewayApi.getDistribution('service', windowRange),
        aiGatewayApi.getKeys(windowRange),
        aiGatewayApi.getQuotaGroups(),
        aiGatewayApi.getAlerts({ page: 0, size: 50 }),
        aiGatewayApi.getAlertSummary(),
        aiGatewayApi.getHistory(histQuery),
        aiGatewayApi.getConfig(),
        aiGatewayApi.getConfigVersions(0, 10),
        aiGatewayApi.listLoadTests(0, 15),
      ]);

      setOverview(ov);
      setTimeseries(ts);
      setKeyDist(kd);
      setServiceDist(sd);
      setKeys(ks);
      setQuotaGroups(qg);
      setAlerts(al);
      setAlertSummary(as);
      setHistoryRows(hist.content || []);
      setHistoryTotal(hist.totalElements || 0);
      setConfigRes(cfg);
      setConfigVersions(cv);
      setLoadTests(lt);
    } catch (err: any) {
      setError(gatewayErrorMessage(err, 'Không thể tải dữ liệu AI Gateway.'));
    } finally {
      setLoading(false);
    }
  }, [windowRange, historyPage, historyFilters]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(loadAll, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadAll]);

  const gatewayUp = overview?.gateway?.gatewayStatus !== 'DOWN';
  const configVersion = configRes?.configuration?.desired?.version ?? 0;

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('ai-gateway-status', { detail: gatewayUp }));
  }, [gatewayUp]);

  return (
    <div className="space-y-4">
      {error && <AdminNotice tone="rose" message={error} />}

      <AdminTabs
        label="Điều hướng Quản lý API AI"
        items={TABS}
        value={tab}
        onChange={setTab}
        rightSlot={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className="admin-btn-secondary text-xs"
            >
              {autoRefresh ? 'Tự động cập nhật: 5s' : 'Tự động cập nhật: Tắt'}
            </button>
            <button type="button" onClick={loadAll} className="admin-btn-secondary text-xs" disabled={loading}>
              Làm mới
            </button>
            <button type="button" onClick={() => setLoadTestOpen(true)} className="admin-btn-primary text-xs">
              Kiểm thử chịu tải
            </button>
          </div>
        }
        render={(active) => {
          if (active === 'overview') {
            return (
              <AiGatewayOverviewTab
                overview={overview}
                timeseries={timeseries}
                keyDist={keyDist}
                serviceDist={serviceDist}
                recentAlerts={alerts}
                windowRange={windowRange}
                onChangeWindow={setWindowRange}
                onGoAlerts={() => setTab('alerts')}
                onGoQuota={() => setTab('quota')}
                unlockToken={unlockToken}
                requireUnlock={requireUnlock}
                onReload={loadAll}
                onNotify={notify}
              />
            );
          }
          if (active === 'keys') {
            return (
              <AiGatewayKeysTab
                keys={keys}
                metrics={overview?.metrics}
                configVersion={configVersion}
                unlockToken={unlockToken}
                requireUnlock={requireUnlock}
                onReload={loadAll}
                onNotify={notify}
              />
            );
          }
          if (active === 'quota') {
            return (
              <AiGatewayQuotaTab
                groups={quotaGroups}
                timeseries={timeseries}
                configVersion={configVersion}
                configData={configRes?.configuration?.desired?.config ?? {}}
                windowRange={windowRange}
                onChangeWindow={setWindowRange}
                unlockToken={unlockToken}
                requireUnlock={requireUnlock}
                onReload={loadAll}
                onNotify={notify}
              />
            );
          }
          if (active === 'alerts') {
            return (
              <AiGatewayAlertsTab
                alerts={alerts}
                summary={alertSummary}
                onReload={loadAll}
                onNotify={notify}
              />
            );
          }
          return (
            <AiGatewayHistoryTab
              historyRows={historyRows}
              totalElements={historyTotal}
              page={historyPage}
              size={20}
              keys={keys}
              loadTests={loadTests}
              filters={historyFilters}
              onChangeFilters={(next) => {
                setHistoryPage(0);
                setHistoryFilters(next);
              }}
              onChangePage={setHistoryPage}
              unlockToken={unlockToken}
              requireUnlock={requireUnlock}
              onReload={loadAll}
              onNotify={notify}
            />
          );
        }}
      />

      <LoadTestModal
        open={loadTestOpen}
        onClose={() => setLoadTestOpen(false)}
        unlockToken={unlockToken}
        requireUnlock={requireUnlock}
        onCreated={(msg) => {
          notify(msg);
          loadAll();
        }}
      />

      <SuperAdminUnlockModal
        open={unlockOpen}
        onClose={() => {
          setUnlockOpen(false);
          pendingActionRef.current = null;
        }}
        onUnlocked={(token) => {
          setUnlockToken(token);
          setUnlockOpen(false);
          const cb = pendingActionRef.current;
          pendingActionRef.current = null;
          cb?.(token);
        }}
      />
    </div>
  );
}
