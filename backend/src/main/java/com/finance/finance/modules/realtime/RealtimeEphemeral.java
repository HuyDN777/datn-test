package com.finance.finance.modules.realtime;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finance.finance.modules.notification.engine.PublicChangeEvent.Type;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "app.realtime.enabled", havingValue = "true")
final class RealtimeEphemeral {
    static final long TYPING_NANOS=TimeUnit.SECONDS.toNanos(6);
    private static final long THROTTLE_NANOS=TimeUnit.MILLISECONDS.toNanos(750);
    private final ObjectMapper json;
    private final RealtimeAccess access;
    private final RealtimeSessions sessions;
    private final RealtimeDispatcher dispatcher;
    private final ObjectProvider<MeterRegistry> meters;
    private final Map<String,Long> lastStart=new HashMap<>();
    private final Map<String,Typing> typing=new HashMap<>();
    private final ThreadPoolExecutor checks=new ThreadPoolExecutor(1,1,0,TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<>(64),Thread.ofPlatform().name("realtime-typing").factory());

    private record Typing(UUID user,UUID group,long until) {}

    boolean receive(String session,UUID user,byte[] body) {
        try {
            var dto=json.readTree(body);
            if (dto==null || !dto.isObject() || dto.size()!=2
                    || !dto.path("groupId").isTextual() || !dto.path("typing").isBoolean()) return false;
            UUID group=UUID.fromString(dto.get("groupId").asText());
            boolean started=dto.get("typing").booleanValue();
            if (started && !matchesThrottle(session,System.nanoTime())) return true;
            try { checks.execute(()->apply(session,user,group,started)); }
            catch (RejectedExecutionException full) { dispatcher.count("finora.realtime.dropped","typing_capacity",1); }
            return true;
        } catch (IllegalArgumentException | IOException ex) { return false; }
    }

    private synchronized boolean matchesThrottle(String session,long now) {
        Long last=lastStart.get(session);
        if (last!=null && now-last<THROTTLE_NANOS) return false;
        if (lastStart.size()>=420 && last==null) return false;
        lastStart.put(session,now);
        return true;
    }

    private void apply(String session,UUID user,UUID group,boolean started) {
        try {
            var credential=sessions.access(session);
            if (credential==null || !credential.expiresAt().isAfter(java.time.Instant.now())
                    || !access.activeSessions(List.of(credential.sessionId())).contains(credential.sessionId())
                    || !Objects.equals(access.groupVersions(group,List.of(user),null,true).get(user),
                                       credential.sessionVersion())) {
                dispatcher.count("finora.realtime.rejected","typing_membership",1);
                return;
            }
            synchronized (this) {
                if (sessions.access(session)==null) return;
                Typing previous=typing.get(session);
                if (!started) {
                    if (previous!=null && previous.group().equals(group)) clear(session);
                    return;
                }
                if (previous!=null && !previous.group().equals(group)) clear(session);
                boolean already=typing.values().stream().anyMatch(item -> item.group().equals(group) && item.user().equals(user));
                typing.put(session,new Typing(user,group,System.nanoTime()+TYPING_NANOS));
                if (!already) signal(Type.TYPING_STARTED,user,group,null);
            }
        } catch (RuntimeException failure) { dispatcher.count("finora.realtime.dropped","typing_lookup",1); }
    }

    synchronized void cleanup(long now) {
        lastStart.keySet().removeIf(id -> sessions.access(id)==null);
        var expired=typing.entrySet().stream().filter(e -> e.getValue().until()<=now || sessions.access(e.getKey())==null)
                .map(Map.Entry::getKey).toList();
        expired.forEach(this::clear);
    }

    private void clear(String session) {
        Typing previous=typing.remove(session);
        if (previous!=null && typing.values().stream().noneMatch(t->t.group().equals(previous.group()) && t.user().equals(previous.user()))) {
            signal(Type.TYPING_STOPPED,previous.user(),previous.group(),null);
        }
    }

    void signal(Type type,UUID user,UUID group,Boolean online) {
        dispatcher.ephemeral(RealtimeDispatcher.Signal.of(type,group,null,null,new RealtimeEnvelope.Payload(user,online)));
    }

    @PostConstruct
    void gauges() {
        var registry=meters.getIfAvailable();
        if (registry!=null) registry.gauge("finora.realtime.typing",this,RealtimeEphemeral::count);
    }

    private synchronized int count() { return typing.size(); }

    @PreDestroy void stop() { checks.shutdownNow(); }
}
