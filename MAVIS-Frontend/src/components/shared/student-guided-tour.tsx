"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Play,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ScreenSpotlightOverlay } from "@/components/shared/screen-guided-tour";
import { useApiQuery, useSession } from "@/hooks/use-api";
import {
  isUuidSegment,
  useCourseRoadmap,
  usePublishedCourse,
} from "@/features/workspaces/course-access";
import { buildCourseraModulesWithLabLinks } from "@/features/courses/java-coursera-curriculum-data";
import { resolveScreenTour } from "@/lib/guided-tours/catalog";
import {
  STUDENT_FULL_TOUR_CHAPTERS,
  STUDENT_TOUR_PHASES,
  getStudentChapterById,
  getStudentChapterIndex,
  loadActiveStudentTour,
  loadCompletedStudentChapters,
  resolveChapterDestination,
  resolveCurrentStudentScreen,
  saveActiveStudentTour,
  saveCompletedStudentChapters,
  type ActiveStudentTourState,
  type StudentTourChapter,
  type StudentTourContextData,
} from "@/lib/guided-tours/student-tour";
import { useLocale } from "@/lib/i18n/locale-context";
import { cn } from "@/lib/utils";

interface StudentTourControllerValue {
  isStudent: boolean;
  hubOpen: boolean;
  setHubOpen: (open: boolean) => void;
  activeTour: ActiveStudentTourState | null;
  completedChapters: readonly string[];
  startFullTour: (fromChapterId?: StudentTourChapter["id"]) => void;
  startCurrentScreenTour: () => void;
  jumpToChapter: (chapterId: StudentTourChapter["id"], mode?: "full" | "single") => void;
  stopTour: () => void;
  resetProgress: () => void;
}

const StudentTourContext = createContext<StudentTourControllerValue | null>(null);

const AUTH_EXEMPT_PREFIXES = ["/login", "/auth", "/design-system"];

function isAuthExemptPath(pathname: string): boolean {
  if (!pathname || pathname === "/") return true;
  return AUTH_EXEMPT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function StudentGuidedTourProvider({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  if (!mounted) return <>{children}</>;
  return <StudentGuidedTourRuntime>{children}</StudentGuidedTourRuntime>;
}

function StudentGuidedTourRuntime({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  const router = useRouter();
  const pathname = usePathname() || "/home";
  const searchParams = useSearchParams();
  const session = useSession();

  const user = session.data?.user;
  const isStudent = user?.role === "student" && !isAuthExemptPath(pathname);

  const [hubOpen, setHubOpen] = useState(false);
  const [activeTour, setActiveTour] = useState<ActiveStudentTourState | null>(null);
  const [completedChapters, setCompletedChapters] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);

  // Hydrate persisted active run & completed chapters once the student session resolves.
  useEffect(() => {
    if (!isStudent) {
      setActiveTour(null);
      setHubOpen(false);
      return;
    }
    setCompletedChapters(loadCompletedStudentChapters(user?.id));
    if (!hydrated) {
      setActiveTour(loadActiveStudentTour());
      setHydrated(true);
    }
  }, [hydrated, isStudent, user?.id]);

  // Reuse the already-cached workspaces list for students; defer deep syllabus/assignment fetches until Hub or Tour opens.
  const shouldLoadContext = isStudent && (hubOpen || activeTour !== null);
  const workspacesQuery = useApiQuery("workspaces", {}, { enabled: isStudent });
  const workspaces = workspacesQuery.data ?? [];

  const urlWorkspaceId = searchParams.get("workspace") ?? "";
  const resolvedWorkspace = useMemo(() => {
    if (!workspaces.length) return undefined;
    if (urlWorkspaceId) {
      const exact = workspaces.find((ws) => ws.id === urlWorkspaceId);
      if (exact) return exact;
    }
    return workspaces.find((ws) => ws.status !== "ARCHIVED") ?? workspaces[0];
  }, [urlWorkspaceId, workspaces]);
  const workspaceId = resolvedWorkspace?.id ?? "";

  const roadmapQuery = useCourseRoadmap(shouldLoadContext ? workspaceId : "");
  const publishedCourseQuery = usePublishedCourse(
    workspaceId,
    shouldLoadContext && Boolean(workspaceId),
  );
  const assignmentsQuery = useApiQuery(
    "assignments",
    { workspaceId },
    {
      enabled:
        shouldLoadContext &&
        Boolean(workspaceId) &&
        (isUuidSegment(workspaceId) || !workspaceId.includes("/")),
    },
  );
  const submissionsQuery = useApiQuery("submissions", {}, { enabled: shouldLoadContext });

  const tourContext: StudentTourContextData = useMemo(() => {
    const labs = roadmapQuery.data?.labs ?? [];
    const assignments = assignmentsQuery.data ?? [];
    const rawModules = publishedCourseQuery.data?.snapshot?.modules;
    const isJavaCourseraWorkspace = resolvedWorkspace?.code?.toUpperCase() === "JAVA-MS-2026";
    const modules =
      Array.isArray(rawModules) && rawModules.length > 0
        ? rawModules
        : isJavaCourseraWorkspace
          ? buildCourseraModulesWithLabLinks(assignments, labs)
          : [];
    const lockedLabIds = new Set(
      labs.filter((lab) => lab.state === "LOCKED").map((lab) => lab.assignmentId),
    );
    const itemKindsById: Record<string, string> = {};
    let firstModuleId: string | null = null;
    let theoryItemId: string | null = null;
    let quizItemId: string | null = null;

    for (const mod of modules) {
      if (!firstModuleId && (mod.items?.length ?? 0) > 0) {
        firstModuleId = mod.id;
      }
      for (const item of mod.items ?? []) {
        itemKindsById[item.id] = item.type;
        const itemLocked = Boolean(item.assignmentId && lockedLabIds.has(item.assignmentId));
        if (
          !theoryItemId &&
          (item.type === "THEORY" || (item.type === "STATIC_LAB" && !item.assignmentId))
        ) {
          theoryItemId = item.id;
        }
        if (!quizItemId && item.type === "QUIZ" && !itemLocked) {
          quizItemId = item.id;
        }
      }
    }
    // Fall back to any quiz item if all module quizzes are locked behind prerequisites.
    if (!quizItemId) {
      for (const mod of modules) {
        const anyQuiz = (mod.items ?? []).find((item) => item.type === "QUIZ");
        if (anyQuiz) {
          quizItemId = anyQuiz.id;
          break;
        }
      }
    }

    const unlockedLabs = labs.filter((lab) => lab.state !== "LOCKED");
    const preferredLab = unlockedLabs[0] ?? labs[0];
    const labAssignmentId = preferredLab?.assignmentId ?? assignments[0]?.id ?? null;

    const runtimeAssignmentIds = new Set(
      assignments
        .filter(
          (item) =>
            item.requireRuntimeTrace === true || item.labMode === "THEORY_QUIZ_STUDIO",
        )
        .map((item) => item.id),
    );
    const preferredRuntimeLab =
      unlockedLabs.find((lab) => runtimeAssignmentIds.has(lab.assignmentId)) ??
      labs.find((lab) => runtimeAssignmentIds.has(lab.assignmentId)) ??
      preferredLab;
    const runtimeLabAssignmentId =
      preferredRuntimeLab?.assignmentId ??
      assignments.find((item) => runtimeAssignmentIds.has(item.id))?.id ??
      labAssignmentId;

    const submissionId = submissionsQuery.data?.[0]?.id ?? null;

    return {
      workspaceId: workspaceId || null,
      firstModuleId,
      theoryItemId,
      quizItemId,
      labAssignmentId,
      runtimeLabAssignmentId,
      submissionId,
      itemKindsById,
    };
  }, [
    assignmentsQuery.data,
    publishedCourseQuery.data?.snapshot?.modules,
    resolvedWorkspace?.code,
    roadmapQuery.data?.labs,
    submissionsQuery.data,
    workspaceId,
  ]);

  const markDone = useCallback(
    (chapterId: StudentTourChapter["id"]) => {
      setCompletedChapters((prev) => {
        if (prev.includes(chapterId)) return prev;
        const next = [...prev, chapterId];
        saveCompletedStudentChapters(user?.id, next);
        return next;
      });
    },
    [user?.id],
  );

  const persistActiveTour = useCallback((next: ActiveStudentTourState | null) => {
    setActiveTour(next);
    saveActiveStudentTour(next);
  }, []);

  const stopTour = useCallback(() => {
    persistActiveTour(null);
  }, [persistActiveTour]);

  const navigateAndStartChapter = useCallback(
    (chapterId: StudentTourChapter["id"], mode: "full" | "single") => {
      const dest = resolveChapterDestination(chapterId, tourContext);
      setHubOpen(false);
      if (dest.href) {
        const currentFull = searchParams.toString()
          ? `${pathname}?${searchParams.toString()}`
          : pathname;
        if (dest.href !== currentFull) {
          router.push(dest.href);
        }
      }
      persistActiveTour({
        mode,
        chapterId,
        tourId: chapterId,
        stepIndex: 0,
        previewNotice: dest.previewNotice ?? null,
      });
    },
    [pathname, persistActiveTour, router, searchParams, tourContext],
  );

  const startFullTour = useCallback(
    (fromChapterId?: StudentTourChapter["id"]) => {
      const targetId = fromChapterId ?? STUDENT_FULL_TOUR_CHAPTERS[0]!.id;
      navigateAndStartChapter(targetId, "full");
    },
    [navigateAndStartChapter],
  );

  const startCurrentScreenTour = useCallback(() => {
    const current = resolveCurrentStudentScreen(pathname, searchParams, tourContext);
    setHubOpen(false);
    persistActiveTour({
      mode: "single",
      chapterId: current.chapterId,
      tourId: current.tourId,
      stepIndex: 0,
      previewNotice: null,
    });
  }, [pathname, persistActiveTour, searchParams, tourContext]);

  const jumpToChapter = useCallback(
    (chapterId: StudentTourChapter["id"], mode: "full" | "single" = "full") => {
      navigateAndStartChapter(chapterId, mode);
    },
    [navigateAndStartChapter],
  );

  const resetProgress = useCallback(() => {
    setCompletedChapters([]);
    saveCompletedStudentChapters(user?.id, []);
    persistActiveTour(null);
  }, [persistActiveTour, user?.id]);

  // If a student jumps to a course/lab chapter while queries are still resolving, upgrade from overview to the live route once data arrives.
  useEffect(() => {
    if (!activeTour?.previewNotice || activeTour.stepIndex !== 0) return;
    const dest = resolveChapterDestination(activeTour.chapterId, tourContext);
    if (!dest.href || dest.previewNotice) return;
    const currentFull = searchParams.toString()
      ? `${pathname}?${searchParams.toString()}`
      : pathname;
    if (dest.href !== currentFull) {
      router.push(dest.href);
    }
    persistActiveTour({ ...activeTour, previewNotice: null });
  }, [activeTour, pathname, persistActiveTour, router, searchParams, tourContext]);

  // Synchronize 3D Studio Live side panels when walking through Chapter 8 (studio-live).
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!activeTour || activeTour.tourId !== "studio-live") {
      return;
    }
    const tour = resolveScreenTour(activeTour.tourId);
    const stepId = tour?.steps[activeTour.stepIndex]?.id ?? null;
    window.dispatchEvent(new CustomEvent("mavis:studio-tour-step", { detail: { stepId } }));
  }, [activeTour]);

  const activeTourDef = activeTour ? resolveScreenTour(activeTour.tourId) : null;
  const activeChapterIndex = activeTour ? getStudentChapterIndex(activeTour.chapterId) : -1;
  const activeChapter = activeTour ? getStudentChapterById(activeTour.chapterId) : null;
  const isFullMode = activeTour?.mode === "full";
  const prevChapter =
    isFullMode && activeChapterIndex > 0
      ? STUDENT_FULL_TOUR_CHAPTERS[activeChapterIndex - 1]
      : undefined;
  const nextChapter =
    isFullMode &&
    activeChapterIndex >= 0 &&
    activeChapterIndex + 1 < STUDENT_FULL_TOUR_CHAPTERS.length
      ? STUDENT_FULL_TOUR_CHAPTERS[activeChapterIndex + 1]
      : undefined;

  const handleStepChange = useCallback(
    (nextStep: number | null) => {
      if (!activeTour) return;
      if (nextStep === null) {
        const tourDef = resolveScreenTour(activeTour.tourId);
        const reachedEnd =
          tourDef !== null && activeTour.stepIndex + 1 >= tourDef.steps.length;
        if (reachedEnd) {
          markDone(activeTour.chapterId);
          if (activeTour.mode === "full" && !nextChapter) {
            toast.success(
              t(
                "Completed the full MAVIS Student Guided Tour (12/12 chapters)!",
                "Bạn đã hoàn thành toàn bộ Hướng dẫn Sinh viên MAVIS (12/12 phần)!",
              ),
            );
          }
        }
        persistActiveTour(null);
        return;
      }
      persistActiveTour({ ...activeTour, stepIndex: nextStep });
    },
    [activeTour, markDone, nextChapter, persistActiveTour, t],
  );

  const handleNextChapter = useCallback(() => {
    if (!activeTour || !nextChapter) return;
    markDone(activeTour.chapterId);
    navigateAndStartChapter(nextChapter.id, "full");
  }, [activeTour, markDone, navigateAndStartChapter, nextChapter]);

  const handlePrevChapter = useCallback(() => {
    if (!activeTour || !prevChapter) return;
    navigateAndStartChapter(prevChapter.id, "full");
  }, [activeTour, navigateAndStartChapter, prevChapter]);

  const currentScreen = useMemo(
    () => resolveCurrentStudentScreen(pathname, searchParams, tourContext),
    [pathname, searchParams, tourContext],
  );

  const contextValue = useMemo<StudentTourControllerValue>(
    () => ({
      isStudent,
      hubOpen,
      setHubOpen,
      activeTour,
      completedChapters,
      startFullTour,
      startCurrentScreenTour,
      jumpToChapter,
      stopTour,
      resetProgress,
    }),
    [
      activeTour,
      completedChapters,
      hubOpen,
      isStudent,
      jumpToChapter,
      resetProgress,
      startCurrentScreenTour,
      startFullTour,
      stopTour,
    ],
  );

  const completedCount = completedChapters.length;
  const totalChapters = STUDENT_FULL_TOUR_CHAPTERS.length;
  const progressPct = Math.round((completedCount / totalChapters) * 100);
  const firstIncompleteChapter = STUDENT_FULL_TOUR_CHAPTERS.find(
    (chapter) => !completedChapters.includes(chapter.id),
  );

  return (
    <StudentTourContext.Provider value={contextValue}>
      {children}

      {isStudent && (
        <Dialog open={hubOpen} onOpenChange={setHubOpen}>
          <DialogContent
            data-testid="student-tour-hub-dialog"
            className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
          >
            <DialogHeader className="border-b px-5 py-4 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2 pr-10">
                <div className="flex items-center gap-2">
                  <Compass className="size-5 text-primary" aria-hidden="true" />
                  <DialogTitle className="text-lg">
                    {t("MAVIS Student Guided Tour", "Hướng dẫn đầy đủ cho Sinh viên")}
                  </DialogTitle>
                </div>
                <Badge variant="outline" className="font-mono text-xs">
                  {completedCount}/{totalChapters} {t("completed", "đã xem")}
                </Badge>
              </div>
              <DialogDescription className="text-left text-xs leading-5 sm:text-sm">
                {t(
                  "Walk through every student feature end-to-end — from Passkey enrollment, Course Roadmap, Theory & Quizzes to Static C1–C3, 3D Studio Live, Submissions, Notifications, and Profile.",
                  "Khám phá trọn vẹn mọi chức năng dành cho sinh viên — từ Ghi danh mã lớp, Lộ trình khóa học, Lý thuyết & Quiz đến Static C1–C3, 3D Studio Live, Nộp bài, Thông báo và Hồ sơ.",
                )}
              </DialogDescription>
              <div className="pt-2">
                <div
                  role="progressbar"
                  aria-label={t("Guided tour completion", "Tiến độ xem hướng dẫn")}
                  aria-valuemin={0}
                  aria-valuemax={totalChapters}
                  aria-valuenow={completedCount}
                  className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            </DialogHeader>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/25 px-5 py-3 sm:px-6">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  data-testid="start-full-student-tour"
                  onClick={() =>
                    startFullTour(
                      completedCount > 0 && completedCount < totalChapters
                        ? firstIncompleteChapter?.id
                        : undefined,
                    )
                  }
                >
                  <Play className="mr-1.5 size-3.5 fill-current" aria-hidden="true" />
                  {completedCount > 0 && completedCount < totalChapters
                    ? t("Continue Full Tour", "Tiếp tục Tour đầy đủ")
                    : t("Start Full Tour (12 parts)", "Bắt đầu Tour đầy đủ (12 phần)")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="start-current-screen-tour"
                  onClick={startCurrentScreenTour}
                >
                  <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                  {t("Guide This Screen", "Hướng dẫn màn hình này")}
                </Button>
              </div>
              {completedCount > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 gap-1 px-2 text-xs text-muted-foreground"
                  onClick={resetProgress}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  {t("Reset", "Đặt lại")}
                </Button>
              )}
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 sm:px-6">
              {STUDENT_TOUR_PHASES.map((phase) => {
                const phaseChapters = STUDENT_FULL_TOUR_CHAPTERS.filter(
                  (chapter) => chapter.phase === phase.id,
                );
                return (
                  <section key={phase.id} className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {t(phase.title.en, phase.title.vi)}
                    </h3>
                    <div className="divide-y overflow-hidden rounded-xl border bg-card">
                      {phaseChapters.map((chapter) => {
                        const globalIdx = getStudentChapterIndex(chapter.id);
                        const chapterTour = resolveScreenTour(chapter.id);
                        const stepCount = chapterTour?.steps.length ?? 0;
                        const isDone = completedChapters.includes(chapter.id);
                        const isHere = currentScreen.chapterId === chapter.id;
                        const needsEnroll = Boolean(chapter.requiresCourse && !tourContext.workspaceId);
                        return (
                          <button
                            key={chapter.id}
                            type="button"
                            data-tour-chapter={chapter.id}
                            onClick={() => jumpToChapter(chapter.id, "full")}
                            className={cn(
                              "group flex w-full items-start gap-3 px-3.5 py-3 text-left transition-colors hover:bg-accent/70",
                              isHere && "bg-primary/5",
                            )}
                          >
                            <span
                              className={cn(
                                "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold",
                                isDone
                                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : isHere
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-muted text-muted-foreground",
                              )}
                            >
                              {isDone ? (
                                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                              ) : (
                                globalIdx + 1
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-semibold text-foreground group-hover:text-primary">
                                  {t(chapter.title.en, chapter.title.vi)}
                                </span>
                                {isHere && (
                                  <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                                    {t("Current", "Đang xem")}
                                  </Badge>
                                )}
                                {needsEnroll && (
                                  <Badge variant="outline" className="h-5 px-1.5 text-[10px] text-muted-foreground">
                                    {t("Overview", "Xem tổng quan")}
                                  </Badge>
                                )}
                              </div>
                              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                                {t(chapter.summary.en, chapter.summary.vi)}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5 self-center text-xs text-muted-foreground">
                              <span className="hidden font-mono text-[11px] sm:inline">
                                {stepCount} {t("steps", "bước")}
                              </span>
                              <ArrowRight
                                className="size-4 transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                                aria-hidden="true"
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          </DialogContent>
        </Dialog>
      )}

      {isStudent && activeTour && activeTourDef && activeChapter && (
        <ScreenSpotlightOverlay
          tour={activeTourDef}
          stepIndex={Math.min(activeTour.stepIndex, Math.max(0, activeTourDef.steps.length - 1))}
          onStepChange={handleStepChange}
          chapterLabel={
            isFullMode
              ? `${t("Part", "Phần")} ${activeChapterIndex + 1}/${totalChapters} · ${t(activeChapter.title.en, activeChapter.title.vi)}`
              : t(activeChapter.title.en, activeChapter.title.vi)
          }
          notice={
            activeTour.previewNotice
              ? t(activeTour.previewNotice.en, activeTour.previewNotice.vi)
              : undefined
          }
          disableSpotlight={Boolean(activeTour.previewNotice)}
          onPrevChapter={prevChapter ? handlePrevChapter : undefined}
          onNextChapter={nextChapter ? handleNextChapter : undefined}
          nextChapterLabel={
            nextChapter
              ? `${t("Next", "Tiếp")}: ${t(nextChapter.title.en, nextChapter.title.vi)} →`
              : undefined
          }
          onOpenHub={() => {
            persistActiveTour(null);
            setHubOpen(true);
          }}
        />
      )}
    </StudentTourContext.Provider>
  );
}

export function useStudentTour() {
  return useContext(StudentTourContext);
}

/** Compact header button to launch the Full Student Guided Tour Hub. Renders only for Student role. */
export function StudentTourTrigger({ className }: { className?: string | undefined }) {
  const { t } = useLocale();
  const tour = useStudentTour();
  if (!tour?.isStudent) return null;

  const doneCount = tour.completedChapters.length;
  const totalCount = STUDENT_FULL_TOUR_CHAPTERS.length;

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-tour-hub-trigger
      onClick={() => tour.setHubOpen(true)}
      aria-label={t("Student Guided Tour", "Hướng dẫn sử dụng cho sinh viên")}
      title={t(
        `Student Guided Tour (${doneCount}/${totalCount} completed)`,
        `Hướng dẫn đầy đủ cho sinh viên (${doneCount}/${totalCount} phần đã xem)`,
      )}
      className={cn(
        "h-9 gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground",
        className,
      )}
    >
      <Compass className="size-4 text-primary" aria-hidden="true" />
      <span className="hidden sm:inline">{t("Guide", "Hướng dẫn")}</span>
    </Button>
  );
}

/** Profile dropdown item for quick access to the Full Student Guided Tour Hub. */
export function StudentTourMenuItem() {
  const { t } = useLocale();
  const tour = useStudentTour();
  if (!tour?.isStudent) return null;

  return (
    <DropdownMenuItem
      onSelect={() => {
        tour.setHubOpen(true);
      }}
    >
      <Compass aria-hidden="true" />
      {t("Full Student Guide", "Hướng dẫn đầy đủ (Tour)")}
    </DropdownMenuItem>
  );
}
