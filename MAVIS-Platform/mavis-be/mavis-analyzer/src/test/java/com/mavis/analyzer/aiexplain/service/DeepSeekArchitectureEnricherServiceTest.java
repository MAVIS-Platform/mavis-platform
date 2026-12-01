package com.mavis.analyzer.aiexplain.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.mavis.analyzer.aiexplain.dto.AiC4ArchitectureEnrichmentDTO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class DeepSeekArchitectureEnricherServiceTest {

    @Test
    @DisplayName("Should load embedded c4-architecture-skill.md with C1-C3 and dependency rules")
    void shouldLoadEmbeddedC4ArchitectureSkill() throws Exception {
        var service = new DeepSeekArchitectureEnricherService(new ObjectMapper());
        String skill = service.loadSkillPrompt();

        assertThat(skill)
                .contains("C1")
                .contains("C2")
                .contains("C3")
                .contains("SERVICE_HTTP_CALL")
                .contains("DATABASE_ACCESS");
    }

    @Test
    @DisplayName("Should return Optional.empty() safely when no API key is configured")
    void shouldFallbackSafelyWithoutApiKey(@TempDir Path tempDir) throws Exception {
        Files.writeString(tempDir.resolve("docker-compose.yml"), "services:\n  api-gateway:\n    image: app:1\n");
        var service = new DeepSeekArchitectureEnricherService(new ObjectMapper());

        Optional<AiC4ArchitectureEnrichmentDTO> result =
                service.analyzeRepository(tempDir.toString(), List.of("api-gateway"));

        assertThat(result).isEmpty();
    }

    @Test
    @DisplayName("Should strip hallucinated evidencePaths and keep only paths present in repository")
    void shouldFilterOutHallucinatedEvidencePaths() {
        var service = new DeepSeekArchitectureEnricherService(new ObjectMapper());
        var raw = new AiC4ArchitectureEnrichmentDTO(
                "Enterprise Demo",
                "Microservices system",
                List.of(
                        new AiC4ArchitectureEnrichmentDTO.C1ActorItem("Customer", "PERSON", "Uses app", "api-gateway", "HTTPS_REQUEST", "api-gateway/src/Main.java"),
                        new AiC4ArchitectureEnrichmentDTO.C1ActorItem("GhostActor", "PERSON", "Fake", "api-gateway", "HTTPS_REQUEST", "nonexistent/Fake.java")
                ),
                List.of(
                        new AiC4ArchitectureEnrichmentDTO.ContainerItem("api-gateway", "SERVICE_CONTAINER", "Java 21", "Routes requests", "docker-compose.yml"),
                        new AiC4ArchitectureEnrichmentDTO.ContainerItem("fake-db", "DATABASE", "MySQL", "Hallucinated", "missing/db.yml")
                ),
                List.of(
                        new AiC4ArchitectureEnrichmentDTO.ComponentItem("GatewayController", "api-gateway", "CONTROLLER_COMPONENT", "HTTP entrypoint", "api-gateway/src/Main.java"),
                        new AiC4ArchitectureEnrichmentDTO.ComponentItem("PhantomService", "api-gateway", "SERVICE_COMPONENT", "Fake", "api-gateway/src/Phantom.java")
                ),
                List.of(
                        new AiC4ArchitectureEnrichmentDTO.RelationshipItem("api-gateway", "order-service", "GATEWAY_ROUTE", "HTTP", "docker-compose.yml"),
                        new AiC4ArchitectureEnrichmentDTO.RelationshipItem("api-gateway", "fake-db", "DATABASE_ACCESS", "SQL", "hallucinated/path.java")
                )
        );

        AiC4ArchitectureEnrichmentDTO validated = service.validateAgainstRepo(
                raw,
                Set.of("docker-compose.yml", "api-gateway/src/Main.java")
        );

        assertThat(validated.c1Actors()).extracting(AiC4ArchitectureEnrichmentDTO.C1ActorItem::name)
                .containsExactly("Customer");
        assertThat(validated.containers()).extracting(AiC4ArchitectureEnrichmentDTO.ContainerItem::name)
                .containsExactly("api-gateway");
        assertThat(validated.components()).extracting(AiC4ArchitectureEnrichmentDTO.ComponentItem::name)
                .containsExactly("GatewayController");
        assertThat(validated.relationships()).extracting(AiC4ArchitectureEnrichmentDTO.RelationshipItem::target)
                .containsExactly("order-service");
    }

    @Test
    @DisplayName("Should resolve API key from shared ApiKeyProvider first when available")
    void shouldResolveApiKeyFromSharedApiKeyProviderFirst() {
        var provider = org.mockito.Mockito.mock(com.mavis.analyzer.aiexplain.config.ApiKeyProvider.class);
        org.mockito.Mockito.when(provider.resolveApiKey()).thenReturn(Optional.of("sk-1234567890abcdef1234567890abcdef"));
        var service = new DeepSeekArchitectureEnricherService(new ObjectMapper());
        org.springframework.test.util.ReflectionTestUtils.setField(service, "apiKeyProvider", provider);

        assertThat(service.resolveDeepSeekApiKey()).isEqualTo("sk-1234567890abcdef1234567890abcdef");
    }
}
