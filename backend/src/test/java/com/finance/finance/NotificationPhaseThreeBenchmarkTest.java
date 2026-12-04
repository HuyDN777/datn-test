package com.finance.finance;

import static com.finance.finance.SessionTestTokens.issue;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.MediaType;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@EnabledIfEnvironmentVariable(named="FINORA_PHASE3_BENCH",matches="true")
class NotificationPhaseThreeBenchmarkTest extends MessagingPhaseOnePostgresTest {
    @Test
    void groupExpenseApiFanoutWorkloads() throws Exception {
        UUID category=db.queryForObject("SELECT id FROM core.categories WHERE kind='EXPENSE' AND is_system AND deleted_at IS NULL LIMIT 1",UUID.class);
        UUID actor=author.getId();
        db.update("INSERT INTO core.group_finance_configs(group_id) VALUES (?) ON CONFLICT DO NOTHING",group);
        db.update("INSERT INTO core.group_funds(group_id,balance) VALUES (?,100000) ON CONFLICT (group_id) DO UPDATE SET balance=100000",group);
        String authorization="Bearer "+issue(jwt, testSessions, author);
        int recipients=1;
        for(var size : new int[]{5,20,100}){
            db.update("""
                WITH inserted AS (
                   INSERT INTO core.users(email,user_status) SELECT gen_random_uuid()||'@bench.example.test','ACTIVE'
                   FROM generate_series(1,?) RETURNING id
                )
                INSERT INTO core.group_members(group_id,user_id) SELECT ?,id FROM inserted
                """,size-recipients,group);
            recipients=size;
            byte[] body=json.writeValueAsBytes(Map.of("description","Synthetic benchmark","amount",100,
                    "paidByUserId",actor,"financialPurpose","FUND_EXPENSE","paymentSource","GROUP_FUND",
                    "expenseDate",LocalDate.now().toString(),"categoryId",category.toString()));
            var times=new ArrayList<Double>();
            for(int i=0;i<25;i++){
                long start=System.nanoTime();
                mvc.perform(post("/api/v1/groups/"+group+"/expenses")
                        .header("Authorization",authorization).header("Idempotency-Key",UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isCreated());
                if(i>=5) times.add((System.nanoTime()-start)/1_000_000.0);
            }
            Collections.sort(times);
            System.out.printf(Locale.ROOT,"PHASE3_API recipients=%d n=%d p50_ms=%.2f p95_ms=%.2f p99_ms=%.2f%n",
                    size,times.size(),times.get(9),times.get(18),times.get(19));
        }
    }
}
