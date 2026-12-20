package com.mavis.platform.security.config;

import com.mavis.platform.security.filter.JwtAuthenticationFilter;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.Arrays;
import java.util.Collections;

@Configuration
@EnableWebSecurity
@EnableMethodSecurity
@RequiredArgsConstructor
public class SecurityConfig {

    private final JwtAuthenticationFilter jwtAuthFilter;

    @Value("${mavis.security.dev-bypass-enabled:false}")
    private boolean devBypassEnabled;

    @Value("${mavis.security.allowed-origins:http://localhost:3000,http://127.0.0.1:3000}")
    private String allowedOrigins;

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
            .cors(cors -> cors.configurationSource(corsConfigurationSource()))
            .csrf(AbstractHttpConfigurer::disable)
            .exceptionHandling(errors -> errors
                    .authenticationEntryPoint((request, response, error) -> writeSecurityError(
                            response,
                            401,
                            "AUTH_UNAUTHORIZED",
                            "Phiên đăng nhập đã hết hạn hoặc chưa xác thực. Vui lòng đăng nhập lại."))
                    .accessDeniedHandler((request, response, error) -> writeSecurityError(
                            response,
                            403,
                            "ACCESS_DENIED",
                            "Bạn không có quyền thực hiện thao tác hoặc truy cập tài nguyên này.")))
            .authorizeHttpRequests(auth -> {
                auth.requestMatchers("/api/v1/auth/avatars/**").authenticated();
                auth.requestMatchers(
                        "/api/v1/health/live",
                        "/api/v1/auth/**",
                        "/api/v1/internal/ai-usage",
                        "/v3/api-docs/**",
                        "/swagger-ui/**",
                        "/swagger-ui.html",
                        "/api/v1/analyzer/runtime/sessions/*/lifecycle-ack",
                        "/api/v1/analyzer/runtime/sessions/*/studio/commands",
                        "/api/v1/analyzer/runtime/sessions/*/studio/cancel-status",
                        "/api/v1/analyzer/runtime/sessions/*/studio/runner-ownership",
                        "/api/v1/analyzer/runtime/sessions/*/studio/cleanup-authorization",
                        "/api/v1/analyzer/runtime/sessions/*/studio/ack",
                        "/api/v1/analyzer/runtime/sessions/*/studio/action-heartbeat",
                        "/api/v1/analyzer/runtime/sessions/*/studio/telemetry",
                        "/api/v1/analyzer/runtime/sessions/*/studio/runner-lease/renew",
                        "/api/v1/analyzer/runtime/sessions/*/recovery-result",
                        "/api/v1/analyzer/runtime/sessions/*/ingest-receipt",
                        "/api/v1/analyzer/runtime/sessions/*/ingest-receipt-ack",
                        "/api/v1/analyzer/runtime/sessions/*/sync-outbox",
                        "/api/v1/analyzer/runtime/sessions/*/run-definition",
                        "/api/v1/analyzer/runtime/sessions/*/protected-environment",
                        "/api/v1/analyzer/runtime/workers/claim"
                ).permitAll();

                if (devBypassEnabled) {
                    auth.anyRequest().permitAll();
                } else {
                    auth.anyRequest().authenticated();
                }
            })
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .addFilterBefore(jwtAuthFilter, UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration configuration = new CorsConfiguration();
        var origins = Arrays.stream((allowedOrigins == null ? "" : allowedOrigins).split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();
        configuration.setAllowedOrigins(origins.isEmpty()
                ? Arrays.asList("http://localhost:3000", "http://127.0.0.1:3000")
                : origins);
        configuration.setAllowedMethods(Arrays.asList("GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"));
        configuration.setAllowedHeaders(Arrays.asList(
                "Authorization", "Content-Type", "Accept", "Origin", "X-Requested-With",
                "X-Request-Id", "X-Idempotency-Key", "X-Mavis-Runner-Key", "X-Mavis-Receipt-Signature",
                "X-Mavis-Ai-Ingest-Key", "Last-Event-ID", "Cache-Control"));
        configuration.setAllowCredentials(true);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        return source;
    }

    private static final com.fasterxml.jackson.databind.ObjectMapper SECURITY_ERROR_MAPPER =
            new com.fasterxml.jackson.databind.ObjectMapper().findAndRegisterModules();

    private static void writeSecurityError(
            jakarta.servlet.http.HttpServletResponse response,
            int status,
            String errorCode,
            String message) throws java.io.IOException {
        response.setStatus(status);
        response.setCharacterEncoding(java.nio.charset.StandardCharsets.UTF_8.name());
        response.setContentType("application/json;charset=UTF-8");
        com.mavis.common.dto.ApiResponse<Void> body =
                com.mavis.common.dto.ApiResponse.error(status, errorCode, message);
        SECURITY_ERROR_MAPPER.writeValue(response.getWriter(), body);
    }
}
