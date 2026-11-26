import { useState } from 'react';
import { FinanceIcon, resolveCategoryIconName, type IconName } from '../../core/components/FinanceIcon';
import type { FinAiActionResponse } from '../api/finAiAgentApi';
import './FinAiActionCard.css';

interface FinAiActionCardProps {
  action: FinAiActionResponse;
  onConfirm: (actionId: string) => Promise<void>;
  onCancel: (actionId: string) => Promise<void>;
  isProcessing?: boolean;
}

export function FinAiActionCard({
  action,
  onConfirm,
  onCancel,
  isProcessing = false,
}: FinAiActionCardProps) {
  const [internalLoading, setInternalLoading] = useState<'confirm' | 'cancel' | null>(null);

  const { toolName, title, description, preview = {}, status, expiresAt, error } = action;

  const isPending = status === 'PENDING';
  const isExecuting = status === 'EXECUTING' || status === 'CONFIRMED';
  const isCompleted = status === 'COMPLETED';
  const isCancelled = status === 'CANCELLED';
  const isExpired = status === 'EXPIRED';
  const isFailed = status === 'FAILED';

  const formatCurrency = (amount?: number) => {
    if (amount == null) return '0 ₫';
    return Number(amount).toLocaleString('vi-VN') + ' ₫';
  };

  const formatDateDisplay = (rawDate?: string | null) => {
    if (!rawDate) return '';
    const trimmed = String(rawDate).trim();
    const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoMatch) {
      const [, y, m, d] = isoMatch;
      return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
    }
    if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(trimmed)) {
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      const d = String(parsed.getDate()).padStart(2, '0');
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const y = parsed.getFullYear();
      return `${d}/${m}/${y}`;
    }
    return trimmed;
  };

  const handleConfirmClick = async () => {
    if (!isPending || isProcessing || internalLoading) return;
    setInternalLoading('confirm');
    try {
      await onConfirm(action.actionId);
    } finally {
      setInternalLoading(null);
    }
  };

  const handleCancelClick = async () => {
    if (!isPending || isProcessing || internalLoading) return;
    setInternalLoading('cancel');
    try {
      await onCancel(action.actionId);
    } finally {
      setInternalLoading(null);
    }
  };

  const renderStatusBadge = () => {
    if (isPending) {
      return <span className="action-badge pending">Chờ xác nhận</span>;
    }
    if (isExecuting) {
      return <span className="action-badge executing">⚙️ Đang thực thi...</span>;
    }
    if (isCompleted) {
      return <span className="action-badge completed">✓ Đã hoàn thành</span>;
    }
    if (isCancelled) {
      return <span className="action-badge cancelled">✕ Đã hủy</span>;
    }
    if (isExpired) {
      return <span className="action-badge expired">⏱️ Đã hết hạn</span>;
    }
    if (isFailed) {
      return <span className="action-badge failed">⚠️ Thất bại</span>;
    }
    return <span className="action-badge">{status}</span>;
  };

  // Header Title & Icon
  const renderCardHeader = () => {
    const rawType = preview.transactionType || preview.type;
    const isIncome = rawType === 'INCOME';
    const isTransfer = rawType === 'TRANSFER';
    const typeLabel = isIncome ? 'Thu nhập' : isTransfer ? 'Chuyển tiền' : 'Chi tiêu';

    const categoryDisplayName =
      preview.categoryName || preview.category || preview.categoryId || null;

    const iconName: IconName =
      toolName === 'create_budget'
        ? 'wallet'
        : isTransfer
          ? 'arrow-left-right'
          : resolveCategoryIconName(
            undefined,
            isIncome ? 'INCOME' : 'EXPENSE',
            categoryDisplayName || typeLabel
          );

    const actionLabels: Record<string, string> = {
      create_goal: 'Đề xuất mục tiêu', contribute_to_goal: 'Đề xuất đóng góp mục tiêu',
      create_debt: 'Đề xuất khoản nợ', record_debt_payment: 'Đề xuất thanh toán nợ',
      update_budget: 'Đề xuất cập nhật ngân sách',
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
      create_schedule: 'Đề xuất lịch tài chính', update_schedule: 'Đề xuất cập nhật lịch',
      create_account: 'Đề xuất tài khoản mới',
      create_group_transaction: 'Đề xuất chi tiêu nhóm', contribute_group_fund: 'Đề xuất nộp quỹ nhóm',
      create_child_spend: 'Đề xuất chi tiêu ví trẻ em', deposit_child_wallet: 'Đề xuất cấp tiền ví trẻ em',
    };
    const subTitle = actionLabels[toolName] || (toolName === 'create_budget' ? 'Đề xuất ngân sách' : 'Đề xuất giao dịch');
    const mainTitle = actionLabels[toolName]
      ? (preview.entityName || preview.name || title)
      : toolName === 'create_budget' ? (preview.name || 'Ngân sách') : typeLabel;

    const iconBg = isIncome ? '#007F53' : isTransfer ? '#0284C7' : '#059669';

    return (
      <div className="action-card-header">
        <div className="action-card-title-row">
          <div className="action-icon-circle" style={{ backgroundColor: iconBg }}>
            <FinanceIcon name={iconName} size={20} color="#FFFFFF" />
          </div>
          <div className="action-card-titles">
            <span className="action-card-sub">{subTitle}</span>
            <h4 className="action-card-main-title">{mainTitle}</h4>
          </div>
        </div>
        {renderStatusBadge()}
      </div>
    );
  };

  const renderTransactionPreview = () => {
    const rawType = preview.transactionType || preview.type;
    const isIncome = rawType === 'INCOME';
    const isTransfer = rawType === 'TRANSFER';

    const accountDisplayName =
      preview.accountName || preview.account || preview.accountId || null;
    const toAccountDisplayName =
      preview.toAccountName || preview.toAccount || preview.toAccountId || null;
    const categoryDisplayName =
      preview.categoryName || preview.category || preview.categoryId || null;
    const dateDisplay = preview.transactionDate || preview.date || null;
    const noteDisplay = preview.note || preview.description || null;

    return (
      <div className="action-card-body">
        {/* Số tiền highlight banner */}
        <div className="action-amount-box">
          <span className="amount-label">Số tiền</span>
          <span className={`amount-number ${isIncome ? 'income' : 'expense'}`}>
            {isIncome ? '+' : '-'}{formatCurrency(preview.amount)}
          </span>
        </div>

        {/* Danh sách thông tin chi tiết */}
        <div className="action-details-list">
          {/* Tài khoản / Ví nguồn */}
          {accountDisplayName && (
            <div className="action-detail-item">
              <div className="item-left">
                <span className="item-icon">
                  <FinanceIcon name="credit-card" size={16} />
                </span>
                <span className="item-label">Tài khoản / Ví</span>
              </div>
              <span className="item-value">{accountDisplayName}</span>
            </div>
          )}

          {/* Ví đích nếu chuyển khoản */}
          {isTransfer && toAccountDisplayName && (
            <div className="action-detail-item">
              <div className="item-left">
                <span className="item-icon">
                  <FinanceIcon name="credit-card" size={16} />
                </span>
                <span className="item-label">Ví đích</span>
              </div>
              <span className="item-value">{toAccountDisplayName}</span>
            </div>
          )}

          {/* Danh mục */}
          {categoryDisplayName && (
            <div className="action-detail-item">
              <div className="item-left">
                <span className="item-icon">
                  <FinanceIcon name="tag" size={16} />
                </span>
                <span className="item-label">Danh mục</span>
              </div>
              <span className="item-value">{categoryDisplayName}</span>
            </div>
          )}

          {/* Thời gian */}
          {dateDisplay && (
            <div className="action-detail-item">
              <div className="item-left">
                <span className="item-icon">
                  <FinanceIcon name="calendar" size={16} />
                </span>
                <span className="item-label">Thời gian</span>
              </div>
              <span className="item-value">{formatDateDisplay(dateDisplay)}</span>
            </div>
          )}

          {/* Ghi chú */}
          {noteDisplay && (
            <div className="action-detail-item">
              <div className="item-left">
                <span className="item-icon">
                  <FinanceIcon name="file-text" size={16} />
                </span>
                <span className="item-label">Ghi chú</span>
              </div>
              <span className="item-value">{noteDisplay}</span>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderBudgetPreview = () => {
    return (
      <div className="action-card-body">
        {/* Hạn mức banner */}
        <div className="action-amount-box">
          <span className="amount-label">Tổng hạn mức</span>
          <span className="amount-number budget">

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
