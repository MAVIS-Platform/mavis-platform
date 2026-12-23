import { z } from "zod";
import { verificationCodePattern } from "@/lib/auth/verification-code";
import * as d from "@/types/domain";

const id = z.string().min(1);
const project = z.object({ projectId: id });
const nothing = z.object({});
const ok = z.object({ ok: z.literal(true) });
const notificationReadAck = ok.extend({
  recipientId: z.string().uuid().optional(),
  readAt: z.string().datetime().optional(),
  asOf: z.string().datetime().optional(),
  unreadCount: z.number().int().nonnegative().optional(),
  actionCount: z.number().int().nonnegative().optional(),
  before: z.string().datetime().optional(),
  notificationId: z.string().uuid().optional(),
});
function contract<I extends z.ZodTypeAny, O extends z.ZodTypeAny>(
  input: I,
  output: O,
  mutation = false,
) {
  return { input, output, mutation };
}
const notificationCategory = z.enum([
  "WORKSPACE",
  "ASSIGNMENT",
  "SUBMISSION",
  "ANALYSIS",
  "RUNTIME",
  "ACCOUNT",
  "SYSTEM",
]);
const notificationItem = z.object({
  id: z.string().uuid(),
  category: notificationCategory,
  title: z.string(),
  body: z.string(),
  targetPath: z.string().refine((p) => /^\/(?!\/)/.test(p) && !p.includes("\\")),
  createdAt: z.string().datetime(),
  readAt: z.string().datetime().nullable(),
  actionRequired: z.boolean().default(false),
  resolvedAt: z.string().datetime().nullable().default(null),
  assignmentId: z.string().uuid().nullable().optional(),
  workspaceId: z.string().uuid().nullable().optional(),
  contextLabel: z.string().nullable().optional(),
});
const announcementPriority = z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]);
const announcementAudience = z.enum(["ALL", "STUDENT", "LECTURER", "WORKSPACE"]);
const announcementStatus = z.enum(["DRAFT", "SCHEDULED", "PUBLISHED", "EXPIRED", "ARCHIVED"]);
const announcement = z.object({
  id: z.string().uuid(),
  title: z.string(),
  content: z.string(),
  priority: announcementPriority,
  status: announcementStatus,
  audienceType: announcementAudience,
  pinned: z.boolean(),
  publishAt: z.string().datetime().nullable(),
  expireAt: z.string().datetime().nullable(),
  createdByName: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
const announcementWrite = z.object({
  title: z.string().trim().min(1).max(160),
  content: z.string().trim().min(1).max(12000),
  priority: announcementPriority,
  status: announcementStatus,
  audienceType: announcementAudience,
  pinned: z.boolean(),
  publishAt: z.string().datetime({ offset: true }).nullable(),
  expireAt: z.string().datetime({ offset: true }).nullable(),
  workspaceIds: z.array(z.string().uuid()).max(100),
});
const catalogCourse = z.object({
  workspaceId: z.string().uuid(),
  code: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  lecturerName: z.string(),
  enrolled: z.boolean(),
  categories: z.array(z.string()),
  difficulties: z.array(z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"])),
  labCount: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
});
const activityBase = z.object({
  id,
  projectId: id,
  projectName: z.string(),
  occurredAt: z.string().nullable(),
  projectDeleted: z.boolean(),
  targetId: id.nullable(),
  targetName: z.string().nullable(),
  actorId: id.nullable(),
  actorName: z.string().nullable(),
});
const activityItem = z.discriminatedUnion("kind", [
  activityBase.extend({ kind: z.literal("ANALYSIS"), job: d.analysisJobSchema }),
  activityBase.extend({ kind: z.literal("PROJECT_DELETED"), job: z.null() }),
  activityBase.extend({ kind: z.literal("SNAPSHOT_DELETED"), job: z.null() }),
]);
export const contracts = {
  announcements: contract(nothing, z.array(announcement)),
  adminAnnouncements: contract(
    z.object({ status: announcementStatus.optional(), search: z.string().max(160) }),
    z.array(announcement),
  ),
  createAnnouncement: contract(announcementWrite, announcement, true),
  updateAnnouncement: contract(
    announcementWrite.extend({ announcementId: z.string().uuid() }),
    announcement,
    true,
  ),
  publishAnnouncement: contract(
    z.object({ announcementId: z.string().uuid() }),
    announcement,
    true,
  ),
  unpublishAnnouncement: contract(
    z.object({ announcementId: z.string().uuid() }),
    announcement,
    true,
  ),
  deleteAnnouncement: contract(z.object({ announcementId: z.string().uuid() }), ok, true),
  catalogCourses: contract(
    z.object({
      q: z.string().max(160),
      category: z.string().max(80).optional(),
      difficulty: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]).optional(),
      sort: z.enum(["NAME", "NEWEST"]),
      page: z.number().int().min(0),
      size: z.number().int().min(1).max(48),
    }),
    z.object({
      items: z.array(catalogCourse),
      total: z.number().int().nonnegative(),
      page: z.number().int().nonnegative(),
      size: z.number().int().positive(),
      categories: z.array(z.string()),
    }),
  ),
  notifications: contract(
    z.object({
      page: z.number().int().min(0).max(10000),
      size: z.number().int().min(1).max(50),
      unreadOnly: z.boolean(),
      category: notificationCategory.optional(),
    }),
    z.object({
      items: z.array(notificationItem),
      total: z.number().int().nonnegative(),
      unreadCount: z.number().int().nonnegative(),
      actionCount: z.number().int().nonnegative().default(0),
      page: z.number().int(),
      size: z.number().int(),
      asOf: z.string().datetime(),
      recipientId: z.string().uuid().optional(),
    }),
  ),
  readNotification: contract(
    z.object({ notificationId: z.string().uuid() }),
    notificationReadAck,
    true,
  ),
  readAllNotifications: contract(
    z.object({ before: z.string().datetime() }),
    notificationReadAck,
    true,
  ),
  updateProfile: contract(
    z
      .object({
        fullName: z.string().trim().min(1).max(255),
        currentPassword: z.string().min(1).max(100).optional(),
        newPassword: z.string().min(6).max(100).optional(),
        avatarUrl: d.avatarUrlSchema.nullable().optional(),
        clearAvatar: z.boolean().optional(),
        preferredLocale: z.enum(["en", "vi"]).optional(),
      })
      .refine((value) => value.newPassword === undefined || Boolean(value.currentPassword), {
        path: ["currentPassword"],
        message: "Current Password is required when changing the password.",
      }),
    d.sessionSchema,
    true,
  ),
  register: contract(
    z.object({
      fullName: z.string().trim().min(1).max(255),
      email: z.string().trim().email(),
      password: z.string().min(6),
    }),
    z.object({ userId: z.string(), email: z.string(), fullName: z.string(), role: z.string() }),
    true,
  ),
  verifyEmail: contract(
    z.object({ email: z.string().trim().email(), otpCode: z.string().regex(verificationCodePattern) }),
    ok,
    true,
  ),
  resendOtp: contract(z.object({ email: z.string().trim().email() }), ok, true),
  forgotPassword: contract(z.object({ email: z.string().trim().email() }), ok, true),
  resetPassword: contract(
    z.object({
      email: z.string().trim().email(),
      otpCode: z.string().regex(verificationCodePattern),
      newPassword: z.string().min(6),
    }),
    ok,
    true,
  ),
  googleSignIn: contract(
    z.object({ idToken: z.string().min(1).max(10000) }),
    d.sessionSchema,
    true,
  ),
  session: contract(nothing, d.sessionSchema),
  runtimeSequence: contract(
    z.object({ sessionId: id }),
    z.object({
      sessionId: id,
      modelId: id,
      baseModelId: z.string().nullish(),
      snapshotId: z.string().nullish(),
      modelRevision: z.number().nullish(),
      baseModelRevision: z.number().nullish(),
      modelOrigin: z.string().nullish(),
      traceStatus: z.string().nullish(),
      mappingStatus: z.string().nullish(),
      startedAt: z.union([z.string(), z.number()]).nullish(),
      completedAt: z.union([z.string(), z.number()]).nullish(),
      limitations: z.array(z.string()).optional(),
      steps: z.array(
        z.object({
          stepOrder: z.number().nullish(),
          messageId: z.string().nullish(),
          callerService: z.string().nullish(),
          calleeService: z.string().nullish(),
          callerParticipantId: z.string().nullish(),
          calleeParticipantId: z.string().nullish(),
          callerElementId: z.string().nullish(),
          calleeElementId: z.string().nullish(),
          callerBaseElementId: z.string().nullish(),
          calleeBaseElementId: z.string().nullish(),
          callerResolutionStatus: z.string().nullish(),
          calleeResolutionStatus: z.string().nullish(),
          operation: z.string().nullish(),
          messageSort: z.string().nullish(),
          httpMethod: z.string().nullish(),
          httpStatusCode: z.number().nullish(),
          durationMs: z.number().nullish(),
          traceId: z.string().nullish(),
          spanId: z.string().nullish(),
          parentSpanId: z.string().nullish(),
          relationshipId: z.string().nullish(),
          baseRelationshipId: z.string().nullish(),
          candidateRelationshipIds: z.array(z.string()).nullish(),
          evidenceId: z.string().nullish(),
          provenanceType: z.string().nullish(),
          causalParentMessageIds: z.array(z.string()).optional(),
        }),
      ),
    }),
  ),
  runtimeReadSessions: contract(project, z.array(d.runtimeReadSchema)),
  runtimeReadSession: contract(z.object({ sessionId: id }), d.runtimeReadSchema),
  runtimePreflight: contract(
    project.extend({ snapshotId: id }),
    z.object({
      compatible: z.boolean(),
      detectedServices: z.array(z.string()),
      securityWarnings: z.array(z.string()),
      recommendedProfile: z.string().nullable(),
      servicePorts: z.record(z.string(), z.number()).optional(),
      serviceStacks: z.record(z.string(), z.string()).optional(),
      detectedEndpoints: z
        .array(
          z.object({
            service: z.string(),
            method: z.string(),
            path: z.string(),
            source: z.string().optional(),
          }),
        )
        .optional(),
      databaseChecks: z
        .array(
          z.object({
            service: z.string(),
            dbType: z.string(),
            configKey: z.string().optional(),
            connectionUrl: z.string().optional(),
            requiredEnvVars: z.array(z.string()).optional(),
            status: z.string().optional(),
          }),
        )
        .optional(),
      requiredEnvVars: z
        .array(
          z.object({
            name: z.string(),
            service: z.string().optional(),
            services: z.array(z.string()).optional(),
            category: z.string().optional(),
            defaultValue: z.string().nullable().optional(),
            required: z.boolean().optional(),
            source: z.string().optional(),
            scope: z.string().nullable().optional(),
            resolution: z.string().nullable().optional(),
            defaultPresent: z.boolean().optional(),
          }),
        )
        .optional(),
      runnerIssues: z.array(z.string()).optional(),
      infrastructureServices: z.array(z.string()).optional(),
      serviceHealthPaths: z.record(z.string(), z.string()).optional(),
      serviceHealthConfidence: z.record(z.string(), z.string()).optional(),
      serviceHealthReasons: z.record(z.string(), z.string()).optional(),
      composeServices: z.array(z.string()).optional(),
      sandboxComposeYaml: z.string().nullable().optional(),
      sandboxComposeChanges: z.array(z.string()).optional(),
      unresolvableRunnerIssues: z.array(z.string()).optional(),
      recommendedServiceMappings: z.record(z.string(), z.string()).optional(),
      modelServiceNames: z.record(z.string(), z.string()).optional(),
      localImageBuildAvailable: z.boolean().optional(),
      serviceImageOverrides: z.record(z.string(), z.string()).optional(),
    }),
    true,
  ),
  runtimeStop: contract(z.object({ sessionId: id }), d.runtimeReadSchema, true),
  runtimeApprove: contract(z.object({ sessionId: id }), d.runtimeReadSchema, true),
  signIn: contract(
    z.object({ email: z.string().trim().email(), password: z.string().min(1) }),
    d.sessionSchema,
    true,
  ),
  createProject: contract(
    z
      .object({
        name: z.string().trim().min(1).max(255),
        repositoryUrl: z.string().url().optional(),
        defaultBranch: z.string().trim().min(1).max(255).optional(),
        workspaceId: id.optional(),
        assignmentId: id.optional(),
        referenceSnapshotId: id.optional(),
      })
      .refine(
        (value) => !value.assignmentId || !!value.workspaceId,
        "Assignment projects require a workspace",
      ),
    d.projectSchema,
    true,
  ),
  githubBranches: contract(
    z.object({ repositoryUrl: z.string().min(1) }),
    z.object({ defaultBranch: z.string(), branches: z.array(z.string()), truncated: z.boolean() }),
  ),
  importGithub: contract(
    project.extend({
      repositoryUrl: z.string().min(1),
      branchName: z.string().default("main"),
      commitSha: z.string().optional(),
    }),
    d.snapshotSchema,
    true,
  ),
  cancelAnalysis: contract(z.object({ jobId: id }), d.analysisJobSchema, true),
  modelVersions: contract(project, z.array(d.modelSummarySchema)),
  findingEvidence: contract(
    z.object({ modelId: id, evaluationId: id, findingId: id }),
    z.array(d.evidenceSchema),
  ),
  elementEvidence: contract(z.object({ modelId: id, elementId: id }), z.array(d.evidenceSchema)),
  elementEvidenceContext: contract(
    z.object({ modelId: id, elementId: id }),
    z.object({
      modelId: id,
      elementId: id,
      directEvidence: z.array(d.evidenceSchema),
      relationshipEvidence: z.array(z.object({ relationshipId: id, evidence: d.evidenceSchema })),
    }),
  ),
  relationshipEvidence: contract(
    z.object({ modelId: id, relationshipId: id }),
    z.array(d.evidenceSchema),
  ),
  diagrams: contract(z.object({ modelId: id }), z.array(d.diagramSchema)),
  documentRevisions: contract(
    z.object({ modelId: id }),
    z.array(
      z.object({
        modelId: id,
        viewId: z.string(),
        revision: z.number().int().positive(),
        savedAt: z.string().nullable(),
      }),
    ),
  ),
  freezeArtifacts: contract(
    z.object({
      modelId: id,
      documents: z.array(
        z.object({
          viewId: z.string().regex(/^[a-zA-Z0-9:_-]{1,160}$/),
          revision: z.number().int().positive(),
        }),
      ),
      diagramVersionIds: z.array(id),
    }),
    z.object({ modelId: id, diagramVersionId: id }),
    true,
  ),
  submissionExport: contract(z.object({ submissionId: id }), z.record(z.string(), z.unknown())),
  submissionReview: contract(
    z.object({ submissionId: id }),
    z.object({
      submissionId: id,
      revision: z.number().int().nonnegative(),
      status: z.enum(["PENDING", "DRAFT", "RETURNED", "GRADED"]),
      score: z.number().min(0).max(100).nullable(),
      summary: z.string(),
      lecturerId: z.string().nullable(),
      lecturerName: z.string().nullable(),
      updatedAt: z.string().nullable(),
      snapshotGrades: z.array(d.snapshotGradeSchema).optional(),
      labOutcome: z.enum(["PENDING", "PASSED", "NEEDS_REVISION"]).optional(),
    }),
  ),
  gradeSubmission: contract(
    z.object({
      submissionId: id,
      expectedRevision: z.number().int().nonnegative(),
      status: z.enum(["DRAFT", "RETURNED", "GRADED"]),
      score: z.number().min(0).max(100).nullable(),
      summary: z.string().max(10000),
      snapshotGrades: z.array(d.snapshotGradeSchema).optional(),
    }),
    z.object({
      submissionId: id,
      revision: z.number().int().positive(),
      status: z.enum(["DRAFT", "RETURNED", "GRADED"]),
      score: z.number().min(0).max(100).nullable(),
      summary: z.string(),
      lecturerId: z.string().nullable(),
      lecturerName: z.string().nullable(),
      updatedAt: z.string().nullable(),
      snapshotGrades: z.array(d.snapshotGradeSchema).optional(),
      labOutcome: z.enum(["PENDING", "PASSED", "NEEDS_REVISION"]).optional(),
    }),
    true,
  ),
  architectureDocument: contract(
    z.object({ modelId: id, viewId: id, revision: z.number().int().positive().optional() }),
    z.object({
      modelId: id,
      viewId: id,
      revision: z.number().int().nonnegative(),
      xml: z.string().nullable(),
    }),
  ),
  saveArchitectureDocument: contract(
    z.object({
      modelId: id,
      viewId: id,
      expectedRevision: z.number().int().nonnegative(),
      xml: z.string().min(1).max(2000000),
    }),
    z.object({ modelId: id, viewId: id, revision: z.number().int().positive(), xml: z.string() }),
    true,
  ),
  architectureViews: contract(
    z.object({ modelId: id, systemName: z.string().trim().min(1).max(200).optional() }),
    z.object({
      modelId: id,
      policyVersion: z.string(),
      status: z.literal("requires-review"),
      coverage: z.record(z.string(), z.number()),
      findings: z.array(z.object({ code: z.string(), elementId: id, name: z.string() })),
      limitations: z.array(z.string()),
      views: z.array(
        z.object({
          id,
          title: z.string(),
          purpose: z.string(),
          kind: z.enum(["overview", "container", "component", "deployment", "messaging"]),
          document: z.unknown(),
        }),
      ),
    }),
  ),
  renderArchitectureView: contract(
    z.object({
      modelId: id,
      viewId: id,
      theme: z.enum(["clean", "dark", "blueprint"]).optional(),
      systemName: z.string().trim().min(1).max(200).optional(),
    }),
    z.object({ modelId: id, viewId: id, content: z.string(), format: z.literal("DRAWIO_XML") }),
  ),
  exportDiagram: contract(
    z.object({
      modelId: id,
      diagramId: id,
      containerId: id.optional(),
      theme: z.enum(["clean", "dark", "blueprint"]).optional(),
      relationshipView: z.enum(["all", "source", "declared", "runtime"]).optional(),
      format: z.enum(["MERMAID", "PLANTUML", "DRAWIO_XML", "JSON"]),
    }),
    z.object({ modelId: id, content: z.string(), format: z.string() }),
  ),
  compareModels: contract(
    z.object({ baseModelId: id, targetModelId: id }),
    z.object({ baseModelId: id, targetModelId: id, result: z.record(z.string(), z.unknown()) }),
  ),
  evaluateModel: contract(z.object({ modelId: id }), d.evaluationSchema, true),
  evaluations: contract(z.object({ modelId: id }), z.array(d.evaluationSchema)),
  evaluationFindings: contract(
    z.object({ evaluationId: id, modelId: id.optional() }),
    z.array(z.record(z.string(), z.unknown())),
  ),
  mockLogin: contract(z.object({ role: d.roleSchema }), d.sessionSchema, true),
  signOut: contract(nothing, ok, true),
  projects: contract(nothing, z.array(d.projectSchema)),
  projectOverviews: contract(nothing, z.array(d.projectSchema)),
  project: contract(project, d.projectSchema),
  snapshots: contract(project, z.array(d.snapshotSchema)),
  importSource: contract(
    project.extend({
      name: z.string().trim().min(1).max(100),
      fileName: z.string().regex(/\.zip$/i),
      size: z
        .number()
        .positive()
        .max(100 * 1024 * 1024),
      archive: z.instanceof(Blob),
    }),
    d.snapshotSchema,
    true,
  ),
  projectActivity: contract(
    z.object({ page: z.number().int().min(0).max(10000), size: z.number().int().min(1).max(50) }),
    z.object({
      items: z.array(activityItem),
      total: z.number().int().nonnegative(),
      page: z.number().int(),
      size: z.number().int(),
    }),
  ),
  projectAnalysisActivity: contract(
    z.object({ page: z.number().int().min(0).max(10000), size: z.number().int().min(1).max(50) }),
    z.object({
      items: z.array(
        d.analysisJobSchema.extend({
          projectName: z.string(),
          startedAt: z.string().nullable(),
          completedAt: z.string().nullable(),
        }),
      ),
      total: z.number().int().nonnegative(),
      page: z.number().int(),
      size: z.number().int(),
    }),
  ),
  analysisJobs: contract(project, z.array(d.analysisJobSchema)),
  startAnalysis: contract(
    project.extend({ snapshotId: id, idempotencyKey: z.string().min(1).optional() }),
    d.analysisJobSchema,
    true,
  ),
  analysisJob: contract(z.object({ jobId: id }), d.analysisJobSchema),
  models: contract(project, z.array(d.modelSchema)),
  model: contract(z.object({ modelId: id, projectId: id.optional() }), d.modelSchema),
  deleteProject: contract(project, ok, true),
  deleteWorkspaceReference: contract(z.object({ workspaceId: id, projectId: id }), ok, true),
  deleteSnapshot: contract(z.object({ projectId: id, snapshotId: id }), ok, true),
  contextCandidates: contract(
    z.object({ modelId: id }),
    z.object({ entries: z.array(z.record(z.string(), z.unknown())) }),
  ),
  reviewContext: contract(
    z.object({
      modelId: id,
      expectedRevision: z.number().int().positive(),
      action: z.enum(["SUGGEST", "PROPOSE", "EDIT", "CONFIRM", "REJECT"]),
      candidateId: z.string().optional(),
      name: z.string().trim().min(1).max(255).optional(),
      kind: z.enum(["PERSON", "EXTERNAL_SYSTEM"]).optional(),
      targetKey: z.string().max(500).optional(),
      direction: z.enum(["INBOUND", "OUTBOUND"]).optional(),
      basis: z.string().trim().max(2000).optional(),
      boundary: z.string().trim().min(10).max(2000).optional(),
      evidenceIds: z.array(z.string().uuid()).max(20).optional(),
    }),
    d.modelSchema,
    true,
  ),
  saveModel: contract(
    z.object({
      modelId: id,
      expectedRevision: z.number().int().positive(),
      elementId: id.optional(),
      description: z.string().trim().min(1).max(2000).optional(),
      newName: z.string().trim().min(1).max(255).optional(),
      technology: z.string().trim().max(120).optional(),
      layer: z.enum(["edge", "domain", "platform", "data", "unclassified"]).optional(),
      addedElement: z
        .object({
          name: z.string().trim().min(1).max(255),
          elementType: z.enum([
            "SERVICE_CONTAINER",
            "COMPONENT",
            "DATABASE",
            "QUEUE_BROKER",
            "EXTERNAL_SYSTEM",
            "CLASS_INTERFACE",
          ]),
          technology: z.string().trim().max(120).optional(),
          description: z.string().trim().max(2000).optional(),
          parentElementId: id.nullable().optional(),
        })
        .optional(),
      removedElementId: id.optional(),
      addedRelationship: z
        .object({
          sourceElementId: id,
          targetElementId: id,
          relationType: z.enum(["SERVICE_HTTP_CALL", "CODE_DEPENDENCY", "DATABASE_ACCESS"]),
        })
        .optional(),
      removedRelationshipId: id.optional(),
      revisionNote: z.string().trim().max(500).optional(),
    }),
    d.modelSchema,
    true,
  ),
  runtimeConfiguration: contract(project, d.runtimeConfigurationSchema),
  buildRuntimeSandboxImages: contract(
    project.extend({
      snapshotId: id.optional(),
      services: z.array(z.string().min(1).max(64)).max(20).optional(),
    }),
    z.object({
      projectId: id,
      snapshotId: id.nullable().optional(),
      builtImages: z.record(z.string(), z.string()),
      errors: z.array(z.string()),
    }),
    true,
  ),
  saveRuntimeConfiguration: contract(
    project.extend({
      profileId: id,
      snapshotId: id.optional(),
      modelId: id.optional(),
      profile: z.record(z.string(), z.unknown()).optional(),
      expectedRevision: z.number().int().nonnegative(),
    }),
    d.runtimeConfigurationSchema,
    true,
  ),
  scenarios: contract(project, z.array(d.scenarioSchema)),
  createScenario: contract(
    project.extend({
      name: z.string().trim().min(1).max(100),
      steps: z.array(z.string().trim().min(1).max(10000)).min(1).max(30),
    }),
    d.scenarioSchema,
    true,
  ),
  saveScenario: contract(
    z.object({
      scenarioId: id,
      projectId: id.optional(),
      expectedRevision: z.number().int().positive(),
      name: z.string().trim().min(1).max(100),
      steps: z.array(z.string().trim().min(1).max(10000)).min(1).max(30),
    }),
    d.scenarioSchema,
    true,
  ),
  generateRuntimeScenario: contract(
    project.extend({
      snapshotId: id.optional(),
      modelId: id.optional(),
      goal: z.string().trim().max(500).optional(),
      repairSessionId: id.optional(),
    }),
    z.object({
      projectId: id,
      snapshotId: id.nullable().optional(),
      modelId: id.nullable().optional(),
      suggestedName: z.string(),
      generatorMode: z.enum(["AI_ASSISTED", "SYSTEM_STATIC"]),
      aiModelName: z.string().nullable().optional(),
      summary: z.string(),
      steps: z.array(
        z.object({
          id: z.string().optional(),
          service: z.string(),
          method: z.string(),
          path: z.string(),
          expectedStatus: z.number().int().optional(),
          rationale: z.string().optional(),
          source: z.string().optional(),
          environmentVariables: z.record(z.string(), z.string()).nullable().optional(),
          envHeaders: z
            .array(z.object({ name: z.string(), reference: z.string() }))
            .nullable()
            .optional(),
          bodyReference: z.string().nullable().optional(),
          allowClientError: z.boolean().nullable().optional(),
          headers: z.record(z.string(), z.string()).nullable().optional(),
          extract: z.record(z.string(), z.string()).nullable().optional(),
          journeyPhase: z.string().nullable().optional(),
        }),
      ),
      sampleInputs: z.record(z.string(), z.string()).nullable().optional(),
      inheritedEnvKeys: z.array(z.string()).nullable().optional(),
      runnableServices: z.array(z.string()).nullable().optional(),
      rejectedStepCount: z.number().int().nonnegative().optional(),
      rejectedSteps: z
        .array(
          z.union([
            z.string(),
            z.object({
              method: z.string().optional(),
              path: z.string().optional(),
              service: z.string().optional(),
            }),
          ]),
        )
        .optional(),
      adjustedStepCount: z.number().int().nonnegative().optional(),
    }),
    true,
  ),
  runtimeSessions: contract(project, z.array(d.runtimeSessionSchema)),
  studioState: contract(
    z.object({ sessionId: id }),
    z.object({
      topology: z
        .object({
          version: z.literal(1),
          blocks: z.array(
            z.object({
              service: z.string(),
              label: z.string(),
              canScale: z.boolean(),
              initiallyStopped: z.boolean(),
            }),
          ),
          connections: z.array(
            z.object({
              from: z.string(),
              to: z.string(),
              controllerService: z.string(),
              protocol: z.string(),
              initiallyStopped: z.boolean(),
            }),
          ),
        })
        .optional(),
      projectId: z.string().optional(),
      modelVersionId: z.string().optional(),
      sourceSnapshotId: z.string().optional(),
      serviceMappings: z.record(z.string(), z.string()).optional(),
      limits: z
        .object({
          memoryMiB: z.number().optional(),
          cpus: z.number().optional(),
          timeoutSeconds: z.number().optional(),
          sessionTimeoutSeconds: z.number().optional(),
          idleTimeoutSeconds: z.number().optional(),
          services: z
            .record(
              z.string(),
              z.object({
                runtime: z.string(),
                containerPort: z.number(),
                readinessPath: z.string(),
              }),
            )
            .optional(),
        })
        .optional(),
      receiptDigest: z.string().nullable().optional(),
      telemetryReceivedAt: z.string().nullable().optional(),
      receiptSignature: z.string().nullable().optional(),
      telemetry: z
        .object({
          observedAt: z.string(),
          // LIVE-05 additive frame identity issued by the backend (sequence + actionRevision).
          frameId: z.string().optional(),
          sequence: z.number().optional(),
          actionRevision: z.number().optional(),
          services: z.array(
            z.object({
              service: z.string(),
              replicas: z.number(),
              runningReplicas: z.number(),
              cpuQuotaPercent: z.number().nullable().optional(),
              cpuQuotaObservedPercent: z.number().nullable().optional(),
              cpuQuotaVerified: z.boolean().nullable().optional(),
              cpuQuotaError: z.string().nullable().optional(),
              stats: z.array(
                z.object({
                  containerId: z.string().nullable(),
                  cpu: z.string().nullable(),
                  memory: z.string().nullable(),
                  network: z.string().nullable(),

                  // Numeric normalization from the Runner (same docker stats frame as the strings above).

                  cpuPercent: z.number().nullable().optional(),

                  memoryUsedMiB: z.number().nullable().optional(),

                  memoryLimitMiB: z.number().nullable().optional(),

                  netRxBytes: z.number().nullable().optional(),

                  netTxBytes: z.number().nullable().optional(),
                }),
              ),
              logs: z.string(),
            }),
          ),
          spans: z.array(
            z
              .object({
                traceId: z.string(),
                spanId: z.string(),
                runtimeService: z.string(),
                operationName: z.string().nullable().optional(),
                circuitOpen: z.boolean().optional(),
                spanStatus: z.string().nullable().optional(),
                httpStatusCode: z.number().nullable().optional(),
                durationNanoseconds: z.string().nullable().optional(),
                parentSpanId: z.string().nullish(),
                startTimeUnixNano: z.string().nullish(),
                kind: z.union([z.string(), z.number()]).nullish(),
                scenarioStepId: z.string().nullish(),
                httpMethod: z.string().nullish(),
                route: z.string().nullish(),
              })
              .transform((span) => ({
                ...span,
                // Real Runner spans carry route/method labels instead of operationName; the simulation sets operationName.
                operationName:
                  span.operationName ??
                  (span.route
                    ? `${span.httpMethod ? `${span.httpMethod} ` : ""}${span.route}`
                    : null),
              })),
          ),
          interactions: z.array(
            z.object({
              traceId: z.string(),
              fromService: z.string(),
              toService: z.string(),
              parentSpanId: z.string(),
              childSpanId: z.string(),
            }),
          ),
          warnings: z.array(z.string()).optional(),
          probe: z
            .object({
              targetRps: z.number().optional(),
              rps: z.number(),
              requests: z.number(),
              errors: z.number(),
              errorRatePercent: z.number(),
              p50Ms: z.number().nullable().optional(),
              p95Ms: z.number().nullable().optional(),
              p99Ms: z.number().nullable().optional(),
              sentRps: z.number().optional(),
              sentRequests: z.number().int().optional(),
              backpressureDrops: z.number().int().optional(),
              routes: z
                .array(
                  z.object({
                    stepId: z.string(),
                    service: z.string(),
                    method: z.string(),
                    path: z.string(),
                    rps: z.number(),
                    requests: z.number(),
                    errors: z.number(),
                    errorRatePercent: z.number(),
                    p50Ms: z.number().nullable().optional(),
                    p95Ms: z.number().nullable().optional(),
                    p99Ms: z.number().nullable().optional(),
                  }),
                )
                .optional(),
            })
            .nullable()
            .optional(),
          serviceGraph: z
            .array(
              z.object({
                client: z.string(),
                server: z.string(),
                rps: z.number(),
                errorsPerSec: z.number(),
                errorRatePercent: z.number(),
                p95Ms: z.number().nullable().optional(),
                stale: z.boolean().optional(),
              }),
            )
            .nullish(),
        })
        .optional(),
      telemetryHistory: z
        .array(
          z.object({
            observedAt: z.string(),
            frameId: z.string().optional(),
            sequence: z.number().optional(),
            actionRevision: z.number().optional(),
            services: z
              .array(
                z.object({
                  service: z.string(),
                  replicas: z.number(),
                  runningReplicas: z.number(),
                  cpuQuotaPercent: z.number().nullable().optional(),
                  cpuQuotaObservedPercent: z.number().nullable().optional(),
                  cpuQuotaVerified: z.boolean().nullable().optional(),
                  cpuQuotaError: z.string().nullable().optional(),
                  stats: z
                    .array(
                      z.object({
                        containerId: z.string().nullable(),
                        cpu: z.string().nullable(),
                        memory: z.string().nullable(),
                        network: z.string().nullable(),

                        // Numeric normalization from the Runner (same docker stats frame as the strings above).

                        cpuPercent: z.number().nullable().optional(),

                        memoryUsedMiB: z.number().nullable().optional(),

                        memoryLimitMiB: z.number().nullable().optional(),

                        netRxBytes: z.number().nullable().optional(),

                        netTxBytes: z.number().nullable().optional(),
                      }),
                    )
                    .optional(),
                }),
              )
              .optional(),
            spanCount: z.number().optional(),
            errorSpanCount: z.number().optional(),
            probe: z.record(z.string(), z.unknown()).nullable().optional(),
            serviceGraph: z.array(z.record(z.string(), z.unknown())).optional(),
          }),
        )
        .optional(),
      snapshots: z
        .array(
          z.object({
            id: z.string(),
            sessionId: z.string(),
            sourceSnapshotId: z.string(),
            modelVersionId: z.string(),
            capturedAt: z.string(),
            explanation: z.string(),
            digest: z.string(),
            hasVideo: z.boolean().optional(),
          }),
        )
        .optional(),
      sessionId: id,
      interactive: z.boolean(),
      simulatedSandbox: z.boolean().optional(),
      services: z.array(z.string()),
      finishRequested: z.boolean().default(false),
      executionStatus: z.string(),
      queuePosition: z.number().int().positive().nullable().optional(),
      activeSlots: z.number().int().nonnegative().nullable().optional(),
      maxSlots: z.number().int().nonnegative().nullable().optional(),
      traceStatus: z.string().nullish(),
      traceQuality: z.string().nullish(),
      evidenceStatus: z.string().nullish(),
      mappingStatus: z.string().nullish(),
      capturedSpanCount: z.number().int().nonnegative().nullable().optional(),
      capacity: z
        .object({
          activeSessions: z.number().int().nonnegative().nullable().optional(),
          maxActiveSessions: z.number().int().nonnegative().nullable().optional(),
          availableSlots: z.number().int().nullable().optional(),
          queuedSessions: z.number().int().nonnegative().nullable().optional(),
          maxQueuedSessions: z.number().int().nonnegative().nullable().optional(),
          oldestWaitSeconds: z.number().int().nonnegative().nullable().optional(),
          allocationMode: z.string().nullable().optional(),
          atCapacity: z.boolean().nullable().optional(),
          queueFull: z.boolean().nullable().optional(),
          queuePosition: z.number().int().positive().nullable().optional(),
        })
        .nullish(),
      cleanupStatus: z.string(),
      actionsUsed: z.number().int().nonnegative().optional(),
      maxActions: z.number().int().positive().nullable().optional(),
      extraPodsUsed: z.number().int().nonnegative().optional(),
      maxExtraReplicas: z.number().int().nonnegative().nullable().optional(),
      minLoadRps: z.number().int().positive().nullable().optional(),
      prediction: z
        .object({
          predictedServices: z.array(z.string()),
          directServices: z.array(z.string()).optional(),
          cascadingServices: z.array(z.string()).optional(),
          rationale: z.string().optional(),
          lockedAt: z.string().optional(),
        })
        .nullish(),
      exerciseCriteria: z.record(z.string(), z.unknown()).nullish(),
      exerciseEvaluation: z
        .object({
          exerciseType: z.string(),
          predictionMode: z.string().optional(),
          predictionRequired: z.boolean(),
          predictionLocked: z.boolean(),
          predictedServices: z.array(z.string()),
          observedAffectedServices: z.array(z.string()),
          missingTargetActions: z.array(z.string()).optional(),
          upstreamDegradationObserved: z.boolean().optional(),
          impactDetails: z
            .array(
              z.object({
                service: z.string(),
                reasons: z.array(z.string()),
                errorDeltaPct: z.number().nullish(),
                p95DeltaMs: z.number().nullish(),
                replicasBefore: z.number().nullish(),
                replicasAfter: z.number().nullish(),
              }),
            )
            .optional(),
          impact: z
            .object({
              truePositives: z.array(z.string()),
              falsePositives: z.array(z.string()),
              falseNegatives: z.array(z.string()),
              precision: z.number(),
              recall: z.number(),
              f1Score: z.number(),
              tierEvaluation: z
                .object({
                  directObserved: z.array(z.string()).default([]),
                  cascadingObserved: z.array(z.string()).default([]),
                  directCorrect: z.array(z.string()).default([]),
                  cascadingCorrect: z.array(z.string()).default([]),
                  tierSwapped: z.array(z.string()).default([]),
                  tierAccuracy: z.number(),
                })
                .optional(),
            })
            .nullish(),
          scaleSummary: z
            .object({
              requiredLoadRps: z.number().nullish(),
              finalTargetRps: z.number().nullish(),
              finalActualRps: z.number().nullish(),
              p95BeforeMs: z.number().nullish(),
              p95AfterMs: z.number().nullish(),
              errorRateBeforePct: z.number().nullish(),
              errorRateAfterPct: z.number().nullish(),
              targets: z
                .array(
                  z.object({
                    service: z.string(),
                    requiredReplicas: z.number(),
                    observedReplicas: z.number().nullish(),
                    passed: z.boolean(),
                  }),
                )
                .default([]),
              actionsUsed: z.number().optional(),
              maxActions: z.number().nullish(),
              extraPodsUsed: z.number().optional(),
              maxExtraReplicas: z.number().nullish(),
            })
            .nullish(),
          outageSummary: z
            .object({
              errorRateBeforePct: z.number().nullish(),
              errorRateAfterPct: z.number().nullish(),
              p95BeforeMs: z.number().nullish(),
              p95AfterMs: z.number().nullish(),
              targets: z
                .array(
                  z.object({
                    service: z.string(),
                    requiredReplicas: z.number(),
                    observedReplicas: z.number().nullish(),
                    recovered: z.boolean(),
                  }),
                )
                .default([]),
              actionsUsed: z.number().optional(),
              maxActions: z.number().nullish(),
              mttrSeconds: z.number().nullish(),
            })
            .nullish(),
          cpuSummary: z
            .object({
              requiredLoadRps: z.number().nullish(),
              finalTargetRps: z.number().nullish(),
              finalActualRps: z.number().nullish(),
              p95BeforeMs: z.number().nullish(),
              p95AfterMs: z.number().nullish(),
              errorRateBeforePct: z.number().nullish(),
              errorRateAfterPct: z.number().nullish(),
              targets: z
                .array(
                  z.object({
                    service: z.string(),
                    initialCpuPercent: z.number(),
                    observedCpuPercent: z.number().nullish(),
                    restored: z.boolean(),
                  }),
                )
                .default([]),
              actionsUsed: z.number().optional(),
              maxActions: z.number().nullish(),
              mttrSeconds: z.number().nullish(),
            })
            .nullish(),
          rules: z.array(
            z.object({
              id: z.string(),
              label: z.string(),
              metric: z.string(),
              target: z.string(),
              operator: z.string(),
              threshold: z.number(),
              observedValue: z.number().nullish(),
              passed: z.boolean(),
              reason: z.string(),
            }),
          ),
          passedRules: z.number(),
          totalRules: z.number(),
          evaluated: z.boolean(),
          autoScorePercent: z.number(),
          passed: z.boolean(),
        })
        .nullish(),
      actions: z.array(
        z.object({
          actionId: z.string().uuid(),
          action: z.enum([
            "START",
            "STOP",
            "SCALE",
            "PAUSE",
            "RESUME",
            "THROTTLE_CPU",
            "SET_LOAD",
            "SET_ENV",
            "SWAP_VERSION",
          ]),
          service: z.string(),
          replicas: z.number().nullable().optional(),
          cpuPercent: z.number().int().min(10).max(100).nullable().optional(),
          targetRps: z.number().int().min(1).max(50).nullable().optional(),
          envKey: z.string().max(64).nullish(),
          envValue: z.string().max(256).nullish(),
          targetImage: z.string().max(256).nullish(),
          status: z.enum(["PENDING", "RUNNING", "CONFIRMED", "FAILED", "INTERRUPTED"]),
          requestedAt: z.string(),
          completedAt: z.string().nullable().optional(),
          errorCode: z.string().nullish(),
          errorMessage: z.string().nullish(),
          result: z
            .object({
              action: z.string(),
              service: z.string(),
              replicasBefore: z.number(),
              replicasAfter: z.number(),
              confirmed: z.boolean(),
              metricsBefore: z.record(z.string(), z.unknown()),
              metricsAfter: z.record(z.string(), z.unknown()),
            })
            .nullable()
            .optional(),
        }),
      ),
    }),
  ),
  studioAction: contract(
    z.object({
      sessionId: id,
      actionId: z.string().uuid(),
      action: z.enum([
        "START",
        "STOP",
        "SCALE",
        "PAUSE",
        "RESUME",
        "THROTTLE_CPU",
        "SET_LOAD",
        "SET_ENV",
        "SWAP_VERSION",
      ]),
      service: z.string().min(1),
      replicas: z.number().int().min(1).max(8).optional(),
      cpuPercent: z.number().int().min(10).max(100).optional(),
      targetRps: z.number().int().min(1).max(50).optional(),
      envKey: z
        .string()
        .regex(/^[A-Z][A-Z0-9_]{0,63}$/)
        .optional(),
      envValue: z.string().max(256).optional(),
      targetImage: z.string().min(10).max(256).optional(),
    }),
    z.unknown(),
    true,
  ),
  studioPrediction: contract(
    z.object({
      sessionId: id,
      predictedServices: z.array(z.string().min(1).max(128)).min(1).max(20),
      rationale: z.string().max(2000).optional(),
      directServices: z.array(z.string().min(1).max(128)).max(20).optional(),
      cascadingServices: z.array(z.string().min(1).max(128)).max(20).optional(),
    }),
    z.unknown(),
    true,
  ),
  studioFinish: contract(z.object({ sessionId: id }), z.unknown(), true),
  studioCapture: contract(
    z.object({
      sessionId: id,
      explanation: z.string().trim().min(1).max(4000),
      imageData: z.string().max(1500000).optional(),
      videoData: z.string().max(5050000).optional(),
      observedAt: z.string().max(100).optional(),
      frameId: z.string().max(128).optional(),
      videoFirstObservedAt: z.string().max(100).optional(),
      videoLastObservedAt: z.string().max(100).optional(),
      videoFirstFrameId: z.string().max(128).optional(),
      videoLastFrameId: z.string().max(128).optional(),
    }),
    z.record(z.string(), z.unknown()),
    true,
  ),
  studioSnapshot: contract(
    z.object({ sessionId: id, snapshotId: id }),
    z.record(z.string(), z.unknown()),
  ),
  studioReceipt: contract(z.object({ sessionId: id }), z.record(z.string(), z.unknown())),
  runtimeSession: contract(z.object({ sessionId: id }), d.runtimeSessionSchema),
  startRuntime: contract(
    project.extend({
      interactiveStudio: z.boolean().optional(),
      snapshotId: id,
      scenarioId: id,
      modelId: id.optional(),
      assignmentId: id.optional(),
      scenarioName: z.string().optional(),
      steps: z
        .array(
          z.object({
            id: z.string().optional(),
            title: z.string().optional(),
            service: z.string().optional(),
            serviceId: z.string().optional(),
            method: z.string(),
            path: z.string(),
            expectedStatus: z.union([z.number(), z.string()]).optional(),
            status: z.union([z.number(), z.string()]).optional(),
          }),
        )
        .optional(),
      configurationRevision: z
        .number()
        .int()
        .nonnegative()
        .transform((v) => Math.max(1, v)),
      scenarioRevision: z
        .number()
        .int()
        .nonnegative()
        .transform((v) => Math.max(1, v)),
      environment: z
        .record(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/), z.string().max(16000))
        .refine((v) => Object.keys(v).length <= 64)
        .optional(),
      infrastructureActions: z
        .array(
          z.object({
            action: z.enum(["STOP", "START", "SCALE"]),
            service: z.string().min(1).max(128),
            replicas: z.number().int().min(1).max(8).optional(),
          }),
        )
        .min(1)
        .max(8)
        .optional(),
      approved: z.literal(true).default(true),
    }),
    d.runtimeSessionSchema,
    true,
  ),
  stopRuntime: contract(
    z.object({ sessionId: id, action: z.enum(["cancel", "terminate"]) }),
    d.runtimeSessionSchema,
    true,
  ),
  impact: contract(z.object({ modelId: id, targetId: id }), d.impactSchema),
  explain: contract(
    z.object({
      modelId: id,
      elementId: id,
      relationshipId: id.optional(),
      explanationScope: z.enum(["ELEMENT", "RELATIONSHIP", "CHANGE_IMPACT"]).optional(),
      userQuestion: z.string().trim().max(1000).optional(),
      forceRefresh: z.boolean().optional(),
      locale: z.enum(["en", "vi"]).optional(),
    }),
    d.explanationSchema,
    true,
  ),
  workspaces: contract(nothing, z.array(d.workspaceSchema)),
  createWorkspace: contract(
    z.object({
      code: z.string().trim().min(1).max(50),
      passkey: z.string().trim().regex(/^[A-Za-z0-9_-]{4,32}$/).optional(),
      name: z.string().trim().min(1).max(255),
      description: z.string().max(5000).optional(),
    }),
    d.workspaceSchema,
    true,
  ),
  updateWorkspace: contract(
    z.object({
      workspaceId: id,
      name: z.string().trim().min(1).max(255),
      description: z.string().max(5000).optional(),
      status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
      coursePauseReason: z.string().trim().min(1).max(500).optional(),
      courseResumeAt: z.string().datetime({ offset: true }).optional(),
      coursePauseNote: z.string().max(5000).optional(),
    }),
    d.workspaceSchema,
    true,
  ),
  archiveWorkspace: contract(z.object({ workspaceId: id }), d.workspaceSchema, true),
  addWorkspaceMember: contract(
    z.object({
      workspaceId: id,
      email: z.string().trim().email(),
      memberRole: z.enum(["STUDENT", "LECTURER"]),
    }),
    d.workspaceSchema,
    true,
  ),
  batchWorkspaceMembers: contract(
    z.object({ workspaceId: id, emails: z.array(z.string().email()).min(1).max(200) }),
    z.object({
      addedCount: z.number(),
      addedEmails: z.array(z.string()),
      alreadyMemberEmails: z.array(z.string()),
      notFoundEmails: z.array(z.string()),
      invalidFormatEmails: z.array(z.string()).optional(),
    }),
    true,
  ),
  workspaceProjects: contract(z.object({ workspaceId: id }), z.array(d.projectSchema)),
  createReferenceProject: contract(
    z.object({ workspaceId: id, name: z.string().trim().min(1).max(255) }),
    d.projectSchema,
    true,
  ),
  publishReference: contract(
    z.object({ workspaceId: id, projectId: id, snapshotId: id }),
    d.snapshotSchema,
    true,
  ),
  removeWorkspaceMember: contract(
    z.object({ workspaceId: id, userId: id }),
    d.workspaceSchema,
    true,
  ),
  createAssignment: contract(
    z.object({
      workspaceId: id,
      title: z.string().trim().min(1).max(255),
      description: z.string().max(10000).optional(),
      dueAt: z.string().datetime({ offset: true }).nullable(),
      labMode: z.enum(["LEGACY", "THEORY_ONLY", "THEORY_QUIZ", "THEORY_QUIZ_STUDIO"]).optional(),
      requiredDiagramTypes: z.array(z.string()).max(10),
      ruleSetVersion: z.string().trim().min(1).max(50).optional(),
      requireRuntimeTrace: z.boolean(),
      aiPolicy: z
        .union([z.record(z.string(), z.unknown()), z.string().max(4000)])
        .nullable()
        .optional(),
      labOrder: z.number().int().positive().optional(),
      referenceModelId: id.optional(),
      clearReferenceSource: z.boolean().optional(),
    }),
    d.assignmentSchema,
    true,
  ),
  assignments: contract(z.object({ workspaceId: id }), z.array(d.assignmentSchema)),
  updateAssignment: contract(
    z.object({
      workspaceId: id,
      assignmentId: id,
      title: z.string().trim().min(1).max(255),
      description: z.string().max(10000),
      dueAt: z.string().datetime({ offset: true }).nullable(),
      labMode: z.enum(["LEGACY", "THEORY_ONLY", "THEORY_QUIZ", "THEORY_QUIZ_STUDIO"]).optional(),
      requiredDiagramTypes: z.array(z.string()).max(10),
      ruleSetVersion: z.string().trim().min(1).max(50).optional(),
      requireRuntimeTrace: z.boolean(),
      aiPolicy: z
        .union([z.record(z.string(), z.unknown()), z.string().max(4000)])
        .nullable()
        .optional(),
      labOrder: z.number().int().positive().optional(),
      referenceModelId: id.optional(),
      clearReferenceSource: z.boolean().optional(),
    }),
    d.assignmentSchema,
    true,
  ),
  deleteAssignment: contract(z.object({ workspaceId: id, assignmentId: id }), ok, true),
  referenceVersions: contract(
    z.object({ workspaceId: id }),
    z.array(z.object({ id, workspaceId: id, snapshot: d.snapshotSchema, model: d.modelSchema })),
  ),
  submissions: contract(z.object({ workspaceId: id.optional() }), z.array(d.submissionSchema)),
  workspaceSubmissions: contract(
    z.object({
      workspaceId: id,
      reviewStatus: z.string().optional(),
      labOutcome: z.string().optional(),
    }),
    z.array(d.submissionSchema),
  ),
  assignmentSubmissions: contract(
    z.object({
      workspaceId: id,
      assignmentId: id,
      reviewStatus: z.string().optional(),
      labOutcome: z.string().optional(),
    }),
    z.array(d.submissionSchema),
  ),
  submission: contract(z.object({ submissionId: id }), d.submissionSchema),
  submit: contract(
    z.object({
      assignmentId: id,
      projectId: id.optional(),
      modelId: id.optional(),
      snapshotId: id.optional(),
      diagramVersionId: id.optional(),
      evaluationRunId: id.nullable().optional(),
      runtimeSessionId: id.nullable(),
      submissionNotes: z.string().max(20000).optional(),
      studentSnapshots: z.array(d.studentSnapshotSchema).optional(),
      theoryAnswers: z
        .array(
          z.object({
            sectionId: z.string().max(64).optional(),
            title: z.string().max(255).optional(),
            answer: z.string().max(20000),
          }),
        )
        .optional(),
    }),
    d.submissionSchema,
    true,
  ),
  feedback: contract(
    z.object({
      submissionId: id,
      modelId: id,
      text: z.string().trim().min(1).max(5000),
      elementId: id.nullable().optional(),
      relationshipId: id.nullable().optional(),
    }),
    d.submissionSchema,
    true,
  ),
  updateFeedback: contract(
    z.object({ submissionId: id, feedbackId: id, text: z.string().trim().min(1).max(5000) }),
    d.submissionSchema,
    true,
  ),
  deleteFeedback: contract(
    z.object({ submissionId: id, feedbackId: id }),
    d.submissionSchema,
    true,
  ),
  accounts: contract(nothing, z.array(d.accountSchema)),
  createAccount: contract(
    z.object({
      fullName: z.string().trim().min(1).max(255),
      email: z.string().trim().email(),
      password: z.string().min(8).max(100).optional(),
      role: z.enum(["student", "lecturer", "admin"]),
    }),
    d.accountSchema,
    true,
  ),
  setAccountLock: contract(z.object({ accountId: id, locked: z.boolean() }), d.accountSchema, true),
  setAccountRole: contract(
    z.object({ accountId: id, role: z.enum(["student", "lecturer", "admin"]) }),
    d.accountSchema,
    true,
  ),
  setAccountPassword: contract(
    z.object({ accountId: id, password: z.string().min(6).max(100) }),
    d.accountSchema,
    true,
  ),
  forceStopRuntimeSession: contract(
    z.object({ sessionId: id }),
    z.record(z.string(), z.unknown()),
    true,
  ),
  integrations: contract(nothing, z.array(d.integrationSchema)),
  configureIntegration: contract(
    z.object({
      integrationId: id,
      enabled: z.boolean(),
      expectedRevision: z.number().int().positive(),
    }),
    d.integrationSchema,
    true,
  ),
  testIntegration: contract(
    z.object({ integrationId: id }),
    z.object({
      id: z.string(),
      name: z.string(),
      enabled: z.boolean(),
      reachable: z.boolean(),
      status: z.string(),
      probeCode: z.string().optional(),
      httpStatus: z.number().optional(),
      latencyMs: z.number(),
      message: z.string(),
      checkedAt: z.string(),
    }),
    true,
  ),
  profiles: contract(nothing, z.array(d.profileSchema)),
  configureProfile: contract(
    z.object({
      profileId: id,
      memoryMiB: z.number().int().min(64).max(2048).optional(),
      cpus: z.number().positive().max(4).optional(),
      timeoutSeconds: z.number().int().positive().max(300).optional(),
      enabled: z.boolean(),
      expectedRevision: z.number().int().positive(),
    }),
    d.profileSchema,
    true,
  ),
  audit: contract(nothing, z.array(d.auditSchema)),
  adminJobs: contract(nothing, z.array(d.analysisJobSchema)),
  adminAiUsage: contract(
    nothing,
    z.object({
      eventsAvailable: z.boolean().optional(),
      events: z
        .array(
          z.object({
            requestId: z.string(),
            recordedAt: z.string(),
            source: z.string(),
            provider: z.string(),
            model: z.string(),
            inputTokens: z.number(),
            outputTokens: z.number(),
            userId: z.string().nullable(),
            userName: z.string().nullable(),
            userEmail: z.string().nullable(),
          }),
        )
        .optional(),
      status: z.enum(["AVAILABLE", "UNAVAILABLE"]),
      updatedAt: z.string(),
      message: z.string().nullable(),
      providers: z.array(
        z.object({
          provider: z.enum(["openai", "gemini"]),
          model: z.string().nullable(),
          usage: z
            .object({
              inputTokens: z.number().int().nonnegative(),
              outputTokens: z.number().int().nonnegative(),
              requestCount: z.number().int().nonnegative(),
            })
            .nullable(),
          geminiQuota: z
            .object({
              scope: z.literal("project"),
              samples: z.array(
                z.object({
                  model: z.string(),
                  metric: z.string(),
                  limitName: z.string(),
                  kind: z.enum(["limit", "usage"]),
                  value: z.number(),
                  measuredAt: z.string(),
                  startTime: z.string().optional(),
                }),
              ),
              partial: z.boolean(),
            })
            .nullable()
            .optional(),
          providerDataMessage: z.string().nullable().optional(),
          providerStatusCode: z.string().nullable().optional(),
          providerDataUpdatedAt: z.string().nullable().optional(),
          providerUsage: z
            .object({
              scope: z.literal("project"),
              inputTokens: z.number().nonnegative(),
              outputTokens: z.number().nonnegative(),
              requestCount: z.number().nonnegative(),
              startTime: z.string(),
              endTime: z.string(),
            })
            .nullable()
            .optional(),
          coverage: z
            .object({
              java: z.enum(["OBSERVED", "UNKNOWN"]),
              next: z.enum(["OBSERVED", "UNKNOWN"]),
            })
            .optional(),
          limits: z
            .object({
              scope: z.literal("project"),
              models: z.array(
                z.object({
                  model: z.string(),
                  requestsPerMinute: z.number().nullable(),
                  tokensPerMinute: z.number().nullable(),
                }),
              ),
            })
            .nullable(),
          cost: z
            .object({
              scope: z.literal("project"),
              amount: z.number(),
              currency: z.string(),
              startTime: z.string(),
              endTime: z.string(),
            })
            .nullable(),
          balance: z.unknown().nullable(),
          status: z.enum(["AVAILABLE", "UNAVAILABLE"]),
          message: z.string().nullable(),
        }),
      ),
    }),
  ),
  adminHealth: contract(
    z.object({ refresh: z.boolean().optional() }),
    z.object({
      status: z.enum(["UP", "DEGRADED", "UNKNOWN"]),
      checkedAt: z.string(),
      scope: z.string(),
      checks: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          status: z.enum(["UP", "DOWN", "WARNING", "UNKNOWN", "DISABLED"]),
          latencyMs: z.number().nullable(),
          message: z.string(),
          action: z.string().nullable(),
        }),
      ),
      jvm: z.object({
        usedBytes: z.number(),
        maxBytes: z.number(),
        uptimeSeconds: z.number(),
        threadCount: z.number().optional(),
        gcCount: z.number().optional(),
        gcTimeMs: z.number().optional(),
      }),
      storage: z.object({ totalBytes: z.number().optional(), freeBytes: z.number().optional() }),
      hikariPool: z
        .object({
          activeConnections: z.number(),
          idleConnections: z.number(),
          threadsAwaitingConnection: z.number(),
          totalConnections: z.number(),
          maximumPoolSize: z.number(),
        })
        .optional(),
      sseTelemetry: z
        .object({
          activeStreams: z.number(),
          totalSubscribers: z.number(),
          maxGlobalSubscribers: z.number(),
        })
        .optional(),
    }),
  ),
  adminRuntimeHealth: contract(
    nothing,
    z.object({
      surveyReadiness: z.string(),
      runnerMode: z.string(),
      configuredOciRuntime: z.string(),
      effectiveOciRuntime: z.string(),
      dockerReachable: z.boolean(),
      gvisorAvailable: z.boolean(),
      sandboxRegistryConfigured: z.boolean(),
      activeSessions: z.number(),
      queuedSessions: z.number(),
      maxActiveSessions: z.number(),
      maxQueuedSessions: z.number(),
      diskFreeMiB: z.number(),
      diskTotalMiB: z.number(),
      diskLowWarning: z.boolean(),
      orphansReapedTotal: z.number(),
      abandonedReapedTotal: z.number(),
      staleDispatchesReapedTotal: z.number(),
      oldestQueuedWaitSeconds: z.number().optional(),
      alertsConfigured: z.boolean().optional(),
      warnings: z.array(z.string()),
      allocationMode: z.string().optional(),
      workerNodeCount: z.number().optional(),
      hostCpuCores: z.number().optional(),
      hostRamTotalMiB: z.number().optional(),
      hostRamAvailableMiB: z.number().optional(),
      estimatedSmoothUsers: z.number().optional(),
      estimatedMaxUsers: z.number().optional(),
      perUserCpuCores: z.number().optional(),
      perUserRamMiB: z.number().optional(),
    }),
  ),
  adminSweepOrphans: contract(
    nothing,
    z.object({
      status: z.string().optional(),
      orphansRemoved: z.number(),
      diskPruned: z.boolean(),
      health: z.record(z.string(), z.unknown()).optional(),
    }),
    true,
  ),
  platformSummary: contract(
    nothing,
    z.object({
      health: z.enum(["available", "degraded", "unknown"]),
      liveHealthStatus: z.string().optional(),
      message: z.string(),
      projects: z.number().int().nonnegative(),
      users: z.number().int().nonnegative(),
      runningSessions: z.number().int().nonnegative(),
      queuedSessions: z.number().int().nonnegative().optional(),
      analysisJobs: z.number().int().nonnegative(),
      activeLecturers: z.number().int().nonnegative().optional(),
      activeStudents: z.number().int().nonnegative().optional(),
      pendingVerificationUsers: z.number().int().nonnegative().optional(),
      lockedUsers: z.number().int().nonnegative().optional(),
      totalGuidedLabs: z.number().int().nonnegative().optional(),
    }),
  ),
} as const;
export type Operation = keyof typeof contracts;
export type Request<K extends Operation> = z.infer<(typeof contracts)[K]["input"]>;
export type Response<K extends Operation> = z.infer<(typeof contracts)[K]["output"]>;
export interface ApiAdapter {
  readonly mode: "mock" | "backend";
  execute<K extends Operation>(
    operation: K,
    input: Request<K>,
    signal?: AbortSignal,
  ): Promise<Response<K>>;
}
export function isOperation(value: string): value is Operation {
  return Object.hasOwn(contracts, value);
}
