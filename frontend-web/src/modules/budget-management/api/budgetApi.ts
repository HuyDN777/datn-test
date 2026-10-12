import { api } from '../../core/api/api';
import { fetchWithCache, invalidateQueryCache, stableSerializeParams } from '../../core/utils/queryCache';

export type BudgetPeriodType = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'CUSTOM';
export type BudgetStatus = 'ACTIVE' | 'EXPIRED' | 'DEPLETED' | 'CANCELLED';
export type AlertLevel = 'SAFE' | 'WARNING' | 'DANGER' | 'EXCEEDED';

export interface CategoryInfo {
  id: string;
  name: string;
  icon?: string;
  color?: string;
}

export interface BudgetItemResponse {
  id: string;
  name?: string;
  categoryId?: string;
  categoryName?: string;
  categoryIcon?: string;
  categoryColor?: string;
  category?: CategoryInfo;
  amount: number;
  spentAmount: number;
  remaining: number;
  percentageUsed: number;
  alertThresholdPercentage: number;
  status?: BudgetStatus;
  alertLevel: AlertLevel;
}

export interface BudgetSummaryItem {
  id: string;
  name: string;
  periodType: BudgetPeriodType;
  startDate: string;
  endDate: string;
  totalAmount: number;
  spentAmount: number;
  remaining: number;
  percentageUsed: number;
  status: BudgetStatus;
  alertLevel: AlertLevel;
  daysRemaining?: number;
  itemsCount?: number;
  categoriesExceeded?: number;
}

export interface BudgetResponse {
  id: string;
  name: string;
  periodType: BudgetPeriodType;
  startDate: string;
  endDate: string;
  totalAmount: number;
  spentAmount: number;
  remaining: number;
  percentageUsed: number;
  currencyCode: string;
  status: BudgetStatus;
  alertLevel: AlertLevel;
  rolloverEnabled?: boolean;
  alertThresholdPercentage?: number;
  daysTotal?: number;
  daysElapsed?: number;
  daysRemaining?: number;
  dailyBudgetRemaining?: number;
  projectedSpending?: number;
  items?: BudgetItemResponse[];
  itemsCount?: number;
  categoriesExceeded?: number;
  version?: number;
}

// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
export interface BudgetListResponse {
  budgets: BudgetSummaryItem[];
  summary: {
    totalBudgets: number;
    activeBudgets: number;
    onTrack: number;
    warning: number;
    exceeded: number;
  };
}

export interface BudgetSummaryOverview {
  currentPeriod?: {
    name: string;
    startDate: string;
    endDate: string;
    totalBudgeted: number;
    totalSpent: number;
    totalRemaining: number;
    percentageUsed: number;
    status: BudgetStatus;
    daysRemaining: number;
  };
  byCategory?: Array<{
    category: string;
    budgeted: number;
    spent: number;
    percentage: number;
    status: BudgetStatus;
  }>;
  performance?: {
    monthsOnTrack: number;
    monthsExceeded: number;
    averageSavingsRate: number;
  };
}

export interface CreateBudgetItemRequest {
  categoryId: string;
  amount: number;
  alertThresholdPercentage?: number;
}

export interface CreateBudgetPayload {
  name: string;
  periodType: BudgetPeriodType;
  startDate: string;
  endDate: string;
  totalAmount: number;
  currencyCode: string;
  rolloverEnabled?: boolean;
  alertThresholdPercentage?: number;
  items?: CreateBudgetItemRequest[];
}

export interface UpdateBudgetPayload {
  name?: string;
  totalAmount?: number;
  alertThresholdPercentage?: number;
  rolloverEnabled?: boolean;
  version: number;
}

export const budgetApi = {
  // Lấy danh sách ngân sách
  getBudgets: async (params?: {
    status?: BudgetStatus;
    periodType?: BudgetPeriodType;
    year?: number;
    month?: number;
  }): Promise<BudgetListResponse> => {
    return fetchWithCache(
      `budgets:list:${stableSerializeParams(params as Record<string, unknown>)}`,
      async () => {
        const res = await api.get<{ success: boolean; data: BudgetListResponse }>('/budgets', { params });
        return res.data?.data || { budgets: [], summary: { totalBudgets: 0, activeBudgets: 0, onTrack: 0, warning: 0, exceeded: 0 } };
      },
      { freshTimeMs: 15_000, staleTimeMs: 60_000 }
    );

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
