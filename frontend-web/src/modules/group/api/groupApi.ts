import { isAxiosError } from 'axios';
import { api } from '../../core/api/api';
import { postMedia } from '../../core/api/mediaApi';
import { getStoredUser } from '../../auth/api/authApi';
import { invalidateQueryCache } from '../../core/utils/queryCache';

export type GroupType = 'FAMILY' | 'ROOMMATE' | 'TRAVEL' | 'PROJECT' | 'COUPLE' | 'OTHER';
export type MemberRole = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER' | 'CHILD';
export type SplitMethod = 'EQUAL' | 'EXACT' | 'PERCENTAGE' | 'SHARES';

export interface GroupResponse {
  id: string;
  name: string;
  description?: string;
  groupType: GroupType;
  baseCurrency: string;
  avatarKey?: string;
  ownerId: string;
  status: string;
  memberCount: number;
  childWalletCount: number;
  totalExpenses: number;
  unreadMessageCount: number;
  myRole: MemberRole;
  myBalance: number;
  lastActivityAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface GroupMemberResponse {
  childProfile?: boolean;
  id: string;
  groupId: string;
  userId: string;
  role: MemberRole;
  nickname?: string;
  status: string;
  joinedAt: string;
  user?: {
    id: string;
    fullName: string;
    displayName?: string;
    email: string;
    avatarUrl?: string;
    avatarKey?: string;
  };
}

export interface ExpenseSplitItem {
  userId: string;
  amount: number;
  percentage?: number;
  shares?: number;
  isPaid?: boolean;
}

export interface GroupExpenseResponse {
  financialPurpose?: CreateExpenseRequest['financialPurpose'];
  id: string;
  groupId: string;
  description: string;
  amount: number;
  currency: string;
  paidByUserId: string;
  paymentSource: 'GROUP_FUND' | 'PERSONAL_ACCOUNT';
  categoryId?: string;
  splitMethod: SplitMethod;
  expenseDate: string;
  notes?: string;
  payer?: {
    fullName: string;
    avatarKey?: string;
  };
  category?: {
    name: string;
    icon?: string;
    color?: string;
  };
  splits?: {
    userId: string;
    amount: number;
    userName?: string;
  }[];
  commentCount?: number;
  createdAt: string;
}

export interface SimplifiedDebt {
  fromUserId: string;
  toUserId: string;
  amount: number;
  fromUser?: { fullName: string; avatarKey?: string };
  toUser?: { fullName: string; avatarKey?: string };
}

export interface GroupBalanceResponse {
  balances: {
    userId: string;
    balance: number;
    totalPaid: number;
    totalOwed: number;
    personalExpensePaid?: number;
    fundContribution?: number;
    fundReserveShare?: number;
    user?: { fullName: string; avatarKey?: string };
  }[];
  simplifiedDebts: SimplifiedDebt[];
  totalGroupExpenses: number;
  isFullySettled: boolean;
}

export interface GroupMonthlyCategoryStat {
  categoryId: string;
  categoryName: string;
  categoryIcon?: string;
  categoryColor?: string;
  totalAmount: number;
  percentage: number;
  count: number;
}

export interface GroupMonthlyStatisticsResponse {
  year: number;
  month: number;
  totalIncome: number;
  totalExpense: number;
  remaining: number;
  fundBalance: number;
  transactionCount: number;
  trendPercentage?: number | null;
  categoryStats: GroupMonthlyCategoryStat[];
}

export interface GroupFundResponse {
  id: string;
  groupId: string;
  currency: string;
  balance: number;
  updatedAt?: string;
}

export interface GroupFundContributionResponse {
  id: string;
  contributorUserId: string;
  contributorName: string;
  amount: number;
  contributedAt: string;
  createdAt?: string;
  note?: string;
  periodId?: string;
  sourceType?: 'MANAGED_ACCOUNT' | 'EXTERNAL_TRANSFER' | 'CASH' | 'OTHER';
  status?: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED';
  confirmedAt?: string;
  rejectionReason?: string;
}

export interface GroupFinanceConfigResponse {
  groupId: string;
  useSharedFund: boolean;
  useContributionPeriods: boolean;
  allowMemberSplits: boolean;
  allowDebtSimplification: boolean;
  allowFundReimbursements: boolean;
  version: number;
}

export interface ContributionMemberProgress {
  avatarUrl?: string;
  userId: string;
  fullName: string;
  requiredAmount: number;
  confirmedAmount: number;
  pendingAmount: number;
  outstandingAmount: number;
  excessAmount: number;
  exempt: boolean;
  overdue: boolean;
  status: 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERPAID' | 'EXEMPT';
}

export interface ContributionPeriodResponse {
  id: string;
  groupId: string;
  name: string;
  description?: string;
  startDate: string;
  dueDate: string;
  allocationMethod: 'EQUAL' | 'EXACT' | 'PERCENTAGE' | 'VOLUNTARY';
  frequency: 'ONCE' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY';
  status: 'DRAFT' | 'ACTIVE' | 'CLOSED' | 'CANCELLED';
  requiredTotal: number;
  fundraisingTarget?: number;
  confirmedAmount: number;
  completedObligationAmount: number;
  pendingAmount: number;
  outstandingAmount: number;
  excessAmount: number;
  obligationProgressPercent: number;
  fundraisingProgressPercent?: number;
  completedMembers: number;
  incompleteMembers: number;
  members: ContributionMemberProgress[];
}

export type ContributionPeriodInput = {
  name: string; description?: string; startDate: string; dueDate: string;
  allocationMethod: ContributionPeriodResponse['allocationMethod'];
  frequency: ContributionPeriodResponse['frequency']; fundraisingTarget?: number;
  members: { userId: string; amount: number; percentage?: number; exempt: boolean; exemptionReason?: string }[];
};

export type ContributionPeriodPreview = { requiredTotal: number; amounts: Record<string, number> };

export interface FundReimbursementResponse {
  walletAuthorized: boolean;
  authorizedAccountId?: string | null;
  id: string;
  groupId: string;
  expenseId: string;
  beneficiaryUserId: string;
  totalAmount: number;
  reimbursedAmount: number;
  remainingAmount: number;
  status: 'PENDING' | 'PARTIAL' | 'COMPLETED' | 'CANCELLED';
  createdAt: string;
}

export interface GroupCommentResponse {
  id: string;
  commentableType: 'GROUP_EXPENSE' | 'FUND_CONTRIBUTION';
  commentableId: string;
  userId: string;
  content: string;
  parentCommentId?: string;
  createdAt: string;
  updatedAt?: string;
  user?: { fullName?: string; avatarUrl?: string; avatarKey?: string };
}

export interface SettlementResponse {
  id: string;
  groupId: string;
  /** API hiện dùng from/to; payer/payee được giữ để đọc dữ liệu cũ. */
  fromUserId?: string;
  toUserId?: string;
  payerId?: string;
  payeeId?: string;
  amount: number;
  currency: string;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED';
  settlementDate: string;
  notes?: string;
  fromUser?: { fullName: string };
  toUser?: { fullName: string };
  payer?: { fullName: string };
  payee?: { fullName: string };
}

export interface ChildWalletResponse {
  id: string;
  groupId: string;
  userId?: string;
  childUsername?: string;
  childName: string;
  avatarKey?: string;
  avatarUrl?: string;
  dateOfBirth?: string;
  age?: number;
  balance: number;
  currency: string;
  weeklyAllowance?: number;
  allowanceSource?: 'PERSONAL_ACCOUNT' | 'GROUP_FUND';
  allowanceAccountId?: string;
  nextAllowanceDate?: string;
  privacyLevel?: 'FULL_ACCESS' | 'PARENT_SUPERVISED' | 'VIEW_ONLY';
  spendLimitDaily?: number;
  spendLimitWeekly?: number;
  spentToday?: number;
  spentThisWeek?: number;
  createdAt?: string;
  updatedAt?: string;
  stats?: {
    totalSpentThisMonth: number;
    pendingRequestCount: number;
    completedChoreCount: number;
    totalChoreEarnings: number;
  };
}

export interface CreateGroupRequest {
  name: string;
  description?: string;
  groupType: GroupType;
  baseCurrency?: string;
}

export interface CreateExpenseRequest {
  description: string;
  amount: number;
  currency?: string;
  paidByUserId: string;
  paymentSource: 'GROUP_FUND' | 'PERSONAL_ACCOUNT';
  financialPurpose?: 'MEMBER_SPLIT' | 'FUND_EXPENSE' | 'FUND_REIMBURSEMENT' | 'VOLUNTARY_SPEND';
  sourceAccountId?: string;
  categoryId?: string;
  splitMethod?: SplitMethod;
  expenseDate?: string;
  notes?: string;
  splits?: {
    userId: string;
    amount?: number;
    percentage?: number;
    shares?: number;
  }[];
}

export interface CreateSettlementRequest {
  fromUserId?: string;
  payeeId: string;
  sourceAccountId: string;
  amount: number;
  currency?: string;
  notes?: string;
}
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}

export interface CreateChildWalletRequest {
  childName: string;
  avatarKey?: string;
  username?: string;
  password?: string;
  dateOfBirth?: string;
  balance?: number;
  weeklyAllowance?: number;
  allowanceSource?: 'PERSONAL_ACCOUNT' | 'GROUP_FUND';
  allowanceAccountId?: string;
  privacyLevel?: 'FULL_ACCESS' | 'PARENT_SUPERVISED' | 'VIEW_ONLY';
  spendLimitDaily?: number;
  spendLimitWeekly?: number;
}

export interface UpdateChildWalletRequest {
  childName?: string;
  avatarKey?: string;
  dateOfBirth?: string;
  weeklyAllowance?: number;
  allowanceSource?: 'PERSONAL_ACCOUNT' | 'GROUP_FUND';
  allowanceAccountId?: string;
  privacyLevel?: 'FULL_ACCESS' | 'PARENT_SUPERVISED' | 'VIEW_ONLY';
  spendLimitDaily?: number;
  spendLimitWeekly?: number;
}

export interface UserSearchResult {
  id: string;
  email: string;
  username: string;
  fullName: string;
  avatarUrl?: string;
}

export interface GroupInvitationResponse {
  id: string;
  groupId: string;
  groupName: string;
  groupType: GroupType;
  inviterId: string;
  inviterName: string;
  inviteeId: string;
  inviteeName?: string;
  inviteeEmail?: string;
  inviteeAvatarUrl?: string;
  role: MemberRole;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
  createdAt?: string;
}

export interface MessageAttachmentItem {
  id?: string;
  fileKey: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  thumbnailKey?: string;
  width?: number;
  height?: number;
}

export interface GroupMessageReactionItem {
  reaction: string;
  userId: string;
  userName?: string;
}

export interface ChatSummary {
  groupId: string;
  groupName: string;
  groupAvatar: string | null;
  groupType: GroupType;
  memberCount: number;
  lastSenderId: string | null;
  lastMessageId: string | null;
  lastMessagePreview: string | null;
  lastMessageType: GroupMessageResponse['messageType'] | null;
  lastMessageAt: string | null;
  lastSenderName: string | null;
  unreadCount: number;
  notificationEnabled: boolean;
}

export interface ChatHistory {
  items: GroupMessageResponse[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface GroupMessageResponse {
  id: string;
  groupId: string;
  senderId: string;
  messageType: 'TEXT' | 'EXPENSE_CARD' | 'IMAGE' | 'SYSTEM';
  content: string;
  replyToMessageId?: string;
  expenseId?: string;
  attachments?: MessageAttachmentItem[];
  readByCount?: number;
  readByUserIds?: string[];
  isEdited?: boolean;
  isRecalled?: boolean;
  reactions?: GroupMessageReactionItem[];
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string;
  sender?: {
    id: string;
    fullName: string;
    displayName: string;
    avatarKey?: string;
  };
}

export interface SpendRequestItem {
  id: string;
  walletId: string;
  amount: number;
  currency?: string;
  categoryId?: string;
  description: string;
  notes?: string;
  imageKey?: string;
  thumbnailKey?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  respondedByUserId?: string;
  respondedByUserName?: string;
  respondedAt?: string;
  responseNotes?: string;
  rejectionReason?: string;
  createdAt: string;
  category?: {
    id: string;
    name: string;
    icon?: string;
    color?: string;
  };
  child?: {
    name: string;
    age?: number;
    avatarKey?: string;
  };
}

export interface CreateChildSpendRequestPayload {
  amount: number;
  categoryId?: string;
  description: string;
  notes?: string;
  imageKey?: string;
  receiptId?: string;
}

export interface ChildChoreItem {
  id: string;
  walletId: string;
  title: string;
  description?: string;
  rewardAmount: number;
  currency?: string;
  frequency?: 'ONCE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
  difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
  dueDate?: string;
  icon?: string;
  status: 'ASSIGNED' | 'IN_PROGRESS' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'FAILED';
  approvedByUserId?: string;
  approvedByUserName?: string;
  approvedAt?: string;
  rejectionReason?: string;
  rejectedAt?: string;
  completionNotes?: string;
  createdAt?: string;
}

export interface CreateChoreRequest {
  title: string;
  description?: string;
  rewardAmount: number;
  frequency?: 'ONCE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
  dueDate?: string;
  difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
  icon?: string;
}

export interface ReimbursementPayment {
  id: string;
  amount: number;
  paidAt: string;
  note?: string;
  wallet: boolean;
}

export const groupApi = {
  async previewContributionPeriod(groupId: string, payload: ContributionPeriodInput): Promise<ContributionPeriodPreview> {
    const res = await api.post(`/groups/${groupId}/contribution-periods/preview`, payload);
    return res.data?.data ?? res.data;
  },
  async remindContributionPeriod(groupId: string, periodId: string): Promise<void> {
    await api.post(`/groups/${groupId}/contribution-periods/${periodId}/remind`);
  },
  async adjustContributionObligation(groupId: string, periodId: string, userId: string, payload: { amount: number; exempt: boolean; reason: string }): Promise<ContributionPeriodResponse> {
    const res = await api.put(`/groups/${groupId}/contribution-periods/${periodId}/obligations/${userId}`, payload);
    return res.data?.data ?? res.data;
  },
  async reviewSettlement(groupId: string, id: string, action: 'cancel' | 'reject', reason?: string): Promise<void> {
    await api.post(`/groups/${groupId}/settlements/${id}/${action}`, action === 'reject' ? { reason } : undefined);
  },
  async closeContributionPeriod(groupId: string, periodId: string): Promise<ContributionPeriodResponse> {
    const res = await api.post(`/groups/${groupId}/contribution-periods/${periodId}/close`, undefined);
    return res.data?.data ?? res.data;
  },
  async setReimbursementWallet(groupId: string, id: string, accountId: string | null): Promise<FundReimbursementResponse> {
    const res = await api.put(`/groups/${groupId}/fund/reimbursements/${id}/wallet-consent`, { accountId });
    return res.data?.data ?? res.data;
  },
  async getReimbursementHistory(groupId: string, id: string): Promise<ReimbursementPayment[]> {
    const res = await api.get(`/groups/${groupId}/fund/reimbursements/${id}/payments`);
    return res.data?.data ?? res.data;
  },
  async payReimbursement(groupId: string, id: string, payload: { amount: number; useAuthorizedWallet: boolean; note?: string }, key: string): Promise<FundReimbursementResponse> {
    const res = await api.post(`/groups/${groupId}/fund/reimbursements/${id}/payments`, payload, { headers: { 'Idempotency-Key': key } });
    if (payload.useAuthorizedWallet) invalidateQueryCache(['transactions:', 'accounts:', 'reports:']);
    return res.data?.data ?? res.data;
  },
  // 1. Quản lý nhóm
  async getGroups(): Promise<GroupResponse[]> {
    try {
      const res = await api.get('/groups');
      const data = res.data;
      if (Array.isArray(data)) return data;
      if (data?.content && Array.isArray(data.content)) return data.content;
      if (data?.data && Array.isArray(data.data)) return data.data;
      return [];
    } catch {
      return [];
    }
  },

  async getGroupDetail(groupId: string): Promise<GroupResponse | null> {
    try {
      const res = await api.get(`/groups/${groupId}`);
      return res.data?.data || res.data || null;
    } catch {
      return null;
    }
  },

  async createGroup(req: CreateGroupRequest): Promise<GroupResponse> {
    const res = await api.post('/groups', req);
    return res.data?.data || res.data;
  },

  async updateGroup(groupId: string, req: Partial<CreateGroupRequest>): Promise<GroupResponse> {
    const res = await api.put(`/groups/${groupId}`, req);
    return res.data?.data || res.data;
  },

  async deleteGroup(groupId: string): Promise<void> {
    await api.delete(`/groups/${groupId}`);
  },

  async toggleNotification(groupId: string, enabled: boolean): Promise<boolean> {
    try {
      await api.put(`/groups/${groupId}/notifications?enabled=${enabled}`);
      return true;
    } catch {
      return false;
    }
  },

  async leaveGroup(groupId: string): Promise<void> {
    await api.post(`/groups/${groupId}/leave`);
  },

  // 2. Thành viên
  async getMembers(groupId: string): Promise<GroupMemberResponse[]> {
    try {
      const res = await api.get(`/groups/${groupId}/members`);
      const data = res.data;
      if (Array.isArray(data)) return data;
      if (data?.data && Array.isArray(data.data)) return data.data;
      return [];
    } catch {
      return [];
    }
  },

  async searchUsers(query: string): Promise<UserSearchResult[]> {
    if (!query || query.trim().length < 2) return [];
    try {
      const res = await api.get(`/users/search?q=${encodeURIComponent(query.trim())}`);
      const data = res.data;
      if (Array.isArray(data)) return data;
      if (data?.data && Array.isArray(data.data)) return data.data;
      return [];
    } catch {
      return [];
    }
  },

  async addMember(groupId: string, req: { userId: string; role?: MemberRole; contributionRatio?: number }): Promise<GroupInvitationResponse> {
    const res = await api.post(`/groups/${groupId}/members`, req);
    return res.data?.data || res.data;
  },

  async getPendingInvitations(): Promise<GroupInvitationResponse[]> {
    try {
      const res = await api.get('/groups/invitations/pending');
      const data = res.data;
      if (Array.isArray(data)) return data;
      if (data?.data && Array.isArray(data.data)) return data.data;
      return [];
    } catch {
      return [];
    }
  },

  async acceptInvitation(invitationId: string): Promise<GroupMemberResponse> {
    const res = await api.post(`/groups/invitations/${invitationId}/accept`);
    return res.data?.data || res.data;
  },

  async rejectInvitation(invitationId: string): Promise<void> {
    await api.post(`/groups/invitations/${invitationId}/reject`);
  },

  async getSentPendingInvitations(groupId: string): Promise<GroupInvitationResponse[]> {
    const res = await api.get(`/groups/${groupId}/invitations/pending`);
    return res.data?.data || res.data || [];
  },

  async cancelInvitation(groupId: string, invitationId: string): Promise<void> {
    await api.delete(`/groups/${groupId}/invitations/${invitationId}`);
  },

  async updateMember(groupId: string, userId: string, req: { role?: MemberRole; contributionRatio?: number }): Promise<GroupMemberResponse> {
    const res = await api.put(`/groups/${groupId}/members/${userId}`, req);
    return res.data?.data || res.data;
  },

  async removeMember(groupId: string, userId: string): Promise<void> {
    await api.delete(`/groups/${groupId}/members/${userId}`);
  },

  // 3. Chi tiêu chung & số dư

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
