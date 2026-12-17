import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { PageContainer, SectionHeader } from "@/components/layout/page";
import {
  Accounts,
  AdminStudioSetup,
  Integrations,
  RuntimeProfiles,
  PlatformUsage,
  AdminAnalysisJobs,
  AuditRecords,
} from "@/features/administration/screens";
import { SystemHealth, AdminRuntimeSummary } from "@/features/administration/operations";
import { AdminAnnouncements } from "@/features/administration/announcements";
import { RequireSession } from "@/features/auth/access";
import { RuntimeSessions } from "@/features/runtime/screens";
import { StudioWorkbench } from "@/features/runtime/studio-workbench";
import type { ComponentType } from "react";
const screens: Record<string, { title: string; component: ComponentType }> = {
  users: { title: "User Account List", component: Accounts },
  integrations: { title: "Integration Management", component: Integrations },
  health: { title: "System Health", component: SystemHealth },
  jobs: { title: "Analysis Jobs", component: AdminAnalysisJobs },
  usage: { title: "Platform Usage", component: PlatformUsage },
  "runtime-summary": { title: "Runtime Summary", component: AdminRuntimeSummary },
  audit: { title: "Audit Records", component: AuditRecords },
  profiles: { title: "Runtime Execution Profiles", component: RuntimeProfiles },
  "studio-setup": { title: "Studio Setup", component: AdminStudioSetup },
  "admin-sessions": { title: "Runtime Sessions", component: AdminSessions },
  studio: { title: "MAVIS Studio", component: StudioWorkbench },
  announcements: { title: "Announcement Management", component: AdminAnnouncements },
};
function AdminSessions() {
  return <RuntimeSessions administrative />;
}
export default async function AdminPage({ params }: { params: Promise<{ screen: string }> }) {
  const { screen } = await params;
  if (screen === "accounts") redirect("/administration/users");
  if (screen === "overview") redirect("/administration/health");
  if (screen === "ai-usage") redirect("/administration/profiles");
  const config = screens[screen];
  if (!config) notFound();
  if (screen === "studio") {
    return (
      <RequireSession permission="admin:manage">
        <StudioWorkbench />
      </RequireSession>
    );
  }
  const Screen = config.component;
  const hasAdminBanner = ["health", "users", "studio-setup", "profiles", "audit"].includes(screen);
  return (
    <AppShell scope="global" activeId={screen} pageTitle={config.title} contentVariant="workspace">
      <div className="mx-auto w-full max-w-[1600px]">
        <PageContainer>
          {!hasAdminBanner && (
            <SectionHeader
              title={config.title}
              backHref={screen === "announcements" ? "/administration/health" : undefined}
            />
          )}
          <Screen />
        </PageContainer>
      </div>
    </AppShell>
  );
}
