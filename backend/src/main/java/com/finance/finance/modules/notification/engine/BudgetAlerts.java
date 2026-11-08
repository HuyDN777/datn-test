package com.finance.finance.modules.notification.engine;

import com.finance.finance.common.enums.NotificationPriority;
import com.finance.finance.common.enums.NotificationType;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.Set;
import java.util.HashSet;
import java.util.Map;
import java.util.TreeMap;

@Component
@RequiredArgsConstructor
public class BudgetAlerts {
    private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private final JdbcTemplate jdbc;
    private final EntityManager entityManager;
    private final NotificationInbox inbox;

    @Transactional(propagation = Propagation.MANDATORY)
    public void evaluate(UUID userId, UUID... categories) {
        var affected = Arrays.stream(categories).filter(java.util.Objects::nonNull).distinct().toArray(UUID[]::new);
        if (categories.length > 0 && affected.length == 0) return;
        var pending = TransactionSynchronizationManager.getSynchronizations().stream()
                .filter(Pending.class::isInstance).map(Pending.class::cast).findFirst().orElseGet(() -> {
                    var synchronization = new Pending();
                    TransactionSynchronizationManager.registerSynchronization(synchronization);
                    return synchronization;
                });
        if (categories.length==0) pending.all.add(userId);
        pending.categories.computeIfAbsent(userId,ignored -> new HashSet<>()).addAll(Arrays.asList(affected));
    }

    // A business transaction can create and link several ledger entries. Read the final reporting projection.
    private final class Pending implements TransactionSynchronization {
        private final Map<UUID,Set<UUID>> categories = new TreeMap<>();
        private final Set<UUID> all = new HashSet<>();

        @Override
        public void beforeCommit(boolean readOnly) {
            entityManager.flush();
            LocalDate today = LocalDate.now(ZONE);
            categories.forEach((user,categoriesForUser) ->
                    check(user,today,all.contains(user),categoriesForUser.toArray(UUID[]::new)));
        }
    }

    private void check(UUID userId, LocalDate today, boolean allCategories, UUID[] affected) {
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", rs -> {},
                "notification-budget:" + userId);
        List<Item> items = jdbc.query(connection -> {
            var statement = connection.prepareStatement("""
                    SELECT b.id,i.category_id,b.start_date,b.end_date,i.amount,c.name,
                           i.alert_threshold_percentage,coalesce(prefs.budget_threshold_80,true),
                           coalesce(prefs.budget_threshold_100,true), spending.total
                    FROM core.budgets b
                    JOIN core.budget_items i ON i.budget_id=b.id
                    JOIN core.categories c ON c.id=i.category_id
                    LEFT JOIN core.user_notification_settings prefs ON prefs.user_id=b.user_id
                    CROSS JOIN LATERAL (
                      SELECT coalesce(sum(e.amount),0) AS total FROM core.personal_report_entries e
                      WHERE e.user_id=b.user_id AND e.category_id=i.category_id AND e.type='EXPENSE'
                        AND e.occurred_date BETWEEN b.start_date AND b.end_date
                    ) spending
                    WHERE b.user_id=? AND ? BETWEEN b.start_date AND b.end_date AND b.deleted_at IS NULL
                      AND i.amount>0 AND coalesce(prefs.budget_alert_enabled,true)
                      AND (? OR i.category_id=ANY(?))
                    ORDER BY b.id,i.category_id
                    """);
            statement.setObject(1,userId);
            statement.setObject(2,today);
            statement.setBoolean(3,allCategories);
            statement.setArray(4,connection.createArrayOf("uuid",affected));
            return statement;
        }, (rs,n) -> new Item(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),
                rs.getObject(3,LocalDate.class),rs.getObject(4,LocalDate.class),rs.getBigDecimal(5),
                rs.getString(6),rs.getInt(7),rs.getBoolean(8),rs.getBoolean(9),rs.getBigDecimal(10)));
        for (Item item : items) notify(userId,item);
    }

    private void notify(UUID userId, Item item) {
        int level = level(item.spent,item.limit,item.threshold,item.warn,item.exceeded);
        if (level<0) return;
        String key = "BUDGET:" + item.budget + ":" + item.category + ":" + item.start + ":" + item.end + ":";
        boolean high = level==100;
        if (!high && inbox.contains(userId,key + "100")) return;
        String title = (high ? "Vượt ngân sách: " : "Cảnh báo ngân sách: ") + item.name;
        var percentage = item.spent.movePointRight(2).divide(item.limit,0,RoundingMode.HALF_UP);
        String body = String.format("Bạn đã sử dụng %s%% ngân sách cho '%s' (%,.0f / %,.0f VNĐ).",
                percentage,item.name,item.spent,item.limit);
        inbox.write(new NotificationInbox.Draft(userId,high ? NotificationType.BUDGET_EXCEEDED : NotificationType.BUDGET_ALERT,
                NotificationPriority.HIGH,title,body,"/budget","Xem ngân sách",null,key + level),null);
    }

    static int level(BigDecimal spent, BigDecimal limit, int threshold, boolean warn, boolean exceeded) {
        if (exceeded && spent.compareTo(limit)>=0) return 100;
        if (warn && spent.signum()>0 && threshold>=0 && threshold<100
                && spent.movePointRight(2).compareTo(limit.multiply(BigDecimal.valueOf(threshold)))>=0) {
            return threshold;
        }
        return -1;
    }

    private record Item(UUID budget,UUID category,LocalDate start,LocalDate end,BigDecimal limit,
                        String name,int threshold,boolean warn,boolean exceeded,BigDecimal spent) {}
}
