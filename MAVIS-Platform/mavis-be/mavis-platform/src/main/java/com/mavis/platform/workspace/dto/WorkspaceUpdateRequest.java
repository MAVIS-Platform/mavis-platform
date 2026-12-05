package com.mavis.platform.workspace.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class WorkspaceUpdateRequest {

    @NotBlank(message = "Tên lớp học không được để trống")
    @Size(max = 255, message = "Tên lớp học không được vượt quá 255 ký tự")
    private String name;

    private String description;

    @Pattern(regexp = "^(ACTIVE|INACTIVE|ARCHIVED)?$", message = "Trạng thái chỉ có thể là ACTIVE, INACTIVE hoặc ARCHIVED")
    private String status;

    @Size(max = 500, message = "Lý do tạm ngưng không được vượt quá 500 ký tự")
    private String coursePauseReason;

    private java.time.OffsetDateTime courseResumeAt;

    @Size(max = 5000, message = "Ghi chú tạm ngưng không được vượt quá 5000 ký tự")
    private String coursePauseNote;
}
