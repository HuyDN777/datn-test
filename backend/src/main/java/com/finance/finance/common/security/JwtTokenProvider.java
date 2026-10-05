package com.finance.finance.common.security;

import com.finance.finance.modules.user.entity.User;
import io.jsonwebtoken.*;
import io.jsonwebtoken.security.Keys;
import io.jsonwebtoken.security.SignatureException;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import java.util.stream.Collectors;

@Slf4j
@Component
public class JwtTokenProvider {
    
    @Value("${app.jwt.secret}")
    private String jwtSecret;
    
    @Value("${app.jwt.access-token-expiration}")
    private long accessTokenExpiration;
    
    @Value("${app.jwt.refresh-token-expiration}")
    private long refreshTokenExpiration;
    
    @Value("${app.jwt.issuer}")
    private String issuer;
    
    private static final long MAX_ACCESS_TOKEN_TTL_MS = 900_000L;
    private SecretKey secretKey;
    
    @PostConstruct
    public void init() {
        accessTokenExpiration = Math.min(accessTokenExpiration, MAX_ACCESS_TOKEN_TTL_MS);
        this.secretKey = Keys.hmacShaKeyFor(jwtSecret.getBytes(StandardCharsets.UTF_8));
    }
    
    public String generateAccessToken(User user, UUID sessionId) {
        Instant now = Instant.now();
        Instant expiryDate = now.plusMillis(accessTokenExpiration);
        
        return Jwts.builder()
                .subject(user.getId().toString())
                .claim("sessionVersion", user.getSessionVersion())
                .claim("sid", sessionId.toString())
                .claim("email", user.getEmail())
                .claim("role", user.getSystemRole().name())
                .claim("subscription", user.getSubscriptionTier().name())
                .claim("authorities", user.getAuthorities().stream()
                        .map(GrantedAuthority::getAuthority)
                        .collect(Collectors.toList()))
                .issuer(issuer)
                .issuedAt(Date.from(now))
                .expiration(Date.from(expiryDate))
                .signWith(secretKey)
                .compact();
    }
    
    public UUID getUserIdFromToken(String token) {
        Claims claims = Jwts.parser()
                .verifyWith(secretKey)
                .requireIssuer(issuer)
                .build()
                .parseSignedClaims(token)
                .getPayload();
        return UUID.fromString(claims.getSubject());
    }

    Claims verifiedClaims(String token) {
        return Jwts.parser().verifyWith(secretKey).requireIssuer(issuer).build()
                .parseSignedClaims(token).getPayload();
    }
    
    public record VerifiedAccess(UUID userId, long sessionVersion, UUID sessionId, Instant expiresAt) {}

    public VerifiedAccess verifyAccess(String token) {
        Claims claims = verifiedClaims(token);
        Number version = claims.get("sessionVersion", Number.class);
        String sessionId = claims.get("sid", String.class);
        if (claims.getExpiration() == null || sessionId == null || version == null) {
            throw new IllegalArgumentException("Missing access token claims");
        }
        return new VerifiedAccess(UUID.fromString(claims.getSubject()),
                version.longValue(), UUID.fromString(sessionId), claims.getExpiration().toInstant());
    }

    public String getEmailFromToken(String token) {
        Claims claims = Jwts.parser()
                .verifyWith(secretKey)
                .requireIssuer(issuer)
                .build()
                .parseSignedClaims(token)
                .getPayload();
        return claims.get("email", String.class);
    }
    
    public boolean validateToken(String token) {
        try {
            verifyAccess(token);
            return true;
        } catch (SignatureException ex) {
            log.error("Invalid JWT signature");
        } catch (MalformedJwtException ex) {
            log.error("Invalid JWT token");
        } catch (ExpiredJwtException ex) {
            log.error("Expired JWT token");
        } catch (UnsupportedJwtException ex) {
            log.error("Unsupported JWT token");
        } catch (JwtException ex) {
            log.error("Invalid JWT claim or token: {}", ex.getMessage());
        } catch (IllegalArgumentException ex) {
            log.error("Required JWT claims are missing or invalid");
        }
        return false;
    }
    
    public long getAccessTokenExpiration() {
        return accessTokenExpiration;
    }
    
    public long getRefreshTokenExpiration() {
        return refreshTokenExpiration;
    }
}
