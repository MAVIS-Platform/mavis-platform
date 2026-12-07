package com.mavis.analyzer.model.service.impl;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.mavis.analyzer.diagram.service.DiagramProjectionService;
import com.mavis.analyzer.model.dto.ModelRevisionRequestDTO;
import com.mavis.common.entity.*;
import com.mavis.common.repository.*;
import com.mavis.common.exception.BusinessException;
import org.junit.jupiter.api.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import java.util.*;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;

class ModelVersionServiceImplTest {
 final ProjectRepository projects=mock(ProjectRepository.class);
 final ModelVersionRepository models=mock(ModelVersionRepository.class);
 final ModelElementRepository elements=mock(ModelElementRepository.class);
 final ModelRelationshipRepository relationships=mock(ModelRelationshipRepository.class);
 final EvidenceRepository evidence=mock(EvidenceRepository.class);
 final DiagramProjectionService diagrams=mock(DiagramProjectionService.class);
 final ObjectMapper json=new ObjectMapper();
 final com.mavis.common.security.AccessPolicyService policy=mock(com.mavis.common.security.AccessPolicyService.class);
 final ModelVersionServiceImpl service=new ModelVersionServiceImpl(policy,projects,models,elements,relationships,evidence,diagrams,json);
 Project project;ModelVersion base;ModelElement node;
 @BeforeEach void setup(){
  var owner=User.builder().id(UUID.randomUUID()).build();project=Project.builder().id(UUID.randomUUID()).owner(owner).build();
  base=ModelVersion.builder().id(UUID.randomUUID()).project(project).sourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build()).revision(1).schemaVersion("1.0").origin("GENERATED").isLatestValid(true).build();
  node=ModelElement.builder().id(UUID.randomUUID()).modelVersion(base).name("Orders").elementType("SERVICE_CONTAINER").status("NEEDS_REVIEW").properties(json.createObjectNode().put("logicalKey","orders")).build();
  SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(owner.getId().toString(),"test",List.of()));
  when(projects.findById(project.getId())).thenReturn(Optional.of(project));when(projects.findLockedById(project.getId())).thenReturn(Optional.of(project));
  when(models.findById(base.getId())).thenReturn(Optional.of(base));when(models.findByProjectId(project.getId())).thenReturn(List.of(base));when(models.findFirstByProjectIdAndIsLatestValidTrueOrderByRevisionDesc(project.getId())).thenReturn(Optional.of(base));when(models.findMaxRevisionByProjectId(project.getId())).thenReturn(1);
  when(elements.findByModelVersionId(base.getId())).thenReturn(List.of(node));when(relationships.findByModelVersionId(base.getId())).thenReturn(List.of());when(evidence.findByModelVersionId(base.getId())).thenReturn(List.of());
  when(models.save(any())).thenAnswer(call->{ModelVersion value=call.getArgument(0);if(value.getId()==null)value.setId(UUID.randomUUID());when(models.findById(value.getId())).thenReturn(Optional.of(value));return value;});
  when(elements.saveAll(any())).thenAnswer(call->{Collection<ModelElement> values=call.getArgument(0);for(var value:values)if(value.getId()==null)value.setId(UUID.randomUUID());return new ArrayList<>(values);});
  when(relationships.saveAll(any())).thenAnswer(call->{Collection<ModelRelationship> values=call.getArgument(0);for(var value:values)if(value.getId()==null)value.setId(UUID.randomUUID());return new ArrayList<>(values);});
 }
 @AfterEach void cleanup(){SecurityContextHolder.clearContext();}
 @Test void listsRevisionsWithOwnerGuard(){assertEquals(1,service.getModelVersionsByProject(project.getId()).size());doThrow(new BusinessException(com.mavis.common.exception.ErrorCode.FORBIDDEN)).when(policy).requireProjectReadAccess(project);assertThrows(BusinessException.class,()->service.getModelVersionsByProject(project.getId()));}
 @Test @DisplayName("UT-MT-08 [UTCID01_N]: javaRequestCreatesControlledRevisionWithMetadataAndEvidence") void javaRequestCreatesControlledRevisionWithMetadataAndEvidence(){
  var request=ModelRevisionRequestDTO.builder().modifiedElements(List.of(ModelRevisionRequestDTO.ElementModificationDTO.builder().id(node.getId()).newName("Renamed").status("STUDENT_CONFIRMED").build())).addedElements(List.of(ModelRevisionRequestDTO.ElementCreateDTO.builder().name("Gateway").languageStack("JAVA").properties(json.createObjectNode().put("displayTag","manual")).build())).addedRelationships(List.of(ModelRevisionRequestDTO.RelationshipCreateDTO.builder().sourceElementName("Gateway").targetElementId(node.getId()).build())).build();
  var response=service.createControlledRevision(base.getId(),request);assertEquals(2,response.getRevision());assertEquals("USER_CONFIRMED",response.getOrigin());assertTrue(response.getIsLatestValid());
  var captor=org.mockito.ArgumentCaptor.forClass(Collection.class);verify(elements).saveAll(captor.capture());var copied=(Collection<ModelElement>)captor.getValue();var added=copied.stream().filter(n->n.getName().equals("Gateway")).findFirst().orElseThrow();assertEquals("JAVA",added.getLanguageStack());assertEquals("manual",added.getProperties().path("displayTag").asText());verify(diagrams).generateDefaultDiagramsForModel(any(),anyList(),anyList());verify(evidence).saveAll(any());verify(models).invalidatePreviousVersions(project.getId(),response.getId());assertEquals("Orders",node.getName());
 }
 @Test void removingNodeRemovesIncidentRelationships(){var edge=ModelRelationship.builder().id(UUID.randomUUID()).modelVersion(base).sourceElement(node).targetElement(node).relationType("SERVICE_HTTP_CALL").build();when(relationships.findByModelVersionId(base.getId())).thenReturn(List.of(edge));service.createControlledRevision(base.getId(),ModelRevisionRequestDTO.builder().removedElementIds(List.of(node.getId())).build());verify(relationships).saveAll(argThat(values -> !values.iterator().hasNext()));}
 @Test void logicalDiffClassifiesRenameAsModified(){var next=ModelVersion.builder().id(UUID.randomUUID()).project(project).revision(2).build();when(models.findById(next.getId())).thenReturn(Optional.of(next));var renamed=ModelElement.builder().id(UUID.randomUUID()).modelVersion(next).name("Renamed").elementType(node.getElementType()).status(node.getStatus()).properties(node.getProperties()).build();when(elements.findByModelVersionId(next.getId())).thenReturn(List.of(renamed));when(relationships.findByModelVersionId(next.getId())).thenReturn(List.of());var diff=service.compareModelVersions(base.getId(),next.getId());assertEquals(1,diff.getModifiedElements().size());assertTrue(diff.getAddedElements().isEmpty());assertEquals(1,diff.getSummary().getTotalModified());}
 @Test void rejectsMissingStaleOrForgedIdentity(){assertThrows(BusinessException.class,()->service.createControlledRevision(UUID.randomUUID(),ModelRevisionRequestDTO.builder().build()));when(models.findFirstByProjectIdAndIsLatestValidTrueOrderByRevisionDesc(project.getId())).thenReturn(Optional.empty());assertThrows(BusinessException.class,()->service.createControlledRevision(base.getId(),ModelRevisionRequestDTO.builder().build()));verify(models,never()).save(any());}

 @Test @DisplayName("UT-MT-08 [UTCID04_B]: staleBaseReturnsConflictBeforeWriting") void staleBaseReturnsConflictBeforeWriting() {
  var other=ModelVersion.builder().id(UUID.randomUUID()).project(project).revision(2).build();when(models.findFirstByProjectIdAndIsLatestValidTrueOrderByRevisionDesc(project.getId())).thenReturn(Optional.of(other));
  var error=assertThrows(BusinessException.class,()->service.createControlledRevision(base.getId(),ModelRevisionRequestDTO.builder().build()));assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT,error.getErrorCode());verify(models,never()).save(any());
 }
 @Test @DisplayName("UT-MT-08 [UTCID09_A]: readUsesSharedProjectPolicyAndWriteUsesWritePolicy") void readUsesSharedProjectPolicyAndWriteUsesWritePolicy() {
  service.getModelVersionById(base.getId());verify(policy).requireProjectReadAccess(project);
  doThrow(new BusinessException(com.mavis.common.exception.ErrorCode.FORBIDDEN)).when(policy).requireProjectWriteAccess(project);
  assertThrows(BusinessException.class,()->service.createControlledRevision(base.getId(),ModelRevisionRequestDTO.builder().build()));verify(models,never()).save(any());
 }
 @Test void contextConfirmationPersistsPersonButDoesNotFabricateSourceEvidence(){
  var props=json.createObjectNode().put("contextFactOrigin","USER_CONFIRMED").put("contextReviewState","CONFIRMED");
  var added=new com.mavis.analyzer.model.service.ModelVersionService.ElementEdit("actor1","ADD","Confirmed Operator","PERSON",null,null,null,null,props);
  var link=new com.mavis.analyzer.model.service.ModelVersionService.RelationshipEdit("context-link","ADD","actor1",node.getId().toString(),"CODE_DEPENDENCY",true,props);
  var response=service.revise(base.getId(),new com.mavis.analyzer.model.service.ModelVersionService.RevisionRequest(List.of(added),List.of(link)));
  assertEquals("USER_CONFIRMED",response.origin());
  verify(elements).saveAll(argThat(values->{for(var value:values)if("PERSON".equals(value.getElementType()))return "USER_CONFIRMED".equals(value.getProperties().path("contextFactOrigin").asText());return false;}));
  verify(evidence).saveAll(argThat(values->!values.iterator().hasNext()));
 }

 @Test
 @DisplayName("UT-MT-08 [UTCID02_B & UTCID03_B & UTCID05_B]: Empty edits & 255-char element name succeed; 256-char name fails BAD_REQUEST")
 void utMt08_emptyEditsAndNameLengthBoundaries() {
  var emptyResp = service.createControlledRevision(base.getId(), ModelRevisionRequestDTO.builder().build());
  assertEquals(2, emptyResp.getRevision());

  when(models.findFirstByProjectIdAndIsLatestValidTrueOrderByRevisionDesc(project.getId())).thenReturn(Optional.of(base));
  var max255 = ModelRevisionRequestDTO.builder()
          .addedElements(List.of(ModelRevisionRequestDTO.ElementCreateDTO.builder().name("S".repeat(255)).build()))
          .build();
  assertEquals(2, service.createControlledRevision(base.getId(), max255).getRevision());

  var over256 = ModelRevisionRequestDTO.builder()
          .addedElements(List.of(ModelRevisionRequestDTO.ElementCreateDTO.builder().name("S".repeat(256)).build()))
          .build();
  var err = assertThrows(BusinessException.class, () -> service.createControlledRevision(base.getId(), over256));
  assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST, err.getErrorCode());
 }

 @Test
 @DisplayName("UT-MT-08 [UTCID06_A..08_A]: Rejects null request, reserved metadata key, non-STATIC/non-DIRECTED edge, and >2000 edits")
 void utMt08_abnormalPayloadGuards() {
  var errNull = assertThrows(BusinessException.class, () -> service.createControlledRevision(base.getId(), null));
  assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST, errNull.getErrorCode());

  var reservedMeta = ModelRevisionRequestDTO.builder()
          .addedElements(List.of(ModelRevisionRequestDTO.ElementCreateDTO.builder()
                  .name("Gateway").properties(json.createObjectNode().put("logicalKey", "forged")).build()))
          .build();
  assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST,
          assertThrows(BusinessException.class, () -> service.createControlledRevision(base.getId(), reservedMeta)).getErrorCode());

  var badEdge = ModelRevisionRequestDTO.builder()
          .addedRelationships(List.of(ModelRevisionRequestDTO.RelationshipCreateDTO.builder()
                  .sourceElementId(node.getId()).targetElementId(node.getId()).originLayer("RUNTIME").build()))
          .build();
  assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST,
          assertThrows(BusinessException.class, () -> service.createControlledRevision(base.getId(), badEdge)).getErrorCode());

  List<ModelRevisionRequestDTO.ElementCreateDTO> tooMany = new ArrayList<>();
  for (int i = 0; i < 2001; i++) {
   tooMany.add(ModelRevisionRequestDTO.ElementCreateDTO.builder().name("Node-" + i).build());
  }
  var overLimit = ModelRevisionRequestDTO.builder().addedElements(tooMany).build();
  assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST,
          assertThrows(BusinessException.class, () -> service.createControlledRevision(base.getId(), overLimit)).getErrorCode());
 }
}
