package com.finance.finance.modules.notification.engine;

import io.micrometer.core.instrument.MeterRegistry;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.ZoneOffset;
import java.util.UUID;

@Component
@RequiredArgsConstructor
final class GroupExpenseDelivery {
    private final JdbcTemplate jdbc;
    private final ObjectProvider<MeterRegistry> metrics;

    void deliver(NotificationEvent event, NotificationEvent.GroupExpense payload) {
        if (jdbc.queryForList("SELECT id FROM core.groups WHERE id=? AND deleted_at IS NULL FOR SHARE",
                UUID.class, payload.groupId()).isEmpty()) return;
        var registry = metrics.getIfAvailable();
        var counts = jdbc.queryForObject("""
                WITH recipients AS (
                    SELECT member.user_id, grp.name AS group_name, exp.description, exp.amount,
                           coalesce(nullif(actor.full_name,''), actor.username, 'Một thành viên') AS actor_name
                    FROM core.group_expenses exp
                    JOIN core.groups grp ON grp.id=exp.group_id AND grp.deleted_at IS NULL
                    JOIN core.group_members member ON member.group_id=grp.id
                    JOIN core.users recipient ON recipient.id=member.user_id AND recipient.deleted_at IS NULL
                    LEFT JOIN core.user_notification_settings settings ON settings.user_id=member.user_id
                    JOIN core.users actor ON actor.id=exp.created_by_user_id
                    WHERE exp.id=? AND exp.group_id=? AND exp.deleted_at IS NULL AND exp.created_by_user_id=?
                      AND member.user_id<>? AND member.notification_enabled IS TRUE AND member.joined_at<=?
                      AND coalesce(settings.group_expense_notify,true)
                    FOR SHARE OF member
                ),
                inserted AS (
                    INSERT INTO core.notifications(user_id,type,priority,title,body,action_url,action_text,
                                                   dedup_key,outbox_event_id)
                    SELECT user_id, 'GROUP_EXPENSE','NORMAL',left('Giao dịch mới trong nhóm '||group_name,255),
                           actor_name||' vừa thêm khoản chi "'||description||'" với số tiền '||
                           to_char(trunc(amount),'FM999G999G999G999G990')||'đ trong nhóm '||group_name||'.',
                           '/groups?groupId='||?||'&tab=EXPENSES','Xem chi tiêu',?,?
                    FROM recipients ORDER BY user_id
                    """ + NotificationInbox.IGNORE_DUPLICATE + """
                    RETURNING 1
                )
                SELECT (SELECT count(*) FROM recipients)-(SELECT count(*) FROM inserted)
                """, Long.class,UUID.fromString(event.aggregateId()),payload.groupId(),event.actorId(),event.actorId(),
                event.occurredAt().atOffset(ZoneOffset.UTC),payload.groupId().toString(),event.businessKey(),event.eventId());
        if (registry != null && counts != null && counts > 0) {
            registry.counter("finora.notification.duplicate").increment(counts);
        }
    }
}
