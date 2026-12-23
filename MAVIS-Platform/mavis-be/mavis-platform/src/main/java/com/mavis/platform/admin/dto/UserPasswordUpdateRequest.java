package com.mavis.platform.admin.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.*;

@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
@Schema(description = "Yêu cầu đặt lại mật khẩu người dùng bởi SYSTEM_ADMIN")
public class UserPasswordUpdateRequest {

    // Same policy as registration (RegisterRequest / ResetPasswordRequest): 6-100 chars, no extra complexity rules.
    @NotBlank(message = "Mật khẩu không được để trống")
    @Size(min = 6, max = 100, message = "Password must be between 6 and 100 characters")
    @Schema(description = "Mật khẩu mới (6-100 ký tự, cùng chính sách với đăng ký)")
    private String password;
}
