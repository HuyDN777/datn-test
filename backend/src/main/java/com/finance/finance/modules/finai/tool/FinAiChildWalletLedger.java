package com.finance.finance.modules.finai.tool;

import com.finance.finance.common.enums.TransactionType;
import com.finance.finance.modules.group.repository.ChildSpendRequestRepository;
import com.finance.finance.modules.transaction.dto.request.TransactionFilter;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
class FinAiChildWalletLedger {
    private static final List<String> INCOME_PREFIXES = List.of(
            "[INCOME_DEPOSIT]", "[INCOME_GIFT]", "[INCOME_CHORE]", "[INCOME_ALLOWANCE]", "[MONEY_REQUEST]");
    private static final List<String> WITHDRAWAL_PREFIXES = List.of(
            "[GOAL_WITHDRAW]", "[SAVINGS_WITHDRAW]", "[INVESTMENT_WITHDRAW]");

    private final ChildSpendRequestRepository entries;

    enum TransferKind { NONE, GOAL_DEPOSIT, OTHER_DEPOSIT, WITHDRAWAL }

    record Entry(UUID id, TransactionType type, BigDecimal amount, UUID categoryId, String categoryName,
                 String description, LocalDate occurredDate, TransferKind transferKind) {
        boolean isWalletOutflow() {
            return type == TransactionType.EXPENSE || transferKind == TransferKind.GOAL_DEPOSIT
                    || transferKind == TransferKind.OTHER_DEPOSIT;
        }
    }

    record Report(List<Entry> content, int totalElements, Map<String, Object> summary,
                  List<Map<String, Object>> byCategory, List<Map<String, Object>> byPeriod,
                  List<Entry> recentExpenses, List<Entry> recentWalletOutflows) {}

    Report read(UUID walletId, LocalDate from, LocalDate to, ZoneId zone, TransactionFilter filter, String groupBy) {
        List<Entry> matches = entries.findPostedEntries(walletId, from.atStartOfDay(zone).toInstant(),
                        to.plusDays(1).atStartOfDay(zone).toInstant(), zone.getId()).stream()
                .map(row -> {
                    String description = row.getDescription();
                    TransferKind transferKind = transferKindOf(description);
                    return new Entry(row.getId(), typeOf(description, transferKind), row.getAmount(), row.getCategoryId(),
                            Objects.requireNonNullElse(row.getCategoryName(), "Chưa phân loại"),
                            description.replaceFirst("^\\[(?:INCOME_|MONEY_REQUEST|GOAL_|SAVINGS_|INVESTMENT_)[A-Z_]*]\\s*", ""),
                            LocalDate.parse(row.getOccurredDate()), transferKind);
                })
                .filter(entry -> matches(entry, walletId, filter))
                .toList();
        List<Entry> expenses = matches.stream().filter(entry -> entry.type() == TransactionType.EXPENSE).toList();
        List<Map<String, Object>> byCategory = expenses.stream().collect(Collectors.groupingBy(Entry::categoryName,
                        Collectors.reducing(BigDecimal.ZERO, Entry::amount, BigDecimal::add)))
                .entrySet().stream().sorted(Map.Entry.<String, BigDecimal>comparingByValue().reversed()
                        .thenComparing(Map.Entry.comparingByKey()))
                .map(item -> Map.<String, Object>of("categoryName", item.getKey(), "totalAmount", item.getValue())).toList();
        List<Map<String, Object>> byPeriod = matches.stream().collect(Collectors.groupingBy(
                        entry -> period(entry.occurredDate(), groupBy), TreeMap::new, Collectors.toList()))
                .entrySet().stream().map(item -> Map.<String, Object>of("date", item.getKey(), "summary", totals(item.getValue())))
                .toList();
        return new Report(matches.stream().skip(filter.getOffset()).limit(filter.getLimit()).toList(),
                matches.size(), totals(matches), byCategory, byPeriod, expenses.stream().limit(20).toList(),
                matches.stream().filter(Entry::isWalletOutflow).limit(20).toList());
    }

    private static String period(LocalDate day, String groupBy) {
        return switch (groupBy) {
            case "week" -> day.with(java.time.DayOfWeek.MONDAY).toString();
            case "month" -> java.time.YearMonth.from(day).toString();
            case "year" -> Integer.toString(day.getYear());
            default -> day.toString();
        };
    }

    private static Map<String, Object> totals(List<Entry> rows) {
        Function<TransactionType, BigDecimal> total = kind -> rows.stream().filter(row -> row.type() == kind)
                .map(Entry::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal income = total.apply(TransactionType.INCOME);
        BigDecimal expense = total.apply(TransactionType.EXPENSE);
        BigDecimal goalDeposits = totalTransfers(rows, TransferKind.GOAL_DEPOSIT);
        BigDecimal otherDeposits = totalTransfers(rows, TransferKind.OTHER_DEPOSIT);
        return Map.of("totalIncome", income, "totalExpense", expense, "netCashFlow", income.subtract(expense),
                "totalGoalDeposits", goalDeposits, "totalOtherDeposits", otherDeposits,
                "totalWalletOutflow", expense.add(goalDeposits).add(otherDeposits),
                "walletOutflowCount", rows.stream().filter(Entry::isWalletOutflow).count(),
                "transactionCount", rows.size(), "expenseCount",
                rows.stream().filter(row -> row.type() == TransactionType.EXPENSE).count());
    }

    private static BigDecimal totalTransfers(List<Entry> rows, TransferKind kind) {
        return rows.stream().filter(row -> row.transferKind() == kind)
                .map(Entry::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static TransferKind transferKindOf(String description) {
        String source = description.replaceFirst("^\\[INCOME_(?:DEPOSIT|GIFT)]\\s*", "");
        if (description.startsWith("[GOAL_DEPOSIT]") || source.startsWith("Nộp tiền vào quỹ/mục tiêu:")) {
            return TransferKind.GOAL_DEPOSIT;
        }
        if (description.startsWith("[SAVINGS_DEPOSIT]") || description.startsWith("[INVESTMENT_DEPOSIT]")) {
            return TransferKind.OTHER_DEPOSIT;
        }
        if (WITHDRAWAL_PREFIXES.stream().anyMatch(description::startsWith)
                || source.startsWith("Rút tiền từ quỹ/mục tiêu:") || source.startsWith("Rút từ mục tiêu tiết kiệm")) {
            return TransferKind.WITHDRAWAL;
        }
        return TransferKind.NONE;
    }

    private static TransactionType typeOf(String description, TransferKind transferKind) {
        if (transferKind != TransferKind.NONE) return TransactionType.TRANSFER;
        return INCOME_PREFIXES.stream().anyMatch(description::startsWith)
                ? TransactionType.INCOME : TransactionType.EXPENSE;
    }

    private static boolean matches(Entry entry, UUID walletId, TransactionFilter filter) {
        return (filter.getAccountId() == null || walletId.equals(filter.getAccountId()))
                && (filter.getCategoryId() == null || filter.getCategoryId().equals(entry.categoryId()))
                && (filter.getTransactionType() == null || filter.getTransactionType() == entry.type())
                && (filter.getMinAmount() == null || entry.amount().compareTo(filter.getMinAmount()) >= 0)
                && (filter.getMaxAmount() == null || entry.amount().compareTo(filter.getMaxAmount()) <= 0)
                && (filter.getSearch() == null || entry.description().toLowerCase(Locale.ROOT)
                        .contains(filter.getSearch().strip().toLowerCase(Locale.ROOT)));
    }
}
