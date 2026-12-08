import { buildStudioLiveHref } from "@/features/runtime/standalone-studio-live";
import {
  resolveScreenTour,
  type LocalizedText,
  type ScreenTourDefinition,
} from "@/lib/guided-tours/catalog";

export type StudentTourPhaseId = "portal" | "learning" | "labs" | "results";

export interface StudentTourPhase {
  id: StudentTourPhaseId;
  title: LocalizedText;
}

export interface StudentTourChapter {
  id:
    | "student-home"
    | "student-courses"
    | "student-all-courses"
    | "student-roadmap"
    | "student-lesson"
    | "student-quiz"
    | "student-lab-static"
    | "studio-live"
    | "student-lab-submit"
    | "student-submissions"
    | "notifications"
    | "profile";
  phase: StudentTourPhaseId;
  title: LocalizedText;
  summary: LocalizedText;
  requiresCourse?: boolean;
}

export interface StudentTourContextData {
  workspaceId?: string | null;
  firstModuleId?: string | null;
  theoryItemId?: string | null;
  quizItemId?: string | null;
  labAssignmentId?: string | null;
  runtimeLabAssignmentId?: string | null;
  submissionId?: string | null;
  itemKindsById?: Readonly<Record<string, string>>;
}

export interface ActiveStudentTourState {
  mode: "full" | "single";
  chapterId: StudentTourChapter["id"];
  tourId: string;
  stepIndex: number;
  previewNotice?: LocalizedText | null;
}

export const STUDENT_TOUR_PHASES: readonly StudentTourPhase[] = [
  {
    id: "portal",
    title: { en: "1. Portal & Course Enrollment", vi: "1. Cổng học tập & Ghi danh" },
  },
  {
    id: "learning",
    title: { en: "2. Guided Course, Theory & Quiz", vi: "2. Lộ trình, Lý thuyết & Quiz" },
  },
  {
    id: "labs",
    title: { en: "3. Static Studio, 3D Docker Lab & Submit", vi: "3. Kiến trúc, 3D Studio & Nộp bài" },
  },
  {
    id: "results",
    title: { en: "4. Grades, Notifications & Account", vi: "4. Điểm số, Thông báo & Tài khoản" },
  },
] as const;

export const STUDENT_FULL_TOUR_CHAPTERS: readonly StudentTourChapter[] = [
  {
    id: "student-home",
    phase: "portal",
    title: { en: "Home & Global Navigation", vi: "Trang chủ & Thanh điều hướng" },
    summary: {
      en: "Top navigation, EN/VI switch, theme, announcements, search, and quick course resume.",
      vi: "Điều hướng chính, đổi EN/VI, giao diện Sáng/Tối, thông báo hệ thống, tìm kiếm và vào nhanh lớp học.",
    },
  },
  {
    id: "student-courses",
    phase: "portal",
    title: { en: "My Courses & Passkey Join", vi: "Khóa học của tôi & Mã lớp" },
    summary: {
      en: "Enter a Lecturer Class Code (Passkey), search, sort, switch Card/List view, and filter Active/Archived.",
      vi: "Nhập mã lớp (Passkey) để ghi danh, tìm kiếm, sắp xếp, đổi dạng Thẻ/Danh sách và lọc lớp Đang học/Lưu trữ.",
    },
  },
  {
    id: "student-all-courses",
    phase: "portal",
    title: { en: "All Courses Catalog", vi: "Danh mục Tất cả khóa học" },
    summary: {
      en: "Browse public classes by topic (Java/Spring, C#/.NET, Microservices) and difficulty level.",
      vi: "Khám phá các khóa học đang mở theo chủ đề công nghệ và cấp độ (Cơ bản/Trung cấp/Nâng cao).",
    },
  },
  {
    id: "student-roadmap",
    phase: "learning",
    title: { en: "Course Roadmap & Syllabus", vi: "Lộ trình Khóa học & Giáo trình" },
    summary: {
      en: "Track Lab progress, navigate Modules, check unlock gates, Grades tab, and Study Materials.",
      vi: "Theo dõi tiến độ Lab, chọn từng Module, xem điều kiện mở khóa, tab Điểm số và Tài liệu học tập.",
    },
    requiresCourse: true,
  },
  {
    id: "student-lesson",
    phase: "learning",
    title: { en: "Theory & Interactive Diagrams", vi: "Lý thuyết & Sơ đồ tương tác" },
    summary: {
      en: "Read Markdown lessons, inspect C1–C3 interactive diagrams, mark completed, and use Module TOC.",
      vi: "Đọc bài giảng Markdown, tương tác sơ đồ C1–C3, đánh dấu hoàn thành và mở Mục lục Module.",
    },
    requiresCourse: true,
  },
  {
    id: "student-quiz",
    phase: "learning",
    title: { en: "Module Quiz & Quiz Gate", vi: "Trắc nghiệm (Quiz) & Mở khóa Lab" },
    summary: {
      en: "Take timed quizzes, review instant results, retake anytime, and pass >= 70% to unlock Studio Live.",
      vi: "Làm bài trắc nghiệm bấm giờ, xem chấm điểm tức thì, làm lại và đạt >= 70% để mở khóa 3D Studio.",
    },
    requiresCourse: true,
  },
  {
    id: "student-lab-static",
    phase: "labs",
    title: { en: "Static Studio, Reverse-BFS & AI Tutor", vi: "Static Studio, Reverse-BFS & Trợ lý AI" },
    summary: {
      en: "Audit Lens focus chips, C1–C3 & Dependency Graph, 3E code evidence, impact analysis, and MAVIS AI.",
      vi: "Bộ lọc Audit Lens, sơ đồ C1–C3 & Đồ thị phụ thuộc, bằng chứng 3E, tác động Reverse-BFS và MAVIS AI.",
    },
    requiresCourse: true,
  },
  {
    id: "studio-live",
    phase: "labs",
    title: { en: "3D Studio Live (Docker Lab)", vi: "3D Studio Live (Phòng Lab Docker)" },
    summary: {
      en: "Run real Docker microservices, lock blind diagnosis/predictions, scale/throttle, capture snapshots/video & seal receipt.",
      vi: "Chạy container Docker thật, khóa chẩn đoán/dự đoán, điều khiển Start/Stop/Scale/CPU, chụp Snapshot/Video & đóng gói biên nhận.",
    },
    requiresCourse: true,
  },
  {
    id: "student-lab-submit",
    phase: "labs",
    title: { en: "Written Assignment & Submission", vi: "Bài tập tự luận & Nộp bài" },
    summary: {
      en: "Verify attached Studio evidence & media, write auto-saved reflection, submit, and revise if requested.",
      vi: "Kiểm tra ảnh/video Studio đính kèm, viết bài tự luận tự lưu nháp, nộp bài và chỉnh sửa nếu cần.",
    },
    requiresCourse: true,
  },
  {
    id: "student-submissions",
    phase: "results",
    title: { en: "Submissions, Grades & Feedback", vi: "Bài nộp, Điểm số & Nhận xét" },
    summary: {
      en: "Filter submissions by class, track 10-scale scores, open frozen dossiers, and download verified snapshots.",
      vi: "Lọc bài nộp theo lớp, theo dõi điểm thang 10, mở hồ sơ chi tiết nhận xét giảng viên và tải ảnh minh chứng.",
    },
  },
  {
    id: "notifications",
    phase: "results",
    title: { en: "Notifications Center", vi: "Trung tâm Thông báo" },
    summary: {
      en: "Filter unread updates by activity type, mark all read, and jump directly to graded feedback.",
      vi: "Lọc thông báo chưa đọc theo loại hoạt động, đánh dấu tất cả đã đọc và đi thẳng tới kết quả chấm.",
    },
  },
  {
    id: "profile",
    phase: "results",
    title: { en: "Profile, Avatar & Security", vi: "Hồ sơ, Ảnh đại diện & Bảo mật" },
    summary: {
      en: "Upload/crop avatar photo, check learning counters, set default EN/VI language, and change password.",
      vi: "Tải/cắt ảnh đại diện, xem thống kê học tập, đặt ngôn ngữ mặc định EN/VI và đổi mật khẩu bảo mật.",
    },
  },
] as const;

export const STUDENT_TOUR_ACTIVE_STORAGE_KEY = "mavis.student-tour.active.v1";

export function studentTourCompletedStorageKey(userId?: string | null): string {
  return `mavis.student-tour.completed.v1:${userId || "anon"}`;
}

export function getStudentChapterById(
  chapterId: string | null | undefined,
): StudentTourChapter | null {
  if (!chapterId) return null;
  return STUDENT_FULL_TOUR_CHAPTERS.find((chapter) => chapter.id === chapterId) ?? null;
}

export function getStudentChapterIndex(chapterId: string | null | undefined): number {
  if (!chapterId) return -1;
  return STUDENT_FULL_TOUR_CHAPTERS.findIndex((chapter) => chapter.id === chapterId);
}

export function getTourForStudentChapter(
  chapterId: StudentTourChapter["id"],
): ScreenTourDefinition | null {
  return resolveScreenTour(chapterId);
}

/** Detect which student chapter & screen tour correspond to the current route. */
export function resolveCurrentStudentScreen(
  pathname: string,
  searchParams: { get(key: string): string | null },
  context?: StudentTourContextData,
): { chapterId: StudentTourChapter["id"]; tourId: string } {
  const path = (pathname || "/home").replace(/\/+$/, "") || "/";
  if (path === "/home") return { chapterId: "student-home", tourId: "student-home" };
  if (path === "/courses") return { chapterId: "student-courses", tourId: "student-courses" };
  if (path === "/all-courses") {
    return { chapterId: "student-all-courses", tourId: "student-all-courses" };
  }
  if (path === "/roadmap") {
    const itemId = searchParams.get("item");
    if (itemId) {
      const kind = context?.itemKindsById?.[itemId];
      if (kind === "QUIZ" || /^lab-quiz:/i.test(itemId) || /quiz/i.test(itemId)) {
        return { chapterId: "student-quiz", tourId: "student-quiz" };
      }
      return { chapterId: "student-lesson", tourId: "student-lesson" };
    }
    return { chapterId: "student-roadmap", tourId: "student-roadmap" };
  }
  if (path === "/lab") {
    const step = Number(searchParams.get("step") || "1");
    if (step === 3) {
      return { chapterId: "student-lab-submit", tourId: "student-lab-submit" };
    }
    if (step === 2) {
      return { chapterId: "studio-live", tourId: "studio-live" };
    }
    return { chapterId: "student-lab-static", tourId: "student-lab-static" };
  }
  if (path === "/studio-live") {
    return { chapterId: "studio-live", tourId: "studio-live" };
  }
  if (path === "/submissions") {
    return { chapterId: "student-submissions", tourId: "student-submissions" };
  }
  if (path.startsWith("/submissions/")) {
    return { chapterId: "student-submissions", tourId: "submission-review" };
  }
  if (path === "/notifications") {
    return { chapterId: "notifications", tourId: "notifications" };
  }
  if (path === "/profile") {
    return { chapterId: "profile", tourId: "profile" };
  }
  return { chapterId: "student-home", tourId: "student-home" };
}

export interface ChapterDestination {
  href: string | null;
  previewNotice?: LocalizedText;
}

/** Resolve the live route for a student tour chapter, or a clear read-only overview notice if prerequisites are missing. */
export function resolveChapterDestination(
  chapterId: StudentTourChapter["id"],
  context: StudentTourContextData,
): ChapterDestination {
  const ws = context.workspaceId?.trim() || "";
  const mod = context.firstModuleId?.trim() || "";
  const theoryItem = context.theoryItemId?.trim() || "";
  const quizItem = context.quizItemId?.trim() || "";
  const labId = context.labAssignmentId?.trim() || "";
  const runtimeLabId = context.runtimeLabAssignmentId?.trim() || labId;

  switch (chapterId) {
    case "student-home":
      return { href: "/home" };
    case "student-courses":
      return { href: "/courses" };
    case "student-all-courses":
      return { href: "/all-courses" };
    case "student-roadmap":
      if (!ws) {
        return {
          href: null,
          previewNotice: {
            en: "You have not enrolled in any class yet. Enter a Lecturer Passkey in My Courses to open your live Course Roadmap — previewing how this screen works below.",
            vi: "Bạn chưa ghi danh lớp học nào. Hãy nhập mã lớp (Passkey) ở trang Khóa học của tôi để mở Lộ trình khóa học thực tế — dưới đây là hướng dẫn tổng quan tính năng này.",
          },
        };
      }
      return {
        href: mod
          ? `/roadmap?workspace=${encodeURIComponent(ws)}&module=${encodeURIComponent(mod)}`
          : `/roadmap?workspace=${encodeURIComponent(ws)}`,
      };
    case "student-lesson":
      if (!ws) {
        return {
          href: null,
          previewNotice: {
            en: "Enroll in a class via Passkey to open published Theory lessons and Interactive Diagrams — previewing the Lesson Reader guide below.",
            vi: "Ghi danh vào một lớp học bằng mã lớp để mở bài Lý thuyết và Sơ đồ tương tác — dưới đây là hướng dẫn chi tiết khu vực đọc bài.",
          },
        };
      }
      if (!theoryItem) {
        return {
          href: mod
            ? `/roadmap?workspace=${encodeURIComponent(ws)}&module=${encodeURIComponent(mod)}`
            : `/roadmap?workspace=${encodeURIComponent(ws)}`,
          previewNotice: {
            en: "This class does not have a published Theory reading item yet. Here is how Theory Reading & Interactive Diagrams work once your lecturer publishes lessons.",
            vi: "Lớp học này hiện chưa có bài Lý thuyết được công bố. Dưới đây là hướng dẫn cách học Lý thuyết & Sơ đồ tương tác khi giảng viên mở bài.",
          },
        };
      }
      return {
        href: `/roadmap?workspace=${encodeURIComponent(ws)}&item=${encodeURIComponent(theoryItem)}`,
      };
    case "student-quiz":
      if (!ws) {
        return {
          href: null,
          previewNotice: {
            en: "Enroll in a class via Passkey to attempt Module Quizzes — previewing how timed Quizzes and Quiz Gates work below.",
            vi: "Ghi danh lớp học bằng mã lớp để làm bài Trắc nghiệm — dưới đây là hướng dẫn chi tiết cách làm Quiz và mở khóa Lab.",
          },
        };
      }
      if (!quizItem) {
        return {
          href: mod
            ? `/roadmap?workspace=${encodeURIComponent(ws)}&module=${encodeURIComponent(mod)}`
            : `/roadmap?workspace=${encodeURIComponent(ws)}`,
          previewNotice: {
            en: "No unlocked Module Quiz was found in this class yet. Here is how timed Quizzes and Quiz Gates work when published.",
            vi: "Hiện chưa tìm thấy bài Quiz đang mở trong lớp này. Dưới đây là hướng dẫn cách làm Quiz bấm giờ và cổng mở khóa Lab.",
          },
        };
      }
      return {
        href: `/roadmap?workspace=${encodeURIComponent(ws)}&item=${encodeURIComponent(quizItem)}`,
      };
    case "student-lab-static":
      if (!ws || !labId) {
        return {
          href: null,
          previewNotice: {
            en: "No unlocked Lab is available in your enrolled classes yet. Here is what you can do inside Step 1 Static Studio (C1–C3, Dependency Graph, Reverse-BFS & MAVIS AI).",
            vi: "Hiện chưa có bài Lab nào đang mở khóa trong lớp của bạn. Dưới đây là hướng dẫn chi tiết Bước 1 Static Studio (Sơ đồ C1–C3, Đồ thị phụ thuộc, Reverse-BFS & Trợ lý AI).",
          },
        };
      }
      return {
        href: `/lab?workspace=${encodeURIComponent(ws)}&assignment=${encodeURIComponent(labId)}&step=1`,
      };
    case "studio-live":
      if (!ws || !runtimeLabId) {
        return {
          href: null,
          previewNotice: {
            en: "No unlocked 3D Studio Live Lab is available yet. Here is how you will run real Docker containers, lock predictions, capture Snapshots/Video, and seal receipts in MAVIS Studio.",
            vi: "Hiện chưa có bài Lab 3D Studio Live đang mở. Dưới đây là hướng dẫn toàn bộ công cụ chạy Docker thật, khóa dự đoán, chụp Snapshot/Video và đóng gói biên nhận trong MAVIS Studio.",
          },
        };
      }
      return {
        href: buildStudioLiveHref({
          workspaceId: ws,
          assignmentId: runtimeLabId,
          mode: "student",
          returnTo: `/roadmap?workspace=${encodeURIComponent(ws)}`,
        }),
      };
    case "student-lab-submit":
      if (!ws || !labId) {
        return {
          href: null,
          previewNotice: {
            en: "No active Lab is open for submission yet. Here is how Written Assignment, Studio Media Gallery, Submit, and Revise work in Step 3.",
            vi: "Hiện chưa có bài Lab đang mở để nộp. Dưới đây là hướng dẫn khu vực Bài tập tự luận, bộ ảnh/video Studio, Nộp bài và Chỉnh sửa ở Bước 3.",
          },
        };
      }
      return {
        href: `/lab?workspace=${encodeURIComponent(ws)}&assignment=${encodeURIComponent(labId)}&step=3`,
      };
    case "student-submissions":
      return { href: "/submissions" };
    case "notifications":
      return { href: "/notifications" };
    case "profile":
      return { href: "/profile" };
  }
}

export function loadCompletedStudentChapters(userId?: string | null): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(studentTourCompletedStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validIds = new Set<string>(STUDENT_FULL_TOUR_CHAPTERS.map((c) => c.id));
    return Array.from(new Set(parsed.filter((item): item is string => typeof item === "string" && validIds.has(item))));
  } catch {
    return [];
  }
}

export function saveCompletedStudentChapters(
  userId: string | null | undefined,
  completedIds: readonly string[],
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      studentTourCompletedStorageKey(userId),
      JSON.stringify(Array.from(new Set(completedIds))),
    );
  } catch {
    // Ignore private-browsing or quota storage errors
  }
}

export function loadActiveStudentTour(): ActiveStudentTourState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STUDENT_TOUR_ACTIVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveStudentTourState> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.mode !== "full" && parsed.mode !== "single") return null;
    if (!getStudentChapterById(parsed.chapterId)) return null;
    if (typeof parsed.tourId !== "string" || !resolveScreenTour(parsed.tourId)) return null;
    const stepIndex =
      typeof parsed.stepIndex === "number" && Number.isInteger(parsed.stepIndex) && parsed.stepIndex >= 0
        ? parsed.stepIndex
        : 0;
    return {
      mode: parsed.mode,
      chapterId: parsed.chapterId as StudentTourChapter["id"],
      tourId: parsed.tourId,
      stepIndex,
      ...(parsed.previewNotice ? { previewNotice: parsed.previewNotice } : {}),
    };
  } catch {
    return null;
  }
}

export function saveActiveStudentTour(state: ActiveStudentTourState | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!state) {
      window.sessionStorage.removeItem(STUDENT_TOUR_ACTIVE_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(STUDENT_TOUR_ACTIVE_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore private-browsing or quota storage errors
  }
}
