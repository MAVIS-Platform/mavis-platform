package com.mavis.analyzer.workerclient.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.mavis.analyzer.aiexplain.dto.AiC4ArchitectureEnrichmentDTO;
import com.mavis.analyzer.diagram.service.DiagramProjectionService;
import com.mavis.analyzer.graph.service.GraphBuilderService;
import com.mavis.analyzer.orchestrator.service.impl.AnalysisExecutionRegistry;
import com.mavis.analyzer.workerclient.service.DotnetWorkerClientService;
import com.mavis.common.entity.AnalysisAttempt;
import com.mavis.common.entity.Evidence;
import com.mavis.common.entity.Job;
import com.mavis.common.entity.ModelElement;
import com.mavis.common.entity.ModelRelationship;
import com.mavis.common.entity.ModelVersion;
import com.mavis.common.entity.Project;
import com.mavis.common.entity.SourceSnapshot;
import com.mavis.common.repository.AnalysisAttemptRepository;
import com.mavis.common.repository.EvidenceRepository;
import com.mavis.common.repository.JobRepository;
import com.mavis.common.repository.ModelElementRepository;
import com.mavis.common.repository.ModelRelationshipRepository;
import com.mavis.common.repository.ModelVersionRepository;
import com.mavis.common.repository.ProjectRepository;
import com.mavis.workerclient.WorkerContract;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class WorkerModelPublisherTest {
    @Mock private JobRepository jobs;
    @Mock private ProjectRepository projects;
    @Mock private ModelVersionRepository versions;
    @Mock private ModelElementRepository elements;
    @Mock private ModelRelationshipRepository relationships;
    @Mock private EvidenceRepository evidence;
    @Mock private GraphBuilderService graph;
    @Mock private WorkerCanonicalImporter importer;
    @Spy private ObjectMapper json = new ObjectMapper();
    @Mock private CrossLanguageServiceLinker linker;
    @Mock private DiagramProjectionService diagrams;
    @Mock private AnalysisAttemptRepository attempts;
    @Mock private AnalysisExecutionRegistry executions;
    @InjectMocks private WorkerModelPublisher publisher;

    @Test
    void failedJobPreservesPreviousLatestValidModelAndRecordsAttemptDiagnostic() {
        UUID jobId = UUID.randomUUID();
        UUID attemptId = UUID.randomUUID();
        UUID projectId = UUID.randomUUID();
        Project project = Project.builder().id(projectId).name("Guided Project").build();
        Job job = Job.builder()
                .id(jobId)
                .project(project)
                .sourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build())
                .status("RUNNING")
                .resultManifest(json.createObjectNode().put("attemptId", attemptId.toString()))
                .build();
        AnalysisAttempt attempt = AnalysisAttempt.builder()
                .id(attemptId)
                .job(job)
                .status("RUNNING")
                .build();

        when(jobs.findLockedById(jobId)).thenReturn(Optional.of(job));
        when(attempts.findById(attemptId)).thenReturn(Optional.of(attempt));

        publisher.fail(jobId, UUID.randomUUID(), "STALE_ATTEMPT_IGNORED");
        assertThat(job.getStatus()).isEqualTo("RUNNING");

        publisher.fail(jobId, attemptId, "ANALYSIS_OR_PUBLICATION_FAILED");

        assertThat(job.getStatus()).isEqualTo("FAILED");
        assertThat(job.getErrorDiagnostics()).isEqualTo("ANALYSIS_OR_PUBLICATION_FAILED");
        assertThat(job.getCompletedAt()).isNotNull();
        assertThat(attempt.getStatus()).isEqualTo("FAILED");
        assertThat(attempt.getDiagnosticCode()).isEqualTo("ANALYSIS_OR_PUBLICATION_FAILED");
        verify(versions, never()).invalidatePreviousVersions(any(), any());
        verify(versions, never()).save(any());
    }

    @Test
    @SuppressWarnings("unchecked")
    void aiEnrichmentConformsToDatabaseCheckConstraintsAndColumnLimits() throws Exception {
        UUID jobId = UUID.randomUUID();
        UUID attemptId = UUID.randomUUID();
        UUID projectId = UUID.randomUUID();
        Instant deadline = Instant.now().plusSeconds(120);
        Project project = Project.builder().id(projectId).name("mavis-hypermesh-enterprise").build();
        SourceSnapshot snapshot = SourceSnapshot.builder().id(UUID.randomUUID()).project(project).build();
        Job job = Job.builder()
                .id(jobId)
                .project(project)
                .sourceSnapshot(snapshot)
                .status("RUNNING")
                .resultManifest(json.createObjectNode()
                        .put("attemptId", attemptId.toString())
                        .put("deadlineUtc", deadline.toString()))
                .build();

        List<ModelElement> persistedElements = new ArrayList<>();
        List<ModelRelationship> persistedRels = new ArrayList<>();
        ModelElement gateway = ModelElement.builder()
                .id(UUID.randomUUID())
                .name("api-gateway")
                .elementType("SERVICE_CONTAINER")
                .languageStack("Java 21")
                .build();
        persistedElements.add(gateway);

        when(jobs.findLockedById(jobId)).thenReturn(Optional.of(job));
        when(projects.findLockedById(projectId)).thenReturn(Optional.of(project));
        when(versions.findMaxRevisionByProjectId(projectId)).thenReturn(0);
        when(versions.save(any(ModelVersion.class))).thenAnswer(inv -> {
            ModelVersion mv = inv.getArgument(0);
            if (mv.getId() == null) mv.setId(UUID.randomUUID());
            return mv;
        });
        when(elements.findByModelVersionId(any())).thenAnswer(inv -> List.copyOf(persistedElements));
        when(relationships.findByModelVersionId(any())).thenAnswer(inv -> List.copyOf(persistedRels));
        when(elements.save(any(ModelElement.class))).thenAnswer(inv -> {
            ModelElement el = inv.getArgument(0);
            if (el.getId() == null) el.setId(UUID.randomUUID());
            persistedElements.removeIf(existing -> existing.getId().equals(el.getId()));
            persistedElements.add(el);
            return el;
        });
        when(relationships.save(any(ModelRelationship.class))).thenAnswer(inv -> {
            ModelRelationship rel = inv.getArgument(0);
            if (rel.getId() == null) rel.setId(UUID.randomUUID());
            persistedRels.add(rel);
            return rel;
        });
        when(attempts.findById(attemptId)).thenReturn(Optional.empty());

        String longJavaPath = "order-service/src/main/java/com/mavis/hypermesh/enterprise/order/application/controller/OrderCheckoutSagaOrchestrationController.java";
        var ai = new AiC4ArchitectureEnrichmentDTO(
                "HyperMesh",
                "Enterprise commerce",
                List.of(
                        new AiC4ArchitectureEnrichmentDTO.C1ActorItem(
                                "Storefront Customer", "PERSON", "Places orders", "api-gateway", "HTTPS_REQUEST", longJavaPath),
                        new AiC4ArchitectureEnrichmentDTO.C1ActorItem(
                                " ", "PERSON", "Blank actor ignored", "api-gateway", "HTTPS_REQUEST", longJavaPath)),
                List.of(new AiC4ArchitectureEnrichmentDTO.ContainerItem(
                        "order-service", "SERVICE_CONTAINER", "Java 21 / Spring Boot 3.4 / Spring Web / Spring Data JPA / OpenTelemetry", "Processes orders", longJavaPath)),
                List.of(
                        new AiC4ArchitectureEnrichmentDTO.ComponentItem(
                                "OrderCheckoutController", "order-service", "CONTROLLER_COMPONENT", "REST entrypoint", longJavaPath),
                        new AiC4ArchitectureEnrichmentDTO.ComponentItem(
                                "OrphanComponent", null, "COMPONENT", "Ignored missing parent", longJavaPath)),
                List.of(
                        new AiC4ArchitectureEnrichmentDTO.RelationshipItem(
                                "api-gateway", "order-service", "GRPC_STREAM", "gRPC", "docker-compose.yml"),
                        new AiC4ArchitectureEnrichmentDTO.RelationshipItem(
                                "order-service", null, "KAFKA_EVENT", "Kafka", "Dockerfile"))
        );

        var execution = new DotnetWorkerClientService.Execution(
                null,
                new WorkerContract.Outcome(WorkerContract.Status.NOT_APPLICABLE, "NO_CSHARP", null)
        );

        UUID modelId = publisher.publish(jobId, attemptId, deadline, "/tmp/src", List.of(), List.of(), true, execution, ai);
        assertThat(modelId).isNotNull();

        Set<String> validRelTypes = Set.of(
                "SERVICE_HTTP_CALL", "CODE_DEPENDENCY", "DATABASE_ACCESS", "RUNTIME_OBSERVED",
                "DECLARED_COMPOSE", "MESSAGE_PUBLISH", "MESSAGE_SUBSCRIBE", "DECLARED_LINK",
                "CONFIGURATION_DEPENDENCY", "SERVICE_DISCOVERY", "TRACING_EXPORT", "GATEWAY_ROUTE",
                "CONFIGURED_ENDPOINT"
        );
        Set<String> validSourceTypes = Set.of("STATIC_CODE", "CONFIG_FILE", "DOCKER_COMPOSE", "RUNTIME_TRACE");

        assertThat(persistedElements).allSatisfy(el -> {
            assertThat(el.getName().length()).isLessThanOrEqualTo(255);
            if (el.getScope() != null) assertThat(el.getScope().length()).isLessThanOrEqualTo(100);
            if (el.getLanguageStack() != null) assertThat(el.getLanguageStack().length()).isLessThanOrEqualTo(50);
        });
        assertThat(persistedRels)
                .hasSize(2)
                .allSatisfy(rel -> assertThat(validRelTypes).contains(rel.getRelationType()));

        ArgumentCaptor<List<Evidence>> evCaptor = ArgumentCaptor.forClass(List.class);
        verify(evidence).saveAll(evCaptor.capture());
        assertThat(evCaptor.getValue())
                .isNotEmpty()
                .allSatisfy(ev -> {
                    assertThat(validSourceTypes).contains(ev.getSourceType());
                    assertThat(ev.getLocator().length()).isLessThanOrEqualTo(500);
                });
    }
}
