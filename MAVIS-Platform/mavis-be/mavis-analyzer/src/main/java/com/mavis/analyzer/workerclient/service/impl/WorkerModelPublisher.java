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
        if(!hasJava && !complete && !notApplicable)throw new IllegalStateException("Csharp analysis did not complete");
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
        List<ModelElement> persistedElements=elements.findByModelVersionId(version.getId());
        recordSystemSourceMetadata(persistedElements,source);
        diagrams.generateDefaultDiagramsForModel(version,persistedElements,relationships.findByModelVersionId(version.getId()));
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

    private void recordSystemSourceMetadata(List<ModelElement> persistedElements,String source) {
        if(source==null || source.isBlank() || persistedElements==null || persistedElements.isEmpty()) return;
        var dirMeta=com.mavis.common.utils.SystemNameResolver.inspectDirectory(java.nio.file.Path.of(source));
        if((dirMeta.folderName()==null || dirMeta.folderName().isBlank())
                && (dirMeta.manifestName()==null || dirMeta.manifestName().isBlank())) return;
        ModelElement anchor=persistedElements.stream()
                .filter(e->"SERVICE_CONTAINER".equals(e.getElementType()))
                .findFirst()
                .orElse(persistedElements.get(0));
        ObjectNode props=anchor.getProperties() instanceof ObjectNode o?o.deepCopy():json.createObjectNode();
        boolean changed=false;
        if(dirMeta.folderName()!=null && !dirMeta.folderName().isBlank() && props.path("snapshotRootName").asText("").isBlank()) {
            props.put("snapshotRootName",dirMeta.folderName());
            changed=true;
        }
        if(dirMeta.manifestName()!=null && !dirMeta.manifestName().isBlank() && props.path("manifestSystemName").asText("").isBlank()) {
            props.put("manifestSystemName",dirMeta.manifestName());
            changed=true;
        }
        if(changed) {
            anchor.setProperties(props);
            elements.save(anchor);
        }
    }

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
                if(item==null || item.name()==null || item.name().isBlank()) continue;
                String key=item.name().trim().toLowerCase(Locale.ROOT);
                ModelElement existing=byLowerName.get(key);
                String elType=normalizeContainerType(item.elementType());
                if(existing==null) {
                    ObjectNode props=json.createObjectNode().put("enrichmentSource","AI_C4_SKILL");
                    if(item.responsibility()!=null && !item.responsibility().isBlank()) props.put("responsibility",item.responsibility().trim());
                    ModelElement saved=elements.save(ModelElement.builder().modelVersion(version).name(truncate(item.name().trim(),255))
                            .elementType(elType).languageStack(truncate(item.languageStack(),50)).scope(truncate(item.evidencePath(),100)).properties(props).status("VALIDATED").build());
                    byLowerName.put(key,saved);currentElements.add(saved);
                    newEvidences.add(elementEvidence(snapshot,version,saved,item.evidencePath(),item.responsibility()));
                } else {
                    boolean changed=false;
                    if((existing.getLanguageStack()==null || existing.getLanguageStack().isBlank()) && item.languageStack()!=null && !item.languageStack().isBlank()) {
                        existing.setLanguageStack(truncate(item.languageStack().trim(),50));changed=true;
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
                if(actor==null || actor.name()==null || actor.name().isBlank()) continue;
                String key=actor.name().trim().toLowerCase(Locale.ROOT);
                ModelElement actorEl=byLowerName.get(key);
                String actorType="EXTERNAL_SYSTEM".equalsIgnoreCase(actor.elementType())?"EXTERNAL_SYSTEM":"PERSON";
                String actionLabel=actor.responsibility()!=null && !actor.responsibility().isBlank()
                        ? actor.responsibility().trim()
                        : ("EXTERNAL_SYSTEM".equals(actorType) ? "External system integration" : "Interacts with system");
                if(actorEl==null) {
                    ObjectNode props=json.createObjectNode()
                            .put("contextReviewState","PROPOSED")
                            .put("contextFactOrigin","AI_INFERRED")
                            .put("contextActionLabel",actionLabel)
                            .put("enrichmentSource","AI_C4_SKILL");
                    if(actor.responsibility()!=null && !actor.responsibility().isBlank()) props.put("responsibility",actor.responsibility().trim());
                    actorEl=elements.save(ModelElement.builder().modelVersion(version).name(truncate(actor.name().trim(),255))
                            .elementType(actorType).scope(truncate(actor.evidencePath(),100)).properties(props).status("VALIDATED").build());
                    byLowerName.put(key,actorEl);currentElements.add(actorEl);
                    newEvidences.add(elementEvidence(snapshot,version,actorEl,actor.evidencePath(),actor.responsibility()));
                }
                ModelElement target=actor.targetContainer()!=null && !actor.targetContainer().isBlank()
                        ? byLowerName.get(actor.targetContainer().trim().toLowerCase(Locale.ROOT))
                        : null;
                if(target==null) target=fallbackTarget;
                String relType=normalizeRelationType(actor.relationType(),"SERVICE_HTTP_CALL");
                ModelElement src="EXTERNAL_SYSTEM".equals(actorType)?target:actorEl;
                ModelElement tgt="EXTERNAL_SYSTEM".equals(actorType)?actorEl:target;
                if(src!=null && tgt!=null && !src.equals(tgt) && relKeys.add(relKey(src.getId(),tgt.getId(),relType))) {
                    ObjectNode relProps=json.createObjectNode().put("resolutionStatus","RESOLVED").put("evidenceBasis","AI_C4_SKILL");
                    if(actor.relationType()!=null && !actor.relationType().isBlank()) relProps.put("protocol",actor.relationType().trim());
                    ModelRelationship savedRel=relationships.save(ModelRelationship.builder().modelVersion(version)
                            .sourceElement(src).targetElement(tgt).relationType(relType).originLayer("STATIC").direction("DIRECTED")
                            .properties(relProps).build());
                    newEvidences.add(relationshipEvidence(snapshot,version,savedRel,actor.evidencePath(),src.getName()+" -> "+tgt.getName()));
                }
            }
        }

        if(ai.components()!=null) {
            for(var comp:ai.components()) {
                if(comp==null || comp.parentContainer()==null || comp.parentContainer().isBlank()
                        || comp.name()==null || comp.name().isBlank()) continue;
                ModelElement parent=byLowerName.get(comp.parentContainer().trim().toLowerCase(Locale.ROOT));
                if(parent==null) continue;
                boolean exists=currentElements.stream().anyMatch(e->"COMPONENT".equals(e.getElementType())
                        && e.getParentElement()!=null && parent.getId().equals(e.getParentElement().getId())
                        && e.getName()!=null && e.getName().equalsIgnoreCase(comp.name().trim()));
                if(exists) continue;
                ObjectNode props=json.createObjectNode().put("enrichmentSource","AI_C4_SKILL").put("componentBasis",comp.elementType()!=null?comp.elementType():"COMPONENT");
                if(comp.responsibility()!=null && !comp.responsibility().isBlank()) props.put("responsibility",comp.responsibility().trim());
                ModelElement saved=elements.save(ModelElement.builder().modelVersion(version).parentElement(parent).name(truncate(comp.name().trim(),255))
                        .elementType("COMPONENT").languageStack(truncate(parent.getLanguageStack(),50)).scope(truncate(comp.evidencePath(),100)).properties(props).status("VALIDATED").build());
                currentElements.add(saved);
                newEvidences.add(elementEvidence(snapshot,version,saved,comp.evidencePath(),comp.responsibility()));
            }
        }

        if(ai.relationships()!=null) {
            for(var rel:ai.relationships()) {
                if(rel==null || rel.source()==null || rel.source().isBlank()
                        || rel.target()==null || rel.target().isBlank()) continue;
                ModelElement src=byLowerName.get(rel.source().trim().toLowerCase(Locale.ROOT));
                ModelElement tgt=byLowerName.get(rel.target().trim().toLowerCase(Locale.ROOT));
                if(src==null || tgt==null || src.equals(tgt)) continue;
                String relType=normalizeRelationType(rel.relationType(),"SERVICE_HTTP_CALL");
                if("MESSAGE_SUBSCRIBE".equals(relType) && !isMessagingElement(src) && isMessagingElement(tgt)) {
                    ModelElement tmp=src;src=tgt;tgt=tmp;
                } else if("MESSAGE_PUBLISH".equals(relType) && isMessagingElement(src) && !isMessagingElement(tgt)) {
                    ModelElement tmp=src;src=tgt;tgt=tmp;
                }
                if(!relKeys.add(relKey(src.getId(),tgt.getId(),relType))) continue;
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

    private static final Set<String> ALLOWED_RELATION_TYPES = Set.of(
            "SERVICE_HTTP_CALL","CODE_DEPENDENCY","DATABASE_ACCESS","RUNTIME_OBSERVED",
            "DECLARED_COMPOSE","MESSAGE_PUBLISH","MESSAGE_SUBSCRIBE","DECLARED_LINK",
            "CONFIGURATION_DEPENDENCY","SERVICE_DISCOVERY","TRACING_EXPORT","GATEWAY_ROUTE",
            "CONFIGURED_ENDPOINT"
    );

    private static boolean isMessagingElement(ModelElement el) {
        return el != null && ("QUEUE_BROKER".equals(el.getElementType()) || "MESSAGE_CHANNEL".equals(el.getElementType()));
    }

    private static String normalizeContainerType(String raw) {
        if(raw==null) return "SERVICE_CONTAINER";
        return switch(raw.trim().toUpperCase(Locale.ROOT)) {
            case "DATABASE","QUEUE_BROKER","MESSAGE_CHANNEL","EXTERNAL_SYSTEM","SERVICE_CONTAINER" -> raw.trim().toUpperCase(Locale.ROOT);
            default -> "SERVICE_CONTAINER";
        };
    }

    private static String normalizeRelationType(String raw,String fallback) {
        if(raw==null || raw.isBlank()) return fallback;
        String norm=raw.trim().toUpperCase(Locale.ROOT);
        if(ALLOWED_RELATION_TYPES.contains(norm)) return norm;
        if(norm.contains("GATEWAY") || norm.contains("ROUTE")) return "GATEWAY_ROUTE";
        if(norm.contains("DATABASE") || norm.contains("SQL") || norm.contains("JDBC") || norm.contains("JPA")
                || norm.contains("MONGO") || norm.contains("REDIS") || norm.contains("POSTGRES") || norm.contains("CACHE")) {
            return "DATABASE_ACCESS";
        }
        if(norm.contains("SUBSCRIBE") || norm.contains("CONSUME") || norm.contains("LISTEN")) return "MESSAGE_SUBSCRIBE";
        if(norm.contains("PUBLISH") || norm.contains("PRODUCE") || norm.contains("EMIT")
                || norm.contains("KAFKA") || norm.contains("RABBIT") || norm.contains("EVENT") || norm.contains("BROKER")) {
            return "MESSAGE_PUBLISH";
        }
        if(norm.contains("DISCOVER") || norm.contains("EUREKA") || norm.contains("CONSUL")) return "SERVICE_DISCOVERY";
        if(norm.contains("TRACE") || norm.contains("OTEL") || norm.contains("OTLP")) return "TRACING_EXPORT";
        if(norm.contains("CONFIG") || norm.contains("ENV")) return "CONFIGURATION_DEPENDENCY";
        if(norm.contains("COMPOSE") || norm.contains("DOCKER")) return "DECLARED_COMPOSE";
        if(norm.contains("CODE") || norm.contains("IMPORT")) return "CODE_DEPENDENCY";
        return fallback;
    }

    // Must stay within evidences_source_type_check (V1__Init_Database.sql).
    private static String inferEvidenceSourceType(String path) {
        if(path==null || path.isBlank()) return "STATIC_CODE";
        String lower=path.trim().toLowerCase(Locale.ROOT);
        if(lower.contains("compose") && (lower.endsWith(".yml") || lower.endsWith(".yaml"))) return "DOCKER_COMPOSE";
        if(lower.contains("dockerfile") || lower.endsWith(".yml") || lower.endsWith(".yaml") || lower.endsWith(".properties")
                || lower.endsWith(".json") || lower.endsWith(".xml") || lower.endsWith(".md")
                || lower.endsWith(".env") || lower.endsWith(".conf") || lower.endsWith(".toml")) {
            return "CONFIG_FILE";
        }
        return "STATIC_CODE";
    }

    private static String truncate(String value,int maxLen) {
        if(value==null) return null;
        String trimmed=value.trim();
        return trimmed.length()<=maxLen ? trimmed : trimmed.substring(0,maxLen);
    }

    private static String relKey(UUID src,UUID tgt,String type){return src+":"+tgt+":"+(type==null?"":type.toUpperCase(Locale.ROOT));}

    private static Evidence elementEvidence(SourceSnapshot snapshot,ModelVersion version,ModelElement el,String path,String excerpt) {
        String loc=truncate(path!=null && !path.isBlank()?path:"repository",500);
        return Evidence.builder().sourceSnapshot(snapshot).modelVersion(version).element(el).sourceType(inferEvidenceSourceType(loc))
                .locator(loc).adapterVersion("DEEPSEEK_C4_SKILL").excerpt(excerpt!=null && !excerpt.isBlank()?excerpt:el.getName()).build();
    }

    private Evidence relationshipEvidence(SourceSnapshot snapshot,ModelVersion version,ModelRelationship rel,String path,String excerpt) {
        String base=path!=null && !path.isBlank()?path:"repository";
        String sourceType=inferEvidenceSourceType(base);
        String loc="STATIC_CODE".equals(sourceType)
                ? truncate(base.matches(".*:\\d+.*")?base:base+":1",500)
                : truncate(base,500);
        String role="STATIC_CODE".equals(sourceType) ? "CALL_SITE" : "CLIENT_CONFIGURATION";
        return Evidence.builder().sourceSnapshot(snapshot).modelVersion(version).relationship(rel).sourceType(sourceType)
                .locator(loc).adapterVersion("DEEPSEEK_C4_SKILL")
                .provenance(json.createObjectNode().put("communicationRole",role))
                .excerpt(excerpt!=null && !excerpt.isBlank()?excerpt:"AI_C4_SKILL").build();
    }
}
