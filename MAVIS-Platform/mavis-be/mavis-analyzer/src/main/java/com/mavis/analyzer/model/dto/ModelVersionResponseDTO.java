package com.mavis.analyzer.model.dto;

import com.mavis.common.entity.ModelElement;
import com.mavis.common.entity.ModelVersion;
import com.mavis.common.utils.SystemNameResolver;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ModelVersionResponseDTO {
    private UUID id;
    private UUID projectId;
    private String projectName;
    private String repositoryUrl;
    private String systemName;
    private UUID sourceSnapshotId;
    private UUID runtimeSessionId;
    private Integer revision;
    private String schemaVersion;
    private String origin;
    private Boolean isLatestValid;
    private UUID createdById;
    private OffsetDateTime createdAt;

    public static ModelVersionResponseDTO fromEntity(ModelVersion entity) {
        return fromEntity(entity, List.of());
    }

    public static ModelVersionResponseDTO fromEntity(ModelVersion entity, List<ModelElement> elements) {
        if (entity == null) {
            return null;
        }
        return ModelVersionResponseDTO.builder()
                .id(entity.getId())
                .projectId(entity.getProject() != null ? entity.getProject().getId() : null)
                .projectName(entity.getProject() != null ? entity.getProject().getName() : null)
                .repositoryUrl(entity.getProject() != null ? entity.getProject().getRepositoryUrl() : null)
                .systemName(SystemNameResolver.resolve(entity, elements))
                .sourceSnapshotId(entity.getSourceSnapshot() != null ? entity.getSourceSnapshot().getId() : null)
                .runtimeSessionId(entity.getRuntimeSession() != null ? entity.getRuntimeSession().getId() : null)
                .revision(entity.getRevision())
                .schemaVersion(entity.getSchemaVersion())
                .origin(entity.getOrigin())
                .isLatestValid(entity.getIsLatestValid())
                .createdById(entity.getCreatedBy() != null ? entity.getCreatedBy().getId() : null)
                .createdAt(entity.getCreatedAt())
                .build();
    }
}
