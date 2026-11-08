package com.finance.finance.modules.group.repository;

import com.finance.finance.common.enums.MessageType;
import com.finance.finance.modules.group.entity.GroupMessage;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface GroupMessageRepository extends JpaRepository<GroupMessage, UUID> {
    
    @Query("SELECT gm FROM GroupMessage gm " +
           "WHERE gm.id = :id AND gm.deletedAt IS NULL")
    Optional<GroupMessage> findByIdAndNotDeleted(@Param("id") UUID id);
    
    @Query("SELECT gm FROM GroupMessage gm " +
           "WHERE gm.groupId = :groupId " +
           "AND gm.deletedAt IS NULL " +
           "ORDER BY gm.createdAt DESC")
    Page<GroupMessage> findByGroupId(@Param("groupId") UUID groupId, Pageable pageable);
    
    @Query("SELECT gm FROM GroupMessage gm " +
           "WHERE gm.groupId = :groupId " +
           "AND gm.id < :beforeMessageId " +
           "AND gm.deletedAt IS NULL " +
           "ORDER BY gm.createdAt DESC")
    List<GroupMessage> findByGroupIdBeforeMessage(@Param("groupId") UUID groupId,
                                                    @Param("beforeMessageId") UUID beforeMessageId,
                                                    Pageable pageable);
    
    @Query("SELECT gm FROM GroupMessage gm " +
           "WHERE gm.groupId = :groupId " +
           "AND gm.id > :afterMessageId " +
           "AND gm.deletedAt IS NULL " +
           "ORDER BY gm.createdAt ASC")
    List<GroupMessage> findByGroupIdAfterMessage(@Param("groupId") UUID groupId,
                                                   @Param("afterMessageId") UUID afterMessageId,
                                                   Pageable pageable);
    
    @Query("SELECT COUNT(gm) FROM GroupMessage gm " +
           "WHERE gm.groupId = :groupId " +
           "AND gm.deletedAt IS NULL")
    long countByGroupId(@Param("groupId") UUID groupId);
    
    Page<GroupMessage> findByGroupIdAndDeletedAtIsNullOrderByCreatedAtDescIdDesc(UUID groupId, Pageable pageable);
    
    @Query("""
            select m from GroupMessage m where m.groupId = :groupId and m.deletedAt is null
            order by m.createdAt desc, m.id desc
            """)
    List<GroupMessage> historyHead(UUID groupId, Pageable pageable);

    @Query("""
            select m from GroupMessage m where m.groupId = :groupId and m.deletedAt is null
            and (m.createdAt, m.id) < (:createdAt, :id)
            order by m.createdAt desc, m.id desc
            """)
    List<GroupMessage> historyBefore(UUID groupId, java.time.LocalDateTime createdAt, UUID id, Pageable pageable);

    Optional<GroupMessage> findByGroupIdAndSenderIdAndClientMessageKey(UUID groupId, UUID senderId, String clientMessageKey);

    long countByGroupIdAndDeletedAtIsNullAndIdIn(UUID groupId, List<UUID> ids);

    interface ChatPreview {
        UUID getGroupId();
        String getGroupName();
        String getGroupAvatar();
        String getGroupType();
        long getMemberCount();
        UUID getLastSenderId();
        UUID getLastMessageId();
        String getLastMessagePreview();
        String getLastMessageType();
        String getLastMessageAt();
        String getLastSenderName();
        boolean getNotificationEnabled();
    }

    @Query(value = """
            select g.id as "groupId", g.name as "groupName", g.avatar_key as "groupAvatar",
                   g.group_type as "groupType",
                   (select count(*) from core.group_members mm where mm.group_id = g.id) as "memberCount",
                   m.sender_id as "lastSenderId", m.id as "lastMessageId",
                   case when m.is_recalled then 'Tin nhắn đã bị thu hồi'
                        when m.message_type = 'EXPENSE_CARD' then 'Giao dịch nhóm'
                        when m.message_type = 'IMAGE' then '[Hình ảnh]'
                        else left(m.content, 200) end as "lastMessagePreview",
                   m.message_type as "lastMessageType", to_char(m.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "lastMessageAt",
                   coalesce(nullif(u.full_name,''), nullif(u.username,''), 'Thành viên') as "lastSenderName",
                   coalesce(member.notification_enabled, true) as "notificationEnabled"
            from core.group_members member
            join core.groups g on g.id = member.group_id and g.deleted_at is null
            left join lateral (
                select id, content, message_type, created_at, sender_id, is_recalled
                from core.group_messages where group_id = g.id and deleted_at is null
                order by created_at desc, id desc limit 1
            ) m on true
            left join core.users u on u.id = m.sender_id
            where member.user_id = :userId
            order by coalesce(m.created_at, g.created_at) desc, g.id desc
            """, nativeQuery = true)
    List<ChatPreview> findChatPreviews(UUID userId);
}
