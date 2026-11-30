package com.finance.finance.modules.notification.engine;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

class NotificationPoliciesTest {
    @Test
    void budgetUsesExactThresholdAndHighestEnabledLevel() {
        var limit=BigDecimal.valueOf(100);
        assertThat(BudgetAlerts.level(new BigDecimal("79.999"),limit,80,true,true)).isEqualTo(-1);
        assertThat(BudgetAlerts.level(new BigDecimal("80.00"),limit,80,true,true)).isEqualTo(80);
        assertThat(BudgetAlerts.level(BigDecimal.valueOf(105),limit,80,true,true)).isEqualTo(100);
        assertThat(BudgetAlerts.level(BigDecimal.valueOf(105),limit,75,true,false)).isEqualTo(75);
        assertThat(BudgetAlerts.level(BigDecimal.valueOf(105),limit,75,false,false)).isEqualTo(-1);
    }

    @Test
    void goalChecksRatioAndSupportsChangingTargets() {
        assertThat(GoalMilestones.reached(BigDecimal.valueOf(45),BigDecimal.valueOf(100),50)).isFalse();
        assertThat(GoalMilestones.reached(BigDecimal.valueOf(65),BigDecimal.valueOf(100),50)).isTrue();
        assertThat(GoalMilestones.reached(BigDecimal.valueOf(45),BigDecimal.valueOf(40),100)).isTrue();
        assertThat(GoalMilestones.reached(BigDecimal.valueOf(45),BigDecimal.ZERO,50)).isFalse();
    }

    @Test
    void eventRejectsUnsupportedSchemaAndMismatchedPayload() {
        UUID id=UUID.randomUUID();
        var payload=new NotificationEvent.GroupExpense(UUID.randomUUID());
        assertThatIllegalArgumentException().isThrownBy(()->new NotificationEvent(id,
                NotificationEvent.Type.GROUP_EXPENSE_CREATED,"GROUP_EXPENSE",id.toString(),
                id,Instant.now(),2,id.toString(),"key",payload));
        assertThatIllegalArgumentException().isThrownBy(()->new NotificationEvent(id,
                NotificationEvent.Type.NOTIFICATION_JOB_DUE,"NOTIFICATION_JOB",id.toString(),
                id,Instant.now(),1,id.toString(),"key",payload));
    }
}
