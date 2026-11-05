import { api } from '../../core/api/api';
import type { AdminPage, AdminPageParams } from './adminApi';

export type OperationService = 'ai' | 'ocr';
export type Period = { from: string; to: string };
type Scalar = string | number | boolean | null;
export type MetricRow = Record<string, Scalar>;
export type MonitoringSummary = {
  firstObservedAt: string | null;
  todayRequests: number;
  aggregate: MetricRow;
  operations: MetricRow[];
  trend: MetricRow[];
  errors: MetricRow[];
  providers?: MetricRow[];
  providerErrors?: MetricRow[];
  tools?: MetricRow[];
  responses?: MetricRow[];
  actions?: MetricRow;
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
  actionExecution?: MetricRow[];
  health?: ServiceHealth;
};
export type ServiceStatus = 'UP' | 'DOWN' | 'DEGRADED' | 'DISABLED' | 'NOT_CONFIGURED' | 'UNKNOWN';
export type ServiceHealth = {
  status: ServiceStatus;
  checkedAt: string;
  stale: boolean;
  cacheHit: boolean;
  services: {
    name: string;
    status: ServiceStatus;
    latencyMs: number | null;
    checkedAt: string;
    lastSuccessAt: string | null;
    errorCode: string | null;
    scope: string;
  }[];
};
type RequestParams = AdminPageParams & Period & {

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
