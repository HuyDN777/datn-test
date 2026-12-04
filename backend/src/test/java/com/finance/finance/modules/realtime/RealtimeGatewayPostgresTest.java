package com.finance.finance.modules.realtime;

import static com.finance.finance.SessionTestTokens.issue;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finance.finance.common.enums.NotificationPriority;
import com.finance.finance.common.enums.NotificationType;
import com.finance.finance.common.security.JwtTokenProvider;
import com.finance.finance.modules.auth.service.TokenService;
import com.finance.finance.modules.notification.service.NotificationService;
import com.finance.finance.modules.notification.engine.NotificationOutbox;
import com.finance.finance.modules.notification.engine.NotificationWorker;
import com.finance.finance.modules.admin.service.AdminBroadcastService;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.repository.UserRepository;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

import static org.assertj.core.api.Assertions.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
@EnabledIfEnvironmentVariable(named="FINORA_PHASE4_PG_PORT",matches="[0-9]{2,5}")
class RealtimeGatewayPostgresTest {
    static final Duration EVENT=Duration.ofSeconds(5);
    static final Duration ABSENT=Duration.ofMillis(450);
    private static final String SECRET="Synthetic-phase-four-test-only-key-not-used-outside-Junit-001";
    private static final String ISSUER="finora-phase4-integration";
    private static final String WEB_ORIGIN="https://realtime.example.test";
    static final String PERSONAL="/user/queue/realtime";
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired UserRepository users;
    @Autowired JwtTokenProvider jwt;
    @Autowired TokenService testSessions;
    @Autowired ObjectMapper json;
    @Autowired NotificationService inbox;
    @Autowired PlatformTransactionManager transactions;
    @Autowired RealtimeCommitRelay relay;
    @Autowired RealtimeSessions sessions;
    @Autowired org.springframework.context.ApplicationContext context;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean RealtimeAccess acl;
    @Autowired NotificationOutbox outbox;
    @Autowired NotificationWorker worker;
    @Autowired AdminBroadcastService broadcasts;
    final HttpClient http=HttpClient.newBuilder().connectTimeout(EVENT).build();

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url",()->"jdbc:postgresql://127.0.0.1:"+System.getenv("FINORA_PHASE4_PG_PORT")
                +"/"+System.getenv().getOrDefault("FINORA_PHASE4_PG_DATABASE","finora_phase4_test"));
        p.add("spring.datasource.username",()->"finora_test");
        p.add("spring.datasource.password",()->"finora_test_local");
        p.add("app.admin.username",()->"phase4-test-admin");
        p.add("app.admin.email",()->"phase4-test-admin@example.test");
        p.add("app.admin.password",()->"phase4-test-admin-local-only");
        p.add("app.admin.broadcast-worker-enabled",()->false);
        p.add("app.monitoring.telemetry-enabled",()->false);
        p.add("app.notifications.worker-enabled",()->false);
        p.add("app.notifications.scheduler-enabled",()->false);
        p.add("app.realtime.enabled",()->true);
        p.add("app.realtime.allowed-origins",()->WEB_ORIGIN);
        p.add("app.security.allowed-origins",()->WEB_ORIGIN);
        p.add("app.jwt.secret",()->SECRET);
        p.add("app.jwt.issuer",()->ISSUER);
    }

    @BeforeEach void ready() throws Exception { await(relay::listening); }

    @Test
    void stompExecutorsRemainBoundedAndSeparateFromApplicationAsyncTasks() {
        var type=org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor.class;
        var application=context.getBean("applicationTaskExecutor",type);
        var inbound=context.getBean("clientInboundChannelExecutor",type);
        var outbound=context.getBean("clientOutboundChannelExecutor",type);
        assertThat(inbound).isNotSameAs(application);
        assertThat(outbound).isNotSameAs(application);
        assertThat(inbound.getMaxPoolSize()).isEqualTo(1);
        assertThat(outbound.getMaxPoolSize()).isEqualTo(8);
        assertThat(inbound.getQueueCapacity()).isEqualTo(256);
        assertThat(outbound.getQueueCapacity()).isEqualTo(256);
    }

    @Test
    void rejectsInvalidExpiredLockedAndUnauthorizedFrames() throws Exception {
        var author=user();
        var locked=user();
        String lockedToken=issue(jwt, testSessions, locked);
        db.update("UPDATE core.users SET user_status='LOCKED' WHERE id=?",locked.getId());
        String expired=Jwts.builder().subject(author.getId().toString()).issuer(ISSUER)
                .expiration(Date.from(Instant.now().minusSeconds(60)))
                .signWith(Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8))).compact();
        for (String rejected : new String[]{"broken",expired,lockedToken}) {
            try(var peer=StompTestPeer.open(ws(),null)) {
                peer.connect(rejected);
                assertThat(peer.rejected(Duration.ofSeconds(8))).isTrue();
            }
        }
        assertThatThrownBy(()->StompTestPeer.open(ws(),"https://foreign.example.test"))
                .hasCauseInstanceOf(java.net.http.WebSocketHandshakeException.class);
        assertThatThrownBy(()->StompTestPeer.open(URI.create(ws()+"?access_token=test"),null))
                .hasCauseInstanceOf(java.net.http.WebSocketHandshakeException.class);
        try(var peer=connected(author,WEB_ORIGIN)) {
            peer.subscribe("/user/"+locked.getId()+"/queue/realtime");
            assertThat(peer.rejected(Duration.ofSeconds(8))).isTrue();
        }
        try(var peer=joined(author)) {
            peer.send("/queue/realtime","{}");
            assertThat(peer.rejected(Duration.ofSeconds(8))).isTrue();
        }
        try(var peer=joined(author)) {
            peer.send("/app/chat/typing",json.writeValueAsString(java.util.Map.of(
                    "groupId",UUID.randomUUID(),"typing",true,"userId",locked.getId())));
            assertThat(peer.rejected(Duration.ofSeconds(8))).isTrue();
        }
    }

    @Test
    void messagesAreScopedAndCommittedAndRestIdempotencyDoesNotRepublish() throws Exception {
        var actor=user();
        var reader=user();
        var outsider=user();
        UUID group=group(actor,reader);
        try (var a=joined(actor); var b=joined(reader); var foreign=joined(outsider)) {
            String key=UUID.randomUUID().toString();
            UUID id=send(actor,group,key);
            var event=a.event(json,"message.created",group,id,EVENT);
            assertThat(event).isNotNull();
            assertThat(event.path("payload").isEmpty()).isTrue();
            assertThat(event.path("schemaVersion").asInt()).isEqualTo(1);
            assertThat(b.event(json,"message.created",group,id,EVENT)).isNotNull();
            assertThat(foreign.event(json,"message.created",group,null,ABSENT)).isNull();
            assertThat(send(actor,group,key)).isEqualTo(id);
            assertThat(a.event(json,"message.created",group,id,ABSENT)).isNull();
            UUID rolledBack=UUID.randomUUID();
            new TransactionTemplate(transactions).executeWithoutResult(status->{
                db.update("""
                        INSERT INTO core.group_messages(id,group_id,sender_id,message_type,content)
                        VALUES (?,?,?,'TEXT','rolled back synthetic')
                        """,rolledBack,group,actor.getId());
                status.setRollbackOnly();
            });
            assertThat(b.event(json,"message.created",group,rolledBack,ABSENT)).isNull();
            db.update("DELETE FROM core.group_members WHERE group_id=? AND user_id=?",group,reader.getId());
            assertThat(b.event(json,"group.access.revoked",group,null,EVENT)).isNotNull();
            UUID next=send(actor,group,UUID.randomUUID().toString());
            assertThat(a.event(json,"message.created",group,next,EVENT)).isNotNull();
            assertThat(b.event(json,"message.created",group,next,ABSENT)).isNull();
        }
    }

    @Test
    void notificationsReachOnlyOwnersDevicesAfterCommitAndMarkAllIsBulk() throws Exception {
        var actor=user();
        var outsider=user();
        try(var a=joined(actor); var otherDevice=joined(actor); var foreign=joined(outsider)) {
            db.update("""
                    INSERT INTO core.notifications(user_id,type,priority,title,body)
                    SELECT ?,'SYSTEM','NORMAL','Synthetic unread inbox','Body' FROM generate_series(1,1000)
                    """,actor.getId());
            assertThat(a.event(json,"notification.bulk.updated",null,null,EVENT)).isNotNull();
            assertThat(otherDevice.event(json,"notification.bulk.updated",null,null,EVENT)).isNotNull();
            var tx=new TransactionTemplate(transactions);
            UUID id=tx.execute(status -> {
                UUID created=inbox.createNotification(actor.getId(),NotificationType.SYSTEM,NotificationPriority.NORMAL,
                        "Synthetic private title","Synthetic private body","/dashboard","Open").getId();
                try {
                    assertThat(a.event(json,"notification.created",null,created,ABSENT)).isNull();
                } catch (Exception ex) { throw new IllegalStateException(ex); }
                return created;
            });
            assertThat(a.event(json,"notification.created",null,id,EVENT)).isNotNull();
            assertThat(otherDevice.event(json,"notification.created",null,id,EVENT)).isNotNull();
            assertThat(foreign.event(json,"notification.created",null,null,ABSENT)).isNull();
            assertThat(a.event(json,"badge.updated",null,null,EVENT)).isNotNull();

            inbox.markAllAsRead(actor.getId());
            assertThat(a.event(json,"notification.bulk.updated",null,null,EVENT)).isNotNull();
            assertThat(otherDevice.event(json,"notification.bulk.updated",null,null,EVENT)).isNotNull();
            assertThat(a.event(json,"notification.read.updated",null,null,ABSENT)).isNull();
            inbox.markAllAsRead(actor.getId());
            assertThat(a.event(json,"notification.bulk.updated",null,null,ABSENT)).isNull();

            UUID single=inbox.createNotification(actor.getId(),NotificationType.SYSTEM,NotificationPriority.NORMAL,
                    "Single change","Synthetic","/dashboard","Open").getId();
            assertThat(otherDevice.event(json,"notification.created",null,single,EVENT)).isNotNull();
            inbox.markAsRead(actor.getId(),single);
            assertThat(otherDevice.event(json,"notification.read.updated",null,single,EVENT)).isNotNull();
            inbox.deleteNotification(actor.getId(),single);
            assertThat(otherDevice.event(json,"notification.deleted",null,single,EVENT)).isNotNull();

            db.update("""
                    INSERT INTO core.notifications(user_id,type,priority,title,body)
                    SELECT ?,'SYSTEM','NORMAL','Synthetic burst','Body' FROM generate_series(1,50)
                    """,actor.getId());
            assertThat(otherDevice.event(json,"notification.bulk.updated",null,null,EVENT)).isNotNull();


            long old=actor.getSessionVersion();
            db.update("UPDATE core.users SET session_version=? WHERE id=?",old+1,actor.getId());
            assertThat(a.command("CLOSED",EVENT)).isTrue();
            assertThat(otherDevice.command("CLOSED",EVENT)).isTrue();
        }
    }

    @Test
    void typingHasAuthoritativeActorAndExpiresAfterDisconnectOrTtl() throws Exception {
        var actor=user();
        var reader=user();
        var stranger=user();
        UUID group=group(actor,reader);
        try(var a=joined(actor);var b=joined(reader);var foreign=joined(stranger)) {
            String body=json.writeValueAsString(java.util.Map.of("groupId",group,"typing",true));
            foreign.send("/app/chat/typing",body);
            assertThat(b.event(json,"typing.started",group,null,ABSENT)).isNull();
            a.send("/app/chat/typing",body);
            var signal=b.event(json,"typing.started",group,null,EVENT);
            assertThat(signal).isNotNull();
            assertThat(signal.path("payload").path("userId").asText()).isEqualTo(actor.getId().toString());
            assertThat(b.event(json,"typing.stopped",group,null,Duration.ofSeconds(9))).isNotNull();
            a.send("/app/chat/typing",body);
            assertThat(b.event(json,"typing.started",group,null,EVENT)).isNotNull();
            a.abort();
            assertThat(b.event(json,"typing.stopped",group,null,EVENT)).isNotNull();
        }
    }

    @Test
    void editReactionReadDeleteAndRecallInvalidateThroughExistingRestRoutes() throws Exception {
        var author=user(); var reader=user();
        UUID group=group(author,reader);
        String base="/api/v1/groups/"+group+"/messages";
        try(var a=joined(author);var b=joined(reader)) {
            UUID id=send(author,group,UUID.randomUUID().toString());
            assertThat(b.event(json,"message.created",group,id,EVENT)).isNotNull();
            assertThat(request(author,"PUT",base+"/"+id,
                    json.writeValueAsString(java.util.Map.of("content","Edited")),null).statusCode()).isEqualTo(200);
            assertThat(b.event(json,"message.updated",group,id,EVENT)).isNotNull();
            assertThat(request(reader,"POST",base+"/"+id+"/react?reaction=LIKE",null,null).statusCode()).isEqualTo(200);
            assertThat(a.event(json,"reaction.updated",group,id,EVENT)).isNotNull();
            String receipts=json.writeValueAsString(java.util.Map.of("messageIds",java.util.List.of(id)));
            assertThat(request(reader,"POST",base+"/mark-read",receipts,null).statusCode()).isEqualTo(204);
            assertThat(a.event(json,"chat.read.updated",group,null,EVENT)).isNotNull();
            assertThat(request(reader,"POST",base+"/mark-read",receipts,null).statusCode()).isEqualTo(204);
            assertThat(a.event(json,"chat.read.updated",group,null,ABSENT)).isNull();
            assertThat(request(author,"POST",base+"/"+id+"/recall",null,null).statusCode()).isEqualTo(200);
            assertThat(b.event(json,"message.recalled",group,id,EVENT)).isNotNull();
            UUID another=send(author,group,UUID.randomUUID().toString());
            assertThat(b.event(json,"message.created",group,another,EVENT)).isNotNull();
            assertThat(request(author,"DELETE",base+"/"+another,null,null).statusCode()).isEqualTo(204);
            assertThat(b.event(json,"message.deleted",group,another,EVENT)).isNotNull();
        }
    }

    @Test
    void outboxAndNativeBroadcastEmitOnlyActualInboxInserts() throws Exception {
        var author=user(); var reader=user();
        UUID group=group(author,reader);
        try (var peer=joined(reader)) {
            UUID expense=new TransactionTemplate(transactions).execute(status -> {
                UUID id=db.queryForObject("""
                     INSERT INTO core.group_expenses(group_id,description,amount,currency,paid_by_user_id,split_method,expense_date,created_by_user_id)
                     VALUES (?,'Synthetic expense',100,'VND',?,'EQUAL',CURRENT_DATE,?) RETURNING id
                     """,UUID.class,group,author.getId(),author.getId());
                outbox.enqueueGroupExpense(id,group,author.getId());
                return id;
            });
            UUID event=db.queryForObject("SELECT id FROM core.notification_outbox WHERE aggregate_id=?",UUID.class,expense.toString());
            assertThat(db.queryForObject("SELECT next_attempt_at=created_at FROM core.notification_outbox WHERE id=?",
                    Boolean.class,event)).isTrue();
            assertThat(peer.event(json,"notification.created",null,null,ABSENT)).isNull();
            execOutbox(event);
            UUID id=db.queryForObject("SELECT id FROM core.notifications WHERE outbox_event_id=?",UUID.class,event);
            assertThat(peer.event(json,"notification.created",null,id,EVENT)).isNotNull();
            db.update("UPDATE core.notification_outbox SET status='DEAD' WHERE id=?",event);
            assertThat(outbox.replay(event)).isTrue();
            execOutbox(event);
            assertThat(peer.event(json,"notification.created",null,id,ABSENT)).isNull();
            assertThat(db.queryForObject("SELECT count(*) FROM core.notifications WHERE outbox_event_id=?",Long.class,event)).isEqualTo(1);

            UUID campaign=db.queryForObject("""
                    INSERT INTO core.broadcast_campaigns(id,created_by,title,body,audience,priority,expected_count)
                    VALUES (gen_random_uuid(),?,'Synthetic title','Synthetic body','ALL','NORMAL',0) RETURNING id
                    """,UUID.class,author.getId());
            broadcasts.dispatchBatch();
            UUID notice=db.queryForObject("SELECT id FROM core.notifications WHERE broadcast_campaign_id=? AND user_id=?",
                    UUID.class,campaign,reader.getId());
            assertThat(peer.event(json,"notification.created",null,notice,EVENT)).isNotNull();
            broadcasts.dispatchBatch();
            assertThat(peer.event(json,"notification.created",null,notice,ABSENT)).isNull();
        }
    }

    @Test
    void logoutClosesOnlyTargetSessionsAndRestRecoversChangesDuringDisconnect() throws Exception {
        var a=user(); var b=user();
        UUID group=group(a,b);
        int presenceBefore=sessions.size();
        String firstToken = issue(jwt, testSessions, a);
        String secondToken = issue(jwt, testSessions, a);
        try(var first=joined(a, firstToken);var second=joined(a, secondToken);var member=joined(b)) {
            assertThat(request(firstToken,"POST","/api/v1/auth/logout","{}",null).statusCode()).isEqualTo(200);
            assertThat(first.command("CLOSED",EVENT)).isTrue();
            UUID stillOnline = send(b,group,UUID.randomUUID().toString());
            assertThat(second.event(json,"message.created",group,stillOnline,EVENT)).isNotNull();

            String allDevices = """
                    {"all_devices":true}
                    """;
            assertThat(request(secondToken,"POST","/api/v1/auth/logout",allDevices,null).statusCode()).isEqualTo(200);
            assertThat(second.command("CLOSED",EVENT)).isTrue();
            UUID offlineMessage=send(b,group,UUID.randomUUID().toString());
            User signedInAgain = users.findActiveUserById(a.getId()).orElseThrow();
            try(var reconnect=joined(signedInAgain)) {
                var page=request(signedInAgain,"GET","/api/v1/groups/"+group+"/messages/history",null,null);
                assertThat(page.statusCode()).isEqualTo(200);
                assertThat(page.body()).contains(offlineMessage.toString());
                UUID live=send(b,group,UUID.randomUUID().toString());
                assertThat(reconnect.event(json,"message.created",group,live,EVENT)).isNotNull();
            }
        }
        await(()->sessions.size()<=presenceBefore);
    }

    @Test
    void removalCommittedWhileDispatchIsWaitingDropsTheQueuedGroupSignal() throws Exception {
        var actor=user(); var removed=user();
        UUID group=group(actor,removed);
        try(var owner=joined(actor);var former=joined(removed)) {
            var selectionStarted=new java.util.concurrent.CountDownLatch(1);
            var selectionMayRun=new java.util.concurrent.CountDownLatch(1);
            java.util.concurrent.atomic.AtomicBoolean first=new java.util.concurrent.atomic.AtomicBoolean(true);
            org.mockito.Mockito.doAnswer(call -> {
                if (first.compareAndSet(true,false)) {
                    selectionStarted.countDown();
                    if (!selectionMayRun.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("Test dispatch barrier timed out");
                }
                return call.callRealMethod();
            }).when(acl).groupVersions(org.mockito.ArgumentMatchers.eq(group),
                    org.mockito.ArgumentMatchers.anyCollection(),org.mockito.ArgumentMatchers.isNull(),
                    org.mockito.ArgumentMatchers.eq(false));

            UUID id;
            try {
                id=send(actor,group,UUID.randomUUID().toString());
                assertThat(selectionStarted.await(5,TimeUnit.SECONDS)).isTrue();
                db.update("DELETE FROM core.group_members WHERE group_id=? AND user_id=?",group,removed.getId());
            } finally {
                selectionMayRun.countDown();
            }
            assertThat(owner.event(json,"message.created",group,id,EVENT)).isNotNull();
            assertThat(former.event(json,"group.access.revoked",group,null,EVENT)).isNotNull();
            assertThat(former.event(json,"message.created",group,id,ABSENT)).isNull();
        }
    }

    @Test
    void aPausedSocketDoesNotBlockChatDeliveryOnAnotherConnection() throws Exception {
        var slowUser=user(); var active=user(); var author=user();
        UUID group=group(author,active);
        try(var slow=joined(slowUser);var healthy=joined(active)) {
            slow.pauseReads();
            db.update("""
                    INSERT INTO core.notifications(user_id,type,priority,title,body)
                    SELECT ?,'SYSTEM','NORMAL','Synthetic slow-peer load','Body'
                    FROM generate_series(1,1500)
                    """,slowUser.getId());
            UUID id=send(author,group,UUID.randomUUID().toString());
            assertThat(healthy.event(json,"message.created",group,id,EVENT)).isNotNull();
            assertThat(healthy.event(json,"notification.created",null,null,ABSENT)).isNull();
            assertThat(healthy.event(json,"notification.bulk.updated",null,null,ABSENT)).isNull();
            slow.abort();
        }
    }

    @Test
    void presenceUsesLastValidDeviceAndAnonymousSocketTimesOut() throws Exception {
        var actor=user(); var reader=user();
        UUID room=group(actor,reader);
        try(var listener=joined(reader);var first=joined(actor);var other=joined(actor)) {
            var online=presence(listener,room,actor.getId(),EVENT);
            assertThat(online).isNotNull();
            assertThat(online.path("payload").path("online").asBoolean()).isTrue();
            first.abort();
            assertThat(presence(listener,room,actor.getId(),Duration.ofMillis(1800))).isNull();
            other.abort();
            var offline=presence(listener,room,actor.getId(),EVENT);
            assertThat(offline).isNotNull();
            assertThat(offline.path("payload").path("online").asBoolean()).isFalse();
        }
        try(var anonymous=StompTestPeer.open(ws(),null)) {
            assertThat(anonymous.command("CLOSED",Duration.ofSeconds(8))).isTrue();
        }
    }

    private com.fasterxml.jackson.databind.JsonNode presence(StompTestPeer listener,UUID group,UUID actor,Duration timeout)
            throws Exception {
        long deadline=System.nanoTime()+timeout.toNanos();
        for (long left=deadline-System.nanoTime();left>0;left=deadline-System.nanoTime()) {
            var event=listener.event(json,"presence.updated",group,null,Duration.ofNanos(left));
            if (event==null || actor.toString().equals(event.path("payload").path("userId").asText())) return event;
        }
        return null;
    }

    private void execOutbox(UUID event) {
        var claim=outbox.claim(UUID.randomUUID(),100,60).stream().filter(item->event.equals(item.id())).findFirst().orElseThrow();
        worker.execute(claim);
    }

    User user() { return users.saveAndFlush(User.builder().email(UUID.randomUUID()+"@phase4.example.test").build()); }

    UUID group(User owner,User reader) {
        UUID id=db.queryForObject("""
                INSERT INTO core.groups(name,group_type,owner_id,base_currency)
                VALUES ('Realtime test group','FAMILY',?,'VND') RETURNING id
                """,UUID.class,owner.getId());
        db.update("INSERT INTO core.group_members(group_id,user_id,role) VALUES (?,?,'OWNER')",id,owner.getId());
        if (reader!=null) db.update("INSERT INTO core.group_members(group_id,user_id) VALUES (?,?)",id,reader.getId());
        return id;
    }

    URI ws() { return URI.create("ws://localhost:"+port+"/ws/realtime"); }

    StompTestPeer connected(User user,String origin) throws Exception {
        return connected(issue(jwt, testSessions, user), origin);
    }

    private StompTestPeer connected(String token, String origin) throws Exception {
        var peer=StompTestPeer.open(ws(),origin);
        try {
            peer.connect(token);
            assertThat(peer.command("CONNECTED",EVENT)).isTrue();
            return peer;
        } catch (AssertionError | Exception failure) { peer.close(); throw failure; }
    }

    StompTestPeer joined(User user) throws Exception {
        return joined(user, issue(jwt, testSessions, user));
    }

    StompTestPeer joined(User user, String token) throws Exception {
        var before=sessions.subscribed().stream().map(RealtimeSessions.Connection::id).toList();
        var peer=connected(token,null);
        peer.subscribe(PERSONAL);
        await(()->sessions.subscribed().stream().anyMatch(c->c.access().userId().equals(user.getId())&&!before.contains(c.id())));
        Thread.sleep(80); // Wait for the in-process broker to record the subscription.
        return peer;
    }

    UUID send(User user,UUID group,String key) throws Exception {
        var response=request(user,"POST","/api/v1/groups/"+group+"/messages",
                "{\"messageType\":\"TEXT\",\"content\":\"Synthetic private chat\"}",key);
        assertThat(response.statusCode()).isEqualTo(201);
        return UUID.fromString(json.readTree(response.body()).path("id").asText());
    }

    HttpResponse<String> request(User user,String method,String path,String body,String key) throws Exception {
        return request(issue(jwt, testSessions, user), method, path, body, key);
    }

    private HttpResponse<String> request(String token,String method,String path,String body,String key) throws Exception {
        var builder=HttpRequest.newBuilder(URI.create("http://localhost:"+port+path)).timeout(EVENT)
                .header("Authorization","Bearer "+token)
                .header("Content-Type","application/json");
        if (key!=null) builder.header("Idempotency-Key",key);
        return http.send(builder.method(method,body==null?HttpRequest.BodyPublishers.noBody():
                HttpRequest.BodyPublishers.ofString(body)).build(),HttpResponse.BodyHandlers.ofString());
    }

    static void await(BooleanSupplier condition) throws Exception {
        long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(8);
        while (!condition.getAsBoolean() && System.nanoTime()<until) Thread.sleep(20);
        assertThat(condition.getAsBoolean()).isTrue();
    }
}
