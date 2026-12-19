"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useSession } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import { cn } from "@/lib/utils";
import {
  StudentTourContext,
  useStudentTour,
  type StudentTourControllerValue,
} from "./student-tour-context";

const AUTH_EXEMPT_PREFIXES = ["/login", "/auth", "/design-system"];
const STUDENT_TOUR_CHAPTER_COUNT = 12;

function isAuthExemptPath(pathname: string): boolean {
  if (!pathname || pathname === "/") return true;
  return AUTH_EXEMPT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

const LazyStudentGuidedTourRuntime = dynamic(
  () =>
    import("./student-guided-tour-runtime").then((mod) => ({
      default: mod.StudentGuidedTourRuntime,
    })),
  { ssr: false },
);

function StudentGuidedTourGate({
  onControllerChange,
}: {
  onControllerChange: (value: StudentTourControllerValue | null) => void;
}) {
  const pathname = usePathname() || "/home";
  const session = useSession();
  const shouldMountRuntime =
    session.data?.user?.role === "student" && !isAuthExemptPath(pathname);

  useEffect(() => {
    if (!shouldMountRuntime) {
      onControllerChange(null);
    }
  }, [shouldMountRuntime, onControllerChange]);

  return shouldMountRuntime ? (
    <LazyStudentGuidedTourRuntime onControllerChange={onControllerChange} />
  ) : null;
}

export function StudentGuidedTourProvider({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const [controller, setController] = useState<StudentTourControllerValue | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <StudentTourContext.Provider value={controller}>
      {children}
      {mounted ? <StudentGuidedTourGate onControllerChange={setController} /> : null}
    </StudentTourContext.Provider>
  );
}

export { useStudentTour };

/** Compact header button to launch the Full Student Guided Tour Hub. Renders only for Student role. */
export function StudentTourTrigger({ className }: { className?: string | undefined }) {
  const { t } = useLocale();
  const tour = useStudentTour();
  if (!tour?.isStudent) return null;

  const doneCount = tour.completedChapters.length;

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-tour-hub-trigger
      onClick={() => tour.setHubOpen(true)}
      aria-label={t("Student Guided Tour", "Hướng dẫn sử dụng cho sinh viên")}
      title={t(
        `Student Guided Tour (${doneCount}/${STUDENT_TOUR_CHAPTER_COUNT} completed)`,
        `Hướng dẫn đầy đủ cho sinh viên (${doneCount}/${STUDENT_TOUR_CHAPTER_COUNT} phần đã xem)`,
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
