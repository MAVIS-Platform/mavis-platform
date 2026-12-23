package com.mavis.platform.admin.service;

import com.mavis.platform.admin.dto.AdminCreateUserRequest;
import com.mavis.platform.admin.dto.AdminDashboardStatsDTO;
import com.mavis.platform.admin.dto.AdminUserResponseDTO;
import com.mavis.platform.admin.dto.AuditLogResponseDTO;

import java.util.List;
import java.util.UUID;

public interface AdminPortalService {

    List<AdminUserResponseDTO> getAllUsers();

    default AdminUserResponseDTO createUser(AdminCreateUserRequest request) {
        throw new UnsupportedOperationException("Not implemented");
    }

    /**
     * Thay đổi trạng thái tài khoản người dùng ('ACTIVE', 'LOCKED') và ghi AuditLog (BR-65).
     *
     * @param userId ID người dùng
     * @param newStatus Trạng thái mới
     * @return AdminUserResponseDTO sau khi cập nhật
     */
    AdminUserResponseDTO changeUserStatus(UUID userId, String newStatus);

    /**
     * Thay đổi vai trò (Role) của người dùng và ghi AuditLog (BR-65).
     *
     * @param userId ID người dùng
     * @param newRoleCode Mã vai trò mới ('STUDENT', 'LECTURER', 'ADMIN')
     * @return AdminUserResponseDTO sau khi cập nhật
     */
    AdminUserResponseDTO changeUserRole(UUID userId, String newRoleCode);

    /**
     * Đặt lại mật khẩu người dùng bởi SYSTEM_ADMIN, ghi AuditLog (không ghi mật khẩu).
     *
     * @param userId ID người dùng
     * @param newPassword Mật khẩu mới, cùng chính sách với đăng ký (6-100 ký tự)
     * @return AdminUserResponseDTO sau khi cập nhật
     */
    AdminUserResponseDTO setUserPassword(UUID userId, String newPassword);

    /**
     * Lấy số liệu thống kê tổng quan hệ thống trên Admin Dashboard bằng các hàm .count() siêu nhẹ.
     *
     * @return AdminDashboardStatsDTO
     */
    AdminDashboardStatsDTO getDashboardStats();

    /**
     * Lấy danh sách các nhật ký kiểm toán gần đây.
     *
     * @return Danh sách AuditLogResponseDTO
     */
    List<AuditLogResponseDTO> getRecentAuditLogs();
}
