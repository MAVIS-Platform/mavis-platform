package com.mavis.platform.security.jwt;

import com.github.benmanes.caffeine.cache.Ticker;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class JwtUtilTest {
    private JdbcTemplate jdbc;
    private AtomicLong clockNanos;
    private JwtUtil jwtUtil;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        clockNanos = new AtomicLong(0L);
        Ticker ticker = clockNanos::get;
        jwtUtil = new JwtUtil(jdbc, ticker);
        ReflectionTestUtils.setField(jwtUtil, "secretKey", "mavis-jwt-util-unit-test-signing-secret-key-2026-hmac");
        ReflectionTestUtils.setField(jwtUtil, "jwtExpiration", 3_600_000L);
    }

    @Test
    void cachesRevocationCheckWithinTtlAndRefreshesAfterExpiry() {
        String token = jwtUtil.generateToken("user@example.com", UUID.randomUUID(), "STUDENT");
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), anyString())).thenReturn(Boolean.FALSE);

        assertThat(jwtUtil.activeClaims(token)).isNotNull();
        assertThat(jwtUtil.activeClaims(token)).isNotNull();
        verify(jdbc, times(1)).queryForObject(anyString(), eq(Boolean.class), anyString());

        clockNanos.addAndGet(Duration.ofSeconds(31).toNanos());
        assertThat(jwtUtil.activeClaims(token)).isNotNull();
        verify(jdbc, times(2)).queryForObject(anyString(), eq(Boolean.class), anyString());
    }

    @Test
    void revokeImmediatelyMarksTokenRevokedInCache() {
        String token = jwtUtil.generateToken("user@example.com", UUID.randomUUID(), "LECTURER");
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), anyString())).thenReturn(Boolean.FALSE);

        assertThat(jwtUtil.activeClaims(token)).isNotNull();
        jwtUtil.revoke(token);

        assertThat(jwtUtil.activeClaims(token)).isNull();
        verify(jdbc, times(1)).queryForObject(anyString(), eq(Boolean.class), anyString());
        verify(jdbc, times(1)).update(contains("INSERT INTO revoked_access_tokens"), anyString(), any());
    }

    @Test
    void activeClaimsFailsClosedWhenRevocationLookupThrows() {
        String token = jwtUtil.generateToken("user@example.com", UUID.randomUUID(), "STUDENT");
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), anyString()))
                .thenThrow(new DataAccessResourceFailureException("db down"));

        assertThatThrownBy(() -> jwtUtil.activeClaims(token))
                .isInstanceOf(DataAccessResourceFailureException.class);
    }
}
