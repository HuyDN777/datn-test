package com.finance.finance.modules.realtime;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finance.finance.FinanceApplication;
import com.finance.finance.common.enums.NotificationPriority;
import com.finance.finance.common.enums.NotificationType;
import com.finance.finance.common.security.JwtTokenProvider;
import com.finance.finance.modules.notification.service.NotificationService;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.DriverManager;
import java.time.Duration;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@EnabledIfEnvironmentVariable(named="FINORA_PHASE4_RESTART_DB",matches="[a-z0-9_]+")
class RealtimeGatewayRestartTest {
    private static final Duration EVENT=Duration.ofSeconds(6);
    private final String dbUrl="jdbc:postgresql://127.0.0.1:"+System.getenv("FINORA_PHASE4_PG_PORT")
            +"/"+System.getenv("FINORA_PHASE4_RESTART_DB");

    @Test
    void aNewBackendInstanceRecoversOfflineInboxThroughRestAndResumesLiveEvents() throws Exception {
        UUID user;
        String token;
        StompTestPeer connected;
        try (var first=start()) {
            var owner=first.getBean(UserRepository.class).saveAndFlush(
                    User.builder().email(UUID.randomUUID()+"@restart.example.test").build());
            user=owner.getId();
            token=com.finance.finance.SessionTestTokens.issue(first.getBean(JwtTokenProvider.class),
                    first.getBean(com.finance.finance.modules.auth.service.TokenService.class), owner);
            connected=socket(first,token);
        }
        try (connected) { assertThat(connected.command("CLOSED",EVENT)).isTrue(); }

        UUID offline=UUID.randomUUID();
        try(var db=DriverManager.getConnection(dbUrl,"finora_test","finora_test_local");
            var insert=db.prepareStatement("""
                INSERT INTO core.notifications(id,user_id,type,priority,title,body)
                VALUES (?,?,'SYSTEM','NORMAL','Synthetic offline notification','Body')
                """)) {
            insert.setObject(1,offline);
            insert.setObject(2,user);
            insert.executeUpdate();
        }

        try(var second=start();var reconnected=socket(second,token);var http=HttpClient.newHttpClient()) {
            var base=address(second,"http");
            var page=http.send(HttpRequest.newBuilder(base.resolve("/api/v1/notifications"))
                    .header("Authorization","Bearer "+token).timeout(EVENT).GET().build(),HttpResponse.BodyHandlers.ofString());
            assertThat(page.statusCode()).isEqualTo(200);
            assertThat(page.body()).contains(offline.toString());
            var json=second.getBean(ObjectMapper.class);
            assertThat(reconnected.event(json,"notification.created",null,offline,Duration.ofMillis(500))).isNull();
            UUID live=second.getBean(NotificationService.class).createNotification(user,NotificationType.SYSTEM,
                    NotificationPriority.NORMAL,"Synthetic live notification","Body","/dashboard","Open").getId();
            assertThat(reconnected.event(json,"notification.created",null,live,EVENT)).isNotNull();
        }
    }

    private ConfigurableApplicationContext start() {
        return new SpringApplicationBuilder(FinanceApplication.class).run(
                "--server.port=0",
                "--spring.datasource.url="+dbUrl,
                "--spring.datasource.username=finora_test",
                "--spring.datasource.password=finora_test_local",
                "--app.admin.username=phase4-restart-admin",
                "--app.admin.email=phase4-restart-admin@example.test",
                "--app.admin.password=phase4-restart-test-only",
                "--app.jwt.secret=synthetic-restart-jwt-secret-valid-only-inside-local-test-00",
                "--app.jwt.issuer=finora-phase4-restart",
                "--app.realtime.enabled=true",
                "--app.notifications.worker-enabled=false",
                "--app.notifications.scheduler-enabled=false",
                "--app.admin.broadcast-worker-enabled=false",
                "--app.monitoring.telemetry-enabled=false",
                "--logging.level.root=WARN");
    }

    private StompTestPeer socket(ConfigurableApplicationContext application,String token) throws Exception {
        RealtimeGatewayPostgresTest.await(application.getBean(RealtimeCommitRelay.class)::listening);
        var peer=StompTestPeer.open(address(application,"ws").resolve("/ws/realtime"),null);
        peer.connect(token);
        assertThat(peer.command("CONNECTED",EVENT)).isTrue();
        peer.subscribe(RealtimeGatewayPostgresTest.PERSONAL);
        RealtimeGatewayPostgresTest.await(()->!application.getBean(RealtimeSessions.class).subscribed().isEmpty());
        return peer;
    }

    private URI address(ConfigurableApplicationContext application,String scheme) {
        int port=((WebServerApplicationContext)application).getWebServer().getPort();
        return URI.create(scheme+"://localhost:"+port+"/");
    }
}
