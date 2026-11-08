package com.finance.finance.modules.realtime;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.messaging.Message;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.web.socket.*;
import org.springframework.web.socket.config.annotation.*;
import org.springframework.web.socket.handler.WebSocketHandlerDecorator;
import org.springframework.web.socket.adapter.standard.StandardWebSocketSession;
import org.springframework.web.socket.messaging.StompSubProtocolErrorHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;

import java.net.URI;
import java.util.Arrays;
import java.util.Map;
import java.util.Set;

@Configuration(proxyBeanMethods = false)
@EnableWebSocketMessageBroker
@Order(1) // Install the bounded executors after the Boot order-0 defaults.
@ConditionalOnProperty(name = "app.realtime.enabled", havingValue = "true")
class RealtimeWebSocketConfig implements WebSocketMessageBrokerConfigurer {
    private static final int MAX_FRAME_BYTES = 8192;
    private final RealtimeInbound inbound;
    private final RealtimeSessions sessions;
    private final Set<String> allowedOrigins;

    RealtimeWebSocketConfig(RealtimeInbound inbound,RealtimeSessions sessions,
                            @Value("${app.realtime.allowed-origins:}") String origins) {
        this.inbound = inbound;
        this.sessions = sessions;
        this.allowedOrigins = Set.copyOf(Arrays.stream(origins.split(","))
                .map(String::trim).filter(s -> !s.isEmpty()).map(RealtimeWebSocketConfig::checkOrigin).toList());
    }

    static String checkOrigin(String candidate) {
        URI origin = URI.create(candidate);
        if (!Set.of("http","https").contains(origin.getScheme()) || origin.getHost()==null
                || candidate.contains("*") || origin.getRawUserInfo()!=null
                || !origin.getRawPath().isEmpty() || origin.getRawQuery()!=null || origin.getRawFragment()!=null) {
            throw new IllegalArgumentException("Configure exact realtime HTTP origins");
        }
        return candidate;
    }

    @Bean(defaultCandidate = false)
    static ThreadPoolTaskScheduler realtimeHeartbeat() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(2);
        scheduler.setThreadNamePrefix("realtime-heartbeat-");
        scheduler.setRemoveOnCancelPolicy(true);
        return scheduler;
    }

    @Bean(name = "taskScheduler")
    static ThreadPoolTaskScheduler applicationScheduler(
            @Value("${spring.task.scheduling.pool.size:1}") int poolSize,
            @Value("${spring.task.scheduling.thread-name-prefix:scheduling-}") String name) {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(poolSize);
        scheduler.setThreadNamePrefix(name);
        return scheduler;
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        registry.setErrorHandler(new StompSubProtocolErrorHandler() {
            @Override
            public Message<byte[]> handleClientMessageProcessingError(Message<byte[]> clientMessage,Throwable error) {
                var header = StompHeaderAccessor.create(StompCommand.ERROR);
                header.setMessage("Realtime request rejected");
                header.setLeaveMutable(true);
                return MessageBuilder.createMessage(new byte[0],header.getMessageHeaders());
            }
        });
        registry.addEndpoint("/ws/realtime")
                .setAllowedOrigins(allowedOrigins.toArray(String[]::new))
                .addInterceptors(new HandshakeInterceptor() {
                    @Override
                    public boolean beforeHandshake(ServerHttpRequest request,ServerHttpResponse response,
                                                   WebSocketHandler handler, Map<String,Object> attributes) {
                        String origin = request.getHeaders().getFirst(HttpHeaders.ORIGIN);
                        if (request.getURI().getRawQuery()!=null || (origin!=null && !allowedOrigins.contains(origin))) {
                            response.setStatusCode(HttpStatus.FORBIDDEN);
                            inbound.count("finora.realtime.rejected","handshake");
                            return false;
                        }
                        return true;
                    }
                    @Override
                    public void afterHandshake(ServerHttpRequest request,ServerHttpResponse response,
                                               WebSocketHandler handler,Exception failure) {}
                });
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry broker) {
        broker.setApplicationDestinationPrefixes("/app");
        broker.enableSimpleBroker("/queue")
                .setHeartbeatValue(new long[]{10000,10000})
                .setTaskScheduler(realtimeHeartbeatProvider);
    }

    @org.springframework.beans.factory.annotation.Autowired
    @org.springframework.beans.factory.annotation.Qualifier("realtimeHeartbeat")
    private ThreadPoolTaskScheduler realtimeHeartbeatProvider;

    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        registration.interceptors(inbound).executor(channelExecutor("realtime-stomp-in-",1,1));
    }

    @Override
    public void configureClientOutboundChannel(ChannelRegistration registration) {
        registration.executor(channelExecutor("realtime-stomp-out-",4,8));
    }

    private static ThreadPoolTaskExecutor channelExecutor(String prefix,int core,int max) {
        var executor=new ThreadPoolTaskExecutor();
        executor.setThreadNamePrefix(prefix);
        executor.setCorePoolSize(core);
        executor.setMaxPoolSize(max);
        executor.setQueueCapacity(256);
        return executor;
    }

    @Override
    public void configureWebSocketTransport(WebSocketTransportRegistration transport) {
        transport.setMessageSizeLimit(MAX_FRAME_BYTES).setSendBufferSizeLimit(32768)
                .setSendTimeLimit(5000).setTimeToFirstMessage(5000);
        transport.addDecoratorFactory(delegate -> new WebSocketHandlerDecorator(delegate) {
            @Override
            public void afterConnectionEstablished(WebSocketSession socket) throws Exception {
                if (!sessions.open(socket)) {
                    inbound.count("finora.realtime.rejected","connection_limit");
                    socket.close(CloseStatus.POLICY_VIOLATION);
                    return;
                }
                try {
                    socket.setTextMessageSizeLimit(MAX_FRAME_BYTES);
                    socket.setBinaryMessageSizeLimit(MAX_FRAME_BYTES);
                    if (socket instanceof StandardWebSocketSession standard) {
                        var channel=standard.getNativeSession(jakarta.websocket.Session.class);
                        if (channel!=null) channel.getUserProperties().put("org.apache.tomcat.websocket.BLOCKING_SEND_TIMEOUT",5000L);
                    }
                    super.afterConnectionEstablished(socket);
                } catch (Exception ex) {
                    sessions.remove(socket.getId());
                    throw ex;
                }
            }

            @Override
            public void handleMessage(WebSocketSession socket,WebSocketMessage<?> message) throws Exception {
                if (!sessions.receive(socket.getId(),false)) {
                    inbound.count("finora.realtime.rejected","rate");
                    sessions.close(socket.getId(),CloseStatus.POLICY_VIOLATION);
                    return;
                }
                super.handleMessage(socket,message);
            }

            @Override
            public void afterConnectionClosed(WebSocketSession socket,CloseStatus status) throws Exception {
                sessions.remove(socket.getId());
                if (status.getCode()==CloseStatus.SESSION_NOT_RELIABLE.getCode()) {
                    inbound.count("finora.realtime.send.limit","slow");
                }
                super.afterConnectionClosed(socket,status);
            }
        });
    }
}
