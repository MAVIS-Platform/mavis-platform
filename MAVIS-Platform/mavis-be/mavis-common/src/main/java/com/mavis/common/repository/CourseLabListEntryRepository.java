package com.mavis.common.repository;

import com.mavis.common.entity.CourseLabListEntry;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface CourseLabListEntryRepository extends JpaRepository<CourseLabListEntry, UUID> {
    List<CourseLabListEntry> findByWorkspaceIdOrderByPositionAsc(UUID workspaceId);
    Optional<CourseLabListEntry> findByWorkspaceIdAndAssignmentId(UUID workspaceId, UUID assignmentId);
    int countByWorkspaceId(UUID workspaceId);
    void deleteByWorkspaceIdAndAssignmentId(UUID workspaceId, UUID assignmentId);
}
