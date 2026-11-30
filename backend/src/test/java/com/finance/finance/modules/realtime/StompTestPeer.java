package com.finance.finance.modules.realtime;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.*;
import java.util.concurrent.atomic.LongAdder;
import java.util.function.Predicate;

final class StompTestPeer implements WebSocket.Listener, AutoCloseable {
    private static final HttpClient HTTP=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private record Arrival(String wire,long nanos,Instant arrivedAt) {}
    private final BlockingQueue<Arrival> frames=new LinkedBlockingQueue<>(8192);
    private final Deque<Arrival> deferred=new ArrayDeque<>();
    record TransportStats(long sentBytes, long receivedBytes, long messageFrames, long notificationFrames) {}
    private final LongAdder sentBytes = new LongAdder();
    private final LongAdder receivedBytes = new LongAdder();
    private final LongAdder messageFrames = new LongAdder();
    private final LongAdder notificationFrames = new LongAdder();

    TransportStats transportStats() {
        return new TransportStats(sentBytes.sum(), receivedBytes.sum(), messageFrames.sum(), notificationFrames.sum());
    }

    private volatile long lastEventNanos;
    private Instant lastEventAt;
    private volatile boolean paused;

    long lastEventNanos() { return lastEventNanos; }
    Instant lastEventAt() { return lastEventAt; }
    private final StringBuilder incoming=new StringBuilder();
    private WebSocket socket;

    static StompTestPeer open(URI uri,String origin) throws Exception {
        var peer=new StompTestPeer();
        var request=HTTP.newWebSocketBuilder().subprotocols("v12.stomp").connectTimeout(Duration.ofSeconds(5));
        if (origin!=null) request.header("Origin",origin);
        peer.socket=request.buildAsync(uri,peer).get(8,TimeUnit.SECONDS);
        return peer;
    }

    void connect(String token) {
        transmit("CONNECT\naccept-version:1.2\nhost:finora\nheart-beat:10000,10000\nAuthorization:Bearer "+token+"\n\n\0");
    }

    void subscribe(String destination) {
        transmit("SUBSCRIBE\nid:finora\ndestination:"+destination+"\nack:auto\n\n\0");
    }

    void send(String destination,String body) {
        transmit("SEND\ndestination:"+destination+"\ncontent-type:application/json\n\n"+body+"\0");
    }

    void heartbeat() { transmit("\n"); }

    private void transmit(String frame) {
        socket.sendText(frame,true).join();
        sentBytes.add(frame.getBytes(StandardCharsets.UTF_8).length);
    }

    boolean command(String command,Duration timeout) throws InterruptedException {
        return await(s->s.startsWith(command+"\n") || s.equals(command),timeout)!=null;
    }

    boolean rejected(Duration timeout) throws InterruptedException {
        return await(s->s.startsWith("ERROR") || s.equals("CLOSED"),timeout)!=null;
    }

    JsonNode event(ObjectMapper json,String type,UUID group,UUID resource,Duration timeout) throws Exception {
        var earlier=deferred.iterator();
        while (earlier.hasNext()) {
            var frame=earlier.next();
            var matched=match(frame,json,type,group,resource);
            if (matched!=null) { earlier.remove(); return matched; }
        }
        long until=System.nanoTime()+timeout.toNanos();
        while (System.nanoTime()<until) {
            Arrival frame=frames.poll(until-System.nanoTime(),TimeUnit.NANOSECONDS);
            if (frame==null) return null;
            var matched=match(frame,json,type,group,resource);
            if (matched!=null) return matched;
            if (deferred.size()<8192) deferred.addLast(frame);
        }
        return null;
    }

    private JsonNode match(Arrival frame,ObjectMapper json,String type,UUID group,UUID resource) throws Exception {
        String raw=frame.wire();
        if (!raw.startsWith("MESSAGE\n")) return null;
        int boundary=raw.indexOf("\n\n");
        if (boundary<0) return null;
        JsonNode value=json.readTree(raw.substring(boundary+2));
        if (!type.equals(value.path("eventType").asText())) return null;
        if (group!=null && !group.toString().equals(value.path("groupId").asText())) return null;
        if (resource!=null && !resource.toString().equals(value.path("resourceId").asText())) return null;
        lastEventNanos=frame.nanos();
        lastEventAt=frame.arrivedAt();
        return value;
    }

    private String await(Predicate<String> condition,Duration timeout) throws InterruptedException {
        var earlier=deferred.iterator();
        while (earlier.hasNext()) {
            String value=earlier.next().wire();
            if (condition.test(value)) { earlier.remove(); return value; }
        }
        long until=System.nanoTime()+timeout.toNanos();
        while (System.nanoTime()<until) {
            Arrival frame=frames.poll(until-System.nanoTime(),TimeUnit.NANOSECONDS);
            if (frame==null || condition.test(frame.wire())) return frame==null?null:frame.wire();
            if (deferred.size()<8192) deferred.addLast(frame);
        }
        return null;
    }

    @Override public void onOpen(WebSocket webSocket) { webSocket.request(1); }
    @Override public CompletionStage<?> onText(WebSocket ws,CharSequence text,boolean last) {
        receive(text.toString());
        if (!paused) ws.request(1);
        return null;
    }
    @Override public CompletionStage<?> onBinary(WebSocket ws,ByteBuffer bytes,boolean last) {
        receive(StandardCharsets.UTF_8.decode(bytes).toString());
        if (!paused) ws.request(1);
        return null;
    }
    @Override public CompletionStage<?> onClose(WebSocket ws,int code,String reason) {
        frames.offer(new Arrival("CLOSED",System.nanoTime(),Instant.now()));
        return null;
    }
    @Override public void onError(WebSocket ws,Throwable error) { frames.offer(new Arrival("CLOSED",System.nanoTime(),Instant.now())); }
    private synchronized void receive(String text) {
        receivedBytes.add(text.getBytes(StandardCharsets.UTF_8).length);
        incoming.append(text);
        int boundary;
        while ((boundary=incoming.indexOf("\0"))>=0) {
            String frame = incoming.substring(0, boundary).stripLeading();
            long observed = System.nanoTime();
            Instant receivedAt = Instant.now();
            if (frame.startsWith("MESSAGE\n")) {
                if (frame.contains("\"eventType\":\"message.created\"")) messageFrames.increment();
                if (frame.contains("\"eventType\":\"notification.created\"")) notificationFrames.increment();
            }
            frames.offer(new Arrival(frame, observed, receivedAt));
            incoming.delete(0,boundary+1);
        }
        if (incoming.toString().isBlank()) incoming.setLength(0);
    }

    @Override public void close() {
        if (socket!=null && !socket.isOutputClosed())
            socket.sendClose(WebSocket.NORMAL_CLOSURE,"test complete").orTimeout(2,TimeUnit.SECONDS)
                    .exceptionally(ex -> { socket.abort(); return null; });
    }

    void pauseReads() { paused=true; }

    void abort() { if (socket!=null) socket.abort(); }
}
