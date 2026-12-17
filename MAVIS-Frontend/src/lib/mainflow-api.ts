import {
  ApiError as BaseApiError,
  fromStatus,
  publicErrorCode,
} from "@/lib/errors/api-error";

export class ApiError extends BaseApiError {
  public readonly errorCode: string | undefined;

  constructor(
    public override readonly status: number,
    message: string,
    errorCode?: string,
    fieldErrors?: Record<string, string>,
    details?: Record<string, unknown>,
    traceId?: string,
  ) {
    const base = fromStatus(status);
    const resolved = publicErrorCode(errorCode) ?? base.code;
    super(base.kind, status, resolved, undefined, fieldErrors, details, traceId);
    if (message && !resolved) {
      this.message = message;
    }
    this.errorCode = errorCode;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData))
    headers.set("Content-Type", "application/json");
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  init.signal?.addEventListener("abort", onAbort, { once: true });
  if (init.signal?.aborted) controller.abort();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 90_000);
  try {
    const response = await fetch(`/api/backend/${path}`, {
      ...init,
      signal: controller.signal,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const fieldErrors =
        body?.fieldErrors && typeof body.fieldErrors === "object" ? body.fieldErrors : undefined;
      const details =
        body?.details && typeof body.details === "object" ? body.details : undefined;
      const traceId = typeof body?.traceId === "string" ? body.traceId : undefined;
      throw new ApiError(
        response.status,
        body?.message ?? `Request failed (${response.status})`,
        typeof body?.errorCode === "string"
          ? body.errorCode
          : typeof body?.code === "string"
            ? body.code
            : undefined,
        fieldErrors,
        details,
        traceId,
      );
    }
    return body?.data as T;
  } catch (error) {
    if (error instanceof BaseApiError) throw error;
    if (timedOut || (error instanceof DOMException && error.name === "TimeoutError")) {
      throw new ApiError(408, "Request timed out", "REQUEST_TIMEOUT");
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new BaseApiError("cancelled");
    }
    throw new BaseApiError("network");
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", onAbort);
  }
}
export type Project = { id: string; name: string };
export type Model = { id: string; revision: number; sourceSnapshotId?: string; status?: string };
export type Job = {
  projectId: string;
  sourceSnapshotId: string;
  jobId: string;
  status: string;
  modelVersionId?: string;
  dotnetStatus?: string;
  analysisState?: string;
  errorDiagnostics?: string;
  resultManifest?: Record<string, unknown>;
};
export type GraphNode = { id: string; name: string; type: string; sourcePath?: string };
export type GraphEdge = {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  kind: string;
  description?: string;
};
export type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };
export type Evidence = { id: string; sourceType: string; locator: string; excerpt?: string };
export type Explanation = {
  explanationText: string;
  providerMode: string;
  epistemicBadge: string;
  aiModelName: string;
  citedEvidences?: Evidence[];
};
export type Diagram = { id: string; notation: string; level: string };
export type Impact = {
  impact: {
    affectedServices: {
      serviceId: string;
      classification: string;
      distance: number;
      hops: string[];
      evidenceIds: string[];
    }[];
    truncated: boolean;
    warnings: string[];
  };
  serviceNames: Record<string, string>;
  adapterWarnings: string[];
};
export const terminalJob = (job: Job) =>
  ["COMPLETED", "SUCCEEDED", "SUCCESS", "FAILED", "CANCELLED", "TIMED_OUT", "PARTIAL"].includes(
    job.status,
  );
export const publishedModel = (job: Job): string | undefined => {
  if (!["COMPLETED", "SUCCEEDED", "SUCCESS", "PARTIAL"].includes(job.status)) return undefined;
  return (
    job.modelVersionId ||
    (typeof job.resultManifest?.["modelVersionId"] === "string"
      ? job.resultManifest["modelVersionId"]
      : undefined)
  );
};
export function contextHref(
  route: string,
  project: string,
  model = "",
  extra: Record<string, string> = {},
) {
  const params = new URLSearchParams({ project, ...extra });
  if (model) params.set("model", model);
  return `${route}?${params}`;
}

export const isImpactService = (node: GraphNode): boolean => node.type === "SERVICE_CONTAINER";

export function validateJobScope(job: Job, project: string, snapshot: string): Job {
  if (job.projectId !== project || (snapshot && job.sourceSnapshotId !== snapshot))
    throw new Error("This job belongs to a different project or snapshot.");
  return job;
}
export function impactWarning(warning: string): string {
  return (
    (
      {
        ONLY_CONFIG_BOUND_OR_USER_CONFIRMED_SERVICE_HTTP_EDGES:
          "Impact includes only confirmed service HTTP dependencies.",
        UNRECONCILED_LEGACY_AND_CODE_RELATIONS_EXCLUDED:
          "Unconfirmed code and legacy relationships are excluded from this result.",
        ONE_SHORTEST_PATH_PER_SERVICE:
          "Displays one shortest dependency path per affected service.",
        EMPTY_RESULT_DOES_NOT_PROVE_ABSENCE_OUTSIDE_COVERAGE:
          "Only relationships within the selected policy scope are evaluated.",
      } as Record<string, string>
    )[warning] ?? warning
  );
}

export function githubImportRequest(
  projectId: string,
  repository: string,
  branch: string,
  commit: string,
) {
  let url: URL;
  try {
    url = new URL(repository.trim());
  } catch {
    throw new Error("Enter a GitHub repository URL such as https://github.com/owner/repository");
  }
  const path = url.pathname.replace(/\/+$/, "").replace(/\.git$/, "");
  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(path)
  )
    throw new Error(
      "Use the HTTPS repository root: https://github.com/owner/repository (without /tree, credentials or query parameters)",
    );
  const branchName = branch.trim() || "main";
  if (
    branchName.length > 255 ||
    /[\s~^:?*[\]\\]/.test(branchName) ||
    branchName.includes("..") ||
    branchName.includes("@{") ||
    branchName.startsWith("/") ||
    branchName.endsWith("/") ||
    branchName.endsWith(".")
  )
    throw new Error("Enter a valid branch name");
  const commitSha = commit.trim();
  if (commitSha && !/^[a-fA-F0-9]{40}$/.test(commitSha))
    throw new Error("Commit SHA must contain 40 hexadecimal characters");
  return {
    projectId,
    repositoryUrl: `https://github.com${path}`,
    branchName,
    ...(commitSha ? { commitSha } : {}),
  };
}
