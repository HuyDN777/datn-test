package com.finance.finance.modules.notification.engine;

import java.time.Instant;
import java.util.UUID;

/** Contract for a post-commit gateway adapter. An event ID is an identity, never a replay position. */
public record PublicChangeEvent(UUID eventId, Type eventType, UUID subjectId, UUID scopeId,
                                Instant occurredAt, int schemaVersion) {
    public enum Type {
        MESSAGE_CREATED("message.created"), MESSAGE_UPDATED("message.updated"),
        MESSAGE_DELETED("message.deleted"), MESSAGE_RECALLED("message.recalled"),
        REACTION_UPDATED("reaction.updated"), CHAT_READ_UPDATED("chat.read.updated"),
        CHAT_SUMMARY_UPDATED("chat.summary.updated"),
        NOTIFICATION_CREATED("notification.created"), NOTIFICATION_READ_UPDATED("notification.read.updated"),
        NOTIFICATION_DELETED("notification.deleted"), NOTIFICATION_BULK_UPDATED("notification.bulk.updated"),
        BADGE_UPDATED("badge.updated"), GROUP_MEMBERSHIP_UPDATED("group.membership.updated"),
        GROUP_ACCESS_REVOKED("group.access.revoked"), TYPING_STARTED("typing.started"),
        TYPING_STOPPED("typing.stopped"), PRESENCE_UPDATED("presence.updated");

        private final String wireName;
        Type(String wireName) { this.wireName = wireName; }
        public String wireName() { return wireName; }
    }
}
