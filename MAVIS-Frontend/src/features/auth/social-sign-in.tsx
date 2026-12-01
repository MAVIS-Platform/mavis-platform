"use client";

import { useEffect, useRef, useState } from "react";
import { useApiMutation } from "@/hooks/use-api";
import { ErrorState } from "@/components/shared/request-state";
import { useLocale } from "@/lib/i18n/locale-context";
import type { AppRole } from "@/types/domain";

type GoogleApi = {
  accounts: {
    id: {
      initialize: (config: {
        client_id: string;
        callback: (response: { credential: string }) => void;
      }) => void;
      renderButton: (element: HTMLElement, options: Record<string, unknown>) => void;
      cancel: () => void;
    };
  };
};

type AuthConfig = {
  googleClientId: string | null;
  githubClientId: string | null;
};

function GoogleMark() {
  return (
    <svg className="size-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.14-4.06 1.14-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.28a12 12 0 0 0 0 10.76l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.1C6.23 6.88 8.88 4.77 12 4.77Z"
      />
    </svg>
  );
}

function GithubMark() {
  return (
    <svg className="size-5 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55 0-.27-.01-1.16-.02-2.11-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.02 1.75 2.69 1.24 3.35.95.1-.74.4-1.24.73-1.53-2.55-.29-5.23-1.28-5.23-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11.02 11.02 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

const circleButtonClass =
  "relative flex size-10 items-center justify-center rounded-full border border-slate-300 bg-white text-foreground shadow-2xs transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-slate-400 hover:bg-slate-50 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-40 dark:border-border/80 dark:bg-background/60 dark:hover:border-foreground/30 dark:hover:bg-muted/80";

export function SocialSignIn({
  onSignedIn,
  nextPath,
  compact = false,
}: {
  onSignedIn: (session: { user: { role: AppRole } | null }) => Promise<void>;
  nextPath?: string | null;
  compact?: boolean;
}) {
  const { t } = useLocale();
  const googleOverlay = useRef<HTMLDivElement>(null);
  const callback = useRef(onSignedIn);
  callback.current = onSignedIn;

  const googleLogin = useApiMutation("googleSignIn");
  const action = useRef(googleLogin);
  action.current = googleLogin;

  const submitting = useRef(false);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [googleReady, setGoogleReady] = useState(false);
  const [googleFailed, setGoogleFailed] = useState(false);
  const [googleEngaged, setGoogleEngaged] = useState(false);
  const [supportsHover, setSupportsHover] = useState(true);
  const [githubPending, setGithubPending] = useState(false);

  useEffect(() => {
    setSupportsHover(window.matchMedia?.("(hover: hover)")?.matches ?? true);
  }, []);

  useEffect(() => {
    let live = true;
    void fetch("/api/auth-config")
      .then((r) => r.json())
      .then((value: AuthConfig) => {
        if (!live) return;
        setConfig({
          googleClientId: value.googleClientId ?? null,
          githubClientId: value.githubClientId ?? null,
        });
      })
      .catch(() => {
        if (live) {
          setConfig({ googleClientId: null, githubClientId: null });
          setGoogleFailed(true);
        }
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const clientId = config?.googleClientId;
    if (!clientId) return;
    let live = true;
    let observer: MutationObserver | null = null;
    let boundIframe: HTMLIFrameElement | null = null;

    const getReadyGoogleId = () => {
      const api = (window as unknown as { google?: Partial<GoogleApi> }).google?.accounts?.id;
      return api && typeof api.initialize === "function" && typeof api.renderButton === "function"
        ? api
        : null;
    };

    const clampOverlay = (container: HTMLElement) => {
      for (const child of Array.from(container.children)) {
        if (child instanceof HTMLElement) {
          child.style.width = "40px";
          child.style.height = "40px";
          child.style.margin = "0";
          child.style.overflow = "hidden";
          child.style.opacity = "0";
        }
      }
      const iframe = container.querySelector("iframe");
      if (iframe) {
        iframe.style.width = "40px";
        iframe.style.height = "40px";
        iframe.style.maxWidth = "40px";
        iframe.style.maxHeight = "40px";
        iframe.style.margin = "0";
        iframe.style.border = "0";
        iframe.style.opacity = "0";
        iframe.style.background = "transparent";
        iframe.style.colorScheme = "light";
        if (boundIframe !== iframe) {
          boundIframe = iframe;
          iframe.addEventListener(
            "load",
            () => {
              if (live) setGoogleReady(true);
            },
            { once: true },
          );
          iframe.addEventListener(
            "error",
            () => {
              if (live) setGoogleFailed(true);
            },
            { once: true },
          );
        }
      }
    };

    const mountGoogle = () => {
      if (!live || !googleOverlay.current) return;
      const googleId = getReadyGoogleId();
      if (!googleId) {
        setGoogleFailed(true);
        return;
      }
      try {
        googleOverlay.current.innerHTML = "";
        googleId.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (submitting.current || !live) return;
            submitting.current = true;
            try {
              const session = await action.current.mutateAsync({ idToken: response.credential });
              if (live) await callback.current(session);
            } catch {
              /* Error shown below. */
            } finally {
              submitting.current = false;
            }
          },
        });
        // Render Google's official circular icon button cleanly and keep the cross-origin iframe
        // optically transparent (`opacity: 0`) inside an exact 40x40 bounds so Chromium never
        // composites an opaque dark OOPIF rectangle around the button while preserving pointer clicks.
        googleId.renderButton(googleOverlay.current, {
          type: "icon",
          shape: "circle",
          size: "large",
          theme: "outline",
        });
        clampOverlay(googleOverlay.current);
        observer?.disconnect();
        observer = new MutationObserver(() => {
          if (live && googleOverlay.current) clampOverlay(googleOverlay.current);
        });
        observer.observe(googleOverlay.current, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["style"],
        });
      } catch {
        if (live) setGoogleFailed(true);
      }
    };

    const onLoad = () => mountGoogle();
    const onError = () => {
      if (live) setGoogleFailed(true);
    };

    if (getReadyGoogleId()) {
      mountGoogle();
    } else {
      // Reuse a singleton GSI script tag: removing and re-injecting gsi/client corrupts Google's internal state.
      let script = document.querySelector<HTMLScriptElement>(
        'script#mavis-google-gsi, script[src="https://accounts.google.com/gsi/client"]',
      );
      if (!script) {
        script = document.createElement("script");
        script.id = "mavis-google-gsi";
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", onLoad, { once: true });
      script.addEventListener("error", onError, { once: true });
      return () => {
        live = false;
        observer?.disconnect();
        script?.removeEventListener("load", onLoad);
        script?.removeEventListener("error", onError);
        try {
          getReadyGoogleId()?.cancel();
        } catch {
          // Ignore GSI cleanup errors on unmount.
        }
      };
    }

    return () => {
      live = false;
      observer?.disconnect();
      try {
        getReadyGoogleId()?.cancel();
      } catch {
        // Ignore GSI cleanup errors on unmount.
      }
    };
  }, [config?.googleClientId]);

  const googleEnabled = Boolean(config?.googleClientId);
  const githubEnabled = Boolean(config?.githubClientId);
  const busy = googleLogin.isPending || githubPending;
  const showGoogleOverlay = googleReady && !googleFailed && (!supportsHover || googleEngaged);
  const githubHref = nextPath
    ? `/api/auth/github/start?next=${encodeURIComponent(nextPath)}`
    : "/api/auth/github/start";

  function startGithub() {
    if (!githubEnabled || busy) return;
    setGithubPending(true);
    window.location.assign(githubHref);
  }

  return (
    <div className={compact ? "mt-3.5 space-y-2.5" : "mt-6 space-y-4"}>
      <div className="flex items-center gap-3 text-xs font-medium text-muted-foreground">
        <span className="h-px flex-1 bg-slate-300 dark:bg-border/70" />
        <span>{t("Or continue with", "Hoặc tiếp tục với")}</span>
        <span className="h-px flex-1 bg-slate-300 dark:bg-border/70" />
      </div>

      <div className="flex items-start justify-center gap-5">
        <div className="flex flex-col items-center gap-1">
          {googleEnabled ? (
            <div
              className={`${circleButtonClass} isolate overflow-hidden [clip-path:circle(50%)] bg-white focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-card dark:border-white/80 ${
                busy ? "pointer-events-none opacity-40" : "cursor-pointer"
              }`}
              title={t("Continue with Google", "Tiếp tục với Google")}
              tabIndex={0}
              onPointerEnter={() => setGoogleEngaged(true)}
              onPointerLeave={() => setGoogleEngaged(false)}
              onFocus={() => setGoogleEngaged(true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setGoogleEngaged(false);
                }
              }}
            >
              <GoogleMark />
              <div
                ref={googleOverlay}
                data-no-translate
                aria-label={t("Continue with Google", "Tiếp tục với Google")}
                style={{ colorScheme: "light" }}
                className={
                  showGoogleOverlay
                    ? "absolute inset-0 flex size-10 items-center justify-center overflow-hidden rounded-full opacity-0 [&>div]:!m-0 [&>div]:!h-10 [&>div]:!w-10 [&>div]:!overflow-hidden [&_iframe]:!m-0 [&_iframe]:!h-10 [&_iframe]:!w-10 [&_iframe]:!max-h-10 [&_iframe]:!max-w-10 [&_iframe]:!border-0 [&_iframe]:!bg-transparent [&_iframe]:!opacity-0"
                    : "pointer-events-none invisible absolute inset-0 size-10 overflow-hidden opacity-0 [&>div]:!m-0 [&>div]:!h-10 [&>div]:!w-10 [&_iframe]:!m-0 [&_iframe]:!h-10 [&_iframe]:!w-10 [&_iframe]:!opacity-0"
                }
              />
            </div>
          ) : (
            <button
              type="button"
              className={circleButtonClass}
              aria-label={t("Continue with Google", "Tiếp tục với Google")}
              disabled
              title={t("Google sign-in is not configured", "Đăng nhập Google chưa được cấu hình")}
            >
              <GoogleMark />
            </button>
          )}
          <span className="text-xs font-medium text-muted-foreground">Google</span>
        </div>

        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            className={circleButtonClass}
            aria-label={t("Continue with GitHub", "Tiếp tục với GitHub")}
            disabled={!githubEnabled || busy}
            onClick={startGithub}
            title={
              githubEnabled
                ? t("Continue with GitHub", "Tiếp tục với GitHub")
                : t("GitHub sign-in is not configured", "Đăng nhập GitHub chưa được cấu hình")
            }
          >
            <GithubMark />
          </button>
          <span className="text-xs font-medium text-muted-foreground">GitHub</span>
        </div>
      </div>

      {busy && (
        <p role="status" className="text-center text-xs font-medium text-muted-foreground">
          {githubPending
            ? t("Redirecting to GitHub…", "Đang chuyển đến GitHub…")
            : t("Signing in with Google…", "Đang đăng nhập bằng Google…")}
        </p>
      )}
      {googleLogin.isError && <ErrorState error={googleLogin.error} />}
      {googleFailed && googleEnabled && (
        <p role="alert" className="text-center text-xs text-destructive">
          {t(
            "Google sign-in could not load. Use GitHub or email sign-in.",
            "Không thể tải nút Google. Hãy dùng GitHub hoặc email.",
          )}
        </p>
      )}
    </div>
  );
}
