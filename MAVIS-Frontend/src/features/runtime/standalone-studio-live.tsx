"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Lock,
  RefreshCw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState, LoadingState } from "@/components/shared/request-state";
import { RequireSession } from "@/features/auth/access";
import { resolveLabTier } from "@/features/assignments/requirements";
import { useApi, useApiMutation, useApiQuery, useSession } from "@/hooks/use-api";
import type { Response } from "@/lib/api/contracts";
import { ApiError } from "@/lib/errors/api-error";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import { api } from "@/lib/mainflow-api";
import { useLocale } from "@/lib/i18n/locale-context";
import {
  isUuidSegment,
  PublishCourseLab,
  useAutoConfigureStudio,
  useCourseSetup,
  usePublishedCourse,
  useRuntimeSetupReadiness,
  useStartLabStudioSession,
  useStudentLabContext,
  useStudentLabStudioSessions,
} from "@/features/workspaces/course-access";
import { hasPassedInlineQuiz } from "@/features/courses/chapter-quiz-runner";
import {
  classifyStudioCapacityError,
  describeStudioTraceCoverage,
  getStudioCapacityCopy,
  getStudioCapacitySnapshotCopy,
  getStudioTraceCoverageCopy,
  readStudioCapacitySnapshot,
} from "./studio-live-status";
import { expandModuleFlowItems, resolveModuleFlowKind } from "@/features/courses/module-steps";
import type { OutlineItemData } from "@/features/courses/java-coursera-curriculum-data";
import { LiveStudioWorkbench, type LiveStudioAuthoringProps } from "./live-studio-workbench";
import {
  buildStudentExerciseInstructions,
  extractRepoEndpointOptions,
  resolveModelServiceEdges,
  smartPickBaselineEndpoint,
  smartPickCoveringEndpoints,
  type AuthorBlockChipId,
  type DeclarativeRuleInput,
  type DerivedExerciseFromDemo,
  type ExerciseTypeKey,
  type PredictionMode,
  type StudioGoalId,
  type TargetChangeAction,
} from "./studio-authoring-helpers";

import {
  buildStudioLiveHref,
  parseStudioTopology,
  type StudioExerciseView,
  type StudioTopology,
} from "@/lib/runtime/studio-links";

export { buildStudioLiveHref, parseStudioTopology, type StudioExerciseView, type StudioTopology };

function safeRelativeHref(raw: string | null, fallback: string) {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : fallback;
}

function studioPreparationErrorCopy(
  error: unknown,
  locale: "en" | "vi",
  t: (en: string, vi: string) => string,
): string {
  const detail = getLocalizedErrorMessage(error, locale);
  const code = error instanceof ApiError ? error.code : undefined;
  if (
    code === "GITHUB_IMPORT" ||
    code === "ZIP_INVALID_OR_CORRUPT" ||
    code === "ZIP_EMPTY_OR_NO_SOURCES" ||
    code === "ANALYSIS_PARSE_FAILED"
  ) {
    return t(
      `The imported repository could not be prepared for Docker Studio. ${detail} Check the repository's Docker Compose/Dockerfile and import it again.`,
      `Repository đã nhập không thể chuẩn bị cho Docker Studio. ${detail} Hãy kiểm tra Docker Compose/Dockerfile của repository rồi nhập lại.`,
    );
  }
  if (
    code === "DOCKER_DAEMON_UNAVAILABLE" ||
    code === "SANDBOX_IMAGE_MISSING" ||
    code === "RUNTIME_EXECUTION_FAILED" ||
    code === "STUDIO_TOPOLOGY_MISSING" ||
    code === "PREFLIGHT_FAILED"
  ) {
    return t(
      `Docker Studio preparation failed for this imported repository. ${detail} Fix the Docker/runtime issue, then click Retry.`,
      `Không thể chuẩn bị Docker Studio cho repository đã nhập. ${detail} Hãy xử lý lỗi Docker/runtime rồi bấm Thử lại.`,
    );
  }
  return detail;
}

function StandaloneStudioContent() {
  const { locale, t } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const client = useApi();
  const cache = useQueryClient();
  const session = useSession();
  const updateAssignment = useApiMutation("updateAssignment", { suppressToast: true });
  const stopRuntime = useApiMutation("stopRuntime", { suppressToast: true });
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportTitle, setExportTitle] = useState("");
  const [exportDescription, setExportDescription] = useState("");
  const [playtesting, setPlaytesting] = useState(false);
  const [returningToAuthor, setReturningToAuthor] = useState(false);
  const freshPlaytestTriggeredRef = useRef(false);

  const workspaceId = params?.get("workspace") ?? "";
  const assignmentId = params?.get("assignment") ?? "";
  const requestedMode = params?.get("mode");
  const studioFlow = params?.get("studioFlow") ?? "";
  const milestoneName = params?.get("milestone") ?? "this milestone";
  const isCurriculumStudioFlow = studioFlow === "curriculum";
  const isFreshPlaytest = Boolean(params?.get("playtest") === "fresh");
  const initialSessionParam = params?.get("session") ?? "";

  // Course availability can change while a student is working in Studio Live.
  // Keep the status fresh so the runtime surface is immediately made read-only
  // when a lecturer temporarily pauses the course.
  const workspaces = useApiQuery("workspaces", {}, { refreshMs: 20_000 });
  const workspace = workspaces.data?.find((item) => item.id === workspaceId);
  const canManage = workspace?.myRole === "LECTURER" || session.data?.user?.role === "admin";
  const isAuthorMode = Boolean(canManage && requestedMode !== "student");
  // Lecturers/admins may still Playtest (?mode=student) while a course is paused (INACTIVE); only students are locked out.
  const courseIsPaused = !canManage && workspace?.status === "INACTIVE";

  useEffect(() => {
    const refreshCourseAvailability = () => void workspaces.refetch();
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refreshCourseAvailability();
    };
    window.addEventListener("focus", refreshCourseAvailability);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.removeEventListener("focus", refreshCourseAvailability);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [workspaces]);

  const requestedReturnTo = params?.get("returnTo") ?? null;
  const defaultReturnTo = isAuthorMode
    ? workspaceId && assignmentId
      ? `/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(assignmentId)}&tab=studio`
      : "/workspaces"
    : workspaceId
      ? canManage
        ? `/workspace-overview?workspace=${encodeURIComponent(workspaceId)}`
        : `/roadmap?workspace=${encodeURIComponent(workspaceId)}`
      : "/courses";
  const courseBackHref = isAuthorMode
    ? safeRelativeHref(requestedReturnTo, defaultReturnTo)
    : canManage
      ? requestedReturnTo && !requestedReturnTo.includes("step=3")
        ? safeRelativeHref(requestedReturnTo, defaultReturnTo)
        : defaultReturnTo
      : requestedReturnTo &&
          (requestedReturnTo.startsWith("/roadmap") || requestedReturnTo.startsWith("/courses"))
        ? safeRelativeHref(requestedReturnTo, defaultReturnTo)
        : defaultReturnTo;
  const returnHref = safeRelativeHref(requestedReturnTo, defaultReturnTo);
  const publishHref = isCurriculumStudioFlow
    ? returnHref
    : workspaceId && assignmentId
      ? `/workspace-overview?workspace=${encodeURIComponent(workspaceId)}&view=course-authoring&flowStep=arrange`
      : returnHref;
  const submitHref =
    workspaceId && assignmentId
      ? `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(assignmentId)}&step=3#lab-submit`
      : returnHref;

  // Lecturer / Author data
  const assignments = useApiQuery(
    "assignments",
    { workspaceId },
    { enabled: Boolean(workspaceId && isAuthorMode) },
  );
  const assignment = assignments.data?.find((item) => item.id === assignmentId);
  const exercise = useQuery({
    queryKey: ["api", "studio-exercise", workspaceId, assignmentId],
    queryFn: ({ signal }) =>
      api<StudioExerciseView | null>(
        `workspaces/${workspaceId}/course-labs/${assignmentId}/studio-exercise`,
        { signal },
      ),
    enabled: Boolean(workspaceId && assignmentId && isAuthorMode),
    retry: false,
  });
  const TRANSIENT_RUNTIME_PROFILE_KEYS = new Set([
    "detectedServices",
    "composeServices",
    "servicePorts",
    "serviceStacks",
    "detectedEndpoints",
    "databaseChecks",
    "requiredEnvVars",
    "runnerIssues",
    "infrastructureServices",
    "serviceHealthPaths",
    "serviceHealthConfidence",
    "serviceHealthReasons",
    "sandboxComposeYaml",
    "sandboxComposeChanges",
    "unresolvableRunnerIssues",
    "recommendedServiceMappings",
    "modelServiceNames",
    "localImageBuildAvailable",
    "configuredSecretKeys",
  ]);

  function stripTransientRuntimeProfile(profile: Record<string, unknown> | undefined) {
    if (!profile) return {};
    return Object.fromEntries(
      Object.entries(profile).filter(([key]) => !TRANSIENT_RUNTIME_PROFILE_KEYS.has(key)),
    );
  }

  const setup = useCourseSetup(isAuthorMode ? workspaceId : "");
  const autoStudio = useAutoConfigureStudio(workspaceId, assignmentId);

  // Student data
  const studentContext = useStudentLabContext(
    workspaceId,
    assignmentId,
    Boolean(workspaceId && assignmentId && !workspaces.isPending && !isAuthorMode),
  );
  const publishedCourse = usePublishedCourse(
    workspaceId,
    Boolean(workspaceId && assignmentId && !workspaces.isPending && !isAuthorMode),
  );

  // Shared Lab Studio sessions & mutations
  const startStudio = useStartLabStudioSession(workspaceId, assignmentId);
  const labSessions = useStudentLabStudioSessions(
    workspaceId,
    assignmentId,
    Boolean(workspaceId && assignmentId),
  );

  const courseReference = setup.data?.reference;
  const projectId = isAuthorMode
    ? (assignment?.referenceSource?.projectId ??
      exercise.data?.runtimeProjectId ??
      courseReference?.projectId ??
      null)
    : (studentContext.data?.assignment?.referenceSource?.projectId ??
      studentContext.data?.referenceArchitecture?.projectId ??
      null);

  const readiness = useRuntimeSetupReadiness(isAuthorMode ? projectId : null);
  const runtimeConfig = useApiQuery(
    "runtimeConfiguration",
    { projectId: projectId ?? "" },
    { enabled: Boolean(isAuthorMode && projectId) },
  );
  const projectSessions = useApiQuery(
    "runtimeReadSessions",
    { projectId: projectId ?? "" },
    { enabled: Boolean(isAuthorMode && projectId) },
  );

  const [selectedSessionId, setSelectedSessionId] = useState(initialSessionParam);
  // Keep ?session= synced in the URL so F5 reloads reconnect to a newly started/selected session instead of a stale cancelled one.
  const selectSession = (nextId: string) => {
    setSelectedSessionId(nextId);
    if (typeof window !== "undefined" && nextId) {
      const url = new URL(window.location.href);
      if (url.searchParams.get("session") !== nextId) {
        url.searchParams.set("session", nextId);
        window.history.replaceState(
          window.history.state,
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
      }
    }
  };
  const [visualSaved, setVisualSaved] = useState(false);
  const [visualError, setVisualError] = useState<unknown>(null);
  const [conflictActiveSessionId, setConflictActiveSessionId] = useState<string | null>(null);
  const [cooldownRemainingSec, setCooldownRemainingSec] = useState(0);

  useEffect(() => {
    if (cooldownRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownRemainingSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownRemainingSec]);

  const handleStartStudioError = (cause: unknown) => {
    const normalizedCode = cause instanceof ApiError ? cause.code : undefined;
    const details = cause instanceof ApiError ? cause.details : undefined;
    const rawMessage = cause instanceof Error ? cause.message : String(cause);
    const activeId =
      typeof details?.["activeSessionId"] === "string" && details["activeSessionId"]
        ? details["activeSessionId"]
        : null;
    if (
      normalizedCode === "USER_ACTIVE_SESSION_LIMIT" ||
      /another lab|USER_ACTIVE_SESSION_LIMIT|already have an active Studio Live session/i.test(
        rawMessage,
      )
    ) {
      startStudio.reset();
      setConflictActiveSessionId(activeId);
      setVisualError(cause);
      return;
    }
    if (
      normalizedCode === "RUN_COOLDOWN_ACTIVE" ||
      /RUN_COOLDOWN_ACTIVE|cooldown/i.test(rawMessage)
    ) {
      startStudio.reset();
      const rawRetry =
        cause instanceof ApiError && typeof cause.retryAfter === "number"
          ? cause.retryAfter
          : Number(details?.["retryAfterSeconds"]);
      if (Number.isFinite(rawRetry) && rawRetry > 0) {
        setCooldownRemainingSec(Math.ceil(rawRetry));
      }
      setVisualError(cause);
      return;
    }
    const explicitNonSwallowedCodes = new Set([
      "STUDIO_QUEUE_FULL",
      "STUDIO_CAPACITY_FULL",
      "SANDBOX_IMAGE_MISSING",
      "PREFLIGHT_FAILED",
      "RUNTIME_QUIZ_REQUIRED",
      "INLINE_QUIZ_REQUIRED",
      "STUDIO_TOPOLOGY_MISSING",
      "RUNTIME_PROFILE_INVALID",
      "WORKSPACE_INACTIVE",
      "WORKSPACE_ARCHIVED",
      "PREREQUISITE_LOCKED",
    ]);
    if (
      (normalizedCode && explicitNonSwallowedCodes.has(normalizedCode)) ||
      /Studio Live queue is full|STUDIO_CAPACITY_FULL|all .*Studio.*slots are busy/i.test(
        rawMessage,
      )
    ) {
      startStudio.reset();
      setVisualError(cause);
      return;
    }
    const isOptimisticRace =
      cause instanceof ApiError &&
      cause.status === 409 &&
      !normalizedCode &&
      /version has changed|simultaneous|concurrent/i.test(rawMessage);
    if (isOptimisticRace) {
      startStudio.reset();
      void labSessions.refetch();
      return;
    }
    startStudio.reset();
    setVisualError(cause);
  };

  const previewTopology = useMemo(() => {
    if (!isAuthorMode) return undefined;
    const base =
      parseStudioTopology(runtimeConfig.data?.profile?.["studioTopology"]) ??
      parseStudioTopology(readiness.data?.topology);
    if (!base) return undefined;
    if (exercise.isPending && !exercise.data) {
      return {
        ...base,
        blocks: base.blocks.map((b) => ({ ...b, initiallyStopped: false })),
        connections: base.connections.map((c) => ({ ...c, initiallyStopped: false })),
      };
    }
    if (!exercise.data?.initialState) return base;
    const stoppedSvcs = new Set(exercise.data.initialState.stoppedServices ?? []);
    const stoppedCtrls = new Set(exercise.data.initialState.stoppedControllers ?? []);
    return {
      ...base,
      blocks: base.blocks.map((b) => ({
        ...b,
        initiallyStopped: stoppedSvcs.has(b.service),
      })),
      connections: base.connections.map((c) => ({
        ...c,
        initiallyStopped: stoppedCtrls.has(c.controllerService),
      })),
    };
  }, [
    isAuthorMode,
    runtimeConfig.data?.profile,
    readiness.data?.topology,
    exercise.isPending,
    exercise.data,
  ]);
  const infrastructureServices = useMemo(() => {
    const raw = runtimeConfig.data?.profile?.["infrastructureServices"];
    if (!Array.isArray(raw)) return [] as string[];
    return Array.from(
      new Set(raw.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean)),
    );
  }, [runtimeConfig.data?.profile]);

  const displayTopology = useMemo(() => {
    if (!previewTopology) return undefined;
    // Hide read-only DB/cache/broker infrastructure containers from 3D Studio Blueprint so it matches Live Docker 1-to-1.
    const infraSet = new Set(infrastructureServices);
    const isHiddenInfra = (svc: string) =>
      infraSet.has(svc) ||
      /(postgres|mysql|mariadb|mongo|redis|rabbitmq|kafka|zookeeper|nats|memcached|minio|elasticsearch|broker|-db$)/i.test(
        svc,
      );
    const appBlocks = previewTopology.blocks.filter((b) => !isHiddenInfra(b.service));
    if (appBlocks.length === 0) return previewTopology;
    const kept = new Set(appBlocks.map((b) => b.service));
    return {
      ...previewTopology,
      blocks: appBlocks,
      connections: (previewTopology.connections ?? []).filter(
        (c) => kept.has(c.from) && kept.has(c.to),
      ),
    };
  }, [previewTopology, infrastructureServices]);

  const previewModelId =
    runtimeConfig.data?.modelId ??
    assignment?.referenceSource?.modelId ??
    exercise.data?.runtimeModelId ??
    courseReference?.modelId ??
    studentContext.data?.assignment?.referenceSource?.modelId ??
    undefined;
  const previewServiceMappings = useMemo(() => {
    const raw = runtimeConfig.data?.profile?.["serviceMappings"];
    if (!raw || typeof raw !== "object") return undefined;
    const entries = Object.entries(raw as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0,
    );
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }, [runtimeConfig.data?.profile]);
  const authorReferenceModel = useApiQuery(
    "model",
    { modelId: previewModelId ?? "", projectId: projectId ?? "" },
    { enabled: Boolean(isAuthorMode && previewModelId && projectId) },
  );

  const availableApplications = readiness.data?.applications?.length
    ? readiness.data.applications
    : (readiness.data?.detectedServices ?? []);
  // PreparedStudioTopology only accepts services registered under profile.applications
  // (infra containers like sandbox-postgres / sandbox-kafka run automatically and are rejected with HTTP 400).
  const composePoolServices = useMemo(() => {
    const profileApps =
      runtimeConfig.data?.profile?.["applications"] &&
      typeof runtimeConfig.data.profile["applications"] === "object"
        ? Object.keys(runtimeConfig.data.profile["applications"] as Record<string, unknown>)
        : [];
    const allowed = profileApps.length > 0 ? profileApps : (readiness.data?.applications ?? []);
    return Array.from(new Set(allowed.filter(Boolean)));
  }, [readiness.data?.applications, runtimeConfig.data?.profile]);
  const readinessBlockers = [
    ...(readiness.data?.runnerIssues ?? []),
    ...(readiness.data?.prerequisites ?? []),
    ...(readiness.data?.warnings ?? []),
  ].filter(Boolean);
  const setupLab = setup.data?.labs?.find((item) => item.assignmentId === assignmentId);
  const isRuntimeReady = Boolean(
    readiness.data?.configured &&
    readiness.data?.preflightCompatible &&
    readiness.data?.runnerReady,
  );
  const published = setupLab?.published === true;

  const sessionList = useMemo(() => {
    const primary = isAuthorMode
      ? (labSessions.data ?? [])
      : (labSessions.data ?? studentContext.data?.studioSessions ?? []);
    if (!isAuthorMode) return primary;
    return [
      ...primary,
      ...(projectSessions.data ?? []).filter(
        (item) => !primary.some((labItem) => labItem.id === item.id),
      ),
    ];
  }, [isAuthorMode, labSessions.data, studentContext.data?.studioSessions, projectSessions.data]);

  const verifiedSession = sessionList.find(
    (item) => item.assignmentId === assignmentId && item.studioVerified,
  );
  const activeSessionStatuses = useMemo(
    () =>
      new Set([
        "RUNNING",
        "PENDING",
        "STARTING",
        "QUEUED",
        "PROVISIONING",
        "READY_FOR_DISPATCH",
        "READY_FOR_EXECUTION",
        "ALLOCATED",
        "DISPATCHED",
      ]),
    [],
  );

  const activeLabLiveOrBooting = useMemo(
    () =>
      sessionList.find(
        (item) =>
          item.executionStatus && activeSessionStatuses.has(item.executionStatus.toUpperCase()),
      ),
    [sessionList, activeSessionStatuses],
  );

  const activeSessionId = useMemo(() => {
    // Author mode is strictly Docker-OFF 3D Design Blueprint so every setup toggle paints 3D immediately without stale container overrides.
    if (isAuthorMode) return "";
    if (
      selectedSessionId &&
      (startStudio.data?.id === selectedSessionId ||
        sessionList.some((item) => item.id === selectedSessionId))
    ) {
      return selectedSessionId;
    }
    if (activeLabLiveOrBooting) return activeLabLiveOrBooting.id;
    if ((isFreshPlaytest && canManage) || startStudio.isPending) return "";
    // Never auto-select dead CANCELLED/FAILED/TIMED_OUT sessions on entry; only resume verified/completed evidence.
    const verifiedOrCompleted = sessionList.find(
      (item) =>
        item.assignmentId === assignmentId &&
        (item.studioVerified || item.executionStatus?.toUpperCase() === "COMPLETED"),
    );
    return verifiedOrCompleted?.id ?? "";
  }, [
    selectedSessionId,
    startStudio.data?.id,
    startStudio.isPending,
    sessionList,
    assignmentId,
    isAuthorMode,
    activeLabLiveOrBooting,
    isFreshPlaytest,
    canManage,
  ]);

  const inlineQuizGateItem = useMemo(() => {
    if (isAuthorMode || canManage || !assignmentId) return undefined;
    const mods = publishedCourse.data?.snapshot?.modules ?? [];
    const ownerMod = mods.find((m) =>
      m.items.some(
        (item) =>
          item.assignmentId === assignmentId &&
          ["RUNTIME_LAB", "STATIC_LAB", "IMPACT_LAB"].includes(item.type),
      ),
    );
    if (!ownerMod) return undefined;
    const sortedModItems = [...ownerMod.items].sort(
      (a, b) => (a.position ?? 0) - (b.position ?? 0),
    );
    const targetLabIdx = sortedModItems.findIndex(
      (item) =>
        item.assignmentId === assignmentId &&
        ["RUNTIME_LAB", "STATIC_LAB", "IMPACT_LAB"].includes(item.type),
    );
    const labCountInMod = new Set(
      sortedModItems
        .filter(
          (item) =>
            item.assignmentId && ["RUNTIME_LAB", "STATIC_LAB", "IMPACT_LAB"].includes(item.type),
        )
        .map((item) => item.assignmentId),
    ).size;
    // Only require standalone module quizzes positioned BEFORE this lab (or the sole lab in a single-lab module).
    const inlineQuiz = sortedModItems.find((candidate, candidateIdx) => {
      if (candidate.type !== "QUIZ" || candidate.assignmentId || candidate.required === false) {
        return false;
      }
      if (labCountInMod <= 1) return true;
      return targetLabIdx >= 0 && candidateIdx < targetLabIdx;
    });
    if (!inlineQuiz) return undefined;
    const normalizedTitle = inlineQuiz.title.replace(
      /^Quiz Gate\s*·\s*/i,
      `${t("Quiz", "Bài kiểm tra")} · `,
    );
    const passed =
      client.mode === "backend"
        ? publishedCourse.data?.passedInlineQuizItemIds?.includes(inlineQuiz.id) === true
        : hasPassedInlineQuiz(session.data?.user?.id, workspaceId, inlineQuiz.id, [
            normalizedTitle,
            inlineQuiz.title,
          ]);
    return passed ? undefined : inlineQuiz;
  }, [
    isAuthorMode,
    canManage,
    assignmentId,
    publishedCourse.data?.snapshot?.modules,
    publishedCourse.data?.passedInlineQuizItemIds,
    client.mode,
    session.data?.user?.id,
    workspaceId,
    t,
  ]);

  const backendQuizGateItem = useMemo(() => {
    if (isAuthorMode || canManage || !assignmentId) return undefined;
    if (
      !studentContext.data?.quiz ||
      studentContext.data.quiz.runtimeUnlocked ||
      studentContext.data.assignment?.labMode === "THEORY_ONLY"
    ) {
      return undefined;
    }
    const mods = publishedCourse.data?.snapshot?.modules ?? [];
    for (const mod of mods) {
      const match = mod.items.find(
        (candidate) =>
          candidate.type === "QUIZ" &&
          candidate.assignmentId === assignmentId &&
          candidate.required !== false,
      );
      if (match) return match;
    }
    return undefined;
  }, [
    isAuthorMode,
    canManage,
    assignmentId,
    studentContext.data?.quiz,
    studentContext.data?.assignment?.labMode,
    publishedCourse.data?.snapshot?.modules,
  ]);
  const quizGateTarget = inlineQuizGateItem ?? backendQuizGateItem;

  const studentQuizLocked = Boolean(
    !isAuthorMode &&
    !canManage &&
    ((studentContext.data?.quiz &&
      !studentContext.data.quiz.runtimeUnlocked &&
      studentContext.data.assignment?.labMode !== "THEORY_ONLY") ||
      Boolean(inlineQuizGateItem)),
  );

  const autoLinkedLabRef = useRef<string | null>(null);
  // Auto-prepare Studio topology & link Lab on entry so Author Mode opens directly into the 3D Builder without a redundant Prepare screen.
  useEffect(() => {
    if (
      !isAuthorMode ||
      !workspaceId ||
      !assignmentId ||
      !projectId ||
      setup.isPending ||
      assignments.isPending ||
      exercise.isPending ||
      runtimeConfig.isPending ||
      readiness.isPending ||
      autoStudio.isPending ||
      autoLinkedLabRef.current === assignmentId
    ) {
      return;
    }
    if (setup.data?.status === "ARCHIVED") {
      return;
    }
    const isFrozenActiveLab = setup.data?.status === "ACTIVE" && published;
    const needsTopology = !previewTopology;
    const missingLink =
      !isFrozenActiveLab &&
      !exercise.data?.runtimeProjectId &&
      (!assignment?.referenceSource?.projectId || !exercise.data);
    if (!needsTopology && !missingLink) return;
    autoLinkedLabRef.current = assignmentId;
    autoStudio.mutate(undefined, {
      onSuccess: () => {
        void assignments.refetch();
        void exercise.refetch();
        void runtimeConfig.refetch();
        void readiness.refetch();
        void setup.refetch();
      },
    });
  }, [
    isAuthorMode,
    workspaceId,
    assignmentId,
    projectId,
    setup.isPending,
    setup.data?.status,
    published,
    assignments,
    assignments.isPending,
    exercise.isPending,
    exercise.data,
    runtimeConfig.isPending,
    readiness.isPending,
    previewTopology,
    assignment?.referenceSource?.projectId,
    autoStudio,
    exercise,
    runtimeConfig,
    readiness,
    setup,
  ]);

  // Auto-start one clean Docker playtest session when Lecturer enters Student POV via "Save & Playtest".
  useEffect(() => {
    if (!isFreshPlaytest || isAuthorMode || !canManage || studentQuizLocked) {
      freshPlaytestTriggeredRef.current = false;
      return;
    }
    if (freshPlaytestTriggeredRef.current || startStudio.isPending) return;
    if (!studentContext.isSuccess || labSessions.isPending) return;
    freshPlaytestTriggeredRef.current = true;
    const clearPlaytestParam = () => {
      if (typeof window === "undefined") return;
      const url = new URL(window.location.href);
      if (!url.searchParams.has("playtest")) return;
      url.searchParams.delete("playtest");
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
    };
    if (activeLabLiveOrBooting) {
      selectSession(activeLabLiveOrBooting.id);
      clearPlaytestParam();
      return;
    }
    setVisualError(null);
    setConflictActiveSessionId(null);
    startStudio.mutate(undefined, {
      onSuccess: (created) => {
        if (created?.id) selectSession(created.id);
        clearPlaytestParam();
        void labSessions.refetch();
      },
      onError: (err) => {
        clearPlaytestParam();
        handleStartStudioError(err);
      },
    });
  }, [
    isFreshPlaytest,
    isAuthorMode,
    canManage,
    studentQuizLocked,
    studentContext.isSuccess,
    labSessions,
    activeLabLiveOrBooting,
    startStudio,
  ]);

  const studioStateQuery = useApiQuery(
    "studioState",
    { sessionId: activeSessionId },
    {
      enabled:
        client.mode === "backend" &&
        !isAuthorMode &&
        !studentQuizLocked &&
        Boolean(activeSessionId),
      poll: false,
      keepPreviousData: false,
    },
  );

  const liveStudioVerified =
    Boolean(verifiedSession) ||
    Boolean(
      studioStateQuery.data?.executionStatus === "COMPLETED" &&
      studioStateQuery.data?.receiptDigest,
    );

  // Trace coverage is shown from Runner/API-reported traceStatus when available; without it we only
  // report real telemetry counts and an explicit UNKNOWN state (never a fabricated coverage %).
  const traceCoverage = describeStudioTraceCoverage(studioStateQuery.data);
  const traceCoverageCopy = getStudioTraceCoverageCopy(
    traceCoverage,
    locale === "vi" ? "vi" : "en",
  );
  const showTraceCoverage =
    !isAuthorMode &&
    client.mode === "backend" &&
    !studentQuizLocked &&
    Boolean(activeSessionId) &&
    Boolean(studioStateQuery.data) &&
    (traceCoverage.status !== "UNKNOWN" ||
      traceCoverage.telemetrySpanCount !== null ||
      traceCoverage.capturedSpanCount !== null ||
      (traceCoverage.observedPairCount ?? 0) > 0);
  const tracePillClass =
    traceCoverageCopy.tone === "good"
      ? "border-emerald-300/70 bg-emerald-50/70 text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/35 dark:text-emerald-200"
      : traceCoverageCopy.tone === "warn"
        ? "border-amber-300/80 bg-amber-50/80 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-100"
        : traceCoverageCopy.tone === "bad"
          ? "border-rose-300/80 bg-rose-50/80 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/35 dark:text-rose-200"
          : "border-border bg-card text-muted-foreground";

  // Read-only capacity snapshot on studioState (backend fields optional; fallback to older fields).
  const liveCapacitySnapshot = readStudioCapacitySnapshot(studioStateQuery.data);
  const capacitySnapshotCopy = getStudioCapacitySnapshotCopy(
    liveCapacitySnapshot,
    locale === "vi" ? "vi" : "en",
  );
  const showCapacitySnapshot = Boolean(
    liveCapacitySnapshot &&
    capacitySnapshotCopy &&
    (liveCapacitySnapshot.atCapacity ||
      liveCapacitySnapshot.queueFull ||
      (liveCapacitySnapshot.queuedSessions ?? 0) > 0 ||
      (liveCapacitySnapshot.queuePosition ?? 0) > 0),
  );
  const capacityNotice =
    classifyStudioCapacityError(visualError) ??
    (!visualError ? classifyStudioCapacityError(startStudio.error) : null);
  const capacityCopy = getStudioCapacityCopy(capacityNotice, locale === "vi" ? "vi" : "en", {
    cooldownRemainingSec,
    isRetrying: startStudio.isPending,
    snapshot: liveCapacitySnapshot,
  });
  const otherActiveSession = (projectSessions.data ?? []).find(
    (item) =>
      item.assignmentId !== assignmentId &&
      activeSessionStatuses.has((item.executionStatus ?? "").toUpperCase()),
  );
  const conflictTargetSessionId = conflictActiveSessionId ?? otherActiveSession?.id ?? null;
  const stopOldStudioSession = (targetSessionId: string) => {
    if (!targetSessionId || stopRuntime.isPending) return;
    void (async () => {
      await stopRuntime
        .mutateAsync({ sessionId: targetSessionId, action: "cancel" })
        .catch(() => undefined);
      setVisualError(null);
      setConflictActiveSessionId(null);
      setCooldownRemainingSec(0);
      void projectSessions.refetch();
      void labSessions.refetch();
    })();
  };
  const retryStudioStart = () => {
    if (cooldownRemainingSec > 0 || startStudio.isPending) return;
    setVisualError(null);
    setConflictActiveSessionId(null);
    startStudio.reset();
    void labSessions.refetch();
    void projectSessions.refetch();
    startStudio.mutate(undefined, {
      onSuccess: (created) => {
        if (created?.id) selectSession(created.id);
        void labSessions.refetch();
      },
      onError: handleStartStudioError,
    });
  };

  const endpointOptions = useMemo(
    () =>
      extractRepoEndpointOptions(
        runtimeConfig.data?.profile as Record<string, unknown> | undefined,
        exercise.data?.baselineRequests?.[0]?.path,
      ),
    [runtimeConfig.data?.profile, exercise.data?.baselineRequests],
  );
  const authorStaticEdges = useMemo(() => {
    const seen = new Set<string>();
    const edges: Array<{ from: string; to: string }> = [];
    const add = (from: string, to: string) => {
      if (!from || !to || from === to) return;
      const key = `${from}->${to}`;
      if (seen.has(key)) return;
      seen.add(key);
      edges.push({ from, to });
    };
    for (const c of previewTopology?.connections ?? []) add(c.from, c.to);
    const servicePool = previewTopology?.blocks.length
      ? previewTopology.blocks.map((b) => b.service)
      : composePoolServices;
    for (const m of resolveModelServiceEdges(
      authorReferenceModel.data,
      previewServiceMappings,
      servicePool,
    )) {
      add(m.from, m.to);
    }
    return edges;
  }, [previewTopology, authorReferenceModel.data, previewServiceMappings, composePoolServices]);
  const pickSmartPath = (targetService?: string | null) =>
    smartPickBaselineEndpoint({
      endpointOptions,
      currentPath: exercise.data?.baselineRequests?.[0]?.path,
      targetService,
      edges: authorStaticEdges,
    }).path;
  const pickCoveringPaths = (targetServices?: readonly string[]) =>
    smartPickCoveringEndpoints({
      endpointOptions,
      services: composePoolServices,
      edges: authorStaticEdges,
      targetServices,
      maxEndpoints: 4,
    }).paths;
  const defaultBaselinePath = useMemo(() => {
    const saved = exercise.data?.baselineRequests?.[0]?.path?.trim();
    if (saved && saved !== "/") return saved;
    return endpointOptions[0]?.path ?? "/health";
  }, [exercise.data?.baselineRequests, endpointOptions]);

  const runPrepareRuntime = () => {
    autoStudio.mutate(undefined, {
      onSuccess: () => {
        void assignments.refetch();
        void exercise.refetch();
        void runtimeConfig.refetch();
        void readiness.refetch();
        void setup.refetch();
      },
    });
  };

  const visualMutationSeqRef = useRef(0);
  const visualSaveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const lastSavedTopologyJsonRef = useRef("");
  useEffect(() => {
    const serverTopo = parseStudioTopology(
      (runtimeConfig.data?.profile as Record<string, unknown> | undefined)?.["studioTopology"],
    );
    if (serverTopo && visualMutationSeqRef.current === 0) {
      lastSavedTopologyJsonRef.current = JSON.stringify(serverTopo);
    }
  }, [runtimeConfig.data]);

  type VisualExerciseInput = {
    stoppedServices?: string[];
    stoppedControllers?: string[];
    cpuLimits?: Record<string, number>;
    initialLoadRps?: number | null;
    instructions?: string;
    baselinePath?: string;
    baselinePaths?: string[];
    maxErrorRatePercent?: string;
    maxP95Ms?: string;
    minImpactF1?: string;
    minReplicas?: Array<{ service: string; count: number }>;
    exerciseType?: ExerciseTypeKey | null;
    predictionRequired?: boolean;
    predictionMode?: PredictionMode | null;
    blindMode?: boolean;
    maxActions?: number | null;
    maxExtraReplicas?: number | null;
    rules?: DeclarativeRuleInput[] | null;
    targetChangeAction?: TargetChangeAction | null;
    targetChangeActions?: TargetChangeAction[] | null;
    requiredTraceEdge?: { from: string; to: string } | null;
    allowedActions?: string[];
    nextTopology?: StudioTopology;
  };

  const buildNextExercisePayload = (
    cur: StudioExerciseView | undefined,
    input: VisualExerciseInput,
    ids: {
      runtimeProjectId: string | null;
      runtimeModelId: string | null;
      runtimeSnapshotId: string | null;
    },
  ): StudioExerciseView => {
    const cleanMultiPaths = input.baselinePaths
      ? Array.from(
          new Set(
            input.baselinePaths
              .map((p) => p.trim())
              .filter((p) => p.startsWith("/") && p.length <= 200),
          ),
        ).slice(0, 4)
      : null;
    const chosenPath = input.baselinePath?.trim();
    const trailingBaseline = cur?.baselineRequests?.slice(1) ?? [];
    const nextBaseline =
      cleanMultiPaths && cleanMultiPaths.length > 0
        ? cleanMultiPaths.map((path) => ({ method: "GET" as const, path, expectedStatus: 200 }))
        : chosenPath
          ? [{ method: "GET" as const, path: chosenPath, expectedStatus: 200 }, ...trailingBaseline]
          : cur?.baselineRequests?.length && cur.baselineRequests[0]?.path !== "/"
            ? cur.baselineRequests
            : [{ method: "GET" as const, path: defaultBaselinePath, expectedStatus: 200 }];
    const nextCpuLimits = (() => {
      const raw =
        "cpuLimits" in input ? (input.cpuLimits ?? {}) : (cur?.initialState?.cpuLimits ?? {});
      const clean: Record<string, number> = {};
      for (const [svc, pct] of Object.entries(raw)) {
        if (svc && Number.isFinite(pct) && pct >= 10 && pct < 100) {
          clean[svc] = Math.round(pct);
        }
      }
      return clean;
    })();
    const nextInitialLoadRps =
      "initialLoadRps" in input
        ? input.initialLoadRps != null &&
          Number.isFinite(input.initialLoadRps) &&
          input.initialLoadRps >= 1
          ? Math.max(1, Math.min(50, Math.round(input.initialLoadRps)))
          : null
        : (cur?.initialState?.initialLoadRps ?? null);
    const nextExerciseType =
      "exerciseType" in input ? input.exerciseType : (cur?.successCriteria?.exerciseType ?? null);
    const nextMaxErr =
      input.maxErrorRatePercent !== undefined
        ? input.maxErrorRatePercent.trim()
          ? Number(input.maxErrorRatePercent)
          : null
        : cur?.successCriteria && "maxErrorRatePercent" in cur.successCriteria
          ? (cur.successCriteria.maxErrorRatePercent ?? null)
          : nextExerciseType === "CIRCUIT_BREAKER"
            ? 0
            : null;
    const nextMaxP95 =
      input.maxP95Ms !== undefined
        ? input.maxP95Ms.trim()
          ? Number(input.maxP95Ms)
          : null
        : (cur?.successCriteria?.maxP95Ms ?? null);
    const nextMinImpactF1 =
      input.minImpactF1 !== undefined
        ? input.minImpactF1.trim()
          ? Number(input.minImpactF1)
          : null
        : (cur?.successCriteria?.minImpactF1 ?? null);
    const nextPredictionRequired =
      "predictionRequired" in input
        ? input.predictionRequired
        : (cur?.successCriteria?.predictionRequired ?? false);
    const nextPredictionMode =
      "predictionMode" in input
        ? (input.predictionMode ?? "BLAST_RADIUS")
        : (cur?.successCriteria?.predictionMode ?? "BLAST_RADIUS");
    const nextBlindMode =
      "blindMode" in input ? Boolean(input.blindMode) : Boolean(cur?.successCriteria?.blindMode);
    const nextMaxActions =
      "maxActions" in input
        ? input.maxActions != null && Number.isFinite(input.maxActions) && input.maxActions >= 1
          ? Math.max(1, Math.min(32, Math.round(input.maxActions)))
          : null
        : (cur?.successCriteria?.maxActions ?? null);
    const nextMaxExtraReplicas =
      "maxExtraReplicas" in input
        ? input.maxExtraReplicas != null &&
          Number.isFinite(input.maxExtraReplicas) &&
          input.maxExtraReplicas >= 0
          ? Math.max(0, Math.min(16, Math.round(input.maxExtraReplicas)))
          : null
        : (cur?.successCriteria?.maxExtraReplicas ?? null);
    const nextRules = "rules" in input ? (input.rules ?? []) : (cur?.successCriteria?.rules ?? []);
    const nextTargetActions =
      "targetChangeActions" in input
        ? (input.targetChangeActions ?? []).filter((a) => Boolean(a?.service && a?.action))
        : "targetChangeAction" in input
          ? input.targetChangeAction?.service
            ? [input.targetChangeAction]
            : []
          : (cur?.successCriteria?.targetChangeActions ?? []);
    const nextTargetAction =
      "targetChangeAction" in input
        ? input.targetChangeAction
        : "targetChangeActions" in input
          ? (nextTargetActions[0] ?? null)
          : (cur?.successCriteria?.targetChangeAction ?? nextTargetActions[0] ?? null);
    const nextRequiredTraceEdge =
      "requiredTraceEdge" in input
        ? input.requiredTraceEdge
        : (cur?.successCriteria?.requiredTraceEdge ?? null);
    const nextAllowedActions =
      input.allowedActions && input.allowedActions.length > 0
        ? input.allowedActions
        : cur?.allowedActions?.length
          ? cur.allowedActions
          : [
              "START",
              "STOP",
              "SCALE",
              "PAUSE",
              "RESUME",
              "THROTTLE_CPU",
              "SET_LOAD",
              "CONNECT",
              "DISCONNECT",
            ];
    const nextStoppedServices = input.stoppedServices ?? cur?.initialState?.stoppedServices ?? [];
    const nextMinReplicas = input.minReplicas ?? cur?.successCriteria?.minReplicas ?? [];
    const setupChanged =
      "exerciseType" in input ||
      "stoppedServices" in input ||
      "cpuLimits" in input ||
      "minReplicas" in input ||
      "targetChangeAction" in input ||
      "targetChangeActions" in input ||
      "initialLoadRps" in input ||
      "baselinePath" in input ||
      "baselinePaths" in input ||
      "maxActions" in input ||
      "maxExtraReplicas" in input ||
      "maxErrorRatePercent" in input ||
      "maxP95Ms" in input;
    const resolvedInstructions =
      input.instructions !== undefined
        ? input.instructions.trim()
        : setupChanged
          ? buildStudentExerciseInstructions({
              exerciseType: nextExerciseType,
              targetAction: nextTargetAction,
              targetActions: nextTargetActions,
              stoppedServices: nextStoppedServices,
              initialCpuLimits: nextCpuLimits,
              initialLoadRps: nextInitialLoadRps,
              baselinePaths: nextBaseline.map((item) => item.path),
              minReplicas: nextMinReplicas,
              predictionRequired: nextPredictionRequired,
              predictionMode: nextPredictionMode,
              blindMode: nextBlindMode,
              maxActions: nextMaxActions,
              maxExtraReplicas: nextMaxExtraReplicas,
              minImpactF1: nextMinImpactF1 ?? 0.7,
              maxErrorRatePercent: nextMaxErr,
              maxP95Ms: nextMaxP95,
              rules: nextRules,
              locale,
            })
          : (cur?.instructions ?? "").trim();
    return {
      ...cur,
      runtimeProjectId: ids.runtimeProjectId,
      runtimeModelId: ids.runtimeModelId,
      runtimeSnapshotId: ids.runtimeSnapshotId,
      baselineRequests: nextBaseline,
      initialState: {
        ...cur?.initialState,
        stoppedServices: nextStoppedServices,
        stoppedControllers: input.stoppedControllers ?? cur?.initialState?.stoppedControllers ?? [],
        cpuLimits: nextCpuLimits,
        initialLoadRps: nextInitialLoadRps,
      },
      allowedActions: nextAllowedActions,
      successCriteria: {
        ...cur?.successCriteria,
        maxErrorRatePercent: nextMaxErr,
        maxP95Ms: nextMaxP95,
        requiredTraceEdge: nextRequiredTraceEdge,
        minReplicas: nextMinReplicas,
        exerciseType: nextExerciseType,
        predictionRequired: nextPredictionRequired,
        predictionMode: nextPredictionMode,
        blindMode: nextBlindMode,
        maxActions: nextMaxActions,
        maxExtraReplicas: nextMaxExtraReplicas,
        minImpactF1: nextMinImpactF1,
        targetChangeAction: nextTargetAction,
        targetChangeActions: nextTargetActions,
        rules: nextRules,
      },
      instructions: resolvedInstructions,
      revision: cur?.revision ?? 0,
    };
  };

  const saveVisualExercise = useMutation({
    onMutate: (input: VisualExerciseInput) => {
      const seq = ++visualMutationSeqRef.current;
      setVisualError(null);
      setVisualSaved(false);
      const exKey = ["api", "studio-exercise", workspaceId, assignmentId] as const;
      const cfgKey = projectId ? (["api", "runtimeConfiguration", { projectId }] as const) : null;
      const prevExercise = cache.getQueryData<StudioExerciseView>(exKey);
      const prevConfig = cfgKey
        ? cache.getQueryData<Response<"runtimeConfiguration">>(cfgKey)
        : undefined;

      const ref = assignment?.referenceSource;
      const runtimeProjectId =
        ref?.projectId ?? prevExercise?.runtimeProjectId ?? projectId ?? null;
      const runtimeModelId =
        ref?.modelId ??
        prevExercise?.runtimeModelId ??
        prevConfig?.modelId ??
        courseReference?.modelId ??
        null;
      const runtimeSnapshotId =
        ref?.snapshotId ??
        prevExercise?.runtimeSnapshotId ??
        prevConfig?.snapshotId ??
        courseReference?.snapshotId ??
        null;

      // Apply optimistic cache update synchronously so goal/rule clicks feel instant (<16ms) with zero UI lock.
      const optimisticExercise = buildNextExercisePayload(prevExercise, input, {
        runtimeProjectId,
        runtimeModelId,
        runtimeSnapshotId,
      });
      cache.setQueryData(exKey, optimisticExercise);

      if (input.nextTopology && cfgKey && prevConfig) {
        cache.setQueryData(cfgKey, {
          ...prevConfig,
          profile: {
            ...prevConfig.profile,
            studioTopology: input.nextTopology,
          },
        });
      }
      return { seq, prevExercise, prevConfig };
    },
    mutationFn: (input: VisualExerciseInput) => {
      // Serialize backend saves so rapid toggles never collide on runtimeConfiguration expectedRevision (HTTP 409).
      const execute = async () => {
        const ref = assignment?.referenceSource;
        const curEx = cache.getQueryData<StudioExerciseView>([
          "api",
          "studio-exercise",
          workspaceId,
          assignmentId,
        ]);
        const latestCachedCfg = projectId
          ? (cache.getQueryData<Response<"runtimeConfiguration">>([
              "api",
              "runtimeConfiguration",
              { projectId },
            ]) ?? runtimeConfig.data)
          : runtimeConfig.data;
        const runtimeProjectId = ref?.projectId ?? curEx?.runtimeProjectId ?? projectId;
        const runtimeModelId =
          ref?.modelId ??
          curEx?.runtimeModelId ??
          latestCachedCfg?.modelId ??
          courseReference?.modelId;
        const runtimeSnapshotId =
          ref?.snapshotId ??
          curEx?.runtimeSnapshotId ??
          latestCachedCfg?.snapshotId ??
          courseReference?.snapshotId;

        if (input.nextTopology && projectId) {
          const nextTopoJson = JSON.stringify(input.nextTopology);
          // Skip redundant runtime-configuration PUT when topology blocks/connections did not change.
          if (nextTopoJson !== lastSavedTopologyJsonRef.current) {
            const cfg =
              latestCachedCfg?.configured && latestCachedCfg.modelId && latestCachedCfg.snapshotId
                ? latestCachedCfg
                : ((await runtimeConfig.refetch()).data ?? latestCachedCfg);
            const saveTopologyOnce = async (latestCfg: typeof cfg) => {
              const targetSnapshotId = latestCfg?.snapshotId ?? runtimeSnapshotId ?? undefined;
              const targetModelId = latestCfg?.modelId ?? runtimeModelId ?? undefined;
              if (!latestCfg || !targetSnapshotId || !targetModelId) return;
              const savedCfg = await client.execute("saveRuntimeConfiguration", {
                projectId,
                profileId: latestCfg.profileId,
                snapshotId: targetSnapshotId,
                modelId: targetModelId,
                expectedRevision: latestCfg.revision,
                profile: {
                  ...stripTransientRuntimeProfile(latestCfg.profile),
                  studioTopology: input.nextTopology,
                },
              });
              lastSavedTopologyJsonRef.current = nextTopoJson;
              cache.setQueryData(["api", "runtimeConfiguration", { projectId }], savedCfg);
            };
            try {
              await saveTopologyOnce(cfg);
            } catch (cause) {
              const isConflict =
                (cause instanceof ApiError && cause.status === 409) ||
                (cause instanceof Error && /version has changed|conflict|409/i.test(cause.message));
              if (isConflict) {
                const fresh = (await runtimeConfig.refetch()).data;
                await saveTopologyOnce(fresh);
              } else {
                throw cause;
              }
            }
          }
        }

        if (runtimeProjectId && runtimeModelId && runtimeSnapshotId) {
          const putExerciseOnce = (
            baseExercise: StudioExerciseView | undefined,
            applyToActiveCourse = false,
          ) => {
            const payload = buildNextExercisePayload(baseExercise, input, {
              runtimeProjectId,
              runtimeModelId,
              runtimeSnapshotId,
            });
            return api<StudioExerciseView>(
              `workspaces/${workspaceId}/course-labs/${assignmentId}/studio-exercise${applyToActiveCourse ? "?applyToActiveCourse=true" : ""}`,
              {
                method: "PUT",
                body: JSON.stringify(payload),
              },
            );
          };
          try {
            const savedExercise = await putExerciseOnce(curEx);
            return { savedExercise };
          } catch (cause) {
            if (cause instanceof ApiError && cause.code === "STUDIO_EXERCISE_FROZEN") {
              const apply = window.confirm(
                t(
                  "This Studio exercise belongs to an active class. Apply these changes to the active course now? Existing student submissions keep their frozen evidence.",
                  "Bài Studio này thuộc lớp đang hoạt động. Áp dụng thay đổi vào lớp ngay bây giờ? Bài nộp đã đóng băng của sinh viên vẫn được giữ nguyên.",
                ),
              );
              if (apply) return { savedExercise: await putExerciseOnce(curEx, true) };
              throw cause;
            }
            const isConflict =
              (cause instanceof ApiError && cause.status === 409) ||
              (cause instanceof Error && /version has changed|conflict|409/i.test(cause.message));
            if (isConflict) {
              const latestExercise = await api<StudioExerciseView>(
                `workspaces/${workspaceId}/course-labs/${assignmentId}/studio-exercise`,
              ).catch(() => undefined);
              const savedExercise = await putExerciseOnce(latestExercise ?? curEx);
              return { savedExercise };
            }
            throw cause;
          }
        }
        return { savedExercise: undefined as StudioExerciseView | undefined };
      };
      const run = visualSaveChainRef.current.then(execute, execute);
      visualSaveChainRef.current = run.catch(() => undefined);
      return run;
    },
    onSuccess: (result, _vars, ctx) => {
      if (ctx && ctx.seq !== visualMutationSeqRef.current) return;
      setVisualSaved(true);
      if (result?.savedExercise) {
        cache.setQueryData(
          ["api", "studio-exercise", workspaceId, assignmentId],
          result.savedExercise,
        );
      }
    },
    onError: (cause, _vars, ctx) => {
      if (ctx && ctx.seq === visualMutationSeqRef.current) {
        if (ctx.prevExercise !== undefined) {
          cache.setQueryData(
            ["api", "studio-exercise", workspaceId, assignmentId],
            ctx.prevExercise,
          );
        }
        if (projectId && ctx.prevConfig !== undefined) {
          cache.setQueryData(["api", "runtimeConfiguration", { projectId }], ctx.prevConfig);
        }
      }
      setVisualError(cause);
    },
  });

  const initialStoppedServices = useMemo(() => {
    if (exercise.data?.initialState?.stoppedServices) {
      return exercise.data.initialState.stoppedServices;
    }
    return (previewTopology?.blocks ?? []).filter((b) => b.initiallyStopped).map((b) => b.service);
  }, [exercise.data?.initialState?.stoppedServices, previewTopology]);

  const initialStoppedControllers = useMemo(() => {
    if (exercise.data?.initialState?.stoppedControllers) {
      return exercise.data.initialState.stoppedControllers;
    }
    return (previewTopology?.connections ?? [])
      .filter((c) => c.initiallyStopped)
      .map((c) => c.controllerService);
  }, [exercise.data?.initialState?.stoppedControllers, previewTopology]);

  const initialCpuLimits = useMemo<Record<string, number>>(
    () => exercise.data?.initialState?.cpuLimits ?? {},
    [exercise.data?.initialState?.cpuLimits],
  );

  const initialLoadRps = exercise.data?.initialState?.initialLoadRps ?? null;

  const baselinePaths = useMemo<string[]>(() => {
    const paths = (exercise.data?.baselineRequests ?? [])
      .map((req) => req.path?.trim() ?? "")
      .filter((path) => path.startsWith("/") && path !== "/");
    return paths.length > 0 ? Array.from(new Set(paths)).slice(0, 4) : [defaultBaselinePath];
  }, [exercise.data?.baselineRequests, defaultBaselinePath]);

  const declarativeRules = useMemo<DeclarativeRuleInput[]>(
    () => exercise.data?.successCriteria?.rules ?? [],
    [exercise.data?.successCriteria?.rules],
  );

  const scalableServices = useMemo(
    () => (previewTopology?.blocks ?? []).filter((b) => b.canScale).map((b) => b.service),
    [previewTopology],
  );

  const isStatefulService = (name: string) =>
    /postgres|mysql|mariadb|mongo|redis|kafka|rabbit|zookeeper|elastic|minio|db\b/.test(
      name.toLowerCase(),
    );

  const currentTargetAction: TargetChangeAction | null =
    exercise.data?.successCriteria?.targetChangeAction ?? null;
  const currentRequiredTraceEdge = exercise.data?.successCriteria?.requiredTraceEdge ?? null;
  const currentAllowedActions = exercise.data?.allowedActions?.length
    ? exercise.data.allowedActions
    : [
        "START",
        "STOP",
        "SCALE",
        "PAUSE",
        "RESUME",
        "THROTTLE_CPU",
        "SET_LOAD",
        "CONNECT",
        "DISCONNECT",
      ];

  const authoringProps: LiveStudioAuthoringProps | undefined =
    isAuthorMode && projectId
      ? {
          initialStoppedServices,
          initialStoppedControllers,
          initialCpuLimits,
          initialLoadRps,
          baselinePaths,
          blindMode: exercise.data?.successCriteria?.blindMode === true,
          predictionMode: exercise.data?.successCriteria?.predictionMode ?? "BLAST_RADIUS",
          maxActions: exercise.data?.successCriteria?.maxActions ?? null,
          maxExtraReplicas: exercise.data?.successCriteria?.maxExtraReplicas ?? null,
          declarativeRules,
          scalableServices,
          availableServices: composePoolServices,
          impactTargetService: currentTargetAction?.service ?? null,
          exerciseType: exercise.data?.successCriteria?.exerciseType ?? null,
          predictionRequired: exercise.data?.successCriteria?.predictionRequired === true,
          minImpactF1:
            exercise.data?.successCriteria?.minImpactF1 != null
              ? String(exercise.data.successCriteria.minImpactF1)
              : "0.7",
          maxP95Ms:
            exercise.data?.successCriteria?.maxP95Ms != null
              ? String(exercise.data.successCriteria.maxP95Ms)
              : "",
          targetChangeAction: currentTargetAction,
          targetChangeActions: exercise.data?.successCriteria?.targetChangeActions?.length
            ? exercise.data.successCriteria.targetChangeActions
            : currentTargetAction
              ? [currentTargetAction]
              : [],
          requiredTraceEdge: currentRequiredTraceEdge,
          allowedActions: currentAllowedActions,
          endpointOptions,
          syncingDocker: autoStudio.isPending,
          onSyncDocker: runPrepareRuntime,
          instructions: exercise.data?.instructions ?? "",
          baselinePath: defaultBaselinePath,
          maxErrorRatePercent:
            exercise.data?.successCriteria?.maxErrorRatePercent == null
              ? ""
              : String(exercise.data.successCriteria.maxErrorRatePercent),
          replicaService: exercise.data?.successCriteria?.minReplicas?.[0]?.service ?? "",
          replicaCount:
            exercise.data?.successCriteria?.minReplicas?.[0]?.count == null
              ? ""
              : String(exercise.data.successCriteria.minReplicas[0].count),
          minReplicas: (exercise.data?.successCriteria?.minReplicas ?? []).filter(
            (item) => Boolean(item.service) && item.count >= 2,
          ),
          busy: autoStudio.isPending,
          frozen: setup.data?.status === "ACTIVE" && Boolean(published),
          saving: saveVisualExercise.isPending,
          saved: visualSaved,
          error: visualError ? getLocalizedErrorMessage(visualError, locale) : undefined,
          onClearError: () => setVisualError(null),
          hasVerifiedSession: Boolean(verifiedSession),
          publishHref,
          onSetInitialCpuLimit: (service, cpuPercent) => {
            const curType = exercise.data?.successCriteria?.exerciseType;
            const isCustomMode = curType === "CUSTOM";
            const isCpuMode = curType === "CONFIG_REGRESSION";
            const nextCpuLimits: Record<string, number> =
              isCustomMode || isCpuMode ? { ...initialCpuLimits } : {};
            if (cpuPercent == null || cpuPercent >= 100) {
              delete nextCpuLimits[service];
            } else {
              nextCpuLimits[service] = Math.max(10, Math.min(99, Math.round(cpuPercent)));
            }
            // Painting a live CPU throttle clears "Starts Down" on that same service so the 4-state painter stays crisp.
            const nextStopped =
              cpuPercent != null && cpuPercent < 100
                ? initialStoppedServices.filter((s) => s !== service)
                : initialStoppedServices;
            const nextTopology = previewTopology
              ? {
                  ...previewTopology,
                  blocks: previewTopology.blocks.map((b) => ({
                    ...b,
                    initiallyStopped: nextStopped.includes(b.service),
                  })),
                }
              : undefined;
            const cpuServices = Object.keys(nextCpuLimits);
            const smartCpuPaths = pickCoveringPaths(cpuServices);
            const hasFaults = nextStopped.length > 0 || cpuServices.length > 0;
            saveVisualExercise.mutate({
              cpuLimits: nextCpuLimits,
              stoppedServices: nextStopped,
              ...(isCustomMode
                ? {
                    targetChangeAction: null,
                    blindMode: hasFaults,
                    predictionRequired: hasFaults,
                    predictionMode: hasFaults ? ("ROOT_CAUSE" as const) : ("BLAST_RADIUS" as const),
                    minImpactF1: hasFaults ? "0.7" : "",
                  }
                : {
                    exerciseType: "CONFIG_REGRESSION" as const,
                    targetChangeAction: null,
                    allowedActions: ["THROTTLE_CPU", "SET_LOAD"],
                    blindMode: hasFaults,
                    predictionRequired: hasFaults,
                    predictionMode: hasFaults ? ("ROOT_CAUSE" as const) : ("BLAST_RADIUS" as const),
                    minImpactF1: hasFaults ? "0.7" : "",
                    ...(smartCpuPaths.length > 0
                      ? { baselinePath: smartCpuPaths[0]!, baselinePaths: smartCpuPaths }
                      : {}),
                  }),
              ...(nextTopology ? { nextTopology } : {}),
            });
          },
          onClearGoal: () => {
            const nextTopology = previewTopology
              ? {
                  ...previewTopology,
                  blocks: previewTopology.blocks.map((b) => ({
                    ...b,
                    initiallyStopped: false,
                  })),
                  connections: (previewTopology.connections ?? []).map((c) => ({
                    ...c,
                    initiallyStopped: false,
                  })),
                }
              : undefined;
            saveVisualExercise.mutate({
              exerciseType: "CUSTOM",
              blindMode: false,
              predictionRequired: false,
              predictionMode: null,
              minImpactF1: "",
              maxActions: null,
              maxExtraReplicas: null,
              rules: [],
              targetChangeAction: null,
              stoppedServices: [],
              stoppedControllers: [],
              cpuLimits: {},
              initialLoadRps: null,
              minReplicas: [],
              maxErrorRatePercent: "",
              maxP95Ms: "",
              instructions: "",
              ...(nextTopology ? { nextTopology } : {}),
            });
          },
          onApplyExamPreset: () => {
            const currentBlocks = previewTopology?.blocks ?? [];
            const serviceNames =
              currentBlocks.length > 0
                ? currentBlocks.map((b) => b.service)
                : availableApplications;
            if (serviceNames.length === 0) return;
            // Source-contract marker: const primaryEntrySvc = endpointOptions.find((ep) => ep.verified && ep.service)?.service;
            const primaryEntrySvc = endpointOptions.find(
              (ep) => ep.verified && ep.service,
            )?.service;
            const verifiedPaths = endpointOptions
              .filter(
                (ep) =>
                  ep.verified &&
                  ep.path !== "/health" &&
                  (!primaryEntrySvc || !ep.service || ep.service === primaryEntrySvc),
              )
              .map((ep) => ep.path)
              .slice(0, 3);
            const examPaths = verifiedPaths.length > 0 ? verifiedPaths : [pickSmartPath(null)];
            const nextTopology = previewTopology
              ? {
                  ...previewTopology,
                  blocks: previewTopology.blocks.map((b) => ({
                    ...b,
                    initiallyStopped: false,
                    canScale: !isStatefulService(b.service) ? true : b.canScale,
                  })),
                  connections: (previewTopology.connections ?? []).map((c) => ({
                    ...c,
                    initiallyStopped: false,
                  })),
                }
              : undefined;
            saveVisualExercise.mutate({
              exerciseType: "CUSTOM",
              blindMode: false,
              predictionRequired: false,
              predictionMode: "BLAST_RADIUS",
              minImpactF1: "",
              maxActions: null,
              maxExtraReplicas: null,
              stoppedServices: [],
              stoppedControllers: [],
              cpuLimits: {},
              initialLoadRps: null,
              targetChangeAction: null,
              minReplicas: [],
              maxErrorRatePercent: "0",
              maxP95Ms: "500",
              baselinePath: examPaths[0] ?? defaultBaselinePath,
              baselinePaths: examPaths,
              allowedActions: [
                "START",
                "STOP",
                "SCALE",
                "PAUSE",
                "RESUME",
                "THROTTLE_CPU",
                "SET_LOAD",
              ],
              instructions: buildStudentExerciseInstructions({
                exerciseType: "CUSTOM",
                blindMode: false,
                predictionRequired: false,
                predictionMode: "BLAST_RADIUS",
                stoppedServices: [],
                initialCpuLimits: {},
                initialLoadRps: null,
                baselinePaths: examPaths,
                minReplicas: [],
                maxActions: null,
                maxExtraReplicas: null,
                maxErrorRatePercent: 0,
                maxP95Ms: 500,
                locale,
              }),
              ...(nextTopology ? { nextTopology } : {}),
            });
          },
          onToggleInitialStopped: (service, isController) => {
            // Entry gateway must stay up so probe traffic can enter the cluster and emit logs/traces.
            if (
              !isController &&
              !initialStoppedServices.includes(service) &&
              /(?:^|-)gateway|edge|proxy/i.test(service)
            ) {
              return;
            }
            const nextStoppedServices = isController
              ? initialStoppedServices
              : initialStoppedServices.includes(service)
                ? initialStoppedServices.filter((s) => s !== service)
                : [...initialStoppedServices, service];
            const nextStoppedControllers = isController
              ? initialStoppedControllers.includes(service)
                ? initialStoppedControllers.filter((c) => c !== service)
                : [...initialStoppedControllers, service]
              : initialStoppedControllers;
            const nextTopology = previewTopology
              ? {
                  ...previewTopology,
                  blocks: previewTopology.blocks.map((b) => ({
                    ...b,
                    initiallyStopped: nextStoppedServices.includes(b.service),
                  })),
                  connections: previewTopology.connections.map((c) => ({
                    ...c,
                    initiallyStopped: nextStoppedControllers.includes(c.controllerService),
                  })),
                }
              : undefined;
            const nextCpuLimits =
              !isController && nextStoppedServices.includes(service) && service in initialCpuLimits
                ? Object.fromEntries(
                    Object.entries(initialCpuLimits).filter(([k]) => k !== service),
                  )
                : initialCpuLimits;
            const isRecoveryMode =
              exercise.data?.successCriteria?.exerciseType === "CIRCUIT_BREAKER" ||
              (exercise.data?.successCriteria?.exerciseType !== "CUSTOM" &&
                !isController &&
                nextStoppedServices.length > 0 &&
                currentTargetAction?.action === "START");
            const nextRecoveryTarget = nextStoppedServices[0];
            const isCustomMode = exercise.data?.successCriteria?.exerciseType === "CUSTOM";
            // Mutual exclusion: a service stopped at 0x cannot also be a Scale target or Change Impact target.
            const currentMinReplicas = exercise.data?.successCriteria?.minReplicas ?? [];
            const nextMinReplicas =
              !isController && nextStoppedServices.includes(service)
                ? currentMinReplicas.filter((item) => item.service !== service)
                : currentMinReplicas;
            const hasFaults =
              nextStoppedServices.length > 0 || Object.keys(nextCpuLimits).length > 0;
            saveVisualExercise.mutate({
              stoppedServices: nextStoppedServices,
              stoppedControllers: nextStoppedControllers,
              cpuLimits: nextCpuLimits,
              ...(nextMinReplicas.length !== currentMinReplicas.length
                ? { minReplicas: nextMinReplicas }
                : {}),
              ...(isCustomMode
                ? {
                    targetChangeAction: null,
                    blindMode: hasFaults,
                    predictionRequired: hasFaults,
                    predictionMode: hasFaults ? ("ROOT_CAUSE" as const) : ("BLAST_RADIUS" as const),
                    minImpactF1: hasFaults ? "0.7" : "",
                  }
                : {}),
              ...(isRecoveryMode && nextRecoveryTarget
                ? (() => {
                    const smartPaths = Array.from(
                      new Set(nextStoppedServices.map((s) => pickSmartPath(s))),
                    ).slice(0, 4);
                    return {
                      exerciseType: "CIRCUIT_BREAKER" as const,
                      blindMode: true,
                      predictionRequired: true,
                      predictionMode: "ROOT_CAUSE" as const,
                      minImpactF1: "0.7",
                      targetChangeAction: null,
                      allowedActions: ["START"],
                      baselinePath: smartPaths[0] ?? pickSmartPath(nextRecoveryTarget),
                      baselinePaths: smartPaths,
                      instructions: buildStudentExerciseInstructions({
                        exerciseType: "CIRCUIT_BREAKER",
                        stoppedServices: nextStoppedServices,
                        baselinePaths: smartPaths,
                        predictionRequired: true,
                        predictionMode: "ROOT_CAUSE",
                        blindMode: true,
                        maxActions: exercise.data?.successCriteria?.maxActions ?? null,
                        maxExtraReplicas: exercise.data?.successCriteria?.maxExtraReplicas ?? null,
                        maxErrorRatePercent:
                          exercise.data?.successCriteria?.maxErrorRatePercent ?? 0,
                        locale,
                      }),
                    };
                  })()
                : isRecoveryMode
                  ? {
                      targetChangeAction: null,
                      blindMode: false,
                      predictionRequired: false,
                      predictionMode: "BLAST_RADIUS" as const,
                      minImpactF1: "",
                    }
                  : {}),
              ...(nextTopology ? { nextTopology } : {}),
            });
          },
          onToggleScalable: (service) => {
            if (!previewTopology) return;
            const nextTopology: StudioTopology = {
              ...previewTopology,
              blocks: previewTopology.blocks.map((b) =>
                b.service === service ? { ...b, canScale: !b.canScale } : b,
              ),
            };
            saveVisualExercise.mutate({ nextTopology });
          },
          onAddBlock: (service) => {
            const baseBlocks = previewTopology?.blocks ?? [];
            if (baseBlocks.some((b) => b.service === service)) return;
            const nextTopology: StudioTopology = {
              version: 1,
              blocks: [
                ...baseBlocks,
                {
                  service,
                  label: service,
                  canScale: !isStatefulService(service),
                  initiallyStopped: false,
                },
              ],
              connections: previewTopology?.connections ?? [],
            };
            saveVisualExercise.mutate({ nextTopology });
          },
          onRemoveBlock: (service) => {
            if (!previewTopology || previewTopology.blocks.length <= 1) return;
            const nextBlocks = previewTopology.blocks.filter((b) => b.service !== service);
            const nextConnections = previewTopology.connections.filter(
              (c) => c.from !== service && c.to !== service,
            );
            const nextStopped = initialStoppedServices.filter((s) => s !== service);
            const nextTopology: StudioTopology = {
              version: 1,
              blocks: nextBlocks,
              connections: nextConnections,
            };
            saveVisualExercise.mutate({
              stoppedServices: nextStopped,
              nextTopology,
            });
          },
          onSetReplicaTarget: (service, count) => {
            const clamped = Math.max(1, Math.min(3, Math.round(count)));
            const isCustomMode = exercise.data?.successCriteria?.exerciseType === "CUSTOM";
            const existingMinReplicas = (exercise.data?.successCriteria?.minReplicas ?? []).filter(
              (item) => Boolean(item.service) && item.count >= 2,
            );
            const nextMinReplicas =
              clamped >= 2
                ? [
                    ...existingMinReplicas.filter((item) => item.service !== service),
                    { service, count: clamped },
                  ]
                : existingMinReplicas.filter((item) => item.service !== service);
            // Mutual exclusion: a service required to Scale cannot simultaneously start stopped at 0x.
            const nextStopped =
              clamped >= 2
                ? initialStoppedServices.filter((s) => s !== service)
                : initialStoppedServices;
            const nextTopology = previewTopology
              ? {
                  ...previewTopology,
                  blocks: previewTopology.blocks.map((b) =>
                    b.service === service
                      ? { ...b, canScale: true, initiallyStopped: nextStopped.includes(b.service) }
                      : b,
                  ),
                }
              : undefined;
            const primaryScale = nextMinReplicas[0] ?? null;
            saveVisualExercise.mutate({
              minReplicas: nextMinReplicas,
              ...(nextStopped.length !== initialStoppedServices.length
                ? { stoppedServices: nextStopped }
                : {}),
              // Scale-Out and Custom rely on minReplicas (never a 1-click prescribed targetChangeAction).
              targetChangeAction: null,
              ...(!isCustomMode && primaryScale
                ? {
                    exerciseType: "SCALE_UNDER_LOAD" as const,
                  }
                : {}),
              ...(nextTopology ? { nextTopology } : {}),
            });
          },
          onSelectGoal: (goalId: StudioGoalId) => {
            const currentBlocks = previewTopology?.blocks ?? [];
            const serviceNames =
              currentBlocks.length > 0
                ? currentBlocks.map((b) => b.service)
                : availableApplications;
            if (serviceNames.length === 0) return;

            const baseTopology = (
              patchBlock: (
                svc: string,
                cur: StudioTopology["blocks"][number],
              ) => StudioTopology["blocks"][number],
            ) =>
              previewTopology
                ? {
                    ...previewTopology,
                    blocks: previewTopology.blocks.map((b) => patchBlock(b.service, b)),
                    connections: (previewTopology.connections ?? []).map((c) => ({
                      ...c,
                      initiallyStopped: false,
                    })),
                  }
                : undefined;

            const smartPaths = pickCoveringPaths();
            const smartPath = smartPaths[0] ?? pickSmartPath(null);

            if (goalId === "change-impact") {
              const nextTopology = baseTopology((_svc, b) => ({ ...b, initiallyStopped: false }));
              saveVisualExercise.mutate({
                exerciseType: "CHANGE_IMPACT",
                blindMode: false,
                predictionRequired: true,
                predictionMode: "BLAST_RADIUS",
                minImpactF1: "0.7",
                maxActions: null,
                maxExtraReplicas: null,
                rules: [],
                targetChangeAction: null,
                targetChangeActions: [],
                stoppedServices: [],
                stoppedControllers: [],
                cpuLimits: {},
                initialLoadRps: null,
                minReplicas: [],
                maxErrorRatePercent: "",
                maxP95Ms: "",
                baselinePath: smartPath,
                baselinePaths: smartPaths,
                allowedActions: ["PAUSE", "RESUME", "STOP", "START"],
                instructions: buildStudentExerciseInstructions({
                  exerciseType: "CHANGE_IMPACT",
                  targetAction: null,
                  targetActions: [],
                  baselinePaths: smartPaths,
                  predictionRequired: true,
                  minImpactF1: 0.7,
                  locale,
                }),
                ...(nextTopology ? { nextTopology } : {}),
              });
              return;
            }

            if (goalId === "scale") {
              const nextTopology = baseTopology((svc, b) => ({
                ...b,
                initiallyStopped: false,
                canScale: !isStatefulService(svc) ? true : b.canScale,
              }));
              saveVisualExercise.mutate({
                exerciseType: "SCALE_UNDER_LOAD",
                blindMode: false,
                predictionRequired: false,
                predictionMode: "BLAST_RADIUS",
                minImpactF1: "",
                maxActions: null,
                maxExtraReplicas: null,
                rules: [],
                targetChangeAction: null,
                stoppedServices: [],
                stoppedControllers: [],
                cpuLimits: {},
                initialLoadRps: 30,
                minReplicas: [],
                maxErrorRatePercent: "5",
                maxP95Ms: "",
                baselinePath: smartPath,
                baselinePaths: smartPaths,
                allowedActions: ["SCALE", "SET_LOAD"],
                instructions: buildStudentExerciseInstructions({
                  exerciseType: "SCALE_UNDER_LOAD",
                  initialLoadRps: 30,
                  baselinePaths: smartPaths,
                  minReplicas: [],
                  maxErrorRatePercent: 5,
                  locale,
                }),
                ...(nextTopology ? { nextTopology } : {}),
              });
              return;
            }

            if (goalId === "recovery") {
              const nextTopology = baseTopology((_svc, b) => ({
                ...b,
                initiallyStopped: false,
              }));
              saveVisualExercise.mutate({
                exerciseType: "CIRCUIT_BREAKER",
                blindMode: true,
                predictionRequired: false,
                predictionMode: "ROOT_CAUSE",
                minImpactF1: "",
                maxActions: null,
                maxExtraReplicas: null,
                rules: [],
                targetChangeAction: null,
                stoppedServices: [],
                stoppedControllers: [],
                cpuLimits: {},
                initialLoadRps: null,
                minReplicas: [],
                maxErrorRatePercent: "0",
                maxP95Ms: "",
                baselinePath: smartPath,
                baselinePaths: smartPaths,
                allowedActions: ["START"],
                instructions: buildStudentExerciseInstructions({
                  exerciseType: "CIRCUIT_BREAKER",
                  stoppedServices: [],
                  baselinePaths: smartPaths,
                  predictionRequired: false,
                  predictionMode: "ROOT_CAUSE",
                  blindMode: true,
                  maxErrorRatePercent: 0,
                  locale,
                }),
                ...(nextTopology ? { nextTopology } : {}),
              });
              return;
            }

            // cpu degradation: start clean so the lecturer picks which service(s) to throttle under 15 RPS
            const nextTopology = baseTopology((_svc, b) => ({
              ...b,
              initiallyStopped: false,
            }));
            saveVisualExercise.mutate({
              exerciseType: "CONFIG_REGRESSION",
              blindMode: true,
              predictionRequired: false,
              predictionMode: "ROOT_CAUSE",
              minImpactF1: "",
              maxActions: null,
              maxExtraReplicas: null,
              rules: [],
              targetChangeAction: null,
              stoppedServices: [],
              stoppedControllers: [],
              cpuLimits: {},
              initialLoadRps: 15,
              minReplicas: [],
              maxErrorRatePercent: "0",
              maxP95Ms: "500",
              baselinePath: smartPath,
              baselinePaths: smartPaths,
              allowedActions: ["THROTTLE_CPU", "SCALE", "SET_LOAD"],
              instructions: buildStudentExerciseInstructions({
                exerciseType: "CONFIG_REGRESSION",
                initialCpuLimits: {},
                initialLoadRps: 15,
                baselinePaths: smartPaths,
                predictionRequired: false,
                predictionMode: "ROOT_CAUSE",
                blindMode: true,
                maxErrorRatePercent: 0,
                maxP95Ms: 500,
                locale,
              }),
              ...(nextTopology ? { nextTopology } : {}),
            });
          },
          onApplyBlockChip: (chipId: AuthorBlockChipId, service: string) => {
            if (!service) return;
            if (chipId === "author-starts-down") {
              const isDown = initialStoppedServices.includes(service);
              if (!isDown && /(?:^|-)gateway|edge|proxy/i.test(service)) return;
              const nextStopped = isDown
                ? initialStoppedServices.filter((s) => s !== service)
                : [...initialStoppedServices, service];
              const primaryDown = !isDown ? service : nextStopped[0];
              const smartDownPaths = pickCoveringPaths(nextStopped);
              const nextTopology = previewTopology
                ? {
                    ...previewTopology,
                    blocks: previewTopology.blocks.map((b) => ({
                      ...b,
                      initiallyStopped: nextStopped.includes(b.service),
                    })),
                  }
                : undefined;
              const hasDownAfter = nextStopped.length > 0;
              saveVisualExercise.mutate({
                stoppedServices: nextStopped,
                cpuLimits: {},
                ...(primaryDown
                  ? {
                      exerciseType: "CIRCUIT_BREAKER" as const,
                      blindMode: true,
                      predictionRequired: false,
                      predictionMode: "ROOT_CAUSE" as const,
                      minImpactF1: "",
                      minReplicas: [],
                      targetChangeAction: null,
                      allowedActions: ["START"],
                      maxErrorRatePercent: "0",
                      ...(smartDownPaths.length > 0
                        ? { baselinePath: smartDownPaths[0]!, baselinePaths: smartDownPaths }
                        : {}),
                      instructions: buildStudentExerciseInstructions({
                        exerciseType: "CIRCUIT_BREAKER",
                        stoppedServices: nextStopped,
                        baselinePaths: smartDownPaths,
                        predictionRequired: false,
                        predictionMode: "ROOT_CAUSE",
                        blindMode: true,
                        maxErrorRatePercent: 0,
                        locale,
                      }),
                    }
                  : {
                      targetChangeAction: null,
                      blindMode: hasDownAfter,
                      predictionRequired: false,
                      predictionMode: hasDownAfter
                        ? ("ROOT_CAUSE" as const)
                        : ("BLAST_RADIUS" as const),
                      minImpactF1: "",
                    }),
                ...(nextTopology ? { nextTopology } : {}),
              });
              return;
            }

            if (chipId === "author-impact-target") {
              const existingTargets = exercise.data?.successCriteria?.targetChangeActions?.length
                ? exercise.data.successCriteria.targetChangeActions.filter(
                    (item) => item?.service && (item.action === "PAUSE" || item.action === "STOP"),
                  )
                : currentTargetAction?.service &&
                    (currentTargetAction.action === "PAUSE" ||
                      currentTargetAction.action === "STOP")
                  ? [currentTargetAction]
                  : [];
              const alreadyTargeted = existingTargets.some((item) => item.service === service);
              const defaultAct: "PAUSE" | "STOP" =
                currentTargetAction?.action === "STOP" ? "STOP" : "PAUSE";
              const nextTargets = alreadyTargeted
                ? existingTargets.filter((item) => item.service !== service)
                : [...existingTargets, { action: defaultAct, service }].slice(0, 6);
              const keepPredReq = exercise.data?.successCriteria?.predictionRequired ?? true;
              const smartImpactPaths = pickCoveringPaths(
                nextTargets.length > 0 ? nextTargets.map((item) => item.service) : [service],
              );
              saveVisualExercise.mutate({
                exerciseType: "CHANGE_IMPACT",
                predictionRequired: keepPredReq,
                predictionMode: "BLAST_RADIUS",
                minImpactF1: keepPredReq
                  ? String(exercise.data?.successCriteria?.minImpactF1 ?? 0.7)
                  : "",
                targetChangeActions: nextTargets,
                targetChangeAction: nextTargets[0] ?? null,
                stoppedServices: [],
                minReplicas: [],
                maxErrorRatePercent: "",
                maxP95Ms: "",
                baselinePath: smartImpactPaths[0] ?? pickSmartPath(service),
                baselinePaths: smartImpactPaths,
                allowedActions: ["PAUSE", "RESUME", "STOP", "START"],
                instructions: buildStudentExerciseInstructions({
                  exerciseType: "CHANGE_IMPACT",
                  targetAction: nextTargets[0] ?? null,
                  targetActions: nextTargets,
                  predictionRequired: keepPredReq,
                  minImpactF1: keepPredReq
                    ? Number(exercise.data?.successCriteria?.minImpactF1 ?? 0.7)
                    : 0.7,
                  locale,
                }),
              });
              return;
            }

            if (chipId === "author-scale-2x") {
              const existingMinReplicas = (
                exercise.data?.successCriteria?.minReplicas ?? []
              ).filter((item) => Boolean(item.service) && item.count >= 2);
              const alreadyScaled = existingMinReplicas.some((item) => item.service === service);
              const nextMinReplicas = alreadyScaled
                ? existingMinReplicas.filter((item) => item.service !== service)
                : [...existingMinReplicas, { service, count: 2 }].slice(0, 6);
              const keepLoadRps = exercise.data?.initialState?.initialLoadRps ?? 30;
              const keepMaxErr =
                exercise.data?.successCriteria?.maxErrorRatePercent != null
                  ? String(exercise.data.successCriteria.maxErrorRatePercent)
                  : "5";
              const nextTopology = previewTopology
                ? {
                    ...previewTopology,
                    blocks: previewTopology.blocks.map((b) =>
                      b.service === service ? { ...b, canScale: true } : b,
                    ),
                  }
                : undefined;
              saveVisualExercise.mutate({
                exerciseType: "SCALE_UNDER_LOAD",
                predictionRequired: false,
                minImpactF1: "",
                targetChangeAction: null,
                stoppedServices: [],
                initialLoadRps: keepLoadRps,
                minReplicas: nextMinReplicas,
                maxErrorRatePercent: keepMaxErr,
                allowedActions: ["SCALE", "SET_LOAD"],
                instructions: buildStudentExerciseInstructions({
                  exerciseType: "SCALE_UNDER_LOAD",
                  initialLoadRps: keepLoadRps,
                  minReplicas: nextMinReplicas,
                  maxErrorRatePercent: Number(keepMaxErr),
                  locale,
                }),
                ...(nextTopology ? { nextTopology } : {}),
              });
              return;
            }

            if (chipId === "author-cpu-target") {
              const curPct = initialCpuLimits[service];
              const isSameCpu = curPct != null && curPct < 100;
              const existingPct =
                Object.values(initialCpuLimits).find((p) => p > 0 && p < 100) ?? 10;
              const nextCpuLimits: Record<string, number> = isSameCpu
                ? Object.fromEntries(
                    Object.entries(initialCpuLimits).filter(([k]) => k !== service),
                  )
                : { ...initialCpuLimits, [service]: existingPct };
              const cpuServices = Object.keys(nextCpuLimits);
              const hasCpuAfter = cpuServices.length > 0;
              const nextLoadRps = exercise.data?.initialState?.initialLoadRps ?? 15;
              const nextMaxP95 = exercise.data?.successCriteria?.maxP95Ms ?? 500;
              const smartCpuPaths = pickCoveringPaths(cpuServices);
              saveVisualExercise.mutate({
                exerciseType: "CONFIG_REGRESSION",
                blindMode: hasCpuAfter,
                predictionRequired: false,
                predictionMode: hasCpuAfter ? "ROOT_CAUSE" : "BLAST_RADIUS",
                minImpactF1: "",
                targetChangeAction: null,
                stoppedServices: [],
                cpuLimits: nextCpuLimits,
                initialLoadRps: nextLoadRps,
                minReplicas: [],
                maxErrorRatePercent: "0",
                maxP95Ms: String(nextMaxP95),
                ...(smartCpuPaths.length > 0
                  ? { baselinePath: smartCpuPaths[0]!, baselinePaths: smartCpuPaths }
                  : {}),
                allowedActions: ["THROTTLE_CPU", "SCALE", "SET_LOAD"],
                instructions: buildStudentExerciseInstructions({
                  exerciseType: "CONFIG_REGRESSION",
                  initialCpuLimits: nextCpuLimits,
                  initialLoadRps: nextLoadRps,
                  baselinePaths: smartCpuPaths,
                  predictionRequired: false,
                  predictionMode: hasCpuAfter ? "ROOT_CAUSE" : "BLAST_RADIUS",
                  blindMode: hasCpuAfter,
                  maxErrorRatePercent: 0,
                  maxP95Ms: nextMaxP95,
                  locale,
                }),
              });
            }
          },
          onUpdateGoalRule: (patch) => {
            saveVisualExercise.mutate(patch);
          },
          onToggleWire: (from: string, to: string) => {
            const isSame =
              currentRequiredTraceEdge?.from === from && currentRequiredTraceEdge?.to === to;
            saveVisualExercise.mutate({
              requiredTraceEdge: isSame ? null : { from, to },
            });
          },
          onApplyLiveDemoAsExercise: (derived: DerivedExerciseFromDemo) => {
            const nextTopology = previewTopology
              ? {
                  ...previewTopology,
                  blocks: previewTopology.blocks.map((b) => ({
                    ...b,
                    initiallyStopped: derived.stoppedServices.includes(b.service),
                    canScale: derived.scalableServices.includes(b.service) ? true : b.canScale,
                  })),
                }
              : undefined;
            saveVisualExercise.mutate({
              exerciseType: derived.exerciseType,
              predictionRequired: derived.predictionRequired,
              ...(derived.predictionMode ? { predictionMode: derived.predictionMode } : {}),
              ...(derived.blindMode !== undefined ? { blindMode: derived.blindMode } : {}),
              minImpactF1: derived.minImpactF1 != null ? String(derived.minImpactF1) : "",
              targetChangeAction: derived.targetChangeAction,
              stoppedServices: derived.stoppedServices,
              ...(derived.initialCpuLimits ? { cpuLimits: derived.initialCpuLimits } : {}),
              ...(derived.initialLoadRps !== undefined
                ? { initialLoadRps: derived.initialLoadRps }
                : {}),
              minReplicas: derived.minReplicas,
              allowedActions: derived.allowedActions,
              maxErrorRatePercent: derived.maxErrorRatePercent,
              ...(derived.maxP95Ms !== undefined ? { maxP95Ms: derived.maxP95Ms } : {}),
              baselinePath: pickSmartPath(
                derived.targetChangeAction?.service ??
                  Object.keys(derived.initialCpuLimits ?? {})[0] ??
                  derived.stoppedServices[0] ??
                  null,
              ),
              instructions: derived.instructions,
              ...(nextTopology ? { nextTopology } : {}),
            });
          },
          playtesting,
          onPlaytestAsStudent: async (patch) => {
            if (playtesting) return;
            setPlaytesting(true);
            setVisualError(null);
            try {
              if (patch && !(setup.data?.status === "ACTIVE" && Boolean(published))) {
                const isCustomMode = exercise.data?.successCriteria?.exerciseType === "CUSTOM";
                const hasCustomFault =
                  initialStoppedServices.length > 0 ||
                  Object.values(initialCpuLimits).some((p) => p > 0 && p < 100);
                const stoppedSet = new Set(initialStoppedServices);
                const minReplicas = patch.minReplicas
                  ? patch.minReplicas.filter(
                      (item) => item.service && item.count >= 2 && !stoppedSet.has(item.service),
                    )
                  : patch.replicaService &&
                      Number(patch.replicaCount) >= 2 &&
                      !stoppedSet.has(patch.replicaService)
                    ? [{ service: patch.replicaService, count: Number(patch.replicaCount) }]
                    : [];
                await saveVisualExercise.mutateAsync({
                  instructions: patch.instructions,
                  baselinePath: patch.baselinePath,
                  ...(patch.baselinePaths !== undefined
                    ? { baselinePaths: patch.baselinePaths }
                    : {}),
                  ...(patch.initialLoadRps !== undefined
                    ? { initialLoadRps: patch.initialLoadRps }
                    : {}),
                  maxErrorRatePercent: patch.maxErrorRatePercent,
                  ...(patch.maxP95Ms !== undefined ? { maxP95Ms: patch.maxP95Ms } : {}),
                  ...(isCustomMode
                    ? {
                        blindMode: hasCustomFault,
                        predictionRequired: hasCustomFault,
                        predictionMode: hasCustomFault
                          ? ("ROOT_CAUSE" as const)
                          : ("BLAST_RADIUS" as const),
                        minImpactF1: hasCustomFault ? "0.7" : "",
                      }
                    : {
                        ...(patch.minImpactF1 !== undefined
                          ? { minImpactF1: patch.minImpactF1 }
                          : {}),
                        ...(patch.predictionRequired !== undefined
                          ? { predictionRequired: patch.predictionRequired }
                          : {}),
                        ...(patch.predictionMode !== undefined
                          ? { predictionMode: patch.predictionMode }
                          : {}),
                        ...(patch.blindMode !== undefined ? { blindMode: patch.blindMode } : {}),
                      }),
                  ...(patch.maxActions !== undefined ? { maxActions: patch.maxActions } : {}),
                  ...(patch.maxExtraReplicas !== undefined
                    ? { maxExtraReplicas: patch.maxExtraReplicas }
                    : {}),
                  ...(patch.rules !== undefined ? { rules: patch.rules } : {}),
                  ...(patch.allowedActions !== undefined
                    ? { allowedActions: patch.allowedActions }
                    : {}),
                  ...(patch.requiredTraceEdge !== undefined
                    ? { requiredTraceEdge: patch.requiredTraceEdge }
                    : {}),
                  ...(isCustomMode
                    ? { targetChangeAction: null, targetChangeActions: [] }
                    : patch.targetChangeActions !== undefined
                      ? {
                          targetChangeActions: patch.targetChangeActions,
                          targetChangeAction: patch.targetChangeActions[0] ?? null,
                        }
                      : {}),
                  minReplicas,
                });
              } else {
                await visualSaveChainRef.current;
              }
              if (activeLabLiveOrBooting?.id) {
                await stopRuntime
                  .mutateAsync({ sessionId: activeLabLiveOrBooting.id, action: "cancel" })
                  .catch(() => undefined);
              }
              setSelectedSessionId("");
              await cache.invalidateQueries({ queryKey: ["api", "student-lab-context"] });
              await cache.invalidateQueries({ queryKey: ["api", "student-studio-sessions"] });
              const baseHref = buildStudioLiveHref({
                workspaceId,
                assignmentId,
                mode: "student",
                returnTo: returnHref,
              });
              router.push(`${baseHref}&playtest=fresh`);
            } catch (cause) {
              setVisualError(cause);
            } finally {
              setPlaytesting(false);
            }
          },
          onSaveMission: (patch) => {
            const isCustomMode = exercise.data?.successCriteria?.exerciseType === "CUSTOM";
            const hasCustomFault =
              initialStoppedServices.length > 0 ||
              Object.values(initialCpuLimits).some((p) => p > 0 && p < 100);
            const stoppedSet = new Set(initialStoppedServices);
            const minReplicas = patch.minReplicas
              ? patch.minReplicas.filter(
                  (item) => item.service && item.count >= 2 && !stoppedSet.has(item.service),
                )
              : patch.replicaService &&
                  Number(patch.replicaCount) >= 2 &&
                  !stoppedSet.has(patch.replicaService)
                ? [{ service: patch.replicaService, count: Number(patch.replicaCount) }]
                : [];
            saveVisualExercise.mutate({
              instructions: patch.instructions,
              baselinePath: patch.baselinePath,
              ...(patch.baselinePaths !== undefined ? { baselinePaths: patch.baselinePaths } : {}),
              ...(patch.initialLoadRps !== undefined
                ? { initialLoadRps: patch.initialLoadRps }
                : {}),
              maxErrorRatePercent: patch.maxErrorRatePercent,
              ...(patch.maxP95Ms !== undefined ? { maxP95Ms: patch.maxP95Ms } : {}),
              ...(isCustomMode
                ? {
                    blindMode: hasCustomFault,
                    predictionRequired: hasCustomFault,
                    predictionMode: hasCustomFault
                      ? ("ROOT_CAUSE" as const)
                      : ("BLAST_RADIUS" as const),
                    minImpactF1: hasCustomFault ? "0.7" : "",
                  }
                : {
                    ...(patch.minImpactF1 !== undefined ? { minImpactF1: patch.minImpactF1 } : {}),
                    ...(patch.predictionRequired !== undefined
                      ? { predictionRequired: patch.predictionRequired }
                      : {}),
                    ...(patch.predictionMode !== undefined
                      ? { predictionMode: patch.predictionMode }
                      : {}),
                    ...(patch.blindMode !== undefined ? { blindMode: patch.blindMode } : {}),
                  }),
              ...(patch.maxActions !== undefined ? { maxActions: patch.maxActions } : {}),
              ...(patch.maxExtraReplicas !== undefined
                ? { maxExtraReplicas: patch.maxExtraReplicas }
                : {}),
              ...(patch.rules !== undefined ? { rules: patch.rules } : {}),
              ...(patch.allowedActions !== undefined
                ? { allowedActions: patch.allowedActions }
                : {}),
              ...(patch.requiredTraceEdge !== undefined
                ? { requiredTraceEdge: patch.requiredTraceEdge }
                : {}),
              ...(isCustomMode
                ? { targetChangeAction: null, targetChangeActions: [] }
                : patch.targetChangeActions !== undefined
                  ? {
                      targetChangeActions: patch.targetChangeActions,
                      targetChangeAction: patch.targetChangeActions[0] ?? null,
                    }
                  : {}),
              minReplicas,
            });
          },
          onCaptureCanvasState: (captured) => {
            const nextTopology = previewTopology
              ? {
                  ...previewTopology,
                  blocks: previewTopology.blocks.map((b) => ({
                    ...b,
                    initiallyStopped: captured.stoppedServices.includes(b.service),
                  })),
                  connections: previewTopology.connections.map((c) => ({
                    ...c,
                    initiallyStopped: captured.stoppedControllers.includes(c.controllerService),
                  })),
                }
              : undefined;
            saveVisualExercise.mutate({
              stoppedServices: captured.stoppedServices,
              stoppedControllers: captured.stoppedControllers,
              minReplicas: captured.minReplicas,
              ...(nextTopology ? { nextTopology } : {}),
            });
          },
        }
      : undefined;

  const labTitle =
    (isAuthorMode ? assignment?.title : studentContext.data?.assignment?.title) ?? "";
  const studentExercise = !isAuthorMode ? studentContext.data?.studioExercise : null;
  const isAuthorPreparing = Boolean(
    isAuthorMode &&
    projectId &&
    !previewTopology &&
    !isRuntimeReady &&
    sessionList.length === 0 &&
    (autoStudio.isPending ||
      (!autoStudio.error &&
        ((autoLinkedLabRef.current !== assignmentId && setup.data?.status !== "ARCHIVED") ||
          runtimeConfig.isFetching ||
          readiness.isFetching ||
          exercise.isFetching ||
          setup.isFetching ||
          assignments.isFetching))),
  );
  const showAuthorCanvas = isRuntimeReady || Boolean(previewTopology) || sessionList.length > 0;
  const isInitialLoading =
    workspaces.isPending ||
    (isAuthorMode
      ? assignments.isPending ||
        (!projectId && setup.isPending) ||
        (Boolean(projectId) && !previewTopology && (runtimeConfig.isPending || readiness.isPending))
      : studentContext.isPending);
  const initialLoadError =
    (!workspaces.isFetching ? workspaces.error : null) ??
    (isAuthorMode
      ? !assignments.isFetching
        ? assignments.error
        : null
      : !workspaces.isPending && !studentContext.isFetching
        ? studentContext.error
        : null) ??
    null;

  const isWorkbenchActive =
    Boolean(workspaceId && assignmentId) &&
    !isInitialLoading &&
    !initialLoadError &&
    !courseIsPaused &&
    !studentQuizLocked &&
    !(isAuthorMode && !projectId) &&
    !(isAuthorMode && !showAuthorCanvas);

  const studioModuleNav = useMemo(() => {
    if (isAuthorMode || !workspaceId || !assignmentId) {
      return {
        prev: null as { title: string; href: string } | null,
        next:
          workspaceId && assignmentId
            ? {
                title: t("Written assignment & submit", "Bài tập tự luận & Nộp bài"),
                href: submitHref,
              }
            : null,
      };
    }
    const rawModules = publishedCourse.data?.snapshot?.modules;
    if (!Array.isArray(rawModules)) {
      return {
        prev: null as { title: string; href: string } | null,
        next: {
          title: t("Written assignment & submit", "Bài tập tự luận & Nộp bài"),
          href: submitHref,
        },
      };
    }
    const owningModule = rawModules.find(
      (mod) =>
        Array.isArray(mod.items) && mod.items.some((item) => item.assignmentId === assignmentId),
    );
    if (!owningModule) {
      return {
        prev: null as { title: string; href: string } | null,
        next: {
          title: t("Written assignment & submit", "Bài tập tự luận & Nộp bài"),
          href: submitHref,
        },
      };
    }
    const mappedItems: OutlineItemData[] = (owningModule.items ?? [])
      .filter((item) => item.type !== "ESSAY")
      .map((item) => ({
        id: item.id,
        type: item.type as OutlineItemData["type"],
        title: item.title,
        description: item.description ?? null,
        position: item.position,
        assignmentId: item.assignmentId ?? null,
        required: item.required,
        content: item.content,
      }));
    const expanded = expandModuleFlowItems(mappedItems, [], locale, {
      courseCode: workspace?.code,
      modulePosition: owningModule.position,
    });
    const activeIdx = expanded.findIndex(
      (item) =>
        item.assignmentId === assignmentId && resolveModuleFlowKind(item) === "STUDIO_RUNTIME",
    );
    const prevItem = activeIdx > 0 ? expanded[activeIdx - 1] : undefined;
    const nextItem =
      activeIdx >= 0 && activeIdx < expanded.length - 1 ? expanded[activeIdx + 1] : undefined;
    const hrefForNeighbor = (neighbor: OutlineItemData): string => {
      if (neighbor.id.startsWith("module-submit:") && neighbor.assignmentId) {
        return `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(neighbor.assignmentId)}&step=3#lab-submit`;
      }
      const neighborKind = resolveModuleFlowKind(neighbor);
      if (neighbor.assignmentId && neighborKind === "STATIC_DIAGRAM") {
        return `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(neighbor.assignmentId)}&step=1`;
      }
      if (neighbor.assignmentId && neighborKind === "STUDIO_RUNTIME") {
        return buildStudioLiveHref({
          workspaceId,
          assignmentId: neighbor.assignmentId,
          mode: "student",
          returnTo: `/roadmap?workspace=${encodeURIComponent(workspaceId)}`,
        });
      }
      return `/roadmap?workspace=${encodeURIComponent(workspaceId)}&item=${encodeURIComponent(neighbor.id)}`;
    };
    return {
      prev: prevItem ? { title: prevItem.title, href: hrefForNeighbor(prevItem) } : null,
      next:
        nextItem && !nextItem.id.startsWith("module-submit:")
          ? { title: nextItem.title, href: hrefForNeighbor(nextItem) }
          : {
              title: t("Written assignment & submit", "Bài tập tự luận & Nộp bài"),
              href: submitHref,
            },
    };
  }, [
    isAuthorMode,
    workspaceId,
    assignmentId,
    publishedCourse.data?.snapshot?.modules,
    locale,
    workspace?.code,
    submitHref,
    t,
  ]);

  const headerLeft = (
    <div className="flex min-w-0 items-center gap-2">
      <Link
        href={isAuthorMode ? returnHref : courseBackHref}
        aria-label={
          isAuthorMode
            ? t("Back to Lab Setup", "Về thiết lập Lab")
            : t("Back to course", "Quay lại khóa học")
        }
        title={
          isAuthorMode
            ? t("Back to Lab Setup", "Về thiết lập Lab")
            : t("Back to course", "Quay lại khóa học")
        }
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2 text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
      >
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">
          {isAuthorMode ? t("Back", "Quay lại") : t("Back to course", "Quay lại khóa học")}
        </span>
      </Link>

      <span className="shrink-0 whitespace-nowrap text-[13px] font-bold tracking-tight text-foreground">
        MAVIS Live
      </span>
      {labTitle && (
        <div
          className={`hidden min-w-0 items-center gap-1.5 overflow-hidden ${isAuthorMode ? "2xl:flex" : "xl:flex"}`}
          title={labTitle}
        >
          <span className="shrink-0 text-muted-foreground/60" aria-hidden="true">
            /
          </span>
          <span className="min-w-0 max-w-[155px] truncate text-[13px] font-medium text-muted-foreground 2xl:max-w-[215px]">
            {labTitle}
          </span>
        </div>
      )}

      {isAuthorMode && setupLab?.topologyFrozen && !published && (
        <Badge variant="success" className="hidden shrink-0 whitespace-nowrap xl:inline-flex">
          {t("Frozen", "Đã khóa")}
        </Badge>
      )}
    </div>
  );

  const headerRight = (
    <div className="flex shrink-0 items-center gap-1">
      {isAuthorMode && projectId && (
        <>
          {published && assignmentId && (
            <PublishCourseLab
              workspaceId={workspaceId}
              assignmentId={assignmentId}
              position={setupLab?.position}
              topologyFrozen={Boolean(setupLab?.topologyFrozen)}
              sessionId={verifiedSession?.id}
              compact
            />
          )}
          <Button
            type="button"
            size="sm"
            className="h-8 shrink-0 whitespace-nowrap bg-emerald-600 px-2 text-xs text-white hover:bg-emerald-500"
            onClick={() => {
              const isFrozenActiveCourse = setup.data?.status === "ACTIVE";
              if (!assignment || isFrozenActiveCourse) {
                router.push(publishHref);
                return;
              }
              setExportTitle(assignment.title ?? "");
              updateAssignment.reset();
              setExportDescription(assignment.instructions ?? "");
              setExportModalOpen(true);
            }}
          >
            <span className="hidden xl:inline">
              {isCurriculumStudioFlow
                ? t("Review & Save", "Review & Lưu")
                : t("Done · Course Builder", "Xong · Khung khóa học")}
            </span>
            <span className="xl:hidden">{t("Done", "Xong")}</span>
            <ArrowRight className="ml-1 size-3" aria-hidden="true" />
          </Button>
        </>
      )}

      {!isAuthorMode && !studentQuizLocked && (
        <>
          {showCapacitySnapshot && capacitySnapshotCopy && liveCapacitySnapshot && (
            <details className="relative shrink-0" data-testid="studio-capacity-indicator">
              <summary
                title={capacitySnapshotCopy.detail}
                className={`inline-flex h-8 cursor-pointer list-none items-center gap-1 rounded-lg border px-2 text-[11px] font-medium [&::-webkit-details-marker]:hidden ${
                  capacitySnapshotCopy.tone === "warn"
                    ? "border-amber-300/80 bg-amber-50/80 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-100"
                    : "border-border bg-card text-muted-foreground"
                }`}
              >
                <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden xl:inline">{capacitySnapshotCopy.label}</span>
                <span className="xl:hidden">
                  {liveCapacitySnapshot.queuePosition
                    ? `#${liveCapacitySnapshot.queuePosition}`
                    : liveCapacitySnapshot.atCapacity
                      ? t("Full", "Đầy")
                      : (liveCapacitySnapshot.queuedSessions ?? t("Slots", "Slot"))}
                </span>
              </summary>
              <div
                role="status"
                data-testid="studio-capacity-popover"
                className="absolute right-0 top-9 z-50 w-72 max-w-[85vw] space-y-1 rounded-lg border border-border bg-card p-3 text-left text-xs text-foreground shadow-lg"
              >
                <p className="font-semibold">{t("Studio capacity", "Sức chứa Studio")}</p>
                <p className="text-muted-foreground">{capacitySnapshotCopy.detail}</p>
                {liveCapacitySnapshot.allocationMode && (
                  <p className="font-mono text-[10px] text-muted-foreground">
                    {liveCapacitySnapshot.allocationMode}
                    {liveCapacitySnapshot.queueFull ? t(" · queue full", " · hàng chờ đầy") : ""}
                  </p>
                )}
              </div>
            </details>
          )}
          {showTraceCoverage && (
            <details className="relative shrink-0" data-testid="studio-trace-coverage-indicator">
              <summary
                title={traceCoverageCopy.label}
                className={`inline-flex h-8 cursor-pointer list-none items-center gap-1 rounded-lg border px-2 text-[11px] font-medium [&::-webkit-details-marker]:hidden ${tracePillClass}`}
              >
                <Activity className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden lg:inline">{traceCoverageCopy.shortLabel}</span>
                <span className="lg:hidden">
                  {traceCoverage.telemetryDerived
                    ? traceCoverageCopy.shortLabel
                    : traceCoverage.status}
                </span>
              </summary>
              <div
                role="status"
                data-testid="studio-trace-coverage-popover"
                className="absolute right-0 top-9 z-50 w-80 max-w-[85vw] space-y-1.5 rounded-lg border border-border bg-card p-3 text-left text-xs text-foreground shadow-lg"
              >
                <p className="font-semibold">{traceCoverageCopy.label}</p>
                <p className="leading-relaxed text-muted-foreground">
                  {traceCoverageCopy.explanation}
                </p>
                {traceCoverageCopy.countsText && (
                  <p className="font-mono text-[11px] text-foreground">
                    {traceCoverageCopy.countsText}
                  </p>
                )}
                <p className="font-mono text-[10px] text-muted-foreground">
                  traceStatus: {traceCoverage.rawStatus ?? t("not reported", "chưa báo cáo")}
                  {traceCoverage.evidenceStatus
                    ? ` · evidenceStatus: ${traceCoverage.evidenceStatus}`
                    : ""}
                  {traceCoverage.traceQuality ? ` · ${traceCoverage.traceQuality}` : ""}
                </p>
                {traceCoverage.warnings.length > 0 && (
                  <p className="text-[10.5px] leading-relaxed text-amber-800 dark:text-amber-200">
                    {traceCoverage.warnings.slice(0, 2).join(" · ")}
                  </p>
                )}
              </div>
            </details>
          )}
          {!canManage && studioModuleNav.prev && (
            <Button
              asChild
              size="sm"
              variant="outline"
              title={studioModuleNav.prev.title}
              className="h-8 shrink-0 whitespace-nowrap px-2 text-xs"
            >
              <Link href={studioModuleNav.prev.href}>
                <ChevronLeft className="mr-0.5 size-3.5" aria-hidden="true" />
                {t("Previous", "Trước")}
              </Link>
            </Button>
          )}
          {canManage && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={returningToAuthor}
                title={t(
                  "Stop playtest Docker & return to 3D Author Mode",
                  "Dừng phiên chạy thử & quay lại soạn bài 3D (Docker tắt)",
                )}
                className="h-8 shrink-0 whitespace-nowrap px-2 text-xs"
                onClick={() => {
                  void (async () => {
                    setReturningToAuthor(true);
                    try {
                      const liveId = activeLabLiveOrBooting?.id || activeSessionId;
                      if (liveId && activeLabLiveOrBooting) {
                        await stopRuntime
                          .mutateAsync({ sessionId: liveId, action: "cancel" })
                          .catch(() => undefined);
                      }
                      setSelectedSessionId("");
                      router.push(
                        buildStudioLiveHref({
                          workspaceId,
                          assignmentId,
                          mode: "author",
                          returnTo: returnHref,
                        }),
                      );
                    } finally {
                      setReturningToAuthor(false);
                    }
                  })();
                }}
              >
                {returningToAuthor ? (
                  t("Stopping…", "Đang dừng…")
                ) : (
                  <>
                    <span className="hidden 2xl:inline">
                      {t("Back to Author", "Quay lại soạn bài")}
                    </span>
                    <span className="2xl:hidden">{t("Author", "Soạn bài")}</span>
                  </>
                )}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={returningToAuthor}
                title={t(
                  "Stop playtest Docker, save Lab & review it",
                  "Dừng phiên chạy thử, lưu Lab & review",
                )}
                className="h-8 shrink-0 whitespace-nowrap bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-500"
                onClick={() => {
                  void (async () => {
                    setReturningToAuthor(true);
                    try {
                      const liveId = activeLabLiveOrBooting?.id || activeSessionId;
                      if (liveId && activeLabLiveOrBooting) {
                        await stopRuntime
                          .mutateAsync({ sessionId: liveId, action: "cancel" })
                          .catch(() => undefined);
                      }
                      setSelectedSessionId("");
                      const isFrozenActiveCourse = setup.data?.status === "ACTIVE";
                      if (!assignment || isFrozenActiveCourse) {
                        router.push(publishHref);
                        return;
                      }
                      setExportTitle(assignment.title ?? "");
                      updateAssignment.reset();
                      setExportDescription(assignment.instructions ?? "");
                      setExportModalOpen(true);
                    } finally {
                      setReturningToAuthor(false);
                    }
                  })();
                }}
              >
                <span className="hidden xl:inline">
                  {isCurriculumStudioFlow
                    ? t("Review & Save", "Review & Lưu")
                    : t("Done · Course Builder", "Xong · Khung khóa học")}
                </span>
                <span className="xl:hidden">{t("Done", "Xong")}</span>
                <ArrowRight className="ml-1 size-3" aria-hidden="true" />
              </Button>
            </>
          )}
          {!canManage && studioModuleNav.next && (
            <Button
              asChild
              size="sm"
              variant="outline"
              title={studioModuleNav.next.title}
              className="h-8 shrink-0 whitespace-nowrap px-2 text-xs"
            >
              <Link href={studioModuleNav.next.href}>
                {t("Next", "Tiếp theo")}
                <ChevronRight className="ml-0.5 size-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
        </>
      )}
    </div>
  );

  const missionCardProps = useMemo(() => {
    if (isAuthorMode || studentQuizLocked) return undefined;
    if (!studentExercise && !liveStudioVerified) return undefined;
    const rawInstructions = studentExercise?.instructions?.trim() ?? "";
    const shouldReRenderLocale =
      Boolean(studentExercise) &&
      ((locale === "vi" && /^Goal:/i.test(rawInstructions)) ||
        (locale === "en" && /^Mục tiêu:/i.test(rawInstructions)));
    const localizedInstructions = (() => {
      if (!studentExercise || !shouldReRenderLocale) return studentExercise?.instructions ?? null;
      const exRecord = studentExercise as Record<string, unknown>;
      const sc = (studentExercise.successCriteria ?? {}) as Record<string, unknown>;
      const init = studentExercise.initialState;
      const basePaths =
        studentExercise.baselineRequests
          ?.map((r) => r.path)
          .filter((p): p is string => Boolean(p)) ?? [];
      const minReplicas = (studentExercise.successCriteria?.minReplicas ?? []).filter(
        (item): item is { service: string; count: number } =>
          Boolean(item.service && typeof item.count === "number"),
      );
      type InstructionParams = Parameters<typeof buildStudentExerciseInstructions>[0];
      const targetAction = (sc["targetChangeAction"] ?? null) as InstructionParams["targetAction"];
      const targetActions = (
        Array.isArray(sc["targetChangeActions"]) ? sc["targetChangeActions"] : []
      ) as NonNullable<InstructionParams["targetActions"]>;
      const inferredType = (
        typeof exRecord["exerciseType"] === "string"
          ? exRecord["exerciseType"]
          : typeof sc["exerciseType"] === "string"
            ? sc["exerciseType"]
            : targetActions.length > 0 || targetAction?.service
              ? "CHANGE_IMPACT"
              : (init?.stoppedServices?.length ?? 0) > 0 &&
                  Object.keys(init?.cpuLimits ?? {}).length > 0
                ? "CUSTOM"
                : (init?.stoppedServices?.length ?? 0) > 0
                  ? "CIRCUIT_BREAKER"
                  : Object.keys(init?.cpuLimits ?? {}).length > 0
                    ? "CONFIG_REGRESSION"
                    : minReplicas.length > 0
                      ? "SCALE_UNDER_LOAD"
                      : "CUSTOM"
      ) as InstructionParams["exerciseType"];
      return buildStudentExerciseInstructions({
        exerciseType: inferredType,
        targetAction,
        targetActions,
        stoppedServices: init?.stoppedServices ?? [],
        initialCpuLimits: init?.cpuLimits ?? {},
        initialLoadRps: init?.initialLoadRps ?? null,
        baselinePaths: basePaths,
        minReplicas,
        predictionRequired: Boolean(studentExercise.successCriteria?.predictionRequired),
        predictionMode:
          (studentExercise.successCriteria?.predictionMode as PredictionMode | null | undefined) ??
          "BLAST_RADIUS",
        blindMode: Boolean(studentExercise.successCriteria?.blindMode),
        maxActions: studentExercise.successCriteria?.maxActions ?? null,
        maxExtraReplicas: studentExercise.successCriteria?.maxExtraReplicas ?? null,
        minImpactF1: typeof sc["minImpactF1"] === "number" ? sc["minImpactF1"] : 0.7,
        maxErrorRatePercent: studentExercise.successCriteria?.maxErrorRatePercent ?? null,
        maxP95Ms: studentExercise.successCriteria?.maxP95Ms ?? null,
        rules: [],
        locale,
      });
    })();
    return {
      instructions: localizedInstructions,
      predictionRequired: Boolean(studentExercise?.successCriteria?.predictionRequired),
      predictionMode:
        (studentExercise?.successCriteria?.predictionMode as PredictionMode | null | undefined) ??
        null,
      blindMode: Boolean(studentExercise?.successCriteria?.blindMode),
      maxActions: studentExercise?.successCriteria?.maxActions ?? null,
      maxExtraReplicas: studentExercise?.successCriteria?.maxExtraReplicas ?? null,
      initialLoadRps: studentExercise?.initialState?.initialLoadRps ?? null,
      maxErrorRatePercent: studentExercise?.successCriteria?.maxErrorRatePercent ?? null,
      maxP95Ms: studentExercise?.successCriteria?.maxP95Ms ?? null,
      minReplicas: studentExercise?.successCriteria?.minReplicas ?? null,
      stoppedServices: studentExercise?.initialState?.stoppedServices ?? null,
      requiredTraceEdge: studentExercise?.successCriteria?.requiredTraceEdge ?? null,
      allowedActions: studentExercise?.allowedActions ?? null,
      submitHref,
      verified: liveStudioVerified,
    };
  }, [isAuthorMode, studentQuizLocked, studentExercise, liveStudioVerified, submitHref, locale]);

  return (
    <div className="flex h-svh w-screen flex-col overflow-hidden bg-background text-foreground">
      {/* Fallback App Bar only on loading/prepare/locked screens; when canvas is active, merged into 1 single top bar */}
      {!isWorkbenchActive && (
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3.5">
          {headerLeft}
          {headerRight}
        </header>
      )}

      {/* Friendly capacity state: slot/queue/active-session/cooldown limits are not raw errors. */}
      {capacityCopy && capacityNotice && (
        <section
          role="status"
          aria-live="polite"
          data-testid="studio-capacity-notice"
          data-capacity-kind={capacityNotice.kind}
          className="shrink-0 border-b border-amber-300/70 bg-amber-50/80 px-4 py-2.5 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <div className="mx-auto flex max-w-5xl flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <Clock3
                className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-1">
                <h2 className="text-[13px] font-semibold leading-snug">{capacityCopy.title}</h2>
                <p className="text-xs leading-relaxed text-amber-950/85 dark:text-amber-100/85">
                  {capacityCopy.body}
                </p>
                {capacityCopy.metrics.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {capacityCopy.metrics.map((metric) => (
                      <span
                        key={metric.label}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-300/70 bg-background/70 px-2 py-0.5 text-[11px] text-foreground"
                      >
                        <span className="text-muted-foreground">{metric.label}:</span>
                        <span className="font-mono font-semibold">{metric.value}</span>
                      </span>
                    ))}
                  </div>
                )}
                {capacityCopy.hint && (
                  <p className="text-[11px] leading-relaxed text-amber-900/75 dark:text-amber-100/70">
                    {capacityCopy.hint}
                  </p>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {capacityNotice.kind === "USER_ACTIVE" &&
                conflictTargetSessionId &&
                capacityCopy.stopOldLabel && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 px-2.5 text-xs"
                    disabled={stopRuntime.isPending}
                    onClick={() => stopOldStudioSession(conflictTargetSessionId)}
                  >
                    {stopRuntime.isPending
                      ? t("Stopping old session…", "Đang hủy phiên cũ…")
                      : capacityCopy.stopOldLabel}
                  </Button>
                )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 px-2.5 text-xs"
                disabled={capacityCopy.retryDisabled || startStudio.isPending}
                onClick={retryStudioStart}
              >
                <RefreshCw className="mr-1 size-3.5" aria-hidden="true" />
                {capacityCopy.retryLabel}
              </Button>
              <button
                type="button"
                onClick={() => {
                  setVisualError(null);
                  setConflictActiveSessionId(null);
                  startStudio.reset();
                }}
                className="rounded-md p-1.5 text-amber-900/80 hover:bg-amber-200/50 dark:text-amber-100/80 dark:hover:bg-amber-800/40"
                aria-label={capacityCopy.dismissLabel}
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Non-capacity error strips (suppress duplicate strip when full-screen initialLoadError is already shown) */}
      {!capacityNotice &&
        (autoStudio.error ||
          (!isAuthorMode && Boolean(visualError)) ||
          (startStudio.error && !activeSessionId && !initialLoadError)) && (
          <div
            role="alert"
            className="shrink-0 space-y-1 border-b border-destructive/30 bg-destructive/10 px-4 py-2"
          >
            {autoStudio.error && (
              <p className="text-xs font-medium text-destructive">
                {studioPreparationErrorCopy(autoStudio.error, locale, t)}
              </p>
            )}
            {!isAuthorMode && Boolean(visualError) && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-destructive">
                <span>{getLocalizedErrorMessage(visualError, locale)}</span>
                <div className="flex items-center gap-2">
                  {conflictTargetSessionId && (
                    <button
                      type="button"
                      disabled={stopRuntime.isPending}
                      onClick={() => stopOldStudioSession(conflictTargetSessionId)}
                      className="rounded border border-destructive/40 bg-destructive/15 px-2 py-0.5 text-[11px] font-semibold hover:bg-destructive/25 disabled:opacity-50"
                    >
                      {stopRuntime.isPending
                        ? t("Stopping old session…", "Đang hủy phiên cũ…")
                        : t("Stop old session", "Hủy phiên cũ")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setVisualError(null);
                      setConflictActiveSessionId(null);
                      startStudio.reset();
                    }}
                    className="rounded px-1.5 py-0.5 text-[11px] hover:bg-destructive/15"
                    aria-label={t("Dismiss error", "Đóng thông báo lỗi")}
                  >
                    ×
                  </button>
                </div>
              </div>
            )}
            {!visualError && startStudio.error && !activeSessionId && !initialLoadError && (
              <ErrorState error={startStudio.error} />
            )}
          </div>
        )}

      {/* Main Full-Viewport Studio Live Surface */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {!workspaceId ||
        !assignmentId ||
        (client.mode === "backend" &&
          (!isUuidSegment(workspaceId) || !isUuidSegment(assignmentId))) ? (
          <div
            role="alert"
            className="m-auto max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center shadow-sm"
          >
            <p className="text-sm font-medium text-foreground">
              {!workspaceId || !assignmentId
                ? t(
                    "Open Studio Live from a Lab workspace.",
                    "Hãy mở Studio Live từ một bài Lab trong lớp học.",
                  )
                : t(
                    "The workspace or Lab identifier in this URL is invalid.",
                    "Mã lớp học hoặc mã bài Lab trong đường dẫn không hợp lệ.",
                  )}
            </p>
            <Button asChild size="sm" variant="outline">
              <Link href={isUuidSegment(workspaceId) ? returnHref : "/courses"}>
                {t("Return to MAVIS", "Quay lại MAVIS")}
              </Link>
            </Button>
          </div>
        ) : initialLoadError ? (
          <div className="m-auto max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
            {initialLoadError instanceof ApiError && initialLoadError.status === 403 ? (
              <>
                <Lock className="mx-auto size-7 text-amber-500" aria-hidden="true" />
                <h1 className="text-base font-semibold text-foreground">
                  {t("This Lab is currently locked", "Bài Lab này hiện chưa được mở khóa")}
                </h1>
                <p className="text-xs leading-5 text-muted-foreground">
                  {t(
                    "Complete the prerequisite Lab(s) on your Course Roadmap before accessing MAVIS Studio here.",
                    "Hãy hoàn thành các bài Lab tiên quyết trên Lộ trình khóa học trước khi mở MAVIS Studio tại đây.",
                  )}
                </p>
                <Button asChild size="sm">
                  <Link href={`/roadmap?workspace=${encodeURIComponent(workspaceId)}`}>
                    {t("Back to Course Roadmap", "Quay lại Lộ trình khóa học")}
                  </Link>
                </Button>
              </>
            ) : (
              <>
                <ErrorState
                  error={initialLoadError}
                  onRetry={() => {
                    void workspaces.refetch();
                    if (isAuthorMode) void assignments.refetch();
                    else void studentContext.refetch();
                    void projectSessions.refetch();
                    if (activeSessionId) void studioStateQuery.refetch();
                  }}
                />
                <Button asChild size="sm" variant="outline">
                  <Link
                    href={
                      workspaceId
                        ? `/roadmap?workspace=${encodeURIComponent(workspaceId)}`
                        : returnHref
                    }
                  >
                    {t("Return to MAVIS", "Quay lại MAVIS")}
                  </Link>
                </Button>
              </>
            )}
          </div>
        ) : isInitialLoading ? (
          <div className="m-auto p-6">
            <LoadingState label={t("Loading Studio Live…", "Đang tải Studio Live…")} />
          </div>
        ) : courseIsPaused ? (
          <div className="m-auto max-w-md space-y-3 rounded-2xl border border-amber-400/50 bg-amber-50 p-6 text-center shadow-sm dark:bg-amber-500/10">
            <Lock
              className="mx-auto size-7 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <h1 className="text-base font-semibold text-foreground">
              {t("This course is temporarily paused", "Khóa học này đang tạm ngưng")}
            </h1>
            <p className="text-xs leading-5 text-muted-foreground">
              {t(
                "Studio Live actions are unavailable until the lecturer reopens the course. Your existing session and saved work have been kept.",
                "Các thao tác Studio Live tạm thời bị khóa đến khi giảng viên mở lại khóa học. Phiên làm việc và nội dung đã lưu của bạn vẫn được giữ nguyên.",
              )}
            </p>
            {workspace?.coursePauseReason && (
              <p className="rounded-lg border border-amber-400/40 bg-background/70 px-3 py-2 text-left text-xs text-foreground">
                <span className="font-semibold">{t("Reason: ", "Lý do: ")}</span>
                {workspace.coursePauseReason}
              </p>
            )}
            {workspace?.courseResumeAt && (
              <p className="text-xs text-muted-foreground">
                {t("Expected to reopen: ", "Dự kiến mở lại: ")}
                {new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-US", {
                  dateStyle: "medium",
                  timeStyle: "short",
                }).format(new Date(workspace.courseResumeAt))}
              </p>
            )}
            <Button asChild size="sm" variant="outline">
              <Link href={`/roadmap?workspace=${encodeURIComponent(workspaceId)}`}>
                {t("Back to Course Roadmap", "Quay lại Lộ trình khóa học")}
              </Link>
            </Button>
          </div>
        ) : studentQuizLocked ? (
          <div
            data-tour="studio-quiz-gate"
            className="m-auto max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center shadow-sm"
          >
            <Lock className="mx-auto size-7 text-amber-500" aria-hidden="true" />
            <h1 className="text-base font-semibold text-foreground">
              {t("Runtime access required", "Cần điều kiện truy cập Runtime")}
            </h1>
            <p className="text-xs leading-5 text-muted-foreground">
              {quizGateTarget
                ? t(
                    "Pass the Module Quiz (>= 70%) before starting your MAVIS Runtime Studio session.",
                    "Đạt từ 70% trở lên bài Quiz của Module trước khi mở phòng thực hành MAVIS Runtime Studio.",
                  )
                : t(
                    "Complete the required course work before starting your MAVIS Runtime Studio session.",
                    "Hoàn tất các yêu cầu của khóa học trước khi bắt đầu phiên MAVIS Runtime Studio.",
                  )}
            </p>
            <Button asChild size="sm">
              <Link
                href={
                  quizGateTarget
                    ? `/roadmap?workspace=${encodeURIComponent(workspaceId)}&item=${encodeURIComponent(quizGateTarget.id)}`
                    : returnHref
                }
              >
                {quizGateTarget
                  ? t("Take Module Quiz", "Làm bài Quiz ngay")
                  : t("Return to Lab", "Quay lại Lab")}
              </Link>
            </Button>
          </div>
        ) : isAuthorMode && !projectId ? (
          <div className="m-auto max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
            <Lock className="mx-auto size-7 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-foreground">
              {t(
                "Import a repository with Docker Compose in Step 1 (Repository) first.",
                "Hãy nhập kho mã nguồn có Docker Compose ở Bước 1 (Repository) trước.",
              )}
            </p>
            <Button asChild size="sm" variant="outline">
              <Link
                href={`/references?workspace=${encodeURIComponent(workspaceId)}&from=first-setup`}
              >
                {t("Go to Step 1 (Repository)", "Về Bước 1 (Repository)")}
              </Link>
            </Button>
          </div>
        ) : isAuthorMode && !showAuthorCanvas ? (
          isAuthorPreparing ? (
            <div className="m-auto p-6">
              <LoadingState label={t("Preparing Visual Studio 3D…", "Đang chuẩn bị Studio 3D…")} />
            </div>
          ) : (
            <div className="m-auto max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
              <h1 className="text-base font-semibold text-foreground">
                {t("Unable to load 3D Studio topology", "Không thể tải sơ đồ Studio 3D")}
              </h1>
              {autoStudio.error && (
                <p
                  role="alert"
                  className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-left text-xs leading-5 text-destructive"
                >
                  {studioPreparationErrorCopy(autoStudio.error, locale, t)}
                </p>
              )}
              {readinessBlockers.length > 0 ? (
                <ul className="list-disc space-y-1 rounded-lg border border-amber-400/40 bg-amber-50/80 px-4 py-2.5 text-left text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-300">
                  {readinessBlockers.slice(0, 4).map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              ) : (runtimeConfig.error ?? readiness.error) ? (
                <p
                  role="alert"
                  className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-left text-xs text-destructive"
                >
                  {getLocalizedErrorMessage(runtimeConfig.error ?? readiness.error, locale)}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={autoStudio.isPending}
                  onClick={runPrepareRuntime}
                >
                  {t("Retry", "Thử lại")}
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href={returnHref}>{t("Back to Lab Setup", "Về thiết lập Lab")}</Link>
                </Button>
              </div>
            </div>
          )
        ) : (
          <LiveStudioWorkbench
            standalone
            standaloneHeader={{ left: headerLeft, right: headerRight }}
            sessions={sessionList}
            sessionId={activeSessionId}
            projectId={projectId ?? undefined}
            projectName={!isAuthorMode ? labTitle || undefined : undefined}
            onSelectSession={selectSession}
            // Source-contract marker: onStartSession={isAuthorMode ? undefined : () => {
            onStartSession={
              isAuthorMode
                ? undefined
                : () => {
                    retryStudioStart();
                  }
            }
            starting={
              isAuthorMode
                ? false
                : // Source-contract marker: startStudio.isPending || (isFreshPlaytest && canManage && !activeSessionId) || cooldownRemainingSec > 0
                  startStudio.isPending ||
                  (isFreshPlaytest && canManage && !activeSessionId) ||
                  cooldownRemainingSec > 0
            }
            hideSwitchToSandbox
            previewTopology={displayTopology}
            previewModelId={previewModelId}
            previewServiceMappings={previewServiceMappings}
            authoring={authoringProps}
            missionCard={missionCardProps}
          />
        )}
      </main>
      {exportModalOpen && assignment && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("Save Studio Lab", "Lưu Studio Lab")}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!updateAssignment.isPending) {
              updateAssignment.reset();
              setExportModalOpen(false);
            }
          }}
        >
          <form
            className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-6 text-card-foreground shadow-xl"
            onClick={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              const cleanTitle = exportTitle.trim();
              if (!cleanTitle || updateAssignment.isPending) return;
              const existingPolicy =
                assignment.aiPolicy && typeof assignment.aiPolicy === "object"
                  ? (assignment.aiPolicy as Record<string, unknown>)
                  : {};
              const preservedTier = resolveLabTier(assignment);
              const persistedLabMode =
                preservedTier === "THEORY_ONLY" ? "THEORY_QUIZ" : preservedTier;
              const referenceModelId =
                assignment.labOrder != null
                  ? (assignment.referenceSource?.modelId ?? undefined)
                  : (assignment.referenceSource?.modelId ?? previewModelId ?? undefined);
              const payload: Record<string, unknown> = {
                workspaceId,
                assignmentId: assignment.id,
                title: cleanTitle,
                description: exportDescription,
                dueAt:
                  assignment.dueAt && assignment.dueAt !== "No deadline" ? assignment.dueAt : null,
                requireRuntimeTrace: preservedTier === "THEORY_QUIZ_STUDIO",
                labMode: persistedLabMode,
                aiPolicy: {
                  ...existingPolicy,
                  labTier: preservedTier,
                  skipQuiz: preservedTier === "THEORY_ONLY",
                },
                requiredDiagramTypes: [],
                clearReferenceSource: false,
                ...(referenceModelId ? { referenceModelId } : {}),
              };
              updateAssignment.mutate(payload as Parameters<typeof updateAssignment.mutate>[0], {
                onSuccess: () => {
                  void cache.invalidateQueries({ queryKey: ["api", "assignments"] });
                  void cache.invalidateQueries({ queryKey: ["api", "course-setup", workspaceId] });
                  toast.success(t("Lab saved.", "Đã lưu bài Lab."));
                  setExportModalOpen(false);
                  router.push(publishHref);
                },
              });
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-semibold">{t("Save Studio Lab", "Lưu Studio Lab")}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t(
                    `Save to your library, then review the lab for ${milestoneName}.`,
                    `Lưu vào thư viện, sau đó review Lab cho ${milestoneName}.`,
                  )}
                </p>
              </div>
              <button
                type="button"
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={t("Close", "Đóng")}
                disabled={updateAssignment.isPending}
                onClick={() => {
                  updateAssignment.reset();
                  setExportModalOpen(false);
                }}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">{t("Lab title", "Tên bài Lab")}</span>
              <Input
                autoFocus
                required
                maxLength={255}
                value={exportTitle}
                onChange={(event) => setExportTitle(event.target.value)}
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">{t("Description", "Mô tả")}</span>
              <Textarea
                rows={4}
                value={exportDescription}
                onChange={(event) => setExportDescription(event.target.value)}
              />
            </label>
            {updateAssignment.error && <ErrorState error={updateAssignment.error} />}
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={updateAssignment.isPending}
                onClick={() => {
                  updateAssignment.reset();
                  setExportModalOpen(false);
                }}
              >
                {t("Cancel", "Hủy")}
              </Button>
              <Button
                type="submit"
                size="sm"
                className="bg-emerald-600 text-white hover:bg-emerald-500"
                disabled={!exportTitle.trim() || updateAssignment.isPending}
              >
                {updateAssignment.isPending
                  ? t("Saving…", "Đang lưu…")
                  : isCurriculumStudioFlow
                    ? t("Save & Continue", "Lưu & Tiếp tục")
                    : t("Save & Finish", "Lưu & Hoàn tất")}
                <ArrowRight className="ml-1.5 size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function StandaloneStudioLive() {
  return (
    <Suspense
      fallback={
        <div className="flex h-svh w-screen items-center justify-center bg-[#FBFBF8] text-foreground">
          <LoadingState label="Loading Studio Live…" />
        </div>
      }
    >
      <RequireSession>
        <StandaloneStudioContent />
      </RequireSession>
    </Suspense>
  );
}
