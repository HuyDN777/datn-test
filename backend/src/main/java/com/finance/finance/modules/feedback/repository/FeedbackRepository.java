package com.finance.finance.modules.feedback.repository;

import com.finance.finance.modules.feedback.entity.Feedback;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface FeedbackRepository extends JpaRepository<Feedback, UUID> {
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT f FROM Feedback f WHERE f.id = :id")
    java.util.Optional<Feedback> lockForAdmin(@Param("id") UUID id);

    @Query("SELECT f FROM Feedback f WHERE " +
           "(:status IS NULL OR f.status = :status) AND " +
           "(:category IS NULL OR f.category = :category) " +
           "ORDER BY f.createdAt DESC")
    List<Feedback> findWithFilters(@Param("status") String status, @Param("category") String category);

    List<Feedback> findByUserIdOrderByCreatedAtDesc(UUID userId);
}
