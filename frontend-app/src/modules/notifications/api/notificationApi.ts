import { refreshResource } from '../../group/api/restPolling';
import { API_BASE_URL, authStorage, authFetch } from '../../auth/api/authApi';

export interface AppNotification {
  id: string;
  type: string;
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  title: string;
  body: string;
  iconUrl?: string;
  actionUrl?: string;
  actionText?: string;
  data?: Record<string, any>;
  isRead: boolean;
  createdAt: string;
  readAt?: string;
}

export interface NotificationFilterParams {
  isRead?: boolean;
  type?: string;
  priority?: string;
  page?: number;
  pageSize?: number;
}

function refreshNotificationResources() {
  const user = authStorage.getUser()?.id;
  if (!user) return;
  refreshResource(`inbox:${user}`);
  refreshResource(`notification-badge:${user}`);
}

export const notificationApi = {
  async getBadge(refresh?: { signal?: AbortSignal }): Promise<number> {
    const res = await authFetch(API_BASE_URL + '/notifications/badge', { signal: refresh?.signal });
    if (!res.ok) throw new Error(`Notification badge HTTP ${res.status}`);
    const payload = await res.json();
    return payload.data.unread_count;
  },

  /**
   * Lấy danh sách thông báo của người dùng
   */
  async getNotifications(params?: NotificationFilterParams, signal?: AbortSignal): Promise<AppNotification[]> {
    const queryParams = new URLSearchParams();
    if (params?.isRead !== undefined) queryParams.append('is_read', String(params.isRead));
    if (params?.type) queryParams.append('type', params.type);
    if (params?.priority) queryParams.append('priority', params.priority);
    if (params?.page) queryParams.append('page', String(params.page));
    if (params?.pageSize) queryParams.append('page_size', String(params.pageSize));

    const path = params?.page ? '/notifications' : '/notifications/history';
    const url = `${API_BASE_URL}${path}?${queryParams}`;
    const res = await authFetch(url, { signal });

    if (!res.ok) throw new Error(`Notifications HTTP ${res.status}`);

    const json = await res.json();
    const list = json?.data?.items ?? json?.data?.notifications ?? [];
    if (!Array.isArray(list) || list.length === 0) {
      return [];
    }

    const mapped: AppNotification[] = list.map((item: any) => ({
      id: item.id || String(Math.random()),
      type: item.type || 'SYSTEM',
      priority: item.priority || 'MEDIUM',
      title: item.title || 'Thông báo',
      body: item.body || item.message || '',
      iconUrl: item.iconUrl || item.icon_url,
      actionUrl: item.actionUrl || item.action_url,
      actionText: item.actionText || item.action_text,
      data: item.data,
      isRead: Boolean(item.isRead ?? item.is_read ?? false),
      createdAt: item.createdAt || item.created_at || new Date().toISOString(),
      readAt: item.readAt || item.read_at,
    }));

    return mapped;
  },

  /**
   * Đếm số thông báo chưa đọc
   */
  async getUnreadCount(): Promise<number> {
    try {
      const token = await authStorage.getToken();
      if (!token) return 0;

      const res = await fetch(`${API_BASE_URL}/notifications/unread-count`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
        },
      });
      if (res.ok) {
        const json = await res.json();
        return json?.data?.unread_count ?? json?.data?.unreadCount ?? 0;
      }
    } catch (e) {
      // ignore
    }
    return 0;
  },

  /**
   * Đánh dấu 1 thông báo đã đọc
   */
  async markAsRead(id: string): Promise<boolean> {
    try {
      const token = await authStorage.getToken();
      if (!token) return true;

      const res = await fetch(`${API_BASE_URL}/notifications/${id}/read`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
        },
      });
      if (res.ok) refreshNotificationResources();
      return res.ok;
    } catch (e) {
      return false;
    }
  },

  /**
   * Đánh dấu toàn bộ đã đọc
   */
  async markAllAsRead(): Promise<boolean> {
    try {
      const token = await authStorage.getToken();
      if (!token) return true;

      const res = await fetch(`${API_BASE_URL}/notifications/read-all`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
        },
      });
      if (res.ok) refreshNotificationResources();
      return res.ok;
    } catch (e) {
      return false;
    }
  },

  /**
   * Xóa 1 thông báo
   */
  async deleteNotification(id: string): Promise<boolean> {
    try {
      const token = await authStorage.getToken();
      if (!token) return true;

      const res = await fetch(`${API_BASE_URL}/notifications/${id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
        },
      });
      if (res.ok) refreshNotificationResources();
      return res.ok;
    } catch (e) {
      return false;
    }
  },

  /**
   * Xóa tất cả thông báo đã đọc
   */
  async clearAllRead(): Promise<boolean> {
    try {
      const token = await authStorage.getToken();
      if (!token) return true;

      const res = await fetch(`${API_BASE_URL}/notifications/clear-all`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
        },
      });
      if (res.ok) refreshNotificationResources();
      return res.ok;
    } catch (e) {
      return false;
    }
  },
};

function getWeekRanges() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const toYMD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const currentDay = now.getDay(); // 0 = CN, 1 = Thứ 2...
  const diffToMonday = currentDay === 0 ? -6 : 1 - currentDay;
  const mondayThisWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);

  const mondayLastWeek = new Date(mondayThisWeek);
  mondayLastWeek.setDate(mondayThisWeek.getDate() - 7);
  const sundayLastWeek = new Date(mondayLastWeek);
  sundayLastWeek.setDate(mondayLastWeek.getDate() + 6);

  const mondayTwoWeeksAgo = new Date(mondayLastWeek);
  mondayTwoWeeksAgo.setDate(mondayLastWeek.getDate() - 7);
  const sundayTwoWeeksAgo = new Date(mondayTwoWeeksAgo);
  sundayTwoWeeksAgo.setDate(mondayTwoWeeksAgo.getDate() + 6);

  // Thời điểm 08:00 sáng Thứ 2 tuần này
  const mondayMorning8AM = new Date(
    mondayThisWeek.getFullYear(),
    mondayThisWeek.getMonth(),
    mondayThisWeek.getDate(),
    8,
    0,
    0
  );

  return {
    lastWeekFrom: toYMD(mondayLastWeek),
    lastWeekTo: toYMD(sundayLastWeek),
    prevWeekFrom: toYMD(mondayTwoWeeksAgo),
    prevWeekTo: toYMD(sundayTwoWeeksAgo),
    mondayMorningIso: mondayMorning8AM.toISOString(),
  };
}

async function buildDynamicWeeklyNotification(token?: string | null): Promise<AppNotification | null> {
  const { lastWeekFrom, lastWeekTo, prevWeekFrom, prevWeekTo, mondayMorningIso } = getWeekRanges();

  let lastWeekExpense = 0;
  let prevWeekExpense = 0;

  if (token) {
    try {
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      };
      const [lastWeekRes, prevWeekRes] = await Promise.all([
        fetch(`${API_BASE_URL}/transactions/summary?fromDate=${lastWeekFrom}&toDate=${lastWeekTo}`, { headers }),
        fetch(`${API_BASE_URL}/transactions/summary?fromDate=${prevWeekFrom}&toDate=${prevWeekTo}`, { headers }),
      ]);

      if (lastWeekRes.ok) {
        const lwJson = await lastWeekRes.json();
        const rawSummary = lwJson?.data?.summary || lwJson?.summary || {};
        lastWeekExpense = Number(rawSummary.totalExpense || 0);
      }
      if (prevWeekRes.ok) {
        const pwJson = await prevWeekRes.json();
        const rawPrevSummary = pwJson?.data?.summary || pwJson?.summary || {};
        prevWeekExpense = Number(rawPrevSummary.totalExpense || 0);
      }
    } catch {
      // ignore network error and fallback below
    }
  }

  const formattedSpent = Math.round(lastWeekExpense).toLocaleString('vi-VN') + 'đ';
  let comparisonText = '';

  if (prevWeekExpense > 0) {
    const diff = lastWeekExpense - prevWeekExpense;
    const pct = Math.round((Math.abs(diff) / prevWeekExpense) * 100);
    if (diff < 0) {
      comparisonText = `, giảm ${pct}% so với tuần trước`;
    } else if (diff > 0) {
      comparisonText = `, tăng ${pct}% so với tuần trước`;
    } else {
      comparisonText = ', giữ nguyên mức chi so với tuần trước';
    }
  } else if (lastWeekExpense > 0) {
    comparisonText = ' trong tuần vừa qua';
  } else {
    comparisonText = ' (tuần qua chưa phát sinh khoản chi tiêu nào)';
  }

  return {
    id: `weekly-report-${lastWeekFrom}`,
    type: 'WEEKLY_REPORT',
    priority: 'MEDIUM',
    title: '📊 Báo cáo tài chính tuần của bạn đã sẵn sàng!',
    body: `Tuần qua bạn đã chi ${formattedSpent}${comparisonText}. Xem ngay báo cáo nhé!`,
    actionUrl: `/reports?period=last_week&from=${lastWeekFrom}&to=${lastWeekTo}`,
    actionText: 'Xem ngay',
    data: {
      periodPreset: 'LAST_WEEK',
      fromDate: lastWeekFrom,
      toDate: lastWeekTo,
    },
    isRead: false,
    createdAt: mondayMorningIso,
  };
}

async function buildFallbackNotificationsWithRealWeeklyReport(token?: string | null): Promise<AppNotification[]> {
  const mocks = getMockNotifications();
  const dynamicWeekly = await buildDynamicWeeklyNotification(token);
  if (!dynamicWeekly) return mocks;
  return mocks.map((item) => (item.type === 'WEEKLY_REPORT' ? dynamicWeekly : item));
}

function getMockNotifications(): AppNotification[] {
  return [];
}
