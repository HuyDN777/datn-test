package com.finance.finance;

import static com.finance.finance.SessionTestTokens.issue;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.test.context.TestPropertySource;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import java.util.*;

@EnabledIfEnvironmentVariable(named = "FINORA_PHASE1_PG_PORT", matches = "[0-9]{2,5}")
@TestPropertySource(properties = "logging.level.root=WARN")
class MessagingPhaseTwoPostgresTest extends MessagingPhaseOnePostgresTest {
    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder request(String uri) {
        return get(uri).header("Authorization", "Bearer " + issue(jwt, testSessions, reader));
    }

    @Test
    void chatHistoryTiesDeletesMembershipAndLargeUnread() throws Exception {
        db.update("""
                insert into core.group_messages(group_id,sender_id,message_type,content,created_at)
                select ?,?,'TEXT','message-'||i, timestamp with time zone '2025-01-01 00:00:00+00'
                from generate_series(1,1001) i
                """, group, author.getId());
        db.update("""
                insert into core.group_messages(group_id,sender_id,message_type,content,deleted_at)
                values (?,?,'TEXT','self',null),(?,?,'TEXT','deleted',now())
                """, group, reader.getId(), group, author.getId());
        assertThat(messages.getUnreadCount(group, reader.getId())).isEqualTo(1001);
        var summary = json.readTree(mvc.perform(request("/api/v1/groups/chat-summary"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(summary.size()).isOne();
        assertThat(summary.get(0).get("unreadCount").asInt()).isEqualTo(1001);
        assertThat(summary.get(0).get("lastMessagePreview").asText()).isEqualTo("self");

        String endpoint = "/api/v1/groups/" + group + "/messages/history";
        Set<String> all = new HashSet<>();
        String cursor = null, firstCursor = null;
        do {
            var req = request(endpoint).param("size", "100");
            if (cursor != null) req.param("cursor", cursor);
            var page = json.readTree(mvc.perform(req).andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsByteArray());
            page.get("items").forEach(item -> assertThat(all.add(item.get("id").asText())).isTrue());
            cursor = page.get("hasMore").asBoolean() ? page.get("nextCursor").asText() : null;
            if (firstCursor == null) firstCursor = cursor;
        } while (cursor != null);
        assertThat(all).hasSize(1002);
        mvc.perform(request(endpoint).param("cursor", firstCursor + "bad")).andExpect(status().isBadRequest());
        db.update("insert into core.group_members(group_id,user_id) values (?,?)", otherGroup, reader.getId());
        mvc.perform(request("/api/v1/groups/" + otherGroup + "/messages/history").param("cursor", firstCursor))
                .andExpect(status().isBadRequest());
        db.update("delete from core.group_members where group_id=? and user_id=?", group, reader.getId());
        mvc.perform(request(endpoint)).andExpect(status().isNotFound());
    }

    @Test
    void inboxCursorAndBadgeKeepOwnershipAndFilterScope() throws Exception {
        db.update("""
                insert into core.notifications(user_id,type,priority,title,body,is_read,created_at)
                values (?,'SYSTEM','LOW','one','text',false,'2025-01-01'),(?,'SYSTEM','LOW','two','text',false,'2025-01-01'),
                       (?,'SYSTEM','LOW','private','text',false,'2025-01-01')
                """, reader.getId(), reader.getId(), outsider.getId());
        var a = json.readTree(mvc.perform(request("/api/v1/notifications/history").param("page_size","1")
                        .param("is_read","false")).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray()).get("data");
        assertThat(a.get("hasMore").asBoolean()).isTrue();
        String cursor = a.get("nextCursor").asText();
        var b = json.readTree(mvc.perform(request("/api/v1/notifications/history").param("page_size","1")
                        .param("is_read","false").param("cursor",cursor)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray()).get("data");
        assertThat(b.get("items").get(0).get("id").asText()).isNotEqualTo(a.get("items").get(0).get("id").asText());
        assertThat(b.get("hasMore").asBoolean()).isFalse();
        mvc.perform(request("/api/v1/notifications/history").param("cursor",cursor)).andExpect(status().isBadRequest());
        for (String path : List.of("/badge", "/unread-count")) {
            var result = json.readTree(mvc.perform(request("/api/v1/notifications"+path))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
            assertThat(result.get("data").get("unread_count").asInt()).isEqualTo(2);
        }
        String first = a.get("items").get(0).get("id").asText();
        String token = "Bearer " + issue(jwt, testSessions, reader);
        var pool = java.util.concurrent.Executors.newFixedThreadPool(3);
        try {
            var one = pool.submit(() -> mvc.perform(put("/api/v1/notifications/" + first + "/read")
                    .header("Authorization",token)).andExpect(status().isOk()));
            var all = pool.submit(() -> mvc.perform(put("/api/v1/notifications/read-all")
                    .header("Authorization",token)).andExpect(status().isOk()));
            var incoming = pool.submit(() -> notifications.createNotification(reader.getId(),
                    com.finance.finance.common.enums.NotificationType.SYSTEM, null, "concurrent", "body", null,null));
            one.get(); all.get(); incoming.get();
            String readAt = db.queryForObject("select read_at::text from core.notifications where id=?", String.class, UUID.fromString(first));
            assertThat(readAt).isNotNull();
            notifications.markAsRead(reader.getId(), UUID.fromString(first));
            assertThat(db.queryForObject("select read_at::text from core.notifications where id=?", String.class, UUID.fromString(first)))
                    .isEqualTo(readAt);
        } finally {
            pool.shutdownNow();
        }
    }
}
