package com.mavis.platform.workspace.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class BatchAddMembersRequest {

    @NotEmpty(message = "Danh sách email không được để trống")
    @Size(max = 200, message = "Cannot add more than 200 emails in one batch")
    private List<String> emails;
}
