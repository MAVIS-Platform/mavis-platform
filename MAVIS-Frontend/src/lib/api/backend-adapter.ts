import {
  contracts,
  type ApiAdapter,
  type Operation,
  type Request,
  type Response,
} from "./contracts";
import { ApiError, fromStatus, normalizeError, publicErrorCode } from "@/lib/errors/api-error";
import { validateResponse } from "./validate-response";
import { authClientError, retryAfterSeconds } from "@/lib/auth/auth-errors";

export class BackendAdapter implements ApiAdapter {
  readonly mode = "backend" as const;
  async execute<K extends Operation>(
    operation: K,
    input: Request<K>,
    signal?: AbortSignal,
  ): Promise<Response<K>> {
    if (!contracts[operation].input.safeParse(input).success)
      throw authClientError(new ApiError("validation", 422), operation);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) controller.abort();
    let timedOut = false;
    const timer = setTimeout(
      () => {
        timedOut = true;
        controller.abort();
      },
      operation === "buildRuntimeSandboxImages"
        ? 600000
        : [
              "importSource",
              "importGithub",
              "renderArchitectureView",
              "generateRuntimeScenario",
              "runtimePreflight",
              "runtimeConfiguration",
              "saveRuntimeConfiguration",
              "startRuntime",
              "runtimeApprove",
              "stopRuntime",
              "submit",
              "studioAction",
              "studioPrediction",
              "studioFinish",
              "studioCapture",
              "studioSnapshot",
              "studioReceipt",
              "submissionExport",
            ].includes(operation)
          ? 120000
          : [
                "explain",
                "elementEvidenceContext",
                "model",
                "reviewContext",
                "submissions",
                "workspaceSubmissions",
                "assignmentSubmissions",
                "submission",
                "submissionReview",
                "gradeSubmission",
                "contextCandidates",
                "runtimeReadSessions",
              ].includes(operation)
            ? 60000
            : 20000,
    );
    try {
      const mutation = contracts[operation].mutation;
      let multipart: FormData | undefined;
      if (operation === "importSource") {
        const upload = contracts.importSource.input.parse(input);
        multipart = new FormData();
        multipart.set("file", upload.archive, upload.fileName);
        multipart.set(
          "input",
          JSON.stringify({
            projectId: upload.projectId,
            name: upload.name,
            fileName: upload.fileName,
            size: upload.size,
          }),
        );
      }
      const url = `/api/mavis/${operation}${mutation ? "" : `?input=${encodeURIComponent(JSON.stringify(input))}`}`;
      const response = await fetch(url, {
        method: mutation ? "POST" : "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
        ...(multipart
          ? { body: multipart }
          : mutation
            ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }
            : {}),
      });
      if (operation === "session" && response.status === 401) return { user: null } as Response<K>;
      if (!response.ok) {
        const retryAfter = retryAfterSeconds(response.headers.get("retry-after"));
        try {
          const errorBody: unknown = await response.json();
          const errObj =
            errorBody && typeof errorBody === "object"
              ? (errorBody as Record<string, unknown>)
              : undefined;
          const code = publicErrorCode(errObj?.["code"] ?? errObj?.["errorCode"]);
          const rawFieldErrors = errObj?.["fieldErrors"];
          const fieldErrors =
            rawFieldErrors && typeof rawFieldErrors === "object" && !Array.isArray(rawFieldErrors)
              ? (Object.fromEntries(
                  Object.entries(rawFieldErrors).filter(
                    (e): e is [string, string] => typeof e[1] === "string",
                  ),
                ) as Record<string, string>)
              : undefined;
          const rawDetails = errObj?.["details"];
          const details =
            rawDetails && typeof rawDetails === "object" && !Array.isArray(rawDetails)
              ? (rawDetails as Record<string, unknown>)
              : undefined;
          const traceId = typeof errObj?.["traceId"] === "string" ? errObj["traceId"] : undefined;
          if (code || fieldErrors || details || traceId) {
            const base = fromStatus(response.status);
            throw new ApiError(
              base.kind,
              response.status,
              code ?? base.code,
              retryAfter,
              fieldErrors,
              details,
              traceId,
            );
          }
        } catch (error) {
          if (error instanceof ApiError) throw error;
        }
        const failure = fromStatus(response.status);
        throw new ApiError(
          failure.kind,
          failure.status,
          failure.code,
          retryAfter,
        );
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new ApiError("contract");
      }
      return validateResponse(operation, input, body);
    } catch (error) {
      throw authClientError(timedOut ? new ApiError("timeout") : normalizeError(error), operation);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }
}
