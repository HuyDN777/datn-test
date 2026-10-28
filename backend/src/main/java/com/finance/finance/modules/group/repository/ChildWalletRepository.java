package com.finance.finance.modules.group.repository;

import com.finance.finance.modules.group.entity.ChildWallet;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface ChildWalletRepository extends JpaRepository<ChildWallet, UUID> {
    
    @Query("SELECT cw FROM ChildWallet cw WHERE cw.id = :id AND cw.deletedAt IS NULL")
    Optional<ChildWallet> findByIdAndNotDeleted(@Param("id") UUID id);
    
    @Query("SELECT cw FROM ChildWallet cw " +
           "WHERE cw.groupId = :groupId " +
           "AND cw.deletedAt IS NULL " +
           "ORDER BY cw.createdAt ASC")
    List<ChildWallet> findByGroupId(@Param("groupId") UUID groupId);

    @Query("SELECT cw FROM ChildWallet cw WHERE cw.userId = :userId AND cw.deletedAt IS NULL")
    Optional<ChildWallet> findByUserId(@Param("userId") UUID userId);
    
    interface AllowanceSummary {
        BigDecimal getBalance();
        BigDecimal getAllowanceReceived();
    }

    @Query(value = """
            SELECT wallet.balance AS balance, COALESCE((
                SELECT SUM(entry.amount) FROM core.child_spend_requests entry
                WHERE entry.wallet_id = wallet.id AND entry.status = 'APPROVED'
                  AND (
                    (entry.responded_by_user_id <> wallet.user_id
                      AND (strpos(entry.description, '[INCOME_DEPOSIT] ') = 1
                           OR strpos(entry.description, '[MONEY_REQUEST] ') = 1))
                    OR (entry.responded_by_user_id IS NULL
                        AND strpos(entry.description, '[INCOME_ALLOWANCE] ') = 1)
                  )
                  AND COALESCE(entry.responded_at, entry.created_at) >= :fromInclusive
                  AND COALESCE(entry.responded_at, entry.created_at) < :toExclusive
            ), 0) AS "allowanceReceived"
            FROM core.child_wallets wallet
            WHERE wallet.user_id = :userId AND wallet.deleted_at IS NULL
            """, nativeQuery = true)
    Optional<AllowanceSummary> findAllowanceSummary(
            @Param("userId") UUID userId,
            @Param("fromInclusive") Instant fromInclusive,
            @Param("toExclusive") Instant toExclusive);

    @Query("SELECT COUNT(cw) FROM ChildWallet cw " +
           "WHERE cw.groupId = :groupId AND cw.deletedAt IS NULL")
    long countByGroupId(@Param("groupId") UUID groupId);
    
    @Query("""
            SELECT cw.id FROM ChildWallet cw
            WHERE cw.weeklyAllowance > 0 AND cw.deletedAt IS NULL AND cw.id > :after
              AND (cw.nextAllowanceDate IS NULL OR cw.nextAllowanceDate <= :today)
            ORDER BY cw.id
            """)
    List<UUID> findAllowanceCandidates(UUID after, java.time.LocalDate today,
                                      org.springframework.data.domain.Pageable batch);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT cw FROM ChildWallet cw WHERE cw.id=:id AND cw.deletedAt IS NULL")
    Optional<ChildWallet> findActiveForUpdate(UUID id);
}
