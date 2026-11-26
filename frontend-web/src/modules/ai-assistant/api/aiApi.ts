import { api } from '../../core/api/api';
import { finAiAgentApi } from './finAiAgentApi';

const analyticsRequestConfig = {
  timeout: Number(import.meta.env.VITE_AI_ANALYTICS_TIMEOUT_MS || 40000),
};

export interface ChatResponse {
  answer: string;
  status: string;
  session_id?: string;
}

export interface ChatSessionItem {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageItem {
  id: string;
  author: 'assistant' | 'user';
  text: string;
  kind?: 'analysis' | 'success' | 'normal';
  created_at?: string;
}

export interface RecommendationItem {
  icon?: string;
  priority?: string;
  title: string;
  summary?: string;
  explanation?: string;
  action_steps?: string[];
  potential_savings?: number;
}

export interface RecommendationResponse {
  status: string;
  user_id?: string;
  message?: string;
  health_score?: number;
  health_rating?: string;
  total_monthly_potential_savings?: number;
  overall_advice?: string;
  recommendations: RecommendationItem[];
}

export interface AnomalyItem {
  transaction_id?: string;
  date?: string;
  amount: number;
  category?: string;
  note?: string;
  severity: 'NORMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  ratio_to_mean?: number;
  explanation: string;
}

export interface FinancialPersona {
  code: string;
  title: string;
  tagline: string;
  icon: string;
  color: string;
  description: string;
  affinity_score?: number;
}

export interface BehaviorProfileResponse {
  status: string;
  user_id?: string;
  message?: string;
  persona: FinancialPersona;
  summary: {
    total_income: number;
    total_expense: number;
    net_savings: number;
    savings_rate: number;
    savings_label: string;
  };
  rule_50_30_20: {
    needs_spent: number;
    needs_pct: number;
    wants_spent: number;
    wants_pct: number;
    savings_spent: number;
    savings_pct: number;
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
  };
  dining_analysis: {
    dining_amount: number;
    dining_percentage: number;
    is_heavy: boolean;
  };
  temporal_patterns: {
    eom_surge_ratio: number;
    has_eom_spike: boolean;
    weekend_percentage: number;
    night_transactions: number;
    night_percentage: number;
  };
  top_categories: {
    category_id: string;
    category_name: string;
    total_amount: number;
    percentage: number;
  }[];
  radar_scores: {
    savings_discipline: number;
    needs_control: number;
    lifestyle_moderation: number;
    temporal_stability: number;
    food_moderation: number;
  };
  findings: string[];
}

export interface BalanceForecastPoint {
  date: string;
  actual_balance?: number;
  predicted_balance?: number;
  lower_bound?: number;
  upper_bound?: number;
  outflow?: number;
}

export interface BalanceForecastResponse {
  status: string;
  message?: string;
  algorithm?: string;
  current_balance: number;
  projected_end_of_month_balance: number;
  projected_range?: {
    lower: number;
    upper: number;
  };
  trend?: string;
  summary: string;
  historical_data?: BalanceForecastPoint[];
  future_forecast?: BalanceForecastPoint[];
  historical_points?: BalanceForecastPoint[];
  forecast_points?: BalanceForecastPoint[];
}

export interface CategoryForecastResponse {
  status: string;
  category_name: string;
  category_icon?: string | null;
  category_color?: string | null;
  days_passed: number;
  days_remaining: number;
  current_spent: number;
  daily_rate: number;
  projected_total_month: number;
  budget_limit?: number | null;
  risk_level: string;
  summary: string;
}

export interface TopCategoryForecastsResponse {
  status: string;
  forecasts: CategoryForecastResponse[];
}

/**
 * Gửi câu hỏi đến Trợ lý AI (FinAI Copilot)
 */
export async function sendChatMessage(question: string, _userId?: string, sessionId?: string): Promise<{ answer: string; sessionId?: string }> {
  const response = await finAiAgentApi.sendMessage(question, sessionId);
  return {
    answer: response.message + (response.actions.length ? '\n\nMở hội thoại FinAI để xem và xác nhận đề xuất.' : ''),
    sessionId: response.conversationId,
  };
}

export async function getChatSessions(_userId?: string): Promise<ChatSessionItem[]> {
  try {
    const response = await api.get<ChatSessionItem[]>('/chat/sessions');
    return response.data || [];
  } catch (error) {
    console.error('Lỗi khi lấy lịch sử hội thoại:', error);
    return [];
  }
}

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
