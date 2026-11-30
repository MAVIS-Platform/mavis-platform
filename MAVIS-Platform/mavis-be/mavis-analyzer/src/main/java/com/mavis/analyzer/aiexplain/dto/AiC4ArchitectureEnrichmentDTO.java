package com.mavis.analyzer.aiexplain.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record AiC4ArchitectureEnrichmentDTO(
        String systemName,
        String systemDescription,
        List<C1ActorItem> c1Actors,
        List<ContainerItem> containers,
        List<ComponentItem> components,
        List<RelationshipItem> relationships
) {
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record C1ActorItem(
            String name,
            String elementType,
            String responsibility,
            String targetContainer,
            String relationType,
            String evidencePath
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ContainerItem(
            String name,
            String elementType,
            String languageStack,
            String responsibility,
            String evidencePath
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ComponentItem(
            String name,
            String parentContainer,
            String elementType,
            String responsibility,
            String evidencePath
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record RelationshipItem(
            String source,
            String target,
            String relationType,
            String protocol,
            String evidencePath
    ) {}
}
