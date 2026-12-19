"use client";

import { createContext, useContext } from "react";
import type { ActiveStudentTourState, StudentTourChapter } from "@/lib/guided-tours/student-tour";

export interface StudentTourControllerValue {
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

export const StudentTourContext = createContext<StudentTourControllerValue | null>(null);

export function useStudentTour() {
  return useContext(StudentTourContext);
}
