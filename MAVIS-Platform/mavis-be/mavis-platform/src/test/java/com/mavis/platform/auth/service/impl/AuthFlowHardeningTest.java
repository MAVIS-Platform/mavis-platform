package com.mavis.platform.auth.service.impl;

import com.mavis.common.entity.Role;
import com.mavis.common.entity.User;
import com.mavis.common.entity.UserOtp;
import com.mavis.common.exception.AuthErrorCode;
import com.mavis.common.exception.AuthException;
import com.mavis.common.repository.RoleRepository;
import com.mavis.common.repository.UserOtpRepository;
import com.mavis.common.repository.UserRepository;
import com.mavis.platform.auth.dto.ForgotPasswordRequest;
import com.mavis.platform.auth.dto.RegisterRequest;
import com.mavis.platform.auth.dto.ResetPasswordRequest;
import com.mavis.platform.auth.service.AuthAbuseGuard;
import com.mavis.platform.auth.service.EmailService;
import com.mavis.platform.security.jwt.JwtUtil;
import com.mavis.platform.security.jwt.RefreshSessionService;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AuthFlowHardeningTest {

    @Test
    void registerDuplicateEmailReturns409AndFieldError() {
        UserRepository users = mock(UserRepository.class);
        RoleRepository roles = mock(RoleRepository.class);
        UserOtpRepository otps = mock(UserOtpRepository.class);
        PasswordEncoder encoder = mock(PasswordEncoder.class);
        JwtUtil jwt = mock(JwtUtil.class);
        EmailService mail = mock(EmailService.class);
        var service = new AuthServiceImpl(users, roles, otps, encoder, jwt, mail);

        when(users.existsByEmail("sv@fpt.edu.vn")).thenReturn(true);
        var req = new RegisterRequest("Sinh Vien", "  SV@FPT.EDU.VN ", "secret123");

        var ex = assertThrows(AuthException.class, () -> service.register(req));
        assertEquals(AuthErrorCode.AUTH_EMAIL_ALREADY_EXISTS, ex.getAuthErrorCode());
        assertNotNull(ex.getFieldErrors());
        assertTrue(ex.getFieldErrors().containsKey("email"));
    }

    @Test
    void resendAndForgotInvalidatePreviousOtpsAndApplyAbuseGuardCooldown() {
        UserRepository users = mock(UserRepository.class);
        RoleRepository roles = mock(RoleRepository.class);
        UserOtpRepository otps = mock(UserOtpRepository.class);
        PasswordEncoder encoder = mock(PasswordEncoder.class);
        JwtUtil jwt = mock(JwtUtil.class);
        EmailService mail = mock(EmailService.class);
        RefreshSessionService refresh = mock(RefreshSessionService.class);
        AuthAbuseGuard guard = mock(AuthAbuseGuard.class);
        var service = new AuthServiceImpl(users, roles, otps, encoder, jwt, mail, refresh, guard);

        User pendingUser = User.builder()
                .id(UUID.randomUUID())
                .email("sv@fpt.edu.vn")
                .status("PENDING_VERIFICATION")
                .role(new Role())
                .build();
        UserOtp oldOtp = UserOtp.builder()
                .user(pendingUser)
                .otpCode("111111")
                .purpose("EMAIL_VERIFICATION")
                .isUsed(false)
                .build();
        when(users.findByEmail("sv@fpt.edu.vn")).thenReturn(Optional.of(pendingUser));
        when(otps.findByUserAndPurposeAndIsUsedFalse(pendingUser, "EMAIL_VERIFICATION"))
                .thenReturn(List.of(oldOtp));

        service.resendOtp("  SV@FPT.EDU.VN ");
        verify(guard).recordAndCheckCooldown("OTP_RESEND", "sv@fpt.edu.vn", 60);
        assertTrue(oldOtp.isUsed());
        verify(otps).saveAll(List.of(oldOtp));

        User activeUser = User.builder()
                .id(UUID.randomUUID())
                .email("active@fpt.edu.vn")
                .status("ACTIVE")
                .role(new Role())
                .build();
        when(users.findByEmail("active@fpt.edu.vn")).thenReturn(Optional.of(activeUser));
        var forgot = new ForgotPasswordRequest();
        forgot.setEmail("active@fpt.edu.vn");
        service.forgotPassword(forgot);
        verify(guard).recordAndCheckCooldown("OTP_FORGOT", "active@fpt.edu.vn", 60);
    }

    @Test
    void resetPasswordRejectsLockedAccountsAndRevokesRefreshSessionsOnSuccess() {
        UserRepository users = mock(UserRepository.class);
        RoleRepository roles = mock(RoleRepository.class);
        UserOtpRepository otps = mock(UserOtpRepository.class);
        PasswordEncoder encoder = mock(PasswordEncoder.class);
        JwtUtil jwt = mock(JwtUtil.class);
        EmailService mail = mock(EmailService.class);
        RefreshSessionService refresh = mock(RefreshSessionService.class);
        AuthAbuseGuard guard = mock(AuthAbuseGuard.class);
        var service = new AuthServiceImpl(users, roles, otps, encoder, jwt, mail, refresh, guard);

        UUID lockedId = UUID.randomUUID();
        User locked = User.builder().id(lockedId).email("locked@fpt.edu.vn").status("LOCKED").build();
        when(users.findByEmail("locked@fpt.edu.vn")).thenReturn(Optional.of(locked));
        var lockedReq = new ResetPasswordRequest();
        lockedReq.setEmail("locked@fpt.edu.vn");
        lockedReq.setOtpCode("123456");
        lockedReq.setNewPassword("newpass123");
        var lockedEx = assertThrows(AuthException.class, () -> service.resetPassword(lockedReq));
        assertEquals(AuthErrorCode.LOGIN_LOCKED, lockedEx.getAuthErrorCode());

        UUID activeId = UUID.randomUUID();
        User active = User.builder().id(activeId).email("ok@fpt.edu.vn").status("ACTIVE").build();
        UserOtp resetOtp = UserOtp.builder()
                .user(active)
                .otpCode("654321")
                .purpose("PASSWORD_RESET")
                .expiryTime(OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(5))
                .isUsed(false)
                .build();
        when(users.findByEmail("ok@fpt.edu.vn")).thenReturn(Optional.of(active));
        when(otps.findFirstByUserAndOtpCodeAndPurposeOrderByCreatedAtDesc(active, "654321", "PASSWORD_RESET"))
                .thenReturn(Optional.of(resetOtp));
        when(encoder.encode("newpass123")).thenReturn("hashed");

        var okReq = new ResetPasswordRequest();
        okReq.setEmail("ok@fpt.edu.vn");
        okReq.setOtpCode("654321");
        okReq.setNewPassword("newpass123");
        service.resetPassword(okReq);
        verify(refresh).revokeAllForUser(activeId);
    }
}
