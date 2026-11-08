package com.finance.finance.modules.group.repository;

import com.finance.finance.modules.group.entity.GroupMessageRead;
import com.finance.finance.modules.group.entity.GroupMessageReadId;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface GroupMessageReadRepository extends JpaRepository<GroupMessageRead, GroupMessageReadId> {
    
    @Query("SELECT gmr FROM GroupMessageRead gmr WHERE gmr.messageId = :messageId")
    List<GroupMessageRead> findByMessageId(@Param("messageId") UUID messageId);
    
    @Query("SELECT COUNT(gmr) FROM GroupMessageRead gmr WHERE gmr.messageId = :messageId")
    long countByMessageId(@Param("messageId") UUID messageId);
    
    @Query("SELECT gmr FROM GroupMessageRead gmr " +
           "WHERE gmr.messageId IN :messageIds AND gmr.userId = :userId")
    List<GroupMessageRead> findByMessageIdsAndUserId(@Param("messageIds") List<UUID> messageIds,
                                                       @Param("userId") UUID userId);
    
    String UNREAD = """
            gm.deletedAt is null and gm.senderId <> :userId
            and not exists (select 1 from GroupMessageRead r where r.messageId = gm.id and r.userId = :userId)
            """;

    @Query("select count(gm) from GroupMessage gm where gm.groupId = :groupId and " + UNREAD)
    long countUnreadByGroupIdAndUserId(UUID groupId, UUID userId);

    interface GroupUnread {
        UUID getGroupId();
        long getUnreadCount();
    }

    @Query("select gm.groupId as groupId, count(gm) as unreadCount from GroupMessage gm " +
           "where gm.groupId in :groupIds and " + UNREAD + " group by gm.groupId")
    List<GroupUnread> countUnreadByGroups(List<UUID> groupIds, UUID userId);

    @Modifying
    @Query(value = """
            INSERT INTO core.group_message_reads (message_id, user_id, read_at)
            SELECT m.id, :userId, CURRENT_TIMESTAMP
            FROM core.group_messages m
            WHERE m.group_id = :groupId AND m.id IN (:messageIds)
              AND m.deleted_at IS NULL AND m.sender_id <> :userId
              AND EXISTS (SELECT 1 FROM core.group_members gm
                          WHERE gm.group_id = m.group_id AND gm.user_id = :userId)
            ORDER BY m.id
            ON CONFLICT (message_id, user_id) DO NOTHING
            """, nativeQuery = true)
    int insertReads(@Param("groupId") UUID groupId, @Param("userId") UUID userId,
                    @Param("messageIds") List<UUID> messageIds);
    java.util.List<GroupMessageRead> findByMessageIdIn(java.util.Collection<UUID> messageIds);
}
