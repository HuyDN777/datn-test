package com.finance.finance.modules.realtime;

import com.finance.finance.common.security.JwtTokenProvider.VerifiedAccess;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.security.Principal;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

@Component
@ConditionalOnProperty(name = "app.realtime.enabled", havingValue = "true")
final class RealtimeSessions {
    private static final int MAX_CONNECTIONS = 420;
    private static final int MAX_PER_USER = 8;
    private static final int MAX_WIRE_FRAMES = 90;
    private static final int MAX_STOMP_FRAMES = 45;
    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(5);
    private static final Duration STALE_TIMEOUT = Duration.ofSeconds(45);
    private final Map<String, Session> sessions = new HashMap<>();
    private final ObjectProvider<MeterRegistry> meters;

    RealtimeSessions(ObjectProvider<MeterRegistry> meters) { this.meters = meters; }

    record Identity(UUID userId) implements Principal {
        @Override public String getName() { return userId.toString(); }
    }

    record Connection(String id, VerifiedAccess access) {}

    private static final class Session {
        final WebSocketSession socket;
        final Instant openedAt = Instant.now();
        Instant lastFrame = openedAt;
        long window = openedAt.getEpochSecond() / 10;
        int wireFrames;
        int stompFrames;
        boolean logout;
        VerifiedAccess access;
        String subscription;
        Session(WebSocketSession socket) { this.socket = socket; }
    }

    @PostConstruct
    void gauges() {
        var registry = meters.getIfAvailable();
        if (registry == null) return;
        registry.gauge("finora.realtime.connections", this, RealtimeSessions::size);
        registry.gauge("finora.realtime.authenticated", this, s -> s.authenticated().size());
    }

    synchronized int size() { return sessions.size(); }

    synchronized boolean open(WebSocketSession socket) {
        if (sessions.size() >= MAX_CONNECTIONS) return false;
        sessions.put(socket.getId(), new Session(socket));
        return true;
    }

    synchronized boolean receive(String id,boolean stomp) {
        Session session = sessions.get(id);
        if (session == null) return false;
        Instant now = Instant.now();
        session.lastFrame = now;
        long window = now.getEpochSecond() / 10;
        if (session.window != window) {
            session.window = window;
            session.wireFrames = 0;
            session.stompFrames = 0;
        }
        return stomp ? ++session.stompFrames<=MAX_STOMP_FRAMES : ++session.wireFrames<=MAX_WIRE_FRAMES;
    }

    synchronized boolean bind(String id, VerifiedAccess access) {
        Session session = sessions.get(id);
        if (session == null || session.access != null
                || !session.openedAt.plus(CONNECT_TIMEOUT).isAfter(Instant.now())) return false;
        long sameUser = sessions.values().stream().filter(s -> s.access != null
                && s.access.userId().equals(access.userId())).count();
        if (sameUser >= MAX_PER_USER) return false;
        session.access = access;
        return true;
    }

    synchronized VerifiedAccess access(String id) {
        Session session = sessions.get(id);
        return session == null || session.logout ? null : session.access;
    }

    synchronized boolean subscribe(String id, String subscription) {
        Session session = sessions.get(id);
        if (session == null || session.subscription != null || subscription == null || subscription.isBlank()
                || subscription.length() > 64) return false;
        session.subscription = subscription;
        return true;
    }

    synchronized boolean unsubscribe(String id, String subscription) {
        Session session = sessions.get(id);
        if (session == null || subscription == null || !subscription.equals(session.subscription)) return false;
        session.subscription = null;
        return true;
    }

    synchronized List<Connection> authenticated() {
        return sessions.values().stream().filter(s -> s.access != null && !s.logout)
                .map(s -> new Connection(s.socket.getId(),s.access)).toList();
    }

    synchronized List<Connection> subscribed() {
        return sessions.values().stream().filter(s -> s.access != null && !s.logout && s.subscription != null)
                .map(s -> new Connection(s.socket.getId(),s.access)).toList();
    }

    synchronized List<String> stale(Instant now) {
        return sessions.values().stream().filter(s -> s.logout || (s.access == null
                ? !s.openedAt.plus(CONNECT_TIMEOUT).isAfter(now)
                : !s.access.expiresAt().isAfter(now) || !s.lastFrame.plus(STALE_TIMEOUT).isAfter(now)))
                .map(s -> s.socket.getId()).toList();
    }

    synchronized void logout(UUID userId, UUID sessionId) {
        sessions.values().stream().filter(s -> s.access != null && s.access.userId().equals(userId)
                        && (sessionId == null || sessionId.equals(s.access.sessionId())))
                .forEach(s -> s.logout=true);
    }

    synchronized void remove(String id) { sessions.remove(id); }

    void close(String id, CloseStatus status) {
        WebSocketSession socket;
        synchronized (this) {
            Session session = sessions.remove(id);
            if (session == null) return;
            socket = session.socket;
        }
        try { socket.close(status); }
        catch (IOException | IllegalStateException ignored) { /* container already closed the channel */ }
    }
}
