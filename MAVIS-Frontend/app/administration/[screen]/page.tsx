import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { PageContainer, SectionHeader } from "@/components/layout/page";
import { RequireSession } from "@/features/auth/access";
import { DynamicAdminScreen, DynamicAdminStudioWorkbench } from "./dynamic-screens";

const screens: Record<string, string> = {
  users: "User Account List",
  integrations: "Integration Management",
  health: "System Health",
  jobs: "Analysis Jobs",
  usage: "Platform Usage",
  "runtime-summary": "Runtime Summary",
  audit: "Audit Records",
  profiles: "Runtime Execution Profiles",
  "studio-setup": "Studio Setup",
  "admin-sessions": "Runtime Sessions",
  studio: "MAVIS Studio",
  announcements: "Announcement Management",
};

export default async function AdminPage({ params }: { params: Promise<{ screen: string }> }) {
  const { screen } = await params;
  if (screen === "accounts") redirect("/administration/users");
  if (screen === "overview") redirect("/administration/health");
  if (screen === "ai-usage") redirect("/administration/profiles");
  const title = screens[screen];
  if (!title) notFound();
  if (screen === "studio") {
    return (
      <RequireSession permission="admin:manage">
        <DynamicAdminStudioWorkbench />
      </RequireSession>
    );
  }
  const hasAdminBanner = ["health", "users", "studio-setup", "profiles", "audit"].includes(screen);
  return (
    <AppShell scope="global" activeId={screen} pageTitle={title} contentVariant="workspace">
      <div className="mx-auto w-full max-w-[1600px]">
        <PageContainer>
          {!hasAdminBanner && (
            <SectionHeader
              title={title}
              backHref={screen === "announcements" ? "/administration/health" : undefined}
            />
          )}
          <DynamicAdminScreen screen={screen} />
        </PageContainer>
      </div>
    </AppShell>
  );
}
