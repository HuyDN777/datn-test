import { api } from '../../core/api/api';
import { fetchWithCache, invalidateQueryCache } from '../../core/utils/queryCache';

export type GoalType = 
  | 'EMERGENCY_FUND'
  | 'PURCHASE'
  | 'VACATION'
  | 'EDUCATION'
  | 'RETIREMENT'
  | 'DEBT_PAYOFF'
  | 'INVESTMENT'
  | 'OTHER';

export type GoalStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'PAUSED';
export type GoalPriority = 'LOW' | 'MEDIUM' | 'HIGH';
export type AutoSaveFrequency = 'DAILY' | 'WEEKLY' | 'BI_WEEKLY' | 'MONTHLY';

export interface ContributionInfo {
  id?: string;
  amount: number;
  contributedAt?: string;
  note?: string;
  sourceAccountId?: string;
  sourceAccountName?: string;
}

export interface GoalResponse {
  id: string;
  name: string;
  goalType: GoalType;
  targetAmount: number;
  currentAmount: number;
  remaining?: number;
  percentageComplete?: number;
  currencyCode?: string;
  status: GoalStatus;
  priority?: GoalPriority;
  icon?: string;
  color?: string;
  description?: string;
  targetDate?: string;
  daysTotal?: number;
  daysElapsed?: number;
  daysRemaining?: number;
  suggestedMonthlySaving?: number;
  autoSave?: {
    enabled: boolean;
    amount?: number;
    frequency?: AutoSaveFrequency;
    accountId?: string;
  };
  progress?: {
    onTrack?: boolean;
    projectedCompletionDate?: string;
    monthlyRequired?: number;
    averageMonthlyContribution?: number;
  };
  contributions?: ContributionInfo[];
  completedAt?: string;
  completedNote?: string;
  createdAt?: string;
}
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}

export interface GoalSummaryResponse {
  summary: {
    totalGoals: number;
    inProgress: number;
    completed: number;
    onTrack?: number;
    behindSchedule?: number;
    totalTargetAmount: number;
    totalSaved: number;
    overallProgress: number;
  };
  byType?: Array<{
    type: GoalType;
    count: number;
    totalTarget: number;
    totalSaved: number;
  }>;
}

export interface GoalListResponse {
  goals: GoalResponse[];
  summary?: {
    totalGoals: number;
    inProgress: number;
    completed: number;
    totalTarget: number;
    totalSaved: number;
  };
}

export interface CreateGoalRequest {
  name: string;
  goalType: GoalType;
  targetAmount: number;
  currentAmount?: number;
  currencyCode?: string;
  targetDate?: string;
  priority?: GoalPriority;
  icon?: string;
  color?: string;
  description?: string;
  autoSaveEnabled?: boolean;
  autoSaveAmount?: number;
  autoSaveFrequency?: AutoSaveFrequency;
  accountId?: string;
}

export interface UpdateGoalRequest {
  name?: string;
  targetAmount?: number;
  targetDate?: string;
  priority?: GoalPriority;
  status?: GoalStatus;
  icon?: string;
  color?: string;
  description?: string;
  autoSaveEnabled?: boolean;
  autoSaveAmount?: number;
  autoSaveFrequency?: AutoSaveFrequency;
  accountId?: string;
}

export interface ContributeRequest {
  amount: number;
  note?: string;
  sourceAccountId?: string;

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
