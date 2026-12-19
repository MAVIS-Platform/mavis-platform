"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";

function AdminScreenSkeleton() {
  return (
    <div className="space-y-4 p-6" aria-busy="true" aria-label="Loading screen">
      <div className="h-8 w-56 animate-pulse rounded-md bg-muted" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="h-28 animate-pulse rounded-lg bg-muted/70" />
        <div className="h-28 animate-pulse rounded-lg bg-muted/70" />
        <div className="h-28 animate-pulse rounded-lg bg-muted/70" />
        <div className="h-28 animate-pulse rounded-lg bg-muted/70" />
      </div>
    </div>
  );
}

const load = (factory: () => Promise<ComponentType>) =>
  dynamic(factory, { loading: AdminScreenSkeleton });

export const DynamicAdminScreens: Record<string, ComponentType> = {
  users: load(() => import("@/features/administration/screens").then((m) => m.Accounts)),
  integrations: load(() =>
    import("@/features/administration/screens").then((m) => m.Integrations),
  ),
  health: load(() => import("@/features/administration/operations").then((m) => m.SystemHealth)),
  jobs: load(() => import("@/features/administration/screens").then((m) => m.AdminAnalysisJobs)),
  usage: load(() => import("@/features/administration/screens").then((m) => m.PlatformUsage)),
  "runtime-summary": load(() =>
    import("@/features/administration/operations").then((m) => m.AdminRuntimeSummary),
  ),
  audit: load(() => import("@/features/administration/screens").then((m) => m.AuditRecords)),
  profiles: load(() => import("@/features/administration/screens").then((m) => m.RuntimeProfiles)),
  "studio-setup": load(() =>
    import("@/features/administration/screens").then((m) => m.AdminStudioSetup),
  ),
  "admin-sessions": load(() =>
    import("@/features/runtime/screens").then(
      (m) => function AdminSessions() {
        return <m.RuntimeSessions administrative />;
      },
    ),
  ),
  studio: load(() => import("@/features/runtime/studio-workbench").then((m) => m.StudioWorkbench)),
  announcements: load(() =>
    import("@/features/administration/announcements").then((m) => m.AdminAnnouncements),
  ),
};

export function DynamicAdminScreen({ screen }: { screen: string }) {
  const Screen = DynamicAdminScreens[screen];
  if (!Screen) return null;
  return <Screen />;
}

export const DynamicAdminStudioWorkbench = dynamic(
  () => import("@/features/runtime/studio-workbench").then((m) => m.StudioWorkbench),
  { loading: AdminScreenSkeleton },
);
