"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  LIST_RETURN_SCOPES,
  appendReturnTo,
  buildUrlWithParams,
  parsePositiveIntParam,
  readListReturnUrl,
  rememberListReturnUrl,
  replaceBrowserUrl,
  resolveBackHrefFromScopes,
} from "@/lib/list-return-state";
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  List,
  Search,
  TableProperties,
  X,
} from "lucide-react";
import { useApiQuery, useSession } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { MavisShell } from "@/components/mavis-shell";
import { CourseCover } from "@/components/course-cover";
import { RequestState } from "@/components/shared/request-state";
import { cn } from "@/lib/utils";
import type { Response } from "@/lib/api/contracts";
import { PasskeyEnrollmentModal } from "@/features/courses/student-courses-dashboard";
import { useLocale } from "@/lib/i18n/locale-context";
import { decodePlainTextEntities } from "@/lib/format/course-display";
import { matchesSearchQuery } from "@/lib/format/search-normalize";

type Workspace = Response<"workspaces">[number];
type Translate = (english: string, vietnamese: string) => string;
const COURSES_PER_PAGE = 6;
const ALL_COURSES_PER_PAGE = 9;

const FIXED_TOPIC_FILTERS = [
  { value: "JAVA_SPRING", en: "Java & Spring", vi: "Java & Spring" },
  { value: "CSHARP_DOTNET", en: "C# & .NET", vi: "C# & .NET" },
  { value: "MICROSERVICES_C4", en: "Microservices & C4", vi: "Microservices & C4" },
] as const;

type FixedTopicCode = (typeof FIXED_TOPIC_FILTERS)[number]["value"];

function topicLabel(topic: string, t: Translate): string {
  const match = FIXED_TOPIC_FILTERS.find((item) => item.value === topic);
  return match ? t(match.en, match.vi) : topic;
}

function CoursePagination({
  page,
  totalItems,
  onPageChange,
  t,
  pageSize = COURSES_PER_PAGE,
}: {
  page: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  t: Translate;
  pageSize?: number;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalPages <= 1) return null;
  return (
    <nav
      aria-label={t("Course pagination", "Phân trang khóa học")}
      className="flex items-center justify-center gap-3 pt-2"
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={page === 0}
        onClick={() => onPageChange(page - 1)}
      >
        {t("Previous", "Trước")}
      </Button>
      <span className="text-sm text-muted-foreground">
        {t("Page", "Trang")} {page + 1}/{totalPages}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={page >= totalPages - 1}
        onClick={() => onPageChange(page + 1)}
      >
        {t("Next", "Sau")}
      </Button>
    </nav>
  );
}

function workspaceStatusLabel(status: string | null | undefined, t: Translate) {
  switch (status) {
    case "ACTIVE":
      return t("Active", "Đang hoạt động");
    case "INACTIVE":
      return t("Inactive", "Chưa hoạt động");
    case "ARCHIVED":
      return t("Archived", "Đã lưu trữ");
    default:
      return status || t("Active", "Đang hoạt động");
  }
}

function difficultyLabel(level: string, t: Translate) {
  switch (level) {
    case "BEGINNER":
      return t("Beginner", "Cơ bản");
    case "INTERMEDIATE":
      return t("Intermediate", "Trung cấp");
    case "ADVANCED":
      return t("Advanced", "Nâng cao");
    default:
      return level;
  }
}

function priorityLabel(priority: string, t: Translate) {
  switch (priority) {
    case "LOW":
      return t("Low", "Thấp");
    case "HIGH":
      return t("High", "Cao");
    case "URGENT":
      return t("Urgent", "Khẩn cấp");
    default:
      return t("Normal", "Bình thường");
  }
}

function courseHref(workspaceId: string, returnTo?: string | null) {
  return appendReturnTo(`/roadmap?workspace=${encodeURIComponent(workspaceId)}`, returnTo);
}

export function isArchivedOrQaCourse(
  workspace: Pick<Workspace, "status">,
): boolean {
  return workspace.status === "ARCHIVED";
}

function CourseCard({
  workspace,
  compact = false,
  returnTo,
  listScope,
}: {
  workspace: Workspace;
  compact?: boolean;
  returnTo?: string | undefined;
  listScope?: string | undefined;
}) {
  const { t } = useLocale();
  return (
    <article className="group flex h-full flex-col rounded-2xl border bg-card p-5 shadow-[var(--shadow-low)]">
      <CourseCover courseId={workspace.id} className="rounded-xl" />
      <div className="mt-4 flex items-start justify-between gap-2">
        <Badge
          variant="outline"
          title={workspace.code || undefined}
          className="min-w-0 max-w-[58%] truncate border-primary/20 bg-primary/5 text-primary"
        >
          <span className="truncate">{workspace.code || "COURSE"}</span>
        </Badge>
        <Badge variant="outline" className="shrink-0 whitespace-nowrap">
          {workspaceStatusLabel(workspace.status, t)}
        </Badge>
      </div>
      <div className="mt-4 flex-1">
        <h2 className="text-lg font-semibold tracking-tight">{workspace.name}</h2>
        {!compact && workspace.description && (
          <p className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">
            {decodePlainTextEntities(workspace.description)}
          </p>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          {workspace.members?.length ?? 0}{" "}
          {(workspace.members?.length ?? 0) === 1
            ? t("member", "thành viên")
            : t("members", "thành viên")}
        </p>
      </div>
      <Button asChild className="mt-5 w-full">
        <Link
          href={courseHref(workspace.id, returnTo)}
          onClick={() => {
            if (listScope && returnTo) rememberListReturnUrl(listScope, returnTo);
          }}
        >
          {workspace.status === "ARCHIVED"
            ? t("View archived course", "Xem khóa học đã lưu trữ")
            : t("Continue learning", "Tiếp tục học")}{" "}
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </Button>
    </article>
  );
}

function PageTitle({ title, description }: { title: string; description?: string }) {
  return (
    <section className="rounded-2xl border border-border bg-gradient-to-br from-sky-50 via-card to-indigo-50/70 px-6 py-7 shadow-[var(--shadow-low)] dark:from-slate-900 dark:via-slate-900 dark:to-sky-950/60 sm:px-8">
      <h1 className="text-3xl font-bold tracking-tight text-foreground">{title}</h1>
      {description && (
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>
      )}
    </section>
  );
}

function CoursesGrid({
  workspaces,
  view,
  returnTo,
  listScope,
}: {
  workspaces: Workspace[];
  view: "card" | "list";
  returnTo?: string | undefined;
  listScope?: string | undefined;
}) {
  return (
    <div
      className={cn(
        view === "card" ? "grid gap-5 md:grid-cols-2 xl:grid-cols-3" : "space-y-3",
        view === "list" && "max-w-4xl",
      )}
    >
      {workspaces.map((workspace) => (
        <CourseCard
          key={workspace.id}
          workspace={workspace}
          compact={view === "list"}
          returnTo={returnTo}
          listScope={listScope}
        />
      ))}
    </div>
  );
}

export function MavisHomePage() {
  const { t } = useLocale();
  const searchParams = useSearchParams();
  const announcements = useApiQuery("announcements", {});
  const courses = useApiQuery("workspaces", {});
  const session = useSession();
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [courseFilter, setCourseFilter] = useState<"active" | "archived">(() =>
    searchParams.get("filter") === "archived" ? "archived" : "active",
  );
  const [coursePage, setCoursePage] = useState(() =>
    parsePositiveIntParam(searchParams.get("page"), 1) - 1,
  );
  const [showAllAnnouncements, setShowAllAnnouncements] = useState(false);
  const [passkeyOpen, setPasskeyOpen] = useState(false);
  const isStudent = session.data?.user?.role?.toLowerCase() === "student";
  const allCourses = courses.data ?? [];
  const trimmedSearch = search.trim();
  const matchesCourseSearch = (course: Workspace) =>
    matchesSearchQuery(search, [
      course.name,
      course.code,
      decodePlainTextEntities(course.description),
      course.createdByName,
    ]);
  const activeCourses = useMemo(
    () => allCourses.filter((c) => !isArchivedOrQaCourse(c) && matchesCourseSearch(c)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allCourses, search],
  );
  const archivedCourses = useMemo(
    () => allCourses.filter((c) => isArchivedOrQaCourse(c) && matchesCourseSearch(c)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allCourses, search],
  );
  const courseItems = courseFilter === "archived" ? archivedCourses : activeCourses;
  const homeTotalPages = Math.max(1, Math.ceil(courseItems.length / COURSES_PER_PAGE));
  const safeCoursePage = courses.isSuccess ? Math.min(coursePage, homeTotalPages - 1) : coursePage;
  const syncHomeUrl = (
    nextPageZeroBased: number,
    nextFilter: "active" | "archived",
    nextSearch: string,
  ) => {
    const nextHref = buildUrlWithParams(
      "/home",
      searchParams,
      {
        page: nextPageZeroBased + 1,
        filter: nextFilter,
        q: nextSearch.trim(),
      },
      { page: 1, filter: "active", q: "" },
    );
    rememberListReturnUrl(LIST_RETURN_SCOPES.HOME, nextHref);
    replaceBrowserUrl(nextHref);
  };
  useEffect(() => {
    if (courses.isSuccess && coursePage > homeTotalPages - 1) {
      const clamped = Math.max(0, homeTotalPages - 1);
      setCoursePage(clamped);
      syncHomeUrl(clamped, courseFilter, search);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courses.isSuccess, homeTotalPages]);
  const currentHomeHref = buildUrlWithParams(
    "/home",
    searchParams,
    {
      page: safeCoursePage + 1,
      filter: courseFilter,
      q: search.trim(),
    },
    { page: 1, filter: "active", q: "" },
  );
  useEffect(() => {
    rememberListReturnUrl(LIST_RETURN_SCOPES.HOME, currentHomeHref);
  }, [currentHomeHref]);
  const shown = courseItems.slice(
    safeCoursePage * COURSES_PER_PAGE,
    (safeCoursePage + 1) * COURSES_PER_PAGE,
  );
  const allCoursesSearchHref = `/all-courses?q=${encodeURIComponent(trimmedSearch)}`;
  return (
    <MavisShell>
      <div className="space-y-8">
        <PasskeyEnrollmentModal open={passkeyOpen} onClose={() => setPasskeyOpen(false)} />
        <PageTitle
          title={`${t("Welcome back", "Chào mừng bạn trở lại")}${session.data?.user?.name ? `, ${session.data.user.name}` : ""}`}
          description={t(
            "Find your learning activities, announcements and enrolled courses in one MAVIS workspace.",
            "Theo dõi hoạt động học tập, thông báo và các khóa học đã ghi danh tại MAVIS.",
          )}
        />
        <section aria-labelledby="site-announcements" className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 id="site-announcements" className="text-xl font-semibold">
                {t("Site Announcements", "Thông báo hệ thống")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t(
                  "Latest updates from MAVIS administrators.",
                  "Các cập nhật mới nhất từ quản trị viên MAVIS.",
                )}
              </p>
            </div>
          </div>
          <RequestState query={announcements} empty={false}>
            {announcements.data?.length ? (
              <div className="grid gap-3">
                {(showAllAnnouncements ? announcements.data : announcements.data.slice(0, 4)).map(
                  (item) => (
                    <article key={item.id} className="rounded-xl border bg-card p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold">{item.title}</h3>
                        {item.pinned && <Badge>{t("Pinned", "Đã ghim")}</Badge>}
                        <Badge variant="outline">{priorityLabel(item.priority, t)}</Badge>
                      </div>
                      <p className="mt-2 text-sm leading-6 text-muted-foreground">{item.content}</p>
                    </article>
                  ),
                )}
              </div>
            ) : (
              <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
                {t(
                  "No site announcements are published right now.",
                  "Hiện chưa có thông báo hệ thống nào.",
                )}
              </p>
            )}
          </RequestState>
          {(announcements.data?.length ?? 0) > 4 && (
            <Button
              type="button"
              variant="link"
              className="px-0"
              onClick={() => setShowAllAnnouncements((value) => !value)}
            >
              {showAllAnnouncements
                ? t("Show latest only", "Chỉ xem thông báo mới nhất")
                : t("View all announcements", "Xem tất cả thông báo")}
            </Button>
          )}
        </section>
        <section aria-labelledby="search-courses" className="space-y-3">
          <h2 id="search-courses" className="text-xl font-semibold">
            {t("Search Courses", "Tìm kiếm khóa học")}
          </h2>
          <form
            className="flex max-w-2xl gap-2"
            onSubmit={(event) => {
              event.preventDefault();
            }}
          >
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                ref={searchInputRef}
                value={search}
                onChange={(event) => {
                  const nextSearch = event.target.value;
                  setSearch(nextSearch);
                  setCoursePage(0);
                  syncHomeUrl(0, courseFilter, nextSearch);
                }}
                className="pl-9 pr-9"
                placeholder={t(
                  "Search enrolled classes by name, code, or lecturer",
                  "Tìm lớp đã ghi danh theo tên, mã lớp hoặc giảng viên",
                )}
              />
              {search.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setCoursePage(0);
                    syncHomeUrl(0, courseFilter, "");
                    searchInputRef.current?.focus();
                  }}
                  aria-label={t("Clear search", "Xóa tìm kiếm")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <Button type="submit">{t("Search", "Tìm kiếm")}</Button>
          </form>
          {trimmedSearch.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
              <span className="text-muted-foreground">
                {t(
                  `Found ${courseItems.length} enrolled course(s) matching "${trimmedSearch}".`,
                  `Tìm thấy ${courseItems.length} khóa học đã ghi danh khớp "${trimmedSearch}".`,
                )}
              </span>
              <Link
                href={allCoursesSearchHref}
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                {t(
                  `Search "${trimmedSearch}" in All Courses →`,
                  `Tìm "${trimmedSearch}" trong Tất cả khóa học →`,
                )}
              </Link>
            </div>
          )}
        </section>
        <section aria-labelledby="my-courses-preview" className="space-y-4">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h2 id="my-courses-preview" className="text-xl font-semibold">
                {t("My Courses", "Khóa học của tôi")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t(
                  "Your enrolled courses and their current status.",
                  "Các khóa học bạn đã ghi danh và trạng thái hiện tại.",
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isStudent && (
                <Button
                  type="button"
                  size="sm"
                  className="bg-teal-600 text-white hover:bg-teal-700"
                  onClick={() => setPasskeyOpen(true)}
                >
                  <KeyRound className="mr-1.5 size-3.5" aria-hidden="true" />
                  {t("Enter Class code", "Nhập mã lớp")}
                </Button>
              )}
              <Button asChild variant="link">
                <Link href="/courses">
                  {t("View all", "Xem tất cả")} <ArrowRight className="size-4" />
                </Link>
              </Button>
            </div>
          </div>
          {(allCourses.some(isArchivedOrQaCourse) || archivedCourses.length > 0) && (
            <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={t("Course status filter", "Lọc trạng thái khóa học")}>
              <Button
                type="button"
                size="sm"
                role="tab"
                aria-selected={courseFilter === "active"}
                variant={courseFilter === "active" ? "default" : "outline"}
                onClick={() => {
                  setCourseFilter("active");
                  setCoursePage(0);
                  syncHomeUrl(0, "active", search);
                }}
              >
                {t("Active", "Đang học")} ({activeCourses.length})
              </Button>
              <Button
                type="button"
                size="sm"
                role="tab"
                aria-selected={courseFilter === "archived"}
                variant={courseFilter === "archived" ? "default" : "outline"}
                onClick={() => {
                  setCourseFilter("archived");
                  setCoursePage(0);
                  syncHomeUrl(0, "archived", search);
                }}
              >
                {t("Archived", "Đã lưu trữ")} ({archivedCourses.length})
              </Button>
            </div>
          )}
          <RequestState query={courses} empty={false}>
            {shown.length ? (
              <div className="space-y-4">
                <CoursesGrid
                  workspaces={shown}
                  view="card"
                  returnTo={currentHomeHref}
                  listScope={LIST_RETURN_SCOPES.HOME}
                />
                <CoursePagination
                  page={safeCoursePage}
                  totalItems={courseItems.length}
                  onPageChange={(nextPage) => {
                    setCoursePage(nextPage);
                    syncHomeUrl(nextPage, courseFilter, search);
                  }}
                  t={t}
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-5 text-sm text-muted-foreground">
                <p>
                  {trimmedSearch
                    ? t(
                        `No enrolled courses match "${trimmedSearch}".`,
                        `Không có khóa học đã ghi danh nào khớp "${trimmedSearch}".`,
                      )
                    : courseFilter === "archived"
                      ? t("No archived courses found.", "Chưa có khóa học đã lưu trữ.")
                      : t("No active enrolled courses right now.", "Hiện chưa có khóa học đang học nào.")}
                </p>
                {trimmedSearch && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSearch("");
                        setCoursePage(0);
                        syncHomeUrl(0, courseFilter, "");
                        searchInputRef.current?.focus();
                      }}
                    >
                      {t("Clear search", "Xóa tìm kiếm")}
                    </Button>
                    <Button asChild size="sm">
                      <Link href={allCoursesSearchHref}>
                        {t(
                          `Search "${trimmedSearch}" in All Courses →`,
                          `Tìm "${trimmedSearch}" trong Tất cả khóa học →`,
                        )}
                      </Link>
                    </Button>
                  </div>
                )}
              </div>
            )}
          </RequestState>
        </section>
      </div>
    </MavisShell>
  );
}

export function MavisCoursesPage() {
  const { t } = useLocale();
  const searchParams = useSearchParams();
  const courses = useApiQuery("workspaces", {});
  const [passkeyOpen, setPasskeyOpen] = useState(false);
  const [courseFilter, setCourseFilter] = useState<"active" | "archived">(() =>
    searchParams.get("filter") === "archived" ? "archived" : "active",
  );
  const [query, setQuery] = useState(() => searchParams.get("q") ?? "");
  const queryInputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<"card" | "list">("card");
  const [sort, setSort] = useState<"ASC" | "DESC">(() =>
    searchParams.get("sort") === "DESC" ? "DESC" : "ASC",
  );
  const [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get("page"), 1) - 1);
  const syncCoursesUrl = (
    nextPageZeroBased: number,
    nextFilter: "active" | "archived",
    nextQuery: string,
    nextSort: "ASC" | "DESC",
  ) => {
    const nextHref = buildUrlWithParams(
      "/courses",
      searchParams,
      {
        page: nextPageZeroBased + 1,
        filter: nextFilter,
        q: nextQuery.trim(),
        sort: nextSort,
      },
      { page: 1, filter: "active", q: "", sort: "ASC" },
    );
    rememberListReturnUrl("courses", nextHref);
    replaceBrowserUrl(nextHref);
  };
  const allCourses = courses.data ?? [];
  const activeCount = useMemo(
    () => allCourses.filter((c) => !isArchivedOrQaCourse(c)).length,
    [allCourses],
  );
  const archivedCount = useMemo(
    () => allCourses.filter((c) => isArchivedOrQaCourse(c)).length,
    [allCourses],
  );
  const sorted = useMemo(
    () =>
      allCourses
        .filter((course) =>
          courseFilter === "archived"
            ? isArchivedOrQaCourse(course)
            : !isArchivedOrQaCourse(course),
        )
        .filter((course) =>
          matchesSearchQuery(query, [
            course.name,
            course.code,
            decodePlainTextEntities(course.description),
            course.createdByName,
          ]),
        )
        .sort((a, b) =>
          sort === "ASC" ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name),
        ),
    [allCourses, courseFilter, query, sort],
  );
  const totalPages = Math.max(1, Math.ceil(sorted.length / COURSES_PER_PAGE));
  const safePage = courses.isSuccess ? Math.min(page, totalPages - 1) : page;
  useEffect(() => {
    if (courses.isSuccess && page > totalPages - 1) {
      const clamped = Math.max(0, totalPages - 1);
      setPage(clamped);
      syncCoursesUrl(clamped, courseFilter, query, sort);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courses.isSuccess, totalPages]);
  const pagedCourses = sorted.slice(safePage * COURSES_PER_PAGE, (safePage + 1) * COURSES_PER_PAGE);
  const currentCoursesHref = buildUrlWithParams(
    "/courses",
    searchParams,
    {
      page: safePage + 1,
      filter: courseFilter,
      q: query.trim(),
      sort,
    },
    { page: 1, filter: "active", q: "", sort: "ASC" },
  );
  useEffect(() => {
    rememberListReturnUrl(LIST_RETURN_SCOPES.COURSES, currentCoursesHref);
  }, [currentCoursesHref]);
  return (
    <MavisShell>
      <div className="space-y-6">
        <PasskeyEnrollmentModal open={passkeyOpen} onClose={() => setPasskeyOpen(false)} />
        <PageTitle
          title={t("My Courses", "Khóa học của tôi")}
          description={t(
            "Continue your enrolled classes or enter a Lecturer Passkey to join a new class.",
            "Tiếp tục học các lớp đã ghi danh hoặc nhập mã Passkey của Giảng viên để tham gia lớp mới.",
          )}
        />
        <section aria-labelledby="course-overview" className="rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="course-overview" className="text-lg font-semibold">
                {t("Course Overview", "Tổng quan khóa học")}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Overview of your enrolled courses.", "Tổng quan các khóa học bạn đã ghi danh.")}
              </p>
            </div>
            <Button
              type="button"
              onClick={() => setPasskeyOpen(true)}
              className="gap-1.5"
            >
              <KeyRound className="size-4" aria-hidden="true" />
              {t("Enter Class code", "Nhập mã lớp")}
            </Button>
          </div>
          <div className="mt-5 flex flex-wrap items-end gap-3 md:flex-nowrap">
            <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium md:min-w-64">
              {t("Search Courses", "Tìm kiếm khóa học")}
              <div className="relative">
                <Input
                  ref={queryInputRef}
                  value={query}
                  onChange={(event) => {
                    const nextQuery = event.target.value;
                    setQuery(nextQuery);
                    setPage(0);
                    syncCoursesUrl(0, courseFilter, nextQuery, sort);
                  }}
                  className={query ? "pr-9" : undefined}
                  placeholder={t("Search enrolled courses", "Tìm trong khóa học đã ghi danh")}
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setPage(0);
                      syncCoursesUrl(0, courseFilter, "", sort);
                      queryInputRef.current?.focus();
                    }}
                    aria-label={t("Clear search", "Xóa tìm kiếm")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              {t("Sort by Course Name", "Sắp xếp theo tên khóa học")}
              <select
                className="h-10 rounded-md border bg-card px-3 text-sm"
                value={sort}
                onChange={(event) => {
                  const nextSort = event.target.value as "ASC" | "DESC";
                  setSort(nextSort);
                  setPage(0);
                  syncCoursesUrl(0, courseFilter, query, nextSort);
                }}
              >
                <option value="ASC">A–Z</option>
                <option value="DESC">Z–A</option>
              </select>
            </label>
            <div className="flex gap-1 rounded-lg border bg-[var(--section-background)] p-1">
              <Button
                type="button"
                size="sm"
                variant={view === "card" ? "default" : "ghost"}
                onClick={() => setView("card")}
              >
                <TableProperties className="size-4" />
                {t("Card", "Thẻ")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={view === "list" ? "default" : "ghost"}
                onClick={() => setView("list")}
              >
                <List className="size-4" />
                {t("List", "Danh sách")}
              </Button>
            </div>
          </div>
        </section>
        <section aria-labelledby="enrolled-courses" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="enrolled-courses" className="text-xl font-semibold">
                {t("Enrolled Courses", "Khóa học đã ghi danh")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("Course information and course status.", "Thông tin và trạng thái khóa học.")}
              </p>
            </div>
            {archivedCount > 0 && (
              <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={t("Course status filter", "Lọc trạng thái khóa học")}>
                <Button
                  type="button"
                  size="sm"
                  role="tab"
                  aria-selected={courseFilter === "active"}
                  variant={courseFilter === "active" ? "default" : "outline"}
                  onClick={() => {
                    setCourseFilter("active");
                    setPage(0);
                    syncCoursesUrl(0, "active", query, sort);
                  }}
                >
                  {t("Active", "Đang học")} ({activeCount})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  role="tab"
                  aria-selected={courseFilter === "archived"}
                  variant={courseFilter === "archived" ? "default" : "outline"}
                  onClick={() => {
                    setCourseFilter("archived");
                    setPage(0);
                    syncCoursesUrl(0, "archived", query, sort);
                  }}
                >
                  {t("Archived", "Đã lưu trữ")} ({archivedCount})
                </Button>
              </div>
            )}
          </div>
          <RequestState query={courses} empty={false}>
            {sorted.length ? (
              <div className="space-y-4">
                <CoursesGrid
                  workspaces={pagedCourses}
                  view={view}
                  returnTo={currentCoursesHref}
                  listScope={LIST_RETURN_SCOPES.COURSES}
                />
                <CoursePagination
                  page={safePage}
                  totalItems={sorted.length}
                  onPageChange={(nextPage) => {
                    setPage(nextPage);
                    syncCoursesUrl(nextPage, courseFilter, query, sort);
                  }}
                  t={t}
                />
              </div>
            ) : (
              <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
                {t(
                  "No enrolled course matches your search.",
                  "Không có khóa học đã ghi danh phù hợp.",
                )}
              </p>
            )}
          </RequestState>
        </section>
      </div>
    </MavisShell>
  );
}

export function AllCoursesPage({ initialQuery = "" }: { initialQuery?: string }) {
  const { t } = useLocale();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get("q") ?? initialQuery);
  const queryInputRef = useRef<HTMLInputElement>(null);
  const [passkeyOpen, setPasskeyOpen] = useState(false);
  const rawCategory = searchParams.get("category")?.toUpperCase();
  const [category, setCategory] = useState<FixedTopicCode | undefined>(
    rawCategory === "JAVA_SPRING" ||
      rawCategory === "CSHARP_DOTNET" ||
      rawCategory === "MICROSERVICES_C4"
      ? rawCategory
      : undefined,
  );
  const rawDifficulty = searchParams.get("difficulty");
  const [difficulty, setDifficulty] = useState<
    "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | undefined
  >(
    rawDifficulty === "BEGINNER" ||
      rawDifficulty === "INTERMEDIATE" ||
      rawDifficulty === "ADVANCED"
      ? rawDifficulty
      : undefined,
  );
  const [sort, setSort] = useState<"NAME" | "NEWEST">(() =>
    searchParams.get("sort") === "NAME" ? "NAME" : "NEWEST",
  );
  const [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get("page"), 1) - 1);
  const searchParamsString = searchParams.toString();
  useEffect(() => {
    const urlQuery = searchParams.get("q") ?? initialQuery;
    setQuery((current) => (current === urlQuery ? current : urlQuery));
  }, [searchParamsString, searchParams, initialQuery]);
  const [backToMyCoursesHref, setBackToMyCoursesHref] = useState("/courses");
  useEffect(() => {
    setBackToMyCoursesHref(
      resolveBackHrefFromScopes({
        returnTo: searchParams.get("returnTo"),
        scopes: [LIST_RETURN_SCOPES.COURSES, LIST_RETURN_SCOPES.HOME],
        fallback: "/courses",
        allowedPrefixes: ["/courses", "/home"],
      }),
    );
  }, [searchParams]);
  const syncAllCoursesUrl = (
    nextPageZeroBased: number,
    nextQuery: string,
    nextCategory: FixedTopicCode | undefined,
    nextDifficulty: "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | undefined,
    nextSort: "NAME" | "NEWEST",
  ) => {
    const nextHref = buildUrlWithParams(
      "/all-courses",
      searchParams,
      {
        page: nextPageZeroBased + 1,
        q: nextQuery.trim(),
        category: nextCategory ?? null,
        difficulty: nextDifficulty ?? null,
        sort: nextSort,
      },
      { page: 1, q: "", sort: "NEWEST" },
    );
    rememberListReturnUrl(LIST_RETURN_SCOPES.ALL_COURSES, nextHref);
    replaceBrowserUrl(nextHref);
  };
  const currentAllCoursesHref = buildUrlWithParams(
    "/all-courses",
    searchParams,
    {
      page: page + 1,
      q: query.trim(),
      category: category ?? null,
      difficulty: difficulty ?? null,
      sort,
    },
    { page: 1, q: "", sort: "NEWEST" },
  );
  useEffect(() => {
    rememberListReturnUrl(LIST_RETURN_SCOPES.ALL_COURSES, currentAllCoursesHref);
  }, [currentAllCoursesHref]);
  const catalog = useApiQuery("catalogCourses", {
    q: query,
    category,
    difficulty,
    sort,
    page,
    size: ALL_COURSES_PER_PAGE,
  });
  const hasActiveFilter = Boolean(query.trim() || category || difficulty);
  const resetFilters = () => {
    setQuery("");
    setCategory(undefined);
    setDifficulty(undefined);
    setPage(0);
    syncAllCoursesUrl(0, "", undefined, undefined, sort);
  };
  return (
    <MavisShell>
      <div className="space-y-6">
        <PasskeyEnrollmentModal open={passkeyOpen} onClose={() => setPasskeyOpen(false)} />
        <div>
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-8 gap-1.5 text-muted-foreground">
            <Link href={backToMyCoursesHref}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t("Back to My Courses", "Quay lại Khóa học của tôi")}
            </Link>
          </Button>
        </div>
        <PageTitle
          title={t("All Courses", "Tất cả khóa học")}
          description={t(
            "Browse public classes, filter by topic or level, and join with a class code.",
            "Khám phá các khóa học đang mở, lọc theo chủ đề hoặc cấp độ và tham gia bằng mã lớp.",
          )}
        />
        <section aria-labelledby="course-search" className="rounded-2xl border bg-card p-4 shadow-[var(--shadow-low)]">
          <h2 id="course-search" className="sr-only">
            {t("Course Search & Filters", "Tìm kiếm và lọc khóa học")}
          </h2>
          <div className="grid items-end gap-3 sm:grid-cols-2 md:grid-cols-[minmax(0,1fr)_11.5rem_9.5rem_9.5rem] lg:grid-cols-[minmax(0,1fr)_12.5rem_11rem_10.5rem]">
            <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
              {t("Search courses", "Tìm kiếm khóa học")}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={queryInputRef}
                  value={query}
                  onChange={(event) => {
                    const nextQuery = event.target.value;
                    setQuery(nextQuery);
                    setPage(0);
                    syncAllCoursesUrl(0, nextQuery, category, difficulty, sort);
                  }}
                  className="h-10 pl-9 pr-9 text-foreground"
                  placeholder={t("Search by name, code, or lecturer", "Tìm theo tên, mã lớp hoặc giảng viên")}
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setPage(0);
                      syncAllCoursesUrl(0, "", category, difficulty, sort);
                      queryInputRef.current?.focus();
                    }}
                    aria-label={t("Clear search", "Xóa tìm kiếm")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </label>
            <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
              {t("Topic", "Chủ đề")}
              <select
                aria-label={t("Topic", "Chủ đề")}
                className="h-10 rounded-md border bg-card px-3 text-sm text-foreground"
                value={category ?? ""}
                onChange={(event) => {
                  const nextCat = (event.target.value || undefined) as FixedTopicCode | undefined;
                  setCategory(nextCat);
                  setPage(0);
                  syncAllCoursesUrl(0, query, nextCat, difficulty, sort);
                }}
              >
                <option value="">{t("All topics", "Tất cả chủ đề")}</option>
                {FIXED_TOPIC_FILTERS.map((topic) => (
                  <option key={topic.value} value={topic.value}>
                    {t(topic.en, topic.vi)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
              {t("Level", "Cấp độ")}
              <select
                aria-label={t("Level", "Cấp độ")}
                className="h-10 rounded-md border bg-card px-3 text-sm text-foreground"
                value={difficulty ?? ""}
                onChange={(event) => {
                  const nextDiff = (event.target.value || undefined) as typeof difficulty;
                  setDifficulty(nextDiff);
                  setPage(0);
                  syncAllCoursesUrl(0, query, category, nextDiff, sort);
                }}
              >
                <option value="">{t("All levels", "Tất cả cấp độ")}</option>
                <option value="BEGINNER">{t("Beginner", "Cơ bản")}</option>
                <option value="INTERMEDIATE">{t("Intermediate", "Trung cấp")}</option>
                <option value="ADVANCED">{t("Advanced", "Nâng cao")}</option>
              </select>
            </label>
            <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
              {t("Sort", "Sắp xếp")}
              <select
                aria-label={t("Sort", "Sắp xếp")}
                className="h-10 rounded-md border bg-card px-3 text-sm text-foreground"
                value={sort}
                onChange={(event) => {
                  const nextSort = event.target.value as "NAME" | "NEWEST";
                  setSort(nextSort);
                  setPage(0);
                  syncAllCoursesUrl(0, query, category, difficulty, nextSort);
                }}
              >
                <option value="NEWEST">{t("Newest", "Mới nhất")}</option>
                <option value="NAME">{t("Name A–Z", "Tên A–Z")}</option>
              </select>
            </label>
          </div>
          {hasActiveFilter && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
              <span>
                {catalog.data
                  ? query.trim()
                    ? t(
                        `${catalog.data.total} course(s) matching "${query.trim()}"`,
                        `${catalog.data.total} khóa học khớp "${query.trim()}"`,
                      )
                    : t(`${catalog.data.total} filtered course(s)`, `${catalog.data.total} khóa học phù hợp`)
                  : ""}
              </span>
              <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={resetFilters}>
                <X className="mr-1 size-3" aria-hidden="true" />
                {t("Reset filters", "Đặt lại bộ lọc")}
              </Button>
            </div>
          )}
        </section>
        <section aria-labelledby="all-courses" className="space-y-4">
          <div className="flex items-end justify-between">
            <div>
              <h2 id="all-courses" className="text-xl font-semibold">
                {t("Available courses", "Danh sách khóa học")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t(
                  "Select a course to continue or enter your class code to enroll.",
                  "Chọn khóa học để tiếp tục học hoặc nhập mã lớp để ghi danh.",
                )}
              </p>
            </div>
            {catalog.data && (
              <p className="text-sm font-medium text-muted-foreground">
                {catalog.data.total} {t("courses", "khóa học")}
              </p>
            )}
          </div>
          <RequestState query={catalog} empty={false}>
            {catalog.data?.items.length ? (
              <div className="space-y-5">
                <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                  {catalog.data.items.map((course) => (
                    <article
                      key={course.workspaceId}
                      className="group flex flex-col rounded-2xl border bg-card p-5 shadow-[var(--shadow-low)] transition-all hover:border-primary/40 hover:shadow-md"
                    >
                      <CourseCover courseId={course.workspaceId} className="rounded-xl" />
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {course.code && (
                          <Badge variant="outline" className="border-primary/25 bg-primary/5 font-mono text-primary">
                            {course.code}
                          </Badge>
                        )}
                        {course.categories.slice(0, 1).map((topic) => (
                          <Badge key={topic} variant="secondary">
                            {topicLabel(topic, t)}
                          </Badge>
                        ))}
                        {course.difficulties.map((level) => (
                          <Badge key={level} variant="outline">
                            {difficultyLabel(level, t)}
                          </Badge>
                        ))}
                      </div>
                      <h3 className="mt-3 text-lg font-semibold tracking-tight">{course.title}</h3>
                      <p className="mt-2 line-clamp-3 flex-1 text-sm leading-6 text-muted-foreground">
                        {decodePlainTextEntities(course.description) ||
                          t(
                            "Structured architecture path with theory and hands-on Labs.",
                            "Lộ trình học kiến trúc gồm lý thuyết và bài thực hành Lab.",
                          )}
                      </p>
                      <p className="mt-3 text-xs text-muted-foreground">
                        {course.labCount}{" "}
                        {course.labCount === 1 ? t("Lab", "bài Lab") : t("Labs", "bài Lab")} ·{" "}
                        {course.lecturerName}
                      </p>
                      {course.enrolled ? (
                        <Button asChild className="mt-5 w-full">
                          <Link
                            href={courseHref(course.workspaceId, currentAllCoursesHref)}
                            onClick={() =>
                              rememberListReturnUrl(
                                LIST_RETURN_SCOPES.ALL_COURSES,
                                currentAllCoursesHref,
                              )
                            }
                          >
                            {t("Continue learning", "Tiếp tục học")}{" "}
                            <ArrowRight className="size-4" />
                          </Link>
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          className="mt-5 w-full"
                          onClick={() => setPasskeyOpen(true)}
                        >
                          <KeyRound className="size-4" aria-hidden="true" />
                          {t("Enroll", "Ghi danh")}
                        </Button>
                      )}
                    </article>
                  ))}
                </div>
                <CoursePagination
                  page={page}
                  pageSize={ALL_COURSES_PER_PAGE}
                  totalItems={catalog.data.total}
                  onPageChange={(nextPage) => {
                    setPage(nextPage);
                    syncAllCoursesUrl(nextPage, query, category, difficulty, sort);
                  }}
                  t={t}
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-5 text-sm text-muted-foreground">
                <p>
                  {t(
                    "No courses match the selected filters.",
                    "Không có khóa học phù hợp với bộ lọc đã chọn.",
                  )}
                </p>
                {hasActiveFilter && (
                  <Button type="button" size="sm" variant="outline" onClick={resetFilters}>
                    {t("Reset filters", "Đặt lại bộ lọc")}
                  </Button>
                )}
              </div>
            )}
          </RequestState>
        </section>
      </div>
    </MavisShell>
  );
}
