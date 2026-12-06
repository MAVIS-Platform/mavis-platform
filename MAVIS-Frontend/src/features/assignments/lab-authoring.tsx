"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  FilePlus2,
  Pencil,
  Plus,
  Search,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/forms";
import { ErrorState, LoadingState, RequestState } from "@/components/shared/request-state";
import { useApiMutation, useApiQuery, useSelection, useSession } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { CourseWorkspaceShell } from "@/features/courses/course-workspace-shell";
import { CourseSetupFlowFrame } from "@/features/courses/course-setup-flow-navigation";
import { useCourseSetup } from "@/features/workspaces/course-access";
import { buildStudioLiveHref } from "@/features/runtime/standalone-studio-live";
import { type Assignment } from "./requirements";
import { lecturerCourseAccess } from "@/features/lecturer/application/course-access-policy";
import { LabRepositoryLink, type LabRepositorySelection } from "./lab-repository-link";
import { LabStudioSection } from "./lab-studio-section";
import { api } from "@/lib/mainflow-api";

type LabWorkspaceSection = "create" | "library";

type LabListEntry = {
  assignmentId: string;
  title: string;
  labMode: string;
  updatedAt: string;
  position: number;
};

const LABS_PER_PAGE = 5;

export function LabAuthoring() {
  const { t } = useLocale();
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const selection = useSelection();
  const session = useSession();
  const workspaceId = params?.get("workspace") || selection.workspaceId;
  const flowMode = params?.get("flow") === "setup" ? "setup" : "content";
  const requestedSection = params?.get("section");
  const section: LabWorkspaceSection =
    requestedSection === "library"
      ? "library"
      : pathname === "/assignments"
          ? "library"
          : "create";
  const requestedAssignmentId = params?.get("assignment") || "";
  const startAtRepository = params?.get("start") === "repository";
  const activeAssignmentId = requestedAssignmentId;

  const workspaces = useApiQuery("workspaces", {});
  const workspace = workspaces.data?.find((item) => item.id === workspaceId);
  const assignments = useApiQuery(
    "assignments",
    { workspaceId },
    { enabled: Boolean(workspaceId) },
  );
  const allLabs = assignments.data ?? [];
  const assignment = allLabs.find((item) => item.id === activeAssignmentId);
  const setup = useCourseSetup(workspaceId);
  const setupLab = setup.data?.labs?.find((item) => item.assignmentId === activeAssignmentId);
  const canManage = workspace?.myRole === "LECTURER" || session.data?.user?.role === "admin";
  const courseAccess = lecturerCourseAccess(workspace?.status);
  const isPublished = Boolean(setupLab?.published || assignment?.labOrder != null);
  const cache = useQueryClient();
  const createDraftLab = useApiMutation("createAssignment");
  const deleteLibraryLab = useApiMutation("deleteAssignment");
  const labList = useQuery({
    queryKey: ["course-lab-list", workspaceId],
    queryFn: () => api<LabListEntry[]>(`workspaces/${workspaceId}/course-lab-list`),
    enabled: Boolean(workspaceId && canManage),
  });
  const addToLabList = useMutation({
    mutationFn: (assignmentId: string) =>
      api<LabListEntry>(`workspaces/${workspaceId}/course-lab-list`, {
        method: "POST",
        body: JSON.stringify({ assignmentId }),
      }),
    onSuccess: () => void cache.invalidateQueries({ queryKey: ["course-lab-list", workspaceId] }),
  });
  const removeFromLabList = useMutation({
    mutationFn: (assignmentId: string) =>
      api<void>(`workspaces/${workspaceId}/course-lab-list/${assignmentId}`, { method: "DELETE" }),
    onSuccess: () => void cache.invalidateQueries({ queryKey: ["course-lab-list", workspaceId] }),
  });
  const autoLaunchedRef = useRef(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [librarySearch, setLibrarySearch] = useState("");
  const [libraryPage, setLibraryPage] = useState(1);
  const [libraryLabToRemove, setLibraryLabToRemove] = useState<Assignment | null>(null);

  const labListEntries = labList.data ?? [];
  const labListAssignmentIds = new Set(labListEntries.map((entry) => entry.assignmentId));
  const labListItems = labListEntries
    .map((entry) => ({ entry, lab: allLabs.find((item) => item.id === entry.assignmentId) }))
    .filter((item): item is { entry: LabListEntry; lab: Assignment } => Boolean(item.lab));
  const filteredLibraryLabs = allLabs.filter((lab) =>
    lab.title.toLocaleLowerCase().includes(librarySearch.trim().toLocaleLowerCase()),
  );
  const libraryPageCount = Math.max(1, Math.ceil(filteredLibraryLabs.length / LABS_PER_PAGE));
  const visibleLibraryLabs = filteredLibraryLabs.slice(
    (libraryPage - 1) * LABS_PER_PAGE,
    libraryPage * LABS_PER_PAGE,
  );

  useEffect(() => {
    setLibraryPage(1);
  }, [librarySearch]);

  useEffect(() => {
    if (libraryPage > libraryPageCount) setLibraryPage(libraryPageCount);
  }, [libraryPage, libraryPageCount]);

  useEffect(() => {
    if (section === "library") setLibraryOpen(true);
  }, [section]);

  const launchNewStudioLab = () => {
    if (!workspaceId || !courseAccess.canCreateLabs) return;
    const query = new URLSearchParams(params?.toString() ?? "");
    query.set("workspace", workspaceId);
    query.set("section", "create");
    query.set("start", "repository");
    query.delete("assignment");
    router.push(`/lab-authoring?${query.toString()}`);
  };

  const createLinkedStudioLab = (reference: LabRepositorySelection) => {
    if (!workspaceId || !courseAccess.canCreateLabs || createDraftLab.isPending) return;
    const nextNumber = String(allLabs.length + 1).padStart(2, "0");
    const payload: Record<string, unknown> = {
      workspaceId,
      title: `Studio Lab ${nextNumber}`,
      description: "",
      dueAt: null,
      requireRuntimeTrace: true,
      labMode: "THEORY_QUIZ_STUDIO",
      aiPolicy: {
        labTier: "THEORY_QUIZ_STUDIO",
        skipQuiz: false,
      },
      requiredDiagramTypes: [],
      clearReferenceSource: false,
      referenceModelId: reference.runtimeSourceModelId,
    };
    createDraftLab.mutate(payload as Parameters<typeof createDraftLab.mutate>[0], {
      onSuccess: (saved: Assignment) => {
        void cache.invalidateQueries({ queryKey: ["api", "assignments"] });
        void cache.invalidateQueries({ queryKey: ["api", "course-setup", workspaceId] });
        void api<LabListEntry>(`workspaces/${workspaceId}/course-lab-list`, {
          method: "POST",
          body: JSON.stringify({ assignmentId: saved.id }),
        }).finally(() => void cache.invalidateQueries({ queryKey: ["course-lab-list", workspaceId] }));
        router.push(
          buildStudioLiveHref({
            workspaceId,
            assignmentId: saved.id,
            mode: "author",
            returnTo: `/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&section=library&flow=${flowMode}`,
          }),
        );
      },
    });
  };

  useEffect(() => {
    if (
      section !== "create" ||
      activeAssignmentId ||
      startAtRepository ||
      flowMode !== "setup" ||
      !canManage ||
      !courseAccess.canCreateLabs ||
      workspaces.isPending ||
      assignments.isPending ||
      session.isPending ||
      setup.isPending ||
      allLabs.length > 0 ||
      autoLaunchedRef.current ||
      createDraftLab.isPending
    ) {
      return;
    }
    autoLaunchedRef.current = true;
    launchNewStudioLab();
  });

  if (!workspaceId) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("Select a class first.", "Hãy chọn lớp trước.")}
      </p>
    );
  }

  if (workspaces.isPending || assignments.isPending || session.isPending) return <LoadingState />;
  if (assignments.isError) {
    return <ErrorState error={assignments.error} onRetry={() => void assignments.refetch()} />;
  }

  if (!canManage) {
    return (
      <section className="rounded-xl border bg-card p-5" role="alert">
        <p className="font-medium">
          {t("Lab Creation is available to lecturers.", "Chỉ giảng viên được tạo Lab.")}
        </p>
        <Button asChild className="mt-3" size="sm" variant="outline">
          <Link href={`/assignments?workspace=${encodeURIComponent(workspaceId)}`}>
            {t("Back to Lab Library", "Về Kho Lab")}
          </Link>
        </Button>
      </section>
    );
  }

  const sectionItems: Array<{
    id: LabWorkspaceSection;
    en: string;
    vi: string;
    icon: LucideIcon;
  }> = [
    { id: "create", en: "Lab Creation", vi: "Tạo Lab", icon: FilePlus2 },
    { id: "library", en: "Lab Library", vi: "Thư viện Lab", icon: FilePlus2 },
  ];
  const changeSection = (next: LabWorkspaceSection) => {
    const query = new URLSearchParams(params?.toString() ?? "");
    query.set("workspace", workspaceId);
    query.set("section", next);
    router.push("/lab-authoring?" + query.toString());
  };

  const content = (
    <div className="min-w-0">
      {startAtRepository && !assignment ? (
        <LabRepositoryLink
          workspaceId={workspaceId}
          submitting={createDraftLab.isPending}
          onContinue={createLinkedStudioLab}
        />
      ) : !assignment ? (
        <section className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-card px-6 py-14 text-center shadow-sm dark:border-border">
          <Button
            type="button"
            size="lg"
            disabled={createDraftLab.isPending || !courseAccess.canCreateLabs}
            onClick={launchNewStudioLab}
          >
            {t("Select repository for Studio Live", "Chọn repository cho Studio Live")}
            <ArrowUpRight className="ml-1.5 size-4" aria-hidden="true" />
          </Button>
          {createDraftLab.error && (
            <div className="mt-4 w-full max-w-md text-left">
              <ErrorState error={createDraftLab.error} onRetry={launchNewStudioLab} />
            </div>
          )}
        </section>
      ) : (
        <LabStudioSection
          key={assignment.id}
          workspaceId={workspaceId}
          assignment={assignment}
        />
      )}
    </div>
  );

  const labListContent = (
    <section className="overflow-hidden rounded-2xl border border-slate-300 bg-card shadow-sm dark:border-border">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 text-[11px] font-bold tracking-wide text-muted-foreground uppercase dark:border-border">
        <span>{t("Lab List", "Danh sách Lab")}</span>
        <span>{t("Actions", "Thao tác")}</span>
      </div>
      {labList.isPending ? (
        <div className="px-4 py-6 text-sm text-muted-foreground">{t("Loading Labs…", "Đang tải Lab…")}</div>
      ) : labListItems.length === 0 ? (
        <div className="px-4 py-7 text-sm text-muted-foreground">
          {t("No Labs in the Lab List yet.", "Chưa có Lab trong danh sách Lab.")}
        </div>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-border">
          {labListItems.map(({ entry, lab }) => (
            <div key={entry.assignmentId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{lab.title}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <Badge variant="outline">C1–C3</Badge>
                  {lab.requireRuntimeTrace && <Badge variant="outline">{t("Studio Live", "Studio Live")}</Badge>}
                </div>
              </div>
              {courseAccess.isEditable && (
                <div className="flex shrink-0 items-center gap-2">
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(lab.id)}`}>
                      <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
                      {t("Edit", "Sửa")}
                    </Link>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    disabled={removeFromLabList.isPending}
                    onClick={() => removeFromLabList.mutate(lab.id)}
                  >
                    <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
                    {t("Remove", "Gỡ")}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );

  const hubContent = (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl border border-slate-300 bg-card p-3 shadow-sm dark:border-border">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav
            aria-label={t("Lab workspace", "Không gian Lab")}
            className="flex flex-wrap items-center gap-1.5"
          >
            {sectionItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <Button
                  key={item.id}
                  type="button"
                  size="sm"
                  variant={active ? "default" : "ghost"}
                  className={
                    active
                      ? "px-2.5 text-xs font-semibold whitespace-nowrap"
                      : "px-2.5 text-xs font-semibold whitespace-nowrap text-foreground/80 hover:bg-primary/10 hover:text-primary"
                  }
                  aria-pressed={active}
                  onClick={() => {
                    if (item.id === "library") {
                      setLibraryOpen(true);
                      return;
                    }
                    changeSection(item.id);
                  }}
                >
                  <Icon className="mr-1.5 size-4" aria-hidden="true" />
                  {t(item.en, item.vi)}
                </Button>
              );
            })}
          </nav>

          {section === "create" && (
            <div className="flex flex-wrap items-center gap-1.5">
              {assignment && courseAccess.canCreateLabs && (
                <Badge
                  variant={isPublished ? "success" : "secondary"}
                  className="shrink-0 font-semibold whitespace-nowrap"
                >
                  {isPublished ? t("Published", "Đã công bố") : t("Draft", "Bản nháp")}
                </Badge>
              )}
              {labListItems.length > 0 && (
                <select
                  aria-label={t("Switch Lab", "Chuyển nhanh bài Lab")}
                  value={activeAssignmentId}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    if (!nextId) return;
                    router.push(
                      `/lab-authoring?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(nextId)}`,
                    );
                  }}
                  className="h-9 w-72 sm:w-96 xl:w-[440px] max-w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-lg border border-slate-300 bg-card px-2.5 text-xs font-semibold text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 dark:border-border"
                >
                  <option value="">{t("Switch Lab…", "Chuyển nhanh bài Lab…")}</option>
                  {labListItems.map(({ lab: item }) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              )}
              {assignment && courseAccess.canCreateLabs && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0 px-2.5 text-xs whitespace-nowrap"
                  disabled={createDraftLab.isPending}
                  onClick={launchNewStudioLab}
                >
                  <Plus className="mr-1 size-3.5" aria-hidden="true" />
                  {t("New Lab", "Tạo Lab mới")}
                </Button>
              )}
            </div>
          )}
        </div>

      </div>
      {!courseAccess.isEditable && section === "create" && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/75 px-4 py-3 text-xs text-slate-800 dark:border-sky-500/30 dark:bg-sky-950/30 dark:text-slate-100"
        >
          <p className="font-medium leading-relaxed">
            {t(
              "This class is currently ACTIVE — published Lab rules are locked to protect student submissions. You can still inspect the 3D Studio topology.",
              "Lớp học đang ở trạng thái Đang mở (ACTIVE) — cấu hình Lab đã công bố được khóa để bảo vệ bài nộp của sinh viên. Bạn vẫn có thể mở Studio 3D để kiểm tra topology.",
            )}
          </p>
          {assignment && (
            <Button asChild size="sm" variant="outline" className="shrink-0 text-xs">
              <Link
                href={`/studio-live?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(assignment.id)}&mode=author`}
              >
                <Activity className="mr-1.5 size-3.5" aria-hidden="true" />
                {t("Open Studio 3D", "Mở Studio 3D")}
              </Link>
            </Button>
          )}
        </div>
      )}
      <>
        {content}
        {labListContent}
      </>
      <Dialog
        open={libraryOpen}
        onOpenChange={(open) => {
          setLibraryOpen(open);
          if (!open && section === "library") changeSection("create");
        }}
      >
        <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("Lab Library", "Thư viện Lab")}</DialogTitle>
            <DialogDescription>
              {t(
                "Add configured Labs to the Lab List or remove unused Labs from the Library.",
                "Thêm Lab đã cấu hình vào Danh sách Lab hoặc gỡ Lab không còn dùng khỏi Thư viện.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="shrink-0">
            <label className="sr-only" htmlFor="lab-library-search">
              {t("Search Labs by title", "Tìm Lab theo tên")}
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                id="lab-library-search"
                value={librarySearch}
                onChange={(event) => setLibrarySearch(event.target.value)}
                placeholder={t("Search Labs by title", "Tìm Lab theo tên")}
                className="h-10 w-full rounded-lg border border-slate-300 bg-background pr-3 pl-9 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 dark:border-border"
              />
            </div>
          </div>
          <div className="min-h-0 space-y-3 overflow-y-auto pr-1">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold">{t("All Labs", "Tất cả Lab")} {filteredLibraryLabs.length}</p>
              <p className="text-xs text-muted-foreground">
                {t("Labs are kept in the Library; adding here only updates the Lab List.", "Lab vẫn được lưu trong Thư viện; thêm tại đây chỉ cập nhật Danh sách Lab.")}
              </p>
            </div>
            {visibleLibraryLabs.length === 0 ? (
              <p className="rounded-xl border border-dashed px-4 py-7 text-sm text-muted-foreground">
                {t("No Labs match this search.", "Không tìm thấy Lab phù hợp.")}
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-slate-300 dark:border-border">
                {visibleLibraryLabs.map((lab) => {
                  const inLabList = labListAssignmentIds.has(lab.id);
                  return (
                    <div key={lab.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-3 last:border-b-0 dark:border-border">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{lab.title}</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <Badge variant="outline">C1–C3</Badge>
                          {lab.requireRuntimeTrace && <Badge variant="outline">{t("Studio Live", "Studio Live")}</Badge>}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={!courseAccess.isEditable || inLabList || addToLabList.isPending}
                          onClick={() => addToLabList.mutate(lab.id)}
                        >
                          <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
                          {inLabList ? t("In Lab List", "Đã có trong danh sách") : t("Add to Lab List", "Thêm vào danh sách Lab")}
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          aria-label={t("Remove from Lab Library", "Xóa khỏi Thư viện Lab")}
                          disabled={!courseAccess.isEditable}
                          onClick={() => setLibraryLabToRemove(lab)}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {libraryPageCount > 1 && (
              <div className="flex items-center justify-end gap-2">
                <Button type="button" size="sm" variant="outline" disabled={libraryPage === 1} onClick={() => setLibraryPage((page) => page - 1)}>
                  {t("Previous", "Trước")}
                </Button>
                <span className="text-xs text-muted-foreground">{t(`Page ${libraryPage} of ${libraryPageCount}`, `Trang ${libraryPage}/${libraryPageCount}`)}</span>
                <Button type="button" size="sm" variant="outline" disabled={libraryPage === libraryPageCount} onClick={() => setLibraryPage((page) => page + 1)}>
                  {t("Next", "Sau")}
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(libraryLabToRemove)}
        onOpenChange={(open) => !open && setLibraryLabToRemove(null)}
        title={t("Remove Lab from Library?", "Xóa Lab khỏi Thư viện?")}
        description={t(
          "This permanently removes the Lab from the Library. If it is also in the Lab List, it will be removed there as well.",
          "Thao tác này sẽ xóa Lab khỏi Thư viện. Nếu Lab đang có trong Danh sách Lab, Lab cũng sẽ được gỡ khỏi danh sách đó.",
        )}
        pending={deleteLibraryLab.isPending}
        error={deleteLibraryLab.error ? <p className="text-sm text-destructive">{deleteLibraryLab.error.message}</p> : undefined}
        onConfirm={() => {
          if (!libraryLabToRemove) return;
          deleteLibraryLab.mutate(
            { workspaceId, assignmentId: libraryLabToRemove.id },
            {
              onSuccess: () => {
                setLibraryLabToRemove(null);
                void cache.invalidateQueries({ queryKey: ["course-lab-list", workspaceId] });
              },
            },
          );
        }}
      />
    </div>
  );

  const displayedContent = (
    <CourseSetupFlowFrame workspaceId={workspaceId} currentStep="lab" flowMode={flowMode}>
      {hubContent}
    </CourseSetupFlowFrame>
  );

  return (
    <RequestState query={workspaces} empty={!workspace}>
      {workspace ? (
        <CourseWorkspaceShell workspace={workspace} active="lab-authoring">
          {displayedContent}
        </CourseWorkspaceShell>
      ) : (
        displayedContent
      )}
    </RequestState>
  );
}
