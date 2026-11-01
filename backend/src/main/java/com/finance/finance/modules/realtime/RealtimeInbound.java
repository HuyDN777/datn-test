package com.finance.finance.modules.realtime;

import com.finance.finance.common.security.JwtTokenProvider;
import com.finance.finance.modules.admin.service.SystemConfigService;
import com.finance.finance.modules.user.repository.UserRepository;
import com.finance.finance.modules.auth.repository.RefreshTokenRepository;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.MessageDeliveryException;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.stereotype.Component;

import java.time.Instant;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "app.realtime.enabled", havingValue = "true")
final class RealtimeInbound implements ChannelInterceptor {
    private final JwtTokenProvider jwt;
    private final UserRepository users;
    private final RefreshTokenRepository refreshTokens;
    private final SystemConfigService config;
    private final RealtimeSessions sessions;
    private final ObjectProvider<RealtimeEphemeral> ephemeral;
    private final ObjectProvider<MeterRegistry> meters;

    @Override
    public Message<?> preSend(Message<?> message, MessageChannel channel) {
        var frame = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
        if (frame == null || frame.getSessionId() == null) throw reject("invalid");
        String session = frame.getSessionId();
        count("finora.realtime.inbound","frame");
        var command = frame.getCommand();
        if (command!=StompCommand.DISCONNECT && !sessions.receive(session,true)) throw reject("stomp_rate");
        if (command == StompCommand.CONNECT || command == StompCommand.STOMP) {
            connect(frame,session);
            return message;
        }
        if (command == StompCommand.DISCONNECT) return message;
        var access = sessions.access(session);
        if (access == null || !access.expiresAt().isAfter(Instant.now())) throw reject("authentication");
        if (command == null) return message; // STOMP heartbeat.
        return switch (command) {
            case SUBSCRIBE -> {
                if (!"/user/queue/realtime".equals(frame.getDestination())
                        || !sessions.subscribe(session,frame.getSubscriptionId())) throw reject("subscription");
                yield message;
            }
            case UNSUBSCRIBE -> {
                if (!sessions.unsubscribe(session,frame.getSubscriptionId())) throw reject("subscription");
                yield message;
            }
            case SEND -> {
                String dest = frame.getDestination();
                if (!"/app/chat/typing".equals(dest)) throw reject("destination");
                if (!(message.getPayload() instanceof byte[] body) || body.length > 192
                        || !ephemeral.getObject().receive(session,access.userId(),body)) throw reject("payload");
                yield null;
            }
            default -> throw reject("command");
        };
    }

    private void connect(StompHeaderAccessor frame,String session) {
        var tokens = frame.toNativeHeaderMap().entrySet().stream()
                .filter(entry -> "Authorization".equalsIgnoreCase(entry.getKey())).toList();
        for (var token : tokens) frame.removeNativeHeader(token.getKey());
        try {
            if (tokens.size()!=1 || tokens.getFirst().getValue().size()!=1) throw reject("authentication");
            String bearer = tokens.getFirst().getValue().getFirst();
            if (!bearer.startsWith("Bearer ") || bearer.length()>4096) throw reject("authentication");
            var access = jwt.verifyAccess(bearer.substring(7));
            var user = users.findActiveUserById(access.userId()).orElseThrow(() -> reject("authentication"));
            if (!user.isEnabled() || !user.isAccountNonLocked() || user.getSessionVersion()!=access.sessionVersion()
                    || !refreshTokens.existsByUserIdAndSessionIdAndRevokedFalseAndExpiresAtAfter(
                            access.userId(), access.sessionId(), Instant.now())
                    || (!user.isAdmin() && config.maintenanceEnabled())) throw reject("authentication");
            if (!sessions.bind(session,access)) throw reject("connection_limit");
            frame.setUser(new RealtimeSessions.Identity(access.userId()));
        } catch (MessageDeliveryException ex) {
            throw ex;
        } catch (RuntimeException rejected) {
            throw reject("authentication");
        }
    }

    private MessageDeliveryException reject(String reason) {
        count("finora.realtime.rejected",reason);
        return new MessageDeliveryException("Realtime request rejected");
    }

    void count(String name,String reason) {
        var registry = meters.getIfAvailable();
        if (registry != null) registry.counter(name,"reason",reason).increment();
    }
}
