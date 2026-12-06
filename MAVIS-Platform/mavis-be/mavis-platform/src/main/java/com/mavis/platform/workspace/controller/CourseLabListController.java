package com.mavis.platform.workspace.controller;

import com.mavis.common.dto.ApiResponse;
import com.mavis.platform.workspace.service.CourseLabListService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/course-lab-list")
@RequiredArgsConstructor
public class CourseLabListController {
    private final CourseLabListService labList;

    public record AddBody(UUID assignmentId) {}

    @GetMapping
    public ApiResponse<List<CourseLabListService.Entry>> list(@PathVariable UUID workspaceId) {
        return ApiResponse.success(labList.list(workspaceId));
    }

    @PostMapping
    public ApiResponse<CourseLabListService.Entry> add(
            @PathVariable UUID workspaceId, @RequestBody AddBody body) {
        if (body == null || body.assignmentId() == null) throw new IllegalArgumentException("assignmentId is required");
        return ApiResponse.success(labList.add(workspaceId, body.assignmentId()));
    }

    @DeleteMapping("/{assignmentId}")
    public ApiResponse<Void> remove(@PathVariable UUID workspaceId, @PathVariable UUID assignmentId) {
        labList.remove(workspaceId, assignmentId);
        return ApiResponse.success(null);
    }
}
