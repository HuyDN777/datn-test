package com.finance.finance.modules.notification.engine;

import com.finance.finance.common.enums.NotificationPriority;
import com.finance.finance.common.enums.NotificationType;
import com.finance.finance.modules.goal.entity.Goal;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;

@Component
@RequiredArgsConstructor
public class GoalMilestones {
    private final NotificationInbox inbox;

    public void evaluate(Goal goal, BigDecimal previousAmount, BigDecimal previousTarget) {
        for (int milestone : new int[]{50,100}) {
            if (reached(previousAmount,previousTarget,milestone)
                    || !reached(goal.getCurrentAmount(),goal.getTargetAmount(),milestone)) continue;
            boolean achieved = milestone==100;
            String title = (achieved ? "Bạn đã hoàn thành mục tiêu: " : "Cột mốc mục tiêu: ") + goal.getName();
            String body = achieved
                    ? String.format("Bạn đã tích lũy đủ %,.0f VNĐ cho mục tiêu '%s'.",goal.getTargetAmount(),goal.getName())
                    : String.format("Mục tiêu '%s' đã đạt mốc 50%% (%,.0f / %,.0f VNĐ).",
                            goal.getName(),goal.getCurrentAmount(),goal.getTargetAmount());
            inbox.write(new NotificationInbox.Draft(goal.getUserId(),
                    achieved ? NotificationType.GOAL_ACHIEVED : NotificationType.GOAL_MILESTONE,
                    achieved ? NotificationPriority.HIGH : NotificationPriority.NORMAL,
                    title,body,"/goals","Xem mục tiêu",null,"GOAL:" + goal.getId() + ":" + milestone),null);
        }
    }

    static boolean reached(BigDecimal amount, BigDecimal target, int milestone) {
        return amount!=null && target!=null && target.signum()>0
                && amount.movePointRight(2).compareTo(target.multiply(BigDecimal.valueOf(milestone)))>=0;
    }
}
