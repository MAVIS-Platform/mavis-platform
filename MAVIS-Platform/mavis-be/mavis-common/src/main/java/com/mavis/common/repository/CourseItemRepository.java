package com.mavis.common.repository;

import com.mavis.common.entity.CourseItem;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface CourseItemRepository extends JpaRepository<CourseItem, UUID> {
    List<CourseItem> findByModuleIdOrderByPositionAsc(UUID moduleId);
    List<CourseItem> findByModuleIdInOrderByPositionAsc(Collection<UUID> moduleIds);
    boolean existsByModuleIdAndPosition(UUID moduleId, int position);
}
