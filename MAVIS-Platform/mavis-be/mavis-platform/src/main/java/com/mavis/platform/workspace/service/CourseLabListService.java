package com.mavis.platform.workspace.service;

import com.mavis.common.entity.CourseLabListEntry;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.AssignmentRepository;
import com.mavis.common.repository.CourseLabListEntryRepository;
import com.mavis.common.repository.WorkspaceRepository;
import com.mavis.common.security.AccessPolicyService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/** Draft Lab selection kept separate from Course Modules until the lecturer composes the course. */
@Service
@RequiredArgsConstructor
@Transactional(rollbackFor = Exception.class)
public class CourseLabListService {
    public record Entry(UUID assignmentId, String title, String labMode, OffsetDateTime updatedAt, int position) {}

    private final CourseLabListEntryRepository entries;
    private final AssignmentRepository assignments;
    private final WorkspaceRepository workspaces;
    private final AccessPolicyService access;

    @Transactional(readOnly = true)
    public List<Entry> list(UUID workspaceId) {
        access.requireWorkspaceLecturer(workspaceId);
        return entries.findByWorkspaceIdOrderByPositionAsc(workspaceId).stream()
                .map(this::view)
                .toList();
    }

    public Entry add(UUID workspaceId, UUID assignmentId) {
        access.requireWorkspaceLecturer(workspaceId);
        var existing = entries.findByWorkspaceIdAndAssignmentId(workspaceId, assignmentId);
        if (existing.isPresent()) return view(existing.get());
        var workspace = workspaces.findById(workspaceId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Workspace not found"));
        var assignment = assignments.findById(assignmentId)
                .filter(item -> item.getWorkspace().getId().equals(workspaceId))
                .orElseThrow(() -> new BusinessException(ErrorCode.BAD_REQUEST,
                        "Lab must belong to this workspace Library"));
        var entry = entries.save(CourseLabListEntry.builder()
                .workspace(workspace)
                .assignment(assignment)
                .position(entries.countByWorkspaceId(workspaceId) + 1)
                .build());
        return view(entry);
    }

    public void remove(UUID workspaceId, UUID assignmentId) {
        access.requireWorkspaceLecturer(workspaceId);
        if (entries.findByWorkspaceIdAndAssignmentId(workspaceId, assignmentId).isEmpty()) return;
        entries.deleteByWorkspaceIdAndAssignmentId(workspaceId, assignmentId);
        var remaining = entries.findByWorkspaceIdOrderByPositionAsc(workspaceId);
        for (int index = 0; index < remaining.size(); index++) {
            remaining.get(index).setPosition(index + 1);
        }
    }

    private Entry view(CourseLabListEntry entry) {
        var assignment = entry.getAssignment();
        return new Entry(assignment.getId(), assignment.getTitle(), assignment.getLabMode(),
                assignment.getUpdatedAt(), entry.getPosition());
    }
}
