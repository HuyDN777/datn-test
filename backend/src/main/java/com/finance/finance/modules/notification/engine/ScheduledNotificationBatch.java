package com.finance.finance.modules.notification.engine;

import com.finance.finance.common.enums.NotificationPriority;
import com.finance.finance.common.enums.NotificationType;
import com.finance.finance.modules.admin.entity.NotificationTemplate;
import com.finance.finance.modules.admin.repository.NotificationTemplateRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.NumberFormat;
import java.time.*;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

@Component
@RequiredArgsConstructor
final class ScheduledNotificationBatch {
    static final int BATCH_SIZE = 200;
    private final NamedParameterJdbcTemplate jdbc;
    private final NotificationTemplateRepository templates;
    private final NotificationInbox inbox;
    private final NotificationJobClock clock;

    private record Recipient(UUID id,String name,String fullName,String tier,Instant expiry) {}
    private record Weekly(UUID id,BigDecimal current,BigDecimal previous) {}

    NotificationEvent.JobSlot deliver(NotificationEvent event, NotificationEvent.JobSlot slot) {
        var slotInstant = slot.job().scheduledFor(slot.date()).toInstant();
        var now = clock.now();
        if (!now.isBefore(slotInstant.plus(slot.job().grace()))) return null;
        String code = switch (slot.job()) {
            case DAILY_EXPENSE -> "AUTO_DAILY_20PM_NO_TX";
            case WEEKLY_REPORT -> "AUTO_WEEKLY_REPORT";
            case MONTHLY_BUDGET -> "AUTO_MONTHLY_BUDGET";
            case VIP_EXPIRY -> "AUTO_VIP_EXPIRY";
        };
        var template = templates.findByCode(code).orElse(null);
        if (template != null && Boolean.FALSE.equals(template.getIsActive())) return null;

        var users=recipients(slot,template,now,slotInstant);
        var weekly = slot.job()==NotificationEvent.Job.WEEKLY_REPORT ? weekly(slot.date(),users) : Map.<UUID,Weekly>of();
        int created = inbox.writeBatch(users.stream().map(user -> draft(slot,user,template,weekly.get(user.id()))).toList(),
                event.eventId());
        if (created > 0 && template != null) jdbc.update("""
                UPDATE core.notification_templates SET total_dispatched=coalesce(total_dispatched,0)+:count,
                  last_dispatched_at=CURRENT_TIMESTAMP WHERE id=:id
                """,new MapSqlParameterSource("count",created).addValue("id",template.getId()));
        return users.size()<BATCH_SIZE ? null
                : new NotificationEvent.JobSlot(slot.job(),slot.date(),users.getLast().id());
    }

    private List<Recipient> recipients(NotificationEvent.JobSlot slot, NotificationTemplate template, Instant now,
                                       Instant slotInstant) {
        var params=new MapSqlParameterSource("day",slot.date()).addValue("after",slot.afterUserId())
                .addValue("now",now.atOffset(ZoneOffset.UTC)).addValue("slot",slotInstant.atOffset(ZoneOffset.UTC))
                .addValue("expiry",now.plus(Duration.ofDays(3)).atOffset(ZoneOffset.UTC))
                .addValue("size",BATCH_SIZE);
        String after=slot.afterUserId()==null ? "" : " AND u.id>:after";
        String eligibility=switch (slot.job()) {
            case DAILY_EXPENSE -> """
                     AND NOT EXISTS (SELECT 1 FROM core.transactions t WHERE t.user_id=u.id
                                      AND t.occurred_date=:day AND t.deleted_at IS NULL)
                    """;
            case WEEKLY_REPORT -> " AND coalesce(s.weekly_report_notify,true)";
            case VIP_EXPIRY -> " AND u.subscription_tier<>'FREE' AND u.subscription_expires_at>:now AND u.subscription_expires_at<=:expiry";
            case MONTHLY_BUDGET -> "";
        };
        String target=template!=null ? template.getTargetAudience() : null;
        String audience=slot.job()==NotificationEvent.Job.DAILY_EXPENSE || target==null ? "" : switch (target) {
            case "FREE_ONLY" -> " AND coalesce(u.subscription_tier::text,'FREE')='FREE'";
            case "PREMIUM_ONLY" -> " AND u.subscription_tier<>'FREE'";
            default -> "";
        };
        return jdbc.query("""
                SELECT u.id, coalesce(nullif(u.full_name,''),u.username,'bạn'),u.full_name,
                       u.subscription_tier,u.subscription_expires_at
                FROM core.users u
                LEFT JOIN core.user_notification_settings s ON s.user_id=u.id
                WHERE u.deleted_at IS NULL AND u.user_status='ACTIVE' AND u.created_at<=:slot
                """+after+eligibility+audience+" ORDER BY u.id LIMIT :size FOR KEY SHARE OF u",params,(rs,n)->{
            var expiry=rs.getObject(5,OffsetDateTime.class);
            return new Recipient(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getString(4),
                    expiry==null?null:expiry.toInstant());
        });
    }

    private Map<UUID,Weekly> weekly(LocalDate end,List<Recipient> users) {
        if (users.isEmpty()) return Map.of();
        return jdbc.query("""
                SELECT t.user_id,
                       coalesce(sum(coalesce(t.base_amount,t.amount)) FILTER (WHERE t.occurred_date>=:middle),0),
                       coalesce(sum(coalesce(t.base_amount,t.amount)) FILTER (WHERE t.occurred_date<:middle),0)
                FROM core.transactions t WHERE t.user_id IN (:users) AND t.type='EXPENSE'
                    AND t.deleted_at IS NULL AND NOT t.is_excluded_from_report
                    AND t.occurred_date>=:start AND t.occurred_date<:end
                GROUP BY t.user_id
                """,new MapSqlParameterSource("users",users.stream().map(Recipient::id).toList())
                .addValue("start",end.minusWeeks(2)).addValue("middle",end.minusWeeks(1)).addValue("end",end),
                (rs,n)->new Weekly(rs.getObject(1,UUID.class),rs.getBigDecimal(2),rs.getBigDecimal(3)))
                .stream().collect(Collectors.toMap(Weekly::id, Function.identity()));
    }

    private NotificationInbox.Draft draft(NotificationEvent.JobSlot slot,Recipient user,
                                           NotificationTemplate template,Weekly weekly) {
        String title,body,url,action,data=null;
        NotificationType type;
        NotificationPriority priority=priority(slot,template);
        String key=slot.job()+":"+slot.date();
        switch (slot.job()) {
            case DAILY_EXPENSE -> {
                type=NotificationType.SYSTEM;
                title=title(template,"Hôm nay bạn chưa ghi nhận chi tiêu nào? 📝");
                body=body(template,"Chào {user_name}, đã 20:00 rồi! Hôm nay bạn có khoản chi tiêu nào chưa kịp ghi chép không? Hãy dành 1 phút để cập nhật nhé.")
                        .replace("{user_name}",user.fullName()==null?"bạn":user.fullName());
                url="/add-transaction"; action="Thêm giao dịch ngay";
            }
            case WEEKLY_REPORT -> {
                type=NotificationType.WEEKLY_SUMMARY;
                String summary=summary(weekly);
                title=title(template,"📊 Báo cáo tài chính tuần của bạn đã sẵn sàng!")
                        .replace("{spending_summary}",summary);
                body=body(template,"Tuần qua bạn đã chi {spending_summary}. Xem ngay báo cáo nhé!")
                        .replace("{spending_summary}",summary);
                LocalDate from=slot.date().minusWeeks(1), to=slot.date().minusDays(1);
                url="/reports?period=last_week&from="+from+"&to="+to;
                data="{\"periodPreset\":\"LAST_WEEK\",\"fromDate\":\""+from+"\",\"toDate\":\""+to+"\"}";
                action="Xem ngay";
                key="WEEKLY_REPORT:"+from;
            }
            case MONTHLY_BUDGET -> {
                type=NotificationType.BUDGET_ALERT;
                title=title(template,"Đầu tháng mới: Đặt hạn mức chi tiêu 🎯");
                body=body(template,"Chào {user_name}, tháng mới đã bắt đầu! Hãy thiết lập ngân sách tháng để kiểm soát chi tiêu hợp lý.");
                url="/budget"; action="Thiết lập ngay";
                key="MONTHLY_BUDGET:"+YearMonth.from(slot.date());
            }
            case VIP_EXPIRY -> {
                type=NotificationType.SYSTEM;
                title=title(template,"Gói cước VIP sắp hết hạn ⚠️").replace("{subscription_tier}",user.tier());
                body=body(template,"Gói {subscription_tier} của bạn sẽ hết hạn trong 3 ngày tới. Gia hạn ngay để không bị gián đoạn tính năng không giới hạn OCR và FinAI.")
                        .replace("{subscription_tier}",user.tier());
                url="/pricing"; action="Gia hạn ngay";
                key="VIP_EXPIRY:"+user.expiry();
            }
            default -> throw new IllegalArgumentException("Invalid notification job");
        }
        if (slot.job()!=NotificationEvent.Job.DAILY_EXPENSE) {
            title=title.replace("{user_name}",user.name());
            body=body.replace("{user_name}",user.name());
        }
        return new NotificationInbox.Draft(user.id(),type,priority,title,body,url,action,data,key);
    }

    private String title(NotificationTemplate t,String fallback) {
        return t==null||t.getTitle()==null?fallback:t.getTitle();
    }

    private String body(NotificationTemplate t,String fallback) {
        return t==null||t.getBodyTemplate()==null?fallback:t.getBodyTemplate();
    }

    private NotificationPriority priority(NotificationEvent.JobSlot slot,NotificationTemplate t) {
        var fallback=slot.job()==NotificationEvent.Job.VIP_EXPIRY?NotificationPriority.HIGH:NotificationPriority.NORMAL;
        if (slot.job()==NotificationEvent.Job.DAILY_EXPENSE || t==null || t.getPriority()==null) return fallback;
        try {
            return NotificationPriority.valueOf(t.getPriority().trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            return fallback;
        }
    }

    private String summary(Weekly row) {
        BigDecimal current=row==null?BigDecimal.ZERO:row.current(), previous=row==null?BigDecimal.ZERO:row.previous();
        var format=NumberFormat.getNumberInstance(Locale.forLanguageTag("vi-VN"));
        String value=format.format(current.setScale(0,RoundingMode.HALF_UP))+"đ";
        if (previous.signum()<=0) return value+(current.signum()>0?" trong tuần vừa qua":" (chưa phát sinh giao dịch chi tiêu)");
        int direction=current.compareTo(previous);
        if (direction==0) return value+", giữ nguyên mức chi so với tuần trước";
        String percent=current.subtract(previous).abs().multiply(BigDecimal.valueOf(100))
                .divide(previous,0,RoundingMode.HALF_UP).toPlainString();
        return value+(direction<0?", giảm ":", tăng ")+percent+"% so với tuần trước";
    }
}
