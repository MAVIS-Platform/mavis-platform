package com.mavis.platform.admin.service.impl;

import com.mavis.common.entity.Role;
import com.mavis.common.entity.User;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.*;
import com.mavis.common.security.AuthorizationRequestCache;
import com.mavis.platform.admin.dto.AdminCreateUserRequest;
import com.mavis.platform.admin.dto.AdminDashboardStatsDTO;
import com.mavis.platform.admin.dto.AdminUserResponseDTO;
import com.mavis.platform.admin.dto.AuditLogResponseDTO;
import com.mavis.platform.admin.service.AdminPortalService;
import com.mavis.platform.admin.service.AuditLogService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Slf4j
public class AdminPortalServiceImpl implements AdminPortalService {

    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final WorkspaceRepository workspaceRepository;
    private final ProjectRepository projectRepository;
    private final SourceSnapshotRepository sourceSnapshotRepository;
    private final JobRepository jobRepository;
    private final ModelVersionRepository modelVersionRepository;
    private final RuntimeSessionRepository runtimeSessionRepository;
    private final SubmissionSnapshotRepository submissionSnapshotRepository;
    private final AuditLogService auditLogService;
    private final com.mavis.common.security.AccessPolicyService accessPolicyService;

    @Autowired(required = false)
    private PasswordEncoder passwordEncoder;

    @Autowired(required = false)
    private AssignmentRepository assignmentRepository;

    @Autowired(required = false)
    private com.mavis.platform.security.jwt.RefreshSessionService refreshSessionService;

    private static final Set<String> ALLOWED_STATUSES = Set.of("ACTIVE", "LOCKED", "PENDING_VERIFICATION");

    @Override
    @Transactional(readOnly = true)
    public List<AdminUserResponseDTO> getAllUsers() {
        accessPolicyService.requireSystemAdmin();
        log.debug("Lấy toàn bộ danh sách người dùng cho Admin Portal");
        List<User> users = userRepository.findAllByOrderByCreatedAtDesc();
        return users.stream()
                .map(AdminUserResponseDTO::fromEntity)
                .collect(Collectors.toList());
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public AdminUserResponseDTO createUser(AdminCreateUserRequest request) {
        accessPolicyService.requireSystemAdmin();
        if (request == null || request.getEmail() == null || request.getEmail().isBlank()
                || request.getFullName() == null || request.getFullName().isBlank()
                || request.getPassword() == null || request.getPassword().isBlank() || request.getPassword().length() < 8
                || request.getRoleCode() == null || request.getRoleCode().isBlank()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Thông tin tạo tài khoản không hợp lệ");
        }
        String normalizedEmail = request.getEmail().trim().toLowerCase(Locale.ROOT);
        if (userRepository.existsByEmail(normalizedEmail)) {
            throw new BusinessException(ErrorCode.CONFLICT, "ACCOUNT_EMAIL_EXISTS",
                    "Email đã tồn tại trong hệ thống: " + normalizedEmail);
        }
        String normalizedRole = request.getRoleCode().trim().toUpperCase(Locale.ROOT);
        if ("ADMIN".equals(normalizedRole)) {
            normalizedRole = "SYSTEM_ADMIN";
        }
        String finalRoleCode = normalizedRole;
        Role role = roleRepository.findByCode(finalRoleCode)
                .orElseThrow(() -> new BusinessException(ErrorCode.BAD_REQUEST, "ADMIN_INVALID_ROLE",
                        "Không tìm thấy vai trò: " + finalRoleCode));

        PasswordEncoder encoder = passwordEncoder != null ? passwordEncoder : new BCryptPasswordEncoder();
        User created = User.builder()
                .email(normalizedEmail)
                .fullName(request.getFullName().trim())
                .passwordHash(encoder.encode(request.getPassword()))
                .role(role)
                .status("ACTIVE")
                .preferredLocale("vi")
                .build();
        created = userRepository.save(created);
        auditLogService.recordAuditLog(
                "ADMIN_CREATE_USER",
                "USER",
                created.getId(),
                Map.of("email", normalizedEmail, "role", role.getCode(), "status", "ACTIVE")
        );
        return AdminUserResponseDTO.fromEntity(created);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public AdminUserResponseDTO changeUserStatus(UUID userId, String newStatus) {
        accessPolicyService.requireSystemAdmin();
        log.info("Admin đổi trạng thái người dùng userId: {}, newStatus: {}", userId, newStatus);

        if (newStatus == null || !ALLOWED_STATUSES.contains(newStatus.trim().toUpperCase())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ADMIN_INVALID_STATUS",
                    "Trạng thái không hợp lệ. Chỉ chấp nhận các giá trị: " + ALLOWED_STATUSES);
        }

        String normalizedStatus = newStatus.trim().toUpperCase();
        User actor = accessPolicyService.requireCurrentActiveUser();
        if (actor != null && userId != null && userId.equals(actor.getId()) && !"ACTIVE".equals(normalizedStatus)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ADMIN_SELF_LOCK_FORBIDDEN",
                    "Không thể tự khóa hoặc vô hiệu hóa tài khoản quản trị đang đăng nhập");
        }

        User user = userRepository.findById(userId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "ADMIN_USER_NOT_FOUND",
                        "Không tìm thấy người dùng với ID: " + userId));

        String oldStatus = user.getStatus();
        user.setStatus(normalizedStatus);
        user = userRepository.save(user);
        AuthorizationRequestCache.evictUser(userId);

        // Ghi AuditLog theo BR-65
        auditLogService.recordAuditLog(
                "CHANGE_USER_STATUS",
                "USER",
                userId,
                Map.of("oldStatus", oldStatus != null ? oldStatus : "UNKNOWN", "newStatus", normalizedStatus)
        );

        return AdminUserResponseDTO.fromEntity(user);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public AdminUserResponseDTO changeUserRole(UUID userId, String newRoleCode) {
        accessPolicyService.requireSystemAdmin();
        log.info("Admin đổi vai trò người dùng userId: {}, newRoleCode: {}", userId, newRoleCode);

        if (newRoleCode == null || newRoleCode.isBlank()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ADMIN_INVALID_ROLE", "Mã vai trò mới không được để trống");
        }

        String normalizedRoleCode = newRoleCode.trim().toUpperCase();
        if ("ADMIN".equals(normalizedRoleCode)) {
            normalizedRoleCode = "SYSTEM_ADMIN";
        }
        User actor = accessPolicyService.requireCurrentActiveUser();
        if (actor != null && userId != null && userId.equals(actor.getId()) && !"SYSTEM_ADMIN".equals(normalizedRoleCode)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ADMIN_SELF_DEMOTE_FORBIDDEN",
                    "Không thể tự hạ quyền tài khoản quản trị đang đăng nhập");
        }

        final String lookupRole = normalizedRoleCode;
        Role role = roleRepository.findByCode(lookupRole)
                .orElseThrow(() -> new BusinessException(ErrorCode.BAD_REQUEST, "ADMIN_INVALID_ROLE",
                        "Không tìm thấy vai trò với mã: " + lookupRole));

        User user = userRepository.findById(userId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "ADMIN_USER_NOT_FOUND",
                        "Không tìm thấy người dùng với ID: " + userId));

        String oldRole = user.getRole() != null ? user.getRole().getCode() : "NONE";
        user.setRole(role);
        user = userRepository.save(user);
        AuthorizationRequestCache.evictUser(userId);

        // Ghi AuditLog theo BR-65
        auditLogService.recordAuditLog(
                "CHANGE_USER_ROLE",
                "USER",
                userId,
                Map.of("oldRole", oldRole, "newRole", role.getCode())
        );

        return AdminUserResponseDTO.fromEntity(user);
    }

    // Same password policy as registration (RegisterRequest): 6-100 chars.
    private static final int PASSWORD_MIN_LENGTH = 6;
    private static final int PASSWORD_MAX_LENGTH = 100;

    @Override
    @Transactional(rollbackFor = Exception.class)
    public AdminUserResponseDTO setUserPassword(UUID userId, String newPassword) {
        accessPolicyService.requireSystemAdmin();
        User actor = accessPolicyService.requireCurrentActiveUser();
        log.info("Admin set user password actorId={}, targetUserId={}", actor != null ? actor.getId() : null, userId);

        if (newPassword == null || newPassword.isBlank()
                || newPassword.length() < PASSWORD_MIN_LENGTH || newPassword.length() > PASSWORD_MAX_LENGTH) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ADMIN_INVALID_PASSWORD",
                    "Mật khẩu phải từ 6 đến 100 ký tự")
                    .withFieldErrors(Map.of("password", "Password must be between 6 and 100 characters"));
        }

        User user = userRepository.findById(userId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "ADMIN_USER_NOT_FOUND",
                        "Không tìm thấy người dùng với ID: " + userId));

        PasswordEncoder encoder = passwordEncoder != null ? passwordEncoder : new BCryptPasswordEncoder();
        user.setPasswordHash(encoder.encode(newPassword));
        user = userRepository.save(user);

        if (refreshSessionService != null) {
            refreshSessionService.revokeAllForUser(userId);
        }

        // Ghi AuditLog theo BR-65; never include the password (raw or hashed) in details.
        auditLogService.recordAuditLog(
                "ADMIN_SET_USER_PASSWORD",
                "USER",
                userId,
                Map.of("email", user.getEmail() != null ? user.getEmail() : "UNKNOWN")
        );

        return AdminUserResponseDTO.fromEntity(user);
    }

    @Override
    @Transactional(readOnly = true)
    public AdminDashboardStatsDTO getDashboardStats() {
        accessPolicyService.requireSystemAdmin();
        log.debug("Tổng hợp số liệu thống kê Admin Dashboard bằng .count()");

        long totalUsers = userRepository.count();
        long totalWorkspaces = workspaceRepository.count();
        long totalProjects = projectRepository.count();
        long totalSnapshots = sourceSnapshotRepository.count();
        long totalJobs = jobRepository.count();
        long totalModelVersions = modelVersionRepository.count();
        long totalRuntimeSessions = runtimeSessionRepository.count();
        long totalSubmissions = submissionSnapshotRepository.count();

        long activeLecturers = 0;
        long activeStudents = 0;
        long pendingUsers = 0;
        long lockedUsers = 0;
        List<Object[]> userCounts = userRepository.countUsersGroupedByStatusAndRole();
        if (userCounts != null) {
            for (Object[] row : userCounts) {
                if (row == null || row.length < 3 || row[2] == null) continue;
                String st = row[0] == null ? "" : row[0].toString().toUpperCase(Locale.ROOT);
                String rc = row[1] == null ? "" : row[1].toString().toUpperCase(Locale.ROOT);
                long cnt = ((Number) row[2]).longValue();
                if ("ACTIVE".equals(st)) {
                    if ("LECTURER".equals(rc)) activeLecturers += cnt;
                    else if ("STUDENT".equals(rc)) activeStudents += cnt;
                } else if ("PENDING_VERIFICATION".equals(st)) {
                    pendingUsers += cnt;
                } else if ("LOCKED".equals(st) || "INACTIVE".equals(st)) {
                    lockedUsers += cnt;
                }
            }
        }
        long guidedLabs = assignmentRepository != null
                ? assignmentRepository.countByLabOrderIsNotNull()
                : 0L;

        long runningSessions = runtimeSessionRepository.countByExecutionStatusIn(List.of("READY_FOR_DISPATCH","ALLOCATED","RUNNING","CANCELLING"));
        long queuedSessions = runtimeSessionRepository.countByExecutionStatusIn(List.of("QUEUED"));
        String computedHealth = queuedSessions > 10 ? "degraded" : "available";
        return AdminDashboardStatsDTO.builder()
                .runningRuntimeSessions(runningSessions)
                .queuedRuntimeSessions(queuedSessions)
                .healthStatus(computedHealth)
                .liveHealthStatus(queuedSessions > 10 ? "DEGRADED" : "HEALTHY")
                .activeLecturers(activeLecturers)
                .activeStudents(activeStudents)
                .pendingVerificationUsers(pendingUsers)
                .lockedUsers(lockedUsers)
                .totalGuidedLabs(guidedLabs)
                .totalUsers(totalUsers)
                .totalWorkspaces(totalWorkspaces)
                .totalProjects(totalProjects)
                .totalSnapshots(totalSnapshots)
                .totalJobs(totalJobs)
                .totalModelVersions(totalModelVersions)
                .totalRuntimeSessions(totalRuntimeSessions)
                .totalSubmissions(totalSubmissions)
                .build();
    }

    @Override
    @Transactional(readOnly = true)
    public List<AuditLogResponseDTO> getRecentAuditLogs() {
        accessPolicyService.requireSystemAdmin();
        return auditLogService.getRecentAuditLogs();
    }
}
