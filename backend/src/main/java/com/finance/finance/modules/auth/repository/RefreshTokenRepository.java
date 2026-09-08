package com.finance.finance.modules.auth.repository;

import com.finance.finance.modules.auth.entity.RefreshToken;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RefreshTokenRepository extends JpaRepository<RefreshToken, UUID> {
    
    Optional<RefreshToken> findByTokenHash(String tokenHash);

    @Query("SELECT rt.user.id FROM RefreshToken rt WHERE rt.tokenHash = :tokenHash")
    Optional<UUID> findOwnerId(@Param("tokenHash") String tokenHash);
    
    @Query(value = """
            SELECT latest.* FROM (
                SELECT DISTINCT ON (session_id) rt.*
                FROM core.refresh_tokens rt
                WHERE user_id = :userId
                ORDER BY session_id, (NOT revoked AND expires_at > :now) DESC, created_at DESC, id DESC
            ) latest
            ORDER BY latest.created_at DESC, latest.id DESC
            """, nativeQuery = true)
    List<RefreshToken> findSessionRepresentatives(@Param("userId") UUID userId, @Param("now") Instant now);
    
    boolean existsByUserIdAndSessionIdAndRevokedFalseAndExpiresAtAfter(UUID userId, UUID sessionId, Instant now);

    @Query("SELECT DISTINCT rt.sessionId FROM RefreshToken rt WHERE rt.sessionId IN :ids AND rt.revoked = false AND rt.expiresAt > :now")
    Set<UUID> findActiveSessionIds(@Param("ids") Collection<UUID> ids, @Param("now") Instant now);

    @Modifying
    @Query("UPDATE RefreshToken rt SET rt.revoked = true, rt.revokedAt = :revokedAt WHERE rt.user.id = :userId AND rt.revoked = false")
    void revokeAllByUserId(@Param("userId") UUID userId, @Param("revokedAt") Instant revokedAt);
    
    @Modifying
    @Query("UPDATE RefreshToken rt SET rt.revoked = true, rt.revokedAt = :revokedAt WHERE rt.user.id = :userId AND rt.sessionId = :sessionId AND rt.revoked = false")
    void revokeSession(@Param("userId") UUID userId, @Param("sessionId") UUID sessionId, @Param("revokedAt") Instant revokedAt);
    
    @Modifying
    @Query("DELETE FROM RefreshToken rt WHERE rt.expiresAt < :now")
    void deleteExpiredTokens(@Param("now") Instant now);
}
