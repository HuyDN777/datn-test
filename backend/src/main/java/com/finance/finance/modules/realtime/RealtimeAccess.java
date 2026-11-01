package com.finance.finance.modules.realtime;

import com.finance.finance.modules.auth.repository.RefreshTokenRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.*;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "app.realtime.enabled", havingValue = "true")
final class RealtimeAccess {
    private final NamedParameterJdbcTemplate jdbc;
    private final RefreshTokenRepository refreshTokens;

    Set<UUID> activeSessions(Collection<UUID> sessionIds) {
        return sessionIds.isEmpty() ? Set.of() : refreshTokens.findActiveSessionIds(sessionIds, Instant.now());
    }

    Map<UUID,Long> versions(Collection<UUID> candidates) {
        if (candidates.isEmpty()) return Map.of();
        return jdbc.query("""
                SELECT id,session_version FROM core.users WHERE id IN (:ids)
                AND deleted_at IS NULL AND user_status='ACTIVE' AND (locked_until IS NULL OR locked_until<=now())
                """,new MapSqlParameterSource("ids",candidates), rs -> {
            Map<UUID,Long> versions = new HashMap<>();
            while (rs.next()) versions.put(rs.getObject(1,UUID.class),rs.getLong(2));
            return versions;
        });
    }

    Map<UUID,Long> groupVersions(UUID group,Collection<UUID> candidates,UUID actor,boolean activeOnly) {
        if (candidates.isEmpty()) return Map.of();
        var params = new MapSqlParameterSource("group",group).addValue("ids",candidates)
                .addValue("actor",actor).addValue("activeOnly",activeOnly);
        return jdbc.query("""
                SELECT u.id,u.session_version FROM core.groups g
                JOIN core.group_members m ON m.group_id=g.id
                JOIN core.users u ON u.id=m.user_id
                WHERE g.id=:group AND g.deleted_at IS NULL AND (NOT :activeOnly OR g.status='ACTIVE')
                AND u.id IN (:ids) AND u.deleted_at IS NULL AND u.user_status='ACTIVE'
                AND (u.locked_until IS NULL OR u.locked_until<=now())
                AND (cast(:actor as uuid) IS NULL OR EXISTS (
                    SELECT 1 FROM core.group_members a WHERE a.group_id=g.id AND a.user_id=:actor))
                """,params,rs -> {
            Map<UUID,Long> versions = new HashMap<>();
            while (rs.next()) versions.put(rs.getObject(1,UUID.class),rs.getLong(2));
            return versions;
        });
    }

    boolean canRead(UUID group,UUID actor,boolean activeOnly) {
        return groupVersions(group,List.of(actor),null,activeOnly).containsKey(actor);
    }

    Map<UUID,List<UUID>> activeGroups(Set<UUID> users) {
        if (users.isEmpty()) return Map.of();
        return jdbc.query("""
                SELECT user_id,group_id FROM (
                    SELECT m.user_id,m.group_id,row_number() OVER (PARTITION BY m.user_id ORDER BY m.group_id) n
                    FROM core.group_members m JOIN core.groups g ON g.id=m.group_id
                    WHERE m.user_id IN (:ids) AND g.deleted_at IS NULL AND g.status='ACTIVE'
                ) eligible WHERE n<=100 ORDER BY n LIMIT 512
                """,new MapSqlParameterSource("ids",users),rs -> {
            Map<UUID,List<UUID>> groups=new HashMap<>();
            while (rs.next()) groups.computeIfAbsent(rs.getObject(1,UUID.class),ignored->new ArrayList<>())
                    .add(rs.getObject(2,UUID.class));
            return groups;
        });
    }
}
