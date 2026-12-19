package com.mavis.platform.security.jwt;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.github.benmanes.caffeine.cache.Ticker;
import com.mavis.common.utils.HashUtils;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.ZoneOffset;
import java.util.Date;
import java.util.UUID;

@Component
public class JwtUtil {
    private static final Duration REVOCATION_CACHE_TTL = Duration.ofSeconds(30);
    private static final long REVOCATION_CACHE_MAX_SIZE = 10_000L;

    private final JdbcTemplate jdbc;
    private final Cache<String, Boolean> revokedTokenCache;

    @Value("${server.jwt.secret}")
    private String secretKey;

    @Value("${server.jwt.expiration}")
    private long jwtExpiration;

    @Autowired
    public JwtUtil(JdbcTemplate jdbc) {
        this(jdbc, Ticker.systemTicker());
    }

    JwtUtil(JdbcTemplate jdbc, Ticker ticker) {
        this.jdbc = jdbc;
        this.revokedTokenCache = Caffeine.newBuilder()
                .ticker(ticker)
                .expireAfterWrite(REVOCATION_CACHE_TTL)
                .maximumSize(REVOCATION_CACHE_MAX_SIZE)
                .build();
    }

    private SecretKey getSigningKey() {
        return Keys.hmacShaKeyFor(secretKey.getBytes(StandardCharsets.UTF_8));
    }

    private io.jsonwebtoken.security.MacAlgorithm signingAlgorithm(SecretKey key) {
        int bitLen = key.getEncoded().length * 8;
        if (bitLen >= 512) return Jwts.SIG.HS512;
        if (bitLen >= 384) return Jwts.SIG.HS384;
        return Jwts.SIG.HS256;
    }

    public String generateToken(String email, UUID userId, String role) {
        SecretKey key = getSigningKey();
        return Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(email)
                .claim("userId", userId.toString())
                .claim("role", role)
                .issuedAt(new Date(System.currentTimeMillis()))
                .expiration(new Date(System.currentTimeMillis() + jwtExpiration))
                .signWith(key, signingAlgorithm(key))
                .compact();
    }

    public Claims activeClaims(String token) {
        Claims claims = signedClaims(token);
        if (claims == null) return null;
        String tokenDigest = digest(token);
        Boolean cached = revokedTokenCache.getIfPresent(tokenDigest);
        if (cached != null) {
            return Boolean.TRUE.equals(cached) ? null : claims;
        }
        // Fail-closed: allow DB errors to propagate instead of accepting an unchecked token.
        Boolean revoked = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM revoked_access_tokens WHERE digest = ?)
                """, Boolean.class, tokenDigest);
        boolean isRevoked = Boolean.TRUE.equals(revoked);
        revokedTokenCache.put(tokenDigest, isRevoked);
        return isRevoked ? null : claims;
    }

    @Transactional
    public void revoke(String token) {
        Claims claims = signedClaims(token);
        if (claims == null) return;
        String tokenDigest = digest(token);
        jdbc.update("DELETE FROM revoked_access_tokens WHERE expires_at <= CURRENT_TIMESTAMP");
        jdbc.update("""
                INSERT INTO revoked_access_tokens (digest, expires_at) VALUES (?, ?)
                ON CONFLICT (digest) DO NOTHING
                """, tokenDigest, claims.getExpiration().toInstant().atOffset(ZoneOffset.UTC));
        revokedTokenCache.put(tokenDigest, Boolean.TRUE);
    }

    private Claims signedClaims(String token) {
        try {
            var signed = Jwts.parser().verifyWith(getSigningKey()).build().parseSignedClaims(token);
            String alg = signed.getHeader().getAlgorithm();
            if (alg == null || !(alg.equals("HS256") || alg.equals("HS384") || alg.equals("HS512"))) {
                return null;
            }
            Claims claims = signed.getPayload();
            return claims.getExpiration() == null ? null : claims;
        } catch (JwtException | IllegalArgumentException ignored) {
            return null;
        }
    }

    private String digest(String token) {
        return HashUtils.sha256Hex(token.getBytes(StandardCharsets.UTF_8));
    }
}
