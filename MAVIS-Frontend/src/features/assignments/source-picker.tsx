"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useApi, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { githubImportRequest } from "@/lib/mainflow-api";
import { ApiError } from "@/lib/errors/api-error";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/shared/forms";
import { StatusLabel } from "@/components/shared/data";
import { Check, Github, LibraryBig, Upload } from "lucide-react";
import type { Assignment } from "./requirements";

export type CuratedSampleRepo = {
  id: string;
  name: string;
  stack: string;
  url: string;
  summaryEn: string;
  summaryVi: string;
};

export const CURATED_SAMPLE_REPOS: readonly CuratedSampleRepo[] = [
  {
    id: "moc-huong-shop",
    name: "Moc-Huong-Shop",
    stack: "Java 21 · Spring Boot 3",
    url: "https://github.com/MAVIS-Platform/Moc-Huong-Shop",
    summaryEn:
      "E-commerce microservices system with API Gateway, Identity, Catalog, Order, Notification, and Service Discovery.",
    summaryVi:
      "Hệ thống thương mại điện tử microservices gồm API Gateway, Identity, Catalog, Order, Notification và Service Discovery.",
  },
  {
    id: "mavis-commerce-seed",
    name: "mavis-commerce-seed",
    stack: "Java 21 · Spring Boot 3",
    url: "https://github.com/MAVIS-Platform/mavis-commerce-seed",
    summaryEn: "Reference microservices architecture with clean DDD boundaries and Outbox events.",
    summaryVi: "Kho mã nguồn chuẩn Java DDD tách service & Outbox event.",
  },
  {
    id: "fruit-shop-dotnet",
    name: "fruit-shop-dotnet-microservices",
    stack: ".NET 8 · C# Microservices",
    url: "https://github.com/MAVIS-Platform/fruit-shop-dotnet-microservices",
    summaryEn: "C#/.NET distributed services with YARP Gateway and OpenTelemetry instrumentation.",
    summaryVi: "Hệ thống C#/.NET phân tán với YARP Gateway và OpenTelemetry.",
  },
  {
    id: "mavis-studio-live-demo",
    name: "mavis-studio-live-demo",
    stack: "Java · Docker Studio Live",
    url: "https://github.com/MAVIS-Platform/mavis-studio-live-demo",
    summaryEn: "Ready-to-run Studio Live sandbox for fault injection and scaling experiments.",
    summaryVi: "Repo chuẩn Studio Live để thực hành giả lập sự cố và scale container.",
  },
  {
    id: "mavis-studio-live-seed",
    name: "mavis-studio-live-seed",
    stack: "Java · Docker Studio Live",
    url: "https://github.com/MAVIS-Platform/mavis-studio-live-seed",
    summaryEn: "Minimal Studio Live starter topology for custom course labs.",
    summaryVi: "Khung khởi tạo Studio Live gọn nhẹ cho giảng viên tự thiết kế Lab.",
  },
  {
    id: "mavis-hypermesh-enterprise",
    name: "mavis-hypermesh-enterprise",
    stack: "Java 21 · Docker Studio Live",
    url: "https://github.com/MAVIS-Platform/mavis-hypermesh-enterprise",
    summaryEn: "Enterprise 10-service e-commerce mesh with Fraud, Pricing, Outbox, and Saga.",
    summaryVi: "Hệ thống microservices doanh nghiệp 10 dịch vụ với Fraud, Pricing, Outbox và Saga.",
  },
  {
    id: "mavis-omnishop-studio",
    name: "mavis-omnishop-studio",
    stack: "Java + .NET 8 · Polyglot Studio Live",
    url: "https://github.com/MAVIS-Platform/mavis-omnishop-studio",
    summaryEn:
      "Polyglot Java & .NET Studio Live architecture with Kafka and multi-container fault injection.",
    summaryVi:
      "Hệ thống đa ngôn ngữ Java & .NET Studio Live chạy Kafka và thực nghiệm lỗi đa container.",
  },
  {
    id: "eshop-bookstore-dotnet-microservices",
    name: "eshop-bookstore-dotnet-microservices",
    stack: ".NET 8 · C# Microservices",
    url: "https://github.com/MAVIS-Platform/eshop-bookstore-dotnet-microservices",
    summaryEn:
      "Cloud Bookstore .NET 8 microservices with YARP Gateway, EF Core, Redis, RabbitMQ, and OTel.",
    summaryVi:
      "Hệ thống nhà sách .NET 8 microservices với YARP Gateway, EF Core, Redis, RabbitMQ và OpenTelemetry.",
  },
];

type AssignmentSourcePickerProps = {
  workspaceId: string;
  title: string;
  initial?:
    | (Pick<NonNullable<Assignment["referenceSource"]>, "projectId" | "modelId" | "snapshotId"> &
        Partial<NonNullable<Assignment["referenceSource"]>>)
    | null
    | undefined;
  initialRepositoryUrl?: string | undefined;
  onChange: (modelId: string, pending: boolean) => void;
  onVersionChange?: (
    version: { modelId: string; projectId: string; snapshotId: string },
    pending: boolean,
  ) => void;
  onAnalysisComplete?: (version: {
    modelId: string;
    projectId: string;
    snapshotId: string;
  }) => void;
  onAnalysisStarted?: (analysis: { projectId: string; snapshotId: string; jobId: string }) => void;
  usageContext?: "lab" | "repository";
  variant?: "full" | "library";
  initialMode?: "existing" | "github" | "zip";
  hideExistingMode?: boolean;
  showImportModeTabs?: boolean;
  onLibraryConfirm?: (version: { modelId: string; projectId: string; snapshotId: string }) => void;
  onLibraryCancel?: () => void;
};

function FullAssignmentSourcePicker({
  workspaceId,
  title,
  initial,
  initialRepositoryUrl,
  onChange,
  onVersionChange,
  onAnalysisComplete,
  onAnalysisStarted,
  usageContext = "lab",
  initialMode = "existing",
  hideExistingMode = false,
  showImportModeTabs = false,
}: AssignmentSourcePickerProps) {
  const api = useApi(),
    cache = useQueryClient();
  const { t, locale } = useLocale();
  const [mode, setMode] = useState(initialRepositoryUrl ? "github" : initialMode),
    [repository, setRepository] = useState(initialRepositoryUrl ?? "");
  const [lookup, setLookup] = useState(initialRepositoryUrl?.trim() ?? ""),
    [branch, setBranch] = useState(""),
    [commit, setCommit] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [projectId, setProjectId] = useState(initial?.projectId ?? "");
  const [otherProjectId, setOtherProjectId] = useState("");
  const [modelId, setModelId] = useState(initial?.modelId ?? "");
  const [snapshotId, setSnapshotId] = useState(initial?.snapshotId ?? "");
  const [jobId, setJobId] = useState("");
  const [message, setMessage] = useState("");
  const lock = useRef(false),
    createdProject = useRef("");
  const onChangeRef = useRef(onChange);
  const onVersionChangeRef = useRef(onVersionChange);
  const onAnalysisCompleteRef = useRef(onAnalysisComplete);
  const onAnalysisStartedRef = useRef(onAnalysisStarted);
  onChangeRef.current = onChange;
  onVersionChangeRef.current = onVersionChange;
  onAnalysisCompleteRef.current = onAnalysisComplete;
  onAnalysisStartedRef.current = onAnalysisStarted;
  const lastEmittedRef = useRef("");
  const completedAnalysisRef = useRef("");
  const projects = useApiQuery("workspaceProjects", { workspaceId });
  const allProjects = useApiQuery("projects", {});
  const versions = useApiQuery("modelVersions", { projectId }, { enabled: !!projectId });
  const otherVersions = useApiQuery(
    "modelVersions",
    { projectId: otherProjectId },
    { enabled: !!otherProjectId },
  );
  const snapshots = useApiQuery("snapshots", { projectId }, { enabled: !!projectId });
  useEffect(() => {
    if (!initialRepositoryUrl) return;
    setMode("github");
    setRepository(initialRepositoryUrl);
    setLookup(initialRepositoryUrl.trim());
    setBranch("");
    setCommit("");
    setModelId("");
    setJobId("");
  }, [initialRepositoryUrl]);
  useEffect(() => {
    const timer = setTimeout(() => setLookup(repository.trim()), 500);
    return () => clearTimeout(timer);
  }, [repository]);
  const validGithubUrl = (() => {
    if (!lookup) return false;
    try {
      githubImportRequest("", lookup, "main", "");
      return true;
    } catch {
      return false;
    }
  })();
  const commitInvalid =
    mode === "github" && Boolean(commit.trim()) && !/^[a-f0-9]{40}$/i.test(commit.trim());
  const branches = useApiQuery(
    "githubBranches",
    { repositoryUrl: lookup },
    { enabled: mode === "github" && validGithubUrl },
  );
  const selectedBranch = branches.data?.branches.includes(branch)
    ? branch
    : (branches.data?.defaultBranch ?? "");
  const job = useApiQuery("analysisJob", { jobId }, { enabled: !!jobId, poll: true });
  const running =
    !!jobId &&
    (!job.data || ["queued", "processing", "running"].includes(job.data.status)) &&
    !job.error;
  const prepare = useMutation({
    mutationFn: async () => {
      if (!title.trim()) {
        throw new ApiError("validation", 400, "IMPORT_TITLE_REQUIRED");
      }
      if (
        mode === "zip" &&
        (!file || !/\.zip$/i.test(file.name) || !file.size || file.size > 100 * 1024 * 1024)
      ) {
        throw new ApiError("validation", 400, "IMPORT_ZIP_INVALID");
      }
      if (
        mode === "github" &&
        (!selectedBranch || lookup !== repository.trim() || !branches.isSuccess)
      ) {
        throw new ApiError("validation", 400, "IMPORT_GITHUB_BRANCH_REQUIRED");
      }
      if (mode === "github" && commit && !/^[a-f0-9]{40}$/i.test(commit.trim())) {
        throw new ApiError("validation", 400, "GITHUB_COMMIT");
      }
      setSnapshotId("");
      setModelId("");
      setJobId("");
      setMessage("");
      let target = projectId || createdProject.current;
      if (!target) {
        const project = await api.execute("createReferenceProject", {
          workspaceId,
          name: `${title.trim().slice(0, 220)} · reference`,
        });
        createdProject.current = project.id;
        target = project.id;
        void cache.invalidateQueries({ queryKey: ["api", "workspaceProjects"] });
      }
      setProjectId(target);
      const snapshot =
        mode === "zip"
          ? await api.execute("importSource", {
              projectId: target,
              name: file!.name.slice(0, 100),
              fileName: file!.name,
              size: file!.size,
              archive: file!,
            })
          : await api.execute("importGithub", {
              projectId: target,
              repositoryUrl: repository.trim(),
              branchName: selectedBranch,
              commitSha: commit.trim() || undefined,
            });
      setSnapshotId(snapshot.id);
      setModelId("");
      void cache.invalidateQueries({ queryKey: ["api", "workspaceProjects"] });
      const next = await api.execute("startAnalysis", {
        projectId: target,
        snapshotId: snapshot.id,
        idempotencyKey: crypto.randomUUID(),
      });
      setJobId(next.id);
      onAnalysisStartedRef.current?.({
        projectId: target,
        snapshotId: snapshot.id,
        jobId: next.id,
      });
    },
  });
  const retry = useMutation({
    mutationFn: async (overrideSnapshotId?: string) => {
      const targetSnapshot = overrideSnapshotId || snapshotId;
      if (!targetSnapshot) {
        throw new ApiError("validation", 400, "IMPORT_SNAPSHOT_REQUIRED");
      }
      setSnapshotId(targetSnapshot);
      const next = await api.execute("startAnalysis", {
        projectId,
        snapshotId: targetSnapshot,
        idempotencyKey: crypto.randomUUID(),
      });
      setJobId(next.id);
    },
  });
  useEffect(() => {
    if (
      !job.data?.modelId ||
      job.data.snapshotId !== snapshotId ||
      job.data.projectId !== projectId
    )
      return;
    setModelId(job.data.modelId);
    if (completedAnalysisRef.current !== job.data.modelId) {
      completedAnalysisRef.current = job.data.modelId;
      void cache.invalidateQueries({ queryKey: ["api", "workspaceProjects"] });
      onAnalysisCompleteRef.current?.({
        modelId: job.data.modelId,
        projectId,
        snapshotId,
      });
    }
    setMessage(
      job.data.status === "partial"
        ? usageContext === "repository"
          ? t(
              "Analysis completed with limitations. Review the generated version before continuing.",
              "Phân tích hoàn tất nhưng có cảnh báo. Hãy kiểm tra phiên bản được tạo trước khi tiếp tục.",
            )
          : t(
              "Analysis completed with limitations. Review this version before saving it to the Lab.",
              "Phân tích hoàn tất nhưng có cảnh báo. Hãy kiểm tra trước khi lưu vào Lab.",
            )
        : usageContext === "repository"
          ? t(
              "Source analyzed. This repository version is ready to use.",
              "Đã phân tích mã nguồn. Phiên bản repository này đã sẵn sàng sử dụng.",
            )
          : t(
              "Source analyzed. Click 'Save source to Lab' below to pin this version.",
              "Đã phân tích xong. Bấm 'Lưu nguồn vào Lab' bên dưới để ghim phiên bản này.",
            ),
    );
    void cache.invalidateQueries({ queryKey: ["api", "modelVersions"] });
    void cache.invalidateQueries({ queryKey: ["api", "snapshots"] });
  }, [
    job.data?.modelId,
    job.data?.status,
    job.data?.snapshotId,
    job.data?.projectId,
    snapshotId,
    projectId,
    cache,
    t,
    usageContext,
  ]);
  const busy = prepare.isPending || retry.isPending || running;
  const pending = (mode !== "existing" || !!projectId) && !modelId;
  useEffect(() => {
    const busyOrPending = busy || pending;
    const key = `${modelId}|${projectId}|${snapshotId}|${busyOrPending}`;
    if (key === lastEmittedRef.current) return;
    lastEmittedRef.current = key;
    onChangeRef.current(modelId, busyOrPending);
    onVersionChangeRef.current?.({ modelId, projectId, snapshotId }, busyOrPending);
  }, [modelId, busy, pending, projectId, snapshotId]);
  const imported = snapshots.data?.find((s) => s.id === snapshotId);
  function changeMode(next: "existing" | "github" | "zip") {
    setMode(next);
    createdProject.current = "";
    setProjectId(next === "existing" ? (initial?.projectId ?? "") : "");
    setOtherProjectId("");
    setModelId(next === "existing" ? (initial?.modelId ?? "") : "");
    setSnapshotId(next === "existing" ? (initial?.snapshotId ?? "") : "");
    setJobId("");
    setMessage("");
    prepare.reset();
    retry.reset();
  }
  const normalizeRepoKey = (url: string) =>
    url
      .trim()
      .replace(/\.git$/i, "")
      .replace(/\/+$/, "")
      .toLowerCase();
  const parseGithubSlug = (url?: string | null) => {
    const cleaned = (url ?? "")
      .trim()
      .replace(/\.git$/i, "")
      .replace(/\/+$/, "");
    const match = cleaned.match(/github\.com\/([^/\s]+)\/([^/\s]+)/i);
    return match ? { owner: match[1]!, repo: match[2]! } : null;
  };
  const isGenericProjectName = (name: string) =>
    /^(course repository|repository khóa học)(\s*·\s*reference)?$/i.test(name.trim());
  const formatClassProjectLabel = (p: { name: string; repository?: string | null }) => {
    const slug = parseGithubSlug(p.repository);
    if (!slug) return p.name;
    return isGenericProjectName(p.name) ? slug.repo : `${slug.repo} · ${p.name}`;
  };

  const otherWorkspaceProjects = (() => {
    const seen = new Set<string>();
    const unique: typeof allProjects.data = [];
    for (const p of allProjects.data ?? []) {
      if (
        p.workspaceId === workspaceId ||
        !(p.projectType === "TEACHER_REFERENCE" || p.isReferenceTemplate) ||
        !/^https?:\/\/github\.com\//i.test(p.repository ?? "")
      ) {
        continue;
      }
      const key = normalizeRepoKey(p.repository);
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(p);
    }
    return unique;
  })();
  const otherRepoNameCounts = new Map<string, number>();
  for (const p of otherWorkspaceProjects) {
    const slug = parseGithubSlug(p.repository);
    if (!slug) continue;
    const key = slug.repo.toLowerCase();
    otherRepoNameCounts.set(key, (otherRepoNameCounts.get(key) ?? 0) + 1);
  }
  const formatOtherRepoLabel = (p: { name: string; repository: string }) => {
    const slug = parseGithubSlug(p.repository);
    if (!slug) return p.name;
    return (otherRepoNameCounts.get(slug.repo.toLowerCase()) ?? 0) > 1
      ? `${slug.owner}/${slug.repo}`
      : slug.repo;
  };
  const selectedOtherProject = otherWorkspaceProjects.find((p) => p.id === otherProjectId);
  const sortedVersions = [...(versions.data ?? [])].sort((a, b) => b.revision - a.revision);

  const libraryProjects = (projects.data ?? []).filter(
    (project) => project.projectType === "TEACHER_REFERENCE" || project.isReferenceTemplate,
  );
  const selectedLibraryProject = libraryProjects.find((project) => project.id === projectId);

  function refreshSelectedRepository() {
    if (!selectedLibraryProject?.repository) return;
    const repositoryUrl = selectedLibraryProject.repository.trim();
    setMode("github");
    setRepository(repositoryUrl);
    setLookup(repositoryUrl);
    setBranch(selectedLibraryProject.defaultBranch ?? "");
    setCommit("");
    setModelId("");
    setSnapshotId("");
    setJobId("");
    setMessage("");
    prepare.reset();
    retry.reset();
  }

  return (
    <fieldset className="space-y-5 rounded-2xl border bg-card p-5 shadow-sm" disabled={busy}>
      {!hideExistingMode ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-primary">
              <LibraryBig className="size-3.5" aria-hidden="true" />
              {t("Repository Library", "Thư viện Repository")}
            </p>
            <p className="text-sm text-muted-foreground">
              {t(
                "Choose an analyzed snapshot, or import a repository for this class.",
                "Chọn một bản chụp đã phân tích, hoặc nhập repository cho lớp học này.",
              )}
            </p>
          </div>
          <span className="rounded-full border bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
            {libraryProjects.length} {t("repository", "repository")}
          </span>
        </div>
      ) : null}

      {!hideExistingMode || showImportModeTabs ? (
        <div className={`grid gap-2 ${showImportModeTabs ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
          {(
            [
              ...(!hideExistingMode
                ? [["existing", t("Library", "Thư viện"), LibraryBig] as const]
                : []),
              ["github", t("Import GitHub", "Nhập GitHub"), Github],
              ["zip", t("Upload ZIP", "Tải file ZIP"), Upload],
            ] as const
          ).map(([id, label, Icon]) => (
            <Button
              type="button"
              key={id}
              size="default"
              variant={mode === id ? "default" : "outline"}
              aria-pressed={mode === id}
              className="justify-start"
              onClick={() => changeMode(id)}
            >
              <Icon className="mr-2 size-4" aria-hidden="true" />
              {label}
            </Button>
          ))}
        </div>
      ) : null}
      {mode === "existing" ? (
        <>
          <div className="space-y-2">
            <p className="text-sm font-medium">
              {t("Available in this class", "Có sẵn trong lớp này")}
            </p>
            {projects.isFetching ? (
              <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
                {t("Loading repository library…", "Đang tải thư viện repository…")}
              </p>
            ) : libraryProjects.length === 0 ? (
              <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
                {t(
                  "No repository has been imported yet. Use Import GitHub or Upload ZIP to add the first one.",
                  "Chưa có repository nào được nhập. Hãy dùng Nhập GitHub hoặc Tải file ZIP để thêm repository đầu tiên.",
                )}
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {libraryProjects.map((project) => {
                  const selected = project.id === projectId;
                  return (
                    <button
                      key={project.id}
                      type="button"
                      className={`rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        selected
                          ? "border-primary bg-primary/5 shadow-sm"
                          : "bg-background hover:border-primary/50 hover:bg-muted/40"
                      }`}
                      aria-pressed={selected}
                      onClick={() => {
                        setProjectId(project.id);
                        setOtherProjectId("");
                        setModelId("");
                        setSnapshotId("");
                      }}
                    >
                      <span className="flex items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold">
                            {formatClassProjectLabel(project)}
                          </span>
                          <span className="mt-1 block truncate text-xs text-muted-foreground">
                            {project.repository || t("Imported source", "Nguồn đã nhập")}
                          </span>
                        </span>
                        {selected && <Check className="mt-0.5 size-4 shrink-0 text-primary" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {selectedLibraryProject?.repository && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed bg-muted/30 p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {t("Need a newer source snapshot?", "Cần bản chụp mã nguồn mới hơn?")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {t(
                    "Refresh creates a new revision. Content already using an older revision stays unchanged.",
                    "Làm mới sẽ tạo revision mới. Nội dung đang dùng revision cũ vẫn không thay đổi.",
                  )}
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={refreshSelectedRepository}>
                <Github className="mr-1.5 size-3.5" aria-hidden="true" />
                {t("Refresh latest", "Làm mới bản mới nhất")}
              </Button>
            </div>
          )}
          {otherWorkspaceProjects.length > 0 && (
            <div className="space-y-2.5 rounded-lg border border-dashed bg-background/60 p-3">
              <p className="text-sm font-medium">
                {t("Reuse from your other classes", "Dùng lại từ lớp học khác")}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {otherWorkspaceProjects.map((p) => (
                  <Button
                    key={p.id}
                    type="button"
                    size="sm"
                    variant={otherProjectId === p.id ? "default" : "outline"}
                    className="h-7 px-2.5 text-xs"
                    title={p.repository}
                    onClick={() => {
                      setOtherProjectId(otherProjectId === p.id ? "" : p.id);
                      if (otherProjectId !== p.id) {
                        setProjectId("");
                        setModelId("");
                        setSnapshotId("");
                      }
                    }}
                  >
                    {formatOtherRepoLabel(p)}
                  </Button>
                ))}
              </div>
              {selectedOtherProject && (
                <div className="space-y-2 pt-1 text-xs">
                  <span className="block truncate font-mono text-muted-foreground">
                    {selectedOtherProject.repository}
                  </span>
                  {otherVersions.isFetching ? (
                    <span className="block text-muted-foreground">
                      {t("Loading analyzed revisions…", "Đang tải các revision đã phân tích…")}
                    </span>
                  ) : otherVersions.data?.length ? (
                    <div className="space-y-2">
                      <p className="text-sm font-medium">
                        {t("Choose a revision to use directly", "Chọn revision để dùng trực tiếp")}
                      </p>
                      {[...otherVersions.data]
                        .sort((a, b) => b.revision - a.revision)
                        .map((version, index) => {
                          const selected =
                            projectId === selectedOtherProject.id && modelId === version.id;
                          return (
                            <button
                              key={version.id}
                              type="button"
                              className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                selected
                                  ? "border-primary bg-primary/5 shadow-sm"
                                  : "bg-background hover:border-primary/50 hover:bg-muted/40"
                              }`}
                              aria-pressed={selected}
                              onClick={() => {
                                setProjectId(selectedOtherProject.id);
                                setModelId(version.id);
                                setSnapshotId(version.snapshotId);
                              }}
                            >
                              <span>
                                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                                  {version.label}
                                  {index === 0 && (
                                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                                      {t("Latest", "Mới nhất")}
                                    </span>
                                  )}
                                </span>
                                <span className="mt-1 block text-xs text-muted-foreground">
                                  {version.snapshotId.slice(0, 8)}
                                </span>
                              </span>
                              {selected && <Check className="size-4 shrink-0 text-primary" />}
                            </button>
                          );
                        })}
                    </div>
                  ) : (
                    <span className="block text-muted-foreground">
                      {t("No analyzed revision is available.", "Chưa có revision đã phân tích.")}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
          {projectId &&
            !otherProjectId &&
            (sortedVersions.length > 0 ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("Choose a revision", "Chọn revision")}</p>
                <div className="space-y-2">
                  {sortedVersions.map((version, index) => {
                    const selected = modelId === version.id;
                    const snapshot = snapshots.data?.find((item) => item.id === version.snapshotId);
                    return (
                      <button
                        key={version.id}
                        type="button"
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          selected
                            ? "border-primary bg-primary/5 shadow-sm"
                            : "bg-background hover:border-primary/50 hover:bg-muted/40"
                        }`}
                        aria-pressed={selected}
                        onClick={() => {
                          setModelId(version.id);
                          setSnapshotId(version.snapshotId);
                        }}
                      >
                        <span>
                          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                            {version.label}
                            {index === 0 && (
                              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                                {t("Latest", "Mới nhất")}
                              </span>
                            )}
                          </span>
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {snapshot?.name ?? version.snapshotId.slice(0, 8)} ·{" "}
                            {version.snapshotId.slice(0, 8)}
                          </span>
                        </span>
                        {selected && <Check className="size-4 shrink-0 text-primary" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : versions.isFetching || snapshots.isFetching ? (
              <p className="text-xs text-muted-foreground">
                {t("Loading analyzed revisions…", "Đang tải các phiên bản đã phân tích…")}
              </p>
            ) : (snapshots.data?.length ?? 0) > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-background/60 p-3 text-xs">
                <span className="text-muted-foreground">
                  {t(
                    `This project has ${snapshots.data!.length} source snapshot(s) but no analyzed revision yet.`,
                    `Dự án này có ${snapshots.data!.length} bản chụp mã nguồn nhưng chưa có bản phân tích nào.`,
                  )}
                </span>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    const latestSnap = snapshots.data![0]!;
                    retry.mutate(latestSnap.id);
                  }}
                >
                  {t("Analyze latest snapshot", "Phân tích bản chụp mới nhất")}
                </Button>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed bg-background/60 p-3 text-xs text-muted-foreground">
                {t(
                  "This project has no source code or analyzed revisions yet. Switch to GitHub repository or Upload ZIP above, or skip this step for a Theory-only Lab.",
                  "Dự án này chưa có mã nguồn hoặc bản phân tích. Hãy chuyển sang tab Repo GitHub / Tải file ZIP, hoặc bỏ qua nếu là Lab thuần lý thuyết.",
                )}
              </div>
            ))}
        </>
      ) : (
        <>
          {mode === "github" ? (
            <>
              <label className="block space-y-1 text-sm">
                <span>{t("GitHub repository URL", "Đường dẫn GitHub repository")}</span>
                <Input
                  aria-label={t("GitHub repository URL", "Đường dẫn GitHub repository")}
                  value={repository}
                  onChange={(e) => {
                    setRepository(e.target.value);
                    setModelId("");
                    setJobId("");
                  }}
                />
              </label>
              <SelectField
                label={t("Branch", "Nhánh (Branch)")}
                value={selectedBranch}
                onChange={(value) => {
                  setBranch(value);
                  setModelId("");
                  setJobId("");
                }}
                options={[
                  {
                    value: "",
                    label: branches.isFetching
                      ? t("Loading branches…", "Đang tải danh sách nhánh…")
                      : t("Select repository branch", "Chọn nhánh repository"),
                  },
                  ...(branches.data?.branches ?? []).map((value) => ({ value, label: value })),
                ]}
              />
              <label className="block space-y-1 text-sm">
                <span>Commit SHA</span>
                <Input
                  value={commit}
                  aria-label="Commit SHA"
                  aria-invalid={commitInvalid}
                  onChange={(e) => {
                    setCommit(e.target.value);
                    setModelId("");
                    setJobId("");
                  }}
                />
                {commitInvalid && (
                  <p role="alert" className="text-xs text-destructive">
                    {t(
                      "Commit SHA must be a full 40-character hexadecimal string.",
                      "Mã Commit SHA phải gồm đúng 40 ký tự thập lục phân (0–9, a–f).",
                    )}
                  </p>
                )}
              </label>
            </>
          ) : (
            <label className="block space-y-2 text-sm">
              <span className="font-medium">
                {t("Project ZIP (up to 100 MB)", "File nén ZIP dự án (tối đa 100 MB)")}
              </span>
              <Input
                aria-label={t("Project ZIP", "File ZIP dự án")}
                type="file"
                accept=".zip"
                className="h-12 cursor-pointer border-2 border-amber-400 bg-amber-50 text-slate-700 shadow-sm file:mr-3 file:h-full file:border-0 file:border-r file:border-amber-300 file:bg-amber-100 file:px-4 file:font-semibold file:text-amber-900 hover:border-amber-500 hover:bg-amber-100/70"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setModelId("");
                  setJobId("");
                }}
              />
              <span
                className={`block rounded-md px-3 py-2 text-xs font-medium ${
                  file ? "bg-emerald-50 text-emerald-700" : "bg-amber-100 text-amber-900"
                }`}
              >
                {file
                  ? t(`Selected file: ${file.name}`, `Đã chọn file: ${file.name}`)
                  : t("No ZIP file selected yet", "Chưa chọn file ZIP")}
              </span>
            </label>
          )}
          <Button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (lock.current) return;
              lock.current = true;
              try {
                await prepare.mutateAsync();
              } catch {
                // Mutation errors are rendered below by the picker.
              } finally {
                lock.current = false;
              }
            }}
          >
            {busy
              ? t("Importing & analyzing…", "Đang nhập & phân tích…")
              : t("Import & analyze source", "Nhập & phân tích mã nguồn")}
          </Button>
        </>
      )}
      {running && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(
            "Analyzing reference source… You can continue editing other steps while this runs.",
            "Đang phân tích mã nguồn tham chiếu… Bạn vẫn có thể chuẩn bị các bước khác.",
          )}
        </p>
      )}
      {job.data && ["failed", "cancelled", "timed-out"].includes(job.data.status) && (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>
            {t("Analysis status:", "Trạng thái phân tích:")}{" "}
            <StatusLabel status={job.data.status} />
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => retry.mutate(undefined)}>
            {t("Retry analysis", "Thử phân tích lại")}
          </Button>
        </p>
      )}
      {snapshotId && !jobId && prepare.error && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            prepare.reset();
            retry.mutate(undefined);
          }}
        >
          {t("Retry analysis of imported source", "Thử phân tích lại mã nguồn vừa nhập")}
        </Button>
      )}
      {job.error && (
        <Button type="button" size="sm" variant="outline" onClick={() => void job.refetch()}>
          {t("Reconnect to analysis", "Kết nối lại tiến trình phân tích")}
        </Button>
      )}
      {modelId && (
        <p
          role="status"
          className="break-all rounded-lg border bg-background px-3 py-2 text-xs text-foreground"
        >
          {t("Selected source:", "Nguồn đang chọn:")}{" "}
          <strong>
            {imported?.name ?? initial?.projectName ?? t("Selected reference", "Dự án tham chiếu")}
          </strong>{" "}
          ·{" "}
          {modelId === initial?.modelId
            ? `Revision ${initial.revision}`
            : (versions.data?.find((m) => m.id === modelId)?.label ?? t("ready", "sẵn sàng"))}
          {message ? (
            <>
              <br />
              <span className="text-muted-foreground">{message}</span>
            </>
          ) : null}
        </p>
      )}
      {[
        prepare.error,
        retry.error,
        mode === "github" ? branches.error : null,
        projects.error,
        versions.error,
        job.error,
      ]
        .filter(Boolean)
        .map((error, index) => (
          <p role="alert" key={index} className="text-sm text-destructive">
            {getLocalizedErrorMessage(error, locale)}
          </p>
        ))}
    </fieldset>
  );
}

function RepositoryLibraryPicker({
  workspaceId,
  initial,
  onLibraryConfirm,
  onLibraryCancel,
}: AssignmentSourcePickerProps) {
  const { t } = useLocale();
  const projects = useApiQuery("workspaceProjects", { workspaceId });
  const allProjects = useApiQuery("projects", {});
  const [tab, setTab] = useState<"current" | "other">("current");
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedProjectId, setSelectedProjectId] = useState(initial?.projectId ?? "");
  const [selectedVersionId, setSelectedVersionId] = useState(initial?.modelId ?? "");
  const selectedVersions = useApiQuery(
    "modelVersions",
    { projectId: selectedProjectId },
    { enabled: Boolean(selectedProjectId) },
  );

  const currentProjects = useMemo(
    () =>
      (projects.data ?? []).filter(
        (project) => project.projectType === "TEACHER_REFERENCE" || project.isReferenceTemplate,
      ),
    [projects.data],
  );
  const otherProjects = useMemo(
    () =>
      (allProjects.data ?? []).filter(
        (project) =>
          project.workspaceId !== workspaceId &&
          (project.projectType === "TEACHER_REFERENCE" || project.isReferenceTemplate) &&
          /^https?:\/\/github\.com\//i.test(project.repository ?? ""),
      ),
    [allProjects.data, workspaceId],
  );
  const visibleProjects = tab === "current" ? currentProjects : otherProjects;
  const filteredProjects = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return visibleProjects;
    return visibleProjects.filter((project) =>
      [project.name, project.repository].some((value) => value?.toLowerCase().includes(needle)),
    );
  }, [search, visibleProjects]);
  const pageSize = 5;
  const pageCount = Math.max(1, Math.ceil(filteredProjects.length / pageSize));
  const pagedProjects = useMemo(
    () => filteredProjects.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [currentPage, filteredProjects],
  );
  useEffect(() => {
    setCurrentPage((page) => Math.min(page, pageCount));
  }, [pageCount]);
  const selectedProject = visibleProjects.find((project) => project.id === selectedProjectId);
  const orderedVersions = useMemo(
    () => [...(selectedVersions.data ?? [])].sort((a, b) => b.revision - a.revision),
    [selectedVersions.data],
  );
  const selectedVersion = orderedVersions.find((version) => version.id === selectedVersionId);

  useEffect(() => {
    if (!selectedProjectId || selectedVersionId || !orderedVersions.length) return;
    setSelectedVersionId(orderedVersions[0]!.id);
  }, [orderedVersions, selectedProjectId, selectedVersionId]);

  const formatRepository = (project: (typeof visibleProjects)[number]) => {
    const repository = project.repository ?? "";
    const match = repository.match(/github\.com\/([^/\s]+)\/([^/\s]+)/i);
    return match ? `${match[1] ?? ""}/${(match[2] ?? "").replace(/\.git$/i, "")}` : repository;
  };
  const formatDate = (value?: string | null) =>
    value
      ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value))
      : "—";
  const statusLabel = (project: (typeof visibleProjects)[number]) =>
    project.status === "ready" ? t("Ready", "Sẵn sàng") : project.status;
  const canConfirm = Boolean(selectedProject && selectedVersion);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="space-y-3">
        <Input
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setCurrentPage(1);
          }}
          placeholder="Search repositories..."
          aria-label="Search repositories..."
        />
        <div className="flex gap-1 border-b" role="tablist" aria-label="Repository scope">
          {(["current", "other"] as const).map((value) => {
            const count = value === "current" ? currentProjects.length : otherProjects.length;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                className={`border-b-2 px-3 py-2 text-sm font-medium ${tab === value ? "border-primary text-primary" : "border-transparent text-muted-foreground"}`}
                onClick={() => {
                  setTab(value);
                  setSearch("");
                  setCurrentPage(1);
                  setSelectedProjectId("");
                  setSelectedVersionId("");
                }}
              >
                {value === "current" ? "This Class" : "Other Classes"} ({count})
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(7rem,10rem)_auto] gap-3 border-b bg-muted/40 px-4 py-2 text-xs font-semibold text-muted-foreground">
          <span>Repository</span>
          <span>Last Analyzed</span>
          <span>Status</span>
        </div>
        {projects.isFetching || allProjects.isFetching ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Loading repositories...</p>
        ) : projects.isError || allProjects.isError ? (
          <div className="space-y-3 p-6 text-center">
            <p className="text-sm text-destructive">Unable to load repositories.</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void projects.refetch();
                void allProjects.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        ) : filteredProjects.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {search ? "No repositories match your search." : "No repositories available."}
          </p>
        ) : (
          pagedProjects.map((project) => {
            const selected = project.id === selectedProjectId;
            return (
              <label
                key={project.id}
                className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_minmax(7rem,10rem)_auto] items-center gap-3 border-b px-4 py-3 text-sm last:border-b-0 ${selected ? "bg-primary/5" : "hover:bg-muted/30"}`}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <input
                    type="radio"
                    name="repository-library-selection"
                    checked={selected}
                    onChange={() => {
                      setSelectedProjectId(project.id);
                      setSelectedVersionId(
                        initial?.projectId === project.id ? (initial.modelId ?? "") : "",
                      );
                    }}
                    className="size-4 accent-primary"
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{formatRepository(project)}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {tab === "other"
                        ? `${project.name} · ${project.workspaceId ?? "Other Class"}`
                        : project.name}
                    </span>
                  </span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatDate(project.updatedAt)}
                </span>
                <span className="text-xs font-medium capitalize text-muted-foreground">
                  {statusLabel(project)}
                </span>
              </label>
            );
          })
        )}
      </div>

      {filteredProjects.length > pageSize ? (
        <div className="flex shrink-0 items-center justify-between gap-3 text-sm">
          <span className="text-xs text-muted-foreground">
            Page {currentPage} of {pageCount}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
            >
              Previous
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={currentPage === pageCount}
              onClick={() => setCurrentPage((page) => Math.min(pageCount, page + 1))}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}

      {selectedProject && orderedVersions.length > 1 ? (
        <SelectField
          label="Version"
          value={selectedVersionId}
          onChange={setSelectedVersionId}
          options={orderedVersions.map((version) => ({ value: version.id, label: version.label }))}
        />
      ) : null}

      <div className="flex shrink-0 items-center justify-end gap-2 border-t pt-4">
        <Button type="button" variant="outline" onClick={onLibraryCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={!canConfirm}
          onClick={() => {
            if (!selectedProject || !selectedVersion) return;
            onLibraryConfirm?.({
              modelId: selectedVersion.id,
              projectId: selectedProject.id,
              snapshotId: selectedVersion.snapshotId,
            });
          }}
        >
          Select Repository
        </Button>
      </div>
    </div>
  );
}

export function AssignmentSourcePicker(props: AssignmentSourcePickerProps) {
  if (props.variant === "library") return <RepositoryLibraryPicker {...props} />;
  return <FullAssignmentSourcePicker {...props} />;
}

export function AssignmentSourceDetails({
  source,
  assignmentId,
}: {
  source: Assignment["referenceSource"];
  assignmentId: string;
}) {
  const { t } = useLocale();
  if (!source) return null;
  return (
    <section className="space-y-2 rounded-xl border bg-muted/20 p-4">
      <h3 className="text-sm font-semibold">
        {t("Pinned reference source", "Nguồn tham chiếu đang ghim")} · {source.projectName}
      </h3>
      <dl className="grid gap-2 break-all text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t("Source", "Nguồn")}</dt>
          <dd>
            {source.sourceType === "GITHUB_COMMIT"
              ? "GitHub"
              : source.sourceType === "ZIP_UPLOAD"
                ? "ZIP"
                : source.sourceType}{" "}
            {source.repositoryUrl}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("Branch / commit", "Nhánh / commit")}</dt>
          <dd>
            {source.branch ??
              (source.sourceType === "GITHUB_COMMIT" || source.repositoryUrl
                ? "GitHub"
                : t("ZIP archive", "Tệp nén ZIP"))}{" "}
            · {source.commitSha ?? source.artifactHash}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("Pinned analysis", "Bản phân tích đã ghim")}</dt>
          <dd>
            Revision {source.revision} · {source.modelId}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("Source snapshot", "Mã snapshot")}</dt>
          <dd>{source.snapshotId}</dd>
        </div>
      </dl>
      <a
        className="inline-block text-sm text-primary underline"
        href={`/api/backend/assignments/${encodeURIComponent(assignmentId)}/reference-source`}
        download
      >
        {t("Download assigned source ZIP", "Tải file ZIP mã nguồn đã ghim")}
      </a>
    </section>
  );
}
