"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Toaster } from "@/components/ui/sonner";
import { BackendAdapter } from "@/lib/api/backend-adapter";
import { MockAdapter, type MockScenario } from "@/lib/api/mock-adapter";
import type { ApiAdapter } from "@/lib/api/contracts";
import { normalizeError } from "@/lib/errors/api-error";
import { createSessionRecovery } from "@/lib/auth/session-recovery";
import { defaultHomeForRole, isPublicRoute, isRouteAllowedForRole } from "@/lib/auth/route-policy";
import { clearUnscopedAuthStorage, subscribeAuthEvents } from "@/lib/auth/session-sync";
import { StudentGuidedTourProvider } from "@/components/shared/student-guided-tour";
import { NetworkStatusBanner } from "@/components/shared/network-status-banner";
import { ApiContext, SelectionContext } from "./app-context";
export function AppProvider({
  children,
  mode,
  mockScenario = "normal",
}: {
  children: ReactNode;
  mode: "mock" | "backend";
  mockScenario?: MockScenario;
}) {
  const pathname = usePathname();
  const [api] = useState<ApiAdapter>(() =>
    mode === "mock" ? new MockAdapter(mockScenario) : new BackendAdapter(),
  );
  const [client] = useState(() => {
    const queryClient = new QueryClient({
      queryCache: new QueryCache({
        onError: (error, query) => {
          void recover(error, query.queryKey[1]);
        },
      }),
      mutationCache: new MutationCache({
        onError: (error, _variables, _context, mutation) => {
          void recover(error, mutation.options.mutationKey?.[1]);
        },
      }),
      defaultOptions: {
        queries: {
          staleTime: 30000,
          gcTime: 300000,
          retry: (count, error) =>
            count < 2 && ["network", "server", "timeout"].includes(normalizeError(error).kind),
          refetchOnWindowFocus: false,
        },
        mutations: { retry: false },
      },
    });
    const recover = createSessionRecovery(queryClient, api);
    return queryClient;
  });

  // The public homepage must render before workspace selection hydrates.
  if (pathname === "/") {
    return (
      <ApiContext.Provider value={api}>
        <QueryClientProvider client={client}>
          <AuthSyncBridge mode={mode} />
          <NetworkStatusBanner />
          {children}
          <Toaster />
        </QueryClientProvider>
      </ApiContext.Provider>
    );
  }

  return (
    <ApiContext.Provider value={api}>
      <QueryClientProvider client={client}>
        <AuthSyncBridge mode={mode} />
        <NetworkStatusBanner />
        <Suspense fallback={<p className="p-8">Loading workspace…</p>}>
          <UrlSelection mode={mode}>{children}</UrlSelection>
        </Suspense>
        <Toaster />
      </QueryClientProvider>
    </ApiContext.Provider>
  );
}

function AuthSyncBridge({ mode }: { mode: "mock" | "backend" }) {
  const client = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    return subscribeAuthEvents((event) => {
      if (event.type === "LOGOUT") {
        try {
          window.sessionStorage?.setItem("mavis.manualSignOut", "1");
          window.sessionStorage?.removeItem("mavis.sessionExpired");
        } catch {
          // ignore storage errors
        }
        void client.cancelQueries();
        client.clear();
        clearUnscopedAuthStorage();
        client.setQueryData(["api", "session", {}], { user: null });
        if (!isPublicRoute(pathname)) {
          router.replace("/login?signedOut=1");
        }
        return;
      }
      void client.cancelQueries();
      client.clear();
      clearUnscopedAuthStorage();
      void client.invalidateQueries({ queryKey: ["api", "session"] });
      if (
        event.role &&
        !isPublicRoute(pathname) &&
        !isRouteAllowedForRole(pathname, event.role, { mode })
      ) {
        router.replace(defaultHomeForRole(event.role));
      }
    });
  }, [client, mode, pathname, router]);
  return null;
}

function UrlSelection({ mode, children }: { mode: "mock" | "backend"; children: ReactNode }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const projectId = params.get("project") ?? (mode === "mock" ? "sample-checkout" : "");
  const workspaceId =
    params.get("workspace") ?? (mode === "mock" && pathname !== "/workspaces" ? "workspace-1" : "");
  function select(kind: "project" | "workspace", value: string) {
    const next = new URLSearchParams(params.toString());
    for (const key of ["model", "snapshot", "job", "target", "kind"]) next.delete(key);
    if (kind === "workspace") next.delete("project");
    if (value) next.set(kind, value);
    else next.delete(kind);
    router.replace(`${pathname}?${next}`);
  }
  return (
    <SelectionContext.Provider
      value={{
        projectId,
        workspaceId,
        setProjectId: (value) => select("project", value),
        setWorkspaceId: (value) => select("workspace", value),
      }}
    >
      <StudentGuidedTourProvider>{children}</StudentGuidedTourProvider>
    </SelectionContext.Provider>
  );
}
