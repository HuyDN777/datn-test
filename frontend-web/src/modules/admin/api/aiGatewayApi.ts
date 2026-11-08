import { api } from '../../core/api/api';

export interface GatewayKeyRuntime {
  id: string;
  label?: string;
  provider?: string;
  model?: string;
  models?: string[];
  quotaGroup?: string;
  enabled?: boolean;
  weight?: number;
  runtimeStatus?: 'ONLINE' | 'ACTIVE' | 'COOLDOWN' | 'INVALID' | 'UNAVAILABLE' | 'DISABLED' | string;
  cooldownRemainingSeconds?: number;
  circuitOpen?: boolean;
  inflight?: number;
  lastErrorCode?: string;
  lastCheckedAt?: string;
  note?: string;
}

export interface GatewayQuotaMetric {
  used?: number;
  observedUsage?: number | null;
  reservedUsage?: number | null;
  limit?: number;
  configuredLimit?: number | null;
  effectiveLimit?: number | null;
  remaining?: number;
  remainingQuota?: number | null;
  usagePercentage?: number | null;
  resetAt?: string | number | null;
  resetInSeconds?: number;
  status?: string;
}

export interface GatewayQuotaGroup {
  id: string;
  provider?: string;
  model?: string;
  activeModel?: boolean;
  keyCount?: number;
  aliases?: string[];
  metrics?: Record<string, GatewayQuotaMetric>;
}

export interface GatewaySnapshot {
  stale?: boolean;
  gatewayStatus?: string;
  redisStatus?: string;
  errorCode?: string;
  effectiveVersion?: number;
  algorithm?: string;
  inflight?: number;
  queued?: number;
  runtime?: Record<string, any>;
  keys?: GatewayKeyRuntime[];
  quotaGroups?: GatewayQuotaGroup[];
}

export interface GatewayMetricsSummary {
  logical_requests?: number;
  provider_attempts?: number;
  successes?: number;
  failures?: number;
  admission_rejections?: number;
  retries?: number;
  fallbacks?: number;
  http_429?: number;
  http_5xx?: number;
  timeouts?: number;
  input_tokens?: number;
  output_tokens?: number;
  average_provider_ms?: number;
  p50_provider_ms?: number;
  p95_provider_ms?: number;
  p99_provider_ms?: number;
  average_queue_ms?: number;
  average_attempt_ms?: number;
  peak_group_concurrency?: number;
  success_rate?: number | null;
  error_rate?: number | null;
  throughput_per_second?: number;
  peak_throughput_per_second?: number;
}

export interface GatewayOverviewResponse {
  gateway: GatewaySnapshot;
  serviceHealth?: Record<string, any>;
  keyStatusCounts?: Record<string, number>;
  quotaGroupCount?: number;
  metrics: GatewayMetricsSummary;
  ingestion?: {
    ingested_at?: string;
    stale?: boolean;
  };
}

export interface GatewayKeyEntry {
  credential: GatewayKeyRuntime;
  metrics: {
    dimension?: string;
    provider_attempts?: number;
    successes?: number;
    failures?: number;
    average_provider_ms?: number;
    p95_provider_ms?: number;
    input_tokens?: number;
    output_tokens?: number;
  };
}

export interface GatewayAlertItem {
  id: string;
  fingerprint?: string;
  type: string;
  title?: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO' | string;
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED' | string;
  scope?: string;
  quota_group?: string;
  alias?: string;
  service?: string;
  value?: number | null;
  metric_value?: number | null;
  threshold?: number | null;
  occurrences?: number;
  created_at?: string;
  first_detected_at?: string;
  last_detected_at?: string;
  acknowledged_at?: string | null;
  resolved_at?: string | null;
}

export interface GatewayHistoryItem {
  event_id: string;
  completed_at: string;
  request_id?: string;
  logical_id?: string;
  call_id?: string;
  kind?: string;
  service?: string;
  provider?: string;
  model?: string;
  alias?: string;
  quota_group?: string;
  attempt?: number;
  outcome?: string;
  http_status?: number | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  provider_ms?: number | null;
  queue_ms?: number | null;
  admission_ms?: number | null;
  request_elapsed_ms?: number | null;
  fallback_from?: string | null;
  error_code?: string | null;
  test_mode?: string | null;
  transitions?: string[];
}

export interface GatewayConfigResponse {
  configuration: {
    desired: {
      version: number;
      config: Record<string, any>;
      actorId?: string | null;
      changeType?: string;
      createdAt?: string | null;
    };
    effectiveVersion: number | null;
    status: string;
  };
  runtime: Record<string, any>;
  hotReload: string[];
  environmentManaged: string[];
  readOnly: string[];
}

export interface GatewayLoadTestJob {
  id: string;
  actorId?: string;
  mode: 'MOCK' | 'LIVE' | string;
  service: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | string;
  config?: {
    mode?: string;
    service?: string;
    concurrency?: number;
    requests?: number;
    durationSeconds?: number;
    maxRequests?: number;
    maxTokens?: number;
  };
  processed?: number;
  result?: {
    total?: number;
    succeeded?: number;
    failed?: number;
    throughputPerSecond?: number;
    averageLatencyMs?: number;
    p95LatencyMs?: number;
    p99LatencyMs?: number;
    http429?: number;
    [key: string]: any;
  } | null;
  reason?: string | null;
  createdAt?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
}

function unwrap<T>(res: any): T {
  return (res?.data ?? res) as T;
}

function unlockHeaders(unlockToken?: string | null) {
  return unlockToken ? { 'X-System-Audit-Token': unlockToken } : undefined;
}

export const aiGatewayApi = {
  async getOverview(window = '24h'): Promise<GatewayOverviewResponse> {
    const res = await api.get('/admin/ai-gateway/overview', { params: { window } });
    return unwrap(res);
  },

  async getTimeseries(params: Record<string, string>): Promise<Record<string, any>[]> {
    const res = await api.get('/admin/ai-gateway/metrics/timeseries', { params });
    return unwrap(res);
  },

  async getDistribution(dimension: 'alias' | 'group' | 'service' | 'model', window = '24h'): Promise<Record<string, any>[]> {
    const res = await api.get('/admin/ai-gateway/metrics/distribution', { params: { dimension, window } });
    return unwrap(res);
  },

  async getKeys(window = '24h'): Promise<GatewayKeyEntry[]> {
    const res = await api.get('/admin/ai-gateway/keys', { params: { window } });
    return unwrap(res);
  },

  async patchKey(alias: string, expectedVersion: number, metadata: Record<string, any>, unlockToken: string) {
    const res = await api.patch(
      `/admin/ai-gateway/keys/${encodeURIComponent(alias)}`,
      { expectedVersion, metadata },
      { headers: unlockHeaders(unlockToken) },
    );
    return unwrap(res);
  },

  async toggleKeyStatus(alias: string, expectedVersion: number, enabled: boolean, unlockToken: string) {
    const res = await api.patch(
      `/admin/ai-gateway/keys/${encodeURIComponent(alias)}/status`,
      { expectedVersion, enabled },
      { headers: unlockHeaders(unlockToken) },
    );
    return unwrap(res);
  },

  async probeKey(alias: string, unlockToken: string): Promise<Record<string, any>> {
    const res = await api.post(
      `/admin/ai-gateway/keys/${encodeURIComponent(alias)}/health-check`,
      {},
      { headers: unlockHeaders(unlockToken) },
    );
    return unwrap(res);
  },

  async probeAllKeys(unlockToken: string): Promise<Record<string, any>[]> {
    const res = await api.post(
      '/admin/ai-gateway/keys/health-check',
      {},
      { headers: unlockHeaders(unlockToken) },
    );
    return unwrap(res);
  },

  async getQuotaGroups(): Promise<GatewayQuotaGroup[]> {
    const res = await api.get('/admin/ai-gateway/quota/groups');
    return unwrap(res);
  },

  async patchQuotaGroup(
    group: string,
    expectedVersion: number,
    model: string,
    limits: Record<string, any>,
    unlockToken: string,
  ) {
    const res = await api.patch(
      `/admin/ai-gateway/quota/groups/${encodeURIComponent(group)}`,
      { expectedVersion, model, limits },
      { headers: unlockHeaders(unlockToken) },
    );
    return unwrap(res);
  },

  async getAlerts(params: Record<string, any>): Promise<GatewayAlertItem[]> {
    const res = await api.get('/admin/ai-gateway/alerts', { params });
    return unwrap(res);
  },

  async getAlertSummary(): Promise<Record<string, any>> {
    const res = await api.get('/admin/ai-gateway/alerts/summary');
    return unwrap(res);
  },

  async acknowledgeAlert(id: string) {
    const res = await api.post(`/admin/ai-gateway/alerts/${encodeURIComponent(id)}/acknowledge`);
    return unwrap(res);
  },

  async acknowledgeAlertsBatch(ids: string[]) {
    const res = await api.post('/admin/ai-gateway/alerts/acknowledge-batch', { ids });
    return unwrap(res);
  },

  async getHistory(params: Record<string, any>): Promise<{
    content: GatewayHistoryItem[];
    totalElements: number;
    page: number;
    size: number;
  }> {
    const res = await api.get('/admin/ai-gateway/history', { params });
    return unwrap(res);
  },

  async exportHistoryCsv(params: Record<string, any>): Promise<Blob> {
    const res = await api.get('/admin/ai-gateway/history/export', {
      params,
      responseType: 'blob',
    });
    return res as unknown as Blob;
  },

  async getConfig(): Promise<GatewayConfigResponse> {
    const res = await api.get('/admin/ai-gateway/config');
    return unwrap(res);
  },

  async getConfigVersions(page = 0, size = 10): Promise<any[]> {
    const res = await api.get('/admin/ai-gateway/config/versions', { params: { page, size } });
    return unwrap(res);
  },

  async patchConfig(expectedVersion: number, config: Record<string, any>, unlockToken: string) {
    const res = await api.patch(
      '/admin/ai-gateway/config',
      { expectedVersion, config },
      { headers: unlockHeaders(unlockToken) },
    );
    return unwrap(res);
  },

  async resetConfig(expectedVersion: number, unlockToken: string) {
    const res = await api.post(
      '/admin/ai-gateway/config/reset',
      { expectedVersion },
      { headers: unlockHeaders(unlockToken) },
    );
    return unwrap(res);
  },

  async rollbackConfig(expectedVersion: number, targetVersion: number, unlockToken: string) {
    const res = await api.post(
      '/admin/ai-gateway/config/rollback',
      { expectedVersion, targetVersion },
      { headers: unlockHeaders(unlockToken) },
    );
    return unwrap(res);
  },

  async listLoadTests(page = 0, size = 15): Promise<GatewayLoadTestJob[]> {
    const res = await api.get('/admin/ai-gateway/load-tests', { params: { page, size } });
    return unwrap(res);
  },

  async createLoadTest(
    spec: {
      mode: 'MOCK' | 'LIVE';
      service: 'FINAI' | 'OCR_GEMINI_FALLBACK' | 'LOAD_TEST';
      concurrency: number;
      requests: number;
      durationSeconds: number;
      maxRequests: number;
      maxTokens: number;
    },
    unlockToken?: string | null,
  ): Promise<{ id: string; status: string }> {
    const res = await api.post('/admin/ai-gateway/load-tests', spec, {
      headers: unlockHeaders(unlockToken),
    });
    return unwrap(res);
  },

  async cancelLoadTest(id: string, unlockToken?: string | null) {
    const res = await api.post(`/admin/ai-gateway/load-tests/${encodeURIComponent(id)}/cancel`, {}, {
      headers: unlockHeaders(unlockToken),
    });
    return unwrap(res);
  },
};
