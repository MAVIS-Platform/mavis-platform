"use client";

import { SectionHeader } from "@/components/layout/page";
import { useSession } from "@/hooks/use-api";
import { defaultLoginDestination } from "@/lib/auth/login-destination";

export function NotificationsHeader() {
  const session = useSession();
  const backHref = defaultLoginDestination(session.data?.user?.role ?? "student");
  return (
    <SectionHeader
      title="Notifications"
      description="Stay up to date with your assignments, projects and account."
      backHref={backHref}
    />
  );
}
