package com.finance.finance.modules.realtime;

import com.finance.finance.modules.notification.engine.PublicChangeEvent.Type;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;

import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "app.realtime.enabled", havingValue = "true")
final class RealtimeLifecycle {
    private final RealtimeSessions sessions;
    private final RealtimeAccess access;
    private final RealtimeEphemeral ephemeral;
    private final RealtimeDispatcher dispatcher;
    private final ObjectProvider<MeterRegistry> meters;
    private volatile Set<UUID> online=Set.of();

    @Scheduled(fixedDelay = 1000, scheduler = "realtimeHeartbeat")
    void sweep() {
        Instant now=Instant.now();
        sessions.stale(now).forEach(id -> sessions.close(id,CloseStatus.POLICY_VIOLATION));
        ephemeral.cleanup(System.nanoTime());
        var candidates=sessions.authenticated();
        try {
            Set<UUID> ids=candidates.stream().map(c->c.access().userId()).collect(Collectors.toSet());
            var valid=access.versions(ids);
            var active = access.activeSessions(candidates.stream().map(c -> c.access().sessionId()).collect(Collectors.toSet()));
            Set<UUID> current=new HashSet<>();
            for (var candidate : candidates) {
                var credential=candidate.access();
                if (active.contains(credential.sessionId()) && credential.expiresAt().isAfter(now)
                        && Objects.equals(valid.get(credential.userId()),credential.sessionVersion())) {
                    current.add(credential.userId());
                } else {
                    sessions.close(candidate.id(),CloseStatus.POLICY_VIOLATION);
                }
            }
            var before=online;
            online=Set.copyOf(current);
            if (sessions.subscribed().isEmpty()) return;
            Set<UUID> changed=new HashSet<>(current);
            for (UUID user : before) if (!changed.add(user)) changed.remove(user);
            if (changed.isEmpty()) return;
            access.activeGroups(changed).forEach((user,groups)->groups.forEach(group->
                    ephemeral.signal(Type.PRESENCE_UPDATED,user,group,current.contains(user))));
        } catch (RuntimeException failure) { dispatcher.count("finora.realtime.lifecycle.errors","lookup",1); }
    }

    @org.springframework.transaction.event.TransactionalEventListener
    void logout(com.finance.finance.modules.auth.service.AuthSessionLoggedOut event) {
        sessions.logout(event.userId(), event.sessionId());
    }

    @PostConstruct
    void gauges() {
        var registry=meters.getIfAvailable();
        if (registry!=null) registry.gauge("finora.realtime.presence",this,lifecycle->lifecycle.online.size());
    }
}
