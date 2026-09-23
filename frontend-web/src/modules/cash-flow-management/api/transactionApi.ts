import { api } from '../../core/api/api';
import { postMedia } from '../../core/api/mediaApi';
import { fetchWithCache, invalidateQueryCache, stableSerializeParams } from '../../core/utils/queryCache';

export type TransactionType = 'INCOME' | 'EXPENSE' | 'TRANSFER';

export interface CategorySummary {
  id: string;
  code: string;
  name: string;
  icon: string;
  color: string;
}

export interface TransactionItem {
  id: string;
  transactionType: TransactionType;
  accountId: string;
  accountName: string;
  accountIcon?: string;
  toAccountId?: string;
  toAccountName?: string;
  amount: number;
  currencyCode: string;
  displayAmount?: string;
  baseAmount?: number;
  feeAmount?: number;
  toAmount?: number;
  description: string;
  note?: string;
  transactionDate: string;
  transactionTime?: string;
  category?: CategorySummary;
  merchant?: {
    id: string;
    name: string;
  };
  balanceBefore?: number;
  balanceAfter?: number;
  createdAt?: string;
  updatedAt?: string;
  version?: number;
  receiptId?: string;
  receiptUrl?: string;
  hasAttachments?: boolean;
  receiptThumbnailUrl?: string;
  receiptImageStatus?: 'AVAILABLE' | 'UNVERIFIED' | 'MISSING' | 'NONE';
}

export interface TransactionSummaryData {
  totalIncome: number;
  totalExpense: number;
  netCashFlow: number;
  transactionCount: number;
}

// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
export interface TransactionListResponse {
  transactions: TransactionItem[];
  summary: TransactionSummaryData;
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    hasNext: boolean;
    hasPrevious: boolean;
  };
}

export interface TransactionFilterParams {
  page?: number;
  pageSize?: number;
  fromDate?: string;
  toDate?: string;
  accountId?: string;
  categoryId?: string;
  transactionType?: TransactionType;
  search?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface CreateTransactionPayload {
  transactionType: TransactionType;
  accountId: string;
  toAccountId?: string;
  amount: number;
  currencyCode: string;
  description?: string;
  transactionDate: string;
  transactionTime?: string;
  categoryId?: string;
  note?: string;
  receiptId?: string;
  receiptUrl?: string;
}

export interface CategoryItem {
  id: string;
  code?: string;
  name: string;
  kind: 'INCOME' | 'EXPENSE';
  icon?: string;
  color?: string;
  isSystem?: boolean;
  parentId?: string;
  displayOrder?: number;
}

export interface UpdateTransactionPayload {
  amount?: number;
  description?: string;
  note?: string;
  transactionDate?: string;
  transactionTime?: string;
  categoryId?: string;

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
