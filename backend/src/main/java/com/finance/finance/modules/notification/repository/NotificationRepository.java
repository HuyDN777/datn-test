package com.finance.finance.modules.notification.repository;

import com.finance.finance.common.enums.NotificationPriority;
import com.finance.finance.common.enums.NotificationType;
import com.finance.finance.modules.notification.entity.Notification;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.Optional;
import java.util.UUID;

@Repository
public interface NotificationRepository extends JpaRepository<Notification, UUID> {
    boolean existsByUserIdAndActionUrl(UUID userId, String actionUrl);

    /**
     * Find notification by ID and user ID
     */
    @Query("SELECT n FROM Notification n WHERE n.id = :id AND n.userId = :userId AND n.deletedAt IS NULL")
    Optional<Notification> findByIdAndUserId(@Param("id") UUID id, @Param("userId") UUID userId);

    /**
     * Find all notifications for user with filters
     */
    @Query("SELECT n FROM Notification n WHERE n.userId = :userId AND n.deletedAt IS NULL " +
           "AND (:isRead IS NULL OR n.isRead = :isRead) " +
           "AND (:type IS NULL OR n.type = :type) " +
           "AND (:priority IS NULL OR n.priority = :priority) " +
           "ORDER BY n.createdAt DESC, n.id DESC")
    Page<Notification> findByUserIdWithFilters(
            @Param("userId") UUID userId,
            @Param("isRead") Boolean isRead,
            @Param("type") NotificationType type,
            @Param("priority") NotificationPriority priority,
            Pageable pageable
    );

    /**
     * Count unread notifications for user
     */
    @Query("SELECT COUNT(n) FROM Notification n WHERE n.userId = :userId AND n.isRead = false AND n.deletedAt IS NULL")
    long countUnreadByUserId(@Param("userId") UUID userId);

    interface UnreadBucket {
        NotificationType getType();
        NotificationPriority getPriority();
        long getTotal();
    }

    @Query("""
            select n.type as type, n.priority as priority, count(n) as total from Notification n
            where n.userId=:userId and n.isRead=false and n.deletedAt is null
            group by n.type, n.priority
            """)
    java.util.List<UnreadBucket> countUnreadBuckets(UUID userId);

    String HISTORY = """
            select n from Notification n where n.userId=:userId and n.deletedAt is null
            and (:isRead is null or n.isRead=:isRead)
            and (:type is null or n.type=:type)
            and (:priority is null or n.priority=:priority)
            """;
    String HISTORY_ORDER = " order by n.createdAt desc, n.id desc";

    @Query(HISTORY + HISTORY_ORDER)
    java.util.List<Notification> historyHead(UUID userId, Boolean isRead, NotificationType type,
                                             NotificationPriority priority, Pageable pageable);

    @Query(HISTORY + " and (n.createdAt, n.id) < (:createdAt, :id)" + HISTORY_ORDER)
    java.util.List<Notification> historyBefore(UUID userId, Boolean isRead, NotificationType type,
                                               NotificationPriority priority, java.time.LocalDateTime createdAt,
                                               UUID id, Pageable pageable);

    @Modifying
    @Query("UPDATE Notification n SET n.isRead = true, n.readAt = CURRENT_TIMESTAMP " +
           "WHERE n.id = :id AND n.userId = :userId AND n.isRead = false AND n.deletedAt IS NULL")
    int markUnreadAsRead(@Param("id") UUID id, @Param("userId") UUID userId);

    /**
     * Mark all unread notifications as read
     */
    @Modifying
    @Query("UPDATE Notification n SET n.isRead = true, n.readAt = CURRENT_TIMESTAMP " +
           "WHERE n.userId = :userId AND n.isRead = false AND n.deletedAt IS NULL")
    int markAllAsReadByUserId(@Param("userId") UUID userId);

    /**
     * Soft delete all read notifications
     */
    @Modifying
    @Query("UPDATE Notification n SET n.deletedAt = CURRENT_TIMESTAMP " +
           "WHERE n.userId = :userId AND n.isRead = true AND n.deletedAt IS NULL")
    int deleteAllReadByUserId(@Param("userId") UUID userId);

    /**
     * Check if notification exists by ID and user ID (not deleted)
     */
    @Query("SELECT COUNT(n) > 0 FROM Notification n WHERE n.id = :id AND n.userId = :userId AND n.deletedAt IS NULL")
    boolean existsByIdAndUserId(@Param("id") UUID id, @Param("userId") UUID userId);

    /**
     * Kiểm tra xem thông báo nợ với actionUrl và ngày tạo hôm nay đã tồn tại chưa (tránh spam)
     */
    @Query("SELECT COUNT(n) > 0 FROM Notification n WHERE n.userId = :userId " +
           "AND n.actionUrl = :actionUrl AND n.createdAt >= :since AND n.deletedAt IS NULL")
    boolean existsByUserIdAndActionUrlAndCreatedAtAfter(
            @Param("userId") UUID userId,
            @Param("actionUrl") String actionUrl,
            @Param("since") java.time.LocalDateTime since
    );

    @Query("SELECT n FROM Notification n WHERE n.type = com.finance.finance.common.enums.NotificationType.SYSTEM AND n.deletedAt IS NULL ORDER BY n.createdAt DESC")
    java.util.List<Notification> findSystemNotifications();

    @Query(value = "SELECT title, type FROM core.notifications WHERE deleted_at IS NULL", nativeQuery = true)
    java.util.List<Object[]> findAllTitleAndTypeSummaries();
}
