import { compareMessages } from '../../core/realtime/history';
import { MediaUploadBusyError } from '../../core/utils/mediaUploadRetry';
import { useGroupRevocation, useTypingReporter } from '../../core/realtime/hooks';
import { realtime } from '../../core/realtime/client';
import { useLayoutEffect } from 'react';
import { useChatHistory } from '../api/useChatHistory';
import { getUsableChatAttachmentUrl } from '../api/chatAttachmentUrls';
import { LazyMediaImage } from '../../core/components/LazyMediaImage';
import { refreshResource, usePolledResource } from '../../core/utils/restPolling';
import type { ChatSummary } from '../api/groupApi';
import { useEffect, useState, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { isAxiosError } from 'axios';
import {
  Users,
  Search,
  X,
  Check,
  UserPlus,
} from 'lucide-react';
import { FinanceIcon, resolveCategoryIconName, type IconName } from '../../core/components/FinanceIcon';
import { ConfirmDeleteModal } from '../../core/components/ConfirmDeleteModal';
import { DatePicker } from '../../core/components/DatePicker';
import { subscribeFinAiActionCompleted } from '../../core/utils/finaiSyncEvents';
import {
  groupApi,
  type GroupResponse,
  type GroupMemberResponse,
  type GroupExpenseResponse,
  type GroupBalanceResponse,
  type GroupFundResponse,
  type GroupFundContributionResponse,
  type GroupMonthlyStatisticsResponse,
  type GroupCommentResponse,
  type SettlementResponse,
  type ChildWalletResponse,
  type GroupType,
  type UserSearchResult,
  type GroupInvitationResponse,
  type GroupMessageResponse,
  type SpendRequestItem,
  type ChildChoreItem,
  type ContributionPeriodResponse,
  type ContributionPeriodPreview,
  type GroupFinanceConfigResponse,
  type FundReimbursementResponse,
} from '../api/groupApi';
import { getStoredUser, getWebSessionEpoch } from '../../auth/api/authApi';
import { userApi } from '../../user/api/userApi';
import { accountApi, type AccountItem } from '../../account-management/api/accountApi';
import { CHORE_ICONS, resolveChoreIconUrl } from '../../child-wallet/components/choreIcons';
import './GroupManagementScreen.css';
import { FundOperations } from '../components/fund/FundOperations';
import { FinanceSettings } from '../components/fund/FinanceSettings';
import { AccountDropdown, CategoryDropdown, PaymentSourceDropdown } from '../components/fund/RichSelectors';
import { GroupOverviewHeaderAndPeriod } from '../components/fund/GroupOverviewHeaderAndPeriod';

const SPLIT_LABELS = { EQUAL: 'Chia đều', EXACT: 'Số tiền cụ thể', PERCENTAGE: 'Phần trăm', SHARES: 'Số phần' };
const PURPOSE_LABELS = {
  FUND_EXPENSE: 'Chi từ quỹ chung',
  MEMBER_SPLIT: 'Chi cá nhân và chia tiền',
  FUND_REIMBURSEMENT: 'Ứng tiền, quỹ hoàn trả',
  VOLUNTARY_SPEND: 'Tự nguyện chi',
};

interface GroupManagementScreenProps {
  onNotify: (message: string) => void;
}

const LAST_SELECTED_GROUP_KEY = 'finora:last-selected-group-id';

function getGroupTypeLabel(type: GroupType): { label: string; icon: IconName; bg: string; color: string; darkBg: string; darkColor: string; darkBorder: string } {
  switch (type) {
    case 'FAMILY':
      return { label: 'Gia đình', icon: 'home', bg: '#ecfdf5', color: '#007F53', darkBg: 'rgba(16, 185, 129, 0.15)', darkColor: '#34d399', darkBorder: 'rgba(16, 185, 129, 0.3)' };
    case 'ROOMMATE':
      return { label: 'Bạn cùng phòng', icon: 'users', bg: '#eff6ff', color: '#2563eb', darkBg: 'rgba(59, 130, 246, 0.15)', darkColor: '#60a5fa', darkBorder: 'rgba(59, 130, 246, 0.3)' };
    case 'TRAVEL':
      return { label: 'Du lịch / Dã ngoại', icon: 'map', bg: '#fef3c7', color: '#d97706', darkBg: 'rgba(245, 158, 11, 0.15)', darkColor: '#fbbf24', darkBorder: 'rgba(245, 158, 11, 0.3)' };
    case 'PROJECT':
      return { label: 'Dự án / Quỹ chung', icon: 'briefcase', bg: '#f3e8ff', color: '#7c3aed', darkBg: 'rgba(168, 85, 247, 0.15)', darkColor: '#c084fc', darkBorder: 'rgba(168, 85, 247, 0.3)' };
    case 'COUPLE':
      return { label: 'Cặp đôi', icon: 'heart', bg: '#ffe4e6', color: '#e11d48', darkBg: 'rgba(244, 63, 94, 0.15)', darkColor: '#fb7185', darkBorder: 'rgba(244, 63, 94, 0.3)' };
    default:
      return { label: 'Nhóm chung', icon: 'users', bg: '#f1f5f9', color: '#475569', darkBg: 'rgba(148, 163, 184, 0.15)', darkColor: '#94a3b8', darkBorder: 'rgba(148, 163, 184, 0.3)' };
  }
}

function formatMessengerDateDivider(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    const now = new Date();
    const timeStr = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });

    // Compare date parts
    const dYear = d.getFullYear();
    const dMonth = d.getMonth();
    const dDate = d.getDate();

    const nowYear = now.getFullYear();
    const nowMonth = now.getMonth();
    const nowDate = now.getDate();

    const isToday = dYear === nowYear && dMonth === nowMonth && dDate === nowDate;

    // Check yesterday
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday = dYear === yesterday.getFullYear() && dMonth === yesterday.getMonth() && dDate === yesterday.getDate();

    if (isToday) {
      return timeStr;
    }
    if (isYesterday) {
      return `${timeStr} Hôm qua`;
    }

    // Days difference
    const diffMs = now.getTime() - d.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // Within current week (less than 7 days) -> format "08:29 T2", "08:29 T3", etc.
    if (diffDays < 7) {
      const dayIndex = d.getDay(); // 0 is Sunday, 1 is Monday ...
      const vnDays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
      return `${timeStr} ${vnDays[dayIndex]}`;
    }

    // Older: format "08:29, 24 Thg 10" or "08:29, 24/10/2026"
    if (dYear === nowYear) {
      const day = String(dDate).padStart(2, '0');
      const month = String(dMonth + 1).padStart(2, '0');
      return `${timeStr}, ${day}/${month}`;
    }

    const day = String(dDate).padStart(2, '0');
    const month = String(dMonth + 1).padStart(2, '0');
    return `${timeStr}, ${day}/${month}/${dYear}`;
  } catch {
    return '';
  }
}

export function GroupManagementScreen({ onNotify }: GroupManagementScreenProps) {
  const currentUser = getStoredUser();
  const [searchParams] = useSearchParams();

  const [groups, setGroups] = useState<GroupResponse[]>([]);
  const [groupListSearch, setGroupListSearch] = useState('');
  const [groupListTypeFilter, setGroupListTypeFilter] = useState<'ALL' | GroupType>('ALL');
  const [showGroupFilterMenu, setShowGroupFilterMenu] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState<GroupResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Group Details Sub-tabs
  const [activeTab, setActiveTab] = useState<'OVERVIEW' | 'EXPENSES' | 'CHAT' | 'BALANCES' | 'MEMBERS' | 'CHILD_WALLETS' | 'SETTINGS'>('OVERVIEW');

  // Group Settings Tab States
  const [settingsGroupName, setSettingsGroupName] = useState('');
  const [settingsGroupDesc, setSettingsGroupDesc] = useState('');
  const [settingsGroupType, setSettingsGroupType] = useState<GroupType>('FAMILY');
  const [groupNotificationEnabled, setGroupNotificationEnabled] = useState(true);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  useEffect(() => {
    if (selectedGroup) {
      setSettingsGroupName(selectedGroup.name || '');
      setSettingsGroupDesc(selectedGroup.description || '');
      setSettingsGroupType(selectedGroup.groupType || 'FAMILY');
    }
  }, [selectedGroup]);

  // Tab Data
  const [members, setMembers] = useState<GroupMemberResponse[]>([]);
  const [sentPendingInvitations, setSentPendingInvitations] = useState<GroupInvitationResponse[]>([]);
  const [expenses, setExpenses] = useState<GroupExpenseResponse[]>([]);
  const [balances, setBalances] = useState<GroupBalanceResponse | null>(null);
  const [settlements, setSettlements] = useState<SettlementResponse[]>([]);
  const [childWallets, setChildWallets] = useState<ChildWalletResponse[]>([]);
  const [messages, setMessages] = useState<GroupMessageResponse[]>([]);
  const [newMessageText, setNewMessageText] = useState('');
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const [selectedMessageTimeId, setSelectedMessageTimeId] = useState<string | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [typingMemberNames, setTypingMemberNames] = useState<string[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const firstUnreadMessageRef = useRef<HTMLDivElement | null>(null);
  const chatContainerRef = useRef<HTMLDivElement | null>(null);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);

  // File / Image Attachment State
  const [selectedAttachment, setSelectedAttachment] = useState<File | null>(null);
  const [attachmentPreviewUrl, setAttachmentPreviewUrl] = useState<string | null>(null);
  const sentImagePreviews = useRef(new Map<string, string>());
  useEffect(() => {
    if (attachmentPreviewUrl) return () => URL.revokeObjectURL(attachmentPreviewUrl);
  }, [attachmentPreviewUrl]);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  // Lightbox Modal View Full Image State
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  // Message Actions (3 dots, React, Edit, Recall, Delete for me)
  const [activeMenuMessageId, setActiveMenuMessageId] = useState<string | null>(null);
  const [activeReactionMessageId, setActiveReactionMessageId] = useState<string | null>(null);
  const [editingMessage, setEditingMessage] = useState<{ id: string; text: string } | null>(null);
  const [viewingReactionModalMessage, setViewingReactionModalMessage] = useState<GroupMessageResponse | null>(null);
  const [reactionModalTab, setReactionModalTab] = useState<string>('ALL');

  const handleToggleReaction = async (msgId: string, emoji: string) => {
    if (!selectedGroup) return;
    try {
      const updated = await groupApi.reactToMessage(selectedGroup.id, msgId, emoji);
      setMessages((prev) => prev.map((m) => (m.id === msgId ? updated : m)));
      setActiveReactionMessageId(null);
      // Also update viewingReactionModalMessage if open
      setViewingReactionModalMessage((prev) => (prev && prev.id === msgId ? updated : prev));
    } catch {
      onNotify('Không thể thả cảm xúc');
    }
  };
  const [hiddenMessageIds, setHiddenMessageIds] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem('chat_hidden_message_ids');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const handleHideMessageForMe = (msgId: string) => {
    setHiddenMessageIds((prev) => {
      const next = [...prev, msgId];
      try {
        localStorage.setItem('chat_hidden_message_ids', JSON.stringify(next));
      } catch { }
      return next;
    });
    setActiveMenuMessageId(null);
    onNotify('Đã xóa tin nhắn ở phía bạn');
  };

  const handleRecallMessage = async (msgId: string) => {
    if (!selectedGroup) return;
    try {
      const updated = await groupApi.recallMessage(selectedGroup.id, msgId);
      setMessages((prev) => prev.map((m) => (m.id === msgId ? updated : m)));
      setActiveMenuMessageId(null);
      onNotify('Đã thu hồi tin nhắn với mọi người');
    } catch {
      onNotify('Không thể thu hồi tin nhắn');
    }
  };

  const handleSaveEditMessage = async () => {
    if (!selectedGroup || !editingMessage) return;
    const trimmed = editingMessage.text.trim();
    if (!trimmed) {
      onNotify('Nội dung tin nhắn không được để trống');
      return;
    }
    try {
      const updated = await groupApi.updateMessage(selectedGroup.id, editingMessage.id, trimmed);
      setMessages((prev) => prev.map((m) => (m.id === editingMessage.id ? updated : m)));
      setEditingMessage(null);
      onNotify('Đã cập nhật tin nhắn');
    } catch {
      onNotify('Không thể sửa tin nhắn');
    }
  };

  const handleDownloadFile = async (e: React.MouseEvent, url: string, fileName?: string) => {
    e.stopPropagation();
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Download failed');
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = fileName || 'download';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(blobUrl);
      const isImg = blob.type.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(fileName || '');
      onNotify(isImg ? 'Đã lưu ảnh thành công!' : 'Đã tải xuống tệp thành công!');
    } catch {
      window.open(url, '_blank');
      onNotify('Không thể tải trực tiếp, đã mở ảnh trong tab mới.');
    }
  };

  // Modal Create Child Wallet State
  const [isChildWalletModalOpen, setIsChildWalletModalOpen] = useState(false);
  const [childWalletMode, setChildWalletMode] = useState<'MODE_1' | 'MODE_2'>('MODE_2'); // MODE_1 = Thành viên hiện có, MODE_2 = Tạo tài khoản mới cho bé
  const [childWalletName, setChildWalletName] = useState('');
  const [childWalletAvatarKey, setChildWalletAvatarKey] = useState<string>('kid_boy');
  const [isUploadingCreateAvatar, setIsUploadingCreateAvatar] = useState(false);
  const [childWalletBirth, setChildWalletBirth] = useState('');
  const [childWalletAllowance, setChildWalletAllowance] = useState('');
  const [childWalletAllowanceSource, setChildWalletAllowanceSource] = useState<'PERSONAL_ACCOUNT' | 'GROUP_FUND'>('PERSONAL_ACCOUNT');
  const [childWalletAllowanceAccountId, setChildWalletAllowanceAccountId] = useState('');
  const [childWalletInitialBalance, setChildWalletInitialBalance] = useState('');
  const [childUsername, setChildUsername] = useState('');
  const [childPassword, setChildPassword] = useState('');
  const [childShareBalance, setChildShareBalance] = useState(true);
  const [isSubmittingChildWallet, setIsSubmittingChildWallet] = useState(false);

  // Modal Edit Child Wallet State
  const [editingChildWallet, setEditingChildWallet] = useState<ChildWalletResponse | null>(null);
  const [editChildName, setEditChildName] = useState('');
  const [editChildAvatarKey, setEditChildAvatarKey] = useState<string>('kid_boy');
  const [isUploadingEditAvatar, setIsUploadingEditAvatar] = useState(false);
  const [editChildBirth, setEditChildBirth] = useState('');
  const [editChildAllowance, setEditChildAllowance] = useState('');
  const [editChildAllowanceSource, setEditChildAllowanceSource] = useState<'PERSONAL_ACCOUNT' | 'GROUP_FUND'>('PERSONAL_ACCOUNT');
  const [editChildAllowanceAccountId, setEditChildAllowanceAccountId] = useState('');
  const [isSubmittingEditChildWallet, setIsSubmittingEditChildWallet] = useState(false);

  // Reset Child Password Modal State
  const [resetPassWallet, setResetPassWallet] = useState<ChildWalletResponse | null>(null);
  const [newChildPassword, setNewChildPassword] = useState('');
  const [isSubmittingResetPass, setIsSubmittingResetPass] = useState(false);

  // Spend Request (Xin tiền bố mẹ) State
  const [selectedWalletForRequests, setSelectedWalletForRequests] = useState<ChildWalletResponse | null>(null);
  const [requestsModalTab, setRequestsModalTab] = useState<'REQUESTS' | 'SPENDS'>('REQUESTS');
  const [spendRequests, setSpendRequests] = useState<SpendRequestItem[]>([]);
  const [approvingMoneyRequestItem, setApprovingMoneyRequestItem] = useState<SpendRequestItem | null>(null);
  const [approvalSource, setApprovalSource] = useState<'PERSONAL_ACCOUNT' | 'GROUP_FUND'>('PERSONAL_ACCOUNT');
  const [approvalSourceAccountId, setApprovalSourceAccountId] = useState('');
  const [isSubmittingApproveMoneyRequest, setIsSubmittingApproveMoneyRequest] = useState(false);
  const [isLoadingSpendRequests, setIsLoadingSpendRequests] = useState(false);
  const [isSpendRequestModalOpen, setIsSpendRequestModalOpen] = useState(false);
  const [requestAmount, setRequestAmount] = useState('');
  const [requestDescription, setRequestDescription] = useState('');
  const [selectedSpendCategory, setSelectedSpendCategory] = useState('');
  const [categoriesList, setCategoriesList] = useState<{ id: string; name: string; kind?: 'INCOME' | 'EXPENSE'; type?: 'INCOME' | 'EXPENSE' }[]>([]);
  const [isSubmittingSpendRequest, setIsSubmittingSpendRequest] = useState(false);
  const [rejectingRequestId, setRejectingRequestId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  // Child Chores (Nhiệm vụ nhận thưởng cho bé) State
  const [selectedWalletForChores, setSelectedWalletForChores] = useState<ChildWalletResponse | null>(null);
  const [walletChores, setWalletChores] = useState<ChildChoreItem[]>([]);
  const [isLoadingChores, setIsLoadingChores] = useState(false);
  const [isCreateChoreModalOpen, setIsCreateChoreModalOpen] = useState(false);
  const [choreTitle, setChoreTitle] = useState('');
  const [choreDescription, setChoreDescription] = useState('');
  const [choreReward, setChoreReward] = useState('');
  const [choreFrequency, setChoreFrequency] = useState<'ONCE' | 'DAILY' | 'WEEKLY'>('ONCE');
  const [choreDifficulty, setChoreDifficulty] = useState<'EASY' | 'MEDIUM' | 'HARD'>('EASY');
  const [choreDueDate, setChoreDueDate] = useState('');
  const [choreSelectedIcon, setChoreSelectedIcon] = useState<string | null>(null);
  const [isSubmittingChore, setIsSubmittingChore] = useState(false);
  const [rejectingChoreId, setRejectingChoreId] = useState<string | null>(null);
  const [rejectActionType, setRejectActionType] = useState<'RETRY' | 'FAILED'>('RETRY');
  const [choreRejectReason, setChoreRejectReason] = useState('');
  const [approvingChoreItem, setApprovingChoreItem] = useState<ChildChoreItem | null>(null);
  const [choreSource, setChoreSource] = useState<'PERSONAL_ACCOUNT' | 'GROUP_FUND'>('PERSONAL_ACCOUNT');
  const [choreSourceAccountId, setChoreSourceAccountId] = useState('');
  const [isSubmittingApproveChore, setIsSubmittingApproveChore] = useState(false);

  // Modal Deposit Child Wallet State
  const [depositTargetWallet, setDepositTargetWallet] = useState<ChildWalletResponse | null>(null);
  const [depositSource, setDepositSource] = useState<'PERSONAL_ACCOUNT' | 'GROUP_FUND'>('PERSONAL_ACCOUNT');
  const [depositSourceAccountId, setDepositSourceAccountId] = useState('');
  const [depositAmount, setDepositAmount] = useState('');
  const [depositNote, setDepositNote] = useState('');
  const [isSubmittingDeposit, setIsSubmittingDeposit] = useState(false);

  // Modal Create Group
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupType, setNewGroupType] = useState<GroupType>('FAMILY');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [isSubmittingGroup, setIsSubmittingGroup] = useState(false);
  const [isEditGroupModalOpen, setIsEditGroupModalOpen] = useState(false);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupDesc, setEditGroupDesc] = useState('');
  const [createInviteQuery, setCreateInviteQuery] = useState('');
  const [createInviteResults, setCreateInviteResults] = useState<UserSearchResult[]>([]);
  const [createInvitees, setCreateInvitees] = useState<Array<{ user: UserSearchResult; role: 'MEMBER' | 'ADMIN' }>>([]);
  const [isSearchingCreateInvitees, setIsSearchingCreateInvitees] = useState(false);

  // Modal Add Expense
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [expenseDesc, setExpenseDesc] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expensePaymentSource, setExpensePaymentSource] = useState<'GROUP_FUND' | 'PERSONAL_ACCOUNT'>('GROUP_FUND');
  const [personalPurpose, setPersonalPurpose] = useState<'VOLUNTARY_SPEND' | 'MEMBER_SPLIT' | 'FUND_REIMBURSEMENT'>('VOLUNTARY_SPEND');
  const [splitMethod, setSplitMethod] = useState<keyof typeof SPLIT_LABELS>('EQUAL');
  const [excludedSplitMembers, setExcludedSplitMembers] = useState<string[]>([]);
  const [splitValues, setSplitValues] = useState<Record<string, string>>({});
  const [expenseAccountId, setExpenseAccountId] = useState('');
  const [expenseCategoryId, setExpenseCategoryId] = useState('');
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [personalAccounts, setPersonalAccounts] = useState<AccountItem[]>([]);
  const [groupFund, setGroupFund] = useState<GroupFundResponse | null>(null);
  const [fundContributions, setFundContributions] = useState<GroupFundContributionResponse[]>([]);
  const [financeConfig, setFinanceConfig] = useState<GroupFinanceConfigResponse | null>(null);
  const [activeContributionPeriod, setActiveContributionPeriod] = useState<ContributionPeriodResponse | null>(null);
  const [fundReimbursements, setFundReimbursements] = useState<FundReimbursementResponse[]>([]);
  const [showPeriodForm, setShowPeriodForm] = useState(false);
  const [periodName, setPeriodName] = useState('');
  const [periodDueDate, setPeriodDueDate] = useState('');
  const [periodStart, setPeriodStart] = useState(new Date().toLocaleDateString('sv-SE'));
  const [periodFrequency, setPeriodFrequency] = useState<ContributionPeriodResponse['frequency']>('ONCE');
  const [periodExcluded, setPeriodExcluded] = useState<string[]>([]);
  const [periodExempt, setPeriodExempt] = useState<string[]>([]);
  const [periodHistory, setPeriodHistory] = useState<ContributionPeriodResponse[] | null>(null);
  const [periodActionBusy, setPeriodActionBusy] = useState(false);
  const [periodPreview, setPeriodPreview] = useState<ContributionPeriodPreview | null>(null);
  useEffect(() => {
    setPeriodHistory(null);
    setShowPeriodForm(false);
    setPeriodExcluded([]);
    setPeriodExempt([]);
  }, [selectedGroup?.id]);
  const [periodTarget, setPeriodTarget] = useState('');
  const [periodAllocation, setPeriodAllocation] = useState<'EQUAL' | 'EXACT' | 'PERCENTAGE' | 'VOLUNTARY'>('EQUAL');
  const [periodMemberValues, setPeriodMemberValues] = useState<Record<string, string>>({});
  useEffect(() => setPeriodPreview(null), [periodName, periodStart, periodDueDate, periodFrequency, periodAllocation, periodTarget, periodMemberValues, periodExcluded, periodExempt, selectedGroup?.id]);
  const [isCreatingPeriod, setIsCreatingPeriod] = useState(false);
  const [commentsByTarget, setCommentsByTarget] = useState<Record<string, GroupCommentResponse[]>>({});
  const [inlineCommentText, setInlineCommentText] = useState<Record<string, string>>({});
  const [replyingTo, setReplyingTo] = useState<Record<string, string>>({});
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [editingCommentText, setEditingCommentText] = useState('');
  const [editingCommentTarget, setEditingCommentTarget] = useState<{ targetId: string; comment: GroupCommentResponse } | null>(null);
  const [isFundModalOpen, setIsFundModalOpen] = useState(false);
  const [fundAmount, setFundAmount] = useState('');
  const [fundAccountId, setFundAccountId] = useState('');
  const [fundNote, setFundNote] = useState('');
  const [fundSource, setFundSource] = useState<'MANAGED_ACCOUNT' | 'CASH' | 'EXTERNAL_TRANSFER'>('MANAGED_ACCOUNT');
  const [fundPeriodId, setFundPeriodId] = useState('');
  const fundSubmission = useRef<{ signature: string; key: string; busy: boolean } | null>(null);
  const [isSubmittingFund, setIsSubmittingFund] = useState(false);
  const [isSubmittingExpense, setIsSubmittingExpense] = useState(false);
  const [isGroupActionMenuOpen, setIsGroupActionMenuOpen] = useState(false);

  // Modal Add Member (GitHub-style user search autocomplete)
  const [isMemberModalOpen, setIsMemberModalOpen] = useState(false);
  const [memberSearchQuery, setMemberSearchQuery] = useState('');
  const [selectedUser, setSelectedUser] = useState<UserSearchResult | null>(null);
  const [searchResults, setSearchResults] = useState<UserSearchResult[]>([]);
  const [isSearchingUsers, setIsSearchingUsers] = useState(false);
  const [memberRole, setMemberRole] = useState<'MEMBER' | 'ADMIN'>('MEMBER');
  const [isSubmittingMember, setIsSubmittingMember] = useState(false);

  // Modal Settle Up
  const [isSettleModalOpen, setIsSettleModalOpen] = useState(false);
  const [settlePayeeId, setSettlePayeeId] = useState('');
  const [settleAmount, setSettleAmount] = useState('');
  const settlementSubmission = useRef<{ signature: string; key: string; busy: boolean } | null>(null);
  const [settleSourceAccountId, setSettleSourceAccountId] = useState('');
  const [confirmingSettlementId, setConfirmingSettlementId] = useState<string | null>(null);
  const [receivingAccountId, setReceivingAccountId] = useState('');
  const [isSubmittingSettle, setIsSubmittingSettle] = useState(false);

  // Group Invitations (Pending invitations sent to current user)
  const [pendingInvitations, setPendingInvitations] = useState<GroupInvitationResponse[]>([]);

  // Generic Confirm Delete Modal State
  const [confirmDeleteState, setConfirmDeleteState] = useState<{
    isOpen: boolean;
    title: string;
    subtitle?: string;
    itemName?: string;
    itemTypeLabel?: string;
    message?: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [isProcessingDelete, setIsProcessingDelete] = useState(false);

  // Tab Chi tiêu đồng bộ như bản App: Ưu tiên mặc định tháng hiện tại (hoặc tháng trước nếu có)
  const [txTypeFilter, setTxTypeFilter] = useState<'ALL' | 'INCOME' | 'EXPENSE'>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [txCurrentPage, setTxCurrentPage] = useState(1);
  const [monthlyStats, setMonthlyStats] = useState<GroupMonthlyStatisticsResponse | null>(null);
  const [viewingExpense, setViewingExpense] = useState<GroupExpenseResponse | null>(null);
  const [expenseEdit, setExpenseEdit] = useState<{ id: string; description: string; notes: string } | null>(null);
  const [expenseEditBusy, setExpenseEditBusy] = useState(false);
  const [viewingContribution, setViewingContribution] = useState<GroupFundContributionResponse | null>(null);
  const [commentLikes, setCommentLikes] = useState<Record<string, { count: number; liked: boolean }>>({});

  // Danh sách kỳ báo cáo: "Tất cả thời gian" ở trên cùng + 12 tháng gần nhất (đồng bộ bản App)
  const availableMonths = useMemo(() => {
    const list: { key: string; label: string }[] = [
      { key: 'ALL', label: 'Tất cả thời gian' },
    ];
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      list.push({
        key: `${y}-${m}`,
        label: `Tháng ${m}/${y}`,
      });
    }
    return list;
  }, []);

  // Tính toán dữ liệu danh mục chi tiêu cho Biểu đồ Donut (đồng bộ với bản App)
  const categoryChartData = useMemo(() => {
    const totalExp = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
    const catMap: Record<string, { name: string; amount: number; color: string; icon?: string }> = {};
    const defaultColors = ['#10b981', '#3b82f6', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#ef4444', '#64748b'];

    expenses.forEach((e) => {
      const catName = e.category?.name || 'Chi tiêu khác';
      const catColor = e.category?.color || defaultColors[Object.keys(catMap).length % defaultColors.length];
      const catIcon = e.category?.icon;
      if (!catMap[catName]) {
        catMap[catName] = { name: catName, amount: 0, color: catColor, icon: catIcon };
      }
      catMap[catName].amount += (e.amount || 0);
    });

    const list = Object.values(catMap).map((item) => ({
      name: item.name,
      amount: item.amount,
      color: item.color,
      icon: item.icon,
      percentage: totalExp > 0 ? (item.amount / totalExp) * 100 : 0,
    })).sort((a, b) => b.amount - a.amount);

    return {
      totalExp,
      categories: list,
    };
  }, [expenses]);

  const selectedMonthLabel = availableMonths.find((m) => m.key === selectedMonth)?.label || 'Tháng này';

  // Nạp thống kê quỹ nhóm theo tháng
  const loadMonthlyFundStats = async (groupId: string, monthKey: string) => {
    try {
      if (monthKey && monthKey !== 'ALL') {
        const [yearStr, monthStr] = monthKey.split('-');
        const stats = await groupApi.getFundMonthlyStatistics(
          groupId,
          parseInt(yearStr, 10),
          parseInt(monthStr, 10)
        );
        setMonthlyStats(stats);
      } else {
        const now = new Date();
        const stats = await groupApi.getFundMonthlyStatistics(
          groupId,
          now.getFullYear(),
          now.getMonth() + 1
        );
        setMonthlyStats(stats);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (selectedGroup) {
      loadMonthlyFundStats(selectedGroup.id, selectedMonth);
    }
  }, [selectedGroup?.id, selectedMonth]);

  const loadPendingInvitations = async () => {
    try {
      const data = await groupApi.getPendingInvitations();
      setPendingInvitations(data);
    } catch {
      setPendingInvitations([]);
    }
  };

  const handleAcceptInvitation = async (invitationId: string, groupName: string) => {
    try {
      await groupApi.acceptInvitation(invitationId);
      onNotify(`Đã đồng ý tham gia nhóm "${groupName}"!`);
      loadPendingInvitations();
      await loadGroups();
    } catch {
      onNotify('Xác nhận tham gia nhóm thất bại');
    }
  };

  const handleRejectInvitation = async (invitationId: string) => {
    try {
      await groupApi.rejectInvitation(invitationId);
      onNotify('Đã từ chối lời mời');
      loadPendingInvitations();
    } catch {
      onNotify('Từ chối lời mời thất bại');
    }
  };

  // Load groups list
  const loadGroups = async () => {
    const session = getWebSessionEpoch();
    try {
      setLoading(true);
      const rows = await groupApi.getGroups();
      if (session !== getWebSessionEpoch()) return;
      const data = rows.filter(group => !realtime.isRevoked(group.id));
      setGroups(data);
      if (data.length > 0) {
        const queryGroupId = searchParams.get('groupId');
        const rememberedId = localStorage.getItem(LAST_SELECTED_GROUP_KEY);
        const currentId = selectedGroup?.id;
        const groupToOpen = (queryGroupId ? data.find((group) => group.id === queryGroupId) : null)
          || data.find((group) => group.id === currentId)
          || data.find((group) => group.id === rememberedId)
          || data[0];
        setSelectedGroup(groupToOpen);
      }
    } catch {
      onNotify('Không thể tải danh sách nhóm');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedGroup?.id) localStorage.setItem(LAST_SELECTED_GROUP_KEY, selectedGroup.id);
  }, [selectedGroup?.id]);

  // Load selected group data
  const loadGroupDetails = async (group: GroupResponse) => {
    const session = getWebSessionEpoch();
    try {
      setLoadingDetails(true);
      const [membersData, expensesData, balancesData, settlementsData, walletsData, fundData, contributionsData, sentInvitesData, configData, periodData, reimbursementsData] = await Promise.all([
        groupApi.getMembers(group.id),
        groupApi.getExpenses(group.id),
        groupApi.getBalances(group.id),
        groupApi.getSettlements(group.id),
        group.groupType === 'FAMILY' ? groupApi.getChildWallets(group.id) : Promise.resolve([]),
        groupApi.getFund(group.id),
        groupApi.getFundContributions(group.id),
        groupApi.getSentPendingInvitations(group.id).catch(() => []),
        groupApi.getFinanceConfig(group.id).catch(() => null),
        groupApi.getActiveContributionPeriod(group.id).catch(() => null),
        groupApi.getFundReimbursements(group.id).catch(() => []),
      ]);
      if (session !== getWebSessionEpoch() || realtime.isRevoked(group.id)) return;
      setMembers(membersData);
      setSentPendingInvitations(sentInvitesData || []);
      setExpenses(expensesData);
      setBalances(balancesData);
      setSettlements(settlementsData);
      setChildWallets(walletsData);
      setGroupFund(fundData);
      setFundContributions(contributionsData);
      setFinanceConfig(configData);
      setActiveContributionPeriod(periodData);
      setFundReimbursements(reimbursementsData);
    } catch {
      onNotify('Không thể tải chi tiết nhóm');
    } finally {
      setLoadingDetails(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 100 * 1024 * 1024) {
      onNotify('File vượt quá kích thước cho phép (tối đa 100MB)');
      return;
    }
    setSelectedAttachment(file);
    if (file.type.startsWith('image/')) {
      const url = URL.createObjectURL(file);
      setAttachmentPreviewUrl(url);
    } else {
      setAttachmentPreviewUrl(null);
    }
  };

  useEffect(() => {
    const target = viewingExpense?.id ?? viewingContribution?.id;
    const groupId = selectedGroup?.id;
    if (!target || !groupId) return;
    let active = true;
    groupApi.getComments(groupId, viewingExpense ? 'GROUP_EXPENSE' : 'FUND_CONTRIBUTION', target)
      .then((rows) => { if (active) setCommentsByTarget((current) => ({ ...current, [target]: rows })); })
      .catch(() => { if (active) onNotify('Không thể tải bình luận khoản giao dịch'); });
    return () => { active = false; };
  }, [selectedGroup?.id, viewingExpense?.id, viewingContribution?.id]);

  const handleClearAttachment = () => {
    setSelectedAttachment(null);
    setAttachmentPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const attachmentDraftRef = useRef(selectedAttachment);
  attachmentDraftRef.current = selectedAttachment;
  const draftSendRef = useRef<{
    group: string; text: string; file: File | null; key: string;
    attachments?: Awaited<ReturnType<typeof groupApi.uploadMessageAttachment>>[];
  } | null>(null);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || isSendingMessage) return;
    const hasText = newMessageText.trim().length > 0;
    const hasFile = selectedAttachment !== null;
    if (!hasText && !hasFile) return;

    const group = selectedGroup.id;
    const text = newMessageText.trim();
    const file = selectedAttachment;
    let draft = draftSendRef.current;
    if (!draft || draft.group !== group || draft.text !== text || draft.file !== file) {
      draft = { group, text, file, key: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}` };
      draftSendRef.current = draft;
    }
    const sendEpoch = realtime.generation;
    try {
      setIsSendingMessage(true);
      if (file && !draft.attachments) {
        setIsUploadingAttachment(true);
        draft.attachments = [await groupApi.uploadMessageAttachment(group, file)];
      }

      if (sendEpoch !== realtime.generation || realtime.isRevoked(group)) return;
      const sent = await groupApi.sendMessage(group, text, undefined, draft.attachments, draft.key);
      if (sendEpoch !== realtime.generation || realtime.isRevoked(group)) return;
      const sentAttachmentId = sent.attachments?.[0]?.id;
      if (file?.type.startsWith('image/') && sentAttachmentId && mediaRoomRef.current === group) {
        const previews = sentImagePreviews.current;
        const oldest = previews.keys().next().value;
        if (previews.size >= 8 && oldest) {
          const oldUrl = previews.get(oldest);
          if (oldUrl) URL.revokeObjectURL(oldUrl);
          previews.delete(oldest);
        }
        const previous = previews.get(sentAttachmentId);
        if (previous) URL.revokeObjectURL(previous);
        previews.set(sentAttachmentId, URL.createObjectURL(file));
      }
      draftSendRef.current = null;
      setNewMessageText((current) => current.trim() === text ? '' : current);
      if (attachmentDraftRef.current === file) handleClearAttachment();
      setMessages((prev) => prev.some((message) => message.id === sent.id) ? prev : [...prev, sent].sort(compareMessages));
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 50);
    } catch (error) {
      onNotify(error instanceof MediaUploadBusyError
        ? error.message : 'Không thể gửi tin nhắn hoặc tệp đính kèm');
    } finally {
      setIsSendingMessage(false);
      setIsUploadingAttachment(false);
    }
  };

  useEffect(() => {
    loadGroups();
    loadPendingInvitations();
    accountApi.getAccounts().then(setPersonalAccounts).catch(() => setPersonalAccounts([]));
    groupApi.getCategories().then(setCategoriesList).catch(() => setCategoriesList([]));
  }, []);

  const expenseCategories = categoriesList.filter((category) => (category.kind || category.type) === 'EXPENSE');

  useEffect(() => subscribeFinAiActionCompleted((action) => {
    if (!action?.toolName || !['create_group_transaction', 'contribute_group_fund',
      'create_child_spend', 'deposit_child_wallet'].includes(action.toolName)) return;
    void loadGroups();
    if (selectedGroup) void loadGroupDetails(selectedGroup);
  }), [selectedGroup?.id]);

  useEffect(() => {
    if (expenseCategoryId || expenseCategories.length === 0) return;
    const foodCategory = expenseCategories.find((category) => category.name.trim().toLocaleLowerCase('vi-VN').includes('ăn uống'));
    setExpenseCategoryId((foodCategory || expenseCategories[0]).id);
  }, [expenseCategories, expenseCategoryId]);

  useEffect(() => {
    if (selectedGroup) {
      // Khi chuyển sang nhóm khác, luôn tự động đặt lại tab về Tổng quan (OVERVIEW)
      setActiveTab('OVERVIEW');
      loadGroupDetails(selectedGroup);
    }
  }, [selectedGroup?.id]);

  // Xử lý deep link từ thông báo (chuyển thẳng đến đúng tab và mở modal cụ thể)
  useEffect(() => {
    const queryTab = searchParams.get('tab');
    if (queryTab && ['OVERVIEW', 'EXPENSES', 'CHAT', 'BALANCES', 'MEMBERS', 'CHILD_WALLETS'].includes(queryTab)) {
      setActiveTab(queryTab as typeof activeTab);
    }

    const queryWalletId = searchParams.get('walletId');
    const queryModal = searchParams.get('modal');
    if ((queryWalletId || queryModal) && childWallets.length > 0) {
      const targetWallet = queryWalletId
        ? childWallets.find((w) => w.id === queryWalletId) || childWallets[0]
        : childWallets[0];
      if (targetWallet) {
        if (queryModal === 'SPEND_REQUESTS') {
          handleOpenSpendRequests(targetWallet);
        } else if (queryModal === 'CHORES') {
          handleOpenChores(targetWallet);
        }
      }
    }
  }, [searchParams, childWallets, selectedGroup?.groupType]);

  const roomId = activeTab === 'CHAT' ? selectedGroup?.id : undefined;
  const mediaRoomRef = useRef(roomId);
  mediaRoomRef.current = roomId;
  const mediaEpoch = getWebSessionEpoch();
  useLayoutEffect(() => {
    const previews = sentImagePreviews.current;
    return () => {
      previews.forEach(url => URL.revokeObjectURL(url));
      previews.clear();
    };
  }, [roomId, mediaEpoch]);
  useTypingReporter(roomId, newMessageText, groupApi.reportTyping);
  useGroupRevocation((group) => {
    setGroups(rows => rows.filter(item => item.id !== group));
    if (selectedGroup?.id === group) {
      setSelectedGroup(null);
      setMessages([]);
      setNewMessageText('');
      setTypingMemberNames([]);
      draftSendRef.current = null;
    }
  }, () => { setGroups([]); setSelectedGroup(null); setMessages([]); });
  const loadOlderMessages = useChatHistory(currentUser?.id, roomId, 2500, setMessages);
  const [chatSummary, setChatSummary] = useState<ChatSummary[]>([]);
  const summaryKey = currentUser?.id ? `chat-summary:${currentUser.id}` : undefined;
  useEffect(() => { setChatSummary([]); }, [summaryKey]);
  usePolledResource(summaryKey, roomId ? 10000 : 15000, groupApi.getChatSummary, (rows) => {
    setChatSummary(rows);
    const descriptions = new Map(rows.map(row => [row.groupId, row]));
    const apply = (group: GroupResponse) => {
      const summary = descriptions.get(group.id);
      return summary && (group.name !== summary.groupName || (group.avatarKey ?? null) !== summary.groupAvatar)
        ? { ...group, name: summary.groupName, avatarKey: summary.groupAvatar ?? undefined } : group;
    };
    setGroups(current => current.map(apply));
    setSelectedGroup(current => current ? apply(current) : current);
    if (!loading && rows.some(row => !groups.some(group => group.id === row.groupId))) void loadGroups();
  });
  usePolledResource(currentUser?.id && roomId ? `typing:${currentUser.id}:${roomId}` : undefined, 2500,
    () => groupApi.getTypingUsers(roomId!), (ids) => {
      setTypingMemberNames(ids.filter((id) => id !== currentUser?.id).map((id) => {
        const member = members.find((m) => m.userId === id);
        return member?.user?.fullName || member?.user?.displayName || 'Ai đó';
      }));
    });

  // Calculate unread messages in selected group for current user
  const unreadMessagesList = messages.filter((m) => {
    if (!currentUser?.id) return false;
    if (m.senderId === currentUser.id) return false;
    const readList = (m.readByUserIds || []).map((id) => String(id).toLowerCase());
    return !readList.includes(String(currentUser.id).toLowerCase());
  });
  const unreadCount = chatSummary.find((item) => item.groupId === selectedGroup?.id)?.unreadCount
    ?? selectedGroup?.unreadMessageCount ?? 0;
  const firstUnreadMessageId = unreadMessagesList.length > 0 ? unreadMessagesList[0].id : null;

  // Auto-scroll chat: when entering CHAT tab, scroll to first unread message if available; otherwise scroll to bottom
  const hasScrolledOnEnterChatRef = useRef(false);

  useEffect(() => {
    if (activeTab === 'CHAT') {
      if (!hasScrolledOnEnterChatRef.current && messages.length > 0) {
        hasScrolledOnEnterChatRef.current = true;
        setTimeout(() => {
          if (firstUnreadMessageRef.current) {
            firstUnreadMessageRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
          } else {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
          }
        }, 150);
      }

    } else {
      hasScrolledOnEnterChatRef.current = false;
    }
  }, [activeTab, selectedGroup?.id, currentUser?.id, messages.length]);

  useEffect(() => {
    const groupId = selectedGroup?.id;
    const userId = currentUser?.id;
    if (activeTab !== 'CHAT' || !groupId || !userId) return;
    const rows = new Map(unreadMessagesList.filter((message) => message.groupId === groupId)
      .map((message) => [message.id, message]));
    if (!rows.size) return;

    let observer: IntersectionObserver | undefined;
    let stopped = false;
    const observe = () => {
      observer?.disconnect();
      if (document.hidden) return;
      observer = new IntersectionObserver((entries) => {
        if (document.hidden || stopped) return;
        const ids = entries.flatMap((entry) => {
          const id = (entry.target as HTMLElement).dataset.chatMessageId;
          if (!entry.isIntersecting || entry.intersectionRatio <= 0 || !id || !rows.has(id)) return [];
          observer?.unobserve(entry.target);
          return [id];
        });
        if (!ids.length) return;
        groupApi.markMessagesAsRead(groupId, ids).then(() => {
          if (summaryKey) refreshResource(summaryKey);
          if (stopped) return;
          setMessages((previous) => previous.map((message) =>
            ids.includes(message.id) && !message.readByUserIds?.includes(userId)
              ? { ...message, readByUserIds: [...(message.readByUserIds || []), userId] }
              : message));
        }).catch(() => {});
      });
      document.querySelectorAll<HTMLElement>('[data-chat-message-id]').forEach((node) => {
        if (rows.has(node.dataset.chatMessageId || '')) observer?.observe(node);
      });
    };
    observe();
    document.addEventListener('visibilitychange', observe);
    return () => {
      stopped = true;
      observer?.disconnect();
      document.removeEventListener('visibilitychange', observe);
    };
  }, [activeTab, selectedGroup?.id, currentUser?.id, messages]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const prependAnchor = useRef<{ element: HTMLDivElement; top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const anchor = prependAnchor.current;
    if (!anchor) return;
    prependAnchor.current = null;
    if (anchor.element === chatContainerRef.current) {
      anchor.element.scrollTop = anchor.top + anchor.element.scrollHeight - anchor.height;
    }
  }, [messages]);

  const handleChatScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const isAtBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 70;
    setShowScrollBottomBtn(!isAtBottom);
    if (target.scrollTop < 100 && !isAtBottom) {
      void loadOlderMessages(() => {
        prependAnchor.current = { element: target, top: target.scrollTop, height: target.scrollHeight };
      });
    }
  };

  // Handle Create Group
  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) {
      onNotify('Vui lòng nhập tên nhóm');
      return;
    }
    try {
      setIsSubmittingGroup(true);
      const created = await groupApi.createGroup({
        name: newGroupName.trim(),
        groupType: newGroupType,
        description: newGroupDesc.trim() || undefined,
        baseCurrency: 'VND',
      });
      await Promise.all(createInvitees.map((invitee) => groupApi.addMember(created.id, {
        userId: invitee.user.id,
        role: invitee.role,
      })));
      onNotify(`Đã tạo nhóm "${created.name}" thành công!`);
      setIsCreateModalOpen(false);
      setNewGroupName('');
      setNewGroupDesc('');
      setCreateInviteQuery('');
      setCreateInviteResults([]);
      setCreateInvitees([]);
      await loadGroups();
      setSelectedGroup(created);
    } catch {
      onNotify('Tạo nhóm thất bại, vui lòng thử lại');
    } finally {
      setIsSubmittingGroup(false);
    }
  };

  const handleUpdateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !editGroupName.trim()) return;
    try {
      const updated = await groupApi.updateGroup(selectedGroup.id, { name: editGroupName.trim(), description: editGroupDesc.trim() || undefined });
      setSelectedGroup(updated); setIsEditGroupModalOpen(false);
      await loadGroups();
      onNotify('Đã cập nhật nhóm');
    } catch { onNotify('Không thể cập nhật nhóm'); }
  };

  const handleDeleteGroup = () => {
    if (!selectedGroup) return;
    setConfirmDeleteState({
      isOpen: true,
      title: 'Xác nhận xóa nhóm?',
      subtitle: 'Toàn bộ dữ liệu nhóm sẽ bị xóa vĩnh viễn',
      itemName: selectedGroup.name,
      itemTypeLabel: 'Tên nhóm',
      message: `Bạn có chắc chắn muốn xóa nhóm "${selectedGroup.name}" không? Hãy đảm bảo tất cả các khoản chi tiêu và nợ trong nhóm đã được thanh toán cân bằng.`,
      onConfirm: async () => {
        try {
          await groupApi.deleteGroup(selectedGroup.id);
          localStorage.removeItem(LAST_SELECTED_GROUP_KEY);
          setSelectedGroup(null);
          await loadGroups();
          onNotify('Đã xóa nhóm thành công');
        } catch {
          onNotify('Không thể xóa nhóm. Hãy bảo đảm nhóm đã cân bằng.');
        }
      },
    });
  };

  // Handle Create Expense
  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !expenseDesc.trim() || !expenseAmount) {
      onNotify('Vui lòng điền đủ thông tin khoản chi');
      return;
    }
    if (!expenseCategoryId) {
      onNotify('Vui lòng chọn danh mục chi');
      return;
    }
    if (expensePaymentSource === 'PERSONAL_ACCOUNT' && !expenseAccountId) {
      onNotify('Vui lòng chọn ví nguồn cho khoản chi cá nhân');
      return;
    }
    try {
      setIsSubmittingExpense(true);
      const financialPurpose = expensePaymentSource === 'GROUP_FUND' ? 'FUND_EXPENSE' : personalPurpose;
      const splits = financialPurpose === 'MEMBER_SPLIT' ? members
        .filter((member) => (!member.childProfile && member.role !== 'CHILD') && !excludedSplitMembers.includes(member.userId))
        .map(({ userId }) => {
          const value = Number((splitValues[userId] ?? '').replace(',', '.'));
          return {
            userId,
            amount: splitMethod === 'EXACT' ? value : 0,
            percentage: splitMethod === 'PERCENTAGE' ? value : undefined,
            shares: splitMethod === 'SHARES' ? value : undefined,
          };
        }) : [];
      const total = splits.reduce((sum, row) => sum + (row.percentage ?? row.shares ?? row.amount), 0);
      if ((financialPurpose === 'FUND_EXPENSE' && financeConfig?.useSharedFund === false)
        || (financialPurpose === 'FUND_REIMBURSEMENT' && !financeConfig?.allowFundReimbursements)
        || (financialPurpose === 'MEMBER_SPLIT' && (!financeConfig?.allowMemberSplits || !splits.length
          || splits.some((row) => !Number.isFinite(row.percentage ?? row.shares ?? row.amount) || (row.percentage ?? row.shares ?? row.amount) < 0)
          || (splitMethod === 'EXACT' && (total !== Number(expenseAmount.replace(/[^0-9.]/g, '')) || splits.some((row) => !Number.isSafeInteger(row.amount))))
          || (splitMethod === 'PERCENTAGE' && Math.abs(total - 100) > 0.000001)
          || (splitMethod === 'SHARES' && total <= 0)))) {
        onNotify('Kiểm tra mục đích giao dịch, thành viên và phần chia.');
        return;
      }
      const amt = Number(expenseAmount.replace(/[^0-9.]/g, ''));

      await groupApi.createExpense(selectedGroup.id, {
        description: expenseDesc.trim(),
        amount: amt,
        currency: 'VND',
        paidByUserId: currentUser?.id || selectedGroup.ownerId,
        paymentSource: expensePaymentSource,
        financialPurpose,
        sourceAccountId: expensePaymentSource === 'PERSONAL_ACCOUNT' ? expenseAccountId : undefined,
        categoryId: expenseCategoryId || undefined,
        splitMethod: financialPurpose === 'MEMBER_SPLIT' ? splitMethod : undefined,
        expenseDate,
        splits,
      });

      onNotify('Đã ghi nhận khoản chi chung thành công!');
      setIsExpenseModalOpen(false);
      setExpenseDesc('');
      setExpenseAmount('');
      setExpenseAccountId('');
      setExpenseCategoryId('');
      loadGroupDetails(selectedGroup);
    } catch {
      onNotify('Ghi nhận khoản chi thất bại');
    } finally {
      setIsSubmittingExpense(false);
    }
  };

  const handleContributeToFund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fundSubmission.current?.busy) return;
    if (!selectedGroup || !Number.isSafeInteger(Number(fundAmount)) || Number(fundAmount) <= 0 || (fundSource === 'MANAGED_ACCOUNT' && !fundAccountId)) {
      onNotify('Vui lòng chọn ví nguồn và số tiền nộp quỹ');
      return;
    }
    if (fundSource === 'MANAGED_ACCOUNT') {
      const srcAcc = personalAccounts.find((a) => a.id === fundAccountId);
      if (srcAcc && (srcAcc.balance ?? 0) < Number(fundAmount)) {
        onNotify(`Số dư ví "${srcAcc.name}" (${(srcAcc.balance ?? 0).toLocaleString('vi-VN')} đ) không đủ để đóng quỹ`);
        return;
      }
    }
    const payload = {
      periodId: fundPeriodId === activeContributionPeriod?.id ? fundPeriodId || undefined : undefined,
      amount: Number(fundAmount),
      contributedAt: new Date().toLocaleDateString('sv-SE'),
      note: fundNote.trim() || undefined,
    };
    const signature = JSON.stringify([selectedGroup.id, fundSource, fundAccountId, payload]);
    const key = fundSubmission.current?.signature === signature ? fundSubmission.current.key : crypto.randomUUID();
    fundSubmission.current = { signature, key, busy: true };
    try {
      setIsSubmittingFund(true);
      if (fundSource === 'MANAGED_ACCOUNT') {
        setGroupFund(await groupApi.contributeToFund(selectedGroup.id, { ...payload, sourceAccountId: fundAccountId }, key));
      } else {
        await groupApi.submitExternalContribution(selectedGroup.id, { ...payload, sourceType: fundSource }, key);
      }
      fundSubmission.current = null;
      setIsFundModalOpen(false);
      setFundAmount(''); setFundAccountId(''); setFundNote('');
      setFundPeriodId('');
      onNotify(fundSource === 'MANAGED_ACCOUNT' ? 'Đã nộp tiền vào quỹ chung' : 'Đã gửi khoản nộp để xác nhận');
      void loadGroupDetails(selectedGroup);
    } catch (error) {
      const message = isAxiosError(error) ? error.response?.data?.message : undefined;
      onNotify(message || 'Không thể nộp quỹ');
    } finally {
      if (fundSubmission.current) fundSubmission.current.busy = false;
      setIsSubmittingFund(false);
    }
  };

  const handleCreateContributionPeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    const isPreview = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'preview';
    if (!selectedGroup || !periodName.trim() || !periodDueDate) {
      onNotify('Vui lòng nhập tên kỳ và hạn đóng quỹ');
      return;
    }
    const target = Number(periodTarget.replace(/\D/g, ''));
    if (periodAllocation !== 'VOLUNTARY' && periodAllocation !== 'EXACT' && target <= 0) {
      onNotify('Vui lòng nhập tổng mục tiêu lớn hơn 0');
      return;
    }
    try {
      setIsCreatingPeriod(true);
      const eligibleMembers = members.filter((member) => (!member.childProfile && member.role !== 'CHILD'));
      if (eligibleMembers.length === 0) throw new Error('Kỳ đóng quỹ cần ít nhất một thành viên');
      const payload = {
        name: periodName.trim(),
        startDate: periodStart,
        dueDate: periodDueDate,
        allocationMethod: periodAllocation,
        frequency: periodFrequency,
        fundraisingTarget: periodAllocation === 'EXACT' || periodAllocation === 'VOLUNTARY' ? undefined : target,
        members: members.filter((member) => !periodExcluded.includes(member.userId)).map((member) => ({
          userId: member.userId,
          amount: periodAllocation === 'EXACT' ? Number((periodMemberValues[member.userId] || '').replace(/\D/g, '')) : 0,
          percentage: periodAllocation === 'PERCENTAGE' ? Number(periodMemberValues[member.userId] || 0) : undefined,
          exempt: (member.childProfile || member.role === 'CHILD') || periodExempt.includes(member.userId),
          exemptionReason: (member.childProfile || member.role === 'CHILD') ? 'Hồ sơ trẻ em' : periodExempt.includes(member.userId) ? 'Miễn đóng khi lập kỳ' : undefined,
        })),
      };
      if (isPreview) {
        setPeriodPreview(await groupApi.previewContributionPeriod(selectedGroup.id, payload));
        return;
      }
      await groupApi.createContributionPeriod(selectedGroup.id, payload);
      setShowPeriodForm(false);
      setPeriodName(''); setPeriodDueDate(''); setPeriodTarget(''); setPeriodMemberValues({});
      await loadGroupDetails(selectedGroup);
      onNotify('Đã tạo kỳ đóng quỹ');
    } catch (error) {
      const message = isAxiosError(error) ? error.response?.data?.message : error instanceof Error ? error.message : undefined;
      onNotify(message || 'Không thể tạo kỳ đóng quỹ');
    } finally {
      setIsCreatingPeriod(false);
    }
  };

  const runPeriodAction = async (action: () => Promise<void>) => {
    if (periodActionBusy) return;
    setPeriodActionBusy(true);
    try {
      await action();
    } catch (cause) {
      onNotify(isAxiosError(cause) ? cause.response?.data?.message || 'Không thể cập nhật kỳ đóng quỹ' : 'Không thể cập nhật kỳ đóng quỹ');
    } finally { setPeriodActionBusy(false); }
  };

  // Search users only when a valid email format is entered (to avoid exposing user list and typing leaks)
  const isValidEmail = (email: string) => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  };

  useEffect(() => {
    const trimmed = memberSearchQuery.trim();
    if (!trimmed || !isValidEmail(trimmed)) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        setIsSearchingUsers(true);
        const results = await groupApi.searchUsers(trimmed);
        // Exclude members already in group
        const existingUserIds = new Set(members.map((m) => m.userId));
        setSearchResults(results.filter((u) => !existingUserIds.has(u.id)));
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearchingUsers(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [memberSearchQuery, members]);

  useEffect(() => {
    const email = createInviteQuery.trim();
    if (newGroupType === 'COUPLE' && createInvitees.length >= 1) {
      setCreateInviteResults([]);
      return;
    }
    if (!isValidEmail(email)) { setCreateInviteResults([]); return; }
    const timer = setTimeout(async () => {
      try {
        setIsSearchingCreateInvitees(true);
        const results = await groupApi.searchUsers(email);
        const queued = new Set(createInvitees.map((item) => item.user.id));
        setCreateInviteResults(results.filter((user) => user.id !== currentUser?.id && !queued.has(user.id)));
      } finally { setIsSearchingCreateInvitees(false); }
    }, 300);
    return () => clearTimeout(timer);
  }, [createInviteQuery, createInvitees, currentUser?.id, newGroupType]);

  // Handle Add Member
  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup) return;
    if (!selectedUser) {
      onNotify('Vui lòng chọn một người dùng từ danh sách gợi ý');
      return;
    }
    try {
      setIsSubmittingMember(true);
      await groupApi.addMember(selectedGroup.id, {
        userId: selectedUser.id,
        role: memberRole,
      });
      onNotify(`Đã gửi lời mời tham gia nhóm tới ${selectedUser.fullName || selectedUser.username}!`);
      setIsMemberModalOpen(false);
      setSelectedUser(null);
      setMemberSearchQuery('');
      setSearchResults([]);
      loadGroupDetails(selectedGroup);
    } catch (error) {
      const message = isAxiosError(error)
        ? error.response?.data?.message
        : undefined;
      if (message) {
        onNotify(message);
      } else {
        onNotify('Thêm thành viên thất bại');
      }
    } finally {
      setIsSubmittingMember(false);
    }
  };

  const handleCancelSentInvitation = async (invitationId: string) => {
    if (!selectedGroup) return;
    try {
      await groupApi.cancelInvitation(selectedGroup.id, invitationId);
      onNotify('Đã hủy lời mời tham gia nhóm');
      loadGroupDetails(selectedGroup);
    } catch {
      onNotify('Không thể hủy lời mời');
    }
  };

  const handleShareBalanceToChat = async (fromUserId: string, toUserId: string, amount: number) => {
    if (!selectedGroup) return;
    try {
      const text = `[[BALANCE]]Đề xuất bù trừ: ${memberName(fromUserId)} cần bù ${amount.toLocaleString('vi-VN')} đ cho ${memberName(toUserId)}.`;
      const message = await groupApi.sendMessage(selectedGroup.id, text);
      setMessages((previous) => previous.some(item => item.id === message.id) ? previous : [...previous, message].sort(compareMessages));
      setActiveTab('CHAT');
      onNotify('Đã gửi đề xuất bù trừ vào trò chuyện nhóm');
    } catch {
      onNotify('Không thể gửi tin nhắn bù trừ');
    }
  };

  const handleInlineComment = async (targetId: string, type: 'GROUP_EXPENSE' | 'FUND_CONTRIBUTION') => {
    if (!selectedGroup || !inlineCommentText[targetId]?.trim()) return;
    try {
      const created = await groupApi.createComment(selectedGroup.id, { commentableType: type, commentableId: targetId, content: inlineCommentText[targetId].trim(), parentCommentId: replyingTo[targetId] });
      setCommentsByTarget((previous) => ({ ...previous, [targetId]: [...(previous[targetId] || []), created] }));
      setInlineCommentText((previous) => ({ ...previous, [targetId]: '' }));
      setReplyingTo((previous) => ({ ...previous, [targetId]: '' }));
    } catch { onNotify('Không thể gửi bình luận'); }
  };

  const handleEditComment = async (targetId: string, comment: GroupCommentResponse) => {
    if (!editingCommentTarget) {
      setEditingCommentTarget({ targetId, comment });
      setEditingCommentText(comment.content);
      return;
    }
    if (!selectedGroup) return;
    const content = editingCommentText.trim();
    if (!content || content === comment.content) return;
    try {
      const updated = await groupApi.updateComment(selectedGroup.id, comment.id, content);
      setCommentsByTarget((previous) => ({ ...previous, [targetId]: (previous[targetId] || []).map((item) => item.id === comment.id ? updated : item) }));
      setEditingCommentText('');
      setEditingCommentTarget(null);
    } catch { onNotify('Không thể sửa bình luận'); }
  };

  const handleDeleteComment = (targetId: string, commentId: string) => {
    if (!selectedGroup) return;
    setConfirmDeleteState({
      isOpen: true,
      title: 'Xóa bình luận?',
      subtitle: 'Bình luận này sẽ bị xóa khỏi thảo luận',
      itemTypeLabel: 'Thảo luận nhóm',
      message: 'Bạn có chắc chắn muốn xóa bình luận này không?',
      onConfirm: async () => {
        try {
          await groupApi.deleteComment(selectedGroup.id, commentId);
          setCommentsByTarget((previous) => ({
            ...previous,
            [targetId]: (previous[targetId] || []).filter((item) => item.id !== commentId && item.parentCommentId !== commentId),
          }));
        } catch {
          onNotify('Không thể xóa bình luận');
        }
      },
    });
  };

  const handleToggleLikeComment = (commentId: string) => {
    setCommentLikes((prev) => {
      const current = prev[commentId] || { count: 0, liked: false };
      const nextLiked = !current.liked;
      const nextCount = nextLiked ? current.count + 1 : Math.max(0, current.count - 1);
      return {
        ...prev,
        [commentId]: { count: nextCount, liked: nextLiked },
      };
    });
  };

  const handleDeleteExpense = (exp: GroupExpenseResponse) => {
    if (!selectedGroup) return;
    setConfirmDeleteState({
      isOpen: true,
      title: 'Xóa khoản chi?',
      subtitle: 'Khoản chi sẽ bị hủy và hoàn lại số dư',
      itemName: exp.description,
      itemTypeLabel: 'Khoản chi',
      message: `Bạn có chắc chắn muốn xóa khoản chi "${exp.description}" (${exp.amount.toLocaleString('vi-VN')} đ) không?`,
      onConfirm: async () => {
        try {
          await groupApi.deleteExpense(selectedGroup.id, exp.id);
          onNotify('Đã xóa khoản chi thành công');
          setViewingExpense(null);
          loadGroupDetails(selectedGroup);
        } catch {
          onNotify('Không thể xóa khoản chi. Chỉ người tạo hoặc Quản trị viên mới có quyền.');
        }
      },
    });
  };

  const handleSendTransactionToChat = async (label: string, amount: number, ledgerType?: 'EXPENSE' | 'FUND_CONTRIBUTION', ledgerId?: string, detail?: string) => {
    if (!selectedGroup) return;
    const reference = ledgerType && ledgerId ? `[[LEDGER|${ledgerType}|${ledgerId}]]` : '[[TRANSACTION]]';
    try { const message = await groupApi.sendMessage(selectedGroup.id, `${reference}${label}: ${amount.toLocaleString('vi-VN')} đ${detail ? `\n${detail}` : ''}`); setMessages((previous) => previous.some(item => item.id === message.id) ? previous : [...previous, message].sort(compareMessages)); setActiveTab('CHAT'); onNotify('Đã gửi khoản thu/chi vào trò chuyện nhóm'); } catch { onNotify('Không thể gửi vào trò chuyện'); }
  };

  // Handle Settle Up
  const handleSettleUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (settlementSubmission.current?.busy) return;
    if (!selectedGroup || !settlePayeeId || !settleAmount || !settleSourceAccountId) {
      onNotify('Vui lòng chọn người nhận và số tiền');
      return;
    }
    const amount = Number(settleAmount.replace(/[^0-9.]/g, ''));
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      onNotify('Nhập số tiền thanh toán hợp lệ');
      return;
    }
    const srcSettleAcc = personalAccounts.find((a) => a.id === settleSourceAccountId);
    if (srcSettleAcc && (srcSettleAcc.balance ?? 0) < amount) {
      onNotify(`Số dư ví "${srcSettleAcc.name}" (${(srcSettleAcc.balance ?? 0).toLocaleString('vi-VN')} đ) không đủ để thanh toán`);
      return;
    }
    const payload = { payeeId: settlePayeeId, sourceAccountId: settleSourceAccountId, amount, currency: selectedGroup.baseCurrency };
    const signature = JSON.stringify([selectedGroup.id, payload]);
    const key = settlementSubmission.current?.signature === signature ? settlementSubmission.current.key : crypto.randomUUID();
    settlementSubmission.current = { signature, key, busy: true };
    try {
      setIsSubmittingSettle(true);
      await groupApi.createSettlement(selectedGroup.id, payload, key);
      settlementSubmission.current = null;
      onNotify('Đã tạo đề xuất thanh toán nợ!');
      setIsSettleModalOpen(false);
      setSettleAmount('');
      setSettleSourceAccountId('');
      loadGroupDetails(selectedGroup);
    } catch (err: any) {
      onNotify(err?.response?.data?.message || 'Tạo thanh toán nợ thất bại');
    } finally {
      if (settlementSubmission.current) settlementSubmission.current.busy = false;
      setIsSubmittingSettle(false);
    }
  };

  const handleConfirmSettlement = async (settlementId: string) => {
    if (!selectedGroup || !receivingAccountId) { onNotify('Vui lòng chọn ví nhận tiền'); return; }
    try {
      await groupApi.confirmSettlement(selectedGroup.id, settlementId, receivingAccountId);
      setConfirmingSettlementId(null);
      setReceivingAccountId('');
      onNotify('Đã xác nhận nhận tiền');
      loadGroupDetails(selectedGroup);
    } catch {
      onNotify('Không thể xác nhận thanh toán');
    }
  };

  const [settlementReview, setSettlementReview] = useState({ id: '', reason: '' });
  const [settlementReviewBusy, setSettlementReviewBusy] = useState(false);
  const reviewSettlement = async (id: string, decision: 'reject' | 'cancel', reason?: string) => {
    if (!selectedGroup || settlementReviewBusy) return;
    setSettlementReviewBusy(true);
    try {
      await groupApi.reviewSettlement(selectedGroup.id, id, decision, reason);
      setSettlements(await groupApi.getSettlements(selectedGroup.id));
      setSettlementReview({ id: '', reason: '' });
    } catch (cause) {
      onNotify(isAxiosError(cause) ? cause.response?.data?.message || 'Không thể cập nhật thanh toán' : 'Không thể cập nhật thanh toán');
    } finally { setSettlementReviewBusy(false); }
  };

  useEffect(() => {
    if (loadingDetails || !selectedGroup || searchParams.get('groupId') !== selectedGroup.id) return;
    const id = ['periodId', 'reimbursementId', 'contributionId', 'settlementId'].map((field) => searchParams.get(field)).find(Boolean);
    if (id) document.getElementById(`finance-${id}`)?.scrollIntoView({ block: 'center' });
  }, [loadingDetails, selectedGroup, searchParams, activeTab]);

  // Handle Create Child Wallet
  const handleCreateChildWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !childWalletName.trim()) {
      onNotify('Vui lòng nhập tên bé');
      return;
    }
    if (childWalletMode === 'MODE_2') {
      if (!childUsername.trim() || !childPassword.trim()) {
        onNotify('Vui lòng nhập tên đăng nhập và mật khẩu cho bé');
        return;
      }
      if (childPassword.length < 6) {
        onNotify('Mật khẩu của bé phải từ 6 ký tự trở lên');
        return;
      }
    }

    try {
      setIsSubmittingChildWallet(true);
      const allowance = childWalletAllowance ? parseFloat(childWalletAllowance.replace(/[^0-9.]/g, '')) : 0;
      const initialBal = childWalletInitialBalance ? parseFloat(childWalletInitialBalance.replace(/[^0-9.]/g, '')) : 0;
      const dateOfBirth = childWalletBirth ? childWalletBirth : new Date().toISOString().split('T')[0];

      await groupApi.createChildWallet(selectedGroup.id, {
        childName: childWalletName.trim(),
        avatarKey: childWalletAvatarKey || undefined,
        username: childWalletMode === 'MODE_2' ? childUsername.trim() : undefined,
        password: childWalletMode === 'MODE_2' ? childPassword.trim() : undefined,
        dateOfBirth,
        balance: initialBal,
        weeklyAllowance: allowance,
        allowanceSource: allowance > 0 ? childWalletAllowanceSource : undefined,
        allowanceAccountId: allowance > 0 && childWalletAllowanceSource === 'PERSONAL_ACCOUNT' ? childWalletAllowanceAccountId : undefined,
        privacyLevel: childShareBalance ? 'FULL_ACCESS' : 'PARENT_SUPERVISED',
      });

      onNotify(`Đã tạo ví cho bé "${childWalletName}" thành công!${childWalletMode === 'MODE_2' ? ` (Tài khoản: ${childUsername})` : ''}`);
      setIsChildWalletModalOpen(false);
      setChildWalletName('');
      setChildWalletBirth('');
      setChildWalletAllowance('');
      setChildWalletAllowanceSource('PERSONAL_ACCOUNT');
      setChildWalletAllowanceAccountId('');
      setChildWalletInitialBalance('');
      setChildUsername('');
      setChildPassword('');
      loadGroupDetails(selectedGroup);
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Tạo ví trẻ em thất bại';
      onNotify(msg);
    } finally {
      setIsSubmittingChildWallet(false);
    }
  };

  // Helper format & resolve ảnh avatar cho bé (đồng bộ bản Mobile App)
  const getKidAvatarSrc = (avatarKey?: string | null, isGirlHint?: boolean) => {
    if (!avatarKey) {
      return isGirlHint ? '/kid_avatar_girl.png' : '/kid_avatar_boy.png';
    }
    if (avatarKey === 'kid_girl' || avatarKey.includes('girl')) {
      return '/kid_avatar_girl.png';
    }
    if (avatarKey === 'kid_boy' || avatarKey.includes('boy')) {
      return '/kid_avatar_boy.png';
    }
    return userApi.getAvatarUrl(avatarKey);
  };

  // Upload file avatar cho bé từ máy tính (Modal Tạo ví & Modal Sửa ví)
  const handleUploadChildAvatar = async (file: File, isEdit: boolean) => {
    if (!selectedGroup) return;
    if (!file.type.startsWith('image/')) {
      onNotify('Vui lòng chọn tệp hình ảnh hợp lệ (PNG, JPG, WEBP)');
      return;
    }

    try {
      if (isEdit) {
        setIsUploadingEditAvatar(true);
      } else {
        setIsUploadingCreateAvatar(true);
      }

      const avatarUrl = await groupApi.uploadChildWalletAvatar(selectedGroup.id, file);
      if (avatarUrl) {
        if (isEdit) {
          setEditChildAvatarKey(avatarUrl);
        } else {
          setChildWalletAvatarKey(avatarUrl);
        }
        onNotify('Đã tải ảnh đại diện lên thành công!');
      } else {
        onNotify('Không thể tải ảnh đại diện lên máy chủ');
      }
    } catch (error) {
      onNotify(error instanceof MediaUploadBusyError ? error.message : 'Lỗi khi tải ảnh đại diện lên');
    } finally {
      if (isEdit) {
        setIsUploadingEditAvatar(false);
      } else {
        setIsUploadingCreateAvatar(false);
      }
    }
  };

  // Open Edit Child Wallet Modal
  const handleOpenEditChildWallet = (wallet: ChildWalletResponse) => {
    setEditingChildWallet(wallet);
    setEditChildName(wallet.childName || '');
    const linkedMember = members.find((m) => (wallet.userId && m.userId === wallet.userId) || (m.user?.id && m.user.id === wallet.userId));
    const effectiveAvatar = linkedMember?.user?.avatarUrl || linkedMember?.user?.avatarKey || wallet.avatarKey;
    setEditChildAvatarKey(effectiveAvatar || (wallet.childName?.toLowerCase().includes('gái') || wallet.childName?.toLowerCase().includes('hân') ? 'kid_girl' : 'kid_boy'));
    setEditChildBirth(wallet.dateOfBirth || '');
    setEditChildAllowance(wallet.weeklyAllowance ? String(wallet.weeklyAllowance) : '');
    setEditChildAllowanceSource(wallet.allowanceSource || 'PERSONAL_ACCOUNT');
    setEditChildAllowanceAccountId(wallet.allowanceAccountId || '');
  };

  // Handle Submit Edit Child Wallet
  const handleUpdateChildWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !editingChildWallet) return;
    if (!editChildName.trim()) {
      onNotify('Vui lòng nhập tên của bé');
      return;
    }

    try {
      setIsSubmittingEditChildWallet(true);
      const allowance = editChildAllowance ? parseFloat(editChildAllowance.replace(/[^0-9.]/g, '')) : 0;

      await groupApi.updateChildWallet(selectedGroup.id, editingChildWallet.id, {
        childName: editChildName.trim(),
        avatarKey: editChildAvatarKey || undefined,
        dateOfBirth: editChildBirth || undefined,
        weeklyAllowance: allowance,
        allowanceSource: allowance > 0 ? editChildAllowanceSource : undefined,
        allowanceAccountId: allowance > 0 && editChildAllowanceSource === 'PERSONAL_ACCOUNT' ? editChildAllowanceAccountId : undefined,
      });

      onNotify(`Cập nhật thông tin ví cho bé "${editChildName}" thành công!`);
      setEditingChildWallet(null);
      loadGroupDetails(selectedGroup);
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Cập nhật ví trẻ em thất bại';
      onNotify(msg);
    } finally {
      setIsSubmittingEditChildWallet(false);
    }
  };

  // Handle Reset Child Password
  const handleResetChildPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !resetPassWallet) return;
    if (!newChildPassword || newChildPassword.length < 6) {
      onNotify('Mật khẩu mới của con phải có ít nhất 6 ký tự');
      return;
    }

    try {
      setIsSubmittingResetPass(true);
      await groupApi.resetChildPassword(selectedGroup.id, resetPassWallet.id, newChildPassword);
      onNotify(`Đã đặt lại mật khẩu thành công cho bé "${resetPassWallet.childName}". Bé có thể đăng nhập bằng mật khẩu mới này!`);
      setResetPassWallet(null);
      setNewChildPassword('');
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Không thể đặt lại mật khẩu cho con';
      onNotify(msg);
    } finally {
      setIsSubmittingResetPass(false);
    }
  };

  // Load and manage Spend Requests for a Child Wallet
  const handleOpenSpendRequests = async (wallet: ChildWalletResponse) => {
    setSelectedWalletForRequests(wallet);
    const isParentManagedOnly = !wallet.userId && !wallet.childUsername;
    setRequestsModalTab(isParentManagedOnly ? 'SPENDS' : 'REQUESTS');
    if (!selectedGroup) return;
    try {
      setIsLoadingSpendRequests(true);
      const [reqs, cats] = await Promise.all([
        groupApi.getSpendRequests(selectedGroup.id, wallet.id),
        groupApi.getCategories().catch(() => []),
      ]);
      setSpendRequests(reqs);
      setCategoriesList(cats || []);
    } catch {
      setSpendRequests([]);
    } finally {
      setIsLoadingSpendRequests(false);
    }
  };

  // Submit Xin tiền bố mẹ (dành cho bé) hoặc Bố mẹ ghi khoản chi trực tiếp cho ví của bé
  const handleCreateSpendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !selectedWalletForRequests || !requestAmount || !requestDescription.trim()) {
      onNotify('Vui lòng điền đủ số tiền và lý do chi tiêu');
      return;
    }

    try {
      setIsSubmittingSpendRequest(true);
      const amt = parseFloat(requestAmount.replace(/[^0-9.]/g, ''));

      if (!isChildAccount) {
        // Bố mẹ ghi nhận khoản chi thực tế cho ví của bé
        await groupApi.createChildTransaction(selectedGroup.id, selectedWalletForRequests.id, {
          amount: amt,
          description: requestDescription.trim(),
          categoryId: selectedSpendCategory || undefined,
        });
        onNotify(`Đã ghi nhận khoản chi ${amt.toLocaleString('vi-VN')} đ cho bé "${selectedWalletForRequests.childName}"!`);
      } else {
        // Bé gửi yêu cầu xin tiền
        await groupApi.createMoneyRequest(
          selectedGroup.id,
          selectedWalletForRequests.id,
          amt,
          requestDescription.trim()
        );
        onNotify('Đã gửi yêu cầu xin tiền tới bố mẹ!');
      }

      setIsSpendRequestModalOpen(false);
      setRequestAmount('');
      setRequestDescription('');
      setSelectedSpendCategory('');
      // Refresh requests & group
      handleOpenSpendRequests(selectedWalletForRequests);
      loadGroupDetails(selectedGroup);
    } catch (err: any) {
      const msg = err.response?.data?.message || (isChildAccount ? 'Gửi yêu cầu xin tiền thất bại' : 'Ghi nhận chi tiêu cho bé thất bại');
      onNotify(msg);
    } finally {
      setIsSubmittingSpendRequest(false);
    }
  };

  // Parent Approve Request
  const handleOpenApproveMoneyRequest = (req: SpendRequestItem) => {
    setApprovingMoneyRequestItem(req);
    setApprovalSource('PERSONAL_ACCOUNT');
    setApprovalSourceAccountId('');
  };

  const handleConfirmApproveMoneyRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !selectedWalletForRequests || !approvingMoneyRequestItem) return;
    if (approvalSource === 'PERSONAL_ACCOUNT' && !approvalSourceAccountId) {
      onNotify('Vui lòng chọn ví cá nhân để trừ tiền cấp cho bé');
      return;
    }
    try {
      setIsSubmittingApproveMoneyRequest(true);
      await groupApi.approveSpendRequest(
        selectedGroup.id,
        selectedWalletForRequests.id,
        approvingMoneyRequestItem.id,
        {
          source: approvalSource,
          sourceAccountId: approvalSource === 'PERSONAL_ACCOUNT' ? approvalSourceAccountId : undefined,
          notes: 'Bố mẹ đã phê duyệt',
        }
      );
      onNotify(`Đã cấp ${(approvingMoneyRequestItem.amount || 0).toLocaleString('vi-VN')} đ cho bé!`);
      setApprovingMoneyRequestItem(null);
      handleOpenSpendRequests(selectedWalletForRequests);
      loadGroupDetails(selectedGroup);
    } catch (err: any) {
      onNotify(err?.response?.data?.message || 'Duyệt yêu cầu thất bại');
    } finally {
      setIsSubmittingApproveMoneyRequest(false);
    }
  };

  // Parent Reject Request
  const handleRejectSpendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !selectedWalletForRequests || !rejectingRequestId) return;
    try {
      await groupApi.rejectSpendRequest(
        selectedGroup.id,
        selectedWalletForRequests.id,
        rejectingRequestId,
        rejectionReason.trim() || 'Bố mẹ chưa đồng ý khoản này'
      );
      onNotify('Đã từ chối yêu cầu xin tiền');
      setRejectingRequestId(null);
      setRejectionReason('');
      handleOpenSpendRequests(selectedWalletForRequests);
      loadGroupDetails(selectedGroup);
    } catch {
      onNotify('Từ chối yêu cầu thất bại');
    }
  };

  // Handle Deposit Child Wallet
  const handleDepositChildWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !depositTargetWallet || !depositAmount) {
      onNotify('Vui lòng nhập số tiền nạp');
      return;
    }
    if (depositSource === 'PERSONAL_ACCOUNT' && !depositSourceAccountId) {
      onNotify('Vui lòng chọn ví cá nhân để trừ tiền');
      return;
    }
    try {
      setIsSubmittingDeposit(true);
      const amt = parseFloat(depositAmount.replace(/[^0-9.]/g, ''));
      await groupApi.depositChildWallet(
        selectedGroup.id,
        depositTargetWallet.id,
        amt,
        depositNote.trim() || 'Nạp tiền vào ví',
        depositSource,
        depositSource === 'PERSONAL_ACCOUNT' ? depositSourceAccountId : undefined
      );
      onNotify(`Đã nạp ${amt.toLocaleString('vi-VN')} đ vào ví bé ${depositTargetWallet.childName}!`);
      setDepositTargetWallet(null);
      setDepositAmount('');
      setDepositNote('');
      setDepositSourceAccountId('');
      loadGroupDetails(selectedGroup);
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Nạp tiền vào ví thất bại';
      onNotify(msg);
    } finally {
      setIsSubmittingDeposit(false);
    }
  };

  // Handle Delete Child Wallet
  const handleDeleteChildWallet = (wallet: ChildWalletResponse) => {
    if (!selectedGroup) return;
    setConfirmDeleteState({
      isOpen: true,
      title: 'Xóa ví trẻ em?',
      subtitle: 'Toàn bộ số dư và lịch sử ví của bé sẽ bị xóa',
      itemName: wallet.childName,
      itemTypeLabel: 'Ví của bé',
      message: `Bạn có chắc chắn muốn xóa ví của bé "${wallet.childName}" không?`,
      onConfirm: async () => {
        try {
          await groupApi.deleteChildWallet(selectedGroup.id, wallet.id);
          onNotify(`Đã xóa ví của bé ${wallet.childName}`);
          loadGroupDetails(selectedGroup);
        } catch {
          onNotify('Xóa ví thất bại');
        }
      },
    });
  };

  // Chores Management Handlers
  const handleOpenChores = async (wallet: ChildWalletResponse) => {
    setSelectedWalletForChores(wallet);
    if (!selectedGroup) return;
    try {
      setIsLoadingChores(true);
      const chores = await groupApi.getChores(selectedGroup.id, wallet.id);
      setWalletChores(chores || []);
    } catch {
      setWalletChores([]);
    } finally {
      setIsLoadingChores(false);
    }
  };

  const handleCreateChore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !selectedWalletForChores || !choreTitle.trim()) {
      onNotify('Vui lòng nhập tên nhiệm vụ');
      return;
    }
    const reward = choreReward ? parseFloat(choreReward.replace(/[^0-9.]/g, '')) : 0;
    if (reward <= 0) {
      onNotify('Vui lòng nhập tiền thưởng lớn hơn 0');
      return;
    }

    try {
      setIsSubmittingChore(true);
      await groupApi.createChore(selectedGroup.id, selectedWalletForChores.id, {
        title: choreTitle.trim(),
        description: choreDescription.trim() || undefined,
        rewardAmount: reward,
        frequency: choreFrequency,
        difficulty: choreDifficulty,
        dueDate: choreDueDate || undefined,
        icon: choreSelectedIcon || undefined,
      });
      onNotify(`Đã giao nhiệm vụ "${choreTitle}" cho bé thành công!`);
      setIsCreateChoreModalOpen(false);
      setChoreTitle('');
      setChoreDescription('');
      setChoreReward('');
      setChoreDueDate('');
      setChoreSelectedIcon(null);
      handleOpenChores(selectedWalletForChores);
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Giao nhiệm vụ thất bại';
      onNotify(msg);
    } finally {
      setIsSubmittingChore(false);
    }
  };

  const handleApproveChore = (chore: ChildChoreItem) => {
    setApprovingChoreItem(chore);
    setChoreSource('PERSONAL_ACCOUNT');
    setChoreSourceAccountId('');
  };

  const handleConfirmApproveChore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !selectedWalletForChores || !approvingChoreItem) return;
    if (choreSource === 'PERSONAL_ACCOUNT' && !choreSourceAccountId) {
      onNotify('Vui lòng chọn ví cá nhân để trừ tiền thưởng cho bé');
      return;
    }
    try {
      setIsSubmittingApproveChore(true);
      await groupApi.approveChore(selectedGroup.id, selectedWalletForChores.id, approvingChoreItem.id, {
        feedback: 'Làm rất tốt!',
        source: choreSource,
        sourceAccountId: choreSource === 'PERSONAL_ACCOUNT' ? choreSourceAccountId : undefined,
      });
      onNotify(`Đã duyệt thưởng ${(approvingChoreItem.rewardAmount || 0).toLocaleString('vi-VN')} đ cho bé!`);
      setApprovingChoreItem(null);
      handleOpenChores(selectedWalletForChores);
      loadGroupDetails(selectedGroup);
    } catch (err: any) {
      onNotify(err?.response?.data?.message || 'Duyệt thưởng nhiệm vụ thất bại');
    } finally {
      setIsSubmittingApproveChore(false);
    }
  };

  const handleRejectChore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !selectedWalletForChores || !rejectingChoreId) return;
    const isFailed = rejectActionType === 'FAILED';
    try {
      await groupApi.rejectChore(
        selectedGroup.id,
        selectedWalletForChores.id,
        rejectingChoreId,
        choreRejectReason.trim() || (isFailed ? 'Nhiệm vụ không hoàn thành' : 'Cần làm lại cho cẩn thận hơn con nhé'),
        !isFailed
      );
      onNotify(isFailed ? 'Đã đánh dấu nhiệm vụ không thành công' : 'Đã gửi phản hồi yêu cầu bé làm lại');
      setRejectingChoreId(null);
      setChoreRejectReason('');
      handleOpenChores(selectedWalletForChores);
    } catch (err: any) {
      onNotify(err?.response?.data?.message || 'Thao tác thất bại');
    }
  };

  const handleDeleteChore = (chore: ChildChoreItem) => {
    if (!selectedGroup || !selectedWalletForChores) return;
    setConfirmDeleteState({
      isOpen: true,
      title: 'Xóa nhiệm vụ?',
      subtitle: 'Nhiệm vụ này sẽ bị gỡ khỏi danh sách của bé',
      itemName: chore.title,
      itemTypeLabel: 'Nhiệm vụ',
      message: `Bạn có chắc chắn muốn xóa nhiệm vụ "${chore.title}" không?`,
      onConfirm: async () => {
        try {
          await groupApi.deleteChore(selectedGroup.id, selectedWalletForChores.id, chore.id);
          onNotify(`Đã xóa nhiệm vụ "${chore.title}"`);
          handleOpenChores(selectedWalletForChores);
        } catch {
          onNotify('Xóa nhiệm vụ thất bại');
        }
      },
    });
  };

  // Member Edit State
  const [editingMember, setEditingMember] = useState<GroupMemberResponse | null>(null);
  const [editMemberRole, setEditMemberRole] = useState<'MEMBER' | 'ADMIN'>('MEMBER');
  const [isSubmittingEditMember, setIsSubmittingEditMember] = useState(false);

  // Group Settings Handlers
  const handleUpdateGroupSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup) return;
    if (!settingsGroupName.trim()) {
      onNotify('Tên nhóm không được để trống');
      return;
    }
    try {
      setIsSavingSettings(true);
      const updated = await groupApi.updateGroup(selectedGroup.id, {
        name: settingsGroupName.trim(),
        description: settingsGroupDesc.trim() || undefined,
        groupType: settingsGroupType,
      });
      setSelectedGroup(updated);
      setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
      onNotify('Đã lưu cài đặt nhóm thành công!');
    } catch {
      onNotify('Lưu cài đặt nhóm thất bại');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleToggleGroupNotification = async (enabled: boolean) => {
    if (!selectedGroup) return;
    try {
      await groupApi.toggleNotification(selectedGroup.id, enabled);
      setGroupNotificationEnabled(enabled);
      onNotify(enabled ? 'Đã bật nhận thông báo từ nhóm' : 'Đã tắt nhận thông báo từ nhóm');
    } catch {
      onNotify('Không thể thay đổi cài đặt thông báo');
    }
  };

  const handleLeaveGroup = () => {
    if (!selectedGroup) return;
    setConfirmDeleteState({
      isOpen: true,
      title: 'Rời khỏi nhóm?',
      subtitle: 'Bạn sẽ không thể xem hay tham gia hoạt động của nhóm nữa',
      itemName: selectedGroup.name,
      itemTypeLabel: 'Nhóm',
      message: `Bạn có chắc chắn muốn rời nhóm "${selectedGroup.name}" không? Hãy đảm bảo các khoản chi tiêu và nợ nần đã được thanh toán hết.`,
      onConfirm: async () => {
        try {
          await groupApi.leaveGroup(selectedGroup.id);
          localStorage.removeItem(LAST_SELECTED_GROUP_KEY);
          setSelectedGroup(null);
          await loadGroups();
          onNotify(`Bạn đã rời nhóm "${selectedGroup.name}"`);
        } catch (err: any) {
          onNotify(err?.response?.data?.message || 'Không thể rời nhóm. Vui lòng kiểm tra lại số dư / nợ.');
        }
      },
    });
  };

  // Handle Edit Member
  const handleUpdateMemberRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !editingMember) return;
    try {
      setIsSubmittingEditMember(true);
      await groupApi.updateMember(selectedGroup.id, editingMember.userId, {
        role: editMemberRole,
      });
      onNotify('Đã cập nhật vai trò thành viên thành công!');
      setEditingMember(null);
      loadGroupDetails(selectedGroup);
    } catch {
      onNotify('Cập nhật vai trò thất bại');
    } finally {
      setIsSubmittingEditMember(false);
    }
  };

  // Handle Remove Member
  const handleRemoveMember = (mem: GroupMemberResponse) => {
    if (!selectedGroup) return;
    const name = mem.user?.fullName || mem.nickname || 'thành viên';
    setConfirmDeleteState({
      isOpen: true,
      title: 'Xóa thành viên?',
      subtitle: 'Thành viên sẽ không còn quyền truy cập nhóm',
      itemName: name,
      itemTypeLabel: 'Thành viên',
      message: `Bạn có chắc chắn muốn xóa "${name}" khỏi nhóm không?`,
      onConfirm: async () => {
        try {
          await groupApi.removeMember(selectedGroup.id, mem.userId);
          onNotify(`Đã xóa ${name} khỏi nhóm`);
          loadGroupDetails(selectedGroup);
        } catch {
          onNotify('Xóa thành viên thất bại');
        }
      },
    });
  };

  // Role Permissions
  const isChildAccount = Boolean((currentUser as any)?.childAccount);
  const myMemberInfo = members.find((m) => m.userId === currentUser?.id);
  const myRole = myMemberInfo?.role || (selectedGroup?.ownerId === currentUser?.id ? 'OWNER' : selectedGroup?.myRole);
  const isLeader = !isChildAccount && (myRole === 'OWNER' || myRole === 'ADMIN' || selectedGroup?.ownerId === currentUser?.id);

  // Đối với tài khoản trẻ em: mặc định vào tab Trò chuyện, không truy cập các tab thu chi
  useEffect(() => {
    if (isChildAccount && (activeTab === 'OVERVIEW' || activeTab === 'EXPENSES' || activeTab === 'BALANCES' || activeTab === 'CHILD_WALLETS')) {
      setActiveTab('CHAT');
    }
  }, [isChildAccount, activeTab]);
  const memberName = (userId?: string, suppliedName?: string) => {
    const isPlaceholder = !suppliedName || /^user\s+[0-9a-f-]{16,}$/i.test(suppliedName.trim());
    return (!isPlaceholder ? suppliedName : undefined)
      || members.find((member) => member.userId === userId)?.user?.fullName
      || 'Thành viên';
  };
  const formatGroupDateTime = (value?: string) => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
  };
  const recentLedgerItems = [
    ...expenses.map((expense) => ({ id: `expense-${expense.id}`, kind: 'CHI' as const, title: expense.description === 'Khoản chi nhóm' ? (expense.category?.name || expense.description) : expense.description, actor: memberName(expense.paidByUserId, expense.payer?.fullName), date: expense.createdAt || expense.expenseDate, amount: expense.amount, source: expense.paymentSource, categoryIcon: expense.category?.icon, categoryName: expense.category?.name })),
    ...fundContributions.filter((row) => !row.status || row.status === 'CONFIRMED').map((contribution) => ({ id: `fund-${contribution.id}`, kind: 'THU' as const, title: 'Nộp quỹ chung', actor: memberName(contribution.contributorUserId, contribution.contributorName), date: contribution.createdAt || contribution.contributedAt, amount: contribution.amount, source: 'GROUP_FUND' as const, categoryIcon: undefined, categoryName: undefined })),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  return (
    <main className="group-page mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-7xl flex-col gap-4 p-4 sm:p-5 lg:h-[calc(100vh-76px)] lg:overflow-hidden lg:p-5">
      {/* Pending Invitations Banner (Lời mời tham gia nhóm cần xác nhận) */}
      {pendingInvitations.length > 0 && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-700/60 bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-950/40 dark:to-orange-950/20 p-4 shadow-xs flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex size-6 items-center justify-center rounded-full bg-amber-500 text-white text-xs font-bold">
                {pendingInvitations.length}
              </span>
              <h3 className="text-sm font-bold text-amber-950 dark:text-amber-200 m-0">
                Bạn có lời mời tham gia nhóm ({pendingInvitations.length})
              </h3>
            </div>
            <span className="text-[11px] text-amber-800 dark:text-amber-400">
              Vui lòng xác nhận để tham gia
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1">
            {pendingInvitations.map((inv) => (
              <div
                key={inv.id}
                className="flex items-center justify-between p-3 rounded-xl bg-white/90 dark:bg-slate-900 border border-amber-200 dark:border-amber-800/80 shadow-2xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="size-9 rounded-xl bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 font-bold text-sm grid place-items-center shrink-0">
                    <FinanceIcon name="users" size={18} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-[#0F172A] dark:text-slate-100 truncate m-0">
                      {inv.groupName}
                    </h4>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate m-0">
                      Từ: <strong>{inv.inviterName}</strong> • Vai trò: {inv.role}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 ml-3">
                  <button
                    type="button"
                    onClick={() => handleRejectInvitation(inv.id)}
                    className="h-7 px-2.5 rounded-lg border border-gray-200 dark:border-slate-700 text-[11px] font-semibold text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 transition"
                  >
                    Từ chối
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAcceptInvitation(inv.id, inv.groupName)}
                    className="h-7 px-3 rounded-lg bg-[#007F53] text-[11px] font-bold text-white hover:bg-[#004D3B] transition shadow-2xs"
                  >
                    Đồng ý
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Grid: Left Groups Sidebar / Right Group Content */}
      <div className={`grid grid-cols-1 ${isChildAccount ? 'lg:grid-cols-12' : 'lg:grid-cols-12'} gap-4 items-stretch lg:flex-1 lg:min-h-0`}>
        {/* Left Column: Groups List trong card trắng cố định chiều cao màn hình */}
        {!isChildAccount && (
          <div className={`lg:col-span-3 flex flex-col min-w-[240px] lg:h-full lg:min-h-0 ${selectedGroup ? 'hidden lg:flex' : 'flex'}`}>
            <div className="flex flex-col gap-3 rounded-3xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-800 p-4 shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden">
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 shrink-0">
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0 whitespace-nowrap">
                  Danh sách nhóm
                </h3>
                <span className="rounded-full bg-emerald-100 dark:bg-emerald-950 px-2 py-0.5 text-[11px] font-bold text-[#007F53] dark:text-emerald-400">
                  {groups.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(true)}
                className="h-8 px-2.5 rounded-xl bg-[#007F53] hover:bg-[#004D3B] text-[11px] font-bold text-white shadow-2xs transition flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer"
              >
                <FinanceIcon name="plus" size={13} />
                <span>Tạo nhóm</span>
              </button>
            </div>

            {/* Thanh tìm kiếm & lọc loại nhóm */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="relative flex-1 min-w-0">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]">
                  <FinanceIcon name="search" size={14} />
                </span>
                <input
                  type="text"
                  value={groupListSearch}
                  onChange={(e) => setGroupListSearch(e.target.value)}
                  placeholder="Tìm nhóm..."
                  className="h-9 w-full rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/80 pl-8 pr-3 text-xs text-[#0F172A] dark:text-slate-100 focus:border-[#007F53] focus:bg-white focus:outline-none"
                />
              </div>
              <div className="relative shrink-0">
                <button
                  type="button"
                  title="Lọc loại nhóm"
                  onClick={() => setShowGroupFilterMenu((v) => !v)}
                  className={`grid size-9 place-items-center rounded-xl border transition ${
                    groupListTypeFilter !== 'ALL'
                      ? 'border-[#007F53] bg-emerald-50 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-400'
                      : 'border-[#E2E8F0] bg-white text-[#64748B] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <FinanceIcon name="filter" size={14} />
                </button>
                {showGroupFilterMenu && (
                  <div className="absolute right-0 z-30 mt-1.5 w-44 rounded-2xl border border-[#E2E8F0] bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                    {([
                      ['ALL', 'Tất cả loại nhóm'],
                      ['FAMILY', 'Gia đình'],
                      ['ROOMMATE', 'Bạn cùng phòng'],
                      ['TRAVEL', 'Du lịch / Dã ngoại'],
                      ['PROJECT', 'Dự án / Quỹ chung'],
                      ['COUPLE', 'Cặp đôi'],
                      ['OTHER', 'Khác'],
                    ] as const).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => {
                          setGroupListTypeFilter(val);
                          setShowGroupFilterMenu(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold transition ${
                          groupListTypeFilter === val
                            ? 'bg-emerald-50 text-[#007F53] dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'text-[#334155] hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span>{label}</span>
                        {groupListTypeFilter === val && <FinanceIcon name="check" size={12} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {loading ? (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-800 p-8 text-center text-xs text-[#64748B]">
                Đang tải danh sách nhóm...
              </div>
            ) : groups.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-800 p-8 text-center flex flex-col items-center gap-3">
                <div className="size-12 rounded-full bg-emerald-50 text-[#007F53] grid place-items-center">
                  <FinanceIcon name="users" size={24} />
                </div>
                <p className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">
                  Bạn chưa tham gia nhóm nào
                </p>
                <p className="text-xs text-[#64748B] dark:text-slate-400 m-0">
                  Hãy tạo nhóm gia đình hoặc bạn bè để cùng chia tiền sinh hoạt
                </p>
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(true)}
                  className="mt-2 h-9 px-4 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition"
                >
                  + Tạo nhóm đầu tiên
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2 flex-1 min-h-0 lg:overflow-y-auto lg:pr-1 group-pane-scroll">
                {groups
                  .filter((g) => {
                    const matchType = groupListTypeFilter === 'ALL' || g.groupType === groupListTypeFilter;
                    const q = groupListSearch.trim().toLowerCase();
                    const matchSearch = !q || g.name.toLowerCase().includes(q);
                    return matchType && matchSearch;
                  })
                  .map((group) => {
                  const meta = getGroupTypeLabel(group.groupType);
                  const isSelected = selectedGroup?.id === group.id;
                  return (
                    <div
                      key={group.id}
                      onClick={() => setSelectedGroup(group)}
                      className={`group-nav-item flex items-center justify-between gap-2.5 p-3 rounded-2xl border transition cursor-pointer ${isSelected
                        ? 'is-selected bg-emerald-50/75 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 shadow-2xs'
                        : 'bg-white dark:bg-slate-900 border-[#e5ede7] dark:border-slate-800 hover:border-emerald-200'
                        }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div
                          className="grid size-9.5 place-items-center rounded-xl shrink-0 group-type-badge border"
                          style={{
                            backgroundColor: meta.bg,
                            color: meta.color,
                            borderColor: 'transparent',
                            ['--dark-bg' as any]: meta.darkBg,
                            ['--dark-color' as any]: meta.darkColor,
                            ['--dark-border' as any]: meta.darkBorder,
                          }}
                        >
                          <FinanceIcon name={meta.icon} size={17} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <h4 className="text-[13px] font-bold text-[#0F172A] dark:text-slate-100 truncate m-0 leading-tight">
                            {group.name}
                          </h4>
                          <span className="mt-0.5 block text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                            {meta.label}
                          </span>
                        </div>
                      </div>

                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748B] dark:text-slate-400 shrink-0 whitespace-nowrap">
                        <FinanceIcon name="users" size={12} className="shrink-0 opacity-75" />
                        <span>{group.memberCount || 1} thành viên</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            </div>
          </div>
        )}

        {/* Right Column: Active Group Detail Panel cố định chiều cao, chỉ cuộn phần nội dung bên trong */}
        <div className={`${isChildAccount ? 'lg:col-span-12' : 'lg:col-span-9'} flex flex-col lg:h-full lg:min-h-0 ${!selectedGroup ? 'hidden lg:flex' : 'flex'}`}>
          {selectedGroup ? (
            <div className="rounded-3xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-800 p-5 sm:p-6 flex flex-col gap-4 shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden">
              {/* Group Banner Info */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E2E8F0] dark:border-slate-800 pb-4 shrink-0">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    {/* Mobile Back Button to Groups List */}
                    {!isChildAccount && (
                      <button
                        type="button"
                        onClick={() => setSelectedGroup(null)}
                        className="lg:hidden h-7 px-2 rounded-lg bg-gray-100 dark:bg-slate-800 text-[#007F53] dark:text-emerald-300 text-xs font-bold flex items-center gap-1 hover:bg-gray-200"
                        title="Quay lại danh sách nhóm"
                      >
                        <span>← Danh sách</span>
                      </button>
                    )}
                    {(() => {
                      const typeMeta = getGroupTypeLabel(selectedGroup.groupType);
                      return (
                        <span
                          title={typeMeta.label}
                          aria-label={typeMeta.label}
                          className="grid size-9 shrink-0 place-items-center rounded-xl border border-transparent bg-[var(--type-bg)] text-[var(--type-color)] dark:bg-slate-800/90 dark:border-slate-700/80 dark:brightness-125"
                          style={{ '--type-bg': typeMeta.bg, '--type-color': typeMeta.color } as React.CSSProperties}
                        >
                          <FinanceIcon name={typeMeta.icon} size={18} color="currentColor" />
                        </span>
                      );
                    })()}
                    <h2 className="text-xl font-bold text-[#0F172A] dark:text-slate-100 m-0">
                      {selectedGroup.name}
                    </h2>
                  </div>
                  {selectedGroup.description && (
                    <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 m-0">
                      {selectedGroup.description}
                    </p>
                  )}
                </div>

                {/* Quick Action Buttons */}
                <div className="flex items-center gap-2 flex-wrap">
                  {!isChildAccount && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setExpensePaymentSource(financeConfig?.useSharedFund === false ? 'PERSONAL_ACCOUNT' : 'GROUP_FUND');
                          setPersonalPurpose('VOLUNTARY_SPEND');
                          setExcludedSplitMembers([]);
                          setSplitValues({});
                          setSplitMethod('EQUAL');
                          setIsExpenseModalOpen(true);
                        }}
                        className="h-9 px-3.5 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition flex items-center gap-1.5 shadow-2xs"
                      >
                        <FinanceIcon name="plus" size={14} />
                        <span>Thêm khoản chi</span>
                      </button>

                      {financeConfig?.useSharedFund !== false && <button type="button" onClick={() => setIsFundModalOpen(true)} className="h-9 px-3.5 rounded-xl border border-emerald-300 text-xs font-bold text-[#007F53] hover:bg-emerald-50 transition flex items-center gap-1.5">
                        <FinanceIcon name="wallet" size={14} />
                        <span>Nộp quỹ</span>
                      </button>}
                    </>
                  )}

                </div>
              </div>

              {/* Sub-tabs Navigation */}
              <div className="flex items-center border-b border-[#E2E8F0] dark:border-slate-800 gap-1 overflow-x-auto no-scrollbar shrink-0">
                {!isChildAccount && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveTab('OVERVIEW')}
                      className={`flex-1 min-w-fit justify-center py-3 px-3 rounded-t-xl text-[13.5px] font-semibold transition border-b-2 flex items-center gap-2 whitespace-nowrap ${activeTab === 'OVERVIEW'
                        ? 'border-[#059669] text-[#059669] bg-emerald-50/50 dark:border-emerald-400 dark:text-emerald-400 dark:bg-emerald-950/25'
                        : 'border-transparent text-[#64748B] hover:text-[#0F172A] hover:bg-slate-50/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/40'
                        }`}
                    >
                      <FinanceIcon name="chart" size={17} />
                      <span>Tổng quan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('EXPENSES')}
                      className={`flex-1 min-w-fit justify-center py-3 px-3 rounded-t-xl text-[13.5px] font-semibold transition border-b-2 flex items-center gap-2 whitespace-nowrap ${activeTab === 'EXPENSES'
                        ? 'border-[#059669] text-[#059669] bg-emerald-50/50 dark:border-emerald-400 dark:text-emerald-400 dark:bg-emerald-950/25'
                        : 'border-transparent text-[#64748B] hover:text-[#0F172A] hover:bg-slate-50/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/40'
                        }`}
                    >
                      <FinanceIcon name="file-text" size={17} />
                      <span>Thu & chi</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('CHAT')}
                  className={`flex-1 min-w-fit justify-center py-3 px-3 rounded-t-xl text-[13.5px] font-semibold transition border-b-2 flex items-center gap-2 whitespace-nowrap ${activeTab === 'CHAT'
                    ? 'border-[#059669] text-[#059669] bg-emerald-50/50 dark:border-emerald-400 dark:text-emerald-400 dark:bg-emerald-950/25'
                    : 'border-transparent text-[#64748B] hover:text-[#0F172A] hover:bg-slate-50/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/40'
                    }`}
                >
                  <FinanceIcon name="message-square" size={17} />
                  <span>Trò chuyện</span>
                  {unreadCount > 0 && (
                    <span className="px-1.5 py-0.2 min-w-[18px] text-[10px] font-semibold bg-red-500 text-white rounded-full grid place-items-center animate-pulse shadow-xs">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('MEMBERS')}
                  className={`flex-1 min-w-fit justify-center py-3 px-3 rounded-t-xl text-[13.5px] font-semibold transition border-b-2 flex items-center gap-2 whitespace-nowrap ${activeTab === 'MEMBERS'
                    ? 'border-[#059669] text-[#059669] bg-emerald-50/50 dark:border-emerald-400 dark:text-emerald-400 dark:bg-emerald-950/25'
                    : 'border-transparent text-[#64748B] hover:text-[#0F172A] hover:bg-slate-50/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/40'
                    }`}
                >
                  <FinanceIcon name="users" size={17} />
                  <span>Thành viên</span>
                </button>
                {!isChildAccount && selectedGroup.groupType === 'FAMILY' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('CHILD_WALLETS')}
                    className={`flex-1 min-w-fit justify-center py-3 px-3 rounded-t-xl text-[13.5px] font-semibold transition border-b-2 flex items-center gap-2 whitespace-nowrap ${activeTab === 'CHILD_WALLETS'
                      ? 'border-[#059669] text-[#059669] bg-emerald-50/50 dark:border-emerald-400 dark:text-emerald-400 dark:bg-emerald-950/25'
                      : 'border-transparent text-[#64748B] hover:text-[#0F172A] hover:bg-slate-50/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/40'
                      }`}
                  >
                    <FinanceIcon name="wallet" size={17} />
                    <span>Ví trẻ em</span>
                  </button>
                )}
                {!isChildAccount && Boolean(financeConfig?.allowMemberSplits || financeConfig?.allowDebtSimplification) && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveTab('BALANCES')}
                      className={`flex-1 min-w-fit justify-center py-3 px-3 rounded-t-xl text-[13.5px] font-semibold transition border-b-2 flex items-center gap-2 whitespace-nowrap ${activeTab === 'BALANCES'
                        ? 'border-[#059669] text-[#059669] bg-emerald-50/50 dark:border-emerald-400 dark:text-emerald-400 dark:bg-emerald-950/25'
                        : 'border-transparent text-[#64748B] hover:text-[#0F172A] hover:bg-slate-50/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/40'
                        }`}
                    >
                      <FinanceIcon name="refresh" size={17} />
                      <span>Cân đối & bù trừ</span>
                    </button>
                  </>
                )}
                {!isChildAccount && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('SETTINGS')}
                    className={`flex-1 min-w-fit justify-center py-3 px-3 rounded-t-xl text-[13.5px] font-semibold transition border-b-2 flex items-center gap-2 whitespace-nowrap ${activeTab === 'SETTINGS'
                      ? 'border-[#059669] text-[#059669] bg-emerald-50/50 dark:border-emerald-400 dark:text-emerald-400 dark:bg-emerald-950/25'
                      : 'border-transparent text-[#64748B] hover:text-[#0F172A] hover:bg-slate-50/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/40'
                      }`}
                  >
                    <FinanceIcon name="settings" size={17} />
                    <span>Cài đặt</span>
                  </button>
                )}
              </div>

              {/* Scrollable Tab Body */}
              <div className={`flex-1 min-h-0 ${activeTab === 'CHAT' ? 'flex flex-col lg:overflow-hidden' : 'lg:overflow-y-auto lg:pr-1.5 group-pane-scroll'}`}>
              {/* Loading Details State */}
              {loadingDetails ? (
                <div className="p-8 text-center text-xs text-[#64748B] dark:text-slate-400 rounded-2xl bg-[#F8FAFC] dark:bg-[#111827] border border-[#d8e3dc] dark:border-[#1E293B]">
                  Đang tải thông tin nhóm...
                </div>
              ) : (
                <>
                  {/* Tab 0: Tổng quan (Overview) */}
                  {activeTab === 'OVERVIEW' && (
                    <div className="flex flex-col gap-6">
                      {(() => {
                        const now = new Date();
                        const curYear = now.getFullYear();
                        const curMonth = now.getMonth();
                        const monthlyExpenses = expenses.filter((exp) => {
                          const raw = exp.expenseDate || exp.createdAt;
                          if (!raw) return false;
                          const d = new Date(raw);
                          return !Number.isNaN(d.getTime()) && d.getFullYear() === curYear && d.getMonth() === curMonth;
                        });
                        const monthlyExpenseTotal = monthlyExpenses.reduce((sum, exp) => sum + Number(exp.amount || 0), 0);
                        return (
                          <GroupOverviewHeaderAndPeriod
                            currentUserId={currentUser?.id}
                            groupType={selectedGroup.groupType}
                            useContributionPeriods={Boolean(financeConfig?.useContributionPeriods)}
                            isLeader={isLeader}
                            periodActionBusy={periodActionBusy}
                            activeContributionPeriod={activeContributionPeriod}
                            fundBalance={groupFund?.balance || 0}
                            totalExpenses={monthlyExpenseTotal}
                            expensesCount={monthlyExpenses.length}
                        members={members}
                        memberName={memberName}
                        childWalletsCount={childWallets.length}
                        childWalletsTotal={childWallets.reduce((acc, cw) => acc + (cw.balance || 0), 0)}
                        isFullySettled={Boolean(balances?.isFullySettled)}
                        simplifiedDebtsCount={balances?.simplifiedDebts?.length || 0}
                        onOpenDepositNow={() => {
                          if (!activeContributionPeriod) return;
                          const myRow = activeContributionPeriod.members.find((m) => m.userId === currentUser?.id);
                          setFundPeriodId(activeContributionPeriod.id);
                          if (myRow && myRow.outstandingAmount > 0) {
                            setFundAmount(String(myRow.outstandingAmount));
                          }
                          if (!fundAccountId) {
                            const firstAcc = personalAccounts.find((a) => a.currencyCode === selectedGroup.baseCurrency);
                            if (firstAcc) setFundAccountId(firstAcc.id);
                          }
                          setIsFundModalOpen(true);
                        }}
                        onOpenCreatePeriod={() => setShowPeriodForm(true)}
                        onOpenHistory={() =>
                          void runPeriodAction(async () =>
                            setPeriodHistory(await groupApi.getContributionPeriods(selectedGroup.id))
                          )
                        }
                        onRemindPeriod={() => {
                          if (!activeContributionPeriod) return;
                          void runPeriodAction(async () => {
                            await groupApi.remindContributionPeriod(selectedGroup.id, activeContributionPeriod.id);
                            onNotify('Đã gửi nhắc đóng quỹ cho thành viên còn thiếu');
                          });
                        }}
                        onClosePeriod={() => {
                          if (!activeContributionPeriod) return;
                          if (
                            window.confirm(
                              'Kết thúc kỳ đóng quỹ này? Các khoản còn thiếu sẽ được lưu trong lịch sử kỳ và không chuyển sang kỳ mới.'
                            )
                          )
                            void runPeriodAction(async () => {
                              await groupApi.closeContributionPeriod(selectedGroup.id, activeContributionPeriod.id);
                              setActiveContributionPeriod(null);
                              setPeriodHistory(null);
                            });
                        }}
                        onAdjustObligation={async ({ userId, amount, exempt, reason }) => {
                          if (!activeContributionPeriod) return;
                          await runPeriodAction(async () => {
                            setActiveContributionPeriod(
                              await groupApi.adjustContributionObligation(
                                selectedGroup.id,
                                activeContributionPeriod.id,
                                userId,
                                { amount, exempt, reason }
                              )
                            );
                          });
                        }}
                      />
                        );
                      })()}

                      {financeConfig?.useContributionPeriods && (
                        <>
                          {/* Period History Modal (Popup) */}
                          {periodHistory !== null && (
                            <div
                              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
                              onClick={() => setPeriodHistory(null)}
                            >
                              <div
                                className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-6 py-4 dark:border-slate-800">
                                  <div className="flex items-center gap-3">
                                    <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-400">
                                      <FinanceIcon name="history" size={19} />
                                    </span>
                                    <div>
                                      <h3 className="m-0 text-base font-bold text-[#0F172A] dark:text-slate-100">
                                        Lịch sử kỳ đóng quỹ
                                      </h3>
                                      <p className="m-0 text-xs text-[#64748B] dark:text-slate-400">
                                        {periodHistory.length} kỳ đã được lưu trong nhóm
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setPeriodHistory(null)}
                                    className="grid size-8 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                                  >
                                    ✕
                                  </button>
                                </div>
                                <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
                                  {periodHistory.length === 0 ? (
                                    <p className="m-0 py-8 text-center text-xs text-[#64748B]">Chưa có kỳ đóng quỹ nào được lưu.</p>
                                  ) : (
                                    periodHistory.map((period) => (
                                      <details
                                        key={period.id}
                                        open={period.status === 'ACTIVE'}
                                        className="group rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-800/40"
                                      >
                                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold text-[#0F172A] dark:text-slate-100">
                                          <span className="truncate">
                                            {period.name}{' '}
                                            <span className="font-normal text-[#64748B]">· Hạn {period.dueDate}</span>
                                          </span>
                                          <span
                                            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${period.status === 'ACTIVE'
                                              ? 'bg-emerald-50 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-300'
                                              : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                                              }`}
                                          >
                                            {period.status === 'ACTIVE' ? 'Đang mở' : 'Đã kết thúc'}
                                          </span>
                                        </summary>
                                        <ul className="m-0 mt-2.5 list-none space-y-1.5 border-t border-[#E2E8F0] p-0 pt-2.5 dark:border-slate-700">
                                          {period.members.map((member) => (
                                            <li
                                              key={member.userId}
                                              className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums"
                                            >
                                              <span className="font-semibold text-[#0F172A] dark:text-slate-200">
                                                {member.fullName}
                                              </span>
                                              <span className="text-[#64748B] dark:text-slate-400">
                                                Đã đóng{' '}
                                                <strong className="text-[#007F53] dark:text-emerald-400">
                                                  {member.confirmedAmount.toLocaleString('vi-VN')} đ
                                                </strong>{' '}
                                                · Thiếu {member.outstandingAmount.toLocaleString('vi-VN')} đ
                                              </span>
                                            </li>
                                          ))}
                                        </ul>
                                      </details>
                                    ))
                                  )}
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Create Contribution Period Modal (Popup) */}
                          {showPeriodForm && !activeContributionPeriod && (
                            <div
                              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
                              onClick={() => setShowPeriodForm(false)}
                            >
                              <div
                                className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-6 py-4 dark:border-slate-800">
                                  <div className="flex items-center gap-3">
                                    <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-400">
                                      <FinanceIcon name="calendar" size={19} />
                                    </span>
                                    <div>
                                      <h3 className="m-0 text-base font-bold text-[#0F172A] dark:text-slate-100">
                                        Tạo kỳ đóng quỹ mới
                                      </h3>
                                      <p className="m-0 text-xs text-[#64748B] dark:text-slate-400">
                                        Thiết lập hạn đóng và phân bổ nghĩa vụ cho từng thành viên
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setShowPeriodForm(false)}
                                    className="grid size-8 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                                  >
                                    ✕
                                  </button>
                                </div>
                                <form
                                  onSubmit={handleCreateContributionPeriod}
                                  className="flex-1 space-y-4 overflow-y-auto p-6"
                                >
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <label className="text-xs font-semibold text-[#334155] dark:text-slate-200">
                                      Tên kỳ đóng quỹ
                                      <input
                                        value={periodName}
                                        onChange={(event) => setPeriodName(event.target.value)}
                                        maxLength={160}
                                        className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-normal text-[#0F172A] focus:border-[#007F53] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                        placeholder="VD: Quỹ sinh hoạt tháng 12"
                                      />
                                    </label>
                                    <label className="text-xs font-semibold text-[#334155] dark:text-slate-200">
                                      Tần suất
                                      <select
                                        value={periodFrequency}
                                        onChange={(event) =>
                                          setPeriodFrequency(event.target.value as typeof periodFrequency)
                                        }
                                        className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-normal text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                      >
                                        <option value="ONCE">Một lần</option>
                                        <option value="WEEKLY">Hàng tuần</option>
                                        <option value="MONTHLY">Hàng tháng</option>
                                        <option value="QUARTERLY">Hàng quý</option>
                                      </select>
                                    </label>
                                    <div className="text-xs font-semibold text-[#334155] dark:text-slate-200">
                                      <span className="mb-1 block">Ngày bắt đầu</span>
                                      <DatePicker
                                        value={periodStart}
                                        onChange={(newVal) => setPeriodStart(newVal)}
                                        required
                                        placeholder="dd/mm/yyyy"
                                      />
                                    </div>
                                    <div className="text-xs font-semibold text-[#334155] dark:text-slate-200">
                                      <span className="mb-1 block">Hạn đóng</span>
                                      <DatePicker
                                        value={periodDueDate}
                                        onChange={(newVal) => setPeriodDueDate(newVal)}
                                        minDate={periodStart ? new Date(`${periodStart}T00:00:00`) : undefined}
                                        required
                                        placeholder="dd/mm/yyyy"
                                      />
                                    </div>
                                    <label className="text-xs font-semibold text-[#334155] dark:text-slate-200">
                                      Cách phân bổ
                                      <select
                                        value={periodAllocation}
                                        onChange={(event) => {
                                          setPeriodAllocation(event.target.value as typeof periodAllocation);
                                          setPeriodMemberValues({});
                                        }}
                                        className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-normal text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                      >
                                        <option value="EQUAL">Chia đều</option>
                                        <option value="EXACT">Số tiền cụ thể</option>
                                        <option value="PERCENTAGE">Theo tỷ lệ (%)</option>
                                        <option value="VOLUNTARY">Tự nguyện</option>
                                      </select>
                                    </label>
                                    {periodAllocation !== 'VOLUNTARY' && periodAllocation !== 'EXACT' && (
                                      <label className="text-xs font-semibold text-[#334155] dark:text-slate-200">
                                        Tổng mục tiêu kỳ (đ)
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={periodTarget ? Number(periodTarget).toLocaleString('vi-VN') : ''}
                                          onChange={(event) =>
                                            setPeriodTarget(event.target.value.replace(/\D/g, ''))
                                          }
                                          className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-semibold tabular-nums text-[#0F172A] focus:border-[#007F53] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                          placeholder="VD: 3.000.000"
                                        />
                                      </label>
                                    )}
                                  </div>

                                  {(periodAllocation === 'EXACT' || periodAllocation === 'PERCENTAGE') && (
                                    <div className="grid gap-2.5 sm:grid-cols-2">
                                      {members
                                        .filter((member) => !member.childProfile && member.role !== 'CHILD')
                                        .map((member) => (
                                          <label
                                            key={member.userId}
                                            className="text-xs font-medium text-[#475569] dark:text-slate-300"
                                          >
                                            {memberName(member.userId)}
                                            <input
                                              inputMode="decimal"
                                              value={periodAllocation === 'EXACT' && periodMemberValues[member.userId] ? Number(periodMemberValues[member.userId]).toLocaleString('vi-VN') : periodMemberValues[member.userId] || ''}
                                              onChange={(event) =>
                                                setPeriodMemberValues((values) => ({
                                                  ...values,
                                                  [member.userId]: event.target.value.replace(
                                                    periodAllocation === 'EXACT' ? /\D/g : /[^0-9.]/g,
                                                    ''
                                                  ),
                                                }))
                                              }
                                              className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 tabular-nums dark:border-slate-700 dark:bg-slate-900"
                                              placeholder={
                                                periodAllocation === 'EXACT' ? 'Số tiền (đ)' : 'Tỷ lệ (%)'
                                              }
                                            />
                                          </label>
                                        ))}
                                    </div>
                                  )}

                                  <div className="rounded-xl border border-[#E2E8F0] bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                                    <div className="mb-2 text-[11px] font-bold text-[#475569] dark:text-slate-300">
                                      Thành viên tham gia kỳ
                                    </div>
                                    <div className="grid gap-2 sm:grid-cols-2">
                                      {members.map((member) => {
                                        const isChild = Boolean(member.childProfile || member.role === 'CHILD');
                                        const isIncluded = !periodExcluded.includes(member.userId);
                                        const isExempt = isChild || periodExempt.includes(member.userId);
                                        return (
                                          <div
                                            key={member.userId}
                                            className="flex items-center justify-between gap-2 rounded-lg bg-[#F8FAFC] px-2.5 py-2 text-xs dark:bg-slate-800/60"
                                          >
                                            <label className="inline-flex min-w-0 items-center gap-2 font-medium text-[#0F172A] dark:text-slate-100">
                                              <input
                                                type="checkbox"
                                                className="accent-[#007F53]"
                                                checked={isIncluded}
                                                onChange={(event) =>
                                                  setPeriodExcluded((ids) =>
                                                    event.target.checked
                                                      ? ids.filter((id) => id !== member.userId)
                                                      : [...ids, member.userId]
                                                  )
                                                }
                                              />
                                              <span className="truncate">{memberName(member.userId)}</span>
                                            </label>
                                            <label className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#64748B] dark:text-slate-400">
                                              <input
                                                type="checkbox"
                                                className="accent-[#007F53]"
                                                disabled={isChild || !isIncluded}
                                                checked={isExempt}
                                                onChange={(event) =>
                                                  setPeriodExempt((ids) =>
                                                    event.target.checked
                                                      ? [...ids, member.userId]
                                                      : ids.filter((id) => id !== member.userId)
                                                  )
                                                }
                                              />
                                              Miễn đóng
                                            </label>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  {periodPreview && (
                                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/30">
                                      <div className="mb-1.5 flex items-center justify-between font-bold text-[#004D3B] dark:text-emerald-200">
                                        <span>Xem trước phân bổ nghĩa vụ</span>
                                        <span className="tabular-nums">
                                          Tổng: {periodPreview.requiredTotal.toLocaleString('vi-VN')} đ
                                        </span>
                                      </div>
                                      <div className="grid gap-1 sm:grid-cols-2">
                                        {Object.entries(periodPreview.amounts).map(([id, amount]) => (
                                          <div
                                            key={id}
                                            className="flex items-center justify-between rounded-lg bg-white/80 px-2.5 py-1.5 dark:bg-slate-900/70"
                                          >
                                            <span>{memberName(id)}</span>
                                            <strong className="tabular-nums text-[#007F53] dark:text-emerald-400">
                                              {amount.toLocaleString('vi-VN')} đ
                                            </strong>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-4 dark:border-slate-800">
                                    <button
                                      type="button"
                                      onClick={() => setShowPeriodForm(false)}
                                      className="h-10 rounded-xl border border-[#CBD5E1] bg-white px-4 text-xs font-semibold text-[#475569] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                    >
                                      Hủy
                                    </button>
                                    <button
                                      type="submit"
                                      value="preview"
                                      disabled={isCreatingPeriod}
                                      className="h-10 rounded-xl border border-emerald-300 bg-emerald-50 px-4 text-xs font-bold text-[#007F53] transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                                    >
                                      Xem trước nghĩa vụ
                                    </button>
                                    <button
                                      type="submit"
                                      disabled={isCreatingPeriod}
                                      className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#007F53] px-5 text-xs font-bold text-white transition hover:bg-[#006341] disabled:opacity-60"
                                    >
                                      <FinanceIcon name="check" size={14} />
                                      <span>{isCreatingPeriod ? 'Đang xử lý…' : 'Bắt đầu kỳ'}</span>
                                    </button>
                                  </div>
                                </form>
                              </div>
                            </div>
                          )}
                        </>
                      )}

                      {fundReimbursements.some((item) => item.status === 'PENDING' || item.status === 'PARTIAL') && (
                        <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                          <div className="flex items-center gap-2">
                            <FinanceIcon name="alert-triangle" size={16} className="shrink-0 text-amber-600 dark:text-amber-400" />
                            <span>
                              <strong>
                                {fundReimbursements.filter((item) => item.status === 'PENDING' || item.status === 'PARTIAL').length}{' '}
                                khoản tiền ứng
                              </strong>{' '}
                              đang chờ hoàn trả từ quỹ
                            </span>
                          </div>
                          <strong className="shrink-0 tabular-nums text-amber-800 dark:text-amber-300">
                            Còn{' '}
                            {fundReimbursements
                              .filter((item) => item.status === 'PENDING' || item.status === 'PARTIAL')
                              .reduce((sum, item) => sum + item.remainingAmount, 0)
                              .toLocaleString('vi-VN')}{' '}
                            đ
                          </strong>
                        </div>
                      )}

                      {(financeConfig?.allowFundReimbursements || fundReimbursements.length > 0) && (
                        <FundOperations key={selectedGroup.id} groupId={selectedGroup.id} userId={currentUser?.id}
                          canManage={isLeader} balance={groupFund?.balance ?? 0} contributions={fundContributions}
                          reimbursements={fundReimbursements} accounts={personalAccounts.filter((account) => account.currencyCode === selectedGroup.baseCurrency)}
                          memberName={memberName} expenseName={(id) => expenses.find((item) => item.id === id)?.description ?? 'Khoản chi của nhóm'}
                          refresh={async () => {
                            const [fund, contributions, period, reimbursements] = await Promise.all([
                              groupApi.getFund(selectedGroup.id), groupApi.getFundContributions(selectedGroup.id),
                              groupApi.getActiveContributionPeriod(selectedGroup.id), groupApi.getFundReimbursements(selectedGroup.id),
                            ]);
                            setGroupFund(fund);
                            setFundContributions(contributions);
                            setActiveContributionPeriod(period);
                            setFundReimbursements(reimbursements);
                          }} />
                      )}
                      {/* Overview Sub-sections: Chi tiêu theo danh mục & Khoản thu chi gần đây */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Box 1: Chi tiêu theo danh mục (Đồng bộ bản App: Biểu đồ tròn Donut phía trên, danh sách danh mục phía dưới) */}
                        <div className="rounded-2xl border border-[#E2E8F0] dark:border-slate-800 p-4 bg-white dark:bg-slate-900 flex flex-col justify-between shadow-2xs">
                          <div>
                            <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-slate-800">
                              <h4 className="text-xs font-bold text-[#0F172A] dark:text-slate-100 uppercase tracking-wider m-0 flex items-center gap-1.5">
                                <FinanceIcon name="pie-chart" size={14} />
                                <span>Chi tiêu theo danh mục</span>
                              </h4>
                              <button
                                type="button"
                                onClick={() => setActiveTab('EXPENSES')}
                                className="text-xs font-bold text-[#007F53] dark:text-emerald-400 hover:underline cursor-pointer"
                              >
                                Chi tiết
                              </button>
                            </div>

                            {categoryChartData.totalExp === 0 ? (
                              <div className="py-12 text-center text-xs text-[#64748B] dark:text-slate-400">
                                Chưa có khoản chi tiêu nào trong nhóm
                              </div>
                            ) : (
                              <div className="flex flex-col gap-3 pt-3">
                                {/* Phía trên: Biểu đồ tròn Donut SVG */}
                                <div className="flex justify-center items-center py-1">
                                  <div className="relative size-36 grid place-items-center">
                                    <svg width={144} height={144} viewBox="0 0 144 144" className="size-full">
                                      {(() => {
                                        const radius = 54;
                                        const strokeWidth = 14;
                                        const circumference = 2 * Math.PI * radius;
                                        let accumulatedPct = 0;

                                        return categoryChartData.categories.map((cat, idx) => {
                                          const strokeDashoffset = circumference * (1 - cat.percentage / 100);
                                          const rotation = (accumulatedPct / 100) * 360 - 90;
                                          accumulatedPct += cat.percentage;

                                          return (
                                            <circle
                                              key={idx}
                                              cx="72"
                                              cy="72"
                                              r={radius}
                                              stroke={cat.color || '#10b981'}
                                              strokeWidth={strokeWidth}
                                              strokeDasharray={`${circumference} ${circumference}`}
                                              strokeDashoffset={strokeDashoffset}
                                              fill="transparent"
                                              transform={`rotate(${rotation} 72 72)`}
                                              strokeLinecap={categoryChartData.categories.length === 1 ? 'butt' : 'round'}
                                              className="transition-all duration-500"
                                            />
                                          );
                                        });
                                      })()}
                                    </svg>

                                    {/* Tâm biểu đồ tròn: Tổng chi */}
                                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
                                      <span className="text-[10px] font-semibold text-[#64748b] dark:text-slate-400 uppercase tracking-normal">
                                        Tổng chi
                                      </span>
                                      <strong className="text-sm font-semibold text-[#0f172a] dark:text-slate-100 truncate max-w-[105px] block mt-0.5">
                                        {categoryChartData.totalExp.toLocaleString('vi-VN')}
                                      </strong>
                                      <span className="text-[9px] font-bold text-[#94a3b8] dark:text-slate-400">
                                        VNĐ
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {/* Phía dưới: Danh sách tên danh mục */}
                                <div className="flex flex-col gap-1.5 pt-2 border-t border-gray-100 dark:border-slate-800">
                                  {categoryChartData.categories.slice(0, 4).map((cat, idx) => (
                                    <div
                                      key={idx}
                                      className="flex items-center justify-between text-xs py-1 px-2 rounded-lg hover:bg-gray-50 dark:hover:bg-slate-800/60 transition"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span
                                          className="size-2.5 rounded-full shrink-0"
                                          style={{ backgroundColor: cat.color || '#10b981' }}
                                        />
                                        <span className="font-semibold text-gray-800 dark:text-slate-200 truncate" title={cat.name}>
                                          {cat.name}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2.5 shrink-0 pl-2">
                                        <strong className="text-gray-900 dark:text-slate-100 font-bold">
                                          {cat.amount.toLocaleString('vi-VN')} đ
                                        </strong>
                                        <span className="text-[11px] font-bold text-[#007F53] dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded">
                                          {Math.round(cat.percentage)}%
                                        </span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Box 2: Khoản thu chi gần nhất (Chỉ hiển thị 4 giao dịch) */}
                        <div className="rounded-2xl border border-[#E2E8F0] dark:border-slate-800 p-4 bg-white dark:bg-slate-900 flex flex-col gap-3 shadow-2xs">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-[#0F172A] dark:text-slate-100 uppercase tracking-wider m-0 flex items-center gap-1.5">
                              <FinanceIcon name="receipt" size={14} />
                              <span>Khoản thu chi gần đây</span>
                            </h4>
                            <button
                              type="button"
                              onClick={() => setActiveTab('EXPENSES')}
                              className="text-xs font-bold text-[#007F53] dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                              Xem tất cả
                            </button>
                          </div>

                          {recentLedgerItems.length === 0 ? (
                            <p className="text-xs text-[#64748B] dark:text-slate-400 py-6 text-center m-0">
                              Chưa có khoản thu chi nào trong nhóm
                            </p>
                          ) : (
                            <div className="flex flex-col gap-2">
                              {recentLedgerItems.slice(0, 4).map((item) => (
                                <div
                                  key={item.id}
                                  className="flex items-center justify-between p-2.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#F1F5F9] dark:border-slate-700/60"
                                >
                                  <div className={`mr-3 grid size-9 shrink-0 place-items-center rounded-xl border ${item.kind === 'THU' ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800/50' : 'bg-rose-50 text-rose-600 border-rose-200/60 dark:bg-[#201317] dark:text-[#ff758f] dark:border-rose-900/40'}`}>
                                    <FinanceIcon name={item.kind === 'THU' ? 'wallet' : resolveCategoryIconName(item.categoryIcon, 'EXPENSE', item.categoryName)} size={16} />
                                  </div>
                                  <div className="min-w-0 flex-1 pr-2">
                                    <p className="text-xs font-bold text-[#0F172A] dark:text-slate-200 truncate m-0">
                                      {item.title}
                                    </p>
                                    <span className="text-[11px] text-[#64748B] dark:text-slate-400 block mt-1">
                                      {item.kind === 'THU' ? 'Nộp bởi' : item.source === 'GROUP_FUND' ? 'Nguồn: Quỹ chung · Thực hiện bởi' : 'Chi bởi'} {item.actor}
                                    </span>
                                    <span className="mt-0.5 block whitespace-nowrap text-[11px] text-[#64748B] dark:text-slate-400">{formatGroupDateTime(item.date)}</span>
                                  </div>
                                  <strong className={`text-xs font-bold shrink-0 ${item.kind === 'THU' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                    {item.kind === 'THU' ? '+' : '-'}{item.amount.toLocaleString('vi-VN')} đ
                                  </strong>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Box 3 (Nếu là nhóm du lịch/phòng trọ thì hiện thêm công nợ cần thanh toán): */}
                      {selectedGroup.groupType !== 'FAMILY' && selectedGroup.groupType !== 'COUPLE' && balances?.simplifiedDebts && balances.simplifiedDebts.length > 0 && (
                        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/80 p-4 bg-emerald-50/40 dark:bg-emerald-950/20 flex flex-col gap-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-[#007F53] dark:text-emerald-300 uppercase tracking-wider m-0">
                              Bù trừ công nợ cần thanh toán
                            </h4>
                            <button
                              type="button"
                              onClick={() => setActiveTab('BALANCES')}
                              className="text-xs font-bold text-[#007F53] dark:text-emerald-400 hover:underline"
                            >
                              Xem cân đối
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {balances.simplifiedDebts.slice(0, 4).map((debt, idx) => (
                              <div
                                key={idx}
                                className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-100 dark:border-emerald-800/60 shadow-2xs"
                              >
                                <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-xs font-bold text-[#0F172A] dark:text-slate-200 truncate m-0">{memberName(debt.fromUserId, debt.fromUser?.fullName)} → {memberName(debt.toUserId, debt.toUser?.fullName)}</p><span className="text-[10px] text-[#64748B] dark:text-slate-400">Cần bù trừ</span></div><strong className="text-xs font-bold text-[#007F53] dark:text-emerald-400 shrink-0">{debt.amount.toLocaleString('vi-VN')} đ</strong></div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab 2: Trò chuyện (Chat nhóm) */}
                  {activeTab === 'CHAT' && (() => {
                    // Precompute last seen message ID for each member (other than currentUser)
                    const lastSeenMap: Record<string, string> = {};
                    if (currentUser?.id) {
                      members.forEach((m) => {
                        const mId = String(m.userId).toLowerCase();
                        if (mId === String(currentUser.id).toLowerCase()) return;
                        // Find latest message read by this member
                        for (let i = messages.length - 1; i >= 0; i--) {
                          const msg = messages[i];
                          const readList = (msg.readByUserIds || []).map((id) => String(id).toLowerCase());
                          if (readList.includes(mId)) {
                            lastSeenMap[m.userId] = msg.id;
                            break;
                          }
                        }
                      });
                    }

                    return (
                      <div className="flex flex-col rounded-2xl border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B0F19] h-[65vh] lg:h-full lg:flex-1 min-h-0 overflow-hidden relative">
                        {/* Chat messages stream */}
                        <div
                          ref={chatContainerRef}
                          onScroll={handleChatScroll}
                          style={{ overflowAnchor: 'none' }}
                          className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-1 relative group-pane-scroll"
                        >
                          {messages.length === 0 ? (
                            <div className="h-full flex flex-col items-center justify-center text-center text-xs text-[#64748B] dark:text-slate-400">
                              <div className="size-12 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-[#007F53] dark:text-emerald-400 grid place-items-center mb-2">
                                <FinanceIcon name="file-text" size={20} />
                              </div>
                              <p className="font-bold text-sm text-[#0F172A] dark:text-slate-200 m-0">
                                Chưa có tin nhắn nào
                              </p>
                              <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 m-0">
                                Hãy gửi tin nhắn đầu tiên để cùng thảo luận chi tiêu và thanh toán!
                              </p>
                            </div>
                          ) : (
                            messages
                              .filter((msg) => !hiddenMessageIds.includes(msg.id))
                              .map((msg, index, visibleMsgs) => {
                                const isMe = currentUser?.id && msg.senderId === currentUser.id;
                                const isRecalled = msg.isRecalled || msg.content === 'Tin nhắn đã bị thu hồi';
                                const isEdited = !isRecalled && (msg.isEdited || (msg.updatedAt && new Date(msg.updatedAt).getTime() - new Date(msg.createdAt).getTime() > 2000));
                                const isFirstUnread = msg.id === firstUnreadMessageId;
                                const hasAttachments = msg.attachments && msg.attachments.length > 0;
                                const hasImagesOnly = hasAttachments && msg.attachments!.every(a => a.mimeType?.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp)$/i.test(a.fileName || ''));
                                const isImageOnlyMessage = hasImagesOnly && (!msg.content || msg.content === 'Đã gửi một ảnh');
                                const senderName = msg.sender?.fullName || msg.sender?.displayName || (isMe ? 'Bạn' : 'Thành viên');
                                const isBalanceProposal = msg.content?.startsWith('[[BALANCE]]');
                                const ledgerReference = msg.content?.match(/^\[\[LEDGER\|(EXPENSE|FUND_CONTRIBUTION)\|([^\]]+)\]\]/);
                                const messageText = isBalanceProposal ? msg.content.replace('[[BALANCE]]', '') : ledgerReference ? msg.content.replace(ledgerReference[0], '') : msg.content;
                                const timeStr = msg.createdAt
                                  ? new Date(msg.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                                  : '';

                                // Date & time divider calculation (Messenger style)
                                // If first message or diff from previous message >= 10 minutes, show timestamp separator
                                const prevMessage = index > 0 ? visibleMsgs[index - 1] : null;
                                const prevDiffMins = prevMessage
                                  ? (new Date(msg.createdAt).getTime() - new Date(prevMessage.createdAt).getTime()) / 60000
                                  : 999;
                                const showMessengerDivider = !prevMessage || prevDiffMins >= 10;
                                const messengerDividerText = showMessengerDivider && msg.createdAt
                                  ? formatMessengerDateDivider(msg.createdAt)
                                  : '';

                                // Grouping consecutive messages logic (Messenger style)
                                // A group breaks if sender changes, or time gap >= 10 minutes
                                const isFirstInBlock =
                                  !prevMessage ||
                                  prevMessage.senderId !== msg.senderId ||
                                  showMessengerDivider ||
                                  prevDiffMins >= 10;

                                const nextMessage = index < visibleMsgs.length - 1 ? visibleMsgs[index + 1] : null;
                                const nextDiffMins = nextMessage
                                  ? (new Date(nextMessage.createdAt).getTime() - new Date(msg.createdAt).getTime()) / 60000
                                  : 999;
                                const isLastInBlock =
                                  !nextMessage ||
                                  nextMessage.senderId !== msg.senderId ||
                                  nextDiffMins >= 10;

                                // Find members who have seen this message as their latest (exclude sender themselves)
                                const seenByMembers = members.filter(
                                  (m) => String(m.userId).toLowerCase() !== String(msg.senderId).toLowerCase() && lastSeenMap[m.userId] === msg.id
                                );

                                // Find all members who have read this message (for on-click reveal on older messages)
                                const readList = (msg.readByUserIds || []).map((id) => String(id).toLowerCase());
                                const allReadersOfMessage = members.filter(
                                  (m) =>
                                    String(m.userId).toLowerCase() !== String(msg.senderId).toLowerCase() &&
                                    readList.includes(String(m.userId).toLowerCase())
                                );

                                // Find member profile to get avatar
                                const senderMember = members.find((m) => m.userId === msg.senderId);
                                const rawAvatarUrl = isMe
                                  ? currentUser?.avatarUrl
                                  : (senderMember?.user?.avatarUrl || senderMember?.user?.avatarKey || msg.sender?.avatarKey || (msg.sender as any)?.avatarUrl);
                                const resolvedAvatarUrl = rawAvatarUrl ? userApi.getAvatarUrl(rawAvatarUrl) : null;
                                const avatarInitial = (senderName || 'U').charAt(0).toUpperCase();

                                // Corner radius styling like Messenger
                                const roundedClasses = isMe
                                  ? isFirstInBlock && isLastInBlock
                                    ? 'rounded-2xl rounded-tr-sm'
                                    : isFirstInBlock
                                      ? 'rounded-2xl rounded-br-sm rounded-tr-sm'
                                      : isLastInBlock
                                        ? 'rounded-2xl rounded-tr-sm rounded-br-2xl'
                                        : 'rounded-2xl rounded-tr-sm rounded-br-sm'
                                  : isFirstInBlock && isLastInBlock
                                    ? 'rounded-2xl rounded-tl-sm'
                                    : isFirstInBlock
                                      ? 'rounded-2xl rounded-bl-sm rounded-tl-sm'
                                      : isLastInBlock
                                        ? 'rounded-2xl rounded-tl-sm rounded-bl-2xl'
                                        : 'rounded-2xl rounded-tl-sm rounded-bl-sm';

                                return (
                                  <div
                                    key={msg.id}
                                    ref={isFirstUnread ? firstUnreadMessageRef : null}
                                    className={`flex flex-col ${isLastInBlock ? 'mb-2' : 'mb-0.5'}`}
                                  >
                                    {/* Unread Messages Divider (Chỉ hiện ngay trước tin nhắn chưa đọc đầu tiên) */}
                                    {isFirstUnread && (
                                      <div className="flex items-center gap-2 my-2.5 px-2 animate-fadeIn">
                                        <div className="flex-1 h-px bg-red-300 dark:bg-red-800/60" />
                                        <span className="px-2.5 py-0.5 text-[10px] font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/60 rounded-full border border-red-200 dark:border-red-900 shadow-2xs select-none">
                                          Tin nhắn chưa đọc
                                        </span>
                                        <div className="flex-1 h-px bg-red-300 dark:bg-red-800/60" />
                                      </div>
                                    )}
                                    {/* Messenger-style Divider Header (e.g. "08:29 T3", "14:15 Hôm qua", "16:00") */}
                                    {showMessengerDivider && messengerDividerText && (
                                      <div className="flex items-center justify-center my-3">
                                        <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 select-none">
                                          {messengerDividerText}
                                        </span>
                                      </div>
                                    )}

                                    {/* Message Row */}
                                    <div
                                      data-chat-message-id={msg.id}
                                      className={`flex items-end gap-2 max-w-[85%] ${isMe ? 'self-end flex-row-reverse' : 'self-start'
                                        }`}
                                    >
                                      {/* Avatar placeholder / icon: Only show on the LAST message of consecutive group */}
                                      <div className="size-8 shrink-0 flex items-center justify-center self-end mb-1">
                                        {isLastInBlock ? (
                                          <div
                                            className={`size-8 rounded-full overflow-hidden flex items-center justify-center font-bold text-xs shadow-2xs ${isMe
                                              ? 'bg-[#007F53] text-white'
                                              : 'bg-emerald-100 dark:bg-slate-700 text-[#007F53] dark:text-emerald-300 border border-emerald-200 dark:border-slate-700'
                                              }`}
                                            title={senderName}
                                          >
                                            {resolvedAvatarUrl ? (
                                              <img
                                                src={resolvedAvatarUrl}
                                                alt={senderName}
                                                className="size-full object-cover"
                                                onError={(e) => {
                                                  (e.target as HTMLElement).style.display = 'none';
                                                }}
                                              />
                                            ) : (
                                              avatarInitial
                                            )}
                                          </div>
                                        ) : null}
                                      </div>

                                      {/* Bubble & Click to see time */}
                                      <div className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} max-w-full relative group/msg`}>
                                        {/* Sender name on FIRST message of the group block */}
                                        {isFirstInBlock && (
                                          <span className="text-[10px] font-bold text-[#446253] dark:text-emerald-300 mb-1 px-1">
                                            {senderName}
                                          </span>
                                        )}

                                        {/* Message Row with 3-dot trigger button */}
                                        <div className={`flex items-center gap-1.5 max-w-full ${isMe ? 'flex-row-reverse' : 'flex-row'}`}>
                                          <div
                                            onClick={() => setSelectedMessageTimeId(prev => prev === msg.id ? null : msg.id)}
                                            className={`group-chat-bubble ${isMe ? 'group-chat-bubble-me' : 'group-chat-bubble-other'} cursor-pointer text-xs leading-relaxed break-words shadow-2xs select-text transition hover:opacity-95 ${isImageOnlyMessage
                                              ? 'p-0 bg-transparent border-0 shadow-none'
                                              : `px-3.5 py-2 ${roundedClasses} ${isRecalled
                                                ? 'bg-gray-100 dark:bg-slate-800 text-gray-400 dark:text-slate-500 italic border border-dashed border-gray-300 dark:border-slate-700'
                                                : isMe
                                                  ? 'bg-[#007F53] text-white dark:bg-[#065f46] dark:text-white'
                                                  : 'bg-white dark:bg-[#1F2937] text-[#0F172A] dark:text-[#f1f5f9] border border-[#e6eee8] dark:border-[#1E293B]'
                                              }`
                                              }`}
                                            title="Bấm để xem thời gian gửi"
                                          >
                                            {/* Edited indicator (small label at top of message) */}
                                            {isEdited && !isRecalled && (
                                              <div className={`text-[9px] mb-0.5 font-semibold ${isMe ? 'text-emerald-200 dark:text-emerald-200' : 'text-gray-400 dark:text-slate-300'}`}>
                                                Đã sửa
                                              </div>
                                            )}

                                            {/* Recalled Message */}
                                            {isRecalled ? (
                                              <div className="flex items-center gap-1.5 py-0.5">
                                                <FinanceIcon name="alert-circle" size={13} />
                                                <span>Tin nhắn đã bị thu hồi</span>
                                              </div>
                                            ) : (
                                              <>
                                                {/* Attachment Display */}
                                                {msg.attachments && msg.attachments.length > 0 && (
                                                  <div className={`flex flex-col gap-2 ${msg.content && msg.content !== 'Đã gửi một ảnh' ? 'mb-2' : ''}`}>
                                                    {msg.attachments.map((att, attIdx) => {
                                                      const fileUrl = att.fileKey ? userApi.getAvatarUrl(att.fileKey) : '';
                                                      const isImg = att.mimeType?.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp)$/i.test(att.fileName || '');

                                                      if (isImg) {
                                                        return (
                                                          <div
                                                            key={att.id || attIdx}
                                                            className={`block overflow-hidden ${roundedClasses} border border-black/10 max-w-[260px] shadow-xs cursor-pointer hover:opacity-95 transition`}
                                                            onClick={async (e) => {
                                                              e.stopPropagation();
                                                              const key = await getUsableChatAttachmentUrl(msg.groupId, msg.id, att);
                                                              if (key && mediaRoomRef.current === msg.groupId) {
                                                                setLightboxImageUrl(userApi.getAvatarUrl(key));
                                                              }
                                                            }}
                                                            title="Bấm để phóng to ảnh"
                                                          >
                                                            <LazyMediaImage
                                                              src={(att.id && sentImagePreviews.current.get(att.id))
                                                                || (att.thumbnailKey ? userApi.getAvatarUrl(att.thumbnailKey) : fileUrl)}
                                                              fallbackSrc={fileUrl || undefined}
                                                              alt={att.fileName || 'Attached Image'}
                                                              width={att.width}
                                                              height={att.height}
                                                              placeholderStyle={{
                                                                width: Math.min(att.width || 260, 260),
                                                                aspectRatio: att.width && att.height ? att.width / att.height : 4 / 3,
                                                              }}
                                                              className="w-full max-h-64 object-cover"
                                                            />
                                                          </div>
                                                        );
                                                      }

                                                      return (
                                                        <div
                                                          key={attIdx}
                                                          className={`flex items-center justify-between gap-2 p-2 rounded-xl text-xs font-semibold ${isMe ? 'bg-white/15 text-white' : 'bg-gray-100 dark:bg-[#1F2937] text-gray-800 dark:text-slate-100'
                                                            }`}
                                                        >
                                                          <a
                                                            href={fileUrl}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            onClick={(e) => e.stopPropagation()}
                                                            className="flex items-center gap-2 min-w-0 hover:underline"
                                                          >
                                                            <FinanceIcon name="paperclip" size={14} />
                                                            <span className="truncate max-w-[150px]">{att.fileName || 'Tệp đính kèm'}</span>
                                                          </a>
                                                          <button
                                                            type="button"
                                                            onClick={(e) => handleDownloadFile(e, fileUrl, att.fileName || 'download')}
                                                            className={`p-1.5 rounded-lg transition ${isMe ? 'hover:bg-white/20 text-white' : 'hover:bg-gray-200 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200'
                                                              }`}
                                                            title="Tải tệp xuống"
                                                          >
                                                            <FinanceIcon name="arrow" size={13} />
                                                          </button>
                                                        </div>
                                                      );
                                                    })}
                                                  </div>
                                                )}
                                                {/* Only show content if it's not the auto image caption */}
                                                {messageText && messageText !== 'Đã gửi một ảnh' && (
                                                  <><p className="m-0 leading-relaxed whitespace-pre-wrap">{messageText}</p>{isBalanceProposal && <button type="button" onClick={() => setActiveTab('BALANCES')} className={`mt-2 h-7 rounded-lg px-2 text-[10px] font-bold ${isMe ? 'bg-white/20 text-white' : 'border border-emerald-200 dark:border-emerald-500/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'}`}>Xem cân đối</button>}{ledgerReference && <button type="button" onClick={() => setActiveTab('EXPENSES')} className={`mt-2 h-7 rounded-lg px-2 text-[10px] font-bold ${isMe ? 'bg-white/20 text-white' : 'border border-emerald-200 dark:border-emerald-500/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'}`}>Xem giao dịch</button>}</>
                                                )}
                                              </>
                                            )}
                                          </div>

                                          {/* Reactions & 3-dots Menu trigger (Messenger-style: appears on hover or when open) */}
                                          {!isRecalled && (
                                            <div className="flex items-center gap-0.5">
                                              {/* 3-dots Menu trigger (vertical 3-dots: more-vertical) */}
                                              <div className="relative">
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setActiveMenuMessageId((prev) => (prev === msg.id ? null : msg.id));
                                                    setActiveReactionMessageId(null);
                                                  }}
                                                  className={`size-7 rounded-full grid place-items-center transition text-gray-400 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-200/70 dark:hover:bg-slate-700/60 ${activeMenuMessageId === msg.id || selectedMessageTimeId === msg.id
                                                    ? 'opacity-100 bg-gray-200 dark:bg-slate-700 text-gray-700'
                                                    : 'opacity-0 sm:group-hover/msg:opacity-100 max-sm:opacity-40 max-sm:hover:opacity-100'
                                                    }`}
                                                  title="Tùy chọn tin nhắn"
                                                >
                                                  <FinanceIcon name="more-vertical" size={15} />
                                                </button>

                                                {/* Popover Actions Menu - No icons as requested */}
                                                {activeMenuMessageId === msg.id && (
                                                  <div
                                                    className={`absolute bottom-full mb-1 z-30 min-w-[145px] p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl flex flex-col gap-0.5 text-xs animate-fadeIn ${isMe ? 'right-0' : 'left-0'
                                                      }`}
                                                    onClick={(e) => e.stopPropagation()}
                                                  >
                                                    {/* Edit Message */}
                                                    {isMe && (!msg.attachments || msg.attachments.length === 0) && (
                                                      <button
                                                        type="button"
                                                        onClick={() => {
                                                          setEditingMessage({ id: msg.id, text: msg.content });
                                                          setActiveMenuMessageId(null);
                                                        }}
                                                        className="w-full px-3 py-2 text-left rounded-lg hover:bg-gray-100 dark:hover:bg-slate-700/70 text-gray-700 dark:text-slate-200 font-medium transition"
                                                      >
                                                        Chỉnh sửa
                                                      </button>
                                                    )}

                                                    {/* Recall */}
                                                    {isMe && (
                                                      <button
                                                        type="button"
                                                        onClick={() => handleRecallMessage(msg.id)}
                                                        className="w-full px-3 py-2 text-left rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 font-medium transition"
                                                      >
                                                        Thu hồi với mọi người
                                                      </button>
                                                    )}

                                                    {/* Delete for me */}
                                                    <button
                                                      type="button"
                                                      onClick={() => handleHideMessageForMe(msg.id)}
                                                      className="w-full px-3 py-2 text-left rounded-lg hover:bg-gray-100 dark:hover:bg-slate-700/70 text-gray-700 dark:text-slate-200 font-medium transition"
                                                    >
                                                      Xóa ở phía tôi
                                                    </button>
                                                  </div>
                                                )}
                                              </div>

                                              {/* Emoji Reaction trigger button (circle outline smiley) */}
                                              <div className="relative">
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setActiveReactionMessageId((prev) => (prev === msg.id ? null : msg.id));
                                                    setActiveMenuMessageId(null);
                                                  }}
                                                  className={`size-7 rounded-full grid place-items-center transition text-gray-400 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-200/70 dark:hover:bg-slate-700/60 ${activeReactionMessageId === msg.id || selectedMessageTimeId === msg.id
                                                    ? 'opacity-100 bg-gray-200 dark:bg-slate-700 text-gray-700'
                                                    : 'opacity-0 sm:group-hover/msg:opacity-100 max-sm:opacity-40 max-sm:hover:opacity-100'
                                                    }`}
                                                  title="Bày tỏ cảm xúc"
                                                >
                                                  <FinanceIcon name="smile" size={15} />
                                                </button>

                                                {/* Emoji Reaction Selector Bar (exact 6 emojis in order: Heart, Laugh, Surprised, Sad, Angry, Thumbs-up) */}
                                                {activeReactionMessageId === msg.id && (
                                                  <div
                                                    className={`absolute bottom-full mb-1.5 z-40 px-2 py-1.5 rounded-full bg-[#1e1e1e] border border-gray-700/70 shadow-2xl flex items-center gap-1.5 text-lg animate-fadeIn ${isMe ? 'right-0' : 'left-0'
                                                      }`}
                                                    onClick={(e) => e.stopPropagation()}
                                                  >
                                                    {['❤️', '😆', '😮', '😢', '😡', '👍'].map((emoji) => (
                                                      <button
                                                        key={emoji}
                                                        type="button"
                                                        onClick={() => handleToggleReaction(msg.id, emoji)}
                                                        className="size-8 rounded-full hover:scale-130 hover:bg-white/10 transition transform flex items-center justify-center cursor-pointer"
                                                      >
                                                        {emoji}
                                                      </button>
                                                    ))}
                                                  </div>
                                                )}
                                              </div>
                                            </div>
                                          )}
                                        </div>

                                        {/* Reactions badge beneath the message bubble (Messenger-style) */}
                                        {msg.reactions && msg.reactions.length > 0 && !isRecalled && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setViewingReactionModalMessage(msg);
                                            }}
                                            className={`flex items-center gap-0.5 -mt-2 px-1.5 py-0.5 rounded-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 shadow-xs text-[11px] z-10 cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-700 transition ${isMe ? 'mr-1 self-end' : 'ml-1 self-start'
                                              }`}
                                            title="Bấm để xem ai đã thả cảm xúc"
                                          >
                                            <div className="flex items-center -space-x-1">
                                              {Array.from(new Set(msg.reactions.map((r) => r.reaction))).map((emoji) => (
                                                <span key={emoji} className="inline-block leading-none">{emoji}</span>
                                              ))}
                                            </div>
                                            <span className="text-[10px] text-gray-500 dark:text-slate-400 font-semibold ml-0.5">
                                              {msg.reactions.length}
                                            </span>
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {/* Timestamp & Clicked details: Avatar đã xem trước giờ, tách khỏi hàng [avatar + bubble] */}
                                    {selectedMessageTimeId === msg.id && (
                                      <div className={`flex items-center gap-1.5 mt-1 animate-fadeIn ${isMe ? 'self-end pr-10' : 'self-start pl-10'}`}>
                                        {seenByMembers.length === 0 && allReadersOfMessage.length > 0 && (
                                          <div className="flex items-center -space-x-1" title="Những người đã xem tin nhắn này">
                                            {allReadersOfMessage.map((sm) => {
                                              const smName = sm.user?.fullName || sm.nickname || sm.user?.email || 'Thành viên';
                                              const rawUrl = sm.userId === currentUser?.id ? currentUser?.avatarUrl : (sm.user?.avatarUrl || sm.user?.avatarKey);
                                              const smAvatar = rawUrl ? userApi.getAvatarUrl(rawUrl) : null;
                                              return (
                                                <div
                                                  key={sm.userId}
                                                  className="size-3.5 rounded-full border border-white dark:border-slate-900 overflow-hidden bg-emerald-100 dark:bg-slate-700 text-[#007F53] dark:text-emerald-300 text-[7px] font-bold flex items-center justify-center shadow-xs"
                                                  title={`${smName} đã xem`}
                                                >
                                                  {smAvatar ? (
                                                    <img
                                                      src={smAvatar}
                                                      alt={smName}
                                                      className="size-full object-cover"
                                                      onError={(e) => {
                                                        (e.target as HTMLElement).style.display = 'none';
                                                      }}
                                                    />
                                                  ) : (
                                                    smName.charAt(0).toUpperCase()
                                                  )}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        )}
                                        <span className="text-[9px] text-[#8fa397] dark:text-slate-500">
                                          {timeStr}
                                        </span>
                                      </div>
                                    )}

                                    {/* Default Seen status / Read receipts: Placed below the [avatar + bubble] row so sender avatar never drops down */}
                                    {seenByMembers.length > 0 && (
                                      <div className={`flex items-center -space-x-1.5 mt-0.5 ${isMe ? 'self-end pr-10' : 'self-start pl-10'}`}>
                                        {seenByMembers.map((sm) => {
                                          const smName = sm.user?.fullName || sm.nickname || sm.user?.email || 'Thành viên';
                                          const rawUrl = sm.userId === currentUser?.id ? currentUser?.avatarUrl : (sm.user?.avatarUrl || sm.user?.avatarKey);
                                          const smAvatar = rawUrl ? userApi.getAvatarUrl(rawUrl) : null;
                                          return (
                                            <div
                                              key={sm.userId}
                                              className="size-3.5 rounded-full border border-white dark:border-slate-900 overflow-hidden bg-emerald-100 dark:bg-slate-700 text-[#007F53] dark:text-emerald-300 text-[7px] font-bold flex items-center justify-center shadow-xs"
                                              title={`${smName} đã xem`}
                                            >
                                              {smAvatar ? (
                                                <img
                                                  src={smAvatar}
                                                  alt={smName}
                                                  className="size-full object-cover"
                                                  onError={(e) => {
                                                    (e.target as HTMLElement).style.display = 'none';
                                                  }}
                                                />
                                              ) : (
                                                smName.charAt(0).toUpperCase()
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })
                          )}
                          <div ref={messagesEndRef} />
                        </div>

                        {/* Floating Scroll to Bottom Button */}
                        {showScrollBottomBtn && (
                          <button
                            type="button"
                            onClick={scrollToBottom}
                            className="absolute right-4 bottom-20 z-20 size-9 rounded-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 shadow-lg text-[#007F53] dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-slate-700 transition flex items-center justify-center animate-bounce group"
                            title="Cuộn xuống tin nhắn mới nhất"
                          >
                            <FinanceIcon name="chevron-down" size={16} className="transition group-hover:translate-y-0.5" />
                          </button>
                        )}

                        {/* Typing indicator (Ai đó đang soạn tin nhắn...) */}
                        {typingMemberNames.length > 0 && (
                          <div className="px-4 py-1.5 flex items-center gap-2 text-xs text-[#64748B] dark:text-slate-400 animate-fadeIn">
                            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-800">
                              <span className="size-1.5 rounded-full bg-emerald-500 animate-bounce" style={{ animationDelay: '0ms' }} />
                              <span className="size-1.5 rounded-full bg-emerald-500 animate-bounce" style={{ animationDelay: '150ms' }} />
                              <span className="size-1.5 rounded-full bg-emerald-500 animate-bounce" style={{ animationDelay: '300ms' }} />
                              <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 ml-1">
                                {typingMemberNames.length === 1
                                  ? `${typingMemberNames[0]} đang soạn tin nhắn...`
                                  : `${typingMemberNames.join(', ')} đang soạn tin nhắn...`}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Hidden File / Image inputs */}
                        <input
                          type="file"
                          ref={imageInputRef}
                          accept="image/*"
                          className="hidden"
                          onChange={handleFileSelect}
                        />
                        <input
                          type="file"
                          ref={fileInputRef}
                          className="hidden"
                          onChange={handleFileSelect}
                        />

                        {/* Edit Message Banner */}
                        {editingMessage && (
                          <div className="mx-3 mb-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center justify-between gap-3 animate-fadeIn">
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="size-7 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300 grid place-items-center shrink-0">
                                <FinanceIcon name="edit" size={14} />
                              </div>
                              <div className="min-w-0">
                                <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 m-0">Đang chỉnh sửa tin nhắn</p>
                                <p className="text-xs text-gray-600 dark:text-slate-400 truncate m-0">
                                  Nhập nội dung mới vào ô bên dưới rồi nhấn Lưu
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={handleSaveEditMessage}
                                className="px-2.5 py-1 rounded-lg bg-[#007F53] hover:bg-[#004D3B] text-white text-xs font-semibold shadow-xs transition"
                              >
                                Lưu
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingMessage(null)}
                                className="size-7 rounded-lg hover:bg-amber-200/60 text-amber-800 dark:text-amber-300 grid place-items-center transition"
                                title="Hủy chỉnh sửa"
                              >
                                <FinanceIcon name="close" size={14} />
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Attachment Preview Banner */}
                        {selectedAttachment && (
                          <div className="mx-3 mb-2 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {attachmentPreviewUrl ? (
                                <img
                                  src={attachmentPreviewUrl}
                                  alt="Preview"
                                  className="size-10 rounded-lg object-cover border border-emerald-300 dark:border-emerald-700"
                                />
                              ) : (
                                <div className="size-10 rounded-lg bg-emerald-100 text-[#007F53] grid place-items-center">
                                  <FinanceIcon name="paperclip" size={18} />
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#0F172A] dark:text-slate-100 truncate m-0">
                                  {selectedAttachment.name}
                                </p>
                                <span className="text-[10px] text-[#64748B] dark:text-slate-400">
                                  {(selectedAttachment.size / 1024).toFixed(1)} KB
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={handleClearAttachment}
                              className="size-7 rounded-lg hover:bg-emerald-200/60 text-emerald-800 dark:text-emerald-300 grid place-items-center transition"
                              title="Xóa tệp đính kèm"
                            >
                              <FinanceIcon name="close" size={14} />
                            </button>
                          </div>
                        )}

                        {/* Chat input form */}
                        <form
                          onSubmit={handleSendMessage}
                          className="relative p-2 sm:p-3 border-t border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-900 rounded-b-2xl flex items-center gap-1.5 sm:gap-2"
                        >
                          {/* Emoji Picker Popup */}
                          {showEmojiPicker && (
                            <div className="absolute bottom-14 left-2 sm:left-3 z-30 p-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl max-w-[280px]">
                              <div className="text-[10px] font-bold text-gray-500 mb-1.5 px-1">Biểu cảm nhanh</div>
                              <div className="grid grid-cols-6 gap-1.5 text-lg">
                                {['👍', '❤️', '😂', '😮', '😢', '😡', '👏', '🎉', '🔥', '✨', '💸', '💰', '🍔', '☕', '👶', '🙏', '💯', '👌'].map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => {
                                      setNewMessageText((prev) => prev + emoji);
                                      setShowEmojiPicker(false);
                                    }}
                                    className="size-8 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-700 flex items-center justify-center transition text-base"
                                  >
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Action buttons (Compact on mobile) */}
                          <div className="flex items-center gap-1 shrink-0">
                            {/* Attach Image Button */}
                            <button
                              type="button"
                              onClick={() => imageInputRef.current?.click()}
                              title="Gửi hình ảnh"
                              className="size-8 sm:size-10 rounded-lg sm:rounded-xl border border-gray-200 dark:border-slate-700 hover:border-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-800 text-gray-500 hover:text-[#007F53] dark:text-slate-400 grid place-items-center transition shrink-0"
                            >
                              <FinanceIcon name="image" size={15} />
                            </button>

                            {/* Attach Document / File Button (Hidden on very small mobile to give space to input) */}
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              title="Đính kèm tệp"
                              className="hidden sm:grid size-10 rounded-xl border border-gray-200 dark:border-slate-700 hover:border-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-800 text-gray-500 hover:text-[#007F53] dark:text-slate-400 place-items-center transition shrink-0"
                            >
                              <FinanceIcon name="paperclip" size={17} />
                            </button>

                            {/* Emoji Button */}
                            <button
                              type="button"
                              onClick={() => setShowEmojiPicker((prev) => !prev)}
                              title="Chèn biểu tượng cảm xúc"
                              className={`size-8 sm:size-10 rounded-lg sm:rounded-xl border transition grid place-items-center shrink-0 text-sm sm:text-base ${showEmojiPicker
                                ? 'border-emerald-500 bg-emerald-50 text-[#007F53]'
                                : 'border-gray-200 dark:border-slate-700 hover:border-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-800 text-gray-500 hover:text-[#007F53]'
                                }`}
                            >
                              😊
                            </button>
                          </div>

                          <textarea
                            rows={1}
                            value={editingMessage ? editingMessage.text : newMessageText}
                            placeholder={editingMessage ? 'Nhập nội dung mới...' : (selectedAttachment ? 'Lời nhắn kèm theo...' : 'Nhập tin nhắn... (Enter để gửi)')}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (editingMessage) {
                                setEditingMessage({ ...editingMessage, text: val });
                              } else {
                                setNewMessageText(val);

                                // Auto adjust height according to content length
                                e.target.style.height = 'auto';
                                e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;


                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                if (editingMessage) {
                                  handleSaveEditMessage();
                                } else if (newMessageText.trim() || selectedAttachment) {
                                  handleSendMessage(e);
                                }
                                (e.target as HTMLTextAreaElement).style.height = 'auto';
                              }
                            }}
                            className="flex-1 min-w-0 min-h-[36px] sm:min-h-[40px] max-h-[120px] py-2 px-2.5 sm:px-3.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-xs text-[#0F172A] dark:text-slate-100 placeholder:text-gray-400 focus:outline-none focus:border-[#007F53] resize-none leading-relaxed transition-all"
                          />
                          <button
                            type="submit"
                            disabled={isSendingMessage || (!newMessageText.trim() && !selectedAttachment)}
                            className="h-9 sm:h-10 px-3 sm:px-4 rounded-xl bg-[#007F53] hover:bg-[#004D3B] disabled:opacity-50 text-xs font-bold text-white transition flex items-center justify-center gap-1 shadow-2xs shrink-0"
                          >
                            <FinanceIcon name="arrow" size={14} />
                            <span className="hidden sm:inline">{isUploadingAttachment ? 'Đang tải...' : 'Gửi'}</span>
                          </button>
                        </form>
                      </div>
                    );
                  })()}

                  {/* Tab 1: Chi tiêu chung chuẩn thiết kế như bản App */}
                  {activeTab === 'EXPENSES' && (() => {
                    const isAllMonths = selectedMonth === 'ALL';
                    let currentYear = new Date().getFullYear();
                    let currentMonth = new Date().getMonth() + 1;
                    if (!isAllMonths) {
                      const [yStr, mStr] = selectedMonth.split('-');
                      currentYear = parseInt(yStr, 10);
                      currentMonth = parseInt(mStr, 10);
                    }

                    // 1. Lọc nộp quỹ
                    const monthContributions = fundContributions.filter((c) => {
                      if (c.status && c.status !== 'CONFIRMED') return false;
                      if (!c.contributedAt) return false;
                      if (isAllMonths) return true;
                      const d = new Date(c.contributedAt);
                      return d.getFullYear() === currentYear && (d.getMonth() + 1) === currentMonth;
                    });

                    // 2. Lọc chi tiêu
                    const monthExpenses = expenses.filter((exp) => {
                      if (isAllMonths) return true;
                      if (!exp.expenseDate) return true;
                      const d = new Date(exp.expenseDate);
                      return d.getFullYear() === currentYear && (d.getMonth() + 1) === currentMonth;
                    });

                    // Tổng thu, chi
                    const calculatedIncome = monthContributions.reduce((sum, c) => sum + (c.amount || 0), 0);
                    const calculatedExpense = monthExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);
                    const totalIncome = isAllMonths ? calculatedIncome : (monthlyStats?.totalIncome ?? calculatedIncome);
                    const totalExpense = isAllMonths ? calculatedExpense : (monthlyStats?.totalExpense ?? calculatedExpense);

                    // Danh sách thống nhất
                    type WebUnifiedTx = {
                      id: string;
                      type: 'INCOME' | 'EXPENSE';
                      title: string;
                      subtitle: string;
                      amount: number;
                      dateStr: string;
                      timeStr: string;
                      rawDate: Date;
                      categoryName?: string;
                      categoryIcon?: string;
                      commentCount: number;
                      originalExpense?: GroupExpenseResponse;
                      originalContribution?: GroupFundContributionResponse;
                    };

                    const parseTxDate = (dateVal?: string, timeVal?: string) => {
                      if (timeVal) {
                        const dt = new Date(timeVal);
                        if (!isNaN(dt.getTime())) {
                          const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
                          return {
                            rawDate: dt,
                            dateStr: `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()}`,
                            timeStr: `${pad(dt.getHours())}:${pad(dt.getMinutes())}`,
                          };
                        }
                      }
                      if (dateVal) {
                        const parts = dateVal.split('-');
                        if (parts.length === 3) {
                          const y = parseInt(parts[0], 10);
                          const m = parseInt(parts[1], 10) - 1;
                          const d = parseInt(parts[2], 10);
                          const local = new Date(y, m, d, 12, 0, 0);
                          const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
                          return {
                            rawDate: local,
                            dateStr: `${pad(d)}/${pad(m + 1)}/${y}`,
                            timeStr: 'Hôm nay',
                          };
                        }
                      }
                      const now = new Date();
                      const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
                      return {
                        rawDate: now,
                        dateStr: `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`,
                        timeStr: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
                      };
                    };

                    const unifiedList: WebUnifiedTx[] = [
                      ...monthContributions.map((c) => {
                        const { rawDate, dateStr, timeStr } = parseTxDate(c.contributedAt, c.createdAt);
                        return {
                          id: `fund-${c.id}`,
                          type: 'INCOME' as const,
                          title: c.note || 'Nộp quỹ chung',
                          subtitle: `Bởi ${memberName(c.contributorUserId, c.contributorName)}`,
                          amount: c.amount || 0,
                          dateStr,
                          timeStr,
                          rawDate,
                          categoryName: 'Đóng quỹ',
                          categoryIcon: 'wallet',
                          commentCount: (commentsByTarget[c.id] || []).length,
                          originalContribution: c,
                        };
                      }),
                      ...monthExpenses.map((e) => {
                        const { rawDate, dateStr, timeStr } = parseTxDate(e.expenseDate, e.createdAt);
                        return {
                          id: e.id,
                          type: 'EXPENSE' as const,
                          title: e.description === 'Khoản chi nhóm' ? (e.category?.name || e.description) : e.description,
                          subtitle: `Bởi ${memberName(e.paidByUserId, e.payer?.fullName)}`,
                          amount: e.amount || 0,
                          dateStr,
                          timeStr,
                          rawDate,
                          categoryName: e.category?.name || 'Chi tiêu',
                          categoryIcon: e.category?.icon,
                          commentCount: (commentsByTarget[e.id] || []).length,
                          originalExpense: e,
                        };
                      }),
                    ];

                    unifiedList.sort((a, b) => b.rawDate.getTime() - a.rawDate.getTime());

                    const todayStr = new Date().toISOString().split('T')[0];
                    const yesterday = new Date();
                    yesterday.setDate(yesterday.getDate() - 1);
                    const yesterdayStr = yesterday.toISOString().split('T')[0];

                    const displayedList = unifiedList.filter((tx) => {
                      if (txTypeFilter === 'INCOME') return tx.type === 'INCOME';
                      if (txTypeFilter === 'EXPENSE') return tx.type === 'EXPENSE';
                      return true;
                    });

                    // Phân trang: Mỗi trang chỉ hiển thị 5 giao dịch
                    const PAGE_SIZE = 5;
                    const totalPages = Math.max(1, Math.ceil(displayedList.length / PAGE_SIZE));
                    const safePage = Math.min(Math.max(1, txCurrentPage), totalPages);
                    const startIndex = (safePage - 1) * PAGE_SIZE;
                    const paginatedList = displayedList.slice(startIndex, startIndex + PAGE_SIZE);

                    const groupedByDate: Record<string, WebUnifiedTx[]> = {};
                    displayedList.forEach((tx) => {
                      let label = tx.dateStr;
                      if (tx.dateStr === todayStr) label = 'Hôm nay';
                      else if (tx.dateStr === yesterdayStr) label = 'Hôm qua';
                      else {
                        const [y, m, d] = tx.dateStr.split('-');
                        label = `${d}/${m}/${y}`;
                      }
                      if (!groupedByDate[label]) groupedByDate[label] = [];
                      groupedByDate[label].push(tx);
                    });

                    return (
                      <div className="flex flex-col gap-4">
                        {/* 1. HAI THẺ TỔNG HỢP: TỔNG THU & TỔNG CHI ĐƯỢC ĐƯA LÊN TRÊN */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {/* Tổng thu */}
                          <div className="flex items-center gap-3.5 rounded-2xl border border-emerald-100 dark:border-emerald-900/40 bg-[#E6F4EA]/70 dark:bg-emerald-950/40 p-3.5 shadow-2xs">
                            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-white dark:bg-emerald-900/70 text-[#137333] dark:text-emerald-300 shadow-2xs">
                              <FinanceIcon name="income" size={18} />
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold text-[#137333]/80 dark:text-emerald-300/80 m-0">Tổng thu</p>
                              <strong className="text-base font-bold text-[#137333] dark:text-emerald-400">
                                +{totalIncome.toLocaleString('vi-VN')} đ
                              </strong>
                            </div>
                          </div>

                          {/* Tổng chi */}
                          <div className="flex items-center gap-3.5 rounded-2xl border border-rose-100 dark:border-rose-900/40 bg-[#FCE8E6]/70 dark:bg-rose-950/40 p-3.5 shadow-2xs">
                            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-white dark:bg-rose-900/70 text-[#C5221F] dark:text-rose-300 shadow-2xs">
                              <FinanceIcon name="expense" size={18} />
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold text-[#C5221F]/80 dark:text-rose-300/80 m-0">Tổng chi</p>
                              <strong className="text-base font-bold text-[#C5221F] dark:text-rose-400">
                                -{totalExpense.toLocaleString('vi-VN')} đ
                              </strong>
                            </div>
                          </div>
                        </div>

                        {/* 2. THANH CHỌN BỘ LỌC (TẤT CẢ | THU | CHI) & CHỌN THÁNG (ĐƯA XUỐNG DƯỚI 2 THẺ SỐ) */}
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          {/* Segmented Filter */}
                          <div className="inline-flex rounded-xl bg-gray-100 dark:bg-slate-800 p-1 border border-gray-200/70 dark:border-slate-700">
                            <button
                              type="button"
                              onClick={() => {
                                setTxTypeFilter('ALL');
                                setTxCurrentPage(1);
                              }}
                              className={`px-4 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${txTypeFilter === 'ALL'
                                ? 'bg-white dark:bg-slate-700 text-[#007F53] dark:text-emerald-400 shadow-2xs'
                                : 'text-gray-500 hover:text-gray-800 dark:text-slate-400'
                                }`}
                            >
                              Tất cả
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTxTypeFilter('INCOME');
                                setTxCurrentPage(1);
                              }}
                              className={`px-4 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${txTypeFilter === 'INCOME'
                                ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-2xs'
                                : 'text-gray-500 hover:text-gray-800 dark:text-slate-400'
                                }`}
                            >
                              Thu quỹ
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTxTypeFilter('EXPENSE');
                                setTxCurrentPage(1);
                              }}
                              className={`px-4 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${txTypeFilter === 'EXPENSE'
                                ? 'bg-white dark:bg-slate-700 text-rose-600 dark:text-rose-400 shadow-2xs'
                                : 'text-gray-500 hover:text-gray-800 dark:text-slate-400'
                                }`}
                            >
                              Khoản chi
                            </button>
                          </div>

                          {/* Bộ chọn tháng dropdown chuẩn như bản App */}
                          <div className="relative">
                            <select
                              value={selectedMonth}
                              onChange={(e) => {
                                setSelectedMonth(e.target.value);
                                setTxCurrentPage(1);
                              }}
                              className="h-9 px-3.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-[#0F172A] dark:text-slate-200 shadow-2xs outline-none focus:border-[#007F53] cursor-pointer"
                            >
                              {availableMonths.map((m) => (
                                <option key={m.key} value={m.key}>
                                  {m.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* 3. BẢNG LỊCH SỬ GIAO DỊCH (MỖI TRANG 5 GIAO DỊCH, KHÔNG BỊ DÀI QUÁ) */}
                        {displayedList.length === 0 ? (
                          <div className="flex flex-col items-center justify-center p-12 text-center rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-[#d8e3dc] dark:border-slate-800">
                            <div className="grid size-14 place-items-center rounded-2xl bg-[#E6F4EA] text-[#007F53] dark:bg-emerald-950 dark:text-emerald-400">
                              <FinanceIcon name="receipt" size={28} />
                            </div>
                            <h3 className="mt-4 text-base font-bold text-[#0F172A] dark:text-slate-100">
                              Không có giao dịch nào trong {selectedMonthLabel}
                            </h3>
                            <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400 max-w-sm">
                              Chưa có khoản thu quỹ hay chi tiêu nhóm nào phù hợp với bộ lọc hiện tại.
                            </p>
                          </div>
                        ) : (
                          <div className="overflow-hidden rounded-2xl border border-[#e2e8f0] dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm w-full">
                            <div className="overflow-x-auto w-full">
                              <table className="w-full min-w-[680px] table-fixed text-left">
                                <thead className="bg-[#f8fafc] dark:bg-slate-800/80 text-[11px] font-bold tracking-wider text-[#64748b] dark:text-slate-400 border-b border-[#e2e8f0] dark:border-slate-800">
                                  <tr>
                                    <th className="w-[26%] px-3 py-3">GIAO DỊCH &amp; HẠNG MỤC</th>
                                    <th className="w-[19%] px-2.5 py-2.5 leading-snug">
                                      <div>NGƯỜI THỰC HIỆN</div>
                                      <div className="text-[10px] font-semibold text-gray-400 dark:text-slate-500">NGUỒN TIỀN</div>
                                    </th>
                                    <th className="w-[13%] px-2 py-3">THỜI GIAN</th>
                                    <th className="w-[14%] px-2 py-3 text-center">PHÂN LOẠI</th>
                                    <th className="w-[16%] px-2.5 py-3 text-right">SỐ TIỀN</th>
                                    <th className="w-[12%] px-2 py-3 text-center whitespace-nowrap">THẢO LUẬN</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#f1f5f9] dark:divide-slate-800/70 text-xs">
                                  {paginatedList.map((tx) => {
                                    const isIncome = tx.type === 'INCOME';
                                    const iconBg = isIncome ? '#dcfce7' : '#fee2e2';
                                    const iconColor = isIncome ? '#15803d' : '#dc2626';

                                    return (
                                      <tr
                                        key={tx.id}
                                        onClick={() => {
                                          if (tx.type === 'EXPENSE' && tx.originalExpense) {
                                            setViewingExpense(tx.originalExpense);
                                          } else if (tx.originalContribution) {
                                            setViewingContribution(tx.originalContribution);
                                          }
                                        }}
                                        className="transition-colors hover:bg-[#f6faf7] dark:hover:bg-slate-800/60 cursor-pointer group"
                                      >
                                        {/* 1. GIAO DỊCH & HẠNG MỤC */}
                                        <td className="px-3.5 py-3">
                                          <div className="flex items-center gap-2.5 min-w-0">
                                            <span
                                              className={`grid size-9 shrink-0 place-items-center rounded-xl shadow-xs transition-transform group-hover:scale-105 border border-transparent ${isIncome
                                                ? 'bg-[#dcfce7] text-[#15803d] dark:bg-emerald-950/70 dark:border-emerald-800/60 dark:text-emerald-400'
                                                : 'bg-[#fee2e2] text-[#dc2626] dark:bg-rose-950/70 dark:border-rose-800/60 dark:text-rose-400'
                                                }`}
                                            >
                                              <FinanceIcon
                                                name={resolveCategoryIconName(tx.categoryIcon, isIncome ? 'INCOME' : 'EXPENSE', tx.title)}
                                                size={16}
                                              />
                                            </span>
                                            <div className="min-w-0 flex-1">
                                              <p className="truncate font-bold text-[#0f172a] dark:text-slate-100 text-[12.5px] group-hover:text-[#007F53] dark:group-hover:text-emerald-400 transition-colors m-0" title={tx.title}>
                                                {tx.title}
                                              </p>
                                              <p className="text-[11px] text-[#64748b] dark:text-slate-400 truncate mt-0.5 m-0">
                                                {tx.categoryName || (isIncome ? 'Đóng quỹ' : 'Chi tiêu nhóm')}
                                              </p>
                                            </div>
                                          </div>
                                        </td>

                                        {/* 2. NGƯỜI THỰC HIỆN / NGUỒN TIỀN (Khoản nạp quỹ thì không cần ghi nguồn) */}
                                        <td className="px-3 py-3">
                                          <div className="min-w-0">
                                            <p className="font-bold text-[#0f172a] dark:text-slate-100 text-[12px] truncate m-0" title={tx.subtitle.replace(/^Bởi\s*/, '')}>
                                              {tx.subtitle.replace(/^Bởi\s*/, '')}
                                            </p>
                                            {tx.originalExpense && (
                                              <p className="text-[10px] text-[#64748B] dark:text-slate-400 font-medium truncate mt-0.5 m-0">
                                                {tx.originalExpense.paymentSource === 'GROUP_FUND' ? 'Nguồn: Quỹ nhóm' : 'Nguồn: Ví cá nhân'}
                                              </p>
                                            )}
                                          </div>
                                        </td>

                                        {/* 3. THỜI GIAN (Định dạng DD/MM/YYYY) */}
                                        <td className="px-2.5 py-3 whitespace-nowrap">
                                          <p className="font-bold text-[#0f172a] dark:text-slate-100 text-[11.5px] leading-tight m-0">
                                            {tx.dateStr}
                                          </p>
                                          <p className="text-[10px] text-[#64748b] dark:text-slate-400 mt-0.5 leading-tight m-0">
                                            {tx.timeStr}
                                          </p>
                                        </td>

                                        {/* 4. PHÂN LOẠI BADGE */}
                                        <td className="px-2 py-3 text-center whitespace-nowrap">
                                          {isIncome ? (
                                            <span className="inline-flex items-center justify-center gap-0.5 rounded-full bg-[#dcfce7] dark:bg-emerald-950/70 px-2.5 py-0.5 text-[10.5px] font-bold text-[#15803d] dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/60 shadow-2xs">
                                              <span>↓</span>
                                              <span>Thu quỹ</span>
                                            </span>
                                          ) : (
                                            <span className="inline-flex items-center justify-center gap-0.5 rounded-full bg-[#fee2e2] dark:bg-rose-950/70 px-2.5 py-0.5 text-[10.5px] font-bold text-[#dc2626] dark:text-rose-400 border border-rose-200/60 dark:border-rose-800/60 shadow-2xs">
                                              <span>↑</span>
                                              <span>Khoản chi</span>
                                            </span>
                                          )}
                                        </td>

                                        {/* 5. SỐ TIỀN */}
                                        <td className="px-3 py-3 text-right font-bold text-xs whitespace-nowrap">
                                          <span
                                            className={`text-[13px] font-semibold tracking-normal ${isIncome ? 'text-[#16a34a] dark:text-emerald-400' : 'text-[#dc2626] dark:text-rose-400'
                                              }`}
                                          >
                                            {isIncome ? '+' : '-'}{tx.amount.toLocaleString('vi-VN')} đ
                                          </span>
                                        </td>

                                        {/* 6. BÌNH LUẬN / THẢO LUẬN */}
                                        <td className="px-2 py-3 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              if (tx.type === 'EXPENSE' && tx.originalExpense) {
                                                setViewingExpense(tx.originalExpense);
                                              } else if (tx.originalContribution) {
                                                setViewingContribution(tx.originalContribution);
                                              }
                                            }}
                                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${tx.commentCount > 0
                                              ? 'bg-emerald-50 text-[#007F53] hover:bg-emerald-100 border border-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                                              : 'bg-gray-100/80 text-gray-500 hover:bg-gray-200/80 hover:text-gray-800 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700'
                                              }`}
                                            title="Xem và gửi bình luận"
                                          >
                                            <FinanceIcon name="message" size={13} />
                                            <span>{tx.commentCount}</span>
                                          </button>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>

                            {/* Footer Phân trang ngang - Mỗi trang chỉ 5 giao dịch */}
                            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[#e2e8f0] dark:border-slate-800 bg-[#f8fafc] dark:bg-slate-800/80 px-4 py-3 text-xs text-[#64748b] dark:text-slate-400">
                              <span>
                                Hiển thị <strong className="text-[#0f172a] dark:text-slate-100">{paginatedList.length}</strong> trên tổng số{' '}
                                <strong className="text-[#0f172a] dark:text-slate-100">{displayedList.length}</strong> giao dịch ({selectedMonthLabel})
                              </span>

                              {totalPages > 1 && (
                                <div className="flex items-center gap-1.5">
                                  {/* Nút Trước */}
                                  <button
                                    type="button"
                                    disabled={safePage <= 1}
                                    onClick={() => setTxCurrentPage((p) => Math.max(1, p - 1))}
                                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-[#0F172A] dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition shadow-2xs"
                                  >
                                    <FinanceIcon name="chevron-left" size={14} />
                                    <span>Trước</span>
                                  </button>

                                  {/* Các số trang bấm ngang */}
                                  <div className="flex items-center gap-1">
                                    {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                                      <button
                                        key={pageNum}
                                        type="button"
                                        onClick={() => setTxCurrentPage(pageNum)}
                                        className={`size-8 rounded-lg text-xs font-bold transition cursor-pointer ${safePage === pageNum
                                          ? 'bg-[#007F53] text-white shadow-2xs'
                                          : 'bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700'
                                          }`}
                                      >
                                        {pageNum}
                                      </button>
                                    ))}
                                  </div>

                                  {/* Nút Sau */}
                                  <button
                                    type="button"
                                    disabled={safePage >= totalPages}
                                    onClick={() => setTxCurrentPage((p) => Math.min(totalPages, p + 1))}
                                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-[#0F172A] dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition shadow-2xs"
                                  >
                                    <span>Sau</span>
                                    <FinanceIcon name="chevron-right" size={14} />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Tab 2: Cân bằng công nợ chéo */}
                  {activeTab === 'BALANCES' && (
                    <div className="flex flex-col gap-5">
                      {/* Tổng hợp vị thế từng thành viên */}
                      {balances?.balances && balances.balances.length > 0 && (
                        <section className="space-y-2.5">
                          <h4 className="m-0 text-sm font-bold text-[#0F172A] dark:text-slate-100">
                            Vị thế thu chi thành viên
                          </h4>
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            {balances.balances.map((member) => {
                              const displayName = memberName(member.userId, member.user?.fullName);
                              const isPositive = member.balance >= 0;
                              const isSettled = member.balance === 0;
                              return (
                                <div
                                  key={member.userId}
                                  className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2.5">
                                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs font-bold text-[#007F53] dark:bg-emerald-950 dark:text-emerald-300">
                                        {displayName.charAt(0).toUpperCase()}
                                      </span>
                                      <strong className="truncate text-sm text-[#0F172A] dark:text-slate-100">
                                        {displayName}
                                      </strong>
                                    </div>
                                    <span
                                      className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${isSettled
                                        ? 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                        : isPositive
                                          ? 'border-emerald-200 bg-emerald-50 text-[#007F53] dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300'
                                          : 'border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300'
                                        }`}
                                    >
                                      {isSettled
                                        ? 'Đã cân bằng'
                                        : `${isPositive ? '+' : '-'}${Math.abs(member.balance).toLocaleString('vi-VN')} đ`}
                                    </span>
                                  </div>
                                  <div className="mt-2.5 rounded-xl bg-[#F8FAFC] p-2.5 text-[11px] dark:bg-slate-800/60">
                                    <span className="block text-[#64748B] dark:text-slate-400">Đã chi cá nhân</span>
                                    <strong className="tabular-nums text-[#0F172A] dark:text-slate-100">
                                      {(member.personalExpensePaid || 0).toLocaleString('vi-VN')} đ
                                    </strong>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      )}

                      {/* Kế hoạch thanh toán tối ưu */}
                      <section className="space-y-2.5">
                        <h4 className="m-0 text-sm font-bold text-[#0F172A] dark:text-slate-100">
                          Kế hoạch thanh toán tối ưu
                        </h4>
                        {balances?.simplifiedDebts && balances.simplifiedDebts.length > 0 ? (
                          <div className="space-y-2.5">
                            {balances.simplifiedDebts.map((debt, idx) => {
                              const fromName = memberName(debt.fromUserId, debt.fromUser?.fullName);
                              const toName = memberName(debt.toUserId, debt.toUser?.fullName);
                              return (
                                <div
                                  key={idx}
                                  className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/60 dark:bg-emerald-950/20"
                                >
                                  <div className="flex min-w-0 items-center gap-3">
                                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#007F53] text-xs font-bold text-white">
                                      {idx + 1}
                                    </span>
                                    <div className="min-w-0">
                                      <p className="m-0 text-sm font-bold text-[#0F172A] dark:text-slate-100">
                                        {fromName}{' '}
                                        <span className="mx-1 font-normal text-[#007F53] dark:text-emerald-400">→</span>{' '}
                                        {toName}
                                      </p>
                                      <span className="text-xs text-[#64748B] dark:text-slate-400">
                                        Thanh toán để cân bằng công nợ nhóm
                                      </span>
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
                                    <strong className="text-base font-semibold tabular-nums text-[#007F53] dark:text-emerald-400">
                                      {debt.amount.toLocaleString('vi-VN')} đ
                                    </strong>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {(() => {
                                        const pendingForDebt = settlements
                                          .filter(
                                            (s) =>
                                              s.status === 'PENDING' &&
                                              (s.fromUserId || s.payerId) === debt.fromUserId &&
                                              (s.toUserId || s.payeeId) === debt.toUserId
                                          )
                                          .reduce((sum, s) => sum + (s.amount || 0), 0);
                                        if (pendingForDebt >= debt.amount && pendingForDebt > 0) {
                                          return (
                                            <span className="inline-flex h-8 items-center rounded-xl border border-amber-200 bg-amber-50 px-2.5 text-[11px] font-bold text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                                              Đang chờ xác nhận
                                            </span>
                                          );
                                        }
                                        return debt.fromUserId === currentUser?.id ? (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setSettlePayeeId(debt.toUserId);
                                              setSettleAmount(String(debt.amount));
                                              setIsSettleModalOpen(true);
                                            }}
                                            className="h-8 rounded-xl bg-[#007F53] px-3 text-xs font-bold text-white transition hover:bg-[#006341]"
                                          >
                                            Thanh toán ngay
                                          </button>
                                        ) : (
                                          <span className="inline-flex h-8 items-center rounded-xl bg-white px-2.5 text-[11px] font-semibold text-[#64748B] border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                                            Chờ {fromName} trả
                                          </span>
                                        );
                                      })()}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleShareBalanceToChat(debt.fromUserId, debt.toUserId, debt.amount)
                                        }
                                        className="inline-flex h-8 items-center gap-1 rounded-xl border border-emerald-300 bg-white px-2.5 text-xs font-semibold text-[#007F53] transition hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-400"
                                      >
                                        <FinanceIcon name="message-square" size={13} />
                                        <span>Nhắc nhóm</span>
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-8 text-center text-xs text-[#64748B] dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-400">
                            Không có ai nợ ai. Toàn bộ chi phí nhóm đã được thanh toán cân bằng!
                          </div>
                        )}
                      </section>
                    </div>
                  )}

                  {activeTab === 'BALANCES' && settlements.length > 0 && (
                    <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <h4 className="m-0 text-sm font-bold text-[#0F172A] dark:text-slate-100">
                          Các lượt thanh toán bù trừ ({settlements.length})
                        </h4>
                        {settlements.some((s) => s.status === 'PENDING') && (
                          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                            {settlements.filter((s) => s.status === 'PENDING').length} chờ xác nhận
                          </span>
                        )}
                      </div>
                      <div className="flex flex-col gap-2.5">
                        {[...settlements]
                          .sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING'))
                          .map((st) => {
                            const payerId = st.fromUserId || st.payerId;
                            const payeeId = st.toUserId || st.payeeId;
                            const isPending = st.status === 'PENDING';
                            const statusMeta = ({
                              PENDING: {
                                label: 'Chờ xác nhận',
                                cls: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300',
                              },
                              CONFIRMED: {
                                label: 'Đã hoàn tất',
                                cls: 'border-emerald-200 bg-emerald-50 text-[#007F53] dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300',
                              },
                              REJECTED: {
                                label: 'Đã từ chối',
                                cls: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300',
                              },
                              CANCELLED: {
                                label: 'Đã hủy',
                                cls: 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400',
                              },
                            } as const)[st.status];

                            return (
                              <div
                                key={st.id}
                                id={`finance-${st.id}`}
                                className={`rounded-xl border p-3.5 text-xs transition ${isPending
                                  ? 'border-amber-200 bg-amber-50/30 dark:border-amber-900/60 dark:bg-amber-950/20'
                                  : 'border-[#E2E8F0] bg-[#F8FAFC]/70 dark:border-slate-800 dark:bg-slate-800/40'
                                  }`}
                              >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <strong className="text-sm text-[#0F172A] dark:text-slate-100">
                                        {memberName(payerId, st.fromUser?.fullName || st.payer?.fullName)} →{' '}
                                        {memberName(payeeId, st.toUser?.fullName || st.payee?.fullName)}
                                      </strong>
                                      <span
                                        className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusMeta.cls}`}
                                      >
                                        {statusMeta.label}
                                      </span>
                                    </div>
                                    <span className="mt-0.5 block text-[11px] text-[#64748B] dark:text-slate-400">
                                      {st.settlementDate}
                                    </span>
                                  </div>
                                  <strong className="text-sm font-semibold tabular-nums text-[#007F53] dark:text-emerald-400">
                                    {st.amount.toLocaleString('vi-VN')} đ
                                  </strong>
                                </div>

                                {isPending && (payerId === currentUser?.id || payeeId === currentUser?.id) && (
                                  <div className="mt-3 border-t border-amber-200/70 pt-3 dark:border-amber-900/50">
                                    {payeeId === currentUser?.id && confirmingSettlementId === st.id ? (
                                      <div className="flex flex-wrap items-center gap-2">
                                        <select
                                          value={receivingAccountId}
                                          onChange={(e) => setReceivingAccountId(e.target.value)}
                                          className="h-9 min-w-[160px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                        >
                                          <option value="">Chọn ví nhận tiền...</option>
                                          {personalAccounts.map((a) => (
                                            <option key={a.id} value={a.id}>
                                              {a.name}
                                            </option>
                                          ))}
                                        </select>
                                        <button
                                          type="button"
                                          onClick={() => handleConfirmSettlement(st.id)}
                                          className="h-9 rounded-xl bg-[#007F53] px-3.5 text-xs font-bold text-white hover:bg-[#006341]"
                                        >
                                          Xác nhận đã nhận
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmingSettlementId(null)}
                                          className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                        >
                                          Hủy
                                        </button>
                                      </div>
                                    ) : settlementReview.id === st.id ? (
                                      <div className="flex flex-wrap items-center gap-2">
                                        <input
                                          aria-label="Lý do từ chối thanh toán"
                                          placeholder="Nhập lý do từ chối..."
                                          maxLength={300}
                                          className="h-9 min-w-[180px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                                          value={settlementReview.reason}
                                          onChange={(event) =>
                                            setSettlementReview({ id: st.id, reason: event.target.value })
                                          }
                                        />
                                        <button
                                          type="button"
                                          className="h-9 rounded-xl bg-rose-600 px-3.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                                          disabled={settlementReviewBusy || !settlementReview.reason.trim()}
                                          onClick={() =>
                                            void reviewSettlement(st.id, 'reject', settlementReview.reason.trim())
                                          }
                                        >
                                          Gửi từ chối
                                        </button>
                                        <button
                                          type="button"
                                          className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                          onClick={() => setSettlementReview({ id: '', reason: '' })}
                                        >
                                          Hủy
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="flex flex-wrap items-center gap-2">
                                        {payeeId === currentUser?.id && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setSettlementReview({ id: '', reason: '' });
                                                setConfirmingSettlementId(st.id);
                                              }}
                                              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#007F53] px-3 text-xs font-bold text-white transition hover:bg-[#006341]"
                                            >
                                              <FinanceIcon name="check" size={13} />
                                              <span>Xác nhận nhận tiền</span>
                                            </button>
                                            <button
                                              type="button"
                                              className="inline-flex h-8 items-center rounded-xl border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900/60 dark:bg-slate-900 dark:text-rose-400"
                                              disabled={settlementReviewBusy}
                                              onClick={() => {
                                                setConfirmingSettlementId(null);
                                                setSettlementReview({ id: st.id, reason: '' });
                                              }}
                                            >
                                              Từ chối
                                            </button>
                                          </>
                                        )}
                                        {payerId === currentUser?.id && (
                                          <button
                                            type="button"
                                            className="inline-flex h-8 items-center rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                            disabled={settlementReviewBusy}
                                            onClick={() => {
                                              if (window.confirm('Hủy yêu cầu thanh toán này?'))
                                                void reviewSettlement(st.id, 'cancel');
                                            }}
                                          >
                                            Hủy yêu cầu
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    </section>
                  )}

                  {/* Tab 4: Thành viên */}
                  {activeTab === 'MEMBERS' && (
                    <div className="flex flex-col gap-4">
                      {/* Action Header */}
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">
                            Danh sách thành viên ({members.length})
                          </h4>
                          <p className="text-xs text-[#64748B] dark:text-slate-400 m-0 mt-0.5">
                            Quản lý quyền hạn và thành viên trong nhóm
                          </p>
                        </div>
                        {isLeader && (
                          <button
                            type="button"
                            onClick={() => setIsMemberModalOpen(true)}
                            className="h-8 px-3.5 rounded-xl bg-[#007F53] hover:bg-[#004D3B] text-xs font-bold text-white transition flex items-center gap-1.5 shadow-2xs"
                          >
                            <FinanceIcon name="plus" size={14} />
                            <span>Thêm thành viên</span>
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {members.map((mem) => {
                          const isOwner = mem.role === 'OWNER';
                          const isMe = currentUser?.id === mem.userId;
                          const memberAvatar = isMe ? (currentUser?.avatarUrl || mem.user?.avatarUrl || mem.user?.avatarKey) : (mem.user?.avatarUrl || mem.user?.avatarKey);
                          const resolvedMemberAvatar = memberAvatar ? userApi.getAvatarUrl(memberAvatar) : null;

                          return (
                            <div
                              key={mem.userId || mem.id}
                              className="flex items-center justify-between p-4 rounded-2xl border border-[#E2E8F0] dark:border-slate-800/80 bg-white dark:bg-[#111827] shadow-2xs hover:border-emerald-200 dark:hover:border-emerald-800/50 transition"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="size-11 rounded-full bg-emerald-100 dark:bg-slate-800 text-[#007F53] dark:text-emerald-400 font-bold text-sm overflow-hidden grid place-items-center shrink-0 border border-black/5 shadow-2xs">
                                  {resolvedMemberAvatar ? (
                                    <img
                                      src={resolvedMemberAvatar}
                                      alt={mem.user?.fullName || 'Avatar'}
                                      className="size-full object-cover"
                                      onError={(e) => {
                                        (e.target as HTMLElement).style.display = 'none';
                                      }}
                                    />
                                  ) : (
                                    mem.user?.fullName?.charAt(0) || 'U'
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <h4 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 truncate m-0">
                                      {mem.user?.fullName || mem.nickname || 'Thành viên'}
                                    </h4>
                                    {isMe && (
                                      <span className="text-[10px] text-emerald-600 font-bold">(Bạn)</span>
                                    )}
                                  </div>
                                  <span className="text-[11px] text-[#64748B] dark:text-slate-400 truncate block">
                                    {mem.user?.email}
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0 ml-2">
                                <span
                                  className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${isOwner
                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                    : mem.role === 'ADMIN'
                                      ? 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300'
                                      : 'bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-300'
                                    }`}
                                >
                                  {mem.role}
                                </span>

                                {/* Edit Role Button (for non-owners, only if current user is leader) */}
                                {isLeader && !isOwner && !isMe && (
                                  <button
                                    type="button"
                                    title="Sửa vai trò"
                                    onClick={() => {
                                      setEditingMember(mem);
                                      setEditMemberRole((mem.role as 'MEMBER' | 'ADMIN') || 'MEMBER');
                                    }}
                                    className="size-8 rounded-lg border border-gray-200 dark:border-slate-700 grid place-items-center text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 transition"
                                  >
                                    <FinanceIcon name="edit" size={13} />
                                  </button>
                                )}

                                {/* Delete Member Button (for non-owners, only if current user is leader) */}
                                {isLeader && !isOwner && !isMe && (
                                  <button
                                    type="button"
                                    title="Xóa khỏi nhóm"
                                    onClick={() => handleRemoveMember(mem)}
                                    className="size-8 rounded-lg border border-rose-200 dark:border-rose-900/60 grid place-items-center text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
                                  >
                                    <FinanceIcon name="delete" size={13} />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Danh sách lời mời đang chờ phản hồi (Chỉ hiển thị cho Chủ nhóm & Quản trị viên) */}
                      {isLeader && sentPendingInvitations.length > 0 && (
                        <div className="mt-4 pt-4 border-t border-[#E2E8F0] dark:border-slate-800">
                          <div className="flex items-center justify-between mb-3">
                            <div>
                              <h4 className="text-sm font-bold text-amber-700 dark:text-amber-400 m-0 flex items-center gap-1.5">
                                <span>⏳</span>
                                <span>Lời mời đang chờ phản hồi ({sentPendingInvitations.length})</span>
                              </h4>
                              <p className="text-xs text-[#64748B] dark:text-slate-400 m-0 mt-0.5">
                                Các thành viên đã được mời nhưng chưa xác nhận tham gia nhóm
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {sentPendingInvitations.map((inv) => {
                              const resolvedAvatar = inv.inviteeAvatarUrl ? userApi.getAvatarUrl(inv.inviteeAvatarUrl) : null;
                              return (
                                <div
                                  key={inv.id}
                                  className="flex items-center justify-between p-3.5 rounded-2xl border border-dashed border-amber-300 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/20 shadow-2xs transition"
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <div className="size-10 rounded-full bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 font-bold text-xs overflow-hidden grid place-items-center shrink-0 border border-amber-200">
                                      {resolvedAvatar ? (
                                        <img
                                          src={resolvedAvatar}
                                          alt={inv.inviteeName || 'User'}
                                          className="size-full object-cover"
                                          onError={(e) => {
                                            (e.target as HTMLElement).style.display = 'none';
                                          }}
                                        />
                                      ) : (
                                        inv.inviteeName?.charAt(0) || 'U'
                                      )}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <h4 className="text-xs font-bold text-[#0F172A] dark:text-slate-100 truncate m-0">
                                          {inv.inviteeName || 'Người dùng'}
                                        </h4>
                                        <span className="text-[10px] bg-amber-200/70 text-amber-900 dark:bg-amber-900 dark:text-amber-200 px-1.5 py-0.2 rounded font-semibold">
                                          {inv.role}
                                        </span>
                                      </div>
                                      <span className="text-[11px] text-[#64748B] dark:text-slate-400 truncate block">
                                        {inv.inviteeEmail || 'Chờ xác nhận...'}
                                      </span>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    title="Hủy lời mời này"
                                    onClick={() => handleCancelSentInvitation(inv.id)}
                                    className="h-7 px-2.5 rounded-lg border border-red-200 dark:border-red-900 bg-white dark:bg-slate-900 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 transition shrink-0 ml-2 cursor-pointer flex items-center gap-1"
                                  >
                                    <span>✕</span>
                                    <span>Hủy</span>
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab 5: Ví trẻ em (Family Group) */}
                  {activeTab === 'CHILD_WALLETS' && (
                    <div className="flex flex-col gap-4">
                      {/* Card Danh sách ví trẻ em */}
                      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-800 p-5 shadow-2xs">
                        <div className="flex items-center justify-between pb-4 border-b border-[#E2E8F0] dark:border-slate-800 mb-4">
                          <div>
                            <h4 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">
                              Danh sách ví trẻ em ({childWallets.length})
                            </h4>
                            <p className="text-xs text-[#64748B] dark:text-slate-400 m-0 mt-0.5">
                              Quản lý tài khoản tiền tiêu vặt và nhiệm vụ cho từng bé
                            </p>
                          </div>
                          {!isChildAccount && (
                            <button
                              type="button"
                              onClick={() => setIsChildWalletModalOpen(true)}
                              className="h-8 px-3.5 rounded-xl bg-[#007F53] hover:bg-[#004D3B] text-xs font-bold text-white transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                            >
                              <FinanceIcon name="plus" size={14} />
                              <span>Thêm ví</span>
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          {childWallets.length === 0 ? (
                            <div className="col-span-2 p-8 text-center text-xs text-[#64748B] dark:text-slate-400 rounded-2xl bg-[#F8FAFC] dark:bg-[#111827] border border-dashed border-[#d8e3dc] dark:border-[#1E293B] flex flex-col items-center gap-2">
                              <div className="size-12 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-[#007F53] dark:text-emerald-400 grid place-items-center">
                                <span className="text-2xl">👛</span>
                              </div>
                              <p className="font-bold text-sm text-[#0F172A] dark:text-slate-200 m-0">
                                Chưa có ví trẻ em nào
                              </p>
                              <p className="m-0 text-gray-500 max-w-sm">
                                Bấm "+ Thêm ví" ở góc trên để tạo tài khoản ví cho bé yêu của bạn.
                              </p>
                              {!isChildAccount && (
                                <button
                                  type="button"
                                  onClick={() => setIsChildWalletModalOpen(true)}
                                  className="mt-2 h-8 px-4 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition cursor-pointer"
                                >
                                  + Thêm ví cho bé
                                </button>
                              )}
                            </div>
                          ) : (
                            childWallets.map((cw, idx) => {
                              const linkedMember = members.find((m) => (cw.userId && m.userId === cw.userId) || (m.user?.id && m.user.id === cw.userId));
                              const effectiveAvatar = linkedMember?.user?.avatarUrl || linkedMember?.user?.avatarKey || cw.avatarKey;
                              const isGirl = effectiveAvatar === 'kid_girl' || effectiveAvatar?.includes('girl') || idx % 2 === 1;
                              const avatarSrc = getKidAvatarSrc(effectiveAvatar, isGirl);

                              return (
                                <div
                                  key={cw.id}
                                  className="p-4 rounded-2xl border border-gray-100 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900 hover:bg-emerald-50/30 dark:hover:bg-slate-800 transition flex flex-col gap-3 shadow-2xs"
                                >
                                  <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-3">
                                      <div
                                        className={`size-11 rounded-full overflow-hidden border-2 flex items-center justify-center shrink-0 ${isGirl ? 'bg-pink-50 border-pink-200' : 'bg-blue-50 border-blue-200'
                                          }`}
                                      >
                                        <img
                                          src={avatarSrc}
                                          alt={cw.childName}
                                          className="size-full object-cover"
                                        />
                                      </div>
                                      <div>
                                        <div className="flex items-center gap-1.5">
                                          <h4 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">
                                            {cw.childName}
                                          </h4>
                                          {!cw.userId && !cw.childUsername && (
                                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                              Bố mẹ quản
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-[11px] text-[#64748B] dark:text-slate-400">
                                          {cw.age ? `${cw.age} tuổi` : 'Bé yêu'}
                                        </span>
                                      </div>
                                    </div>

                                    {!isChildAccount && isLeader && (
                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => handleOpenEditChildWallet(cw)}
                                          title="Sửa ví"
                                          className="size-7 rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 grid place-items-center transition cursor-pointer"
                                        >
                                          <FinanceIcon name="edit" size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteChildWallet(cw)}
                                          title="Xóa ví"
                                          className="size-7 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 grid place-items-center transition cursor-pointer"
                                        >
                                          <FinanceIcon name="delete" size={13} />
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 flex items-center justify-between">
                                    <div>
                                      <span className="text-[11px] text-[#64748B] block">Số dư hiện tại</span>
                                      <strong className="text-lg font-bold text-[#007F53] dark:text-emerald-400 block">
                                        {(cw.balance || 0).toLocaleString('vi-VN')} đ
                                      </strong>
                                    </div>
                                    {Number(cw.weeklyAllowance || 0) > 0 && (
                                      <div className="text-right">
                                        <span className="text-[11px] text-[#64748B] block">Tiêu vặt tuần</span>
                                        <strong className="text-xs font-bold text-gray-700 dark:text-slate-300 block">
                                          {(cw.weeklyAllowance || 0).toLocaleString('vi-VN')} đ
                                        </strong>
                                      </div>
                                    )}
                                  </div>

                                  {/* Action Buttons */}
                                  <div className={`grid ${!isChildAccount ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
                                    {!isChildAccount && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDepositTargetWallet(cw);
                                          setDepositAmount('');
                                          setDepositNote('');
                                        }}
                                        className="h-8 px-2 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition flex items-center justify-center gap-1 shadow-2xs whitespace-nowrap cursor-pointer"
                                      >
                                        <FinanceIcon name="plus" size={12} />
                                        <span>Nạp tiền</span>
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => handleOpenSpendRequests(cw)}
                                      className="h-8 px-2 rounded-xl border border-emerald-300 dark:border-emerald-800/80 bg-white dark:bg-[#0B0F19] text-xs font-bold text-[#007F53] dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-[#0c2436] transition flex items-center justify-center gap-1 shadow-2xs whitespace-nowrap cursor-pointer"
                                    >
                                      <FinanceIcon name="file-text" size={12} />
                                      <span>{isChildAccount ? 'Khoản tiền' : 'Lịch sử'}</span>
                                    </button>

                                    {!cw.userId && !cw.childUsername ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedWalletForRequests(cw);
                                          setRequestAmount('');
                                          setRequestDescription('');
                                          setSelectedSpendCategory('');
                                          setIsSpendRequestModalOpen(true);
                                        }}
                                        className="h-8 px-2 rounded-xl border border-rose-300 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/30 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40 transition flex items-center justify-center gap-1 shadow-2xs whitespace-nowrap cursor-pointer"
                                      >
                                        <FinanceIcon name="expense" size={12} />
                                        <span>Chi tiêu</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenChores(cw)}
                                        className="h-8 px-2 rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition flex items-center justify-center gap-1 shadow-2xs whitespace-nowrap cursor-pointer"
                                      >
                                        <span>⭐</span>
                                        <span>Nhiệm vụ</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Tab 6: Cài đặt nhóm (Settings) */}
                  {activeTab === 'SETTINGS' && (
                    <div className="flex flex-col gap-6">
                      {/* Card 1: Thông tin nhóm */}
                      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-800 p-6 shadow-2xs">
                        <div className="flex items-center gap-3 mb-5">
                          <div className="size-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-[#007F53] dark:text-emerald-400 grid place-items-center">
                            <FinanceIcon name="settings" size={20} />
                          </div>
                          <div>
                            <h3 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">
                              Thông tin nhóm
                            </h3>
                            <p className="text-xs text-[#64748B] dark:text-slate-400 m-0">
                              {isLeader ? 'Quản lý và cập nhật thông tin nhóm' : 'Xem thông tin cơ bản của nhóm'}
                            </p>
                          </div>
                        </div>

                        <form onSubmit={handleUpdateGroupSettings} className="space-y-4">
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                              <label className="text-xs font-bold text-gray-700 dark:text-slate-300 block mb-1.5">
                                Tên nhóm <span className="text-red-500">*</span>
                              </label>
                              <input
                                type="text"
                                value={settingsGroupName}
                                onChange={(e) => setSettingsGroupName(e.target.value)}
                                disabled={!isLeader || isSavingSettings}
                                placeholder="Nhập tên nhóm..."
                                className="w-full h-11 px-3.5 text-xs rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:outline-hidden focus:border-[#007F53] disabled:bg-gray-100 dark:disabled:bg-slate-800/50 disabled:cursor-not-allowed"
                              />
                            </div>

                            <div>
                              <label className="text-xs font-bold text-gray-700 dark:text-slate-300 block mb-1.5">
                                Loại hình nhóm
                              </label>
                              <select
                                value={settingsGroupType}
                                onChange={(e) => setSettingsGroupType(e.target.value as GroupType)}
                                disabled={!isLeader || isSavingSettings}
                                className="w-full h-11 px-3 text-xs rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:outline-hidden focus:border-[#007F53] disabled:bg-gray-100 dark:disabled:bg-slate-800/50 disabled:cursor-not-allowed"
                              >
                                <option value="FAMILY">Gia đình (hỗ trợ ví trẻ em & nhiệm vụ)</option>
                                <option value="ROOMMATE">Bạn cùng phòng</option>
                                <option value="TRAVEL">Du lịch / Dã ngoại</option>
                                <option value="PROJECT">Dự án / Quỹ chung</option>
                                <option value="COUPLE">Cặp đôi</option>
                                <option value="OTHER">Khác</option>
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="text-xs font-bold text-gray-700 dark:text-slate-300 block mb-1.5">
                              Mô tả nhóm
                            </label>
                            <textarea
                              rows={3}
                              value={settingsGroupDesc}
                              onChange={(e) => setSettingsGroupDesc(e.target.value)}
                              disabled={!isLeader || isSavingSettings}
                              placeholder="Mô tả mục tiêu hoạt động của nhóm..."
                              className="w-full p-3 text-xs rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:outline-hidden focus:border-[#007F53] disabled:bg-gray-100 dark:disabled:bg-slate-800/50 disabled:cursor-not-allowed"
                            />
                          </div>

                          {isLeader && (
                            <div className="flex justify-end pt-1">
                              <button
                                type="submit"
                                disabled={isSavingSettings}
                                className="px-5 h-10 rounded-xl bg-[#007F53] hover:bg-[#006341] text-white font-bold text-xs transition flex items-center gap-2 cursor-pointer shadow-xs disabled:opacity-50"
                              >
                                <FinanceIcon name="check" size={14} />
                                <span>{isSavingSettings ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
                              </button>
                            </div>
                          )}
                        </form>
                      </div>

                      {/* Card 2: Cấu hình tính năng tài chính nhóm */}
                      {financeConfig && (
                        <FinanceSettings
                          key={selectedGroup.id}
                          config={financeConfig}
                          canManage={isLeader}
                          fundBalance={groupFund?.balance}
                          onSaved={setFinanceConfig}
                        />
                      )}

                      {/* Card 3: Thông báo cá nhân */}
                      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-800 p-6 shadow-2xs">
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="size-10 shrink-0 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 grid place-items-center">
                              <FinanceIcon name="bell" size={20} />
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">
                                Nhận thông báo nhóm
                              </h3>
                              <p className="text-xs text-[#64748B] dark:text-slate-400 m-0 mt-0.5">
                                Tùy chọn cá nhân: nhận thông báo khi có khoản thu chi mới, tin nhắn hoặc thay đổi trong nhóm
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={groupNotificationEnabled}
                            aria-label="Nhận thông báo nhóm"
                            onClick={() => handleToggleGroupNotification(!groupNotificationEnabled)}
                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${groupNotificationEnabled ? 'bg-[#007F53]' : 'bg-gray-300 dark:bg-slate-700'
                              }`}
                          >
                            <span
                              className={`pointer-events-none inline-block size-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${groupNotificationEnabled ? 'translate-x-5' : 'translate-x-0'
                                }`}
                            />
                          </button>
                        </div>
                      </div>

                      {/* Card 3: Vùng nguy hiểm (Danger Zone) */}
                      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 p-6 shadow-2xs">
                        <div className="flex items-center gap-3 mb-5">
                          <div className="size-10 rounded-2xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 grid place-items-center">
                            <FinanceIcon name="alert-triangle" size={20} />
                          </div>
                          <div>
                            <h3 className="text-sm font-bold text-red-600 dark:text-red-400 m-0">
                              Vùng nguy hiểm
                            </h3>
                            <p className="text-xs text-[#64748B] dark:text-slate-400 m-0">
                              Các thao tác không thể hoàn tác với nhóm
                            </p>
                          </div>
                        </div>

                        <div className="space-y-4 divide-y divide-gray-100 dark:divide-slate-800">
                          {/* Rời nhóm (nếu không phải Owner) */}
                          {myRole !== 'OWNER' && selectedGroup.ownerId !== currentUser?.id && (
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2">
                              <div>
                                <p className="text-xs font-bold text-gray-800 dark:text-slate-200 m-0">
                                  Rời khỏi nhóm
                                </p>
                                <p className="text-[11px] text-gray-500 dark:text-slate-400 m-0">
                                  Bạn sẽ không còn là thành viên và mất quyền truy cập dữ liệu nhóm
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={handleLeaveGroup}
                                className="px-4 h-9 rounded-xl border border-red-300 dark:border-red-800/80 bg-red-50 dark:bg-red-950/30 text-xs font-bold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50 transition flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                              >
                                <FinanceIcon name="log-out" size={14} />
                                <span>Rời nhóm</span>
                              </button>
                            </div>
                          )}

                          {/* Xóa nhóm (nếu là Owner) */}
                          {(myRole === 'OWNER' || selectedGroup.ownerId === currentUser?.id) && (
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4">
                              <div>
                                <p className="text-xs font-bold text-red-600 dark:text-red-400 m-0">
                                  Giải tán nhóm
                                </p>
                                <p className="text-[11px] text-gray-500 dark:text-slate-400 m-0">
                                  Xóa vĩnh viễn toàn bộ dữ liệu giao dịch, tin nhắn và ví của nhóm
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={handleDeleteGroup}
                                className="px-4 h-9 rounded-xl bg-red-600 hover:bg-red-700 text-xs font-bold text-white transition flex items-center justify-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
                              >
                                <FinanceIcon name="trash" size={14} />
                                <span>Xóa nhóm</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
              </div>
            </div>
          ) : (
            <div className="rounded-3xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-800 p-12 text-center text-xs text-[#64748B] lg:h-full lg:flex lg:items-center lg:justify-center">
              Chọn một nhóm ở danh sách bên trái để xem chi tiết chi tiêu và chia tiền.
            </div>
          )}
        </div>
      </div>

      {isFundModalOpen && selectedGroup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setIsFundModalOpen(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-6 py-4 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-400">
                  <FinanceIcon name="wallet" size={20} />
                </span>
                <div>
                  <h3 className="m-0 text-base font-bold text-[#0F172A] dark:text-slate-100">
                    Nộp vào quỹ chung
                  </h3>
                  <p className="m-0 text-xs text-[#64748B] dark:text-slate-400">
                    Trừ trực tiếp từ ví cá nhân của bạn vào quỹ nhóm
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsFundModalOpen(false)}
                className="grid size-8 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleContributeToFund} className="flex-1 space-y-4 overflow-y-auto p-6">
              {/* Kỳ đóng quỹ */}
              {activeContributionPeriod && (
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                    Kỳ đóng quỹ
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setFundPeriodId(activeContributionPeriod.id)}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition ${fundPeriodId === activeContributionPeriod.id
                        ? 'border-[#007F53] bg-emerald-50/70 text-[#007F53] dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                    >
                      <FinanceIcon name="calendar" size={15} className="shrink-0" />
                      <span className="truncate">{activeContributionPeriod.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFundPeriodId('')}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition ${fundPeriodId === ''
                        ? 'border-[#007F53] bg-emerald-50/70 text-[#007F53] dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                    >
                      <FinanceIcon name="spark" size={15} className="shrink-0" />
                      <span className="truncate">Đóng ngoài kỳ</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Số tiền nộp */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                  Số tiền nộp (VNĐ) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={fundAmount ? Number(fundAmount).toLocaleString('vi-VN') : ''}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/\D/g, '');
                      setFundAmount(raw);
                    }}
                    placeholder="0"
                    required
                    className="h-12 w-full rounded-2xl border border-[#CBD5E1] bg-[#F8FAFC] pl-4 pr-10 text-lg font-semibold tabular-nums text-[#007F53] focus:border-[#007F53] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-emerald-400"
                  />
                  <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B]">
                    đ
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(() => {
                    const myRow = activeContributionPeriod?.members.find((m) => m.userId === currentUser?.id);
                    return myRow && myRow.outstandingAmount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setFundAmount(String(myRow.outstandingAmount))}
                        className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-[#007F53] hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                      >
                        Đủ kỳ ({myRow.outstandingAmount.toLocaleString('vi-VN')} đ)
                      </button>
                    ) : null;
                  })()}
                  {[100000, 200000, 500000, 1000000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setFundAmount(String(preset))}
                      className="rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] transition hover:border-[#007F53] hover:text-[#007F53] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      {preset >= 1000000 ? `${preset / 1000000}tr` : `${preset / 1000}k`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Chọn ví cá nhân trích tiền */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                  Ví cá nhân trích tiền <span className="text-rose-500">*</span>
                </label>
                <AccountDropdown
                  accounts={personalAccounts.filter((a) => a.currencyCode === selectedGroup.baseCurrency)}
                  value={fundAccountId}
                  onChange={setFundAccountId}
                  placeholder="Chọn tài khoản ngân hàng / ví trích tiền"
                />
              </div>

              {/* Ghi chú */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                  Ghi chú (tùy chọn)
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8]">
                    <FinanceIcon name="edit" size={15} />
                  </span>
                  <input
                    value={fundNote}
                    onChange={(e) => setFundNote(e.target.value)}
                    placeholder="VD: Đóng quỹ tháng 12, tiền sinh hoạt..."
                    className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-white pl-10 pr-3 text-xs text-[#0F172A] focus:border-[#007F53] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-[#E2E8F0] pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsFundModalOpen(false)}
                  className="h-10 rounded-xl border border-[#CBD5E1] bg-white px-4 text-xs font-semibold text-[#475569] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingFund || !fundAccountId}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#007F53] px-5 text-xs font-bold text-white transition hover:bg-[#006341] disabled:opacity-50"
                >
                  <FinanceIcon name="wallet" size={14} />
                  <span>{isSubmittingFund ? 'Đang nộp...' : 'Nộp quỹ'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isEditGroupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setIsEditGroupModalOpen(false)}><div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}><h3 className="text-base font-bold m-0">Sửa thông tin nhóm</h3><form onSubmit={handleUpdateGroup} className="flex flex-col gap-3 mt-4"><input value={editGroupName} onChange={(e) => setEditGroupName(e.target.value)} required className="h-10 px-3 rounded-xl border text-sm" placeholder="Tên nhóm" /><textarea value={editGroupDesc} onChange={(e) => setEditGroupDesc(e.target.value)} className="p-3 rounded-xl border text-sm" rows={3} placeholder="Mô tả" /><div className="flex justify-end gap-2"><button type="button" onClick={() => setIsEditGroupModalOpen(false)} className="h-9 px-4 rounded-xl border text-xs">Hủy</button><button type="submit" className="h-9 px-5 rounded-xl bg-[#007F53] text-white text-xs font-bold">Lưu</button></div></form></div></div>
      )}

      {/* Modal 1: Create Group Modal */}
      {isCreateModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={() => setIsCreateModalOpen(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-6 py-4 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-[#059669] dark:bg-emerald-950/60 dark:text-emerald-400">
                  <Users size={20} strokeWidth={2} />
                </span>
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#0F172A] dark:text-slate-100">
                    Tạo nhóm chi tiêu mới
                  </h3>
                  <p className="m-0 mt-0.5 text-xs text-[#64748B] dark:text-slate-400">
                    Dành cho gia đình, bạn bè đi du lịch, phòng trọ chia hóa đơn...
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                aria-label="Đóng"
                className="grid size-8 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateGroup} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
                {/* Tên nhóm */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#334155] dark:text-slate-300">
                    Tên nhóm <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="VD: Gia đình Hạnh Phúc, Chuyến đi Đà Lạt..."
                    className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 text-sm font-medium text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#059669] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-emerald-500 dark:focus:bg-slate-800"
                    required
                  />
                </div>

                {/* Loại nhóm (Dùng đúng bộ icon & màu của sidebar nhóm trên Web) */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#334155] dark:text-slate-300">
                    Loại nhóm
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: 'FAMILY' as GroupType, label: 'Gia đình', hint: 'Hỗ trợ ví con cái, việc nhà' },
                      { value: 'ROOMMATE' as GroupType, label: 'Bạn cùng phòng', hint: 'Chia tiền phòng, điện nước' },
                      { value: 'TRAVEL' as GroupType, label: 'Du lịch / Dã ngoại', hint: 'Chi phí ăn chơi, di chuyển' },
                      { value: 'PROJECT' as GroupType, label: 'Dự án / Quỹ chung', hint: 'Quản lý quỹ nhóm, team' },
                      { value: 'COUPLE' as GroupType, label: 'Cặp đôi', hint: 'Chi tiêu & tích lũy chung' },
                      { value: 'OTHER' as GroupType, label: 'Khác', hint: 'Nhóm mục đích linh hoạt' },
                    ].map(({ value, label, hint }) => {
                      const active = newGroupType === value;
                      const meta = getGroupTypeLabel(value);
                      return (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setNewGroupType(value)}
                          className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition ${
                            active
                              ? 'border-[#059669] bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/40'
                              : 'border-[#E2E8F0] bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-700/80 dark:bg-slate-800/60 dark:hover:border-slate-600'
                          }`}
                        >
                          <span
                            className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl"
                            style={{ backgroundColor: meta.bg, color: meta.color }}
                          >
                            <FinanceIcon name={meta.icon} size={16} color={meta.color} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className={`truncate text-xs font-semibold ${
                                  active
                                    ? 'text-[#065F46] dark:text-emerald-300'
                                    : 'text-[#0F172A] dark:text-slate-200'
                                }`}
                              >
                                {label}
                              </span>
                              {active && (
                                <Check size={13} className="shrink-0 text-[#059669] dark:text-emerald-400" />
                              )}
                            </div>
                            <p className="m-0 mt-0.5 truncate text-[11px] text-[#64748B] dark:text-slate-400">
                              {hint}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Mời thành viên */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#334155] dark:text-slate-300">
                    Mời thành viên <span className="font-normal text-[#94A3B8]">(tùy chọn)</span>
                  </label>
                  <div className="relative">
                    <Search
                      size={15}
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8]"
                    />
                    <input
                      type="email"
                      value={createInviteQuery}
                      onChange={(e) => setCreateInviteQuery(e.target.value)}
                      placeholder="Nhập chính xác email người muốn mời..."
                      className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] pl-9 pr-3.5 text-xs font-medium text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#059669] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-emerald-500"
                    />
                  </div>

                  {isSearchingCreateInvitees && (
                    <p className="m-0 mt-1.5 text-[11px] text-[#64748B] dark:text-slate-400">
                      Đang tìm người dùng...
                    </p>
                  )}

                  {createInviteResults.length > 0 && (
                    <div className="mt-1.5 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-md dark:border-slate-700 dark:bg-slate-800">
                      {createInviteResults.map((user) => {
                        const displayName = user.fullName || user.username || user.email;
                        const initial = (displayName || '?').trim().charAt(0).toUpperCase();
                        return (
                          <button
                            key={user.id}
                            type="button"
                            onClick={() => {
                              setCreateInvitees((items) => [...items, { user, role: 'MEMBER' }]);
                              setCreateInviteQuery('');
                              setCreateInviteResults([]);
                            }}
                            className="flex w-full items-center justify-between gap-2.5 px-3 py-2 text-left transition hover:bg-emerald-50/80 dark:hover:bg-slate-700/60"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-100 text-xs font-semibold text-[#065F46] dark:bg-emerald-900/60 dark:text-emerald-300">
                                {initial}
                              </span>
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                                  {displayName}
                                </div>
                                <div className="truncate text-[11px] text-[#64748B] dark:text-slate-400">
                                  {user.email}
                                </div>
                              </div>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-[#059669] dark:bg-emerald-950/60 dark:text-emerald-400">
                              <UserPlus size={12} />
                              Mời
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {createInvitees.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {createInvitees.map((item) => {
                        const displayName = item.user.fullName || item.user.email;
                        const initial = (displayName || '?').trim().charAt(0).toUpperCase();
                        return (
                          <div
                            key={item.user.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3 py-2 dark:border-emerald-800/50 dark:bg-emerald-950/30"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#059669] text-xs font-semibold text-white">
                                {initial}
                              </span>
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                                  {displayName}
                                </div>
                                {item.user.fullName && (
                                  <div className="truncate text-[11px] text-[#64748B] dark:text-slate-400">
                                    {item.user.email}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <select
                                value={item.role}
                                onChange={(e) =>
                                  setCreateInvitees((items) =>
                                    items.map((x) =>
                                      x.user.id === item.user.id
                                        ? { ...x, role: e.target.value as 'MEMBER' | 'ADMIN' }
                                        : x
                                    )
                                  )
                                }
                                className="h-7 rounded-lg border border-[#CBD5E1] bg-white px-2 text-[11px] font-medium text-[#334155] focus:border-[#059669] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                              >
                                <option value="MEMBER">Thành viên</option>
                                <option value="ADMIN">Quản trị viên</option>
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  setCreateInvitees((items) =>
                                    items.filter((x) => x.user.id !== item.user.id)
                                  )
                                }
                                aria-label="Xóa khỏi danh sách mời"
                                className="grid size-7 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Mô tả */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#334155] dark:text-slate-300">
                    Mô tả <span className="font-normal text-[#94A3B8]">(tùy chọn)</span>
                  </label>
                  <textarea
                    value={newGroupDesc}
                    onChange={(e) => setNewGroupDesc(e.target.value)}
                    placeholder="Ghi chú ngắn về mục đích sử dụng quỹ nhóm..."
                    rows={2}
                    className="w-full resize-none rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-xs font-medium text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#059669] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Footer */}
              <div className="flex items-center justify-end gap-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC]/80 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-900/80">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="h-9 rounded-xl border border-[#E2E8F0] bg-white px-4 text-xs font-semibold text-[#475569] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingGroup}
                  className="h-9 rounded-xl bg-[#059669] px-5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#047857] disabled:opacity-50"
                >
                  {isSubmittingGroup ? 'Đang tạo...' : 'Tạo nhóm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Add Expense Modal */}
      {isExpenseModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setIsExpenseModalOpen(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-6 py-4 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
                  <FinanceIcon name="receipt" size={20} />
                </span>
                <div>
                  <h3 className="m-0 text-base font-bold text-[#0F172A] dark:text-slate-100">
                    Ghi nhận khoản chi chung
                  </h3>
                  <p className="m-0 text-xs text-[#64748B] dark:text-slate-400">
                    Ghi nhận chi tiêu từ quỹ nhóm hoặc ví cá nhân
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsExpenseModalOpen(false)}
                className="grid size-8 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateExpense} className="flex-1 space-y-4 overflow-y-auto p-6">
              {/* Số tiền */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                  Số tiền chi (VNĐ) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={expenseAmount ? Number(expenseAmount).toLocaleString('vi-VN') : ''}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/\D/g, '');
                      setExpenseAmount(raw);
                    }}
                    placeholder="0"
                    className="h-12 w-full rounded-2xl border border-[#CBD5E1] bg-[#F8FAFC] pl-4 pr-10 text-lg font-semibold tabular-nums text-rose-600 focus:border-[#007F53] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-rose-400"
                    required
                  />
                  <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B]">
                    đ
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[50000, 100000, 200000, 500000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setExpenseAmount(String(preset))}
                      className="rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] transition hover:border-[#007F53] hover:text-[#007F53] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      {preset / 1000}k
                    </button>
                  ))}
                </div>
              </div>

              {/* Nội dung chi */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                  Nội dung chi <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8]">
                    <FinanceIcon name="edit" size={15} />
                  </span>
                  <input
                    type="text"
                    value={expenseDesc}
                    onChange={(e) => setExpenseDesc(e.target.value)}
                    placeholder="VD: Bữa tối BBQ, Mua đồ siêu thị, Tiền điện..."
                    className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-white pl-10 pr-3 text-xs font-medium text-[#0F172A] focus:border-[#007F53] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    required
                  />
                </div>
              </div>

              {/* Nguồn tiền */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                  Nguồn tiền <span className="text-rose-500">*</span>
                </label>
                <PaymentSourceDropdown
                  value={expensePaymentSource}
                  onChange={setExpensePaymentSource}
                  showGroupFund={financeConfig?.useSharedFund !== false}
                  groupFundBalance={groupFund?.balance ?? 0}
                />
              </div>

              {/* Chi tiết ví cá nhân & mục đích */}
              {expensePaymentSource === 'PERSONAL_ACCOUNT' && (
                <div className="space-y-3 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-800/50">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                      Chọn ví nguồn <span className="text-rose-500">*</span>
                    </label>
                    <AccountDropdown
                      accounts={personalAccounts.filter((account) => account.currencyCode === selectedGroup?.baseCurrency)}
                      value={expenseAccountId}
                      onChange={setExpenseAccountId}
                      placeholder="Chọn tài khoản ngân hàng / ví nguồn"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                      Mục đích chi
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {([
                        ['VOLUNTARY_SPEND', 'Tự nguyện chi'],
                        ...(financeConfig?.allowMemberSplits ? ([['MEMBER_SPLIT', 'Chia tiền thành viên']] as const) : []),
                        ...(financeConfig?.allowFundReimbursements
                          ? ([['FUND_REIMBURSEMENT', 'Ứng tiền, quỹ hoàn trả']] as const)
                          : []),
                      ] as const).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setPersonalPurpose(val)}
                          className={`rounded-full border px-3 py-1.5 text-[11px] font-bold transition ${personalPurpose === val
                            ? 'border-[#007F53] bg-[#007F53] text-white'
                            : 'border-[#CBD5E1] bg-white text-[#475569] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                            }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {personalPurpose === 'MEMBER_SPLIT' && financeConfig?.allowMemberSplits && (
                    <div className="space-y-2.5 border-t border-[#E2E8F0] pt-2.5 dark:border-slate-700">
                      <label className="block font-bold text-[#334155] dark:text-slate-300">
                        Phương thức chia
                        <select
                          className="mt-1 block h-9 w-full rounded-xl border border-[#CBD5E1] bg-white px-2.5 font-normal dark:border-slate-700 dark:bg-slate-900"
                          value={splitMethod}
                          onChange={(event) => setSplitMethod(event.target.value as typeof splitMethod)}
                        >
                          {Object.entries(SPLIT_LABELS).map(([id, name]) => (
                            <option key={id} value={id}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="max-h-36 space-y-1.5 overflow-y-auto">
                        {members
                          .filter((member) => !member.childProfile && member.role !== 'CHILD')
                          .map((member) => (
                            <div
                              key={member.userId}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-1.5 dark:bg-slate-900"
                            >
                              <label className="inline-flex items-center gap-2 font-medium">
                                <input
                                  type="checkbox"
                                  className="accent-[#007F53]"
                                  checked={!excludedSplitMembers.includes(member.userId)}
                                  onChange={(event) =>
                                    setExcludedSplitMembers((ids) =>
                                      event.target.checked
                                        ? ids.filter((id) => id !== member.userId)
                                        : [...ids, member.userId]
                                    )
                                  }
                                />
                                {memberName(member.userId)}
                              </label>
                              {splitMethod !== 'EQUAL' && !excludedSplitMembers.includes(member.userId) && (
                                <input
                                  aria-label={`${SPLIT_LABELS[splitMethod]} của ${memberName(member.userId)}`}
                                  className="h-8 w-28 rounded-lg border border-[#CBD5E1] px-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-800"
                                  inputMode="decimal"
                                  value={splitValues[member.userId] ?? ''}
                                  onChange={(event) =>
                                    setSplitValues((values) => ({ ...values, [member.userId]: event.target.value }))
                                  }
                                />
                              )}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Danh mục chi (dropdown có icon) */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                  Danh mục chi <span className="text-rose-500">*</span>
                </label>
                <CategoryDropdown
                  categories={expenseCategories}
                  value={expenseCategoryId}
                  onChange={setExpenseCategoryId}
                  placeholder="Chọn danh mục chi"
                />
              </div>

              {/* Ngày chi */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155] dark:text-slate-300">
                  Ngày chi <span className="text-rose-500">*</span>
                </label>
                <DatePicker value={expenseDate} onChange={(newVal) => setExpenseDate(newVal)} />
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t border-[#E2E8F0] pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsExpenseModalOpen(false)}
                  className="h-10 rounded-xl border border-[#CBD5E1] bg-white px-4 text-xs font-semibold text-[#475569] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingExpense}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#007F53] px-5 text-xs font-bold text-white transition hover:bg-[#006341] disabled:opacity-50"
                >
                  <FinanceIcon name="check" size={14} />
                  <span>{isSubmittingExpense ? 'Đang lưu...' : 'Lưu khoản chi'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Add Member Modal */}
      {isMemberModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => {
            setIsMemberModalOpen(false);
            setSelectedUser(null);
            setMemberSearchQuery('');
          }}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0 mb-1">
              Mời thành viên vào nhóm
            </h3>
            <p className="text-xs text-[#64748B] mt-0 mb-4">
              Người được mời sẽ nhận được thông báo trong hệ thống và chỉ chính thức vào nhóm sau khi họ bấm xác nhận Đồng ý.
            </p>

            <form onSubmit={handleAddMember} className="flex flex-col gap-4">
              {/* Selected User Badge */}
              {selectedUser ? (
                <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="size-10 rounded-full bg-[#007F53] text-white font-bold text-sm grid place-items-center">
                      {selectedUser.fullName?.charAt(0) || selectedUser.username?.charAt(0) || 'U'}
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-[#0F172A] dark:text-slate-100 m-0">
                        {selectedUser.fullName || selectedUser.username}
                      </h4>
                      <p className="text-[11px] text-[#64748B] m-0">
                        @{selectedUser.username} • {selectedUser.email}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUser(null);
                      setMemberSearchQuery('');
                    }}
                    className="text-xs font-semibold text-rose-500 hover:underline px-2 py-1"
                  >
                    Thay đổi
                  </button>
                </div>
              ) : (
                /* Search Input & Dropdown */
                <div className="relative">
                  <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                    Nhập chính xác Email người dùng *
                  </label>
                  <div className="relative">
                    <input
                      type="email"
                      value={memberSearchQuery}
                      onChange={(e) => setMemberSearchQuery(e.target.value)}
                      placeholder="VD: user@example.com..."
                      className="w-full h-11 pl-9 pr-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium focus:border-[#007F53] focus:outline-hidden"
                      autoFocus
                    />
                    <div className="absolute left-3 top-3 text-gray-400">
                      <FinanceIcon name="search" size={16} />
                    </div>
                    {isSearchingUsers && (
                      <div className="absolute right-3 top-3 text-[11px] text-gray-400">
                        Đang tìm...
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1.5 mb-0">
                    ℹ️ Để bảo mật thông tin cá nhân, hệ thống chỉ tìm kiếm khi bạn nhập đầy đủ định dạng email.
                  </p>

                  {/* Autocomplete Dropdown List */}
                  {isValidEmail(memberSearchQuery) && !selectedUser && (
                    <div className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl divide-y divide-gray-100 dark:divide-slate-800">
                      {isSearchingUsers ? (
                        <div className="p-3 text-center text-xs text-gray-400">
                          Đang kiểm tra tài khoản email...
                        </div>
                      ) : searchResults.length === 0 ? (
                        <div className="p-4 text-center text-xs text-gray-400">
                          Không tìm thấy người dùng với email này hoặc người dùng đã có trong nhóm.
                        </div>
                      ) : (
                        searchResults.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              setSelectedUser(u);
                              setSearchResults([]);
                            }}
                            className="w-full p-2.5 flex items-center gap-3 hover:bg-emerald-50/60 dark:hover:bg-slate-800/80 text-left transition cursor-pointer"
                          >
                            <div className="size-9 rounded-full bg-emerald-100 dark:bg-slate-800 text-[#007F53] dark:text-emerald-400 font-bold text-xs grid place-items-center shrink-0">
                              {u.fullName?.charAt(0) || u.username?.charAt(0) || 'U'}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-bold text-[#0F172A] dark:text-slate-100 truncate m-0">
                                {u.fullName || u.username}
                              </p>
                              <p className="text-[11px] text-[#64748B] truncate m-0">
                                {u.email}
                              </p>
                            </div>
                            <span className="text-[11px] font-semibold text-[#007F53] shrink-0">
                              Chọn người này
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Role Selection */}
              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Vai trò trong nhóm
                </label>
                <select
                  value={memberRole}
                  onChange={(e) => setMemberRole(e.target.value as 'MEMBER' | 'ADMIN')}
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                >
                  <option value="MEMBER">Thành viên (MEMBER)</option>
                  <option value="ADMIN">Quản trị viên (ADMIN)</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsMemberModalOpen(false);
                    setSelectedUser(null);
                    setMemberSearchQuery('');
                  }}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingMember || !selectedUser}
                  className="h-9 px-5 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmittingMember ? 'Đang gửi...' : 'Gửi lời mời'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 4: Settle Up Modal */}
      {isSettleModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setIsSettleModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
              Tạo lượt bù trừ
            </h3>
            <p className="text-xs text-[#64748B] mt-1 mb-4">
              Chọn ví cá nhân dùng để chuyển tiền. Người nhận sẽ chọn ví nhận và xác nhận sau.
            </p>

            <form onSubmit={handleSettleUp} className="flex flex-col gap-3.5">
              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Người nhận tiền *
                </label>
                <select
                  value={settlePayeeId}
                  onChange={(e) => setSettlePayeeId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  required
                >
                  <option value="">-- Chọn thành viên nhận tiền --</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.user?.fullName || m.nickname || m.userId}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Ví nguồn và số tiền bù trừ (VNĐ) *
                </label>
                <select aria-label="Ví nguồn thanh toán" value={settleSourceAccountId} onChange={(e) => setSettleSourceAccountId(e.target.value)} required className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium mb-2"><option value="">-- Chọn ví trả tiền --</option>{personalAccounts.filter((a) => a.currencyCode === selectedGroup?.baseCurrency).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
                <input
                  type="text"
                  inputMode="numeric"
                  value={settleAmount ? Number(settleAmount).toLocaleString('vi-VN') : ''}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/\D/g, '');
                    setSettleAmount(raw);
                  }}
                  placeholder="VD: 250.000"
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setIsSettleModalOpen(false)}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingSettle}
                  className="h-9 px-5 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition"
                >
                  {isSubmittingSettle ? 'Đang gửi...' : 'Tạo yêu cầu bù trừ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 5: Edit Member Role Modal */}
      {editingMember && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setEditingMember(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
              Chỉnh sửa vai trò thành viên
            </h3>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 mb-4">
              Cập nhật quyền hạn cho <strong>{editingMember.user?.fullName || editingMember.nickname || 'thành viên'}</strong>
            </p>

            <form onSubmit={handleUpdateMemberRole} className="flex flex-col gap-3.5">
              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Vai trò mới
                </label>
                <select
                  value={editMemberRole}
                  onChange={(e) => setEditMemberRole(e.target.value as 'MEMBER' | 'ADMIN')}
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                >
                  <option value="MEMBER">Thành viên (MEMBER) - Ghi nhận chi tiêu và thanh toán</option>
                  <option value="ADMIN">Quản trị viên (ADMIN) - Quản lý thành viên và chi phí</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingEditMember}
                  className="h-9 px-5 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition disabled:opacity-50"
                >
                  {isSubmittingEditMember ? 'Đang lưu...' : 'Lưu thay đổi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 6: Create Child Wallet Modal */}
      {isChildWalletModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setIsChildWalletModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xl">👶</span>
              <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
                Tạo ví trẻ em
              </h3>
            </div>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mb-3">
              Quản lý tiền tiêu vặt và giáo dục tài chính sớm cho con.
            </p>

            {/* Mode Selector */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-gray-100 dark:bg-slate-800 mb-4">
              <button
                type="button"
                onClick={() => setChildWalletMode('MODE_2')}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition ${childWalletMode === 'MODE_2'
                  ? 'bg-white dark:bg-slate-700 text-[#007F53] dark:text-emerald-300 shadow-2xs'
                  : 'text-gray-500 hover:text-gray-800 dark:text-slate-400'
                  }`}
              >
                Tạo tài khoản đăng nhập cho bé
              </button>
              <button
                type="button"
                onClick={() => setChildWalletMode('MODE_1')}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition ${childWalletMode === 'MODE_1'
                  ? 'bg-white dark:bg-slate-700 text-[#007F53] dark:text-emerald-300 shadow-2xs'
                  : 'text-gray-500 hover:text-gray-800 dark:text-slate-400'
                  }`}
              >
                Ví bố mẹ tự theo dõi
              </button>
            </div>

            <form onSubmit={handleCreateChildWallet} className="flex flex-col gap-3.5">
              {/* Chọn Avatar cho bé - Thiết kế tinh gọn (1 hàng) */}
              <div className="p-3 rounded-2xl bg-gray-50/80 dark:bg-slate-800/60 border border-gray-200/80 dark:border-slate-700/80">
                <div className="flex items-center gap-3">
                  {/* Avatar Preview */}
                  <div className="relative size-12 rounded-full overflow-hidden border-2 border-emerald-500 shadow-xs shrink-0 flex items-center justify-center bg-gray-100">
                    <img
                      src={getKidAvatarSrc(childWalletAvatarKey)}
                      alt="Avatar"
                      className="size-full object-cover"
                    />
                    {isUploadingCreateAvatar && (
                      <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                        <div className="size-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      </div>
                    )}
                  </div>

                  {/* 2 mẫu nhanh + nút tải ảnh trên cùng 1 hàng */}
                  <div className="flex-1 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setChildWalletAvatarKey('kid_boy')}
                      className={`flex-1 h-9 px-2 rounded-xl border flex items-center justify-center gap-1.5 transition cursor-pointer text-xs font-bold ${childWalletAvatarKey === 'kid_boy'
                        ? 'border-[#007F53] bg-emerald-100/70 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-300 hover:bg-gray-50'
                        }`}
                    >
                      <img src="/kid_avatar_boy.png" alt="Bé trai" className="size-5 rounded-full object-cover" />
                      <span>Bé trai</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setChildWalletAvatarKey('kid_girl')}
                      className={`flex-1 h-9 px-2 rounded-xl border flex items-center justify-center gap-1.5 transition cursor-pointer text-xs font-bold ${childWalletAvatarKey === 'kid_girl'
                        ? 'border-[#007F53] bg-emerald-100/70 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-300 hover:bg-gray-50'
                        }`}
                    >
                      <img src="/kid_avatar_girl.png" alt="Bé gái" className="size-5 rounded-full object-cover" />
                      <span>Bé gái</span>
                    </button>

                    <label className="h-9 px-2.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-gray-50 text-gray-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0" title="Tải ảnh từ máy">
                      <FinanceIcon name="camera" size={13} className="text-emerald-600" />
                      <span>{isUploadingCreateAvatar ? '...' : 'Tải ảnh'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={isUploadingCreateAvatar}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadChildAvatar(f, false);
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Tên của bé *
                </label>
                <input
                  type="text"
                  value={childWalletName}
                  onChange={(e) => setChildWalletName(e.target.value)}
                  placeholder="VD: Bé Bo, Gia Hân, Minh Triết..."
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  required
                />
              </div>

              {/* Mode 2: Username & Password for Child */}
              {childWalletMode === 'MODE_2' && (
                <div className="p-3 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60 flex flex-col gap-2.5">
                  <span className="text-[11px] font-bold text-[#007F53] dark:text-emerald-300">
                    🔑 Tài khoản đăng nhập của bé (Kids Mode)
                  </span>
                  <div>
                    <label className="text-[11px] font-semibold text-gray-700 dark:text-slate-300 block mb-1">
                      Tên đăng nhập *
                    </label>
                    <input
                      type="text"
                      value={childUsername}
                      onChange={(e) => setChildUsername(e.target.value)}
                      placeholder="VD: bebo2015, minhtriet"
                      className="w-full h-9 px-3 rounded-xl border border-emerald-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-gray-700 dark:text-slate-300 block mb-1">
                      Mật khẩu của bé * (ít nhất 6 ký tự)
                    </label>
                    <input
                      type="password"
                      value={childPassword}
                      onChange={(e) => setChildPassword(e.target.value)}
                      placeholder="••••••"
                      className="w-full h-9 px-3 rounded-xl border border-emerald-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                      required
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                    Ngày sinh của bé
                  </label>
                  <DatePicker
                    value={childWalletBirth}
                    onChange={(val) => setChildWalletBirth(val)}
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                    Tiền ban đầu (VNĐ)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={childWalletInitialBalance ? Number(childWalletInitialBalance).toLocaleString('vi-VN') : ''}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/\D/g, '');
                      setChildWalletInitialBalance(raw);
                    }}
                    placeholder="VD: 50.000"
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Tiền tiêu vặt định kỳ hàng tuần (VNĐ)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={childWalletAllowance ? Number(childWalletAllowance.replace(/\D/g, '')).toLocaleString('vi-VN') : ''}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/\D/g, '');
                      setChildWalletAllowance(raw);
                    }}
                    placeholder="VD: 50.000, 100.000..."
                    className="w-full h-10 px-3 pr-7 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  />
                  <span className="absolute right-3 top-2.5 text-xs font-bold text-gray-400">₫</span>
                </div>
              </div>

              {/* Nguồn trích tiền tiêu vặt tuần nếu có đặt allowance */}
              {Number(childWalletAllowance || 0) > 0 && (
                <div className="p-3 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/50 flex flex-col gap-2">
                  <span className="text-[11px] font-bold text-[#007F53] dark:text-emerald-300">
                    💳 Nguồn trích tiền tiêu vặt tự động
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setChildWalletAllowanceSource('PERSONAL_ACCOUNT')}
                      className={`h-8 rounded-xl border text-[11px] font-bold transition flex items-center justify-center gap-1 cursor-pointer ${childWalletAllowanceSource === 'PERSONAL_ACCOUNT'
                        ? 'border-[#007F53] bg-emerald-100/70 text-[#007F53] dark:bg-emerald-900/60 dark:text-emerald-300'
                        : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400 bg-white dark:bg-slate-800'
                        }`}
                    >
                      <FinanceIcon name="wallet" size={12} />
                      <span>Ví cá nhân</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setChildWalletAllowanceSource('GROUP_FUND')}
                      className={`h-8 rounded-xl border text-[11px] font-bold transition flex items-center justify-center gap-1 cursor-pointer ${childWalletAllowanceSource === 'GROUP_FUND'
                        ? 'border-[#007F53] bg-emerald-100/70 text-[#007F53] dark:bg-emerald-900/60 dark:text-emerald-300'
                        : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400 bg-white dark:bg-slate-800'
                        }`}
                    >
                      <FinanceIcon name="users" size={12} />
                      <span>Quỹ chung nhóm</span>
                    </button>
                  </div>

                  {childWalletAllowanceSource === 'PERSONAL_ACCOUNT' && (
                    <select
                      value={childWalletAllowanceAccountId}
                      onChange={(e) => setChildWalletAllowanceAccountId(e.target.value)}
                      className="w-full h-8 px-2.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                    >
                      <option value="">-- Chọn ví cá nhân trích tiền hàng tuần --</option>
                      {personalAccounts.filter((a) => a.currencyCode === selectedGroup?.baseCurrency).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({Number(a.balance || 0).toLocaleString('vi-VN')} {a.currencyCode})
                        </option>
                      ))}
                    </select>
                  )}

                  {childWalletAllowanceSource === 'GROUP_FUND' && (
                    <p className="text-[10px] text-emerald-800 dark:text-emerald-400 m-0">
                      Tiền tiêu vặt sẽ được trích từ Quỹ chung nhóm (Số dư hiện tại: {(groupFund?.balance || 0).toLocaleString('vi-VN')} đ).
                    </p>
                  )}
                </div>
              )}

              {/* Mode 1: Privacy Toggle */}
              {childWalletMode === 'MODE_1' && (
                <div className="flex items-center justify-between p-3 rounded-2xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700">
                  <div>
                    <span className="text-xs font-semibold text-[#0F172A] dark:text-slate-200 block">
                      Chia sẻ số dư với nhóm
                    </span>
                    <span className="text-[10px] text-[#64748B] dark:text-slate-400 block">
                      Cho phép mọi thành viên trong nhóm nhìn thấy số dư của bé
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={childShareBalance}
                    onChange={(e) => setChildShareBalance(e.target.checked)}
                    className="size-4 accent-[#007F53] rounded cursor-pointer"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setIsChildWalletModalOpen(false)}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingChildWallet || !childWalletName.trim()}
                  className="h-9 px-5 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition disabled:opacity-50"
                >
                  {isSubmittingChildWallet ? 'Đang tạo...' : 'Tạo ví cho bé'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Edit Child Wallet */}
      {editingChildWallet && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setEditingChildWallet(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <span className="text-xl">✏️</span>
                <div>
                  <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
                    Chỉnh sửa ví trẻ em
                  </h3>
                  <p className="text-xs text-[#64748B] dark:text-slate-400 m-0">
                    Cập nhật thông tin và tiền tiêu vặt tuần cho bé {editingChildWallet.childName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingChildWallet(null)}
                className="size-8 rounded-full hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-400 hover:text-gray-700 dark:hover:text-slate-200 grid place-items-center transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleUpdateChildWallet} className="flex flex-col gap-3.5 mt-4">
              {/* Chọn Avatar cho bé - Thiết kế tinh gọn (1 hàng) */}
              <div className="p-3 rounded-2xl bg-gray-50/80 dark:bg-slate-800/60 border border-gray-200/80 dark:border-slate-700/80">
                <div className="flex items-center gap-3">
                  {/* Avatar Preview */}
                  <div className="relative size-12 rounded-full overflow-hidden border-2 border-emerald-500 shadow-xs shrink-0 flex items-center justify-center bg-gray-100">
                    <img
                      src={getKidAvatarSrc(editChildAvatarKey)}
                      alt="Avatar"
                      className="size-full object-cover"
                    />
                    {isUploadingEditAvatar && (
                      <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                        <div className="size-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      </div>
                    )}
                  </div>

                  {/* 2 mẫu nhanh + nút tải ảnh trên cùng 1 hàng */}
                  <div className="flex-1 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditChildAvatarKey('kid_boy')}
                      className={`flex-1 h-9 px-2 rounded-xl border flex items-center justify-center gap-1.5 transition cursor-pointer text-xs font-bold ${editChildAvatarKey === 'kid_boy'
                        ? 'border-[#007F53] bg-emerald-100/70 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-300 hover:bg-gray-50'
                        }`}
                    >
                      <img src="/kid_avatar_boy.png" alt="Bé trai" className="size-5 rounded-full object-cover" />
                      <span>Bé trai</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditChildAvatarKey('kid_girl')}
                      className={`flex-1 h-9 px-2 rounded-xl border flex items-center justify-center gap-1.5 transition cursor-pointer text-xs font-bold ${editChildAvatarKey === 'kid_girl'
                        ? 'border-[#007F53] bg-emerald-100/70 text-[#007F53] dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-300 hover:bg-gray-50'
                        }`}
                    >
                      <img src="/kid_avatar_girl.png" alt="Bé gái" className="size-5 rounded-full object-cover" />
                      <span>Bé gái</span>
                    </button>

                    <label className="h-9 px-2.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-gray-50 text-gray-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0" title="Tải ảnh từ máy">
                      <FinanceIcon name="camera" size={13} className="text-emerald-600" />
                      <span>{isUploadingEditAvatar ? '...' : 'Tải ảnh'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={isUploadingEditAvatar}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadChildAvatar(f, true);
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Tên của bé *
                </label>
                <input
                  type="text"
                  value={editChildName}
                  onChange={(e) => setEditChildName(e.target.value)}
                  placeholder="VD: Bé Bo, Gia Hân..."
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  required
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Ngày sinh của bé
                </label>
                <DatePicker
                  value={editChildBirth}
                  onChange={(val) => setEditChildBirth(val)}
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Tiền tiêu vặt định kỳ hàng tuần (VNĐ)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editChildAllowance ? Number(editChildAllowance.replace(/\D/g, '')).toLocaleString('vi-VN') : ''}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/\D/g, '');
                      setEditChildAllowance(raw);
                    }}
                    placeholder="VD: 50.000, 100.000..."
                    className="w-full h-10 px-3 pr-7 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  />
                  <span className="absolute right-3 top-2.5 text-xs font-bold text-gray-400">₫</span>
                </div>
              </div>

              {/* Nguồn trích tiền tiêu vặt tuần */}
              {Number(editChildAllowance || 0) > 0 && (
                <div className="p-3 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/50 flex flex-col gap-2">
                  <span className="text-[11px] font-bold text-[#007F53] dark:text-emerald-300">
                    💳 Nguồn trích tiền tiêu vặt tự động
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditChildAllowanceSource('PERSONAL_ACCOUNT')}
                      className={`h-8 rounded-xl border text-[11px] font-bold transition flex items-center justify-center gap-1 cursor-pointer ${editChildAllowanceSource === 'PERSONAL_ACCOUNT'
                        ? 'border-[#007F53] bg-emerald-100/70 text-[#007F53] dark:bg-emerald-900/60 dark:text-emerald-300'
                        : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400 bg-white dark:bg-slate-800'
                        }`}
                    >
                      <FinanceIcon name="wallet" size={12} />
                      <span>Ví cá nhân</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditChildAllowanceSource('GROUP_FUND')}
                      className={`h-8 rounded-xl border text-[11px] font-bold transition flex items-center justify-center gap-1 cursor-pointer ${editChildAllowanceSource === 'GROUP_FUND'
                        ? 'border-[#007F53] bg-emerald-100/70 text-[#007F53] dark:bg-emerald-900/60 dark:text-emerald-300'
                        : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400 bg-white dark:bg-slate-800'
                        }`}
                    >
                      <FinanceIcon name="users" size={12} />
                      <span>Quỹ chung nhóm</span>
                    </button>
                  </div>

                  {editChildAllowanceSource === 'PERSONAL_ACCOUNT' && (
                    <select
                      value={editChildAllowanceAccountId}
                      onChange={(e) => setEditChildAllowanceAccountId(e.target.value)}
                      className="w-full h-8 px-2.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                    >
                      <option value="">-- Chọn ví cá nhân trích tiền hàng tuần --</option>
                      {personalAccounts.filter((a) => a.currencyCode === selectedGroup?.baseCurrency).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({Number(a.balance || 0).toLocaleString('vi-VN')} {a.currencyCode})
                        </option>
                      ))}
                    </select>
                  )}

                  {editChildAllowanceSource === 'GROUP_FUND' && (
                    <p className="text-[10px] text-emerald-800 dark:text-emerald-400 m-0">
                      Tiền tiêu vặt sẽ được trích từ Quỹ chung nhóm (Số dư hiện tại: {(groupFund?.balance || 0).toLocaleString('vi-VN')} đ).
                    </p>
                  )}
                </div>
              )}

              {/* Thông tin tài khoản con & Đổi mật khẩu (Mode 2) */}
              {(editingChildWallet.userId || editingChildWallet.childUsername) && (
                <div className="p-3 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-bold text-[#007F53] dark:text-emerald-300 block">
                      Tài khoản đăng nhập của con
                    </span>
                    <span className="text-xs font-bold text-gray-800 dark:text-slate-100 block">
                      @{editingChildWallet.childUsername || 'Tài khoản liên kết'}
                    </span>
                    <span className="text-[10px] text-gray-500 dark:text-slate-400 block mt-0.5">
                      Bé dùng tài khoản này để đăng nhập vào app Finora
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setResetPassWallet(editingChildWallet);
                      setNewChildPassword('');
                    }}
                    className="h-8 px-3 rounded-xl border border-emerald-500 bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-slate-700 transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-2xs"
                  >
                    <FinanceIcon name="lock" size={12} />
                    <span>Đổi mật khẩu</span>
                  </button>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setEditingChildWallet(null)}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingEditChildWallet || !editChildName.trim()}
                  className="h-9 px-5 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition disabled:opacity-50"
                >
                  {isSubmittingEditChildWallet ? 'Đang lưu...' : 'Lưu thay đổi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Đặt lại mật khẩu cho con */}
      {resetPassWallet && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setResetPassWallet(null)}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
                Đổi mật khẩu cho bé
              </h3>
              <button
                type="button"
                onClick={() => setResetPassWallet(null)}
                className="size-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mb-4">
              Đặt lại mật khẩu cho bé <strong className="text-emerald-700 dark:text-emerald-400">{resetPassWallet.childName}</strong> (Tài khoản: @{resetPassWallet.childUsername}).
            </p>

            <form onSubmit={handleResetChildPassword} className="flex flex-col gap-3.5">
              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Mật khẩu mới của con * (ít nhất 6 ký tự)
                </label>
                <input
                  type="password"
                  value={newChildPassword}
                  onChange={(e) => setNewChildPassword(e.target.value)}
                  placeholder="••••••"
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  required
                  minLength={6}
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setResetPassWallet(null)}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingResetPass || !newChildPassword || newChildPassword.length < 6}
                  className="h-9 px-5 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingResetPass ? 'Đang cập nhật...' : 'Xác nhận đổi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 7: Deposit Child Wallet Modal */}
      {depositTargetWallet && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setDepositTargetWallet(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
              Nạp tiền vào ví của bé {depositTargetWallet.childName}
            </h3>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 mb-4">
              Số dư hiện tại của bé: <strong>{(depositTargetWallet.balance || 0).toLocaleString('vi-VN')} đ</strong>
            </p>

            <form onSubmit={handleDepositChildWallet} className="flex flex-col gap-3.5">
              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Nguồn tiền nạp *
                </label>
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => setDepositSource('PERSONAL_ACCOUNT')}
                    className={`h-9 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 ${depositSource === 'PERSONAL_ACCOUNT'
                      ? 'border-[#007F53] bg-emerald-50 text-[#007F53] dark:bg-emerald-950 dark:text-emerald-300'
                      : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400'
                      }`}
                  >
                    <FinanceIcon name="wallet" size={13} />
                    <span>Ví cá nhân</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepositSource('GROUP_FUND')}
                    className={`h-9 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 ${depositSource === 'GROUP_FUND'
                      ? 'border-[#007F53] bg-emerald-50 text-[#007F53] dark:bg-emerald-950 dark:text-emerald-300'
                      : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400'
                      }`}
                  >
                    <FinanceIcon name="users" size={13} />
                    <span>Quỹ chung nhóm</span>
                  </button>
                </div>

                {depositSource === 'PERSONAL_ACCOUNT' && (
                  <select
                    value={depositSourceAccountId}
                    onChange={(e) => setDepositSourceAccountId(e.target.value)}
                    required
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  >
                    <option value="">-- Chọn ví cá nhân để trừ tiền --</option>
                    {personalAccounts.filter((a) => a.currencyCode === selectedGroup?.baseCurrency).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({Number(a.balance || 0).toLocaleString('vi-VN')} {a.currencyCode})
                      </option>
                    ))}
                  </select>
                )}

                {depositSource === 'GROUP_FUND' && (
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400 m-0 p-2 rounded-xl bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700">
                    Số dư quỹ nhóm: <strong>{(groupFund?.balance || 0).toLocaleString('vi-VN')} {groupFund?.currency || selectedGroup?.baseCurrency}</strong> (Khoản nạp sẽ được ghi nhận vào lịch sử chi tiêu của nhóm).
                  </p>
                )}
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Số tiền nạp (VNĐ) *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={depositAmount ? Number(depositAmount).toLocaleString('vi-VN') : ''}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/\D/g, '')
                    setDepositAmount(raw)
                  }}
                  placeholder="VD: 50.000, 100.000"
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  required
                  autoFocus
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Ghi chú / Lý do nạp
                </label>
                <input
                  type="text"
                  value={depositNote}
                  onChange={(e) => setDepositNote(e.target.value)}
                  placeholder="VD: Thưởng điểm 10 môn Toán, Tiền tiêu vặt tuần..."
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setDepositTargetWallet(null)}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingDeposit || !depositAmount}
                  className="h-9 px-5 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition disabled:opacity-50"
                >
                  {isSubmittingDeposit ? 'Đang nạp...' : 'Xác nhận nạp tiền'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 8: Lightbox Xem ảnh phóng to */}
      {lightboxImageUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-md transition-all cursor-zoom-out"
          onClick={() => setLightboxImageUrl(null)}
        >
          {/* Top Actions: Download & Close */}
          <div
            className="fixed top-4 right-4 z-50 flex items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={(e) => handleDownloadFile(e, lightboxImageUrl, 'image.png')}
              className="h-9 px-3.5 rounded-full bg-white/20 hover:bg-white/35 text-white text-xs font-semibold flex items-center gap-1.5 transition backdrop-blur-sm shadow-lg cursor-pointer"
              title="Tải ảnh về máy"
            >
              <FinanceIcon name="download" size={15} />
              <span>Tải về</span>
            </button>
            <button
              type="button"
              onClick={() => setLightboxImageUrl(null)}
              className="size-9 rounded-full bg-white/20 hover:bg-white/35 text-white grid place-items-center transition backdrop-blur-sm shadow-lg cursor-pointer"
              title="Đóng (Esc)"
            >
              <FinanceIcon name="close" size={16} />
            </button>
          </div>

          <div className="relative max-w-5xl max-h-[90vh] flex flex-col items-center">
            <img
              src={lightboxImageUrl}
              alt="Ảnh phóng to"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[85vh] rounded-2xl object-contain shadow-2xl border border-white/10 select-none"
            />
          </div>
        </div>
      )}

      {/* Modal 9: Spend Requests & Lịch sử chi tiêu (chỉ mở khi không mở modal Thêm chi tiêu) */}
      {selectedWalletForRequests && !isSpendRequestModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setSelectedWalletForRequests(null)}
        >
          <div
            className="w-full max-w-2xl rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800 flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <span className="text-xl">💰</span>
                <div>
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">
                    Ví của bé {selectedWalletForRequests.childName}
                  </h3>
                  <span className="text-[11px] text-[#64748B] dark:text-slate-400">
                    Số dư: <strong>{(selectedWalletForRequests.balance || 0).toLocaleString('vi-VN')} đ</strong>
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRequestAmount('');
                    setRequestDescription('');
                    setSelectedSpendCategory('');
                    setIsSpendRequestModalOpen(true);
                  }}
                  className="h-8 px-3 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <FinanceIcon name="plus" size={13} />
                  <span>{isChildAccount ? 'Xin tiền' : 'Ghi chi tiêu'}</span>
                </button>
              </div>
            </div>

            {/* Tabs phân biệt: Yêu cầu xin tiền (chỉ ví có tài khoản bé) VS Lịch sử thu & chi */}
            <div className="flex gap-2 border-b border-gray-100 dark:border-slate-800 pt-2 pb-2">
              {(selectedWalletForRequests.userId || selectedWalletForRequests.childUsername) && (
                <button
                  type="button"
                  onClick={() => setRequestsModalTab('REQUESTS')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${requestsModalTab === 'REQUESTS'
                    ? 'bg-emerald-100 text-[#007F53] dark:bg-emerald-950 dark:text-emerald-300'
                    : 'text-gray-500 hover:text-gray-800 dark:hover:text-slate-200'
                    }`}
                >
                  Yêu cầu xin tiền ({spendRequests.filter(r => r.description?.startsWith('[MONEY_REQUEST] ') || r.status === 'PENDING').length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setRequestsModalTab('SPENDS')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${(!(selectedWalletForRequests.userId || selectedWalletForRequests.childUsername) || requestsModalTab === 'SPENDS')
                  ? 'bg-emerald-100 text-[#007F53] dark:bg-emerald-950 dark:text-emerald-300'
                  : 'text-gray-500 hover:text-gray-800 dark:hover:text-slate-200'
                  }`}
              >
                Lịch sử thu & chi ({spendRequests.filter(r => !r.description?.startsWith('[MONEY_REQUEST] ') && r.status !== 'PENDING').length})
              </button>
            </div>

            {/* List Spend Requests / Spends */}
            <div className="flex-1 overflow-y-auto py-3 flex flex-col gap-2.5">
              {isLoadingSpendRequests ? (
                <div className="p-8 text-center text-xs text-[#64748B]">Đang tải dữ liệu...</div>
              ) : (() => {
                const isParentManagedOnly = !selectedWalletForRequests.userId && !selectedWalletForRequests.childUsername;
                const isRequestsTab = !isParentManagedOnly && requestsModalTab === 'REQUESTS';
                const displayedList = spendRequests.filter((req) =>
                  isRequestsTab
                    ? req.description?.startsWith('[MONEY_REQUEST] ') || req.status === 'PENDING'
                    : !req.description?.startsWith('[MONEY_REQUEST] ') && req.status !== 'PENDING'
                );

                if (displayedList.length === 0) {
                  return (
                    <div className="p-8 text-center text-xs text-[#64748B] dark:text-slate-400 rounded-2xl bg-gray-50 dark:bg-[#0B0F19] border border-dashed border-gray-200 dark:border-slate-900">
                      {isRequestsTab ? 'Chưa có yêu cầu xin tiền nào từ bé.' : 'Chưa có lịch sử thu chi nào của bé.'}
                    </div>
                  );
                }

                return displayedList.map((req) => {
                  const isDeposit = req.description?.startsWith('[INCOME_DEPOSIT] ');
                  const isChoreReward = req.description?.startsWith('[INCOME_CHORE] ');
                  const isGiftIncome = req.description?.startsWith('[INCOME_GIFT] ');
                  const isIncome = isDeposit || isChoreReward || isGiftIncome;

                  const cleanDesc = req.description
                    ?.replace(/^\[MONEY_REQUEST\]\s*/, '')
                    ?.replace(/^\[INCOME_DEPOSIT\]\s*/, '')
                    ?.replace(/^\[INCOME_CHORE\]\s*/, '')
                    ?.replace(/^\[INCOME_GIFT\]\s*/, '') || '';

                  // Icon đại diện
                  const iconKind = isDeposit ? 'wallet' : isChoreReward ? 'plus' : isGiftIncome ? 'gift' : resolveCategoryIconName(undefined, 'EXPENSE', cleanDesc);
                  const iconBg = isIncome
                    ? 'bg-emerald-50 text-emerald-600 border border-emerald-200/50 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800/40'
                    : 'bg-rose-50 text-rose-500 border border-rose-200/50 dark:bg-[#1f151c] dark:text-[#ff758f] dark:border-rose-900/40';

                  return (
                    <div
                      key={req.id}
                      className="p-3.5 rounded-2xl bg-[#F8FAFC] dark:bg-[#111827] border border-[#E2E8F0] dark:border-slate-800/80 flex items-center justify-between gap-3 shadow-2xs"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className={`size-10 rounded-2xl grid place-items-center shrink-0 ${iconBg}`}>
                          {isChoreReward ? '⭐' : isDeposit ? '💰' : isGiftIncome ? '🎁' : <FinanceIcon name={iconKind} size={18} />}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className={`text-sm font-bold whitespace-nowrap ${isIncome && !isRequestsTab ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#0F172A] dark:text-slate-100'}`}>
                              {!isRequestsTab && isIncome ? '+' : !isRequestsTab ? '-' : ''}{(req.amount || 0).toLocaleString('vi-VN')} đ
                            </strong>
                            {isRequestsTab ? (
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap shrink-0 border ${req.status === 'APPROVED'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40'
                                  : req.status === 'REJECTED'
                                    ? 'bg-rose-50 text-rose-600 border-rose-200 dark:bg-[#1f151c] dark:text-[#ff758f] dark:border-rose-900/40'
                                    : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40'
                                  }`}
                              >
                                {req.status === 'APPROVED' ? 'Đã duyệt' : req.status === 'REJECTED' ? 'Từ chối' : 'Chờ bố mẹ duyệt'}
                              </span>
                            ) : (
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap shrink-0 border ${isIncome
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40'
                                  : 'bg-rose-50 text-rose-600 border-rose-200 dark:bg-[#1f151c] dark:text-[#ff758f] dark:border-rose-900/40'
                                  }`}
                              >
                                {isDeposit ? 'Nạp tiền vào ví' : isChoreReward ? 'Thưởng nhiệm vụ' : isGiftIncome ? 'Tiền người thân cho' : 'Đã chi tiêu'}
                              </span>
                            )}
                            {/* Chỉ hiển thị người duyệt / người từ chối cho các yêu cầu xin tiền hoặc nạp tiền/thưởng nhiệm vụ được phê duyệt, không hiển thị cho các khoản chi tiêu thông thường của bé */}
                            {!isDeposit && !isChoreReward && !isGiftIncome && !isRequestsTab ? null : (
                              <>
                                {req.status === 'APPROVED' && req.respondedByUserName && (
                                  <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800/40 whitespace-nowrap">
                                    {isDeposit ? `✓ Nạp bởi: ${req.respondedByUserName}` : isChoreReward ? `✓ Thưởng: ${req.respondedByUserName}` : `✓ Duyệt: ${req.respondedByUserName}`}
                                  </span>
                                )}
                                {req.status === 'REJECTED' && req.respondedByUserName && (
                                  <span className="text-[10px] text-rose-600 dark:text-rose-400 font-semibold bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-800/40 whitespace-nowrap">
                                    ✕ Từ chối: {req.respondedByUserName}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                          <p className="text-xs text-gray-700 dark:text-slate-300 font-medium m-0 mt-1 truncate">
                            {cleanDesc}
                          </p>
                          {req.imageKey && (
                            <a
                              href={userApi.getAvatarUrl(req.imageKey)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 inline-block text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                            >
                              {req.thumbnailKey && (
                                <LazyMediaImage src={req.thumbnailKey} alt=""
                                  className="mb-1 size-12 rounded object-cover" />
                              )}
                              Xem ảnh hóa đơn
                            </a>
                          )}
                          {req.rejectionReason && (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 m-0 mt-0.5">
                              Lý do từ chối: {req.rejectionReason}
                            </p>
                          )}
                          <span className="text-[10px] text-gray-400 mt-1 block">
                            {new Date(req.createdAt).toLocaleDateString('vi-VN', {
                              hour: '2-digit',
                              minute: '2-digit',
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                            })}
                          </span>
                        </div>
                      </div>

                      {/* Parents Action (Only for family members and PENDING) */}
                      {!isChildAccount && req.status === 'PENDING' && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleOpenApproveMoneyRequest(req)}
                            className="h-8 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition shadow-2xs flex items-center gap-1 cursor-pointer"
                          >
                            <span>Duyệt cấp</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingRequestId(req.id);
                              setRejectionReason('');
                            }}
                            className="h-8 px-3 rounded-xl border border-rose-300 hover:bg-rose-50 text-rose-600 text-xs font-bold transition cursor-pointer"
                          >
                            <span>Từ chối</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>

            {/* Close footer */}
            <div className="pt-3 border-t border-gray-100 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedWalletForRequests(null)}
                className="h-8 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 10: Create Spend Request / Record Spend for Child */}
      {isSpendRequestModalOpen && selectedWalletForRequests && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => {
            setIsSpendRequestModalOpen(false);
            setSelectedWalletForRequests(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
              {isChildAccount ? 'Xin tiền bố mẹ' : `Ghi khoản chi cho ví của bé ${selectedWalletForRequests.childName}`}
            </h3>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 mb-4">
              {isChildAccount
                ? 'Yêu cầu sẽ được gửi đến bố mẹ trong nhóm gia đình để phê duyệt.'
                : 'Khoản chi tiêu sẽ được trừ trực tiếp vào số dư ví của bé và lưu vào lịch sử thu chi.'}
            </p>

            <form onSubmit={handleCreateSpendRequest} className="flex flex-col gap-3.5">
              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Số tiền {isChildAccount ? 'cần xin' : 'chi tiêu'} (VNĐ) *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={requestAmount ? Number(requestAmount).toLocaleString('vi-VN') : ''}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/\D/g, '');
                    setRequestAmount(raw);
                  }}
                  placeholder="VD: 20.000, 50.000"
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  required
                  autoFocus
                />
              </div>

              {!isChildAccount && (
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                    Danh mục chi tiêu
                  </label>
                  <select
                    value={selectedSpendCategory}
                    onChange={(e) => setSelectedSpendCategory(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  >
                    <option value="">-- Chọn danh mục (hoặc để mặc định) --</option>
                    {categoriesList.filter((c) => (c.kind || c.type) !== 'INCOME').map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  {isChildAccount ? 'Mục đích sử dụng / Lý do xin tiền *' : 'Nội dung chi tiêu (bé mua gì, ăn uống gì...) *'}
                </label>
                <input
                  type="text"
                  value={requestDescription}
                  onChange={(e) => setRequestDescription(e.target.value)}
                  placeholder={isChildAccount ? 'VD: Mua sách vở, Mua bút màu...' : 'VD: Mua trà sữa, Mua đồ chơi, Ăn sáng...'}
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsSpendRequestModalOpen(false);
                    setSelectedWalletForRequests(null);
                  }}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingSpendRequest || !requestAmount || !requestDescription.trim()}
                  className="h-9 px-5 rounded-xl bg-[#007F53] text-xs font-bold text-white hover:bg-[#004D3B] transition disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingSpendRequest
                    ? 'Đang lưu...'
                    : isChildAccount
                      ? 'Gửi yêu cầu'
                      : 'Ghi chi tiêu cho bé'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 11: Rejection Reason Dialog */}
      {rejectingRequestId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setRejectingRequestId(null)}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 p-5 shadow-2xl border border-rose-200 dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-sm font-bold text-rose-600 m-0 mb-1">Từ chối yêu cầu xin tiền</h4>
            <p className="text-xs text-gray-600 dark:text-slate-400 mb-3">
              Nhập lý do bố mẹ từ chối để bé nắm được:
            </p>
            <form onSubmit={handleRejectSpendRequest} className="flex flex-col gap-3">
              <input
                type="text"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="VD: Khoản này chưa cần thiết, tuần này đã dùng quá hạn mức..."
                className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                required
                autoFocus
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectingRequestId(null)}
                  className="h-8 px-3 rounded-lg border text-xs"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="h-8 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs"
                >
                  Xác nhận từ chối
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 12: Nhiệm vụ của bé (Chores) */}
      {selectedWalletForChores && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setSelectedWalletForChores(null)}
        >
          <div
            className="w-full max-w-2xl rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800 flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <span className="text-xl">⭐</span>
                <div>
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">
                    Nhiệm vụ của bé {selectedWalletForChores.childName}
                  </h3>
                  <span className="text-[11px] text-[#64748B] dark:text-slate-400">
                    Hoàn thành việc nhà để nhận thưởng vào ví
                  </span>
                </div>
              </div>
              {!isChildAccount && (
                <button
                  type="button"
                  onClick={() => setIsCreateChoreModalOpen(true)}
                  className="h-8 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-xs font-bold text-white transition flex items-center gap-1.5 shadow-2xs"
                >
                  <FinanceIcon name="plus" size={13} />
                  <span>Giao nhiệm vụ</span>
                </button>
              )}
            </div>

            {/* List Chores */}
            <div className="flex-1 overflow-y-auto py-3 flex flex-col gap-2.5">
              {isLoadingChores ? (
                <div className="p-8 text-center text-xs text-[#64748B]">Đang tải danh sách nhiệm vụ...</div>
              ) : walletChores.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#64748B] dark:text-slate-400 rounded-2xl bg-gray-50 dark:bg-[#0B0F19] border border-dashed border-gray-200 dark:border-slate-800 flex flex-col items-center gap-2">
                  <span>Chưa có nhiệm vụ nào được giao cho bé.</span>
                  {!isChildAccount && (
                    <button
                      type="button"
                      onClick={() => setIsCreateChoreModalOpen(true)}
                      className="mt-1 h-7 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition"
                    >
                      + Giao nhiệm vụ đầu tiên
                    </button>
                  )}
                </div>
              ) : (
                walletChores.map((chore) => {
                  const iconUrl = resolveChoreIconUrl(chore.icon, chore.id || chore.title);
                  return (
                    <div
                      key={chore.id}
                      className="p-3.5 rounded-2xl bg-[#F8FAFC] dark:bg-slate-800/80 border border-[#E2E8F0] dark:border-slate-700/60 flex items-center justify-between gap-3 shadow-2xs"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span className="size-11 shrink-0 grid place-items-center rounded-xl bg-white dark:bg-slate-700 border border-gray-200 dark:border-slate-600 p-1 shadow-2xs overflow-hidden">
                          <img src={iconUrl} alt="chore icon" className="size-full object-contain" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <strong className="text-sm font-bold text-[#0F172A] dark:text-slate-100">
                              {chore.title}
                            </strong>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${chore.status === 'APPROVED'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : chore.status === 'SUBMITTED'
                                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                                  : chore.status === 'REJECTED'
                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                    : chore.status === 'FAILED'
                                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                                      : 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                            >
                              {chore.status === 'APPROVED'
                                ? 'Đã duyệt thưởng'
                                : chore.status === 'SUBMITTED'
                                  ? 'Bé đã làm xong'
                                  : chore.status === 'REJECTED'
                                    ? 'Cần làm lại'
                                    : chore.status === 'FAILED'
                                      ? 'Không thành công'
                                      : 'Đang thực hiện'}
                            </span>
                            {chore.status === 'APPROVED' && chore.approvedByUserName && (
                              <span className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap shrink-0 border border-emerald-200 dark:border-emerald-800/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                                ✓ Duyệt: {chore.approvedByUserName}
                              </span>
                            )}
                          </div>
                          {chore.description && (
                            <p className="text-xs text-gray-600 dark:text-slate-400 m-0 mt-0.5 truncate">
                              {chore.description}
                            </p>
                          )}
                          <div className="flex items-center gap-2 mt-1 text-[11px]">
                            <span className="font-bold text-amber-600 dark:text-amber-400">
                              Thưởng: +{(chore.rewardAmount || 0).toLocaleString('vi-VN')} đ
                            </span>
                            {chore.dueDate && (
                              <span className="text-gray-400">
                                · Hạn: {chore.dueDate}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Actions for chores */}
                      {!isChildAccount && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {chore.status === 'SUBMITTED' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleApproveChore(chore)}
                                className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition shadow-2xs"
                              >
                                Duyệt thưởng
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingChoreId(chore.id);
                                  setRejectActionType('RETRY');
                                  setChoreRejectReason('');
                                }}
                                className="h-7 px-2 rounded-lg border border-amber-300 hover:bg-amber-50 text-amber-700 text-[11px] font-bold transition"
                              >
                                Làm lại
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingChoreId(chore.id);
                                  setRejectActionType('FAILED');
                                  setChoreRejectReason('');
                                }}
                                className="h-7 px-2 rounded-lg border border-rose-300 hover:bg-rose-50 text-rose-600 text-[11px] font-bold transition"
                              >
                                Không đạt
                              </button>
                            </>
                          )}
                          {chore.status === 'ASSIGNED' && (
                            <button
                              type="button"
                              onClick={() => handleApproveChore(chore)}
                              title="Xác nhận hoàn thành & thưởng ngay cho bé"
                              className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition shadow-2xs"
                            >
                              Đã xong & Thưởng
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteChore(chore)}
                            title="Xóa nhiệm vụ"
                            className="size-7 rounded-lg text-rose-500 hover:bg-rose-50 grid place-items-center transition"
                          >
                            <FinanceIcon name="delete" size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Close footer */}
            <div className="pt-3 border-t border-gray-100 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedWalletForChores(null)}
                className="h-8 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 13: Giao nhiệm vụ mới cho bé */}
      {isCreateChoreModalOpen && selectedWalletForChores && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setIsCreateChoreModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
              Giao nhiệm vụ cho bé {selectedWalletForChores.childName}
            </h3>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 mb-4">
              Khuyến khích bé làm việc nhà để rèn luyện thói quen và nhận thưởng
            </p>

            <form onSubmit={handleCreateChore} className="flex flex-col gap-3">
              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Tên nhiệm vụ *
                </label>
                <input
                  type="text"
                  value={choreTitle}
                  onChange={(e) => setChoreTitle(e.target.value)}
                  placeholder="VD: Dọn dẹp phòng ngủ, Rửa bát sau bữa tối, Đạt điểm 10..."
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  required
                  autoFocus
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Mô tả chi tiết (tùy chọn)
                </label>
                <input
                  type="text"
                  value={choreDescription}
                  onChange={(e) => setChoreDescription(e.target.value)}
                  placeholder="VD: Quét nhà sạch sẽ và cất gọn đồ chơi vào thùng"
                  className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                    Tiền thưởng (VNĐ) *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={choreReward ? Number(choreReward).toLocaleString('vi-VN') : ''}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/\D/g, '')
                      setChoreReward(raw)
                    }}
                    placeholder="VD: 10.000, 20.000"
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                    required
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                    Hạn hoàn thành
                  </label>
                  <DatePicker
                    value={choreDueDate}
                    onChange={(val) => setChoreDueDate(val)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                    Tần suất
                  </label>
                  <select
                    value={choreFrequency}
                    onChange={(e) => setChoreFrequency(e.target.value as any)}
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  >
                    <option value="ONCE">Một lần</option>
                    <option value="DAILY">Hàng ngày</option>
                    <option value="WEEKLY">Hàng tuần</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                    Độ khó
                  </label>
                  <select
                    value={choreDifficulty}
                    onChange={(e) => setChoreDifficulty(e.target.value as any)}
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  >
                    <option value="EASY">Dễ ⭐</option>
                    <option value="MEDIUM">Vừa ⭐⭐</option>
                    <option value="HARD">Khó ⭐⭐⭐</option>
                  </select>
                </div>
              </div>

              {/* Chọn Biểu tượng nhiệm vụ */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block">
                    Biểu tượng nhiệm vụ
                  </label>
                  <span className="text-[11px] text-gray-400 dark:text-slate-400">
                    {choreSelectedIcon ? 'Đã chọn biểu tượng' : 'Tự động chọn ngẫu nhiên'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setChoreSelectedIcon(null)}
                    className={`h-11 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${choreSelectedIcon === null
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 ring-2 ring-amber-500/20'
                      : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-600 dark:text-slate-400 hover:border-gray-300'
                      }`}
                  >
                    <span>🎲</span>
                    <span>Ngẫu nhiên</span>
                  </button>
                  {CHORE_ICONS.map((ic) => {
                    const isSelected = choreSelectedIcon === ic.key;
                    return (
                      <button
                        key={ic.key}
                        type="button"
                        onClick={() => setChoreSelectedIcon(ic.key)}
                        title={ic.name}
                        className={`size-11 rounded-xl border p-1.5 flex items-center justify-center transition cursor-pointer overflow-hidden ${isSelected
                          ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 ring-2 ring-amber-500/20'
                          : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-gray-300'
                          }`}
                      >
                        <img src={ic.url} alt={ic.name} className="size-full object-contain" />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateChoreModalOpen(false)}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingChore || !choreTitle.trim() || !choreReward}
                  className="h-9 px-5 rounded-xl bg-amber-600 hover:bg-amber-700 text-xs font-bold text-white transition disabled:opacity-50"
                >
                  {isSubmittingChore ? 'Đang lưu...' : 'Giao nhiệm vụ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 14: Chore Reject Feedback */}
      {rejectingChoreId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setRejectingChoreId(null)}
        >
          <div
            className={`w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 p-5 shadow-2xl border ${rejectActionType === 'FAILED' ? 'border-rose-200 dark:border-rose-900/40' : 'border-amber-200 dark:border-amber-900/40'
              }`}
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className={`text-sm font-bold m-0 mb-1 ${rejectActionType === 'FAILED' ? 'text-rose-600' : 'text-amber-600'}`}>
              {rejectActionType === 'FAILED' ? 'Đánh dấu không thành công' : 'Yêu cầu bé làm lại'}
            </h4>
            <p className="text-xs text-gray-600 dark:text-slate-400 mb-3">
              {rejectActionType === 'FAILED'
                ? 'Nhập lý do nhiệm vụ không đạt để bé rút kinh nghiệm:'
                : 'Nhập lời nhắn nhắc nhở để bé sửa lại:'}
            </p>
            <form onSubmit={handleRejectChore} className="flex flex-col gap-3">
              <input
                type="text"
                value={choreRejectReason}
                onChange={(e) => setChoreRejectReason(e.target.value)}
                placeholder={rejectActionType === 'FAILED' ? 'VD: Quá hạn hoặc chưa đạt yêu cầu...' : 'VD: Con nhớ lau thêm mặt bàn nữa nhé...'}
                className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                required
                autoFocus
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectingChoreId(null)}
                  className="h-8 px-3 rounded-lg border text-xs"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className={`h-8 px-4 rounded-lg text-white font-bold text-xs ${rejectActionType === 'FAILED' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
                    }`}
                >
                  {rejectActionType === 'FAILED' ? 'Xác nhận không đạt' : 'Gửi yêu cầu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 15: Chọn nguồn tiền duyệt thưởng nhiệm vụ */}
      {approvingChoreItem && selectedWalletForChores && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setApprovingChoreItem(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
              Duyệt thưởng nhiệm vụ cho bé {selectedWalletForChores.childName}
            </h3>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 mb-4">
              Nhiệm vụ: <strong>{approvingChoreItem.title}</strong> · Tiền thưởng: <strong className="text-amber-600 font-bold">+{(approvingChoreItem.rewardAmount || 0).toLocaleString('vi-VN')} đ</strong>
            </p>

            <form onSubmit={handleConfirmApproveChore} className="flex flex-col gap-3.5">
              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Nguồn tiền chi trả phần thưởng *
                </label>
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => setChoreSource('PERSONAL_ACCOUNT')}
                    className={`h-9 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${choreSource === 'PERSONAL_ACCOUNT'
                      ? 'border-[#007F53] bg-emerald-50 text-[#007F53] dark:bg-emerald-950 dark:text-emerald-300'
                      : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400'
                      }`}
                  >
                    <FinanceIcon name="wallet" size={13} />
                    <span>Ví cá nhân</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChoreSource('GROUP_FUND')}
                    className={`h-9 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${choreSource === 'GROUP_FUND'
                      ? 'border-[#007F53] bg-emerald-50 text-[#007F53] dark:bg-emerald-950 dark:text-emerald-300'
                      : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400'
                      }`}
                  >
                    <FinanceIcon name="users" size={13} />
                    <span>Quỹ chung nhóm</span>
                  </button>
                </div>

                {choreSource === 'PERSONAL_ACCOUNT' && (
                  <select
                    value={choreSourceAccountId}
                    onChange={(e) => setChoreSourceAccountId(e.target.value)}
                    required
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  >
                    <option value="">-- Chọn ví cá nhân để trừ tiền thưởng --</option>
                    {personalAccounts.filter((a) => a.currencyCode === selectedGroup?.baseCurrency).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({Number(a.balance || 0).toLocaleString('vi-VN')} {a.currencyCode})
                      </option>
                    ))}
                  </select>
                )}

                {choreSource === 'GROUP_FUND' && (
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400 m-0 p-2.5 rounded-xl bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700">
                    Số dư quỹ nhóm: <strong>{(groupFund?.balance || 0).toLocaleString('vi-VN')} {groupFund?.currency || selectedGroup?.baseCurrency}</strong> (Khoản thưởng sẽ được ghi nhận vào lịch sử chi tiêu của nhóm).
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setApprovingChoreItem(null)}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingApproveChore || (choreSource === 'PERSONAL_ACCOUNT' && !choreSourceAccountId)}
                  className="h-9 px-5 rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700 transition disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingApproveChore ? 'Đang duyệt...' : 'Xác nhận thưởng cho bé'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 16: Chọn ví cấp tiền khi duyệt yêu cầu xin tiền */}
      {approvingMoneyRequestItem && selectedWalletForRequests && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setApprovingMoneyRequestItem(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-[#E2E8F0] dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100 m-0">
              Duyệt cấp tiền cho bé {selectedWalletForRequests.childName}
            </h3>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 mb-4">
              Mục đích xin tiền: <strong>{approvingMoneyRequestItem.description?.replace(/^\[MONEY_REQUEST\]\s*/, '')}</strong> · Số tiền: <strong className="text-emerald-700 font-bold">{(approvingMoneyRequestItem.amount || 0).toLocaleString('vi-VN')} đ</strong>
            </p>

            <form onSubmit={handleConfirmApproveMoneyRequest} className="flex flex-col gap-3.5">
              <div>
                <label className="text-xs font-semibold text-[#0F172A] dark:text-slate-300 block mb-1">
                  Nguồn tiền chi trả *
                </label>
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => setApprovalSource('PERSONAL_ACCOUNT')}
                    className={`h-9 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${approvalSource === 'PERSONAL_ACCOUNT'
                      ? 'border-[#007F53] bg-emerald-50 text-[#007F53] dark:bg-emerald-950 dark:text-emerald-300'
                      : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400'
                      }`}
                  >
                    <FinanceIcon name="wallet" size={13} />
                    <span>Ví cá nhân</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setApprovalSource('GROUP_FUND')}
                    className={`h-9 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${approvalSource === 'GROUP_FUND'
                      ? 'border-[#007F53] bg-emerald-50 text-[#007F53] dark:bg-emerald-950 dark:text-emerald-300'
                      : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400'
                      }`}
                  >
                    <FinanceIcon name="users" size={13} />
                    <span>Quỹ chung nhóm</span>
                  </button>
                </div>

                {approvalSource === 'PERSONAL_ACCOUNT' && (
                  <select
                    value={approvalSourceAccountId}
                    onChange={(e) => setApprovalSourceAccountId(e.target.value)}
                    required
                    className="w-full h-10 px-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
                  >
                    <option value="">-- Chọn ví cá nhân để thanh toán --</option>
                    {personalAccounts.filter((a) => a.currencyCode === selectedGroup?.baseCurrency).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({Number(a.balance || 0).toLocaleString('vi-VN')} {a.currencyCode})
                      </option>
                    ))}
                  </select>
                )}

                {approvalSource === 'GROUP_FUND' && (
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400 m-0 p-2.5 rounded-xl bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700">
                    Số dư quỹ nhóm: <strong>{(groupFund?.balance || 0).toLocaleString('vi-VN')} {groupFund?.currency || selectedGroup?.baseCurrency}</strong> (Khoản cấp sẽ được ghi nhận vào lịch sử chi tiêu của nhóm).
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setApprovingMoneyRequestItem(null)}
                  className="h-9 px-4 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingApproveMoneyRequest || (approvalSource === 'PERSONAL_ACCOUNT' && !approvalSourceAccountId)}
                  className="h-9 px-5 rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700 transition disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingApproveMoneyRequest ? 'Đang cấp...' : 'Xác nhận cấp tiền cho bé'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: View who reacted to message */}
      {viewingReactionModalMessage && (() => {
        const reactionsList = viewingReactionModalMessage.reactions || [];
        const uniqueEmojis = Array.from(new Set(reactionsList.map((r) => r.reaction)));
        const filteredList = reactionModalTab === 'ALL'
          ? reactionsList
          : reactionsList.filter((r) => r.reaction === reactionModalTab);

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-fadeIn"
            onClick={() => setViewingReactionModalMessage(null)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-[#242526] text-white p-4 shadow-2xl border border-gray-700/60"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-3">
                <h4 className="text-sm font-bold text-white m-0">
                  Cảm xúc về tin nhắn
                </h4>
                <button
                  type="button"
                  onClick={() => setViewingReactionModalMessage(null)}
                  className="size-7 rounded-full grid place-items-center bg-[#3a3b3c] text-gray-300 hover:text-white hover:bg-[#4e4f50] transition"
                >
                  ✕
                </button>
              </div>

              {/* Tabs list: "Tất cả N", "😆 N", etc. */}
              <div className="flex items-center gap-4 border-b border-gray-700/80 mb-3 px-1 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setReactionModalTab('ALL')}
                  className={`pb-2.5 text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap border-b-2 ${reactionModalTab === 'ALL'
                    ? 'border-blue-500 text-blue-400'
                    : 'border-transparent text-gray-400 hover:text-gray-200'
                    }`}
                >
                  <span>Tất cả</span>
                  <span>{reactionsList.length}</span>
                </button>
                {uniqueEmojis.map((emoji) => {
                  const count = reactionsList.filter((r) => r.reaction === emoji).length;
                  return (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => setReactionModalTab(emoji)}
                      className={`pb-2.5 text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap border-b-2 ${reactionModalTab === emoji
                        ? 'border-blue-500 text-blue-400'
                        : 'border-transparent text-gray-400 hover:text-gray-200'
                        }`}
                    >
                      <span className="text-sm">{emoji}</span>
                      <span>{count}</span>
                    </button>
                  );
                })}
              </div>

              {/* List of members who reacted */}
              <div className="max-h-72 overflow-y-auto divide-y divide-gray-700/40 pr-0.5">
                {filteredList.map((r, rIdx) => {
                  const isCurrentUserReaction = r.userId === currentUser?.id;
                  const memberInfo = members.find((m) => m.userId === r.userId);
                  const displayName = isCurrentUserReaction
                    ? (currentUser?.fullName || currentUser?.username || 'Bạn')
                    : (r.userName || memberInfo?.user?.fullName || memberInfo?.nickname || 'Thành viên');
                  const rawAvatar = memberInfo?.user?.avatarUrl || memberInfo?.user?.avatarKey;
                  const avatarSrc = isCurrentUserReaction
                    ? (currentUser?.avatarUrl ? userApi.getAvatarUrl(currentUser.avatarUrl) : null)
                    : (rawAvatar ? userApi.getAvatarUrl(rawAvatar) : null);

                  return (
                    <div
                      key={rIdx}
                      onClick={() => {
                        if (isCurrentUserReaction && viewingReactionModalMessage) {
                          handleToggleReaction(viewingReactionModalMessage.id, r.reaction);
                        }
                      }}
                      className={`py-2.5 flex items-center justify-between rounded-xl px-2 transition ${isCurrentUserReaction ? 'cursor-pointer hover:bg-white/5' : ''
                        }`}
                      title={isCurrentUserReaction ? 'Nhấp để gỡ cảm xúc của bạn' : undefined}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="size-9 rounded-full overflow-hidden bg-gray-700 grid place-items-center text-white font-bold text-xs shrink-0">
                          {avatarSrc ? (
                            <img
                              src={avatarSrc}
                              alt={displayName}
                              className="size-full object-cover"
                              onError={(e) => {
                                (e.target as HTMLElement).style.display = 'none';
                              }}
                            />
                          ) : (
                            displayName.charAt(0).toUpperCase()
                          )}
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-xs font-bold text-gray-100 truncate">
                            {displayName}
                          </span>
                          {isCurrentUserReaction && (
                            <span className="text-[11px] text-gray-400 font-normal">
                              Nhấp để gỡ
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="text-2xl leading-none shrink-0">{r.reaction}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}
      {editingCommentTarget && (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-black/35 p-4" onMouseDown={() => setEditingCommentTarget(null)}>
          <form className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl" onMouseDown={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); handleEditComment(editingCommentTarget.targetId, editingCommentTarget.comment); }}>
            <h3 className="m-0 text-base font-bold text-[#0F172A]">Chỉnh sửa bình luận</h3>
            <textarea autoFocus value={editingCommentText} onChange={(event) => setEditingCommentText(event.target.value)} className="mt-3 min-h-24 w-full resize-none rounded-xl border border-emerald-200 p-3 text-sm outline-none focus:border-emerald-500" />
            <div className="mt-3 flex justify-end gap-2"><button type="button" onClick={() => setEditingCommentTarget(null)} className="rounded-lg px-3 py-2 text-sm text-slate-600">Hủy</button><button type="submit" className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white">Lưu chỉnh sửa</button></div>
          </form>
        </div>
      )}

      {/* ── MODAL CHI TIẾT GIAO DỊCH CHUẨN DESIGN 3 CARD NHƯ BẢN APP ── */}
      {viewingExpense && (() => {
        const exp = viewingExpense;
        const catName = exp.category?.name || 'Chi tiêu';
        const payerName = exp.payer?.fullName || (exp.paidByUserId === currentUser?.id ? 'Bạn' : null) || members.find((m) => m.userId === exp.paidByUserId)?.user?.fullName || 'Thành viên';
        const rawComments = commentsByTarget[exp.id] || [];
        const comments = [...rawComments].sort((a, b) => {
          const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tA - tB;
        });

        // Phân chia chi phí thực tế từ splits
        const splitsList = exp.splits && exp.splits.length > 0
          ? exp.splits.map((s) => ({
            userId: s.userId,
            name: s.userId === currentUser?.id ? 'Bạn' : (s.userName || members.find((m) => m.userId === s.userId)?.user?.fullName || 'Thành viên'),
            amount: s.amount,
          }))
          : members.map((m) => ({
            userId: m.userId,
            name: m.userId === currentUser?.id ? 'Bạn' : (m.user?.fullName || m.nickname || 'Thành viên'),
            amount: Math.round(exp.amount / Math.max(1, members.length)),
          }));

        const isMine = exp.paidByUserId === currentUser?.id;
        const canDelete = isMine || myMemberInfo?.role === 'OWNER' || myMemberInfo?.role === 'ADMIN';

        return (
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-200"
            onClick={() => setViewingExpense(null)}
          >
            <div
              className="relative flex flex-col w-full max-w-xl h-[88vh] max-h-[760px] rounded-3xl bg-white dark:bg-slate-900 border border-emerald-100 dark:border-slate-800 shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header Modal - Cố định */}
              <div className="shrink-0 flex items-center justify-between border-b border-gray-100 dark:border-slate-800 px-5 py-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setViewingExpense(null)}
                    className="grid size-7.5 place-items-center rounded-xl bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-200 transition cursor-pointer"
                  >
                    <FinanceIcon name="chevron-left" size={15} />
                  </button>
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">Chi tiết giao dịch</h3>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleSendTransactionToChat(
                        exp.description === 'Khoản chi nhóm' ? (exp.category?.name || exp.description) : exp.description,
                        exp.amount,
                        'EXPENSE',
                        exp.id,
                        `Danh mục: ${exp.category?.name || 'Chi tiêu'}\n${exp.paymentSource === 'GROUP_FUND'
                          ? `Nguồn: Quỹ chung · Thực hiện bởi: ${memberName(exp.paidByUserId, exp.payer?.fullName)}`
                          : `Nguồn: Ví cá nhân · Chi bởi: ${memberName(exp.paidByUserId, exp.payer?.fullName)}`
                        }\nThời gian: ${formatGroupDateTime(exp.createdAt || exp.expenseDate)}`
                      );
                      setViewingExpense(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-sky-200 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-100 transition cursor-pointer"
                  >
                    <FinanceIcon name="send" size={12} />
                    <span>Gửi vào nhóm</span>
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => handleDeleteExpense(exp)}
                      className="grid size-7.5 place-items-center rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 hover:bg-rose-100 transition cursor-pointer"
                      title="Xóa khoản chi"
                    >
                      <FinanceIcon name="delete" size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewingExpense(null)}
                    className="grid size-7.5 place-items-center rounded-xl text-gray-400 hover:text-gray-600 transition cursor-pointer text-sm"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* PHẦN TRÊN: THÔNG TIN GIAO DỊCH (Cố định, thu nhỏ gọn, không trượt) */}
              <div className="shrink-0 px-5 pt-3 pb-2.5 space-y-2 border-b border-gray-100 dark:border-slate-800 bg-[#fbfdfc] dark:bg-slate-900/60">
                <p className="text-xs text-slate-600 dark:text-slate-300">{PURPOSE_LABELS[exp.financialPurpose ?? (exp.paymentSource === 'GROUP_FUND' ? 'FUND_EXPENSE' : 'MEMBER_SPLIT')]}</p>
                {isLeader && selectedGroup && (expenseEdit?.id !== exp.id ? (
                  <button type="button" className="min-h-9 rounded-lg border px-3 text-xs" onClick={() => setExpenseEdit({ id: exp.id, description: exp.description, notes: exp.notes ?? '' })}>Sửa nội dung khoản chi</button>
                ) : (
                  <form className="grid gap-2 text-xs" onSubmit={async (event) => {
                    event.preventDefault();
                    if (expenseEditBusy || !expenseEdit.description.trim()) return;
                    setExpenseEditBusy(true);
                    try {
                      const edited = await groupApi.updateExpense(selectedGroup.id, exp.id, { description: expenseEdit.description.trim(), notes: expenseEdit.notes.trim() });
                      setExpenses((rows) => rows.map((row) => row.id === edited.id ? edited : row));
                      setViewingExpense(edited);
                      setExpenseEdit(null);
                    } catch (cause) {
                      onNotify(isAxiosError(cause) ? cause.response?.data?.message || 'Không thể sửa khoản chi' : 'Không thể sửa khoản chi');
                    } finally { setExpenseEditBusy(false); }
                  }}>
                    <label>Nội dung<input className="ml-2 min-h-9 rounded border px-2 dark:bg-slate-800" maxLength={300} required value={expenseEdit.description} onChange={(event) => setExpenseEdit({ ...expenseEdit, description: event.target.value })} /></label>
                    <label>Ghi chú<input className="ml-2 min-h-9 rounded border px-2 dark:bg-slate-800" maxLength={1000} value={expenseEdit.notes} onChange={(event) => setExpenseEdit({ ...expenseEdit, notes: event.target.value })} /></label>
                    <div className="flex gap-2"><button type="submit" className="min-h-9 rounded bg-emerald-700 px-3 text-white" disabled={expenseEditBusy}>Lưu nội dung</button><button type="button" className="min-h-9 rounded border px-3" onClick={() => setExpenseEdit(null)}>Hủy</button></div>
                  </form>
                ))}
                <div className="rounded-xl border border-gray-100 dark:border-slate-800 bg-white dark:bg-slate-800 p-3 shadow-2xs">
                  <div className="flex items-center gap-3">
                    <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#FCE8E6] text-[#C5221F] dark:bg-rose-950/60 dark:text-rose-400 shadow-2xs">
                      <FinanceIcon
                        name={resolveCategoryIconName(exp.category?.icon, 'EXPENSE', exp.description)}
                        size={20}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 truncate m-0" title={exp.description}>{exp.description}</h4>
                      <strong className="text-base font-semibold text-[#C5221F] dark:text-rose-400 mt-0.5 block">
                        -{exp.amount.toLocaleString('vi-VN')} đ
                      </strong>
                    </div>
                  </div>

                  <div className="my-2 h-px bg-gray-100 dark:bg-slate-700/60" />

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="flex items-center justify-between rounded-lg bg-gray-50 dark:bg-slate-800/80 px-2.5 py-1.5 border border-gray-100 dark:border-slate-700/50">
                      <span className="text-gray-500 dark:text-slate-400 text-[11px] font-medium">Danh mục</span>
                      <span className="font-bold text-[#007F53] dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded text-[11px]">
                        {catName}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-gray-50 dark:bg-slate-800/80 px-2.5 py-1.5 border border-gray-100 dark:border-slate-700/50">
                      <span className="text-gray-500 dark:text-slate-400 text-[11px] font-medium">Thời gian</span>
                      <strong className="text-gray-700 dark:text-slate-200 text-[11px]">
                        {exp.expenseDate ? new Date(exp.expenseDate).toLocaleDateString('vi-VN') : 'Hôm nay'}
                      </strong>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-gray-50 dark:bg-slate-800/80 px-2.5 py-1.5 border border-gray-100 dark:border-slate-700/50">
                      <span className="text-gray-500 dark:text-slate-400 text-[11px] font-medium">Người tạo</span>
                      <strong className="text-gray-700 dark:text-slate-200 text-[11px] truncate max-w-[130px]" title={payerName}>{payerName}</strong>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-gray-50 dark:bg-slate-800/80 px-2.5 py-1.5 border border-gray-100 dark:border-slate-700/50">
                      <span className="text-gray-500 dark:text-slate-400 text-[11px] font-medium">Nguồn tiền</span>
                      <span
                        className={`font-bold px-2 py-0.5 rounded text-[11px] ${exp.paymentSource === 'GROUP_FUND'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'bg-gray-100 text-gray-700 dark:bg-slate-700 dark:text-slate-200'
                          }`}
                      >
                        {exp.paymentSource === 'GROUP_FUND' ? 'Quỹ nhóm' : 'Ví cá nhân'}
                      </span>
                    </div>
                  </div>

                  {exp.notes && (
                    <div className="mt-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200/60 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                      <span className="font-bold mr-1">Ghi chú:</span>{exp.notes}
                    </div>
                  )}
                </div>

                {/* Phân chia chi phí nếu có (thu gọn) */}
                {selectedGroup?.groupType !== 'FAMILY' && selectedGroup?.groupType !== 'COUPLE' && (
                  <div className="rounded-xl border border-gray-100 dark:border-slate-800 bg-white dark:bg-slate-800 p-2.5 shadow-2xs">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-bold text-[#0F172A] dark:text-slate-100">Phân chia chi phí</span>
                      <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full">
                        Chia đều
                      </span>
                    </div>
                    <div className="max-h-20 overflow-y-auto divide-y divide-gray-50 dark:divide-slate-700/50">
                      {splitsList.map((s, idx) => (
                        <div key={s.userId || idx} className="flex items-center justify-between py-1 text-[11px]">
                          <span className="text-gray-700 dark:text-slate-200">{s.name}</span>
                          <strong className="text-gray-900 dark:text-slate-100">{s.amount.toLocaleString('vi-VN')} đ</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* PHẦN DƯỚI: BÌNH LUẬN - VÙNG TRƯỢT ĐỘC LẬP (flex-1 min-h-0) */}
              <div className="flex-1 min-h-0 flex flex-col p-4 bg-white dark:bg-slate-900">
                <div className="shrink-0 flex items-center justify-between pb-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 m-0">
                    Bình luận ({comments.length})
                  </h4>
                </div>

                {/* Danh sách bình luận: cuộn độc lập */}
                <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1.5">
                  {comments.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full py-8 text-center text-gray-400 dark:text-slate-500">
                      <FinanceIcon name="message-square" size={24} className="opacity-40 mb-1" />
                      <p className="text-xs italic m-0">Chưa có bình luận nào. Hãy là người đầu tiên bình luận!</p>
                    </div>
                  ) : (
                    comments.map((c) => {
                      const isMe = c.userId === currentUser?.id;
                      const memberInfo = members.find((m) => m.userId === c.userId);
                      const authorName = isMe ? 'Bạn' : (c.user?.fullName || memberInfo?.user?.fullName || memberInfo?.nickname || 'Thành viên');
                      const rawAvatar = isMe ? currentUser?.avatarUrl : (c.user?.avatarUrl || memberInfo?.user?.avatarUrl || memberInfo?.user?.avatarKey);
                      const avatarSrc = rawAvatar ? userApi.getAvatarUrl(rawAvatar) : null;
                      const parent = c.parentCommentId ? comments.find((p) => p.id === c.parentCommentId) : null;
                      const likeInfo = commentLikes[c.id] || { count: 0, liked: false };

                      return (
                        <div
                          key={c.id}
                          className={`flex items-start gap-2.5 ${parent ? 'ml-7' : ''}`}
                        >
                          <div className="size-8 rounded-full overflow-hidden bg-emerald-100 dark:bg-slate-800 border border-emerald-200/60 dark:border-slate-700 grid place-items-center text-emerald-800 dark:text-emerald-400 font-bold text-xs shrink-0 shadow-2xs">
                            {avatarSrc ? (
                              <img src={avatarSrc} alt={authorName} className="size-full object-cover" />
                            ) : (
                              authorName.charAt(0).toUpperCase()
                            )}
                          </div>
                          <div className="flex-1">
                            <div className="rounded-2xl bg-gray-50 dark:bg-slate-800/80 border border-gray-100 dark:border-slate-700/60 p-3 text-xs shadow-2xs">
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <strong className="text-gray-900 dark:text-slate-100 font-bold">{authorName}</strong>
                                <span className="text-[10px] text-gray-400">
                                  {new Date(c.createdAt).toLocaleString('vi-VN', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    day: '2-digit',
                                    month: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="text-gray-700 dark:text-slate-300 m-0 leading-relaxed">
                                {parent && (
                                  <strong className="text-[#007F53] dark:text-emerald-400 mr-1">
                                    @{parent.user?.fullName || 'Thành viên'}
                                  </strong>
                                )}
                                {c.content}
                              </p>
                            </div>

                            <div className="mt-1.5 flex items-center gap-3.5 pl-2 text-[11.5px]">
                              <button
                                type="button"
                                onClick={() => handleToggleLikeComment(c.id)}
                                className={`inline-flex items-center gap-1.5 font-bold transition cursor-pointer ${
                                  likeInfo.liked
                                    ? 'text-rose-600 hover:text-rose-700'
                                    : 'text-gray-500 hover:text-gray-700 dark:text-slate-400 dark:hover:text-slate-200'
                                }`}
                              >
                                <span className={likeInfo.liked ? 'text-rose-600 fill-rose-600 animate-in zoom-in-75 duration-150' : 'text-gray-500'}>
                                  <FinanceIcon
                                    name="heart"
                                    size={13}
                                    className={likeInfo.liked ? 'fill-rose-600 text-rose-600' : ''}
                                  />
                                </span>
                                <span>{likeInfo.liked ? 'Đã thích' : 'Thích'}{likeInfo.count > 0 ? ` (${likeInfo.count})` : ''}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyingTo((prev) => ({ ...prev, [exp.id]: c.id }));
                                  setInlineCommentText((prev) => ({ ...prev, [exp.id]: `@${authorName} ` }));
                                }}
                                className="font-semibold text-[#007F53] dark:text-emerald-400 hover:underline cursor-pointer"
                              >
                                Trả lời
                              </button>
                              {isMe && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleEditComment(exp.id, c)}
                                    className="text-gray-400 hover:text-gray-600 cursor-pointer"
                                  >
                                    Sửa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteComment(exp.id, c.id)}
                                    className="text-rose-500 hover:text-rose-700 cursor-pointer"
                                  >
                                    Xóa
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Thanh nhập bình luận cố định ở đáy */}
                <div className="shrink-0 flex items-center gap-2 pt-2.5 mt-2 border-t border-gray-100 dark:border-slate-800">
                  <input
                    type="text"
                    value={inlineCommentText[exp.id] || ''}
                    onChange={(e) =>
                      setInlineCommentText((prev) => ({ ...prev, [exp.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleInlineComment(exp.id, 'GROUP_EXPENSE');
                      }
                    }}
                    placeholder={replyingTo[exp.id] ? 'Viết câu trả lời...' : 'Viết bình luận cho khoản chi này...'}
                    className="flex-1 h-9 px-3.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-gray-800 dark:text-slate-100 placeholder:text-gray-400 outline-none focus:border-[#007F53]"
                  />
                  <button
                    type="button"
                    onClick={() => handleInlineComment(exp.id, 'GROUP_EXPENSE')}
                    className="h-9 px-4 rounded-xl bg-[#007F53] text-white text-xs font-bold hover:bg-[#004D3B] transition cursor-pointer shadow-2xs"
                  >
                    Gửi
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── MODAL CHI TIẾT NỘP QUỸ CHUNG (KÈM BÌNH LUẬN) ── */}
      {viewingContribution && (() => {
        const c = viewingContribution;
        const rawComments = commentsByTarget[c.id] || [];
        const comments = [...rawComments].sort((a, b) => {
          const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tA - tB;
        });

        const contributor = memberName(c.contributorUserId, c.contributorName);
        const dtStr = c.createdAt || c.contributedAt ? formatGroupDateTime(c.createdAt || c.contributedAt) : 'Vừa xong';

        return (
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-200"
            onClick={() => setViewingContribution(null)}
          >
            <div
              className="relative flex flex-col w-full max-w-xl h-[88vh] max-h-[760px] rounded-3xl bg-white dark:bg-slate-900 border border-emerald-100 dark:border-slate-800 shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header Modal - Cố định */}
              <div className="shrink-0 flex items-center justify-between border-b border-gray-100 dark:border-slate-800 px-5 py-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setViewingContribution(null)}
                    className="grid size-7.5 place-items-center rounded-xl bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-200 transition cursor-pointer"
                  >
                    <FinanceIcon name="chevron-left" size={15} />
                  </button>
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 m-0">Chi tiết nộp quỹ</h3>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleSendTransactionToChat(
                        'Nộp quỹ chung',
                        c.amount,
                        'FUND_CONTRIBUTION',
                        c.id,
                        `Danh mục: Nộp quỹ chung\nThực hiện bởi: ${contributor}\nThời gian: ${dtStr}`
                      );
                      setViewingContribution(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-sky-200 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-100 transition cursor-pointer"
                  >
                    <FinanceIcon name="send" size={12} />
                    <span>Gửi vào nhóm</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingContribution(null)}
                    className="grid size-7.5 place-items-center rounded-xl text-gray-400 hover:text-gray-600 transition cursor-pointer text-sm"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* PHẦN TRÊN: THÔNG TIN NỘP QUỸ (Cố định, thu nhỏ gọn, không trượt) */}
              <div className="shrink-0 px-5 pt-3 pb-2.5 space-y-2 border-b border-gray-100 dark:border-slate-800 bg-[#fbfdfc] dark:bg-slate-900/60">
                <div className="rounded-xl border border-emerald-100 dark:border-slate-800 bg-white dark:bg-slate-800 p-3 shadow-2xs">
                  <div className="flex items-center gap-3">
                    <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#E6F4EA] text-[#137333] dark:bg-emerald-950/60 dark:text-emerald-400 shadow-2xs">
                      <FinanceIcon name="wallet" size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="text-sm font-bold text-[#0F172A] dark:text-slate-100 truncate m-0">Nộp quỹ chung</h4>
                      <strong className="text-base font-semibold text-[#137333] dark:text-emerald-400 mt-0.5 block">
                        +{c.amount.toLocaleString('vi-VN')} đ
                      </strong>
                    </div>
                  </div>

                  <div className="my-2 h-px bg-gray-100 dark:bg-slate-700/60" />

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="flex items-center justify-between rounded-lg bg-gray-50 dark:bg-slate-800/80 px-2.5 py-1.5 border border-gray-100 dark:border-slate-700/50">
                      <span className="text-gray-500 dark:text-slate-400 text-[11px] font-medium">Hạng mục</span>
                      <span className="font-bold text-[#007F53] dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded text-[11px]">
                        Đóng quỹ
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-gray-50 dark:bg-slate-800/80 px-2.5 py-1.5 border border-gray-100 dark:border-slate-700/50">
                      <span className="text-gray-500 dark:text-slate-400 text-[11px] font-medium">Thời gian</span>
                      <strong className="text-gray-700 dark:text-slate-200 text-[11px]">{dtStr}</strong>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-gray-50 dark:bg-slate-800/80 px-2.5 py-1.5 border border-gray-100 dark:border-slate-700/50">
                      <span className="text-gray-500 dark:text-slate-400 text-[11px] font-medium">Người nộp</span>
                      <strong className="text-gray-700 dark:text-slate-200 text-[11px] truncate max-w-[130px]" title={contributor}>{contributor}</strong>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-gray-50 dark:bg-slate-800/80 px-2.5 py-1.5 border border-gray-100 dark:border-slate-700/50">
                      <span className="text-gray-500 dark:text-slate-400 text-[11px] font-medium">Trạng thái</span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded text-[11px]">
                        Đã cộng vào quỹ
                      </span>
                    </div>
                  </div>

                  {c.note && (
                    <div className="mt-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200/60 px-2.5 py-1.5 text-[11px] text-emerald-900 dark:text-emerald-300">
                      <span className="font-bold mr-1">Ghi chú:</span>{c.note}
                    </div>
                  )}
                </div>
              </div>

              {/* PHẦN DƯỚI: BÌNH LUẬN - VÙNG TRƯỢT ĐỘC LẬP (flex-1 min-h-0) */}
              <div className="flex-1 min-h-0 flex flex-col p-4 bg-white dark:bg-slate-900">
                <div className="shrink-0 flex items-center justify-between pb-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 m-0">
                    Bình luận ({comments.length})
                  </h4>
                </div>

                {/* Danh sách bình luận: cuộn độc lập */}
                <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1.5">
                  {comments.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full py-8 text-center text-gray-400 dark:text-slate-500">
                      <FinanceIcon name="message-square" size={24} className="opacity-40 mb-1" />
                      <p className="text-xs italic m-0">Chưa có bình luận nào cho lần nộp quỹ này. Hãy để lại bình luận đầu tiên!</p>
                    </div>
                  ) : (
                    comments.map((comment) => {
                      const isMe = comment.userId === currentUser?.id;
                      const memberInfo = members.find((m) => m.userId === comment.userId);
                      const authorName = isMe ? 'Bạn' : (comment.user?.fullName || memberInfo?.user?.fullName || memberInfo?.nickname || 'Thành viên');
                      const rawAvatar = isMe ? currentUser?.avatarUrl : (comment.user?.avatarUrl || memberInfo?.user?.avatarUrl || memberInfo?.user?.avatarKey);
                      const avatarSrc = rawAvatar ? userApi.getAvatarUrl(rawAvatar) : null;
                      const parent = comment.parentCommentId ? comments.find((p) => p.id === comment.parentCommentId) : null;
                      const likeInfo = commentLikes[comment.id] || { count: 0, liked: false };

                      return (
                        <div
                          key={comment.id}
                          className={`flex items-start gap-2.5 ${parent ? 'ml-7' : ''}`}
                        >
                          <div className="size-8 rounded-full overflow-hidden bg-emerald-100 dark:bg-slate-800 border border-emerald-200/60 dark:border-slate-700 grid place-items-center text-emerald-800 dark:text-emerald-400 font-bold text-xs shrink-0 shadow-2xs">
                            {avatarSrc ? (
                              <img src={avatarSrc} alt={authorName} className="size-full object-cover" />
                            ) : (
                              authorName.charAt(0).toUpperCase()
                            )}
                          </div>
                          <div className="flex-1">
                            <div className="rounded-2xl bg-gray-50 dark:bg-slate-800/80 border border-gray-100 dark:border-slate-700/60 p-3 text-xs shadow-2xs">
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <strong className="text-gray-900 dark:text-slate-100 font-bold">{authorName}</strong>
                                <span className="text-[10px] text-gray-400">
                                  {new Date(comment.createdAt).toLocaleString('vi-VN', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    day: '2-digit',
                                    month: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="text-gray-700 dark:text-slate-300 m-0 leading-relaxed">
                                {parent && (
                                  <strong className="text-[#007F53] dark:text-emerald-400 mr-1">
                                    @{parent.user?.fullName || 'Thành viên'}
                                  </strong>
                                )}
                                {comment.content}
                              </p>
                            </div>

                            <div className="mt-1.5 flex items-center gap-3.5 pl-2 text-[11.5px]">
                              <button
                                type="button"
                                onClick={() => handleToggleLikeComment(comment.id)}
                                className={`inline-flex items-center gap-1.5 font-bold transition cursor-pointer ${
                                  likeInfo.liked
                                    ? 'text-rose-600 hover:text-rose-700'
                                    : 'text-gray-500 hover:text-gray-700 dark:text-slate-400 dark:hover:text-slate-200'
                                }`}
                              >
                                <span className={likeInfo.liked ? 'text-rose-600 fill-rose-600 animate-in zoom-in-75 duration-150' : 'text-gray-500'}>
                                  <FinanceIcon
                                    name="heart"
                                    size={13}
                                    className={likeInfo.liked ? 'fill-rose-600 text-rose-600' : ''}
                                  />
                                </span>
                                <span>{likeInfo.liked ? 'Đã thích' : 'Thích'}{likeInfo.count > 0 ? ` (${likeInfo.count})` : ''}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyingTo((prev) => ({ ...prev, [c.id]: comment.id }));
                                  setInlineCommentText((prev) => ({ ...prev, [c.id]: `@${authorName} ` }));
                                }}
                                className="font-semibold text-[#007F53] dark:text-emerald-400 hover:underline cursor-pointer"
                              >
                                Trả lời
                              </button>
                              {isMe && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleEditComment(c.id, comment)}
                                    className="text-gray-400 hover:text-gray-600 cursor-pointer"
                                  >
                                    Sửa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteComment(c.id, comment.id)}
                                    className="text-rose-500 hover:text-rose-700 cursor-pointer"
                                  >
                                    Xóa
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Thanh nhập bình luận trong Modal nộp quỹ */}
                <div className="shrink-0 flex items-center gap-2 pt-2.5 mt-2 border-t border-gray-100 dark:border-slate-800">
                  <input
                    type="text"
                    value={inlineCommentText[c.id] || ''}
                    onChange={(e) =>
                      setInlineCommentText((prev) => ({ ...prev, [c.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleInlineComment(c.id, 'FUND_CONTRIBUTION');
                      }
                    }}
                    placeholder={replyingTo[c.id] ? 'Viết câu trả lời...' : 'Viết bình luận cho khoản nộp quỹ này...'}
                    className="flex-1 h-9 px-3.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-gray-800 dark:text-slate-100 placeholder:text-gray-400 outline-none focus:border-[#007F53]"
                  />
                  <button
                    type="button"
                    onClick={() => handleInlineComment(c.id, 'FUND_CONTRIBUTION')}
                    className="h-9 px-4 rounded-xl bg-[#007F53] text-white text-xs font-bold hover:bg-[#004D3B] transition cursor-pointer shadow-2xs"
                  >
                    Gửi
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* CUSTOM CONFIRM DELETE MODAL FOR GROUPS */}
      <ConfirmDeleteModal
        isOpen={Boolean(confirmDeleteState?.isOpen)}
        title={confirmDeleteState?.title}
        subtitle={confirmDeleteState?.subtitle}
        itemName={confirmDeleteState?.itemName}
        itemTypeLabel={confirmDeleteState?.itemTypeLabel}
        message={confirmDeleteState?.message}
        isDeleting={isProcessingDelete}
        onConfirm={async () => {
          if (!confirmDeleteState) return;
          setIsProcessingDelete(true);
          try {
            await confirmDeleteState.onConfirm();
            setConfirmDeleteState(null);
          } finally {
            setIsProcessingDelete(false);
          }
        }}
        onClose={() => setConfirmDeleteState(null)}
      />
    </main>
  );
}
