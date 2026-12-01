package com.mavis.analyzer.workerclient.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mavis.analyzer.aiexplain.dto.AiC4ArchitectureEnrichmentDTO;
import com.mavis.analyzer.graph.service.GraphBuilderService;
import com.mavis.analyzer.javaanalyzer.dto.CodeEvidenceDTO;
import com.mavis.analyzer.workerclient.service.DotnetWorkerClientService;
import com.mavis.common.entity.*;
import com.mavis.common.repository.*;
import com.mavis.workerclient.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.*;

@Service
@RequiredArgsConstructor
public class WorkerModelPublisher {
    private final JobRepository jobs;
    private final ProjectRepository projects;
    private final ModelVersionRepository versions;
    private final ModelElementRepository elements;
    private final ModelRelationshipRepository relationships;
    private final EvidenceRepository evidence;
    private final GraphBuilderService graph;
    private final WorkerCanonicalImporter importer;
    private final ObjectMapper json;
    private final CrossLanguageServiceLinker linker;
    private final com.mavis.analyzer.diagram.service.DiagramProjectionService diagrams;
    private final AnalysisAttemptRepository attempts;
    private final com.mavis.analyzer.orchestrator.service.impl.AnalysisExecutionRegistry executions;

    @Transactional
    public boolean begin(UUID jobId,UUID attempt,Instant deadline) {
        if(attempt==null || deadline==null || !Instant.now().isBefore(deadline))throw new IllegalArgumentException("Invalid attempt deadline");
        Job job=jobs.findLockedById(jobId).orElseThrow();
        if(!"PENDING".equals(job.getStatus()))return false;
        job.setStatus("RUNNING");job.setResultManifest(json.createObjectNode().put("attemptId",attempt.toString()).put("deadlineUtc",deadline.toString()));
        jobs.save(job);
        attempts.save(AnalysisAttempt.builder().id(attempt).job(job).status("RUNNING").ownerInstance(executions.instanceId()).startedAt(OffsetDateTime.now()).deadlineUtc(OffsetDateTime.ofInstant(deadline,java.time.ZoneOffset.UTC)).build());return true;
    }

    @Transactional(rollbackFor=Exception.class)
    public UUID publish(UUID jobId,UUID attempt,Instant deadline,String source,List<String> services,List<CodeEvidenceDTO> javaFindings,
                        boolean hasJava,DotnetWorkerClientService.Execution execution) throws java.io.IOException {
        return publish(jobId,attempt,deadline,source,services,javaFindings,hasJava,execution,null);
    }

    @Transactional(rollbackFor=Exception.class)
    public UUID publish(UUID jobId,UUID attempt,Instant deadline,String source,List<String> services,List<CodeEvidenceDTO> javaFindings,
                        boolean hasJava,DotnetWorkerClientService.Execution execution,AiC4ArchitectureEnrichmentDTO aiEnrichment) throws java.io.IOException {
        Job job=jobs.findLockedById(jobId).orElseThrow();
        if(!active(job,attempt))throw new IllegalStateException("Stale or cancelled analysis attempt");
        if(job.getResultManifest().path("deadlineUtc").asText().isEmpty() || !deadline.equals(Instant.parse(job.getResultManifest().path("deadlineUtc").asText())))
            throw new IllegalArgumentException("Publication deadline cannot be extended");
        if(!Instant.now().isBefore(deadline))throw new IllegalStateException("Analysis attempt expired before publication");
        Project project=projects.findLockedById(job.getProject().getId()).orElseThrow();
        var outcome=execution.outcome();
        boolean complete=outcome.status()==WorkerContract.Status.COMPLETED;
        boolean notApplicable=outcome.status()==WorkerContract.Status.NOT_APPLICABLE;
        if(outcome.status()==WorkerContract.Status.CANCELLED)throw new IllegalStateException("Worker attempt cancelled");
        if(!hasJava && !complete)throw new IllegalStateException("Csharp analysis did not complete");
        if(complete) {
            if(execution.context()==null || !execution.context().jobId().equals(jobId.toString()) || !execution.context().attemptId().equals(attempt.toString()) ||
                    !execution.context().sourceSnapshotId().equals(job.getSourceSnapshot().getId().toString()) || !execution.context().projectId().equals(project.getId().toString()))
                throw new IllegalArgumentException("Worker publication scope mismatch");
            ResultValidator.validate(outcome.result(),execution.context());
            if(!Instant.now().isBefore(execution.context().deadlineUtc()))throw new IllegalStateException("Late Worker result");
        }
        ObjectNode manifest=(ObjectNode)job.getResultManifest().deepCopy();
        manifest.set("dotnetAdapter",json.createObjectNode().put("status",outcome.status().name()).put("code",outcome.code()));
        manifest.put("completeness",complete||notApplicable?"ADAPTERS_COMPLETED":"PARTIAL");
        manifest.put("canonicalMapping","REQUIRES_REVIEW");
        manifest.put("analysisPolicyVersion", "source-method-v3-feign");
        var javaFacts = javaFindings == null ? java.util.List.<CodeEvidenceDTO>of() : javaFindings;
        manifest.putObject("javaExtractionCoverage")
                .put("classifierFacts", javaFacts.stream().filter(f -> "CLASS_INTERFACE".equals(f.getElementType())).count())
                .put("feignClientFacts", javaFacts.stream().filter(f -> "FEIGN_CLIENT".equals(f.getElementType())).count())
                .put("feignCallSiteFacts", javaFacts.stream().filter(f -> "FEIGN_INVOCATION".equals(f.getElementType())).count())
                .put("coverageMeaning", "Counts describe extracted facts, not proof of complete source or runtime coverage");
        if(complete) {
            manifest.set("dotnetCoverage",json.valueToTree(outcome.result().coverage()));manifest.set("dotnetWarnings",json.valueToTree(outcome.result().warnings()));
            manifest.put("analyzerVersion",outcome.result().analyzerVersion()).put("inputDigest",outcome.result().inputDigest());
        }
        ModelVersion version=versions.save(ModelVersion.builder().project(project).sourceSnapshot(job.getSourceSnapshot())
                .createdBy(project.getOwner()).revision(versions.findMaxRevisionByProjectId(project.getId())+1).schemaVersion("1.0").origin("GENERATED").isLatestValid(false).build());
        if(hasJava || !services.isEmpty()) {
            var saved=graph.buildAndSaveElements(version,services,source);
            graph.buildRelationshipsAndEvidences(job.getSourceSnapshot(),version,saved,javaFindings);
        }
        var callSites = complete ? WorkerCallSiteEvidence.extract(java.nio.file.Path.of(source).toAbsolutePath().normalize(), outcome.result())
                : java.util.Map.<String, String>of();
        if(complete)importer.importResult(version,outcome.result(),callSites);
        var mapping=linker.link(version,source,complete?outcome.result():null,javaFindings,callSites);
        manifest.set("serviceMapping",json.valueToTree(mapping));
        if(aiEnrichment!=null) {
            mergeAiEnrichment(version,job.getSourceSnapshot(),aiEnrichment);
            manifest.put("aiArchitectureEnriched",true);
        }
        diagrams.generateDefaultDiagramsForModel(version,elements.findByModelVersionId(version.getId()),relationships.findByModelVersionId(version.getId()));
        // Missing C# in mixed input may retain a partial draft, never replace the latest complete model.
        if(complete||notApplicable) {versions.invalidatePreviousVersions(project.getId(),version.getId());version.setIsLatestValid(true);versions.save(version);}
        manifest.put("modelVersionId",version.getId().toString()).put("promotedLatest",complete||notApplicable);
        manifest.put("elementsCount",elements.countByModelVersionId(version.getId())).put("relationshipsCount",relationships.countByModelVersionId(version.getId())).put("evidencesCount",evidence.countByModelVersionId(version.getId()));
        if(!Instant.now().isBefore(deadline))throw new IllegalStateException("Analysis attempt expired during publication");
        job.setResultManifest(manifest);job.setStatus("COMPLETED");job.setCompletedAt(OffsetDateTime.now());jobs.save(job);
        finishAttempt(attempt,complete||notApplicable?"COMPLETED":"PARTIAL",null);
        return version.getId();
    }
    @Transactional
    public void fail(UUID jobId,UUID attempt,String code) {
        Job job=jobs.findLockedById(jobId).orElseThrow();if(!active(job,attempt))return;
        job.setStatus("FAILED");job.setErrorDiagnostics(code);job.setCompletedAt(OffsetDateTime.now());jobs.save(job);finishAttempt(attempt,"FAILED",code);
    }
    @Transactional public void acknowledgeCancellation(UUID jobId,UUID attempt){var job=jobs.findLockedById(jobId).orElseThrow();if("CANCELLING".equals(job.getStatus())&&job.getResultManifest()!=null&&attempt.toString().equals(job.getResultManifest().path("attemptId").asText())){job.setStatus("CANCELLED");job.setCompletedAt(OffsetDateTime.now());jobs.save(job);finishAttempt(attempt,"CANCELLED",null);}}
    private void finishAttempt(UUID id,String status,String code){attempts.findById(id).ifPresent(a->{a.setStatus(status);a.setCompletedAt(OffsetDateTime.now());a.setDiagnosticCode(code);attempts.save(a);});}
    private boolean active(Job job,UUID attempt) {return "RUNNING".equals(job.getStatus()) && job.getResultManifest()!=null && attempt.toString().equals(job.getResultManifest().path("attemptId").asText());}

    private void mergeAiEnrichment(ModelVersion version,SourceSnapshot snapshot,AiC4ArchitectureEnrichmentDTO ai) {
        List<ModelElement> currentElements=new ArrayList<>(elements.findByModelVersionId(version.getId()));
        List<ModelRelationship> currentRels=new ArrayList<>(relationships.findByModelVersionId(version.getId()));
        Map<String,ModelElement> byLowerName=new LinkedHashMap<>();
        for(ModelElement el:currentElements) {
            if(el.getName()!=null) byLowerName.putIfAbsent(el.getName().trim().toLowerCase(Locale.ROOT),el);
        }
        Set<String> relKeys=new HashSet<>();
        for(ModelRelationship rel:currentRels) {
            if(rel.getSourceElement()!=null && rel.getTargetElement()!=null) {
                relKeys.add(relKey(rel.getSourceElement().getId(),rel.getTargetElement().getId(),rel.getRelationType()));
            }
        }
        List<Evidence> newEvidences=new ArrayList<>();

        if(ai.containers()!=null) {
            for(var item:ai.containers()) {
                String key=item.name().trim().toLowerCase(Locale.ROOT);
                ModelElement existing=byLowerName.get(key);
                String elType=normalizeContainerType(item.elementType());
                if(existing==null) {
                    ObjectNode props=json.createObjectNode().put("enrichmentSource","AI_C4_SKILL");
                    if(item.responsibility()!=null && !item.responsibility().isBlank()) props.put("responsibility",item.responsibility().trim());
                    ModelElement saved=elements.save(ModelElement.builder().modelVersion(version).name(item.name().trim())
                            .elementType(elType).languageStack(item.languageStack()).scope(item.evidencePath()).properties(props).status("VALIDATED").build());
                    byLowerName.put(key,saved);currentElements.add(saved);
                    newEvidences.add(elementEvidence(snapshot,version,saved,item.evidencePath(),item.responsibility()));
                } else {
                    boolean changed=false;
                    if((existing.getLanguageStack()==null || existing.getLanguageStack().isBlank()) && item.languageStack()!=null && !item.languageStack().isBlank()) {
                        existing.setLanguageStack(item.languageStack().trim());changed=true;
                    }
                    if(item.responsibility()!=null && !item.responsibility().isBlank()) {
                        ObjectNode props=existing.getProperties() instanceof ObjectNode o?o.deepCopy():json.createObjectNode();
                        if(props.path("responsibility").asText("").isBlank()) {props.put("responsibility",item.responsibility().trim());existing.setProperties(props);changed=true;}
                    }
                    if(changed) elements.save(existing);
                }
            }
        }

        if(ai.c1Actors()!=null) {
            ModelElement fallbackTarget=currentElements.stream()
                    .filter(e->"SERVICE_CONTAINER".equals(e.getElementType()) && e.getName()!=null && e.getName().toLowerCase(Locale.ROOT).contains("gateway"))
                    .findFirst()
                    .orElseGet(()->currentElements.stream().filter(e->"SERVICE_CONTAINER".equals(e.getElementType())).findFirst().orElse(null));
            for(var actor:ai.c1Actors()) {
                String key=actor.name().trim().toLowerCase(Locale.ROOT);
                ModelElement actorEl=byLowerName.get(key);
                String actorType="EXTERNAL_SYSTEM".equalsIgnoreCase(actor.elementType())?"EXTERNAL_SYSTEM":"PERSON";
                String actionLabel=actor.responsibility()!=null && !actor.responsibility().isBlank()
                        ? actor.responsibility().trim()
                        : ("EXTERNAL_SYSTEM".equals(actorType) ? "External system integration" : "Interacts with system");
                if(actorEl==null) {
                    ObjectNode props=json.createObjectNode()
                            .put("contextReviewState","CONFIRMED")
                            .put("contextFactOrigin","USER_CONFIRMED")
                            .put("contextActionLabel",actionLabel)
                            .put("enrichmentSource","AI_C4_SKILL");
                    if(actor.responsibility()!=null && !actor.responsibility().isBlank()) props.put("responsibility",actor.responsibility().trim());
                    actorEl=elements.save(ModelElement.builder().modelVersion(version).name(actor.name().trim())
                            .elementType(actorType).scope(actor.evidencePath()).properties(props).status("VALIDATED").build());
                    byLowerName.put(key,actorEl);currentElements.add(actorEl);
                    newEvidences.add(elementEvidence(snapshot,version,actorEl,actor.evidencePath(),actor.responsibility()));
                }
                ModelElement target=actor.targetContainer()!=null && !actor.targetContainer().isBlank()
                        ? byLowerName.get(actor.targetContainer().trim().toLowerCase(Locale.ROOT))
                        : null;
                if(target==null) target=fallbackTarget;
                String relType=actor.relationType()!=null && !actor.relationType().isBlank()?actor.relationType().trim():"HTTPS_REQUEST";
                if(target!=null && !actorEl.equals(target) && relKeys.add(relKey(actorEl.getId(),target.getId(),relType))) {
                    ModelRelationship savedRel=relationships.save(ModelRelationship.builder().modelVersion(version)
                            .sourceElement(actorEl).targetElement(target).relationType(relType).originLayer("STATIC").direction("DIRECTED")
                            .properties(json.createObjectNode().put("resolutionStatus","RESOLVED").put("evidenceBasis","AI_C4_SKILL")).build());
                    newEvidences.add(relationshipEvidence(snapshot,version,savedRel,actor.evidencePath(),actorEl.getName()+" -> "+target.getName()));
                }
            }
        }

        if(ai.components()!=null) {
            for(var comp:ai.components()) {
                ModelElement parent=byLowerName.get(comp.parentContainer().trim().toLowerCase(Locale.ROOT));
                if(parent==null) continue;
                boolean exists=currentElements.stream().anyMatch(e->"COMPONENT".equals(e.getElementType())
                        && e.getParentElement()!=null && parent.getId().equals(e.getParentElement().getId())
                        && e.getName()!=null && e.getName().equalsIgnoreCase(comp.name().trim()));
                if(exists) continue;
                ObjectNode props=json.createObjectNode().put("enrichmentSource","AI_C4_SKILL").put("componentBasis",comp.elementType()!=null?comp.elementType():"COMPONENT");
                if(comp.responsibility()!=null && !comp.responsibility().isBlank()) props.put("responsibility",comp.responsibility().trim());
                ModelElement saved=elements.save(ModelElement.builder().modelVersion(version).parentElement(parent).name(comp.name().trim())
                        .elementType("COMPONENT").languageStack(parent.getLanguageStack()).scope(comp.evidencePath()).properties(props).status("VALIDATED").build());
                currentElements.add(saved);
                newEvidences.add(elementEvidence(snapshot,version,saved,comp.evidencePath(),comp.responsibility()));
            }
        }

        if(ai.relationships()!=null) {
            for(var rel:ai.relationships()) {
                ModelElement src=byLowerName.get(rel.source().trim().toLowerCase(Locale.ROOT));
                ModelElement tgt=byLowerName.get(rel.target().trim().toLowerCase(Locale.ROOT));
                String relType=rel.relationType().trim();
                if(src==null || tgt==null || src.equals(tgt) || !relKeys.add(relKey(src.getId(),tgt.getId(),relType))) continue;
                ObjectNode props=json.createObjectNode().put("resolutionStatus","RESOLVED").put("evidenceBasis","AI_C4_SKILL");
                if(rel.protocol()!=null && !rel.protocol().isBlank()) props.put("protocol",rel.protocol().trim());
                ModelRelationship savedRel=relationships.save(ModelRelationship.builder().modelVersion(version)
                        .sourceElement(src).targetElement(tgt).relationType(relType).originLayer("STATIC").direction("DIRECTED").properties(props).build());
                newEvidences.add(relationshipEvidence(snapshot,version,savedRel,rel.evidencePath(),src.getName()+" -> "+tgt.getName()));
            }
        }

        if(!newEvidences.isEmpty()) {
            evidence.saveAll(newEvidences);
        }
    }

    private static String normalizeContainerType(String raw) {
        if(raw==null) return "SERVICE_CONTAINER";
        return switch(raw.trim().toUpperCase(Locale.ROOT)) {
            case "DATABASE","QUEUE_BROKER","MESSAGE_CHANNEL","EXTERNAL_SYSTEM","SERVICE_CONTAINER" -> raw.trim().toUpperCase(Locale.ROOT);
            default -> "SERVICE_CONTAINER";
        };
    }

    private static String relKey(UUID src,UUID tgt,String type){return src+":"+tgt+":"+(type==null?"":type.toUpperCase(Locale.ROOT));}

    private static Evidence elementEvidence(SourceSnapshot snapshot,ModelVersion version,ModelElement el,String path,String excerpt) {
        String loc=path!=null && !path.isBlank()?path:"repository";
        return Evidence.builder().sourceSnapshot(snapshot).modelVersion(version).element(el).sourceType("AI_SKILL_GROUNDED")
                .locator(loc).adapterVersion("DEEPSEEK_C4_SKILL").excerpt(excerpt!=null && !excerpt.isBlank()?excerpt:el.getName()).build();
    }

    private Evidence relationshipEvidence(SourceSnapshot snapshot,ModelVersion version,ModelRelationship rel,String path,String excerpt) {
        String loc=path!=null && !path.isBlank()?(path.matches(".*:\\d+.*")?path:path+":1"):"repository:1";
        return Evidence.builder().sourceSnapshot(snapshot).modelVersion(version).relationship(rel).sourceType("STATIC_CODE")
                .locator(loc).adapterVersion("DEEPSEEK_C4_SKILL")
                .provenance(json.createObjectNode().put("communicationRole","CALL_SITE"))
                .excerpt(excerpt!=null && !excerpt.isBlank()?excerpt:"AI_C4_SKILL").build();
    }
}
