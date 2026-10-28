package com.finance.finance.modules.group.repository;

import com.finance.finance.common.enums.SpendRequestStatus;
import com.finance.finance.modules.group.entity.ChildSpendRequest;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

@Repository
public interface ChildSpendRequestRepository extends JpaRepository<ChildSpendRequest, UUID> {
    
    Page<ChildSpendRequest> findByWalletIdOrderByCreatedAtDesc(@Param("walletId") UUID walletId, Pageable pageable);
    
    @Query("SELECT csr FROM ChildSpendRequest csr " +
           "WHERE csr.walletId = :walletId " +
           "AND csr.status = :status " +
           "ORDER BY csr.createdAt DESC")
    Page<ChildSpendRequest> findByWalletIdAndStatus(@Param("walletId") UUID walletId,
                                                      @Param("status") SpendRequestStatus status,
                                                      Pageable pageable);
    
    interface PostedEntry {
        UUID getId();
        BigDecimal getAmount();
        UUID getCategoryId();
        String getCategoryName();
        String getDescription();
        String getOccurredDate();
    }

    @Query(value = """
            SELECT entry.id, entry.amount, entry.category_id AS "categoryId", category.name AS "categoryName",
                   entry.description,
                   to_char(COALESCE(entry.responded_at, entry.created_at) AT TIME ZONE :timezone, 'YYYY-MM-DD')
                       AS "occurredDate"
            FROM core.child_spend_requests entry
            LEFT JOIN core.categories category ON category.id = entry.category_id AND category.deleted_at IS NULL
            WHERE entry.wallet_id = :walletId AND entry.status = 'APPROVED'
              AND COALESCE(entry.responded_at, entry.created_at) >= :fromInclusive
              AND COALESCE(entry.responded_at, entry.created_at) < :toExclusive
            ORDER BY COALESCE(entry.responded_at, entry.created_at) DESC, entry.id DESC
            """, nativeQuery = true)
    List<PostedEntry> findPostedEntries(@Param("walletId") UUID walletId,
                                        @Param("fromInclusive") java.time.Instant fromInclusive,
                                        @Param("toExclusive") java.time.Instant toExclusive,
                                        @Param("timezone") String timezone);

    long countByWalletId(@Param("walletId") UUID walletId);
    
    @Query("SELECT COUNT(csr) FROM ChildSpendRequest csr " +
           "WHERE csr.walletId = :walletId AND csr.status = 'PENDING'")
    long countPendingByWalletId(@Param("walletId") UUID walletId);
    
    @Query("SELECT SUM(csr.amount) FROM ChildSpendRequest csr " +
           "WHERE csr.walletId = :walletId AND csr.status = 'APPROVED'")
    BigDecimal sumApprovedAmountByWalletId(@Param("walletId") UUID walletId);

}
