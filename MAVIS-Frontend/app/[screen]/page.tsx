import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { RequireSession } from "@/features/auth/access";
import { PageContainer, SectionHeader } from "@/components/layout/page";
import {
  DynamicArchitectureDiagrams,
  DynamicCoursesPage,
  DynamicFeatureScreen,
  DynamicImportSnapshotAction,
  DynamicProjectSelector,
  DynamicStandaloneStudioLive,
  DynamicStudioWorkbench,
  DynamicWorkspaceSelector,
} from "./dynamic-screens";

const screens: Record<
  string,
  {
    title: string;
    scope: "global" | "project" | "workspace";
    selector?: "project" | "workspace";
  }
> = {
  "project-overview": { title: "Project Overview", scope: "project", selector: "project" },
  snapshots: { title: "Source Snapshots", scope: "project", selector: "project" },
  "analysis-history": { title: "Analysis History", scope: "project", selector: "project" },
  model: { title: "Architecture Model Editor", scope: "project", selector: "project" },
  diagrams: { title: "Architecture Diagrams", scope: "project" },
  compare: { title: "Compare Model Versions", scope: "project", selector: "project" },
  "runtime-config": { title: "Runtime Configuration", scope: "project", selector: "project" },
  scenarios: { title: "Runtime Scenarios", scope: "project", selector: "project" },
  sessions: { title: "Runtime Sessions", scope: "project", selector: "project" },
  workspaces: { title: "My Workspaces", scope: "global" },
  "workspace-overview": { title: "Workspace Overview", scope: "workspace", selector: "workspace" },
  members: { title: "Workspace Members", scope: "workspace", selector: "workspace" },
  assignments: { title: "Labs & Quiz Studio", scope: "workspace", selector: "workspace" },
  "lab-authoring": { title: "Lab Creation", scope: "workspace", selector: "workspace" },
  "theory-library": { title: "Theory Library", scope: "workspace", selector: "workspace" },
  references: { title: "Reference Source Versions", scope: "workspace", selector: "workspace" },
  "interactive-diagrams": {
    title: "Interactive Diagram Preview",
    scope: "workspace",
    selector: "workspace",
  },
  submissions: { title: "My Submissions / Assignment Submissions", scope: "global" },
  courses: { title: "My Courses", scope: "global" },
  roadmap: { title: "Course Roadmap", scope: "workspace" },
  lab: { title: "Lab Workspace", scope: "workspace" },
  studio: { title: "MAVIS Studio", scope: "global" },
  "studio-live": { title: "MAVIS Studio Live", scope: "global" },
};

export default async function FeaturePage({ params }: { params: Promise<{ screen: string }> }) {
  const { screen } = await params;
  const config = screens[screen];
  if (!config) notFound();
  // The three student-facing catalog pages own their MAVIS top navigation.
  // Course roadmap and Lab routes deliberately remain inside the existing shell.
  if (screen === "courses") return <DynamicCoursesPage />;
  if (screen === "studio")
    return (
      <RequireSession allowedRoles={["lecturer", "admin"]} redirectOnForbidden>
        <DynamicStudioWorkbench />
      </RequireSession>
    );
  if (screen === "studio-live") return <DynamicStandaloneStudioLive />;
  if (screen === "diagrams")
    return (
      <AppShell scope="project" activeId="diagrams" pageTitle={config.title}>
        <DynamicArchitectureDiagrams title={config.title} mode="diagram" />
      </AppShell>
    );
  const selfContainedShellScreens = new Set([
    "courses",
    "workspaces",
    "roadmap",
    "workspace-overview",
    "theory-library",
    "assignments",
    "lab-authoring",
    "interactive-diagrams",
    "submissions",
    "members",
    "lab",
  ]);
  const isSelfContained = selfContainedShellScreens.has(screen);
  return (
    <AppShell
      scope={config.scope}
      activeId={screen}
      pageTitle={config.title}
      contentVariant={screen === "workspaces" || isSelfContained ? "workspace" : "standard"}
    >
      <PageContainer>
        {!isSelfContained && (
          <SectionHeader
            title={config.title}
            actions={screen === "snapshots" ? <DynamicImportSnapshotAction /> : undefined}
          />
        )}
        {config.selector === "project" && <DynamicProjectSelector />}
        {config.selector === "workspace" && !isSelfContained && <DynamicWorkspaceSelector />}
        <DynamicFeatureScreen screen={screen} />
      </PageContainer>
    </AppShell>
  );
}
