package com.mavis.analyzer;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mavis.analyzer.aiexplain.config.ApiKeyProvider;
import com.mavis.analyzer.aiexplain.dto.AiExplainRequestDTO;
import com.mavis.analyzer.aiexplain.service.impl.AiExplanationServiceImpl;
import com.mavis.analyzer.detector.config.service.impl.SpringConfigDetectorServiceImpl;
import com.mavis.analyzer.detector.docker.service.impl.DockerDetectorServiceImpl;
import com.mavis.analyzer.diagram.service.impl.DiagramProjectionServiceImpl;
import com.mavis.analyzer.evaluation.service.impl.ArchitectureEvaluationServiceImpl;
import com.mavis.analyzer.graph.service.impl.GraphServiceImpl;
import com.mavis.analyzer.impact.WorkerImpactService;
import com.mavis.common.entity.*;
import com.mavis.common.repository.*;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.utils.MermaidDslGenerator;
import com.mavis.workerclient.ImpactWorkerClient;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class Wf02HardeningRegressionTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void mermaidSafeAliasStripsColonsAndContextEmitsC4Context() {
        UUID projectId = UUID.randomUUID();
        String alias = MermaidDslGenerator.toSafeAlias("system:" + projectId);
        assertThat(alias).doesNotContain(":").doesNotContain("-");

        ObjectNode layout = mapper.createObjectNode();
        layout.putArray("nodes").addObject().put("id", "system:" + projectId).put("name", "Billing").put("kind", "SYSTEM");
        layout.putArray("edges");
        var res = MermaidDslGenerator.generateFromLayoutJson("C4", "CONTEXT", layout);
        assertThat(res.getDsl()).startsWith("C4Context");
    }

    @Test
    void dockerDetectorSupportsComposeYml(@TempDir Path tempDir) throws Exception {
        Files.writeString(tempDir.resolve("compose.yml"), """
                services:
                  orders-api:
                    image: openjdk:21
                  ledger-db:
                    image: postgres:16
                """);
        var detector = new DockerDetectorServiceImpl();
        var containers = detector.detectContainers(tempDir.toString());
        assertThat(containers).extracting("serviceName").containsExactlyInAnyOrder("orders-api", "ledger-db");
    }

    @Test
    void springConfigDetectorUnwrapsSingleGithubArchiveWrapperDir(@TempDir Path tempDir) throws Exception {
        Path repoRoot = tempDir.resolve("acme-shop-1234abcd");
        Path svcA = repoRoot.resolve("billing-service/src/main/resources");
        Path svcB = repoRoot.resolve("shipping-service/src/main/resources");
        Files.createDirectories(svcA);
        Files.createDirectories(svcB);
        Files.writeString(svcA.resolve("application.yml"), "server:\n  port: 8081\n");
        Files.writeString(svcB.resolve("application.yml"), "server:\n  port: 8082\n");

        var configs = new SpringConfigDetectorServiceImpl().detectConfigs(tempDir.toString());
        assertThat(configs).extracting("serviceName").containsExactlyInAnyOrder("billing-service", "shipping-service");
    }

    @Test
    void aiExplainRequestDtoDeserializesLegacyQuestionAlias() throws Exception {
        String body = "{\"modelVersionId\":\"" + UUID.randomUUID() + "\",\"explanationScope\":\"ELEMENT\",\"question\":\"Why does this exist?\"}";
        AiExplainRequestDTO dto = mapper.readValue(body, AiExplainRequestDTO.class);
        assertThat(dto.getUserQuestion()).isEqualTo("Why does this exist?");
    }

    @Test
    void diagramProjectionRollsUpComponentEdgesToC2AndFiltersProposedContext() {
        DiagramVersionRepository diagramRepo = mock(DiagramVersionRepository.class);
        when(diagramRepo.saveAll(any())).thenAnswer(inv -> inv.getArgument(0));
        var svc = new DiagramProjectionServiceImpl(
                diagramRepo, mock(ModelVersionRepository.class), mock(ModelElementRepository.class),
                mock(ModelRelationshipRepository.class), mock(EvidenceRepository.class), mapper,
                mock(AccessPolicyService.class), mock(SubmissionSnapshotRepository.class));

        Workspace ws = Workspace.builder().id(UUID.randomUUID()).courseMode(false).build();
        Project project = Project.builder().id(UUID.randomUUID()).name("acme-app").workspace(ws).build();
        ModelVersion mv = ModelVersion.builder().id(UUID.randomUUID()).project(project).revision(1).build();

        ModelElement svcA = ModelElement.builder().id(UUID.randomUUID()).name("svc-a").elementType("SERVICE_CONTAINER").build();
        ModelElement svcB = ModelElement.builder().id(UUID.randomUUID()).name("svc-b").elementType("SERVICE_CONTAINER").build();
        ModelElement compA = ModelElement.builder().id(UUID.randomUUID()).name("CtrlA").elementType("COMPONENT").parentElement(svcA).build();
        ModelElement compB = ModelElement.builder().id(UUID.randomUUID()).name("CtrlB").elementType("COMPONENT").parentElement(svcB).build();
        ModelElement proposedActor = ModelElement.builder().id(UUID.randomUUID()).name("DraftActor").elementType("PERSON")
                .properties(mapper.createObjectNode().put("contextReviewState", "PROPOSED")).build();

        ModelRelationship rel = ModelRelationship.builder().id(UUID.randomUUID()).modelVersion(mv)
                .sourceElement(compA).targetElement(compB).relationType("SERVICE_HTTP_CALL").originLayer("STATIC").build();

        List<com.mavis.analyzer.diagram.dto.DiagramResponseDTO> saved = svc.generateDefaultDiagramsForModel(
                mv, List.of(svcA, svcB, compA, compB, proposedActor), List.of(rel));
        var c2 = saved.stream().filter(d -> "C4".equals(d.getNotation()) && "CONTAINER".equals(d.getLevel())).findFirst().orElseThrow();
        assertThat(c2.getLayoutJson().path("edges")).hasSize(1);
        assertThat(c2.getLayoutJson().path("edges").get(0).path("from").asText()).isEqualTo(svcA.getId().toString());
        assertThat(c2.getLayoutJson().path("edges").get(0).path("to").asText()).isEqualTo(svcB.getId().toString());
        assertThat(c2.getLayoutJson().path("nodes").toString()).doesNotContain("DraftActor");
    }

    @Test
    void evaluationServiceResolvesTwoHopParentContainerForRule01() {
        ModelVersionRepository mvRepo = mock(ModelVersionRepository.class);
        ModelElementRepository elRepo = mock(ModelElementRepository.class);
        ModelRelationshipRepository relRepo = mock(ModelRelationshipRepository.class);
        EvidenceRepository evRepo = mock(EvidenceRepository.class);
        EvaluationRunRepository runRepo = mock(EvaluationRunRepository.class);
        EvaluationFindingRepository findRepo = mock(EvaluationFindingRepository.class);
        AccessPolicyService access = mock(AccessPolicyService.class);

        UUID mvId = UUID.randomUUID();
        Project p = Project.builder().id(UUID.randomUUID()).name("p").build();
        ModelVersion mv = ModelVersion.builder().id(mvId).project(p).revision(1).build();
        ModelElement svcA = ModelElement.builder().id(UUID.randomUUID()).modelVersion(mv).name("svc-a").elementType("SERVICE_CONTAINER").build();
        ModelElement modA = ModelElement.builder().id(UUID.randomUUID()).modelVersion(mv).name("ModA").elementType("COMPONENT").parentElement(svcA).build();
        ModelElement clsA = ModelElement.builder().id(UUID.randomUUID()).modelVersion(mv).name("ClsA").elementType("CLASS_INTERFACE").parentElement(modA).build();
        ModelElement svcB = ModelElement.builder().id(UUID.randomUUID()).modelVersion(mv).name("svc-b").elementType("SERVICE_CONTAINER").build();

        ModelRelationship r1 = ModelRelationship.builder().id(UUID.randomUUID()).modelVersion(mv).sourceElement(clsA).targetElement(svcB).relationType("SERVICE_HTTP_CALL").originLayer("STATIC").build();
        ModelRelationship r2 = ModelRelationship.builder().id(UUID.randomUUID()).modelVersion(mv).sourceElement(svcB).targetElement(clsA).relationType("SERVICE_HTTP_CALL").originLayer("STATIC").build();

        when(mvRepo.findById(mvId)).thenReturn(Optional.of(mv));
        when(elRepo.findByModelVersionId(mvId)).thenReturn(List.of(svcA, modA, clsA, svcB));
        when(relRepo.findByModelVersionId(mvId)).thenReturn(List.of(r1, r2));
        when(evRepo.findByModelVersionId(mvId)).thenReturn(List.of());
        when(runRepo.save(any())).thenAnswer(inv -> { EvaluationRun r = inv.getArgument(0); r.setId(UUID.randomUUID()); return r; });
        when(findRepo.saveAll(any())).thenAnswer(inv -> inv.getArgument(0));

        var eval = new ArchitectureEvaluationServiceImpl(mvRepo, elRepo, relRepo, evRepo, runRepo, findRepo, mapper, access);
        var res = eval.evaluateModel(mvId, "3e-3");
        assertThat(res.getFindings()).anyMatch(f -> "RULE-01".equals(f.getRuleId()) && "VIOLATION".equals(f.getStatus()));
    }

    @Test
    void graphServiceUsesResolvedTargetServiceIdAndRealElementType() {
        UUID mvId = UUID.randomUUID();
        UUID compId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID dbId = UUID.randomUUID();
        WorkerImpactService worker = mock(WorkerImpactService.class);
        var result = new ImpactWorkerClient.Result(
                mvId.toString(), "rev1", ownerId.toString(),
                List.of(new ImpactWorkerClient.Path(dbId.toString(), "orders-db", 1, List.of(dbId.toString(), ownerId.toString()), List.of("e1"), List.of())),
                false, List.of(), List.of());
        when(worker.analyze(mvId, compId, null, 10, 1000)).thenReturn(
                new WorkerImpactService.View(
                        result,
                        Map.of(ownerId.toString(), "orders-service", dbId.toString(), "orders-db"),
                        Map.of(),
                        List.of(),
                        Map.of(ownerId.toString(), "SERVICE_CONTAINER", dbId.toString(), "DATABASE")));

        var graphService = new GraphServiceImpl(
                mock(ModelElementRepository.class), mock(ModelRelationshipRepository.class),
                mock(ModelVersionRepository.class), mock(EvidenceRepository.class),
                worker, mock(AccessPolicyService.class));
        var detailed = graphService.analyzeDetailedImpact(mvId, compId);
        assertThat(detailed.getTargetElementName()).isEqualTo("orders-service");
        assertThat(detailed.getImpactedElements().get(0).getElementType()).isEqualTo("DATABASE");
    }

    @Test
    void aiExplanationRespectsLocaleAndCustomQuestionCacheIsolation() {
        AiExplanationRepository repo = mock(AiExplanationRepository.class);
        ModelVersionRepository mvRepo = mock(ModelVersionRepository.class);
        ModelElementRepository elRepo = mock(ModelElementRepository.class);
        EvidenceRepository evRepo = mock(EvidenceRepository.class);
        AccessPolicyService access = mock(AccessPolicyService.class);

        UUID mvId = UUID.randomUUID();
        UUID elId = UUID.randomUUID();
        Project p = Project.builder().id(UUID.randomUUID()).name("shop").build();
        ModelVersion mv = ModelVersion.builder().id(mvId).project(p).revision(1).build();
        ModelElement el = ModelElement.builder().id(elId).modelVersion(mv).name("orders").elementType("SERVICE_CONTAINER").build();

        AiExplanation customQa = AiExplanation.builder().id(UUID.randomUUID()).modelVersion(mv).element(el)
                .explanationScope("ELEMENT").contextKey("lang:vi:q").explanationText("QA reply")
                .citedEvidenceIds(mapper.createArrayNode()).secretRedacted(true).createdAt(OffsetDateTime.now()).build();

        when(mvRepo.findById(mvId)).thenReturn(Optional.of(mv));
        when(elRepo.findById(elId)).thenReturn(Optional.of(el));
        when(repo.findFirstByModelVersionIdAndExplanationScopeAndElementIdOrderByCreatedAtDesc(mvId, "ELEMENT", elId))
                .thenReturn(Optional.of(customQa));
        when(evRepo.findByModelVersionId(mvId)).thenReturn(List.of());
        when(repo.save(any())).thenAnswer(inv -> { AiExplanation e = inv.getArgument(0); e.setId(UUID.randomUUID()); return e; });

        var svc = new AiExplanationServiceImpl(
                repo, mvRepo, elRepo, mock(ModelRelationshipRepository.class),
                mock(RuntimeSessionRepository.class), evRepo, mock(UserRepository.class),
                mock(ApiKeyProvider.class), mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(svc, "accessPolicyService", access);

        // Request in 'en' with no userQuestion must NOT reuse 'lang:vi:q' cache row
        var res = svc.generateOrGetExplanation(AiExplainRequestDTO.builder()
                .modelVersionId(mvId).explanationScope("ELEMENT").elementId(elId).locale("en").build());
        assertThat(res.getCached()).isFalse();
        assertThat(res.getExplanationText()).doesNotContain("QA reply");
    }
}
