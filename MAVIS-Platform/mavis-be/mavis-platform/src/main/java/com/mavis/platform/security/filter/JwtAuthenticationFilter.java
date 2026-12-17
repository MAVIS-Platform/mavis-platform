package com.mavis.platform.security.filter;

import com.mavis.platform.security.jwt.JwtUtil;
import io.jsonwebtoken.Claims;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.lang.NonNull;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Collections;

@Component
@RequiredArgsConstructor
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private final JwtUtil jwtUtil;

    @Override
    protected void doFilterInternal(
            @NonNull HttpServletRequest request,
            @NonNull HttpServletResponse response,
            @NonNull FilterChain filterChain
    ) throws ServletException, IOException {

        final String authHeader = request.getHeader("Authorization");

        if (authHeader != null && authHeader.startsWith("Bearer ")
                && SecurityContextHolder.getContext().getAuthentication() == null) {
            Claims claims;
            try {
                claims = jwtUtil.activeClaims(authHeader.substring(7));
            } catch (org.springframework.dao.DataAccessException ex) {
                response.setStatus(503);
                response.setCharacterEncoding(java.nio.charset.StandardCharsets.UTF_8.name());
                response.setContentType("application/json;charset=UTF-8");
                com.mavis.common.dto.ApiResponse<Void> body = com.mavis.common.dto.ApiResponse.error(
                        503,
                        "SERVICE_UNAVAILABLE",
                        "Dịch vụ xác thực đang tạm gián đoạn. Vui lòng thử lại sau ít giây.");
                new com.fasterxml.jackson.databind.ObjectMapper()
                        .findAndRegisterModules()
                        .writeValue(response.getWriter(), body);
                return;
            }
            if (claims != null && claims.getSubject() != null) {
                String role = claims.get("role", String.class);
                String userId = claims.get("userId", String.class);
                if (role != null && userId != null) {
                    var authToken = new UsernamePasswordAuthenticationToken(
                            userId, null, Collections.singletonList(new SimpleGrantedAuthority("ROLE_" + role)));
                    authToken.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));
                    SecurityContextHolder.getContext().setAuthentication(authToken);
                }
            }
        }

        filterChain.doFilter(request, response);
    }
}
