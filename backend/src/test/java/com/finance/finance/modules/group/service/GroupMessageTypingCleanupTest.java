package com.finance.finance.modules.group.service;

import com.finance.finance.modules.group.entity.Group;
import com.finance.finance.modules.group.repository.GroupMemberRepository;
import com.finance.finance.modules.group.repository.GroupRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class GroupMessageTypingCleanupTest {
    @Mock GroupMemberRepository members;
    @Mock GroupRepository groups;
    @InjectMocks GroupMessageService messages;

    @Test
    void removesExpiredGroupsWithoutAnotherReadAndKeepsRenewedUsers() {
        UUID abandoned = UUID.randomUUID();
        UUID active = UUID.randomUUID();
        UUID expiredUser = UUID.randomUUID();
        UUID currentUser = UUID.randomUUID();
        var store = typingStatus();
        var abandonedUsers = new ConcurrentHashMap<UUID, Long>();
        abandonedUsers.put(expiredUser, 0L);
        store.put(abandoned, abandonedUsers);
        var activeUsers = new ConcurrentHashMap<>(abandonedUsers);
        activeUsers.put(currentUser, System.currentTimeMillis());
        store.put(active, activeUsers);

        messages.expireTyping();

        assertThat(store).containsOnlyKeys(active);
        assertThat(store.get(active)).containsOnlyKeys(currentUser);
    }

    @Test
    void stopOnLastUserRemovesTheBucketAndDoesNotAllocateOne() {
        UUID group = UUID.randomUUID();
        UUID user = UUID.randomUUID();
        when(members.existsByGroup_IdAndUser_Id(group, user)).thenReturn(true);
        when(groups.findByIdAndNotDeleted(group)).thenReturn(Optional.of(Group.builder().build()));

        messages.setTyping(group, user, false);
        assertThat(typingStatus()).isEmpty();

        messages.setTyping(group, user, true);
        assertThat(typingStatus()).containsOnlyKeys(group);

        messages.setTyping(group, user, false);
        assertThat(typingStatus()).isEmpty();
    }

    @SuppressWarnings("unchecked")
    private ConcurrentHashMap<UUID, ConcurrentHashMap<UUID, Long>> typingStatus() {
        return (ConcurrentHashMap<UUID, ConcurrentHashMap<UUID, Long>>) ReflectionTestUtils.getField(messages, "typingStatus");
    }
}
