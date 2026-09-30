import { api } from '../../core/api/api';
import { fetchWithCache, invalidateQueryCache, stableSerializeParams } from '../../core/utils/queryCache';

export type ScheduleType = 'TRANSACTION' | 'REMINDER';
export type ScheduleStatus = 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
export type TransactionType = 'INCOME' | 'EXPENSE' | 'TRANSFER';

export interface TransactionTemplate {
  transaction_type: TransactionType;
  account_id: string;
  to_account_id?: string | null;
  amount: number;
  currency_code: string;
  category_id?: string | null;
  merchant_id?: string | null;
  description?: string;
  note?: string;
}

export interface TransactionSummary {
  type?: string;
  amount?: string;
  category?: string;
  account?: string;
}

export interface ScheduleListItem {
  id: number;
  schedule_type: ScheduleType;
  name: string;
  recurrence_text: string;
  recurrence_rule?: string;
  start_date?: string;
  end_date?: string;
  next_occurrence?: string;
  status: ScheduleStatus;
  transaction_template?: TransactionSummary;
  total_executed?: number;
  last_executed?: string;
  created_at?: string;
}

export interface TransactionTemplateInfo {
  transaction_type: TransactionType;
  account_id: number;
  account_name?: string;
  to_account_id?: number | null;
  to_account_name?: string;
  amount: string;
  currency_code: string;
  category_id?: number | null;
  category_name?: string;
  merchant_id?: number | null;
  merchant_name?: string;
  description?: string;
  note?: string;
}

export interface ScheduleDetail {
  id: number;
  schedule_type: ScheduleType;
  name: string;
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
  recurrence_rule: string;
  recurrence_text: string;
  start_date: string;
  end_date?: string;
  next_occurrence?: string;
  status: ScheduleStatus;
  transaction_template?: TransactionTemplateInfo;
  reminder_message?: string;
  auto_execute: boolean;
  notification_enabled: boolean;
  notification_time_before_minutes?: number;
  notification_channels?: string[];
  total_occurrences?: number;
  executed_count?: number;
  skipped_count?: number;
  failed_count?: number;
  last_executed_at?: string;
  paused_at?: string;
  pause_reason?: string;
  created_at: string;
  updated_at?: string;
}

export interface CreateSchedulePayload {
  schedule_type: ScheduleType;
  name: string;
  recurrence_rule: string;
  start_date: string;
  end_date?: string | null;
  transaction_template?: TransactionTemplate;
  reminder_message?: string;
  auto_execute?: boolean;
  notification_enabled?: boolean;
  notification_time_before_minutes?: number;
  notification_channels?: string[];
}

export interface UpdateSchedulePayload {
  schedule_type?: ScheduleType;
  name?: string;
  recurrence_rule?: string;
  start_date?: string;
  end_date?: string | null;
  transaction_template?: TransactionTemplate;
  reminder_message?: string;
  auto_execute?: boolean;
  notification_enabled?: boolean;
  notification_time_before_minutes?: number;
  notification_channels?: string[];
}

export interface UpcomingOccurrencesResponse {
  schedule_id: number;
  schedule_name: string;
  occurrences: Array<{
    occurrence_date: string;
    sequence_number: number;
    status: string;
  }>;
}

export const scheduleApi = {
  // Lấy danh sách lịch
  getSchedules: async (params?: {
    schedule_type?: string;
    status?: string;

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
