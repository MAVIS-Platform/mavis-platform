"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";

function ScreenSkeleton() {
  return (
    <div className="space-y-4 p-6" aria-busy="true" aria-label="Loading screen">
      <div className="h-8 w-56 animate-pulse rounded-md bg-muted" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div className="h-36 animate-pulse rounded-lg bg-muted/70" />
        <div className="h-36 animate-pulse rounded-lg bg-muted/70" />
        <div className="h-36 animate-pulse rounded-lg bg-muted/70" />
      </div>
    </div>
  );
}

const load = (factory: () => Promise<ComponentType>) =>
  dynamic(factory, { loading: ScreenSkeleton });

export const DynamicFeatureScreens: Record<string, ComponentType> = {
  "project-overview": load(() =>
    import("@/features/projects/screens").then((m) => m.ProjectOverview),
  ),
  snapshots: load(() =>
    import("@/features/projects/screens").then((m) => m.SourceSnapshots),
  ),
  "analysis-history": load(() =>
    import("@/features/projects/screens").then((m) => m.AnalysisHistory),
  ),
  model: load(() =>
    import("@/features/architecture/model-editor").then((m) => m.ModelEditor),
  ),
  diagrams: load(() =>
    import("@/routes/architecture").then((m) => m.ArchitectureWorkspace),
  ),
  compare: load(() =>
    import("@/features/architecture/model-editor").then((m) => m.CompareModels),
  ),
  "runtime-config": load(() =>
    import("@/features/runtime/screens").then((m) => m.RuntimeConfiguration),
  ),
  scenarios: load(() =>
    import("@/features/runtime/screens").then((m) => m.RuntimeScenarios),
  ),
  sessions: load(() =>
    import("@/features/runtime/screens").then((m) => m.RuntimeSessions),
  ),
  workspaces: load(() =>
    import("@/features/workspaces/screens").then((m) => m.Workspaces),
  ),
  "workspace-overview": load(() =>
    import("@/features/workspaces/screens").then((m) => m.WorkspaceOverview),
  ),
  members: load(() =>
    import("@/features/workspaces/screens").then((m) => m.WorkspaceMembers),
  ),
  assignments: load(() =>
    import("@/features/assignments/screens").then((m) => m.Assignments),
  ),
  "lab-authoring": load(() =>
    import("@/features/assignments/lab-authoring").then((m) => m.LabAuthoring),
  ),
  "theory-library": load(() =>
    import("@/features/workspaces/theory-library").then((m) => m.TheoryLibrary),
  ),
  references: load(() =>
    import("@/features/workspaces/screens").then((m) => m.ReferenceVersions),
  ),
  "interactive-diagrams": load(() =>
    import("@/features/workspaces/screens").then((m) => m.InteractiveDiagrams),
  ),
  submissions: load(() =>
    import("@/features/submissions/screens").then((m) => m.Submissions),
  ),
  courses: load(() =>
    import("@/features/courses/mavis-pages").then((m) => m.MavisCoursesPage),
  ),
  roadmap: load(() =>
    import("@/features/courses/screens").then((m) => m.CourseRoadmap),
  ),
  lab: load(() =>
    import("@/features/courses/screens").then((m) => m.LabWorkspace),
  ),
  studio: load(() =>
    import("@/features/runtime/studio-workbench").then((m) => m.StudioWorkbench),
  ),
  "studio-live": load(() =>
    import("@/features/runtime/standalone-studio-live").then((m) => m.StandaloneStudioLive),
  ),
};

export function DynamicFeatureScreen({ screen }: { screen: string }) {
  const Screen = DynamicFeatureScreens[screen];
  if (!Screen) return null;
  return <Screen />;
}

export const DynamicArchitectureDiagrams = dynamic(
  () => import("@/routes/architecture").then((m) => m.ArchitectureWorkspace),
  { loading: ScreenSkeleton },
);

export const DynamicStudioWorkbench = dynamic(
  () => import("@/features/runtime/studio-workbench").then((m) => m.StudioWorkbench),
  { loading: ScreenSkeleton },
);

export const DynamicStandaloneStudioLive = dynamic(
  () => import("@/features/runtime/standalone-studio-live").then((m) => m.StandaloneStudioLive),
  { loading: ScreenSkeleton },
);

export const DynamicCoursesPage = dynamic(
  () => import("@/features/courses/mavis-pages").then((m) => m.MavisCoursesPage),
  { loading: ScreenSkeleton },
);

export const DynamicProjectSelector = dynamic(
  () => import("@/features/projects/components").then((m) => m.ProjectSelector),
);

export const DynamicImportSnapshotAction = dynamic(
  () => import("@/features/projects/components").then((m) => m.ImportSnapshotAction),
);

export const DynamicWorkspaceSelector = dynamic(
  () => import("@/features/workspaces/components").then((m) => m.WorkspaceSelector),
);
