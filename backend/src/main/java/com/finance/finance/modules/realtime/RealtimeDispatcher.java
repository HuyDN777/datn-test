package com.finance.finance.modules.realtime;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finance.finance.modules.notification.engine.PublicChangeEvent;
import com.finance.finance.modules.notification.engine.PublicChangeEvent.Type;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.SimpMessageType;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.stereotype.Component;
import org.springframework.util.MimeTypeUtils;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Collectors;

@Component
@ConditionalOnProperty(name = "app.realtime.enabled", havingValue = "true")
final class RealtimeDispatcher {
    static final String QUEUE = "/queue/realtime";
    private final ThreadPoolExecutor chat = lane("chat");
    private final ThreadPoolExecutor inbox = lane("inbox");
    private final RealtimeSessions sessions;
    private final RealtimeAccess access;
    private final SimpMessagingTemplate messaging;
    private final ObjectMapper json;
    private final ObjectProvider<MeterRegistry> meters;

    RealtimeDispatcher(RealtimeSessions sessions,RealtimeAccess access,SimpMessagingTemplate messaging,
                       ObjectMapper json,ObjectProvider<MeterRegistry> meters) {
        this.sessions=sessions;
        this.access=access;
        this.messaging=messaging;
        this.json=json;
        this.meters=meters;
    }

    record Signal(PublicChangeEvent event,UUID target,RealtimeEnvelope.Payload payload) {
        static Signal of(Type type,UUID scope,UUID resource,UUID target,RealtimeEnvelope.Payload payload) {
            return new Signal(new PublicChangeEvent(UUID.randomUUID(),type,resource,scope,Instant.now(),1),target,payload);
        }

        boolean personal() {
            return switch (event.eventType()) {
                case NOTIFICATION_CREATED, NOTIFICATION_READ_UPDATED, NOTIFICATION_DELETED,
                     NOTIFICATION_BULK_UPDATED, BADGE_UPDATED -> true;
                default -> false;
            };
        }
    }

    void accept(List<Signal> signals) {
        List<Signal> users = new ArrayList<>();
        List<Signal> groups = new ArrayList<>();
        for (Signal signal : signals) (signal.personal()?users:groups).add(signal);
        if (!users.isEmpty()) submit(inbox,()->deliverUsers(users),users.size());
        if (!groups.isEmpty()) submit(chat,()->groups.forEach(this::deliverGroup),groups.size());
    }

    void ephemeral(Signal signal) { submit(chat,()->deliverGroup(signal),1); }

    private void deliverUsers(List<Signal> signals) {
        var targets=signals.stream().map(s -> s.event.scopeId()).collect(Collectors.toSet());
        var connections=sessions.subscribed().stream().filter(s -> targets.contains(s.access().userId())).toList();
        var versions=access.versions(candidateIds(connections));
        var active = activeSessions(connections);
        var grouped=connections.stream().filter(c -> valid(c,versions,active))
                .collect(Collectors.groupingBy(c -> c.access().userId()));
        var pending=signals.stream().collect(Collectors.groupingBy(s -> s.event.scopeId()));
        pending.forEach((target,items) -> {
            var audience=grouped.getOrDefault(target,List.of());
            if (audience.isEmpty()) return;
            if (items.size()>32) {
                send(Signal.of(Type.NOTIFICATION_BULK_UPDATED,target,null,null,null),false,audience);
                count("finora.realtime.coalesced","inbox_burst",items.size());
            } else {
                items.forEach(signal -> send(signal,false,audience));
            }
            send(Signal.of(Type.BADGE_UPDATED,target,null,null,null),false,audience);
        });
    }

    private void deliverGroup(Signal signal) {
        var event=signal.event;
        var connections=sessions.subscribed();
        if (signal.target!=null) connections=connections.stream().filter(s->s.access().userId().equals(signal.target)).toList();
        if (connections.isEmpty()) return;
        Set<UUID> ids=candidateIds(connections);
        Map<UUID,Long> versions;
        if (event.eventType()==Type.GROUP_ACCESS_REVOKED) {
            if (signal.target==null || access.canRead(event.scopeId(),signal.target,false)) return;
            versions=access.versions(ids);
        } else {
            UUID actor=signal.payload==null?null:signal.payload.userId();
            boolean ephemeral=signal.payload!=null;
            versions=access.groupVersions(event.scopeId(),ids,actor,ephemeral);
        }
        var active = activeSessions(connections);
        var audience=connections.stream().filter(c->valid(c,versions,active)).toList();
        send(signal,true,audience);
        switch (event.eventType()) {
            case MESSAGE_CREATED, MESSAGE_UPDATED, MESSAGE_RECALLED, MESSAGE_DELETED, CHAT_READ_UPDATED,
                 GROUP_MEMBERSHIP_UPDATED, GROUP_ACCESS_REVOKED ->
                send(Signal.of(Type.CHAT_SUMMARY_UPDATED,event.scopeId(),null,null,null),true,audience);
            default -> {}
        }
    }

    private static Set<UUID> candidateIds(List<RealtimeSessions.Connection> connections) {
        return connections.stream().map(c->c.access().userId()).collect(Collectors.toSet());
    }

    private Set<UUID> activeSessions(List<RealtimeSessions.Connection> connections) {
        return access.activeSessions(connections.stream().map(c -> c.access().sessionId()).collect(Collectors.toSet()));
    }

    private boolean valid(RealtimeSessions.Connection c,Map<UUID,Long> versions,Set<UUID> active) {
        var id=c.access();
        return active.contains(id.sessionId()) && Objects.equals(versions.get(id.userId()),id.sessionVersion())
                && id.expiresAt().isAfter(Instant.now()) && id.equals(sessions.access(c.id()));
    }

    private void send(Signal signal,boolean group,List<RealtimeSessions.Connection> audience) {
        if (audience.isEmpty()) return;
        byte[] bytes;
        try { bytes=json.writeValueAsBytes(RealtimeEnvelope.from(signal.event,group,signal.payload)); }
        catch (JsonProcessingException ex) { count("finora.realtime.dropped","serialization",1); return; }
        for (var connection : audience) {
            if (!connection.access().expiresAt().isAfter(Instant.now())
                    || !connection.access().equals(sessions.access(connection.id()))) continue;
            var header=SimpMessageHeaderAccessor.create(SimpMessageType.MESSAGE);
            header.setSessionId(connection.id());
            header.setContentType(MimeTypeUtils.APPLICATION_JSON);
            header.setLeaveMutable(true);
            try {
                messaging.send("/user/"+connection.id()+QUEUE,MessageBuilder.createMessage(bytes,header.getMessageHeaders()));
                count("finora.realtime.outbound","routed",1);
            } catch (RuntimeException failure) {
                count("finora.realtime.dropped","outbound",1);
            }
        }
    }

    private void submit(ThreadPoolExecutor lane,Runnable task,int signals) {
        long start=System.nanoTime();
        try {
            lane.execute(() -> {
                try { task.run(); }
                catch (RuntimeException failure) { count("finora.realtime.dropped","routing",signals); }
                finally {
                    var registry=meters.getIfAvailable();
                    if (registry!=null) registry.timer("finora.realtime.dispatch").record(System.nanoTime()-start,TimeUnit.NANOSECONDS);
                }
            });
        } catch (RejectedExecutionException full) { count("finora.realtime.dropped","dispatch_capacity",signals); }
    }

    void count(String name,String reason,int count) {
        var registry=meters.getIfAvailable();
        if (registry!=null) registry.counter(name,"reason",reason).increment(count);
    }

    @PostConstruct
    void gauges() {
        var registry=meters.getIfAvailable();
        if (registry==null) return;
        registry.gauge("finora.realtime.queue",List.of(io.micrometer.core.instrument.Tag.of("lane","chat")),chat,e->e.getQueue().size());
        registry.gauge("finora.realtime.queue",List.of(io.micrometer.core.instrument.Tag.of("lane","inbox")),inbox,e->e.getQueue().size());
    }

    @PreDestroy
    void stop() {
        chat.shutdownNow();
        inbox.shutdownNow();
    }

    private static ThreadPoolExecutor lane(String name) {
        return new ThreadPoolExecutor(2,2,0,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(64),
                Thread.ofPlatform().name("realtime-"+name+"-",0).factory());
    }
}
