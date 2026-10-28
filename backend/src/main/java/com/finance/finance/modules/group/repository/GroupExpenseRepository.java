package com.finance.finance.modules.group.repository;

import com.finance.finance.modules.group.entity.GroupExpense;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface GroupExpenseRepository extends JpaRepository<GroupExpense, UUID> {
    @Query("""
            select e.paidByUserId, sum(e.amount) from GroupExpense e where e.groupId = :groupId
                and e.deletedAt is null and e.financialPurpose = 'MEMBER_SPLIT' and e.paymentSource = 'PERSONAL_ACCOUNT'
            group by e.paidByUserId
            """)
    List<Object[]> sumMemberPayments(@Param("groupId") UUID groupId);
    
    @Query("SELECT ge FROM GroupExpense ge WHERE ge.id = :id AND ge.deletedAt IS NULL")
    Optional<GroupExpense> findByIdAndNotDeleted(@Param("id") UUID id);
    
    @Query("SELECT ge FROM GroupExpense ge " +
           "WHERE ge.groupId = :groupId " +
           "AND ge.deletedAt IS NULL " +
           "ORDER BY ge.expenseDate DESC, ge.createdAt DESC")
    Page<GroupExpense> findByGroupId(@Param("groupId") UUID groupId, Pageable pageable);
    
    @Query("SELECT ge FROM GroupExpense ge " +
           "WHERE ge.groupId = :groupId " +
           "AND ge.expenseDate BETWEEN :startDate AND :endDate " +
           "AND ge.deletedAt IS NULL " +
           "ORDER BY ge.expenseDate DESC")
    Page<GroupExpense> findByGroupIdAndDateRange(@Param("groupId") UUID groupId,
                                                   @Param("startDate") LocalDate startDate,
                                                   @Param("endDate") LocalDate endDate,
                                                   Pageable pageable);
    
    @Query("SELECT ge FROM GroupExpense ge " +
           "WHERE ge.groupId = :groupId " +
           "AND ge.expenseDate BETWEEN :startDate AND :endDate " +
           "AND ge.deletedAt IS NULL " +
           "ORDER BY ge.expenseDate DESC")
    List<GroupExpense> findAllByGroupIdAndDateRange(@Param("groupId") UUID groupId,
                                                    @Param("startDate") LocalDate startDate,
                                                    @Param("endDate") LocalDate endDate);

    @Query("SELECT ge FROM GroupExpense ge " +
           "WHERE ge.groupId = :groupId " +
           "AND ge.paymentSource = 'GROUP_FUND' " +
           "AND ge.expenseDate <= :endDate " +
           "AND ge.deletedAt IS NULL")
    List<GroupExpense> findAllFundExpensesBeforeOrEqual(@Param("groupId") UUID groupId,
                                                        @Param("endDate") LocalDate endDate);

    @Query("SELECT SUM(ge.amount) FROM GroupExpense ge " +
           "WHERE ge.groupId = :groupId AND ge.deletedAt IS NULL")
    BigDecimal sumAmountByGroupId(@Param("groupId") UUID groupId);
    
    @Query("SELECT COUNT(ge) FROM GroupExpense ge " +
           "WHERE ge.groupId = :groupId AND ge.deletedAt IS NULL")
    long countByGroupId(@Param("groupId") UUID groupId);

    Optional<GroupExpense> findByPersonalTransactionId(UUID personalTransactionId);
}
