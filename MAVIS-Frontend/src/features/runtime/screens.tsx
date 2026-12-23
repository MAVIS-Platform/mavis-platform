"use client";
import { useLocale } from "@/lib/i18n/locale-context";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
export function RuntimeStepperBanner({
  currentStep,
  projectId,
  canProceedToStep2 = true,
  canProceedToStep3 = true,
  onStep2Click,
  blockedReason,
}: {
  currentStep: 1 | 2 | 3;
  projectId?: string | undefined;
  canProceedToStep2?: boolean | undefined;
  canProceedToStep3?: boolean | undefined;
  onStep2Click?: (() => void) | undefined;
  blockedReason?: string | undefined;
}) {
  const { t } = useLocale();
  const steps = [
    {
      num: 1,
      title: t("Step 1: Configure Sandbox"),
      path: "/runtime-config",
      desc: t("Set resource limits and discover services"),
    },
    {
      num: 2,
      title: t("Step 2: Test Scenarios"),
      path: "/scenarios",
      desc: t("Define API request steps"),
    },
    {
      num: 3,
      title: t("Step 3: Run & Trace"),
      path: "/sessions",
      desc: t("Monitor execution and sequence diagrams"),
    },
  ];
  return (
    <div data-tour="runtime-stepper" className="rounded-xl border bg-card p-4 shadow-sm mb-5">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {steps.map((s) => {
          const isActive = s.num === currentStep;
          const isDone = s.num < currentStep;
          const isLocked =
            (s.num === 2 && currentStep === 1 && !canProceedToStep2) ||
            (s.num === 3 &&
              ((currentStep === 1 && !canProceedToStep2) ||
                (currentStep <= 2 && !canProceedToStep3)));
          const inner = (
            <>
              <div
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  isActive
                    ? "bg-primary text-primary-foreground"
                    : isDone
                      ? "bg-emerald-500 text-white"
                      : "bg-muted text-muted-foreground"
                }`}
              >
                {isDone ? "✓" : s.num}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold leading-tight">{s.title}</p>
                <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                  {isLocked && blockedReason ? blockedReason : s.desc}
                </p>
              </div>
            </>
          );
          if (isLocked) {
            return (
              <div
                key={s.num}
                aria-disabled="true"
                title={blockedReason || t("Complete the current step below before continuing")}
                className="rounded-lg border border-border/40 bg-muted/10 p-3 flex items-start gap-3 text-muted-foreground opacity-55 cursor-not-allowed select-none"
              >
                {inner}
              </div>
            );
          }
          if (s.num === 2 && currentStep === 1 && onStep2Click) {
            return (
              <button
                key={s.num}
                type="button"
                onClick={onStep2Click}
                className="rounded-lg border border-border/60 bg-muted/20 p-3 text-left transition flex items-start gap-3 text-muted-foreground hover:bg-muted/40"
              >
                {inner}
              </button>
            );
          }
          return (
            <Link
              key={s.num}
              href={`${s.path}${projectId ? `?project=${projectId}` : ""}`}
              className={`rounded-lg border p-3 transition flex items-start gap-3 ${
                isActive
                  ? "border-primary bg-primary/10 text-primary shadow-sm"
                  : isDone
                    ? "border-emerald-500/40 bg-emerald-500/5 text-foreground hover:bg-muted/50"
                    : "border-border/60 bg-muted/20 text-muted-foreground hover:bg-muted/40"
              }`}
            >
              {inner}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

import { useState, useEffect, useMemo, useRef } from "react";
import { Loader2 } from "lucide-react";
import {
  suggestRuntimeScenarios,
  automaticRuntimeDraft,
  toServiceEnvPrefix,
  boundRuntimeEnvironment,
  resolveRuntimeTargetModel,
  classifyApiFeatureCluster,
  type ApiFeatureClusterMeta,
  type RuntimeDraftStep,
  type RuntimeInput,
} from "./scenario-suggestions";
import { classifyScenarioStepTrust, resolveScenarioGroundingRejection } from "./studio-authoring-helpers";
import { ScenarioStepTrustBadge, StudioScenarioPreview } from "./studio-scenario-preview";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useApi, useApiMutation, useApiQuery, usePermission, useSelection } from "@/hooks/use-api";
import { RequestState, ErrorState, EmptyState } from "@/components/shared/request-state";
import { ConfirmDialog, FormField, Pagination, SelectField } from "@/components/shared/forms";
import { DetailPanel, StatusBadge } from "@/components/shared/data";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function httpMethodBadgeClass(method: string): string {
  switch (method.toUpperCase()) {
    case "GET":
      return "bg-emerald-500/15 text-emerald-500 border border-emerald-500/30";
    case "POST":
      return "bg-sky-500/15 text-sky-400 border border-sky-500/30";
    case "PUT":
      return "bg-amber-500/15 text-amber-400 border border-amber-500/30";
    case "PATCH":
      return "bg-violet-500/15 text-violet-400 border border-violet-500/30";
    case "DELETE":
      return "bg-rose-500/15 text-rose-400 border border-rose-500/30";
    default:
      return "bg-muted text-foreground border border-border";
  }
}

export function isKnownInfraName(svc: string): boolean {
  return /^(sandbox-|redis$|kafka$|zookeeper$|postgres$|postgresql$|mysql$|mariadb$|mongo$|mongodb$|rabbitmq$|zipkin$|jaeger$)/i.test(
    svc.trim(),
  );
}

export function sanitizeServiceRoles(
  roles?: Record<string, "APP" | "INFRA"> | Record<string, string>,
): Record<string, "APP" | "INFRA"> {
  if (!roles || typeof roles !== "object") return {};
  const out: Record<string, "APP" | "INFRA"> = {};
  for (const [k, v] of Object.entries(roles)) {
    if (isKnownInfraName(k)) {
      out[k] = "INFRA";
    } else if (v === "APP" || v === "INFRA") {
      out[k] = v;
    }
  }
  return out;
}

export interface Step1Draft {
  modelId?: string;
  snapshotId?: string;
  checkedSnapshotId?: string;
  profileId?: string;
  serviceMappings?: Record<string, string>;
  serviceRoles?: Record<string, "APP" | "INFRA">;
  serviceImageOverrides?: Record<string, string>;
  envVars?: Record<string, string>;
  secretValues?: Record<string, string>;
  secretReferences?: string[];
  dismissedSecretKeys?: string[];
  savedRevision?: number;
  plannedSnapshotId?: string;
  scenarioName?: string;
  plannedSteps?: RuntimeDraftStep[];
  plannedInputs?: Record<string, string>;
  plannedUserEdited?: boolean;
}

// shortcut: secrets are lost on full page reload, upgrade to a server-side draft if users complain.
const secretDrafts = new Map<string, Record<string, string>>();

export function readStep1Target(projectId: string): Step1Draft {
  const secretValues = secretDrafts.get(projectId);
  try {
    const raw =
      typeof window !== "undefined"
        ? window.sessionStorage.getItem(`mavis:runtime-target:${projectId}`)
        : null;
    const parsed = raw ? (JSON.parse(raw) as Step1Draft) : {};
    const draft = parsed && typeof parsed === "object" ? { ...parsed } : {};
    delete draft.secretValues;
    return secretValues ? { ...draft, secretValues } : draft;
  } catch {
    return secretValues ? { secretValues } : {};
  }
}

export function writeStep1Target(projectId: string, draft: Step1Draft) {
  try {
    if (typeof window !== "undefined" && projectId) {
      const { secretValues, ...rest } = { ...readStep1Target(projectId), ...draft };
      if (secretValues) secretDrafts.set(projectId, secretValues);
      window.sessionStorage.setItem(`mavis:runtime-target:${projectId}`, JSON.stringify(rest));
    }
  } catch {
    // Ignore storage restriction
  }
}
import { RuntimeSessionTimeline, RuntimeStatusBadge, TraceViewer } from "./components";
import { BackendRuntime } from "./backend";
import type { Response } from "@/lib/api/contracts";

// ==========================================
// 1. RUNTIME CONFIGURATION (F13)
// ==========================================
export function RuntimeConfiguration() {
  const { projectId } = useSelection();
  if (!projectId) {
    return (
      <EmptyState
        title="Select a project"
        description="Choose a project from the top bar to inspect eligibility and configure runtime sandbox settings."
      />
    );
  }
  return <RuntimeConfigurationView key={projectId} projectId={projectId} />;
}

function RuntimeConfigurationView({ projectId }: { projectId: string }) {
  const { locale, t } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const assignmentId = params?.get("assignment") ?? "";
  const snapshots = useApiQuery("snapshots", { projectId });
  const config = useApiQuery("runtimeConfiguration", { projectId });
  const preflight = useApiMutation("runtimePreflight", { suppressToast: true });
  const save = useApiMutation("saveRuntimeConfiguration", { suppressToast: true });
  const buildImages = useApiMutation("buildRuntimeSandboxImages", { suppressToast: true });

  const models = useApiQuery("modelVersions", { projectId });
  const staticModels = (models.data ?? []).filter(
    (m) => !("origin" in m) || (m as any).origin !== "RUNTIME_ENRICHED",
  );
  const defaultModelId = (staticModels[0] ?? models.data?.[0])?.id ?? "";

  const [snapshotId, setSnapshotId] = useState("");
  const [modelId, setModelId] = useState("");
  const [profileId, setProfileId] = useState("SPRING_BOOT_DOTNET_COMPOSE_V1");
  const [serviceMappings, setServiceMappings] = useState<Record<string, string>>({});
  const [envVars, setEnvVars] = useState<Record<string, string>>({});
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  const [secretRefs, setSecretRefs] = useState("");
  const [newEnvKey, setNewEnvKey] = useState("");
  const [newEnvVal, setNewEnvVal] = useState("");
  const [newSecretKey, setNewSecretKey] = useState("");
  const [newSecretVal, setNewSecretVal] = useState("");
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [selectedServiceFilter, setSelectedServiceFilter] = useState("ALL");
  const [selectedDbIndex, setSelectedDbIndex] = useState("ALL");
  const [dismissedSecretKeys, setDismissedSecretKeys] = useState<string[]>([]);
  const [showMappingInputs, setShowMappingInputs] = useState(false);
  const [showEnvInputs, setShowEnvInputs] = useState(false);
  const [showSecretOverrides, setShowSecretOverrides] = useState(false);
  const [serviceRoles, setServiceRoles] = useState<Record<string, "APP" | "INFRA">>({});
  const [serviceImageOverrides, setServiceImageOverrides] = useState<Record<string, string>>({});
  const [showSandboxCompose, setShowSandboxCompose] = useState(false);
  const [showStep1Details, setShowStep1Details] = useState(false);
  const [showMissingKeyPrompt, setShowMissingKeyPrompt] = useState(false);
  const [step1StatusMsg, setStep1StatusMsg] = useState("");
  const [step1Error, setStep1Error] = useState<unknown>(null);
  const [step1StatusIsError, setStep1StatusIsError] = useState(false);
  const [isAutoBuilding, setIsAutoBuilding] = useState(false);
  const autoBuildTriggeredRef = useRef("");

  useEffect(() => {
    if (preflight.data?.recommendedProfile) {
      setProfileId(preflight.data.recommendedProfile);
    } else if (config.data?.profileId) {
      setProfileId(config.data.profileId);
    }
  }, [preflight.data?.recommendedProfile, config.data?.profileId]);

  useEffect(() => {
    const stored = readStep1Target(projectId);
    const allModels = models.data ?? [];
    const candidateModels = staticModels.length ? staticModels : allModels;
    const preferredModel = resolveRuntimeTargetModel(
      allModels,
      stored.modelId,
      config.data?.modelId,
    );
    if (preferredModel) {
      const activeModel =
        (modelId ? candidateModels.find((m) => m.id === modelId) : undefined) ?? preferredModel;
      if (modelId !== activeModel.id) setModelId(activeModel.id);
      if (activeModel.snapshotId && snapshotId !== activeModel.snapshotId) {
        setSnapshotId(activeModel.snapshotId);
      }
      return;
    }
    if (!snapshotId && snapshots.data?.length) {
      const preferredSnapId =
        (stored.snapshotId && snapshots.data.some((s) => s.id === stored.snapshotId)
          ? stored.snapshotId
          : "") ||
        config.data?.snapshotId ||
        snapshots.data[0]?.id;
      if (preferredSnapId) setSnapshotId(preferredSnapId);
    }
  }, [
    projectId,
    snapshots.data,
    config.data?.snapshotId,
    config.data?.modelId,
    models.data,
    staticModels.length,
    snapshotId,
    modelId,
  ]);

  useEffect(() => {
    const stored = readStep1Target(projectId);
    if (stored.serviceMappings && Object.keys(stored.serviceMappings).length > 0) {
      setServiceMappings((prev) => ({ ...stored.serviceMappings, ...prev }));
    }
    if (stored.envVars && Object.keys(stored.envVars).length > 0) {
      setEnvVars((prev) => ({ ...stored.envVars, ...prev }));
    }
    if (stored.secretValues && Object.keys(stored.secretValues).length > 0) {
      setSecretValues((prev) => ({ ...stored.secretValues, ...prev }));
    }
    if (stored.dismissedSecretKeys && stored.dismissedSecretKeys.length > 0) {
      setDismissedSecretKeys((prev) =>
        Array.from(new Set([...prev, ...stored.dismissedSecretKeys!])),
      );
    }
    if (stored.serviceRoles && Object.keys(stored.serviceRoles).length > 0) {
      setServiceRoles((prev) => ({ ...sanitizeServiceRoles(stored.serviceRoles), ...prev }));
    }
    if (stored.serviceImageOverrides && Object.keys(stored.serviceImageOverrides).length > 0) {
      setServiceImageOverrides((prev) => ({ ...stored.serviceImageOverrides, ...prev }));
    }
  }, [projectId]);

  useEffect(() => {
    if (preflight.data && snapshotId) {
      writeStep1Target(projectId, { checkedSnapshotId: snapshotId });
    }
  }, [projectId, preflight.data, snapshotId]);

  useEffect(() => {
    if (modelId || snapshotId) {
      writeStep1Target(projectId, {
        modelId,
        snapshotId,
        profileId,
        serviceMappings,
        serviceRoles: sanitizeServiceRoles(serviceRoles),
        serviceImageOverrides,
        envVars,
        secretValues,
        dismissedSecretKeys,
      });
    }
  }, [
    projectId,
    modelId,
    snapshotId,
    profileId,
    serviceMappings,
    serviceRoles,
    serviceImageOverrides,
    envVars,
    secretValues,
    dismissedSecretKeys,
  ]);

  const savedProfile = (config.data?.profile ?? {}) as Record<string, unknown>;
  const hasCheckedPreflight =
    Boolean(preflight.data) ||
    Boolean(
      snapshotId &&
      readStep1Target(projectId).checkedSnapshotId === snapshotId &&
      config.data?.snapshotId === snapshotId,
    );
  const rawProfile = hasCheckedPreflight ? savedProfile : ({} as Record<string, unknown>);
  const configuredSecretKeys = Array.isArray(rawProfile["configuredSecretKeys"])
    ? (rawProfile["configuredSecretKeys"] as unknown[]).map(String)
    : [];

  const activeServices =
    preflight.data?.detectedServices ??
    (Array.isArray(rawProfile["detectedServices"])
      ? (rawProfile["detectedServices"] as unknown[]).map(String)
      : []);
  const servicePorts =
    preflight.data?.servicePorts ??
    (typeof rawProfile["servicePorts"] === "object" && rawProfile["servicePorts"] !== null
      ? (rawProfile["servicePorts"] as Record<string, number>)
      : {});
  const serviceStacks =
    preflight.data?.serviceStacks ??
    (typeof rawProfile["serviceStacks"] === "object" && rawProfile["serviceStacks"] !== null
      ? (rawProfile["serviceStacks"] as Record<string, string>)
      : {});
  const detectedEndpoints =
    preflight.data?.detectedEndpoints ??
    (Array.isArray(rawProfile["detectedEndpoints"])
      ? (rawProfile["detectedEndpoints"] as Array<{
          service: string;
          method: string;
          path: string;
          source?: string;
        }>)
      : []);
  const databaseChecks =
    preflight.data?.databaseChecks ??
    (Array.isArray(rawProfile["databaseChecks"])
      ? (rawProfile["databaseChecks"] as Array<{
          service: string;
          dbType: string;
          configKey?: string;
          connectionUrl?: string;
          requiredEnvVars?: string[];
          status?: string;
        }>)
      : []);
  const requiredEnvVars =
    preflight.data?.requiredEnvVars ??
    (Array.isArray(rawProfile["requiredEnvVars"])
      ? (rawProfile["requiredEnvVars"] as Array<{
          name: string;
          service?: string;
          services?: string[];
          category?: string;
          defaultValue?: string | null;
          required?: boolean;
          source?: string;
          scope?: string | null;
          defaultPresent?: boolean;
          resolution?: string | null;
        }>)
      : []);
  const stringList = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);
  const stringMap = (value: unknown): Record<string, string> =>
    typeof value === "object" && value !== null ? (value as Record<string, string>) : {};
  const runnerIssues = preflight.data?.runnerIssues ?? stringList(rawProfile["runnerIssues"]);
  const infrastructureServices =
    preflight.data?.infrastructureServices ?? stringList(rawProfile["infrastructureServices"]);
  const serviceHealthPaths =
    preflight.data?.serviceHealthPaths ?? stringMap(rawProfile["serviceHealthPaths"]);
  const serviceHealthConfidence =
    preflight.data?.serviceHealthConfidence ?? stringMap(rawProfile["serviceHealthConfidence"]);
  const serviceHealthReasons =
    preflight.data?.serviceHealthReasons ?? stringMap(rawProfile["serviceHealthReasons"]);
  const sandboxComposeYaml =
    preflight.data?.sandboxComposeYaml ??
    (typeof rawProfile["sandboxComposeYaml"] === "string" ? rawProfile["sandboxComposeYaml"] : "");
  const sandboxComposeChanges =
    preflight.data?.sandboxComposeChanges ?? stringList(rawProfile["sandboxComposeChanges"]);
  const unresolvableRunnerIssues =
    preflight.data?.unresolvableRunnerIssues ?? stringList(rawProfile["unresolvableRunnerIssues"]);
  const recommendedServiceMappings =
    preflight.data?.recommendedServiceMappings ??
    stringMap(rawProfile["recommendedServiceMappings"]);
  const modelServiceNames =
    preflight.data?.modelServiceNames ?? stringMap(rawProfile["modelServiceNames"]);
  const localImageBuildAvailable =
    preflight.data?.localImageBuildAvailable ?? Boolean(rawProfile["localImageBuildAvailable"]);

  useEffect(() => {
    if (
      rawProfile &&
      typeof rawProfile["serviceMappings"] === "object" &&
      rawProfile["serviceMappings"] !== null
    ) {
      setServiceMappings((prev) => ({
        ...(rawProfile["serviceMappings"] as Record<string, string>),
        ...prev,
      }));
    }
    if (
      rawProfile &&
      typeof rawProfile["serviceRoles"] === "object" &&
      rawProfile["serviceRoles"] !== null
    ) {
      setServiceRoles((prev) => ({
        ...sanitizeServiceRoles(rawProfile["serviceRoles"] as Record<string, "APP" | "INFRA">),
        ...prev,
      }));
    }
    if (
      rawProfile &&
      typeof rawProfile["serviceImageOverrides"] === "object" &&
      rawProfile["serviceImageOverrides"] !== null
    ) {
      setServiceImageOverrides((prev) => ({
        ...(rawProfile["serviceImageOverrides"] as Record<string, string>),
        ...prev,
      }));
    }
    if (
      rawProfile &&
      typeof rawProfile["environmentVariables"] === "object" &&
      rawProfile["environmentVariables"] !== null
    ) {
      const savedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(
        rawProfile["environmentVariables"] as Record<string, unknown>,
      )) {
        savedEnv[k] = String(v ?? "");
      }
      setEnvVars((prev) => ({ ...savedEnv, ...prev }));
    }
    if (rawProfile && Array.isArray(rawProfile["secretReferences"])) {
      const refs = (rawProfile["secretReferences"] as unknown[]).map(String).filter(Boolean);
      if (refs.length > 0 && !secretRefs) {
        setSecretRefs(refs.join(", "));
      }
    }
  }, [config.data?.profile, hasCheckedPreflight]);

  useEffect(() => {
    if (activeServices.length) {
      setServiceMappings((prev) => {
        const next = { ...prev };
        const hasModelNames = Object.keys(modelServiceNames).length > 0;
        for (const s of activeServices) {
          const rec = recommendedServiceMappings[s];
          const cur = next[s];
          const staleUuid =
            Boolean(cur) &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cur!) &&
            hasModelNames &&
            !(cur! in modelServiceNames);
          if (!cur || staleUuid || (rec && cur === s && cur !== rec)) {
            next[s] = rec || s;
          }
        }
        return next;
      });
    }
  }, [
    activeServices.join(","),
    JSON.stringify(recommendedServiceMappings),
    JSON.stringify(modelServiceNames),
  ]);

  useEffect(() => {
    const discovered = preflight.data?.serviceImageOverrides;
    if (discovered && Object.keys(discovered).length > 0) {
      setServiceImageOverrides((prev) => ({ ...discovered, ...prev }));
    }
  }, [preflight.data?.serviceImageOverrides]);

  const detectedVarSignature = requiredEnvVars.map((r) => `${r.name}:${r.category}`).join("|");

  useEffect(() => {
    if (!requiredEnvVars.length && !databaseChecks.length) return;
    setEnvVars((prev) => {
      const next = { ...prev };
      for (const item of requiredEnvVars) {
        const cat = (item.category ?? "ENV").toUpperCase();
        if (cat === "ENV" && !(item.name in next)) {
          next[item.name] = item.defaultValue ?? "";
        }
      }
      return next;
    });
    setSecretValues((prev) => {
      const next: Record<string, string> = {};
      for (const item of requiredEnvVars) {
        const cat = (item.category ?? "ENV").toUpperCase();
        if (cat === "DB_SECRET" || cat === "SECRET") {
          next[item.name] = prev[item.name] ?? "";
        }
      }
      return next;
    });
  }, [detectedVarSignature, databaseChecks.length, snapshotId]);

  const hasSpecificDbVars = requiredEnvVars.some(
    (v) =>
      v.name !== "DB_CONNECTION_STRING" &&
      (v.name.toUpperCase().startsWith("DB_") || v.name.toUpperCase().includes("DATASOURCE")),
  );

  const autoDetectedSecretKeys = Array.from(
    new Set([
      ...requiredEnvVars
        .filter((v) => v.category === "DB_SECRET" || v.category === "SECRET")
        .filter((v) => !(v.name === "DB_CONNECTION_STRING" && hasSpecificDbVars))
        .map((v) => v.name),
    ]),
  );

  const allSecretKeys = Array.from(
    new Set([
      ...autoDetectedSecretKeys,
      ...configuredSecretKeys,
      ...Object.keys(secretValues).filter(
        (k) => !(k === "DB_CONNECTION_STRING" && hasSpecificDbVars),
      ),
    ]),
  ).filter((k) => !dismissedSecretKeys.includes(k));

  const isExternalSecretName = (name: string) =>
    /OPENAI|GEMINI|ANTHROPIC|CLAUDE|AZURE|AWS_|GOOGLE|GCP|STRIPE|PAYPAL|TWILIO|SENDGRID|MAILGUN|SLACK|GITHUB|DISCORD|FIREBASE|CLOUDINARY|S3_|MAPS|OAUTH|CLIENT_SECRET|API_KEY|APIKEY|ACCESS_KEY|DASHSCOPE|HUGGINGFACE|DEEPSEEK|MISTRAL|COHERE/i.test(
      name,
    );

  // Backend `resolution` decides what the sandbox provides; the name regex only covers profiles saved before it existed.
  const externalSecretKeys = allSecretKeys.filter((k) => {
    const meta = requiredEnvVars.find((r) => r.name === k);
    if (!meta || configuredSecretKeys.includes(k)) return true;
    if (meta.resolution) return meta.resolution === "USER_REQUIRED";
    const effectiveScope = meta.scope ?? (isExternalSecretName(k) ? "EXTERNAL" : "SANDBOX");
    return effectiveScope === "EXTERNAL" && !meta.defaultPresent;
  });
  const autoSecretKeys = allSecretKeys.filter((k) => !externalSecretKeys.includes(k));
  const missingExternalApiKeys = allSecretKeys.filter((k) => {
    if (configuredSecretKeys.includes(k) || Boolean(secretValues[k]?.trim())) return false;
    const meta = requiredEnvVars.find((r) => r.name === k);
    if (!meta || meta.defaultPresent) return false;
    const isExtScope = meta.scope === "EXTERNAL" || (!meta.scope && isExternalSecretName(k));
    const isUserReq = meta.resolution ? meta.resolution === "USER_REQUIRED" : true;
    return isExtScope && isUserReq;
  });
  const renderedSecretKeys = showSecretOverrides ? allSecretKeys : externalSecretKeys;

  const isInfraRole = (svc: string) =>
    isKnownInfraName(svc)
      ? true
      : serviceRoles[svc]
        ? serviceRoles[svc] === "INFRA"
        : infrastructureServices.includes(svc);
  const appServicesCount = activeServices.filter((s) => !isInfraRole(s)).length;
  const infraServicesCount = activeServices.filter((s) => isInfraRole(s)).length;

  const rawUnresolved =
    sandboxComposeChanges.length > 0 || Boolean(sandboxComposeYaml)
      ? unresolvableRunnerIssues
      : runnerIssues;
  const effectiveUnresolvedIssues = rawUnresolved.filter((issue) => {
    const m = /^Service '([^']+)' (?:uses build:|image |has no image)/.exec(issue);
    if (!m) return true;
    const svc = m[1] ?? "";
    const override = serviceImageOverrides[svc]?.trim() ?? "";
    return !/^(.+@)?sha256:[0-9a-fA-F]{64}$/.test(override);
  });
  const servicesNeedingImage = Array.from(
    new Set(
      rawUnresolved
        .map((issue) => /^Service '([^']+)' (?:uses build:|image |has no image)/.exec(issue)?.[1])
        .filter((s): s is string => Boolean(s)),
    ),
  );
  const unpinnedServices = servicesNeedingImage.filter(
    (svc) => !/^(.+@)?sha256:[0-9a-fA-F]{64}$/.test(serviceImageOverrides[svc]?.trim() ?? ""),
  );

  const resolveMappingLabel = (svc: string) => {
    const mapped = serviceMappings[svc] ?? recommendedServiceMappings[svc] ?? svc;
    if (modelServiceNames[mapped]) return modelServiceNames[mapped];
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mapped)) {
      return `${svc} (${mapped.slice(0, 8)})`;
    }
    return mapped;
  };

  const handleBuildLocalImages = async (explicitTargets?: string[]) => {
    const targets =
      explicitTargets && explicitTargets.length > 0
        ? explicitTargets
        : unpinnedServices.length > 0
          ? unpinnedServices
          : servicesNeedingImage;
    setIsAutoBuilding(true);
    setStep1StatusMsg("");
    setStep1Error(null);
    setStep1StatusIsError(false);
    const builtTotal: Record<string, string> = {};
    const errorsTotal: string[] = [];
    try {
      const PARALLEL_BATCH_SIZE = 3;
      const batches: string[][] = [];
      if (targets.length === 0) {
        batches.push([]);
      } else {
        for (let i = 0; i < targets.length; i += PARALLEL_BATCH_SIZE) {
          batches.push(targets.slice(i, i + PARALLEL_BATCH_SIZE));
        }
      }
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i]!;
        if (batch[0]) {
          const doneCount = Object.keys(builtTotal).length;
          setStep1StatusMsg(
            `Building sandbox image (${doneCount + 1}–${Math.min(doneCount + batch.length, targets.length)}/${targets.length}): ${batch.join(", ")}...`,
          );
        }
        const res = await buildImages.mutateAsync({
          projectId,
          ...(snapshotId ? { snapshotId } : {}),
          ...(batch.length > 0 ? { services: batch } : {}),
        });
        Object.assign(builtTotal, res.builtImages);
        if (Object.keys(res.builtImages).length > 0) {
          setServiceImageOverrides((prev) => ({ ...prev, ...res.builtImages }));
        }
        if (res.errors.length > 0) errorsTotal.push(...res.errors);
      }
      const count = Object.keys(builtTotal).length;
      if (count > 0 && snapshotId) {
        preflight.mutate({ projectId, snapshotId });
      }
      if (errorsTotal.length > 0) {
        setStep1StatusIsError(true);
        setStep1StatusMsg(errorsTotal.join("; "));
      } else {
        setStep1StatusIsError(false);
        setStep1StatusMsg(`Built and digest-pinned ${count} sandbox image(s) from snapshot.`);
      }
    } catch (err) {
      setStep1StatusIsError(true);
      setStep1StatusMsg("");
      setStep1Error(err);
    } finally {
      setIsAutoBuilding(false);
    }
  };

  useEffect(() => {
    if (
      !projectId ||
      !snapshotId ||
      !preflight.data ||
      preflight.isPending ||
      isAutoBuilding ||
      buildImages.isPending
    ) {
      return;
    }
    if (!localImageBuildAvailable || unpinnedServices.length === 0) return;
    const key = `${projectId}:${snapshotId}`;
    if (autoBuildTriggeredRef.current === key) return;
    autoBuildTriggeredRef.current = key;
    void handleBuildLocalImages(unpinnedServices);
  }, [
    projectId,
    snapshotId,
    preflight.data,
    preflight.isPending,
    localImageBuildAvailable,
    unpinnedServices.join(","),
  ]);

  const proceedToStep2 = async (bypassMissingKeyWarning = false) => {
    if (!bypassMissingKeyWarning && missingExternalApiKeys.length > 0 && !showMissingKeyPrompt) {
      setShowMissingKeyPrompt(true);
      return;
    }
    setShowMissingKeyPrompt(false);
    const combinedSecretRefs = Array.from(
      new Set([
        ...secretRefs
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        ...allSecretKeys,
      ]),
    ).filter((k) => !dismissedSecretKeys.includes(k));
    const candidateModels = staticModels.length ? staticModels : (models.data ?? []);
    const activeModel =
      candidateModels.find((m) => m.id === (modelId || defaultModelId)) ?? candidateModels[0];
    const effectiveModelId = activeModel?.id ?? "";
    const effectiveSnapshotId =
      activeModel?.snapshotId || snapshotId || snapshots.data?.[0]?.id || "";
    const cleanRoles = sanitizeServiceRoles({
      ...Object.fromEntries(activeServices.map((s) => [s, isInfraRole(s) ? "INFRA" : "APP"])),
      ...serviceRoles,
    });
    writeStep1Target(projectId, {
      modelId: effectiveModelId,
      snapshotId: effectiveSnapshotId,
      checkedSnapshotId: effectiveSnapshotId,
      profileId,
      serviceMappings,
      serviceRoles: cleanRoles,
      serviceImageOverrides,
      envVars,
      secretValues,
      secretReferences: combinedSecretRefs,
      dismissedSecretKeys,
    });
    if (effectiveModelId && effectiveSnapshotId) {
      try {
        setStep1StatusMsg("");
        setStep1Error(null);
        setStep1StatusIsError(false);
        const currentRev = Math.max(
          config.data?.revision ?? 0,
          readStep1Target(projectId).savedRevision ?? 0,
        );
        const payload = {
          projectId,
          profileId,
          snapshotId: effectiveSnapshotId,
          modelId: effectiveModelId,
          profile: {
            serviceMappings,
            serviceRoles: cleanRoles,
            serviceImageOverrides,
            environmentVariables: envVars,
            secretValues,
            secretReferences: combinedSecretRefs,
            ...(config.data?.profile?.["studioTopology"]
              ? { studioTopology: config.data.profile["studioTopology"] }
              : {}),
          },
        };
        let savedCfg: { revision: number };
        try {
          savedCfg = await save.mutateAsync({ ...payload, expectedRevision: currentRev });
        } catch (firstErr) {
          const refreshed = await config.refetch();
          if (refreshed.data?.revision !== undefined && refreshed.data.revision !== currentRev) {
            savedCfg = await save.mutateAsync({
              ...payload,
              expectedRevision: refreshed.data.revision,
            });
          } else {
            throw firstErr;
          }
        }
        writeStep1Target(projectId, { savedRevision: savedCfg.revision });
      } catch (err) {
        setStep1StatusIsError(true);
        setStep1StatusMsg("");
        setStep1Error(err);
        return;
      }
    }
    router.push(`/scenarios?project=${projectId}${assignmentId ? `&assignment=${assignmentId}` : ""}`);
  };

  const isPreflightSecure = preflight.data
    ? preflight.data.compatible
    : (config.data?.supported ?? true);
  const hasInspectedStep1 = hasCheckedPreflight;
  const isStep1Ready =
    hasInspectedStep1 &&
    !snapshots.isPending &&
    !preflight.isPending &&
    !buildImages.isPending &&
    !isAutoBuilding &&
    isPreflightSecure &&
    effectiveUnresolvedIssues.length === 0;
  const step1BlockedReason = snapshots.isPending
    ? "Loading project snapshots..."
    : !snapshots.data?.length
      ? "Import a source snapshot first"
      : preflight.isPending
        ? "Inspecting source snapshot & Compose..."
        : buildImages.isPending || isAutoBuilding
          ? "Building sandbox images..."
          : !hasInspectedStep1
            ? "Click Check below to inspect the selected revision first"
            : !isPreflightSecure
              ? "Compose preflight rejected — fix the issues below first"
              : effectiveUnresolvedIssues.length > 0
                ? `Resolve ${effectiveUnresolvedIssues.length} Compose/image issue(s) below first`
                : "";

  return (
    <div className="space-y-6">
      <RuntimeStepperBanner
        currentStep={1}
        projectId={projectId}
        canProceedToStep2={isStep1Ready && !save.isPending}
        canProceedToStep3={
          isStep1Ready &&
          !save.isPending &&
          Boolean(config.data?.revision || readStep1Target(projectId).savedRevision)
        }
        onStep2Click={() => void proceedToStep2()}
        blockedReason={step1BlockedReason}
      />
      {showMissingKeyPrompt && missingExternalApiKeys.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-foreground"
        >
          <div className="space-y-1">
            <p className="font-semibold text-amber-300">
              External 3rd-party API key not entered ({missingExternalApiKeys.join(", ")})
            </p>
            <p className="text-muted-foreground">
              Sandbox services will boot normally using an internal placeholder key, and all
              internal microservice flows (Auth, Catalog, Cart, Order, Checkout, Kafka) will run
              end-to-end. Only external 3rd-party routes (e.g.{" "}
              <code className="font-mono">/ai/*</code>) require a live key.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={() => {
                setShowMissingKeyPrompt(false);
                setShowStep1Details(true);
                setShowSecretOverrides(true);
              }}
            >
              Enter API Key
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs"
              onClick={() => void proceedToStep2(true)}
            >
              Continue with Internal Flows →
            </Button>
          </div>
        </div>
      )}
      {(Boolean(step1Error) || step1StatusMsg) && !(buildImages.isPending || isAutoBuilding) && (
        <div
          role={Boolean(step1Error) || step1StatusIsError ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
            Boolean(step1Error) || step1StatusIsError
              ? "border-destructive/40 bg-destructive/10 text-destructive font-medium"
              : "border-sky-500/30 bg-sky-500/5 text-foreground"
          }`}
        >
          {preflight.isPending && (
            <Loader2
              className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400"
              aria-hidden="true"
            />
          )}
          <span>{step1Error ? getLocalizedErrorMessage(step1Error, locale) : step1StatusMsg}</span>
        </div>
      )}

      {/* Step 1: Unified Target Revision & Auto-Configured Sandbox Summary */}
      <DetailPanel title="Target Revision & Sandbox Readiness">
        <RequestState query={snapshots} empty={!snapshots.data?.length}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <div data-tour="runtime-target-revision" className="flex-1 min-w-64">
                {(() => {
                  const candidateModels = staticModels.length ? staticModels : (models.data ?? []);
                  if (candidateModels.length > 0) {
                    return (
                      <SelectField
                        disabled={preflight.isPending}
                        label="Target revision"
                        value={modelId || defaultModelId}
                        onChange={(nextModelId) => {
                          setModelId(nextModelId);
                          const chosen = candidateModels.find((m) => m.id === nextModelId);
                          if (chosen?.snapshotId && chosen.snapshotId !== snapshotId) {
                            writeStep1Target(projectId, { checkedSnapshotId: "" });
                            setSnapshotId(chosen.snapshotId);
                            setServiceMappings({});
                            preflight.reset();
                          }
                        }}
                        options={candidateModels.map((m) => {
                          const snap = (snapshots.data ?? []).find((s) => s.id === m.snapshotId);
                          const cleanSnapName = snap?.name
                            .replace(/^GITHUB_COMMIT\s*[·\-:]\s*/i, "")
                            .replace(/\s*·\s*/g, " - ");
                          return {
                            value: m.id,
                            label: `Revision ${m.revision}${m.latest ? " (Latest)" : ""} · ${cleanSnapName || m.id.slice(0, 8)}`,
                          };
                        })}
                      />
                    );
                  }
                  return (
                    <SelectField
                      disabled={preflight.isPending}
                      label="Target revision"
                      value={snapshotId}
                      onChange={(value) => {
                        setSnapshotId(value);
                        preflight.reset();
                      }}
                      options={(snapshots.data ?? []).map((s, idx) => ({
                        value: s.id,
                        label: `Snapshot #${(snapshots.data?.length ?? idx) - idx} · ${s.name.replace(/^GITHUB_COMMIT\s*[·\-:]\s*/i, "").replace(/\s*·\s*/g, " - ")}`,
                      }))}
                    />
                  );
                })()}
              </div>

              <div className="flex items-center gap-2 pb-0.5">
                <Button
                  type="button"
                  variant={hasCheckedPreflight ? "outline" : "default"}
                  size="sm"
                  className="h-9 px-4 text-xs inline-flex items-center gap-1.5"
                  disabled={!snapshotId || preflight.isPending}
                  onClick={() => {
                    autoBuildTriggeredRef.current = "";
                    preflight.mutate({ projectId, snapshotId });
                  }}
                >
                  {preflight.isPending && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  )}
                  {preflight.isPending
                    ? "Checking..."
                    : hasCheckedPreflight
                      ? "↻ Re-check"
                      : "Check"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  data-tour="runtime-next-step2"
                  className="h-9 px-4 text-xs inline-flex items-center gap-1.5"
                  disabled={!isStep1Ready || save.isPending}
                  title={!isStep1Ready ? step1BlockedReason : undefined}
                  onClick={() => void proceedToStep2()}
                >
                  {save.isPending && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  )}
                  {save.isPending ? "Saving..." : "Continue to Step 2 →"}
                </Button>
              </div>
            </div>

            {!isStep1Ready &&
              step1BlockedReason &&
              !(buildImages.isPending || isAutoBuilding) &&
              (preflight.isPending || !hasCheckedPreflight) && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  {preflight.isPending && (
                    <Loader2
                      className="h-3.5 w-3.5 shrink-0 animate-spin text-primary"
                      aria-hidden="true"
                    />
                  )}
                  <span>{step1BlockedReason}</span>
                </div>
              )}

            {preflight.isError && (
              <ErrorState
                error={preflight.error}
                onRetry={() => {
                  if (projectId && snapshotId) {
                    preflight.mutate({ projectId, snapshotId });
                  }
                }}
              />
            )}

            {hasCheckedPreflight && (
              <div
                data-tour="runtime-detected-services"
                className="rounded-lg border p-4 space-y-4 bg-muted/30"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <StatusBadge
                      status={
                        !isPreflightSecure
                          ? "Rejected"
                          : buildImages.isPending || isAutoBuilding
                            ? `Auto-building images (${servicesNeedingImage.length - unpinnedServices.length}/${servicesNeedingImage.length})`
                            : effectiveUnresolvedIssues.length
                              ? `Needs changes (${effectiveUnresolvedIssues.length})`
                              : sandboxComposeChanges.length > 0
                                ? "Ready (Auto-Configured)"
                                : "Ready"
                      }
                      variant={
                        !isPreflightSecure
                          ? "destructive"
                          : effectiveUnresolvedIssues.length
                            ? "warning"
                            : "success"
                      }
                    />
                    <span className="text-xs text-muted-foreground">
                      <strong className="text-foreground">{activeServices.length}</strong> services
                      ({appServicesCount} app, {infraServicesCount} infra)
                      {" · "}
                      <strong className="text-foreground">
                        {new Set(
                          databaseChecks
                            .filter(
                              (d) =>
                                d.status !== "DETECTED_CONTAINER" &&
                                !["redis", "kafka", "rabbitmq", "activemq", "nats"].includes(
                                  (d.dbType ?? "").toLowerCase(),
                                ),
                            )
                            .map((d) => `${d.service}:${d.dbType}`),
                        ).size || databaseChecks.length}
                      </strong>{" "}
                      DBs
                      {" · "}
                      <strong className="text-foreground">
                        {detectedEndpoints.filter(
                          (ep) => !(ep.source ?? "").toLowerCase().includes("gateway route"),
                        ).length || detectedEndpoints.length}
                      </strong>{" "}
                      endpoints
                      {" · "}
                      <strong className="text-foreground">{Object.keys(envVars).length}</strong> env
                      vars
                    </span>
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => {
                      setShowStep1Details((prev) => {
                        const next = !prev;
                        if (next && missingExternalApiKeys.length > 0) setShowSecretOverrides(true);
                        return next;
                      });
                    }}
                  >
                    {missingExternalApiKeys.length > 0 && (
                      <span
                        className="relative mr-1.5 flex h-2 w-2 shrink-0"
                        title={`Missing external API key: ${missingExternalApiKeys.join(", ")}`}
                        aria-label={`${missingExternalApiKeys.length} external API key required`}
                      >
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-destructive opacity-75" />
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-destructive" />
                      </span>
                    )}
                    {showStep1Details ? "Hide Details" : "Customize / View Details"}
                  </Button>
                </div>

                {/* Actionable blockers: only shown automatically when user/system action is needed */}
                {effectiveUnresolvedIssues.length > 0 &&
                  (() => {
                    const nonImageIssues = effectiveUnresolvedIssues.filter(
                      (issue) =>
                        !/^Service '([^']+)' (?:uses build:|image |has no image)/.test(issue),
                    );
                    return (
                      <div
                        role="alert"
                        className="rounded border bg-background/60 p-3 text-xs space-y-2.5"
                      >
                        {nonImageIssues.length > 0 && (
                          <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                            {nonImageIssues.map((issue, idx) => (
                              <li key={idx}>{issue}</li>
                            ))}
                          </ul>
                        )}
                        {servicesNeedingImage.length > 0 &&
                          (buildImages.isPending || isAutoBuilding ? (
                            <div className="space-y-2.5">
                              <div className="flex items-center gap-2 text-xs text-foreground">
                                <Loader2
                                  className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400"
                                  aria-hidden="true"
                                />
                                <span>
                                  {step1StatusMsg ||
                                    `Building sandbox image (${servicesNeedingImage.length - unpinnedServices.length + 1}/${servicesNeedingImage.length})...`}
                                </span>
                              </div>
                              <div className="grid gap-2 sm:grid-cols-3">
                                {servicesNeedingImage.map((svc) => {
                                  const isBuilt = /^(.+@)?sha256:[0-9a-fA-F]{64}$/.test(
                                    serviceImageOverrides[svc]?.trim() ?? "",
                                  );
                                  const isCurrent = !isBuilt && step1StatusMsg.includes(svc);
                                  return (
                                    <div
                                      key={svc}
                                      className="flex items-center justify-between gap-2 rounded border bg-background/80 px-2.5 py-1.5 font-mono text-xs"
                                    >
                                      <span className="truncate text-foreground" title={svc}>
                                        {svc}
                                      </span>
                                      {isBuilt ? (
                                        <span className="shrink-0 text-[11px] font-sans font-medium text-emerald-500">
                                          ✓ Built
                                        </span>
                                      ) : isCurrent ? (
                                        <span className="shrink-0 text-[11px] font-sans font-medium text-sky-400">
                                          Building...
                                        </span>
                                      ) : (
                                        <span className="shrink-0 text-[11px] font-sans text-muted-foreground">
                                          Queued
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-muted-foreground">
                                  <strong className="text-foreground">
                                    Image digests required ({unpinnedServices.length}):
                                  </strong>{" "}
                                  Click{" "}
                                  <strong className="text-foreground">Auto-build images</strong> or
                                  paste a <code className="font-mono">name@sha256:...</code> digest.
                                </span>
                                {localImageBuildAvailable && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="default"
                                    className="h-7 text-xs inline-flex items-center gap-1.5"
                                    onClick={() => void handleBuildLocalImages()}
                                  >
                                    Auto-build images
                                  </Button>
                                )}
                              </div>
                              <div className="grid gap-2 sm:grid-cols-2">
                                {servicesNeedingImage.map((svc) => (
                                  <div key={svc} className="flex items-center gap-2">
                                    <span
                                      className="w-32 font-mono text-[11px] truncate text-foreground"
                                      title={svc}
                                    >
                                      {svc}
                                    </span>
                                    <Input
                                      className="flex-1 font-mono text-xs h-8"
                                      placeholder={`ghcr.io/org/${svc}@sha256:...`}
                                      value={serviceImageOverrides[svc] ?? ""}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setServiceImageOverrides((prev) => ({
                                          ...prev,
                                          [svc]: val,
                                        }));
                                      }}
                                    />
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                      </div>
                    );
                  })()}

                {preflight.data?.securityWarnings?.length || config.data?.prerequisites?.length ? (
                  <div className="space-y-1">
                    <strong className="text-sm text-warning">
                      Security Warnings / Prerequisites:
                    </strong>
                    <ul className="list-disc pl-5 text-xs text-warning space-y-0.5">
                      {Array.from(
                        new Set([
                          ...(preflight.data?.securityWarnings ?? []),
                          ...(config.data?.prerequisites ?? []),
                        ]),
                      ).map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {/* Collapsible Details & Advanced Overrides */}
                {showStep1Details && (
                  <div className="space-y-5 border-t pt-4">
                    {/* Sandbox Compose Remediation */}
                    {sandboxComposeChanges.length > 0 && (
                      <div className="rounded border bg-background/60 px-3 py-2 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            <strong className="text-foreground">Sandbox Compose:</strong>{" "}
                            {sandboxComposeChanges.length} automatic adjustment
                            {sandboxComposeChanges.length === 1 ? "" : "s"} applied.
                          </span>
                          {sandboxComposeYaml && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 text-[11px]"
                              onClick={() => setShowSandboxCompose((prev) => !prev)}
                            >
                              {showSandboxCompose ? "Hide YAML" : "View YAML"}
                            </Button>
                          )}
                        </div>
                        {showSandboxCompose && (
                          <div className="space-y-2 pt-1 border-t">
                            <ul className="list-disc pl-5 space-y-0.5 text-muted-foreground">
                              {sandboxComposeChanges.map((ch, idx) => (
                                <li key={idx}>{ch}</li>
                              ))}
                            </ul>
                            {sandboxComposeYaml && (
                              <pre className="h-56 min-h-32 max-h-[70vh] resize-y overflow-auto rounded border bg-background p-2 font-mono text-[11px] text-foreground">
                                {sandboxComposeYaml}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Service Mapping */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Service-to-Model Mapping ({activeServices.length})
                        </h4>
                        {activeServices.length > 0 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 text-[11px]"
                            onClick={() => setShowMappingInputs((prev) => !prev)}
                          >
                            {showMappingInputs ? "Done" : "Edit Mapping"}
                          </Button>
                        )}
                      </div>
                      {activeServices.length > 0 &&
                        (showMappingInputs ? (
                          <div className="grid gap-3 sm:grid-cols-2 pt-1">
                            {activeServices.map((svc) => {
                              const currentVal =
                                serviceMappings[svc] ?? recommendedServiceMappings[svc] ?? svc;
                              const modelEntries = Object.entries(modelServiceNames);
                              if (modelEntries.length > 0) {
                                const opts = modelEntries.map(([uuid, name]) => ({
                                  value: uuid,
                                  label: `${name} (${uuid.slice(0, 8)})`,
                                }));
                                if (currentVal && !opts.some((o) => o.value === currentVal)) {
                                  opts.unshift({ value: currentVal, label: currentVal });
                                }
                                return (
                                  <SelectField
                                    key={svc}
                                    label={`${svc} → Model Container`}
                                    value={currentVal}
                                    onChange={(val) =>
                                      setServiceMappings((m) => ({ ...m, [svc]: val }))
                                    }
                                    options={opts}
                                  />
                                );
                              }
                              return (
                                <div key={svc} className="flex items-center gap-2">
                                  <span className="w-32 font-mono text-xs truncate" title={svc}>
                                    {svc}
                                  </span>
                                  <span className="text-muted-foreground">→</span>
                                  <Input
                                    className="flex-1 font-mono text-xs h-8"
                                    placeholder="Model Element Name / ID"
                                    value={currentVal}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setServiceMappings((m) => ({ ...m, [svc]: val }));
                                    }}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {activeServices.map((svc) => {
                              const infra = isInfraRole(svc);
                              const stack = (serviceStacks[svc] ?? "java").toLowerCase();
                              return infra ? (
                                <div
                                  key={svc}
                                  className="inline-flex items-center gap-1.5 rounded border bg-muted/20 px-2 py-1 text-xs font-mono text-muted-foreground"
                                >
                                  <span className="font-medium text-foreground">{svc}</span>
                                  <span>(infra)</span>
                                  <button
                                    type="button"
                                    className="ml-1 rounded border px-1 py-0.5 text-[10px] hover:bg-background text-foreground"
                                    onClick={() =>
                                      setServiceRoles((prev) => ({ ...prev, [svc]: "APP" }))
                                    }
                                  >
                                    → App
                                  </button>
                                </div>
                              ) : (
                                <div
                                  key={svc}
                                  className="inline-flex items-center gap-1.5 rounded border bg-background px-2 py-1 text-xs font-mono"
                                >
                                  <span className="font-medium text-foreground">{svc}</span>
                                  <span className="text-muted-foreground">
                                    ({stack}
                                    {servicePorts[svc] ? `:${servicePorts[svc]}` : ""}) →{" "}
                                    {resolveMappingLabel(svc)}
                                  </span>
                                  <button
                                    type="button"
                                    className="ml-1 rounded border px-1 py-0.5 text-[10px] hover:bg-muted text-muted-foreground"
                                    onClick={() =>
                                      setServiceRoles((prev) => ({ ...prev, [svc]: "INFRA" }))
                                    }
                                  >
                                    → Infra
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        ))}
                    </div>

                    {/* Secrets & Environment Variables */}
                    <div className="grid gap-4 sm:grid-cols-2 border-t pt-3">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Secrets ({autoSecretKeys.length} Auto
                            {externalSecretKeys.length > 0
                              ? ` · ${externalSecretKeys.length} External`
                              : ""}
                            )
                          </h4>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6 text-[11px]"
                            onClick={() => setShowSecretOverrides((prev) => !prev)}
                          >
                            {showSecretOverrides ? "Done" : "Override / Add Secret"}
                          </Button>
                        </div>
                        {showSecretOverrides && (
                          <div className="space-y-2 pt-1">
                            {renderedSecretKeys.map((sKey) => (
                              <div key={sKey} className="flex items-center gap-2">
                                <span
                                  className={`w-36 font-mono text-[11px] truncate inline-flex items-center gap-1.5 ${missingExternalApiKeys.includes(sKey) ? "text-destructive font-semibold" : ""}`}
                                  title={sKey}
                                >
                                  {missingExternalApiKeys.includes(sKey) && (
                                    <span
                                      className="h-1.5 w-1.5 rounded-full bg-destructive shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="truncate">{sKey}</span>
                                </span>
                                <Input
                                  type="password"
                                  autoComplete="new-password"
                                  className="flex-1 font-mono text-xs h-7"
                                  placeholder={
                                    configuredSecretKeys.includes(sKey)
                                      ? "•••••••• (Saved)"
                                      : missingExternalApiKeys.includes(sKey)
                                        ? "Missing external API key (required for live calls)"
                                        : "Override value"
                                  }
                                  aria-invalid={missingExternalApiKeys.includes(sKey) || undefined}
                                  value={secretValues[sKey] ?? ""}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setSecretValues((prev) => ({ ...prev, [sKey]: val }));
                                  }}
                                />
                              </div>
                            ))}
                            <div className="flex items-center gap-1.5 pt-1">
                              <Input
                                autoComplete="off"
                                className="w-36 font-mono text-xs h-7"
                                placeholder="SECRET_KEY"
                                value={newSecretKey}
                                onChange={(e) => setNewSecretKey(e.target.value.toUpperCase())}
                              />
                              <Input
                                type="password"
                                autoComplete="new-password"
                                className="flex-1 font-mono text-xs h-7"
                                placeholder="Value..."
                                value={newSecretVal}
                                onChange={(e) => setNewSecretVal(e.target.value)}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                disabled={!newSecretKey.trim()}
                                onClick={() => {
                                  const k = newSecretKey
                                    .trim()
                                    .replace(/[^A-Z0-9_]/gi, "_")
                                    .toUpperCase();
                                  if (!k) return;
                                  setDismissedSecretKeys((prev) =>
                                    prev.filter((item) => item !== k),
                                  );
                                  setSecretValues((prev) => ({ ...prev, [k]: newSecretVal }));
                                  setNewSecretKey("");
                                  setNewSecretVal("");
                                }}
                              >
                                + Add
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Environment Variables ({Object.keys(envVars).length})
                          </h4>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6 text-[11px]"
                            onClick={() => setShowEnvInputs((prev) => !prev)}
                          >
                            {showEnvInputs ? "Done" : "Edit Env Vars"}
                          </Button>
                        </div>
                        {showEnvInputs && (
                          <div className="space-y-1.5 h-56 min-h-32 max-h-[70vh] resize-y overflow-y-auto pr-1 pt-1">
                            {Object.entries(envVars).map(([k, v]) => (
                              <div key={k} className="flex items-center gap-1.5">
                                <span className="w-40 font-mono text-[11px] truncate" title={k}>
                                  {k}
                                </span>
                                <Input
                                  className="flex-1 font-mono text-xs h-7"
                                  value={v}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setEnvVars((prev) => ({ ...prev, [k]: val }));
                                  }}
                                />
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 w-7 p-0"
                                  onClick={() =>
                                    setEnvVars((prev) => {
                                      const next = { ...prev };
                                      delete next[k];
                                      return next;
                                    })
                                  }
                                >
                                  ✕
                                </Button>
                              </div>
                            ))}
                            <div className="flex items-center gap-1.5 pt-1">
                              <Input
                                className="w-36 font-mono text-xs h-7"
                                placeholder="ENV_KEY"
                                value={newEnvKey}
                                onChange={(e) => setNewEnvKey(e.target.value.toUpperCase())}
                              />
                              <Input
                                className="flex-1 font-mono text-xs h-7"
                                placeholder="Value"
                                value={newEnvVal}
                                onChange={(e) => setNewEnvVal(e.target.value)}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                disabled={!newEnvKey.trim()}
                                onClick={() => {
                                  const k = newEnvKey
                                    .trim()
                                    .replace(/[^A-Z0-9_]/gi, "_")
                                    .toUpperCase();
                                  if (!k) return;
                                  setEnvVars((prev) => ({ ...prev, [k]: newEnvVal }));
                                  setNewEnvKey("");
                                  setNewEnvVal("");
                                }}
                              >
                                + Add
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Discovered Endpoints */}
                    {detectedEndpoints.length > 0 && (
                      <div className="space-y-1.5 border-t pt-3">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Discovered API Endpoints ({detectedEndpoints.length})
                          </h4>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            Profile: {profileId}
                          </span>
                        </div>
                        <div className="h-64 min-h-36 max-h-[70vh] resize-y overflow-y-auto rounded border bg-background/80 divide-y text-xs">
                          {detectedEndpoints.map((ep, idx) => (
                            <div
                              key={`${ep.service}-${ep.method}-${ep.path}-${idx}`}
                              className="flex items-center justify-between gap-2 px-3 py-1"
                            >
                              <div className="flex items-center gap-2 font-mono">
                                <span
                                  className={`inline-flex w-14 justify-center px-1.5 py-0.5 rounded font-semibold ${httpMethodBadgeClass(ep.method)}`}
                                >
                                  {ep.method}
                                </span>
                                <span className="font-medium">{ep.path}</span>
                              </div>
                              <span className="font-mono text-muted-foreground">{ep.service}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </RequestState>
      </DetailPanel>
    </div>
  );
}

// ==========================================
// 2. RUNTIME SCENARIOS (F14)
// ==========================================
export function RuntimeScenarios() {
  const { projectId } = useSelection();
  if (!projectId) {
    return (
      <EmptyState
        title="Select a project"
        description="Choose a project from the top bar to create and run scenario sessions."
      />
    );
  }
  return <RuntimeScenariosView key={projectId} projectId={projectId} />;
}

function matchesEndpointPathTemplate(
  templatePath: string | undefined,
  concretePath: string,
): boolean {
  if (!templatePath) return false;
  if (templatePath === concretePath) return true;
  if (!templatePath.includes("{")) return false;
  const pattern =
    "^" +
    templatePath
      .split(/(\{[^}/]+\})/g)
      .map((seg) =>
        seg.startsWith("{") && seg.endsWith("}")
          ? "[^/]+"
          : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      )
      .join("") +
    "$";
  return new RegExp(pattern).test(concretePath);
}

function inferStepSampleBody(
  path: string,
  service: string,
  method: string,
  discovered?: Array<{ service?: string; method?: string; path?: string; sampleJsonBody?: string }>,
): string {
  const matched = (discovered ?? []).find(
    (ep) =>
      (!ep.service || ep.service === service) &&
      (ep.method ?? "POST").toUpperCase() === method.toUpperCase() &&
      matchesEndpointPathTemplate(ep.path, path) &&
      ep.sampleJsonBody,
  );
  if (matched?.sampleJsonBody) return matched.sampleJsonBody;
  const lower = (path || "").toLowerCase();
  if (lower.includes("login") || lower.includes("signin")) {
    return '{"username":"alice","email":"alice@example.org","password":"SandboxPass123!"}';
  }
  if (lower.includes("register") || lower.includes("signup")) {
    return '{"name":"Alice","username":"alice","email":"alice@example.org","password":"SandboxPass123!"}';
  }
  if (lower.includes("employee")) {
    return '{"name":"Nguyen Van A","age":28,"position":"Developer","departmentId":1,"organizationId":1}';
  }
  if (lower.includes("department")) return '{"name":"Engineering","organizationId":1}';
  if (lower.includes("organization")) return '{"name":"MAVIS Corp","address":"Hanoi"}';
  if (lower.includes("status")) return '{"status":"COMPLETED"}';
  if (lower.includes("/cart")) return '{"productId":1,"variantId":1,"quantity":1}';
  if (lower.includes("payment") || lower.includes("charge")) {
    return '{"orderId":1,"amount":1299.00,"paymentMethod":"CREDIT_CARD"}';
  }
  if (lower.includes("categor")) {
    return '{"name":"Tinh dau thien nhien","description":"Danh muc tinh dau cao cap","sortOrder":1,"isActive":true}';
  }
  if (lower.includes("coupon")) {
    return '{"code":"WELCOME10","discountValue":10,"minOrderAmount":100000}';
  }
  if (lower.includes("review")) {
    return '{"productId":1,"orderId":1,"rating":5,"comment":"San pham chat luong tot"}';
  }
  if (lower.includes("address")) {
    return '{"recipientName":"Nguyen Van A","receiverName":"Nguyen Van A","recipientPhone":"0901234567","phone":"0901234567","provinceCode":"79","provinceName":"TP.HCM","province":"TP.HCM","districtName":"Quan 1","district":"Quan 1","wardName":"Ben Nghe","ward":"Ben Nghe","streetAddress":"123 Le Loi","isDefault":true}';
  }
  if (
    lower.includes("product") ||
    lower.includes("catalog") ||
    lower.includes("inventory") ||
    lower.includes("item")
  ) {
    return '{"code":"SKU-MOUSE-02","name":"Wireless Mouse","price":49.00,"stock":20,"quantity":1,"categoryId":1}';
  }
  if (lower.includes("user") || lower.includes("account") || lower.includes("customer")) {
    return '{"name":"Test User","email":"user@example.org"}';
  }
  if (lower.includes("order") || lower.includes("checkout")) {
    return '{"customerEmail":"alice@mavis.io","productCode":"SKU-LAPTOP-01","itemId":"item-1","quantity":1}';
  }
  return '{"name":"sample-entity","organizationId":1,"departmentId":1}';
}

function isValidJsonPayloadString(raw: string | undefined): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Boolean(parsed && typeof parsed === "object");
  } catch {
    return false;
  }
}

function RuntimeScenariosView({ projectId }: { projectId: string }) {
  const { locale, t } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const assignmentId = params?.get("assignment") || "";
  const snapshots = useApiQuery("snapshots", { projectId });
  const models = useApiQuery("modelVersions", { projectId });
  const scenarios = useApiQuery("scenarios", { projectId });
  const config = useApiQuery("runtimeConfiguration", { projectId });
  const start = useApiMutation("startRuntime", { suppressToast: true });
  const saveDraft = useApiMutation("createScenario", { suppressToast: true });
  const updateDraft = useApiMutation("saveScenario", { suppressToast: true });
  const buildImages = useApiMutation("buildRuntimeSandboxImages", { suppressToast: true });
  const generateAiDraft = useApiMutation("generateRuntimeScenario", { suppressToast: true });
  const autoSaveConfig = useApiMutation("saveRuntimeConfiguration", { suppressToast: true });
  const submitting = useRef(false);
  const autoGenTriggered = useRef<string>("");
  const restoredDraftRef = useRef(false);
  const persistedDraft = useRef<{
    fingerprint: string;
    scenario: { id: string; revision: number };
  } | null>(null);

  const [snapshotId, setSnapshotId] = useState("");
  const [modelId, setModelId] = useState("");
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>("");
  const modelDetail = useApiQuery("model", { modelId }, { enabled: Boolean(modelId) });
  const realServices = (modelDetail.data?.elements ?? []).filter(
    (e) => e.elementType === "SERVICE_CONTAINER",
  );
  const detectedServiceNames = realServices.map((s) => s.name);

  const [generatedRunnableServices, setGeneratedRunnableServices] = useState<string[]>([]);
  const runnableServices = useMemo(() => {
    const cleanGenerated = generatedRunnableServices.filter((s) => !isKnownInfraName(s));
    if (cleanGenerated.length > 0) return cleanGenerated;
    const rawProf = (config.data?.profile ?? {}) as Record<string, unknown>;
    const stored = readStep1Target(projectId);
    const roleMap = sanitizeServiceRoles({
      ...(rawProf["serviceRoles"] && typeof rawProf["serviceRoles"] === "object"
        ? (rawProf["serviceRoles"] as Record<string, string>)
        : {}),
      ...(stored.serviceRoles ?? {}),
    });
    const infra = new Set<string>(
      Array.isArray(rawProf["infrastructureServices"])
        ? (rawProf["infrastructureServices"] as unknown[])
            .map(String)
            .filter((svc) => roleMap[svc]?.toUpperCase() !== "APP")
        : [],
    );
    for (const [svc, role] of Object.entries(roleMap)) {
      if (role?.toUpperCase() === "INFRA") infra.add(svc);
    }
    const composeList =
      Array.isArray(rawProf["composeServices"]) && rawProf["composeServices"].length > 0
        ? (rawProf["composeServices"] as unknown[]).map(String)
        : Array.isArray(rawProf["detectedServices"])
          ? (rawProf["detectedServices"] as unknown[]).map(String)
          : [];
    const filteredCompose = composeList.filter(
      (s) => Boolean(s) && !infra.has(s) && !isKnownInfraName(s),
    );
    if (filteredCompose.length > 0) return filteredCompose;
    if (rawProf["applications"] && typeof rawProf["applications"] === "object") {
      const appKeys = Object.keys(rawProf["applications"] as Record<string, unknown>).filter(
        (s) => !infra.has(s) && !isKnownInfraName(s),
      );
      if (appKeys.length > 0) return appKeys;
    }
    return detectedServiceNames.filter((s) => !isKnownInfraName(s));
  }, [generatedRunnableServices, config.data?.profile, projectId, detectedServiceNames]);

  const defaultSvc =
    runnableServices.find((s) => /gateway|bff|edge|proxy/i.test(s)) ??
    runnableServices.find((s) => !/discovery|eureka|consul|config/i.test(s)) ??
    runnableServices[0] ??
    detectedServiceNames[0] ??
    "gateway";

  const [scenarioName, setScenarioName] = useState(
    "Auto-generated Architecture Verification Scenario",
  );
  const [flowPreset, setFlowPreset] = useState("");
  const [aiGoal, setAiGoal] = useState("");
  const [aiSummary, setAiSummary] = useState("");
  const [groundingRejectedCount, setGroundingRejectedCount] = useState(0);
  const [groundingRejectedRoutes, setGroundingRejectedRoutes] = useState<string[]>([]);
  const [groundingAdjustedCount, setGroundingAdjustedCount] = useState(0);
  const [generatorMode, setGeneratorMode] = useState<
    "AI_ASSISTED" | "SYSTEM_STATIC" | "LOCAL_STATIC"
  >("LOCAL_STATIC");
  const [aiModelName, setAiModelName] = useState("");
  const [inheritedEnvKeys, setInheritedEnvKeys] = useState<string[]>([]);

  const [steps, setDraftSteps] = useState<RuntimeDraftStep[]>([]);
  const [httpStepsPage, setHttpStepsPage] = useState(1);
  const httpStepsPageCount = Math.max(1, Math.ceil(steps.length / 5));
  const currentHttpStepsPage = Math.min(httpStepsPage, httpStepsPageCount);
  useEffect(() => {
    if (httpStepsPage > httpStepsPageCount) setHttpStepsPage(httpStepsPageCount);
  }, [httpStepsPage, httpStepsPageCount]);
  const edited = useRef(false);
  const setSteps: typeof setDraftSteps = (value) => {
    edited.current = true;
    setDraftSteps(value);
  };
  const suggestions = useMemo(
    () => (modelDetail.data ? suggestRuntimeScenarios(modelDetail.data, config.data?.profile) : []),
    [modelDetail.data, config.data?.profile],
  );
  const automatic = useMemo(
    () => automaticRuntimeDraft(suggestions, config.data?.profile),
    [suggestions, config.data?.profile],
  );
  const [environment, setEnvironment] = useState<Record<string, string>>({});
  const [runMessage, setRunMessage] = useState("");
  const [runError, setRunError] = useState<unknown>(null);
  const [openPayloads, setOpenPayloads] = useState<Record<number, boolean>>({});

  const discoveredEndpoints = useMemo(() => {
    const raw = (
      config.data?.profile as
        | {
            detectedEndpoints?: Array<{
              service?: string;
              method?: string;
              path?: string;
              source?: string;
              expectedStatus?: number;
              sampleJsonBody?: string;
              requiresAuth?: boolean;
            }>;
          }
        | undefined
    )?.detectedEndpoints;
    return Array.isArray(raw) ? raw : [];
  }, [config.data?.profile]);

  const flowPresetOptions = useMemo(() => {
    const domainServices = runnableServices.filter(
      (s) => !/discovery|eureka|consul|config-server/i.test(s),
    );
    const options: Array<{ value: string; label: string; defaultTitle: string }> = [
      {
        value: "",
        label: `Full End-to-End Architecture Flow (${domainServices.length || runnableServices.length || 1} services)`,
        defaultTitle: "End-to-End Business Journey Verification",
      },
    ];
    const clusterGoals: Record<string, { label: string; goal: string; defaultTitle: string }> = {
      AUTH_IDENTITY: {
        label: "Auth & User Identity Flow",
        goal: "Focus on Auth & User Identity flow: register, login, token issuance, and user profile/address verification",
        defaultTitle: "Auth & User Identity Verification Scenario",
      },
      CATALOG_INVENTORY: {
        label: "Catalog & Inventory Flow",
        goal: "Focus on Catalog & Inventory flow: categories, products, variants, and inventory lookup",
        defaultTitle: "Catalog & Inventory Verification Scenario",
      },
      ORDER_CART: {
        label: "Order, Cart & Coupon Checkout Flow",
        goal: "Focus on Order, Cart & Coupon Checkout flow: cart operations, coupons, checkout, and order verification",
        defaultTitle: "Order, Cart, Coupon Checkout & Payment Scenario",
      },
      PAYMENT_BILLING: {
        label: "Payment & Billing Flow",
        goal: "Focus on Payment & Checkout flow: payment URL generation, billing, and transaction verification",
        defaultTitle: "Payment & Billing Verification Scenario",
      },
      NOTIFICATION: {
        label: "Notification & Messaging Flow",
        goal: "Focus on Notification & Messaging flow: alerts, email/push dispatch, and status checks",
        defaultTitle: "Notification & Messaging Verification Scenario",
      },
    };
    const seenClusterIds = new Set<string>();
    for (const ep of discoveredEndpoints) {
      const p = (ep.path || "").toLowerCase();
      if (["/health", "/actuator/health", "/ready", "/readyz"].includes(p)) continue;
      const meta = classifyApiFeatureCluster(ep.path, ep.service, ep.service);
      if (clusterGoals[meta.id]) {
        seenClusterIds.add(meta.id);
      }
    }
    for (const key of [
      "AUTH_IDENTITY",
      "CATALOG_INVENTORY",
      "ORDER_CART",
      "PAYMENT_BILLING",
      "NOTIFICATION",
    ]) {
      if (seenClusterIds.has(key) && clusterGoals[key]) {
        options.push({
          value: clusterGoals[key]!.goal,
          label: clusterGoals[key]!.label,
          defaultTitle: clusterGoals[key]!.defaultTitle,
        });
      }
    }
    for (const svc of domainServices) {
      if (/gateway|bff|edge|proxy/i.test(svc)) continue;
      const svcCluster = classifyApiFeatureCluster("", svc, svc);
      if (seenClusterIds.has(svcCluster.id)) continue;
      const cleanTitle = svc
        .replace(/-service$/i, "")
        .split(/[-_]+/)
        .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : ""))
        .join(" ");
      options.push({
        value: `Focus on service ${svc}: test primary workflow and state verification endpoints of ${svc}`,
        label: `${cleanTitle} Workflow (${svc})`,
        defaultTitle: `${cleanTitle} Service Verification Scenario`,
      });
    }
    options.push(
      {
        value:
          "Focus on read-only smoke verification: test GET and readiness endpoints across all services",
        label: "Read-Only Smoke & Health Flow (GET only)",
        defaultTitle: "Read-Only Smoke & Health Verification Scenario",
      },
      {
        value:
          "Focus on compensating transactions, status updates, and cancellation/edge-case flows",
        label: "Edge-Case, Status & Compensation Flow",
        defaultTitle: "Admin & Compensating Workflow Scenario",
      },
      {
        value: "__CUSTOM__",
        label: "Custom Focus (Describe your own flow...)",
        defaultTitle: scenarioName,
      },
    );
    return options;
  }, [discoveredEndpoints, runnableServices, scenarioName]);

  const step1Readiness = useMemo(() => {
    const rawProf = (config.data?.profile ?? {}) as Record<string, unknown>;
    const stored = readStep1Target(projectId);
    const overrides = {
      ...(rawProf["serviceImageOverrides"] && typeof rawProf["serviceImageOverrides"] === "object"
        ? (rawProf["serviceImageOverrides"] as Record<string, string>)
        : {}),
      ...(stored.serviceImageOverrides ?? {}),
    };
    const rawIssues = Array.isArray(rawProf["unresolvableRunnerIssues"])
      ? (rawProf["unresolvableRunnerIssues"] as unknown[]).map(String)
      : [];
    const remainingIssues = rawIssues.filter((issue) => {
      const m = /^Service '([^']+)' has no image/i.exec(issue);
      return !(m?.[1] && overrides[m[1]]?.trim());
    });
    const missingBuildServices = remainingIssues
      .map((issue) => /^Service '([^']+)' has no image/i.exec(issue)?.[1])
      .filter((s): s is string => Boolean(s));
    const localBuildAvailable = Boolean(rawProf["localImageBuildAvailable"]);
    const prerequisites = (config.data?.prerequisites ?? []).filter(
      (w) =>
        w.includes("MAVIS_RUNNER_COLLECTOR_IMAGE") ||
        w.includes("MAVIS_RUNTIME_ENVIRONMENT_KEY") ||
        w.includes("Execution profile is disabled"),
    );
    return { remainingIssues, missingBuildServices, localBuildAvailable, prerequisites };
  }, [config.data?.profile, config.data?.prerequisites, projectId]);

  useEffect(() => {
    if (restoredDraftRef.current) return;
    const stored = readStep1Target(projectId);
    const matchesCurrentSnapshot =
      !stored.plannedSnapshotId ||
      !stored.snapshotId ||
      stored.plannedSnapshotId === stored.snapshotId;
    const isStaleNaiveFallback =
      stored.plannedSteps?.length &&
      stored.plannedSteps.every((st) =>
        st.rationale?.startsWith("Automatically extracted from Step 1"),
      );
    if (
      matchesCurrentSnapshot &&
      stored.plannedSteps &&
      stored.plannedSteps.length > 0 &&
      !isStaleNaiveFallback
    ) {
      restoredDraftRef.current = true;
      edited.current = Boolean(stored.plannedUserEdited);
      setDraftSteps(stored.plannedSteps);
      if (stored.scenarioName) setScenarioName(stored.scenarioName);
      if (stored.plannedInputs && Object.keys(stored.plannedInputs).length > 0) {
        setEnvironment((prev) => ({ ...stored.plannedInputs, ...prev }));
      }
    }
  }, [projectId]);

  useEffect(() => {
    if (projectId && steps.length > 0) {
      const referencedKeys = new Set<string>();
      for (const st of steps) {
        if (st.bodyReference) referencedKeys.add(st.bodyReference);
        if (st.environmentVariables)
          Object.values(st.environmentVariables).forEach((k) => referencedKeys.add(k));
        if (st.envHeaders) st.envHeaders.forEach((h) => referencedKeys.add(h.reference));
      }
      const plannedInputs = Object.fromEntries(
        Array.from(referencedKeys)
          .filter((k) => Boolean(environment[k]))
          .map((k) => [k, environment[k]!]),
      );
      writeStep1Target(projectId, {
        ...(snapshotId ? { plannedSnapshotId: snapshotId } : {}),
        scenarioName,
        plannedSteps: steps,
        plannedInputs,
        plannedUserEdited: edited.current,
      });
    }
  }, [projectId, snapshotId, scenarioName, steps, environment]);

  const staticModels = (models.data ?? []).filter(
    (m) => !("origin" in m) || (m as any).origin !== "RUNTIME_ENRICHED",
  );
  const selectableModels = staticModels.length > 0 ? staticModels : (models.data ?? []);

  useEffect(() => {
    const stored = readStep1Target(projectId);
    if (
      selectableModels.length > 0 &&
      (!modelId || !selectableModels.some((m) => m.id === modelId))
    ) {
      const preferred = resolveRuntimeTargetModel(
        models.data ?? [],
        stored.modelId,
        config.data?.modelId,
      );
      if (preferred) {
        setModelId(preferred.id);
        if (preferred.snapshotId) {
          setSnapshotId(preferred.snapshotId);
        }
      }
      return;
    }
    if (!snapshotId) {
      if (stored.snapshotId && (snapshots.data ?? []).some((s) => s.id === stored.snapshotId)) {
        setSnapshotId(stored.snapshotId);
      } else if (config.data?.snapshotId) {
        setSnapshotId(config.data.snapshotId);
      }
    }
  }, [
    projectId,
    config.data?.modelId,
    config.data?.snapshotId,
    models.data,
    selectableModels,
    snapshots.data,
    modelId,
    snapshotId,
  ]);

  useEffect(() => {
    if (!snapshotId && snapshots.data?.length) {
      const newest = snapshots.data[0];
      if (newest) setSnapshotId(newest.id);
    }
  }, [snapshots.data, snapshotId]);

  useEffect(() => {
    const stored = readStep1Target(projectId);
    const rawProf = (config.data?.profile ?? {}) as Record<string, unknown>;
    const step1Env = {
      ...(rawProf["environmentVariables"] && typeof rawProf["environmentVariables"] === "object"
        ? (rawProf["environmentVariables"] as Record<string, unknown>)
        : {}),
      ...(stored.envVars ?? {}),
    };
    const step1Secrets = Array.from(
      new Set([
        ...(Array.isArray(rawProf["configuredSecretKeys"])
          ? (rawProf["configuredSecretKeys"] as unknown[]).map(String)
          : []),
        ...(stored.secretReferences ?? []),
        ...Object.entries(stored.secretValues ?? {})
          .filter(([, v]) => Boolean(v?.trim()))
          .map(([k]) => k),
      ]),
    );
    const inherited = Array.from(new Set([...Object.keys(step1Env), ...step1Secrets]));
    if (inherited.length > 0) {
      setInheritedEnvKeys((prev) => Array.from(new Set([...prev, ...inherited])));
    }
    if (Object.keys(step1Env).length > 0) {
      setEnvironment((prev) => {
        const next = { ...prev };
        for (const [k, v] of Object.entries(step1Env)) {
          if (!(k in next) && v !== null && v !== undefined) {
            next[k] = String(v);
          }
        }
        return next;
      });
    }
  }, [projectId, config.data?.profile]);

  const triggerSystemAiGeneration = (explicitGoal?: string, repairSessionId?: string) => {
    if (!snapshotId) return;
    setGroundingRejectedCount(0); setGroundingRejectedRoutes([]); setGroundingAdjustedCount(0);
    generateAiDraft.mutate(
      {
        projectId,
        snapshotId,
        modelId: modelId || undefined,
        goal: explicitGoal?.trim() || aiGoal.trim() || undefined,
        ...(repairSessionId ? { repairSessionId } : {}),
      },
      {
        onSuccess: (res) => {
          setGeneratorMode(res.generatorMode);
          setAiModelName(res.aiModelName ?? "");
          const grounding = resolveScenarioGroundingRejection(
            res as unknown as { rejectedStepCount?: unknown; rejectedSteps?: unknown; adjustedStepCount?: unknown; summary?: string | null },
          );
          setAiSummary(grounding.summary);
          setGroundingRejectedCount(grounding.rejectedStepCount);
          setGroundingRejectedRoutes(grounding.rejectedRoutes);
          setGroundingAdjustedCount(grounding.adjustedStepCount);
          if (res.runnableServices?.length) {
            setGeneratedRunnableServices(res.runnableServices);
          }
          if (res.inheritedEnvKeys?.length) {
            setInheritedEnvKeys((prev) => Array.from(new Set([...prev, ...res.inheritedEnvKeys!])));
          }
          if (res.suggestedName) {
            setScenarioName(res.suggestedName);
          }
          if (res.steps && res.steps.length > 0) {
            const sampleMap = res.sampleInputs ?? {};
            const extraInputs: Record<string, string> = {};
            const extractedVars = new Set<string>();
            for (const st of res.steps) {
              if (st.extract) {
                Object.keys(st.extract).forEach((k) => extractedVars.add(k));
              }
            }
            edited.current = false;
            setDraftSteps(
              res.steps.map((st, idx) => {
                let resolvedPath = st.path;
                if (st.environmentVariables) {
                  for (const [alias, envName] of Object.entries(st.environmentVariables)) {
                    if (extractedVars.has(alias) || extractedVars.has(envName)) continue;
                    const val = sampleMap[envName] || "1";
                    resolvedPath = resolvedPath.replaceAll(`{{${alias}}}`, val);
                  }
                }
                resolvedPath = resolvedPath
                  .replace(/\{\{(V\d+)\}\}/g, (full, vName: string) =>
                    extractedVars.has(vName) ? full : "1",
                  )
                  .replace(/(?<!\{)\{([^{}/]+)\}(?!\})/g, (_, p: string) => {
                    const lower = p.toLowerCase();
                    if (lower.includes("uuid") || lower.includes("guid"))
                      return "00000000-0000-0000-0000-000000000001";
                    return lower.includes("code") || lower.includes("sku") ? "SKU-LAPTOP-01" : "1";
                  });
                const method = st.method.toUpperCase();
                const serviceKey = toServiceEnvPrefix(st.service);
                let bodyRef = st.bodyReference ?? undefined;
                if (["POST", "PUT", "PATCH"].includes(method)) {
                  bodyRef = bodyRef || `${serviceKey}_BODY_${idx + 1}`;
                  if (!sampleMap[bodyRef]) {
                    extraInputs[bodyRef] = inferStepSampleBody(
                      resolvedPath,
                      st.service,
                      method,
                      discoveredEndpoints,
                    );
                  }
                } else {
                  bodyRef = undefined;
                }
                return {
                  service: st.service,
                  method,
                  path: resolvedPath,
                  status: String(st.expectedStatus ?? 200),
                  rationale: st.rationale,
                  source: st.source,
                  allowClientError: st.allowClientError ?? true,
                  ...(st.envHeaders ? { envHeaders: st.envHeaders } : {}),
                  ...(st.headers ? { headers: st.headers } : {}),
                  ...(st.extract ? { extract: st.extract } : {}),
                  ...(st.journeyPhase ? { journeyPhase: st.journeyPhase } : {}),
                  ...(bodyRef ? { bodyReference: bodyRef } : {}),
                };
              }),
            );
            setEnvironment((prev) => ({ ...prev, ...extraInputs, ...sampleMap }));
          } else if (res.sampleInputs) {
            setEnvironment((prev) => ({ ...prev, ...res.sampleInputs }));
          }
        },
      },
    );
  };

  useEffect(() => {
    const urlRepair =
      typeof window !== "undefined"
        ? (new URLSearchParams(window.location.search).get("repairSession") ?? undefined)
        : undefined;
    const key = `${projectId}:${snapshotId}:${modelId}:${urlRepair ?? ""}`;
    if (
      snapshotId &&
      modelId &&
      autoGenTriggered.current !== key &&
      (!edited.current || Boolean(urlRepair))
    ) {
      autoGenTriggered.current = key;
      triggerSystemAiGeneration(
        urlRepair
          ? "Self-heal previous run failures and expand trace coverage to unverified services"
          : undefined,
        urlRepair,
      );
    }
  }, [projectId, snapshotId, modelId]);

  useEffect(() => {
    if (!edited.current && steps.length === 0) {
      if (automatic.steps.length > 0) {
        const sampleEnv: Record<string, string> = {};
        setDraftSteps(
          automatic.steps.map((st, idx) => {
            const cleanSvc = runnableServices.includes(st.service)
              ? st.service
              : runnableServices[0] || st.service;
            const serviceKey = toServiceEnvPrefix(cleanSvc);
            const resolvedPath = st.path
              .replace(/\{\{V\d+\}\}/g, "1")
              .replace(/\{([^}/]+)\}/g, (_, p: string) =>
                p.toLowerCase().includes("code") || p.toLowerCase().includes("sku")
                  ? "SKU-LAPTOP-01"
                  : "1",
              );
            let bodyRef = st.bodyReference;
            if (["POST", "PUT", "PATCH"].includes(st.method)) {
              bodyRef = bodyRef || `${serviceKey}_BODY_${idx + 1}`;
              sampleEnv[bodyRef] = inferStepSampleBody(
                resolvedPath,
                cleanSvc,
                st.method,
                discoveredEndpoints,
              );
            }
            const { environmentVariables: _droppedVars, ...restStep } = st;
            return {
              ...restStep,
              service: cleanSvc,
              path: resolvedPath,
              allowClientError: st.allowClientError ?? true,
              ...(bodyRef ? { bodyReference: bodyRef } : {}),
            };
          }),
        );
        if (Object.keys(sampleEnv).length > 0) {
          setEnvironment((prev) => ({ ...sampleEnv, ...prev }));
        }
        return;
      }
      if (discoveredEndpoints.length > 0) {
        const sampleEnv: Record<string, string> = {};
        const isAuxPath = (p: string) =>
          /\/ai\/|\/chat$|\/generate-|\/suggest-|\/inactive$|\/invoice-pdf$|\/forgot-password$|\/reset-password$|\/logout$|\/verify-email$|\/google$|\/oauth|\/refresh$/i.test(
            p,
          );
        const nonHealth = discoveredEndpoints.filter(
          (ep) =>
            !["/health", "/actuator/health", "/ready", "/readyz"].includes(
              (ep.path || "").toLowerCase(),
            ),
        );
        const corePool = nonHealth.filter(
          (ep) => !isAuxPath(ep.path || "") && (ep.method || "GET").toUpperCase() !== "DELETE",
        );
        const pool =
          corePool.length > 0 ? corePool : nonHealth.length > 0 ? nonHealth : discoveredEndpoints;

        const endpointPhase = (ep: { method?: string; path?: string }) => {
          const verb = (ep.method || "GET").toUpperCase();
          const low = (ep.path || "").toLowerCase();
          if (isAuxPath(low)) return 5;
          if (
            verb === "POST" &&
            (/\/auth\//.test(low) || /\/(login|signin|register|signup|token)$/.test(low))
          )
            return 0;
          if (
            verb === "POST" &&
            !low.includes("{") &&
            !/\/(checkout|cancel|pay|charge|confirm|submit)$/.test(low)
          )
            return 1;
          if (verb === "POST") return 2;
          if (verb === "GET") return low.includes("{") ? 4 : 3;
          return 4;
        };
        const serviceTier = (svc: string) => {
          const low = svc.toLowerCase();
          if (low.includes("gateway") || low.includes("bff") || low.startsWith("edge")) return 0;
          if (low.includes("identity") || low.includes("auth") || low.includes("user")) return 1;
          if (low.includes("catalog") || low.includes("product") || low.includes("inventory"))
            return 2;
          return 3;
        };

        const normalizedPool = pool.map((ep, idx) => {
          const candidateSvc = (ep.service || "").replace(/-[0-9a-f]{7,40}$/i, "");
          const cleanSvc =
            (candidateSvc && runnableServices.includes(candidateSvc) ? candidateSvc : undefined) ||
            runnableServices[idx % Math.max(1, runnableServices.length)] ||
            defaultSvc ||
            "gateway";
          return { ...ep, cleanSvc };
        });
        normalizedPool.sort((a, b) => {
          const tDiff = serviceTier(a.cleanSvc) - serviceTier(b.cleanSvc);
          if (tDiff !== 0) return tDiff;
          if (a.cleanSvc !== b.cleanSvc) return a.cleanSvc.localeCompare(b.cleanSvc);
          const pDiff = endpointPhase(a) - endpointPhase(b);
          if (pDiff !== 0) return pDiff;
          return (a.path || "").localeCompare(b.path || "");
        });

        const picked: typeof normalizedPool = [];
        const seenRoutes = new Set<string>();
        const perSvcCount = new Map<string, number>();
        for (const maxPerSvc of [2, 3]) {
          for (const ep of normalizedPool) {
            if (picked.length >= 8) break;
            const routeKey = `${(ep.method || "GET").toUpperCase()}:${(ep.path || "").toLowerCase()}`;
            if (picked.includes(ep) || seenRoutes.has(routeKey)) continue;
            const cnt = perSvcCount.get(ep.cleanSvc) ?? 0;
            if (cnt < maxPerSvc) {
              picked.push(ep);
              seenRoutes.add(routeKey);
              perSvcCount.set(ep.cleanSvc, cnt + 1);
            }
          }
        }
        for (const ep of normalizedPool) {
          if (picked.length >= 8) break;
          if (!picked.includes(ep)) picked.push(ep);
        }
        picked.sort((a, b) => {
          const pA = endpointPhase(a);
          const pB = endpointPhase(b);
          if ((pA === 0) !== (pB === 0)) return pA === 0 ? -1 : 1;
          const tDiff = serviceTier(a.cleanSvc) - serviceTier(b.cleanSvc);
          if (tDiff !== 0) return tDiff;
          if (a.cleanSvc !== b.cleanSvc) return a.cleanSvc.localeCompare(b.cleanSvc);
          return pA - pB;
        });

        const synthesized = picked.map((ep, idx) => {
          const cleanSvc = ep.cleanSvc;
          const serviceKey = toServiceEnvPrefix(cleanSvc);
          const method = (ep.method || "GET").toUpperCase();
          const rawPath = ep.path || "/health";
          const rewrittenPath = rawPath.replace(/\{([^}/]+)\}/g, (_, param: string) => {
            const lower = param.toLowerCase();
            if (lower.includes("uuid") || lower.includes("guid"))
              return "00000000-0000-0000-0000-000000000001";
            return lower.includes("code") || lower.includes("sku") ? "SKU-LAPTOP-01" : "1";
          });
          let bodyRef: string | undefined;
          if (["POST", "PUT", "PATCH"].includes(method)) {
            bodyRef = `${serviceKey}_BODY_${idx + 1}`;
            sampleEnv[bodyRef] =
              ep.sampleJsonBody ||
              inferStepSampleBody(rewrittenPath, cleanSvc, method, discoveredEndpoints);
          }
          let envHeaders: Array<{ name: string; reference: string }> | undefined;
          if (ep.requiresAuth && endpointPhase(ep) !== 0) {
            const authRef = `${serviceKey}_AUTHORIZATION`;
            envHeaders = [{ name: "Authorization", reference: authRef }];
            sampleEnv[authRef] = sampleEnv[authRef] || "Bearer sandbox-verification-token";
          }
          return {
            service: cleanSvc,
            method,
            path: rewrittenPath,
            status: String(ep.expectedStatus ?? 200),
            rationale: `Verify ${method} ${rewrittenPath} on ${cleanSvc}`,
            source: ep.source ?? "Step 1 Preflight",
            allowClientError: true,
            ...(envHeaders ? { envHeaders } : {}),
            ...(bodyRef ? { bodyReference: bodyRef } : {}),
          } as RuntimeDraftStep;
        });
        setDraftSteps(synthesized);
        if (Object.keys(sampleEnv).length > 0) {
          setEnvironment((prev) => ({ ...sampleEnv, ...prev }));
        }
      }
    }
  }, [automatic, discoveredEndpoints, runnableServices, defaultSvc]);

  const activeInputs = useMemo(() => {
    const map = new Map<string, RuntimeInput>();
    for (const [idx, st] of steps.entries()) {
      if (st.environmentVariables) {
        for (const [alias, envName] of Object.entries(st.environmentVariables)) {
          if (!map.has(envName)) {
            map.set(envName, {
              name: envName,
              label: `${st.service} ${st.path} (${alias})`,
              kind: "text",
              source: st.source ?? "Scenario step",
            });
          }
        }
      }
      if (
        st.bodyReference &&
        ["POST", "PUT", "PATCH"].includes(st.method) &&
        !map.has(st.bodyReference)
      ) {
        map.set(st.bodyReference, {
          name: st.bodyReference,
          label: `Step ${idx + 1} (${st.method} ${st.path}): JSON request body`,
          kind: "json",
          source: st.source ?? "Scenario step",
        });
      }
      if (st.envHeaders) {
        for (const h of st.envHeaders) {
          if (!map.has(h.reference)) {
            map.set(h.reference, {
              name: h.reference,
              label: `${st.service}: ${h.name} header`,
              kind: "credential",
              source: st.source ?? "Scenario step",
            });
          }
        }
      }
    }
    return Array.from(map.values()).filter((inp) => !inheritedEnvKeys.includes(inp.name));
  }, [steps, inheritedEnvKeys]);

  const scenarioBodyPreviews = useMemo(() => {
    const previews: Record<number, string> = {};
    steps.forEach((st, idx) => {
      if (!["POST", "PUT", "PATCH"].includes(st.method)) return;
      const ref = st.bodyReference || `${toServiceEnvPrefix(st.service)}_BODY_${idx + 1}`;
      const fromEnv = environment[ref]?.trim();
      if (fromEnv) previews[idx] = fromEnv;
      else {
        try {
          previews[idx] = inferStepSampleBody(st.path, st.service, st.method, discoveredEndpoints);
        } catch {
          // Preview body is optional; trust warnings still render without it.
        }
      }
    });
    return previews;
  }, [steps, environment, discoveredEndpoints]);

  const applySuggestions = () => {
    setSelectedScenarioId("");
    edited.current = false;
    triggerSystemAiGeneration();
  };

  const loadSavedScenario = (savedItem: {
    id: string;
    name: string;
    steps: string[];
    revision: number;
  }) => {
    const parsedSteps: RuntimeDraftStep[] = [];
    const newEnv: Record<string, string> = {};
    savedItem.steps.forEach((rawStr, idx) => {
      try {
        const obj = JSON.parse(rawStr) as Record<string, unknown>;
        const method = String(obj["method"] ?? "GET").toUpperCase();
        const svc = String(obj["service"] ?? defaultSvc);
        const path = String(obj["path"] ?? "/health");
        const serviceKey = toServiceEnvPrefix(svc);
        let bodyRef = typeof obj["bodyReference"] === "string" ? obj["bodyReference"] : undefined;
        if (["POST", "PUT", "PATCH"].includes(method)) {
          bodyRef = bodyRef || `${serviceKey}_BODY_${idx + 1}`;
          if (!environment[bodyRef]) {
            newEnv[bodyRef] =
              typeof obj["jsonBody"] === "string" && isValidJsonPayloadString(obj["jsonBody"])
                ? obj["jsonBody"]
                : inferStepSampleBody(path, svc, method, discoveredEndpoints);
          }
        }
        const envHeaders = Array.isArray(obj["envHeaders"])
          ? (obj["envHeaders"] as Array<{ name: string; reference: string }>).filter(
              (h) => h && typeof h.name === "string" && typeof h.reference === "string",
            )
          : undefined;
        const envVars =
          obj["environmentVariables"] && typeof obj["environmentVariables"] === "object"
            ? (obj["environmentVariables"] as Record<string, string>)
            : undefined;
        const headers =
          obj["headers"] && typeof obj["headers"] === "object"
            ? (obj["headers"] as Record<string, string>)
            : undefined;
        const extract =
          obj["extract"] && typeof obj["extract"] === "object"
            ? (obj["extract"] as Record<string, string>)
            : undefined;
        const journeyPhase =
          typeof obj["journeyPhase"] === "string" && obj["journeyPhase"].trim()
            ? obj["journeyPhase"].trim()
            : undefined;
        const savedRationale =
          typeof obj["rationale"] === "string" && obj["rationale"].trim()
            ? obj["rationale"].trim()
            : `Loaded from saved scenario "${savedItem.name}" (rev ${savedItem.revision})`;
        parsedSteps.push({
          service: svc,
          method,
          path,
          status: String(obj["expectedStatus"] ?? 200),
          rationale: savedRationale,
          source:
            typeof obj["source"] === "string" && obj["source"].trim()
              ? obj["source"].trim()
              : journeyPhase
                ? "AI + Static Analysis"
                : "Saved scenario",
          allowClientError:
            typeof obj["allowClientError"] === "boolean" ? obj["allowClientError"] : true,
          ...(journeyPhase ? { journeyPhase } : {}),
          ...(envVars ? { environmentVariables: envVars } : {}),
          ...(envHeaders?.length ? { envHeaders } : {}),
          ...(headers && Object.keys(headers).length ? { headers } : {}),
          ...(extract && Object.keys(extract).length ? { extract } : {}),
          ...(bodyRef ? { bodyReference: bodyRef } : {}),
        });
      } catch {
        // Ignore malformed legacy step string
      }
    });
    if (parsedSteps.length > 0) {
      setSelectedScenarioId(savedItem.id);
      setScenarioName(savedItem.name);
      setGroundingRejectedCount(0); setGroundingRejectedRoutes([]); setGroundingAdjustedCount(0);
      setSteps(parsedSteps);
      if (Object.keys(newEnv).length > 0) {
        setEnvironment((prev) => ({ ...newEnv, ...prev }));
      }
      persistedDraft.current = null;
      setRunMessage(`Loaded saved scenario "${savedItem.name}" (${parsedSteps.length} steps).`);
    }
  };

  const addStep = () => {
    setSteps((s) => [
      ...s,
      {
        service: defaultSvc,
        method: "GET",
        path: "/health",
        status: "200",
        rationale: "Custom HTTP test step added by user",
        source: "User defined",
        allowClientError: true,
      },
    ]);
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    setSteps((arr) => {
      const target = index + delta;
      if (target < 0 || target >= arr.length) return arr;
      const copy = [...arr];
      const [moved] = copy.splice(index, 1);
      if (moved) copy.splice(target, 0, moved);
      return copy;
    });
  };

  const updateStepMethod = (index: number, nextMethod: string) => {
    const upper = nextMethod.toUpperCase();
    let createdRef: string | undefined;
    let defaultBody: string | undefined;
    setSteps((arr) =>
      arr.map((item, idx) => {
        if (idx !== index) return item;
        if (["POST", "PUT", "PATCH"].includes(upper)) {
          const serviceKey = toServiceEnvPrefix(item.service);
          const bodyRef = item.bodyReference || `${serviceKey}_BODY_${idx + 1}`;
          createdRef = bodyRef;
          defaultBody = inferStepSampleBody(item.path, item.service, upper, discoveredEndpoints);
          return { ...item, method: upper, bodyReference: bodyRef, source: "User edited" };
        }
        const { bodyReference: _removed, ...rest } = item;
        return { ...rest, method: upper, source: "User edited" };
      }),
    );
    if (createdRef && defaultBody) {
      const refKey = createdRef;
      const fallback = defaultBody;
      setEnvironment((prev) => (prev[refKey] ? prev : { ...prev, [refKey]: fallback }));
    }
  };

  const toggleStepAuthHeader = (index: number) => {
    let createdRef: string | undefined;
    setSteps((arr) =>
      arr.map((item, idx) => {
        if (idx !== index) return item;
        const hasEnvAuth = item.envHeaders?.some((h) => h.name.toLowerCase() === "authorization");
        const hasInlineAuth =
          item.headers &&
          Object.keys(item.headers).some((k) => k.toLowerCase() === "authorization");
        if (hasEnvAuth || hasInlineAuth) {
          const remainingEnv = (item.envHeaders ?? []).filter(
            (h) => h.name.toLowerCase() !== "authorization",
          );
          const remainingHeaders = Object.fromEntries(
            Object.entries(item.headers ?? {}).filter(([k]) => k.toLowerCase() !== "authorization"),
          );
          const { envHeaders: _oldEnv, headers: _oldHdrs, ...rest } = item;
          return {
            ...rest,
            ...(remainingEnv.length ? { envHeaders: remainingEnv } : {}),
            ...(Object.keys(remainingHeaders).length ? { headers: remainingHeaders } : {}),
          };
        }
        const serviceKey = toServiceEnvPrefix(item.service);
        const ref = `${serviceKey}_AUTHORIZATION`;
        createdRef = ref;
        return {
          ...item,
          envHeaders: [...(item.envHeaders ?? []), { name: "Authorization", reference: ref }],
        };
      }),
    );
    if (createdRef) {
      const refKey = createdRef;
      setEnvironment((prev) =>
        prev[refKey] ? prev : { ...prev, [refKey]: "Bearer sandbox-verification-token" },
      );
    }
  };

  const removeStep = (index: number) => {
    setSteps((s) => s.filter((_, i) => i !== index));
  };

  const handleBuildMissingImagesInStep2 = async () => {
    const chosenModel = selectableModels.find((m) => m.id === modelId);
    const effectiveSnapshotId = chosenModel?.snapshotId || snapshotId;
    if (!effectiveSnapshotId) return;
    try {
      setRunMessage("🔨 Building local Docker images from snapshot Dockerfiles...");
      const res = await buildImages.mutateAsync({
        projectId,
        snapshotId: effectiveSnapshotId,
        services: step1Readiness.missingBuildServices.length
          ? step1Readiness.missingBuildServices
          : undefined,
      });
      if (Object.keys(res.builtImages).length > 0) {
        const stored = readStep1Target(projectId);
        writeStep1Target(projectId, {
          serviceImageOverrides: { ...(stored.serviceImageOverrides ?? {}), ...res.builtImages },
        });
        await config.refetch();
      }
      if (res.errors.length > 0) {
        setRunMessage(`Image build completed with warnings: ${res.errors.join("; ")}`);
      } else {
        setRunMessage(
          `✓ Built & pinned ${Object.keys(res.builtImages).length} sandbox image(s). Ready to run!`,
        );
      }
    } catch (err) {
      setRunMessage("");
      setRunError(err);
    }
  };

  const handleCreateAndRun = async (approveAndDispatch: boolean) => {
    if (submitting.current) return;
    setRunError(null);
    const chosenModel = selectableModels.find((m) => m.id === modelId);
    const effectiveSnapshotId = chosenModel?.snapshotId || snapshotId;
    if (!chosenModel || !effectiveSnapshotId || !steps.length) {
      setRunMessage("");
      setRunError("Select an analyzed model and at least one request.");
      return;
    }
    if (
      steps.some(
        (step) =>
          !step.service ||
          !step.path.startsWith("/") ||
          step.path.startsWith("//") ||
          step.path.includes("\\") ||
          /[\r\n]/.test(step.path) ||
          !/^\d{3}$/.test(step.status) ||
          Number(step.status) < 100 ||
          Number(step.status) > 599,
      )
    ) {
      setRunMessage("");
      setRunError(
        "Complete request services, relative paths (starting with '/'), and HTTP status codes (100–599).",
      );
      return;
    }
    let currentConfig = config.data;
    if (!currentConfig) {
      const initialLoad = await config.refetch();
      currentConfig = initialLoad.data;
    }
    let activeConfigRevision = Math.max(
      currentConfig?.revision ?? 0,
      readStep1Target(projectId).savedRevision ?? 0,
    );
    if (approveAndDispatch) {
      try {
        let autoBuiltOverrides: Record<string, string> = {};
        if (step1Readiness.missingBuildServices.length > 0 && step1Readiness.localBuildAvailable) {
          setRunMessage(
            `🔨 Auto-building ${step1Readiness.missingBuildServices.length} local image(s) (${step1Readiness.missingBuildServices.join(", ")}) before launching...`,
          );
          const buildRes = await buildImages.mutateAsync({
            projectId,
            snapshotId: effectiveSnapshotId,
            services: step1Readiness.missingBuildServices,
          });
          autoBuiltOverrides = buildRes.builtImages ?? {};
          if (Object.keys(autoBuiltOverrides).length > 0) {
            const curStored = readStep1Target(projectId);
            writeStep1Target(projectId, {
              serviceImageOverrides: {
                ...(curStored.serviceImageOverrides ?? {}),
                ...autoBuiltOverrides,
              },
            });
            const refreshed = await config.refetch();
            if (refreshed.data?.revision !== undefined) {
              activeConfigRevision = Math.max(activeConfigRevision, refreshed.data.revision);
            }
          }
        }
        setRunMessage("Saving complete Step 1 & Step 2 runtime configuration...");
        const stored = readStep1Target(projectId);
        const hasLocalStep1Edits =
          Object.keys(autoBuiltOverrides).length > 0 ||
          Object.keys(stored.serviceMappings ?? {}).length > 0 ||
          Object.keys(stored.serviceRoles ?? {}).length > 0 ||
          Object.keys(stored.serviceImageOverrides ?? {}).length > 0 ||
          Object.keys(stored.envVars ?? {}).length > 0 ||
          Object.keys(stored.secretValues ?? {}).length > 0 ||
          (stored.secretReferences?.length ?? 0) > 0 ||
          (stored.dismissedSecretKeys?.length ?? 0) > 0;
        const rawProf = ((currentConfig ?? config.data)?.profile ?? {}) as Record<string, unknown>;
        const mergedMappings = {
          ...(rawProf["serviceMappings"] && typeof rawProf["serviceMappings"] === "object"
            ? (rawProf["serviceMappings"] as Record<string, string>)
            : {}),
          ...(stored.serviceMappings ?? {}),
        };
        const mergedEnvVars = {
          ...(rawProf["environmentVariables"] && typeof rawProf["environmentVariables"] === "object"
            ? (rawProf["environmentVariables"] as Record<string, string>)
            : {}),
          ...(stored.envVars ?? {}),
        };
        const mergedSecretRefs = Array.from(
          new Set([
            ...(Array.isArray(rawProf["secretReferences"])
              ? (rawProf["secretReferences"] as unknown[]).map(String)
              : []),
            ...(stored.secretReferences ?? []),
            ...Object.keys(stored.secretValues ?? {}),
          ]),
        ).filter((k) => !(stored.dismissedSecretKeys ?? []).includes(k));
        const mergedRoles = sanitizeServiceRoles({
          ...(rawProf["serviceRoles"] && typeof rawProf["serviceRoles"] === "object"
            ? (rawProf["serviceRoles"] as Record<string, "APP" | "INFRA">)
            : {}),
          ...(stored.serviceRoles ?? {}),
        });
        const mergedImageOverrides = {
          ...(rawProf["serviceImageOverrides"] &&
          typeof rawProf["serviceImageOverrides"] === "object"
            ? (rawProf["serviceImageOverrides"] as Record<string, string>)
            : {}),
          ...(stored.serviceImageOverrides ?? {}),
          ...autoBuiltOverrides,
        };
        const configPayload = {
          projectId,
          profileId: stored.profileId || config.data?.profileId || "SPRING_BOOT_DOTNET_COMPOSE_V1",
          snapshotId: effectiveSnapshotId,
          modelId: chosenModel.id,
          profile: {
            serviceMappings: mergedMappings,
            serviceRoles: mergedRoles,
            serviceImageOverrides: mergedImageOverrides,
            environmentVariables: mergedEnvVars,
            secretValues: stored.secretValues ?? {},
            secretReferences: mergedSecretRefs,
            ...(rawProf["studioTopology"]
              ? { studioTopology: rawProf["studioTopology"] }
              : {}),
          },
        };
        if (
          hasLocalStep1Edits ||
          activeConfigRevision === 0 ||
          !(currentConfig ?? config.data)?.ready
        ) {
          let pinned: { revision: number };
          try {
            pinned = await autoSaveConfig.mutateAsync({
              ...configPayload,
              expectedRevision: activeConfigRevision,
            });
          } catch (firstPinErr) {
            const refreshed = await config.refetch();
            if (
              refreshed.data?.revision !== undefined &&
              refreshed.data.revision !== activeConfigRevision
            ) {
              pinned = await autoSaveConfig.mutateAsync({
                ...configPayload,
                expectedRevision: refreshed.data.revision,
              });
            } else {
              throw firstPinErr;
            }
          }
          activeConfigRevision = pinned.revision;
          writeStep1Target(projectId, { savedRevision: pinned.revision });
        }
      } catch (pinErr) {
        setRunMessage("");
        setRunError(pinErr);
        return;
      }
    }
    const required = activeInputs;
    const defaultJsonPayload =
      '{"customerEmail":"alice@mavis.io","productCode":"SKU-LAPTOP-01","quantity":1}';
    if (
      required.some((input) => {
        if (input.kind !== "json") return false;
        return !isValidJsonPayloadString(environment[input.name] || defaultJsonPayload);
      })
    ) {
      setRunMessage("");
      setRunError(
        "A JSON request body is not valid JSON. Fix or click Format on the highlighted payload.",
      );
      return;
    }
    const protectedValues = Object.fromEntries(
      required.map((input) => [
        input.name,
        environment[input.name]?.trim() ||
          (input.kind === "json"
            ? defaultJsonPayload
            : input.kind === "credential"
              ? "Bearer sandbox-verification-token"
              : "1"),
      ]),
    );
    if (new TextEncoder().encode(JSON.stringify(protectedValues)).length > 65536) {
      setRunMessage("");
      setRunError("Runtime inputs exceed the supported size.");
      return;
    }
    const normalizedName =
      scenarioName.trim() || "Auto-generated Architecture Verification Scenario";
    const serializedSteps = steps.map((step, index) => {
      const isWrite = ["POST", "PUT", "PATCH"].includes(step.method);
      const serviceKey = toServiceEnvPrefix(step.service);
      const bodyRef = isWrite
        ? step.bodyReference && /^[A-Z][A-Z0-9_]{0,63}$/.test(step.bodyReference)
          ? step.bodyReference
          : `${serviceKey}_BODY_${index + 1}`
        : undefined;
      if (bodyRef && !protectedValues[bodyRef]) {
        protectedValues[bodyRef] =
          environment[bodyRef]?.trim() ||
          inferStepSampleBody(step.path, step.service, step.method, discoveredEndpoints);
      }
      const normalizedPath = step.path.replace(/(?<!\{)\{([^{}/]+)\}(?!\})/g, (_, p: string) =>
        /uuid|guid/i.test(p)
          ? "00000000-0000-0000-0000-000000000001"
          : /code|sku/i.test(p)
            ? "SKU-LAPTOP-01"
            : "1",
      );
      return JSON.stringify({
        id: `step-${index + 1}`,
        service: step.service,
        method: step.method,
        path: normalizedPath,
        expectedStatus: Number(step.status),
        allowClientError: step.allowClientError !== false,
        ...(step.journeyPhase ? { journeyPhase: step.journeyPhase } : {}),
        ...(step.source ? { source: step.source } : {}),
        ...(step.rationale ? { rationale: step.rationale } : {}),
        ...(step.environmentVariables ? { environmentVariables: step.environmentVariables } : {}),
        ...(step.envHeaders?.length ? { envHeaders: step.envHeaders } : {}),
        ...(step.headers && Object.keys(step.headers).length ? { headers: step.headers } : {}),
        ...(step.extract && Object.keys(step.extract).length ? { extract: step.extract } : {}),
        ...(bodyRef ? { bodyReference: bodyRef } : {}),
      });
    });
    const boundedEnv = boundRuntimeEnvironment(protectedValues);
    const draft = {
      projectId,
      name: normalizedName,
      steps: serializedSteps,
    };
    const fingerprint = JSON.stringify(draft);
    submitting.current = true;
    try {
      setRunMessage("Saving confirmed scenario...");
      let saved: { id: string; revision: number };
      if (persistedDraft.current?.fingerprint === fingerprint) {
        saved = persistedDraft.current.scenario;
      } else {
        const existingScenario =
          (scenarios.data ?? []).find((sc) => sc.id === selectedScenarioId) ??
          (scenarios.data ?? []).find(
            (sc) => sc.name.trim().toLowerCase() === normalizedName.toLowerCase(),
          );
        if (existingScenario && existingScenario.revision > 0) {
          try {
            saved = await updateDraft.mutateAsync({
              scenarioId: existingScenario.id,
              projectId,
              expectedRevision: existingScenario.revision,
              name: draft.name,
              steps: draft.steps,
            });
          } catch {
            saved = await saveDraft.mutateAsync(draft);
          }
        } else {
          saved = await saveDraft.mutateAsync(draft);
        }
        setSelectedScenarioId(saved.id);
      }
      persistedDraft.current = { fingerprint, scenario: saved };
      if (!approveAndDispatch) {
        setRunMessage(`✓ Scenario "${draft.name}" (rev ${saved.revision}) saved.`);
        return;
      }
      setRunMessage("Approving the confirmed scenario and dispatching execution...");
      const isEnrichedChoice =
        "origin" in chosenModel &&
        (chosenModel as { origin?: string | null }).origin === "RUNTIME_ENRICHED";
      const session = await start.mutateAsync({
        projectId,
        snapshotId: effectiveSnapshotId,
        ...(!isEnrichedChoice ? { modelId: chosenModel.id } : {}),
        scenarioId: saved.id,
        scenarioName: draft.name,
        configurationRevision: activeConfigRevision,
        scenarioRevision: saved.revision,
        approved: true,
        ...(assignmentId ? { assignmentId } : {}),
        ...(Object.keys(boundedEnv).length > 0 ? { environment: boundedEnv } : {}),
      });
      const next = new URLSearchParams({ project: projectId, session: session.id });
      if (assignmentId) next.set("assignment", assignmentId);
      if (params?.get("studio") === "1") next.set("studio", "1");
      const returnTo = params?.get("returnTo");
      if (returnTo) next.set("returnTo", returnTo);
      router.push(`/sessions?${next.toString()}`);
    } catch (error) {
      setRunMessage("");
      setRunError(error);
    } finally {
      submitting.current = false;
    }
  };

  return (
    <div className="space-y-6">
      <RuntimeStepperBanner
        currentStep={2}
        projectId={projectId}
        canProceedToStep3={Boolean(modelId && steps.length > 0 && !generateAiDraft.isPending)}
        blockedReason={
          generateAiDraft.isPending
            ? "Generating test scenario..."
            : !steps.length
              ? "Generate or add at least 1 HTTP step below"
              : undefined
        }
      />

      {(step1Readiness.remainingIssues.length > 0 || step1Readiness.prerequisites.length > 0) && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-amber-400">
              Sandbox Readiness Check (from Step 1)
            </span>
            <div className="flex items-center gap-2">
              {step1Readiness.missingBuildServices.length > 0 &&
                step1Readiness.localBuildAvailable && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs border-amber-500/40"
                    disabled={buildImages.isPending}
                    onClick={handleBuildMissingImagesInStep2}
                  >
                    {buildImages.isPending
                      ? "Building images..."
                      : `Build ${step1Readiness.missingBuildServices.length} Missing Image(s)`}
                  </Button>
                )}
              <Link
                href={`/runtime-config?project=${projectId}${assignmentId ? `&assignment=${assignmentId}` : ""}`}
                className="text-amber-300 hover:underline font-medium"
              >
                Open Step 1 →
              </Link>
            </div>
          </div>
          <ul className="list-disc pl-4 space-y-0.5 text-amber-200/90">
            {step1Readiness.remainingIssues.map((iss, idx) => (
              <li key={`iss-${idx}`}>
                {iss}
                {step1Readiness.localBuildAvailable && /has no image/i.test(iss)
                  ? " (will auto-build from snapshot Dockerfile when you click Confirm & Run)"
                  : ""}
              </li>
            ))}
            {step1Readiness.prerequisites.map((preReq, idx) => (
              <li key={`pre-${idx}`}>{preReq}</li>
            ))}
          </ul>
        </div>
      )}

      <DetailPanel title="HTTP Test Scenario Builder">
        <div className="space-y-4">
          {(() => {
            const activeModel =
              selectableModels.find((m) => m.id === modelId) ?? selectableModels[0];
            const activeSnap =
              (snapshots.data ?? []).find(
                (s) => s.id === (activeModel?.snapshotId || snapshotId),
              ) ?? snapshots.data?.[0];
            const cleanSnapName = activeSnap?.name
              .replace(/^GITHUB_COMMIT\s*[·\-:]\s*/i, "")
              .replace(/\s*·\s*/g, " - ");
            const revLabel = activeModel
              ? `${"label" in activeModel && activeModel.label ? activeModel.label : `Revision ${activeModel.revision}`}${activeModel.latest ? " (Latest)" : ""} · ${cleanSnapName || activeModel.id.slice(0, 8)}`
              : cleanSnapName || "Inheriting from Step 1...";
            return (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-foreground">{revLabel}</span>
                  {runnableServices.length > 0 && (
                    <span className="rounded bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                      {runnableServices.length} runnable apps
                    </span>
                  )}
                  {inheritedEnvKeys.length > 0 && (
                    <span className="px-2 py-0.5 rounded bg-muted text-muted-foreground font-mono text-[11px]">
                      {inheritedEnvKeys.length} env vars
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                      generatorMode === "AI_ASSISTED"
                        ? "bg-primary/15 text-primary"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {generatorMode === "AI_ASSISTED"
                      ? `AI + Static (${aiModelName || "Gemini"})`
                      : "Static Analysis"}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <Link
                    href={`/runtime-config?project=${projectId}${assignmentId ? `&assignment=${assignmentId}` : ""}`}
                    className="text-primary hover:underline font-medium"
                  >
                    ← Step 1
                  </Link>
                  <Button
                    size="sm"
                    data-tour="scenario-confirm-run"
                    className="h-8 text-xs"
                    disabled={
                      !modelId ||
                      !steps.length ||
                      generateAiDraft.isPending ||
                      buildImages.isPending ||
                      autoSaveConfig.isPending ||
                      saveDraft.isPending ||
                      updateDraft.isPending ||
                      start.isPending
                    }
                    onClick={() => handleCreateAndRun(true)}
                  >
                    {(generateAiDraft.isPending ||
                      buildImages.isPending ||
                      autoSaveConfig.isPending ||
                      start.isPending) && (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    )}
                    {generateAiDraft.isPending
                      ? "Generating AI Scenario..."
                      : buildImages.isPending || autoSaveConfig.isPending || start.isPending
                        ? "Saving & launching into Step 3..."
                        : "Confirm & Run in Step 3 →"}
                  </Button>
                </div>
              </div>
            );
          })()}
          {Boolean(runError) && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {typeof runError === "string"
                ? t(runError)
                : getLocalizedErrorMessage(runError, locale)}
            </p>
          )}
          {runMessage && <p role="status" className="text-xs font-medium text-primary">{t(runMessage)}</p>}

          {(scenarios.data ?? []).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted-foreground font-medium mr-1">Saved:</span>
              {(scenarios.data ?? []).slice(0, 8).map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => loadSavedScenario(sc)}
                  className={`px-2.5 py-1 rounded-md border font-mono transition ${
                    selectedScenarioId === sc.id
                      ? "border-primary bg-primary/15 text-primary font-semibold"
                      : "border-border bg-background hover:bg-muted/60 text-foreground"
                  }`}
                >
                  {sc.name} (v{sc.revision})
                </button>
              ))}
            </div>
          )}

          <div data-tour="scenario-header" className="space-y-3">
            <FormField label="Test Flow">
              {(props) => (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <select
                      {...props}
                      className="h-10 flex-1 min-w-0 rounded-md border bg-card px-3 text-sm disabled:opacity-50"
                      value={flowPreset}
                      disabled={!snapshotId || generateAiDraft.isPending}
                      onChange={(e) => {
                        const nextPreset = e.target.value;
                        setFlowPreset(nextPreset);
                        if (nextPreset === "__CUSTOM__") {
                          return;
                        }
                        const matchedOpt = flowPresetOptions.find((o) => o.value === nextPreset);
                        if (matchedOpt?.defaultTitle) {
                          setScenarioName(matchedOpt.defaultTitle);
                        }
                        setAiGoal(nextPreset);
                        setSelectedScenarioId("");
                        edited.current = false;
                        triggerSystemAiGeneration(nextPreset);
                      }}
                    >
                      {flowPresetOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="outline"
                      className="shrink-0 h-10"
                      disabled={!snapshotId || generateAiDraft.isPending}
                      onClick={() => {
                        setSelectedScenarioId("");
                        edited.current = false;
                        triggerSystemAiGeneration(
                          flowPreset === "__CUSTOM__" ? aiGoal : flowPreset,
                        );
                      }}
                    >
                      {generateAiDraft.isPending ? (
                        <>
                          <Loader2
                            className="size-4 animate-spin text-primary"
                            aria-hidden="true"
                          />
                          <span>Generating...</span>
                        </>
                      ) : (
                        "Regenerate"
                      )}
                    </Button>
                  </div>
                  {generateAiDraft.isPending && (
                    <div
                      role="status"
                      className="flex items-center gap-2 text-xs font-medium text-primary animate-pulse pt-0.5"
                    >
                      <Loader2 className="size-3.5 animate-spin shrink-0" aria-hidden="true" />
                      <span>Synthesizing end-to-end test flow & variable bindings...</span>
                    </div>
                  )}
                  {flowPreset === "__CUSTOM__" && (
                    <Input
                      aria-label="Custom test focus"
                      placeholder="Describe a custom flow or edge case to test and press Enter..."
                      value={aiGoal}
                      onChange={(e) => setAiGoal(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && snapshotId && !generateAiDraft.isPending) {
                          e.preventDefault();
                          setSelectedScenarioId("");
                          edited.current = false;
                          triggerSystemAiGeneration(aiGoal);
                        }
                      }}
                    />
                  )}
                </div>
              )}
            </FormField>

            {aiSummary &&
              (() => {
                const sentences = aiSummary
                  .split(/(?<=\.)\s+(?=[A-Z])/)
                  .map((s) => s.trim())
                  .filter(Boolean);
                const primaryFlow = sentences[0] ?? aiSummary;
                const coverageNote = sentences.slice(1).join(" ");
                const colonIdx = primaryFlow.indexOf(":");
                const thatMatch =
                  /^(?:end-to-end\s+)?(?:top-down\s+)?business\s+journey\s+(?:that|which)\s+/i.exec(
                    primaryFlow,
                  );
                const flowLead =
                  colonIdx > 0 && colonIdx < 48
                    ? primaryFlow.slice(0, colonIdx).trim()
                    : "Scenario Flow Summary";
                const flowBody =
                  colonIdx > 0 && colonIdx < 48
                    ? primaryFlow.slice(colonIdx + 1).trim()
                    : thatMatch
                      ? primaryFlow.slice(thatMatch[0].length).trim()
                      : primaryFlow;
                const flowStages = flowBody
                  .split(
                    /\s*(?:;|,\s*(?=(?:then\s+)?(?:registers?|logins?|seeds?|creates?|reads?|adds?|previews?|applies|apply|performs?|checkouts?|verifies|verify|calls?|invokes?|checks?|updates?|cancels?|places?|fetches?|validates?)\b))\s*/i,
                  )
                  .map((part) =>
                    part
                      .replace(/^then\s+/i, "")
                      .replace(/\.$/, "")
                      .trim(),
                  )
                  .filter(Boolean);
                return (
                  <div className="rounded-lg border border-primary/25 bg-primary/5 px-3.5 py-2.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                        {scenarioName || flowLead}
                      </span>
                      <span className="text-[11px] font-mono text-muted-foreground">
                        {steps.length} steps · {runnableServices.length || 1} services
                      </span>
                    </div>
                    {flowStages.length > 2 ? (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
                        {flowStages.map((stage, sIdx) => (
                          <span key={sIdx} className="inline-flex items-center gap-1.5">
                            {sIdx > 0 && <span className="text-primary/70 font-mono">→</span>}
                            <span className="rounded-md border border-border/80 bg-background/90 px-2 py-0.5 text-foreground font-medium">
                              <span className="text-primary font-mono mr-1">{sIdx + 1}.</span>
                              {stage}
                            </span>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[13px] font-medium text-foreground leading-relaxed">
                        {flowBody}
                      </p>
                    )}
                    {coverageNote && (
                      <p className="text-xs text-muted-foreground leading-relaxed pt-0.5">
                        {coverageNote}
                      </p>
                    )}
                  </div>
                );
              })()}
          </div>

          {steps.length > 0 && (
            <StudioScenarioPreview
              steps={steps}
              detectedEndpoints={discoveredEndpoints}
              environment={environment}
              bodyPreviewByStep={scenarioBodyPreviews}
              groundingRejectedCount={groundingRejectedCount}
              groundingRejectedRoutes={groundingRejectedRoutes}
              groundingAdjustedCount={groundingAdjustedCount}
            />
          )}

          {steps.length > 0 &&
            (() => {
              const uniqueEntryServices = Array.from(new Set(steps.map((s) => s.service)));
              const rawProf = (config.data?.profile ?? {}) as Record<string, unknown>;
              const stored = readStep1Target(projectId);
              const mappings: Record<string, string> = {
                ...(rawProf["recommendedServiceMappings"] &&
                typeof rawProf["recommendedServiceMappings"] === "object"
                  ? (rawProf["recommendedServiceMappings"] as Record<string, string>)
                  : {}),
                ...(rawProf["serviceMappings"] && typeof rawProf["serviceMappings"] === "object"
                  ? (rawProf["serviceMappings"] as Record<string, string>)
                  : {}),
                ...(stored.serviceMappings ?? {}),
              };
              const composeByElementId = new Map<string, string>();
              for (const el of modelDetail.data?.elements ?? []) {
                composeByElementId.set(el.id, el.name);
              }
              for (const [composeSvc, elId] of Object.entries(mappings)) {
                if (elId) composeByElementId.set(elId, composeSvc);
              }
              const knownRunnableOrModel = new Set([...runnableServices, ...detectedServiceNames]);
              const downstreamServices = Array.from(
                new Set(
                  (modelDetail.data?.edges ?? [])
                    .filter((e) =>
                      uniqueEntryServices.includes(composeByElementId.get(e.from) ?? ""),
                    )
                    .map((e) => composeByElementId.get(e.to))
                    .filter(
                      (n): n is string =>
                        Boolean(n) &&
                        knownRunnableOrModel.has(n!) &&
                        !uniqueEntryServices.includes(n!),
                    ),
                ),
              );

              // Group current scenario steps into visual API Feature Clusters
              const clusterMap = new Map<
                string,
                {
                  meta: ApiFeatureClusterMeta;
                  stepIndices: number[];
                  routes: string[];
                  extractedVars: string[];
                }
              >();
              steps.forEach((st, idx) => {
                const meta = classifyApiFeatureCluster(
                  st.path,
                  st.service,
                  st.service,
                  st.journeyPhase,
                );
                let entry = clusterMap.get(meta.id);
                if (!entry) {
                  entry = { meta, stepIndices: [], routes: [], extractedVars: [] };
                  clusterMap.set(meta.id, entry);
                }
                entry.stepIndices.push(idx + 1);
                entry.routes.push(`${st.method.toUpperCase()} ${st.path}`);
                if (st.extract) {
                  for (const varName of Object.keys(st.extract)) {
                    if (!entry.extractedVars.includes(varName)) entry.extractedVars.push(varName);
                  }
                }
              });
              const stepClusters = Array.from(clusterMap.values()).sort(
                (a, b) =>
                  (a.stepIndices[0] ?? 0) - (b.stepIndices[0] ?? 0) || a.meta.order - b.meta.order,
              );

              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
                    <span className="text-muted-foreground font-medium mr-1">Service Chain:</span>
                    <span className="rounded border bg-background px-2 py-0.5 font-mono font-medium text-foreground">
                      MAVIS Runner
                    </span>
                    <span className="text-muted-foreground font-mono">→</span>
                    {uniqueEntryServices.map((entrySvc) => (
                      <span
                        key={entrySvc}
                        className="rounded border bg-background px-2 py-0.5 font-mono font-medium text-foreground"
                      >
                        {entrySvc}
                      </span>
                    ))}
                    {downstreamServices.length > 0 && (
                      <>
                        <span className="text-muted-foreground font-mono">→</span>
                        {downstreamServices.map((ds) => (
                          <span
                            key={ds}
                            className="rounded border bg-muted/40 px-2 py-0.5 font-mono text-muted-foreground"
                          >
                            {ds}
                          </span>
                        ))}
                      </>
                    )}
                  </div>

                  {/* Visual API Feature Clusters Pipeline */}
                  <div
                    data-tour="scenario-flow-clusters"
                    className="rounded-lg border bg-muted/20 p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-foreground">
                        Flow Groups ({stepClusters.length} groups · {steps.length} steps)
                      </p>
                    </div>

                    <div className="flex flex-wrap items-stretch gap-2">
                      {stepClusters.map((c, idx) => (
                        <div key={c.meta.id} className="flex items-center gap-2">
                          {idx > 0 && (
                            <span className="text-muted-foreground font-mono text-sm select-none">
                              →
                            </span>
                          )}
                          <div className="rounded-md border bg-background/80 p-2.5 min-w-[220px] max-w-[360px] space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="text-xs font-semibold text-foreground truncate"
                                title={c.meta.shortTitle}
                              >
                                {idx + 1}. {c.meta.shortTitle}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <span
                                  className="rounded border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                                  title={c.stepIndices.map((n) => `#${n}`).join(", ")}
                                >
                                  {c.stepIndices.length <= 2
                                    ? c.stepIndices.map((n) => `#${n}`).join(", ")
                                    : `#${c.stepIndices[0]}–#${c.stepIndices[c.stepIndices.length - 1]} (${c.stepIndices.length})`}
                                </span>
                                <button
                                  type="button"
                                  title={`Remove ${c.meta.shortTitle} (${c.stepIndices.length} step${c.stepIndices.length > 1 ? "s" : ""})`}
                                  onClick={() => {
                                    edited.current = true;
                                    const removeSet = new Set(c.stepIndices);
                                    setSteps((prev) =>
                                      prev.filter((_, sIdx) => !removeSet.has(sIdx + 1)),
                                    );
                                  }}
                                  className="inline-flex h-5 w-5 items-center justify-center rounded text-xs text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                                >
                                  ×
                                </button>
                              </div>
                            </div>
                            <div className="space-y-0.5 font-mono text-[10px] text-muted-foreground">
                              {c.routes.map((r, rIdx) => (
                                <div key={rIdx} className="truncate">
                                  • {r}
                                </div>
                              ))}
                            </div>
                            {c.extractedVars.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {c.extractedVars.map((v) => (
                                  <span
                                    key={v}
                                    className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground"
                                  >
                                    {`{{${v}}}`}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })()}

          <div data-tour="scenario-http-steps" className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold">HTTP Steps ({steps.length})</h4>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={applySuggestions}
                  disabled={generateAiDraft.isPending}
                >
                  ↺ Reset
                </Button>
                <Button size="sm" variant="outline" onClick={addStep}>
                  + Add Step
                </Button>
              </div>
            </div>

            {steps.length === 0 ? (
              <div className="rounded border border-dashed p-6 text-center text-sm text-muted-foreground">
                No scenario steps yet. Click <strong>Regenerate</strong> or{" "}
                <strong>+ Add Step</strong> to start.
              </div>
            ) : (
              <div className="space-y-2.5">
                {steps
                  .slice((currentHttpStepsPage - 1) * 5, currentHttpStepsPage * 5)
                  .map((st, pageIndex) => {
                    const i = (currentHttpStepsPage - 1) * 5 + pageIndex;
                    const isWrite = ["POST", "PUT", "PATCH"].includes(st.method);
                    const serviceKey =
                      (st.service || "SVC")
                        .replace(/[^A-Za-z0-9]/g, "_")
                        .toUpperCase()
                        .slice(0, 32) || "SVC";
                    const effectiveBodyRef = isWrite
                      ? st.bodyReference || `${serviceKey}_BODY_${i + 1}`
                      : undefined;
                    const payloadText = effectiveBodyRef
                      ? (environment[effectiveBodyRef] ??
                        inferStepSampleBody(st.path, st.service, st.method, discoveredEndpoints))
                      : "";
                    const payloadValid = !isWrite || isValidJsonPayloadString(payloadText);
                    const envAuthHeader = st.envHeaders?.find(
                      (h) => h.name.toLowerCase() === "authorization",
                    );
                    const inlineAuthHeader = st.headers
                      ? Object.entries(st.headers).find(
                          ([k]) => k.toLowerCase() === "authorization",
                        )?.[1]
                      : undefined;
                    const authHeader = envAuthHeader || inlineAuthHeader;
                    const stepTrust = classifyScenarioStepTrust(st, discoveredEndpoints);

                    return (
                      <div key={i} className="rounded-lg border p-3 bg-muted/20 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-muted text-xs font-mono font-semibold">
                            #{i + 1}
                          </span>
                          {(() => {
                            const clusterMeta = classifyApiFeatureCluster(
                              st.path,
                              st.service,
                              st.service,
                              st.journeyPhase,
                            );
                            return (
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${clusterMeta.badgeClass}`}
                              >
                                {clusterMeta.icon} {clusterMeta.shortTitle}
                              </span>
                            );
                          })()}
                          <ScenarioStepTrustBadge trust={stepTrust} />
                          <div className="flex items-center">
                            <button
                              type="button"
                              title="Move step up"
                              disabled={i === 0}
                              onClick={() => moveStep(i, -1)}
                              className="px-1.5 h-7 text-xs rounded-l border bg-background hover:bg-muted disabled:opacity-30"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              title="Move step down"
                              disabled={i === steps.length - 1}
                              onClick={() => moveStep(i, 1)}
                              className="px-1.5 h-7 text-xs rounded-r border-y border-r bg-background hover:bg-muted disabled:opacity-30"
                            >
                              ↓
                            </button>
                          </div>
                          <select
                            className={`h-8 rounded px-2 text-xs font-mono font-semibold ${httpMethodBadgeClass(st.method)}`}
                            value={st.method}
                            onChange={(e) => updateStepMethod(i, e.target.value)}
                          >
                            <option value="GET">GET</option>
                            <option value="POST">POST</option>
                            <option value="PUT">PUT</option>
                            <option value="PATCH">PATCH</option>
                            <option value="DELETE">DELETE</option>
                          </select>
                          <span
                            className="inline-flex h-8 items-center rounded border bg-muted/40 px-2.5 font-mono text-xs text-muted-foreground shrink-0"
                            title="Target service automatically selected by AI + Static Analysis"
                          >
                            {st.service || defaultSvc}
                          </span>
                          <Input
                            className="flex-1 min-w-48 font-mono text-xs h-8"
                            placeholder="/api/path"
                            value={st.path}
                            onChange={(e) => {
                              const val = e.target.value;
                              const matchedSvc =
                                !/gateway|bff|edge|proxy/i.test(defaultSvc) &&
                                discoveredEndpoints.find((ep) => ep.path === val && ep.service)
                                  ?.service;
                              setSteps((arr) =>
                                arr.map((item, idx) =>
                                  idx === i
                                    ? {
                                        ...item,
                                        path: val,
                                        source: "User edited",
                                        ...(matchedSvc ? { service: matchedSvc } : {}),
                                      }
                                    : item,
                                ),
                              );
                            }}
                          />
                          <div className="flex items-center gap-1">
                            <span className="text-xs text-muted-foreground">→</span>
                            <Input
                              className="w-16 font-mono text-xs h-8 text-center"
                              placeholder="200"
                              title="Expected HTTP Status"
                              value={st.status}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSteps((arr) =>
                                  arr.map((item, idx) =>
                                    idx === i ? { ...item, status: val } : item,
                                  ),
                                );
                              }}
                            />
                            <button
                              type="button"
                              title={
                                st.allowClientError !== false
                                  ? "Trace Mode (2xx–4xx pass & continue capturing spans; only 5xx/timeout fails). Click to require Strict exact status."
                                  : "Strict Mode (must equal exact expected status code). Click to switch to resilient 2xx–4xx Trace Mode."
                              }
                              onClick={() =>
                                setSteps((arr) =>
                                  arr.map((item, idx) =>
                                    idx === i
                                      ? {
                                          ...item,
                                          allowClientError: item.allowClientError === false,
                                        }
                                      : item,
                                  ),
                                )
                              }
                              className={`h-8 px-2 rounded border text-[11px] font-mono font-medium transition ${
                                st.allowClientError !== false
                                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                  : "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              }`}
                            >
                              {st.allowClientError !== false ? "2xx–4xx" : "Strict"}
                            </button>
                          </div>
                          {isWrite && effectiveBodyRef && (
                            <button
                              type="button"
                              title="Toggle JSON Request Payload editor"
                              onClick={() => {
                                const nextOpen = !openPayloads[i];
                                setOpenPayloads((prev) => ({ ...prev, [i]: nextOpen }));
                                if (nextOpen && payloadValid && !payloadText.includes("\n")) {
                                  try {
                                    const pretty = JSON.stringify(JSON.parse(payloadText), null, 2);
                                    setEnvironment((prev) => ({
                                      ...prev,
                                      [effectiveBodyRef]: pretty,
                                    }));
                                  } catch {
                                    // no-op
                                  }
                                }
                              }}
                              className={`h-8 px-2.5 rounded border text-[11px] font-mono transition ${
                                !payloadValid
                                  ? "border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-400"
                                  : openPayloads[i]
                                    ? "border-primary/50 bg-primary/15 text-primary"
                                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              Payload {openPayloads[i] ? "▾" : "▸"}
                            </button>
                          )}
                          <button
                            type="button"
                            title="Toggle encrypted Authorization header for this step"
                            onClick={() => toggleStepAuthHeader(i)}
                            className={`h-8 px-2 rounded border text-[11px] font-mono transition ${
                              authHeader
                                ? "border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300"
                                : "border-border bg-background text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            Auth
                          </button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive px-2 h-8"
                            onClick={() => removeStep(i)}
                          >
                            ✕
                          </Button>
                        </div>
                        {!stepTrust.verified && (
                          <p
                            data-testid={`studio-step-unverified-warning-${i + 1}`}
                            className="pl-1 text-[11px] leading-snug text-amber-800 dark:text-amber-300"
                          >
                            {t(stepTrust.messageEn, stepTrust.messageVi)}
                          </p>
                        )}
                        {(st.rationale || st.extract) && (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground pl-1">
                            {st.extract &&
                              Object.entries(st.extract).map(([varKey, ptr]) => (
                                <span
                                  key={varKey}
                                  className="px-1.5 py-0.5 rounded bg-muted text-foreground border font-mono text-[10px]"
                                >
                                  {varKey} ← {ptr}
                                </span>
                              ))}
                            {st.rationale && <span>{st.rationale}</span>}
                          </div>
                        )}
                        {isWrite && effectiveBodyRef && openPayloads[i] && (
                          <div className="rounded-md border bg-background/80 p-2.5 space-y-2 mt-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-mono text-muted-foreground">
                                Request Body (application/json)
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                                    payloadValid
                                      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                      : "bg-rose-500/15 text-rose-700 font-semibold dark:text-rose-400"
                                  }`}
                                >
                                  {payloadValid ? "✓ Valid JSON" : "⚠ Invalid JSON"}
                                </span>
                                {payloadValid && (
                                  <>
                                    <button
                                      type="button"
                                      className="text-[10px] font-mono px-2 py-0.5 rounded border bg-background hover:bg-muted"
                                      onClick={() => {
                                        try {
                                          const pretty = JSON.stringify(
                                            JSON.parse(payloadText),
                                            null,
                                            2,
                                          );
                                          setEnvironment((prev) => ({
                                            ...prev,
                                            [effectiveBodyRef]: pretty,
                                          }));
                                        } catch {
                                          // no-op
                                        }
                                      }}
                                    >
                                      Format
                                    </button>
                                    <button
                                      type="button"
                                      className="text-[10px] font-mono px-2 py-0.5 rounded border bg-background hover:bg-muted"
                                      onClick={() => {
                                        try {
                                          const normalized = JSON.stringify(
                                            JSON.parse(payloadText),
                                          );
                                          setEnvironment((prev) => ({
                                            ...prev,
                                            [effectiveBodyRef]: normalized,
                                          }));
                                        } catch {
                                          // no-op
                                        }
                                      }}
                                    >
                                      Compact
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                            <textarea
                              rows={Math.min(10, Math.max(4, payloadText.split("\n").length))}
                              className={`w-full rounded border bg-background p-2 font-mono text-xs leading-relaxed focus:outline-none focus:ring-1 ${
                                payloadValid
                                  ? "border-border focus:ring-primary"
                                  : "border-rose-500 focus:ring-rose-500"
                              }`}
                              value={payloadText}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (!st.bodyReference) {
                                  setSteps((arr) =>
                                    arr.map((item, idx) =>
                                      idx === i
                                        ? { ...item, bodyReference: effectiveBodyRef }
                                        : item,
                                    ),
                                  );
                                }
                                setEnvironment((prev) => ({ ...prev, [effectiveBodyRef]: val }));
                              }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                {steps.length > 5 && (
                  <Pagination
                    page={currentHttpStepsPage}
                    pageCount={httpStepsPageCount}
                    onPageChange={setHttpStepsPage}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </DetailPanel>
    </div>
  );
}

// ==========================================
// 3. RUNTIME SESSIONS (F15)
// ==========================================
export function RuntimeSessions({ administrative = false }: { administrative?: boolean }) {
  return <BackendRuntime administrative={administrative} />;
}
