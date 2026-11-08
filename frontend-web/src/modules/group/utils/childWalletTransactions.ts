import type { TransactionItem } from '../../cash-flow-management/api/transactionApi';
import type { SpendRequestItem } from '../api/groupApi';

const entryTypes: Record<string, { income: boolean; label?: string }> = {
  INCOME_DEPOSIT: { income: true, label: 'Bố/mẹ nạp ví' },
  INCOME_CHORE: { income: true, label: 'Thưởng nhiệm vụ' },
  INCOME_GIFT: { income: true },
  INCOME_ALLOWANCE: { income: true },
  MONEY_REQUEST: { income: true, label: 'Bố/mẹ cấp tiền' },
  GOAL_WITHDRAW: { income: true },
  SAVINGS_WITHDRAW: { income: true },
  INVESTMENT_WITHDRAW: { income: true },
  GOAL_DEPOSIT: { income: false },
  SAVINGS_DEPOSIT: { income: false },
  INVESTMENT_DEPOSIT: { income: false },
};

export function childWalletTransactions(
  entries: SpendRequestItem[],
  wallet: { id: string; name: string; currencyCode: string; balance?: number },
): TransactionItem[] {
  const posted = entries
    .filter((entry) => entry.status === 'APPROVED')
    .map((entry) => ({ entry, postedAt: entry.respondedAt || entry.createdAt }));
  posted.sort((a, b) => b.postedAt.localeCompare(a.postedAt) || b.entry.id.localeCompare(a.entry.id));

  let balanceAfter = wallet.balance;
  return posted.map(({ entry, postedAt }) => {
    const rawDescription = entry.description || 'Giao dịch';
    const prefix = /^\[([A-Z_]+)\]\s*/.exec(rawDescription);
    const entryType = prefix ? entryTypes[prefix[1]] : undefined;
    const title = prefix && entryType ? rawDescription.slice(prefix[0].length).trim() : rawDescription;
    const amount = Number(entry.amount);
    const balanceBefore = balanceAfter == null ? undefined
      : balanceAfter + (entryType?.income ? -amount : amount);

    const transaction: TransactionItem = {
      id: entry.id,
      transactionType: entryType?.income ? 'INCOME' : 'EXPENSE',
      accountId: wallet.id,
      accountName: wallet.name,
      amount,
      currencyCode: entry.currency || wallet.currencyCode,
      description: entryType?.label ? `${entryType.label}: ${title}` : title || 'Giao dịch',
      transactionDate: postedAt.slice(0, 10),
      transactionTime: postedAt.slice(11, 16),
      createdAt: entry.createdAt,
      category: entry.category && {
        ...entry.category,
        code: '',
        icon: entry.category.icon ?? '',
        color: entry.category.color ?? '',
      },
      balanceBefore,
      balanceAfter,
      receiptUrl: entry.imageKey || undefined,
    };
    balanceAfter = balanceBefore;
    return transaction;
  });
}
