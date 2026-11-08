package com.finance.finance.modules.realtime;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.finance.finance.modules.notification.engine.PublicChangeEvent;

import java.util.UUID;

@JsonInclude(JsonInclude.Include.NON_NULL)
record RealtimeEnvelope(UUID eventId,String eventType,int schemaVersion,String occurredAt,String scope,
                        UUID groupId,UUID resourceId,Payload payload) {
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Payload(UUID userId,Boolean online) {}
    static RealtimeEnvelope from(PublicChangeEvent event,boolean group,Payload payload) {
        return new RealtimeEnvelope(event.eventId(),event.eventType().wireName(),event.schemaVersion(),
                event.occurredAt().toString(),group?"GROUP":"USER",group?event.scopeId():null,event.subjectId(),
                payload==null ? new Payload(null,null) : payload);
    }
}
