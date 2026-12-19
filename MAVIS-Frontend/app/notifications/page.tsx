import { AppShell } from "@/components/app-shell";
import { PageContainer } from "@/components/layout/page";
import { NotificationCenter } from "@/features/notifications/inbox";
import { NotificationsHeader } from "./notifications-header";
export default function Notifications() {
  return (
    <AppShell scope="global" pageTitle="Notifications" contentVariant="workspace">
      <div className="mx-auto w-full max-w-4xl">
        <PageContainer>
          <NotificationsHeader />
          <NotificationCenter />
        </PageContainer>
      </div>
    </AppShell>
  );
}
