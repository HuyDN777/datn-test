import { api } from '../../core/api/api';
import type { ServiceHealth } from './monitoringApi';

export interface DailyMetricPoint {
  date: string;
  count: number;
}

export interface AdminDashboardOverview {
  totalUsers: number;
  activeUsers: number;
  lockedUsers: number;
  pendingUsers: number;
  newUsersToday: number;
  newUsersThisMonth: number;
  freeUsers: number;
  premiumUsers: number;
  enterpriseUsers: number;
  totalGroups: number;
  totalTransactions: number;
  totalReceiptsScanned: number;
  userGrowth: DailyMetricPoint[];
  systemHealth: {
    heapMemoryUsedMB: number;
    heapMemoryMaxMB: number | null;
    uptimeHours: number;
  };
}

export interface AdminUserItem {
  id: string;
  email: string;
  username: string;
  fullName: string;
  emailVerified: boolean;
  phone?: string | null;
  userStatus: 'ACTIVE' | 'PENDING' | 'LOCKED' | 'DISABLED' | 'INACTIVE' | 'DELETED';
  systemRole: 'USER' | 'ADMIN';
  subscriptionTier: 'FREE' | 'PREMIUM' | 'ENTERPRISE';
  subscriptionExpiresAt?: string | null;
  avatarUrl?: string | null;
  lastLoginAt?: string | null;
  createdAt: string;
}

export interface AdminUserPageResponse {
  content: AdminUserItem[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
}

export interface AdminUpdateUserPayload {
  fullName?: string;
  userStatus?: string;
  systemRole?: string;
  subscriptionTier?: string;
  extendSubscriptionDays?: number;
  emailVerified?: boolean;
}

export interface AdminPage<T> {
  content: T[];
  number: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export type AdminPageParams = { page: number; size: number; search?: string; sort?: 'newest' | 'oldest' };

export interface AdminFeedbackItem {
  id: string;
  userId: string;
  userFullName: string;
  userEmail: string;
  userAvatar?: string;
  title: string;
  content: string;
  category: string;
  status: string;
  priority: string;
  adminReply?: string;
  repliedAt?: string;
  createdAt: string;
  updatedAt: string;
  processedAt?: string;
  processedBy?: string;
}

export interface AdminBroadcastItem {
  id: string;
  title: string;
  body: string | null;
  targetAudience: string | null;
  priority: string | null;
  actionUrl?: string;
  actionText?: string;
  recipientCount: number | null;
  expectedCount: number | null;
  readCount: number | null;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'LEGACY';
  legacy: boolean;
  createdBy: string | null;
  createdAt: string | null;
}

export interface LegacyAuditItem {
  id: string;
  adminUsername: string;
  adminFullName: string;
  action: string;
  targetEntity: string;
  targetId: string;
  description: string;
  ipAddress: string;
  status: string;
  createdAt: string;
}

export interface AdminOcrItem {
  id: string;
  confidence: number | null;
  needsReview: boolean;
  createdAt: string;
}

export interface AdminAiSession {
  id: string;
  messageCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AdminAiStats {
  status: string;
  totalSessions: number;
  totalMessages: number;
  algorithms: Array<{ name: string; type: string; engine: string; status: string; desc: string }>;
}

export interface AdminCategoryItem {
  id: string;
  name: string;
  code?: string;
  kind: 'INCOME' | 'EXPENSE';
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
  icon?: string;
  color?: string;
  parentId: string | null;
  displayOrder: number;
  isSystem: boolean;
}

export interface AdminSetting {
  key: string;
  value: string;
  group: string;
  description: string;
  updatedAt: string;
  type: 'BOOLEAN' | 'INTEGER' | 'DECIMAL' | 'DURATION';
  min: number | null;
  max: number | null;
  editable: boolean;
  applies: 'IMMEDIATE' | 'READ_ONLY';
  effect: string;
}

export interface AdminNotificationTemplate {
  id: string;
  code: string;
  title: string;
  bodyTemplate: string;
  triggerEvent: string;
  scheduleCron: string | null;
  targetAudience: string | null;
  priority: string | null;
  isActive: boolean | null;
  editable: boolean;
  totalDispatched: number | null;
  lastDispatchedAt: string | null;
  createdAt: string;
}

async function getAdminPage<T>(path: string, params: AdminPageParams, signal?: AbortSignal): Promise<AdminPage<T>> {
  const response = await api.get(path, { params, signal });
  return response.data?.data ?? response.data;
}

export const adminApi = {
  // 1. Tổng quan
  async getDashboardOverview(): Promise<AdminDashboardOverview> {
    const res = await api.get('/admin/dashboard/overview');
    return res.data?.data || res.data;
  },

  // 2. Quản lý Người dùng
  listUsers(params: AdminPageParams & { status?: string; tier?: string }, signal?: AbortSignal) {
    return getAdminPage<AdminUserItem>('/admin/users', params, signal);
  },

  async updateUser(userId: string, payload: AdminUpdateUserPayload): Promise<AdminUserItem> {
    const res = await api.put(`/admin/users/${userId}`, payload);
    return res.data?.data || res.data;
  },

  async toggleBlockUser(userId: string): Promise<AdminUserItem> {
    const res = await api.post(`/admin/users/${userId}/toggle-block`);
    return res.data?.data || res.data;
  },

  async deleteUser(userId: string): Promise<void> {
    const res = await api.delete(`/admin/users/${userId}`);
    return res.data?.data || res.data;
  },

  // 3. Vai trò & Phân quyền
  async getRoles(): Promise<Array<{
    role: string;
    name: string;
    description: string;
    totalAccounts: number;
    permissions: string[];
    isSystemProtected: boolean;
  }>> {
    const res = await api.get('/admin/roles');
    return res.data?.data || res.data;
  },

  // 4. Danh mục Hệ thống
  async getSystemCategories(): Promise<AdminCategoryItem[]> {
    const res = await api.get('/admin/categories');
    return res.data?.data || res.data;
  },

  async createSystemCategory(payload: {
    name: string;
    code?: string;
    kind: 'INCOME' | 'EXPENSE';
    icon?: string;
    color?: string;
    parentId?: string | null;
    displayOrder?: number;
  }): Promise<AdminCategoryItem> {
    const res = await api.post('/admin/categories', payload);
    return res.data?.data || res.data;
  },

  async updateSystemCategory(categoryId: string, payload: {
    name: string;
    code?: string;
    kind?: 'INCOME' | 'EXPENSE';
    icon?: string;
    color?: string;
    parentId?: string | null;
    displayOrder?: number;
  }): Promise<AdminCategoryItem> {
    const res = await api.put(`/admin/categories/${categoryId}`, payload);
    return res.data?.data || res.data;
  },

  async deleteSystemCategory(categoryId: string): Promise<void> {
    await api.delete(`/admin/categories/${categoryId}`);
  },

  // 5. Quản lý OCR Hóa đơn
  async getOcrOverview(signal?: AbortSignal): Promise<{
    totalScanned: number;
    scannedToday: number;
    scannedThisMonth: number;
    needReviewCount: number;
    averageConfidence: number | null;
    linkedTransactions: number;
  }> {
    const res = await api.get('/admin/ocr/overview', { signal });
    return res.data?.data || res.data;
  },

  listOcrReceipts(params: AdminPageParams & { review?: boolean }, signal?: AbortSignal) {
    return getAdminPage<AdminOcrItem>('/admin/ocr/receipts', params, signal);
  },

  listAiSessions(params: AdminPageParams, signal?: AbortSignal) {
    return getAdminPage<AdminAiSession>('/admin/ai/sessions', params, signal);
  },

  // 6. Thống kê sử dụng
  async getAnalyticsOverview(): Promise<{
    totalUsers: number;
    activeUsersDAU: number;
    activeUsersWAU: number;
    activeUsersMAU: number;
    totalTransactions: number;
    totalGroups: number;
    totalReceipts: number;
    activityTrend: Array<{
      date: string;
      transactionCount: number;
      newUsers: number;
    }>;
    featureUsages: Array<{
      featureName: string;
      icon: string;
      totalEvents: number;
      percentage: number;

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
