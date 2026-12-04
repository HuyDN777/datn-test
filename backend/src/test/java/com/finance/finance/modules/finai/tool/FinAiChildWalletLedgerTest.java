package com.finance.finance.modules.finai.tool;

import com.finance.finance.modules.group.repository.ChildSpendRequestRepository;
import com.finance.finance.modules.transaction.dto.request.TransactionFilter;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class FinAiChildWalletLedgerTest {
    @Test
    void countsGoalDepositsInWalletOutflowAndKeepsWithdrawalsOut() {
        var repository = mock(ChildSpendRequestRepository.class);
        var walletId = UUID.randomUUID();
        var day = LocalDate.of(2026, 11, 19);
        var zone = ZoneId.of("Asia/Ho_Chi_Minh");
        var entries = List.of(
                entry("Bút thước", 40_000, day),
                entry("Nộp tiền vào quỹ/mục tiêu: Xe đạp", 15_000, day),
                entry("[GOAL_DEPOSIT] Xe đạp", 5_000, day),
                entry("[SAVINGS_DEPOSIT] Tiết kiệm", 2_000, day),
                entry("[INCOME_DEPOSIT] Rút tiền từ quỹ/mục tiêu: Xe đạp", 3_000, day),
                entry("[INCOME_GIFT] Người thân cho", 10_000, day));
        when(repository.findPostedEntries(eq(walletId), any(), any(), eq(zone.getId()))).thenReturn(entries);

        var report = new FinAiChildWalletLedger(repository)
                .read(walletId, day, day, zone, TransactionFilter.builder().build(), "day");

        assertEquals(BigDecimal.valueOf(40_000), report.summary().get("totalExpense"));
        assertEquals(BigDecimal.valueOf(20_000), report.summary().get("totalGoalDeposits"));
        assertEquals(BigDecimal.valueOf(2_000), report.summary().get("totalOtherDeposits"));
        assertEquals(BigDecimal.valueOf(62_000), report.summary().get("totalWalletOutflow"));
        assertEquals(4L, report.summary().get("walletOutflowCount"));
        assertEquals(BigDecimal.valueOf(10_000), report.summary().get("totalIncome"));
        assertEquals(List.of("Bút thước"), report.recentExpenses().stream().map(FinAiChildWalletLedger.Entry::description).toList());
        assertEquals(List.of("Bút thước", "Nộp tiền vào quỹ/mục tiêu: Xe đạp", "Xe đạp", "Tiết kiệm"),
                report.recentWalletOutflows().stream().map(FinAiChildWalletLedger.Entry::description).toList());
        assertEquals(report.summary(), report.byPeriod().getFirst().get("summary"));
    }

    private ChildSpendRequestRepository.PostedEntry entry(String description, long amount, LocalDate day) {
        var entry = mock(ChildSpendRequestRepository.PostedEntry.class);
        when(entry.getId()).thenReturn(UUID.randomUUID());
        when(entry.getDescription()).thenReturn(description);
        when(entry.getAmount()).thenReturn(BigDecimal.valueOf(amount));
        when(entry.getOccurredDate()).thenReturn(day.toString());
        return entry;
    }
}
