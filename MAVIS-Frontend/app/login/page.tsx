"use client";
import Link from "next/link";
import { loginDestination } from "@/lib/auth/login-destination";
import { broadcastAuthEvent, clearUnscopedAuthStorage } from "@/lib/auth/session-sync";
import { SocialSignIn } from "@/features/auth/social-sign-in";
import { LoginBackground } from "@/features/auth/login-background";
import { normalizeError, publicErrorCode } from "@/lib/errors/api-error";
import { contracts } from "@/lib/api/contracts";
import {
  focusFirstInvalidField,
  resolveLocalizedMessage,
  type LocalizedMessage,
} from "@/lib/errors/error-messages";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  GitBranch,
  Layers3,
  LoaderCircle,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { useApi, useApiMutation } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppearanceSelector } from "@/components/appearance-selector";
import { LocaleSwitchButton, useLocale } from "@/lib/i18n/locale-context";
import { MavisLogo } from "@/components/mavis-logo";
import { ErrorState } from "@/components/shared/request-state";
import type { AppRole } from "@/types/domain";
export default function LoginPage() {
  const { locale = "en", t } = useLocale();
  const activeLocale = locale === "vi" ? "vi" : "en";
  const api = useApi();
  const login = useApiMutation("mockLogin", { suppressToast: true });
  const real = useApiMutation("signIn", { suppressToast: true });
  const client = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    email?: LocalizedMessage | undefined;
    password?: LocalizedMessage | undefined;
  }>({});
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [rateLimitRemaining, setRateLimitRemaining] = useState(0);
  const submitting = useRef(false);

  useEffect(() => {
    if (rateLimitRemaining <= 0) return;
    const timer = window.setTimeout(
      () => setRateLimitRemaining((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [rateLimitRemaining]);

  const emailErrorText = fieldErrors.email
    ? resolveLocalizedMessage(fieldErrors.email, activeLocale, t)
    : "";
  const passwordErrorText = fieldErrors.password
    ? resolveLocalizedMessage(fieldErrors.password, activeLocale, t)
    : "";
  const finish = async (session: { user: { id?: string; role: AppRole } | null }) => {
    await client.cancelQueries();
    client.clear();
    clearUnscopedAuthStorage();
    client.setQueryData(["api", "session", {}], session);
    broadcastAuthEvent({
      type: "LOGIN",
      userId: session.user?.id ?? null,
      role: session.user?.role ?? null,
    });
    const nextParam = params.get("next");
    const destination = await loginDestination(nextParam, session.user?.role ?? "student", api);
    // Full navigation ensures the fresh HttpOnly session cookie bypasses stale App Router cache.
    window.location.replace(destination);
  };
  async function sample(role: AppRole) {
    if (submitting.current) return;
    submitting.current = true;
    try {
      await finish(await login.mutateAsync({ role }));
    } catch {
      /* Error is shown below. */
    } finally {
      submitting.current = false;
    }
  }
  async function signInWith(targetEmail: string, targetPassword: string) {
    if (submitting.current || rateLimitRemaining > 0) return;
    const trimmedEmail = targetEmail.trim();
    const nextFieldErrors: { email?: LocalizedMessage; password?: LocalizedMessage } = {};
    if (!trimmedEmail) {
      nextFieldErrors.email = { en: "Enter your email.", vi: "Vui lòng nhập email." };
    } else if (trimmedEmail.length > 255) {
      nextFieldErrors.email = {
        en: "Email must be 255 characters or fewer.",
        vi: "Email không vượt quá 255 ký tự.",
      };
    } else if (!contracts.signIn.input.shape.email.safeParse(trimmedEmail).success) {
      nextFieldErrors.email = {
        en: "Enter a valid email address.",
        vi: "Email không đúng định dạng.",
      };
    }
    if (!targetPassword) {
      nextFieldErrors.password = {
        en: "Enter your password.",
        vi: "Vui lòng nhập mật khẩu.",
      };
    } else if (targetPassword.length > 100) {
      nextFieldErrors.password = {
        en: "Password must be 100 characters or fewer.",
        vi: "Mật khẩu không vượt quá 100 ký tự.",
      };
    }
    if (nextFieldErrors.email || nextFieldErrors.password) {
      real.reset?.();
      setBannerDismissed(true);
      setFieldErrors(nextFieldErrors);
      focusFirstInvalidField(
        [
          nextFieldErrors.email ? "login-email" : "",
          nextFieldErrors.password ? "login-password" : "",
        ].filter(Boolean),
      );
      return;
    }
    setBannerDismissed(false);
    setFieldErrors({});
    setEmail(trimmedEmail);
    setPassword(targetPassword);
    submitting.current = true;
    try {
      const session = await real.mutateAsync({ email: trimmedEmail, password: targetPassword });
      setPassword("");
      await finish(session);
    } catch (error) {
      const failure = normalizeError(error);
      if (failure.kind === "rate-limit") {
        setRateLimitRemaining(failure.retryAfter ?? 60);
      }
      const serverFields = failure.fieldErrors;
      if (serverFields) {
        setFieldErrors({
          ...(serverFields["email"] ? { email: serverFields["email"] } : {}),
          ...(serverFields["password"] ? { password: serverFields["password"] } : {}),
        });
      }
      /* Keep input for correction. */
    } finally {
      submitting.current = false;
    }
  }
  async function signIn() {
    await signInWith(email, password);
  }
  return (
    <div className="relative isolate flex min-h-dvh flex-col bg-[#E8EEF5] text-foreground dark:bg-background">
      <LoginBackground />
      <header className="mx-auto flex w-full max-w-7xl shrink-0 items-center justify-between gap-4 px-4 py-2 sm:px-8">
        <div className="flex min-w-0 items-center gap-3.5">
          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 rounded-lg border-slate-300 bg-white/90 px-2.5 text-xs font-medium text-foreground shadow-2xs hover:bg-white dark:border-border dark:bg-card/80 dark:hover:bg-card"
          >
            <Link href="/">
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              {t("Back to home", "Quay lại trang chủ")}
            </Link>
          </Button>
          <span className="h-4 w-px shrink-0 bg-slate-300 dark:bg-border" aria-hidden="true" />
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2 rounded-lg transition-opacity hover:opacity-90"
            aria-label={t("MAVIS home", "Trang chủ MAVIS")}
          >
            <MavisLogo className="h-9 w-9 shrink-0" />
            <span className="hidden text-sm font-bold tracking-widest text-foreground sm:inline">
              MAVIS
            </span>
          </Link>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <LocaleSwitchButton />
          <AppearanceSelector />
        </div>
      </header>
      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-6 px-4 py-1 sm:px-8 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-10">
        <section className="hidden self-center lg:block">
          <h1 className="max-w-lg text-[1.75rem] font-bold leading-[1.12] tracking-tight text-foreground xl:text-[2.05rem]">
            {t("Visualize services in 3D.", "Trực quan hóa hệ thống 3D.")}
            <br />
            <span className="text-primary">
              {t("Prove real change impact.", "Kiểm chứng tác động thực.")}
            </span>
          </h1>
          <p className="mt-2 max-w-lg text-[13px] leading-5 text-foreground/80">
            {t(
              "Run real Docker microservice stacks, stream live OpenTelemetry traces, and verify fault propagation directly on an interactive 3D stage.",
              "Vận hành cụm microservice trên Docker thật, quan sát OpenTelemetry trực tiếp và kiểm chứng lan truyền sự cố ngay trên sân khấu 3D tương tác.",
            )}
          </p>
          <StudioStagePreview />
          <div className="mt-2.5 grid grid-cols-3 gap-3 border-t border-slate-300/80 pt-2.5 dark:border-border">
            {[
              {
                icon: Layers3,
                title: t("Explore", "Khám phá"),
                text: t("Static C1–C3 & AI", "Kiến trúc tĩnh C1–C3 & AI"),
              },
              {
                icon: GitBranch,
                title: t("Explain", "Giải thích"),
                text: t("Theory & Module Quiz", "Lý thuyết & Trắc nghiệm"),
              },
              {
                icon: ShieldCheck,
                title: t("Experience", "Trải nghiệm"),
                text: t("Live Docker Studio", "MAVIS Studio Docker thật"),
              },
            ].map((item) => (
              <div key={item.title} className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <item.icon className="size-3.5" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-foreground">{item.title}</p>
                  <p className="text-[11px] leading-snug text-foreground/75">{item.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
        <section
          className="mx-auto w-full min-w-0 max-w-md rounded-2xl border border-slate-300 bg-white p-5 shadow-[0_14px_38px_-14px_rgba(15,23,42,0.18)] dark:border-slate-700/80 dark:bg-card dark:shadow-[0_20px_48px_-20px_rgba(0,0,0,0.65)] sm:p-6"
          aria-labelledby="login-title"
        >
          <div className="mb-3.5">
            <h2 id="login-title" className="text-balance text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {t("Sign in", "Đăng nhập")}
            </h2>
            <p className="mt-0.5 text-xs text-foreground/75 sm:text-sm">
              {t("Continue to MAVIS.", "Tiếp tục vào MAVIS.")}
            </p>
          </div>
          {(() => {
            const oauthCode = publicErrorCode(params.get("oauthError"));
            if (!oauthCode || bannerDismissed) return null;
            return (
              <div
                role="alert"
                className="mb-5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-3 text-sm text-destructive"
              >
                {resolveLocalizedMessage({ code: oauthCode }, activeLocale, t)}
              </div>
            );
          })()}
          {params.get("expired") === "1" && !bannerDismissed && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm text-amber-950 dark:text-amber-200"
            >
              {t(
                "Your session expired. Sign in again to continue.",
                "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.",
              )}
            </div>
          )}
          {(params.get("signedOut") === "1" ||
            params.get("verified") === "1" ||
            params.get("reset") === "1") && (
            <div
              role="status"
              className="mb-6 flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-3 text-sm"
            >
              <Check size={16} className="shrink-0 text-primary" />
              {params.get("verified") === "1"
                ? t(
                    "Email verified. You can sign in now.",
                    "Email đã được xác minh. Bạn có thể đăng nhập ngay.",
                  )
                : params.get("reset") === "1"
                  ? t(
                      "Password updated. Sign in with your new password.",
                      "Mật khẩu đã được cập nhật. Hãy đăng nhập với mật khẩu mới.",
                    )
                  : t("You’re signed out.", "Bạn đã đăng xuất.")}
            </div>
          )}
          {api.mode === "mock" ? (
            <div className="space-y-4">
              <p className="rounded-lg border bg-muted/50 p-3 text-sm text-muted-foreground">
                {t(
                  "Sample preview · choose a demo account:",
                  "Bản xem thử · chọn nhanh 1 trong 3 tài khoản mẫu:",
                )}
              </p>
              <div className="grid gap-2">
                {([
                  {
                    role: "lecturer" as const,
                    label: t(
                      "👨‍🏫 Java Lecturer · gv.java@mavis.edu.vn",
                      "👨‍🏫 Giảng viên Java · gv.java@mavis.edu.vn",
                    ),
                    hint: t(
                      "Owns JAVA-MS-2026 (6 Modules · Quiz · Essay · Passkey JAVA2026)",
                      "Sở hữu môn JAVA-MS-2026 (6 Chương · Quiz · Tự luận · Passkey JAVA2026)",
                    ),
                  },
                  {
                    role: "student" as const,
                    label: t(
                      "🎓 Java Student · sv.java@mavis.edu.vn",
                      "🎓 Sinh viên Java · sv.java@mavis.edu.vn",
                    ),
                    hint: t(
                      "Enrolled in JAVA-MS-2026 · Sequential 6-module learning",
                      "Đã ghi danh JAVA-MS-2026 · Học tuần tự 6 Chương",
                    ),
                  },
                  {
                    role: "admin" as const,
                    label: t(
                      "🛡️ System Admin · admin@mavis.edu.vn",
                      "🛡️ Quản trị viên · admin@mavis.edu.vn",
                    ),
                    hint: t(
                      "Manage users, roles & system configuration",
                      "Quản lý tài khoản, phân quyền & cấu hình hệ thống",
                    ),
                  },
                ]).map((item) => (
                  <Button
                    key={item.role}
                    type="button"
                    variant="outline"
                    className="h-auto flex-col items-start gap-0.5 px-3 py-2.5 text-left"
                    disabled={login.isPending}
                    onClick={() => void sample(item.role)}
                  >
                    <span className="font-semibold text-foreground">{item.label}</span>
                    <span className="text-[11px] font-normal text-muted-foreground">{item.hint}</span>
                  </Button>
                ))}
              </div>
              {login.isError && <ErrorState error={login.error} />}
            </div>
          ) : (
            <form
              method="post"
              noValidate
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!real.isPending) void signIn();
              }}
              aria-busy={real.isPending}
            >
              <div className="space-y-1">
                <label htmlFor="login-email" className="text-xs font-semibold text-foreground sm:text-sm">
                  Email 
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-foreground/60" />
                  <Input
                    id="login-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    maxLength={255}
                    required
                    aria-invalid={Boolean(emailErrorText)}
                    aria-describedby={emailErrorText ? "login-email-error" : undefined}
                    placeholder="you@example.com"
                    className={`h-10 bg-slate-50/70 pl-10 text-foreground dark:bg-background/60 ${
                      emailErrorText ? "border-destructive ring-1 ring-destructive/30" : "border-slate-300 dark:border-border"
                    }`}
                    value={email}
                    disabled={real.isPending}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
                      real.reset?.();
                      setBannerDismissed(true);
                    }}
                  />
                </div>
                {emailErrorText && (
                  <p id="login-email-error" role="alert" className="text-xs text-destructive">
                    {emailErrorText}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="login-password" className="text-xs font-semibold text-foreground sm:text-sm">
                    {t("Password", "Mật khẩu")}
                  </label>
                  <Link
                    href="/auth/forgot-password"
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    {t("Forgot password?", "Quên mật khẩu?")}
                  </Link>
                </div>
                <div className="relative">
                  <Input
                    id="login-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    maxLength={100}
                    required
                    aria-invalid={Boolean(passwordErrorText)}
                    aria-describedby={passwordErrorText ? "login-password-error" : undefined}
                    placeholder={t("Enter your password", "Nhập mật khẩu của bạn")}
                    className={`h-10 bg-slate-50/70 pr-11 text-foreground dark:bg-background/60 ${
                      passwordErrorText ? "border-destructive ring-1 ring-destructive/30" : "border-slate-300 dark:border-border"
                    }`}
                    value={password}
                    disabled={real.isPending}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
                      real.reset?.();
                      setBannerDismissed(true);
                    }}
                  />
                  <button
                    type="button"
                    className="absolute right-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-foreground/65 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={
                      showPassword
                        ? t("Hide password", "Ẩn mật khẩu")
                        : t("Show password", "Hiện mật khẩu")
                    }
                    aria-pressed={showPassword}
                    disabled={real.isPending}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
                {passwordErrorText && (
                  <p id="login-password-error" role="alert" className="text-xs text-destructive">
                    {passwordErrorText}
                  </p>
                )}
              </div>
              {real.isError && !emailErrorText && !passwordErrorText && (
                <div className="space-y-2">
                  <ErrorState error={real.error} />
                  {normalizeError(real.error).code === "LOGIN_VERIFICATION" && (
                    <p className="text-center text-xs text-foreground/75">
                      <Link
                        href={
                          email.trim()
                            ? `/auth/verify?email=${encodeURIComponent(email.trim())}`
                            : "/auth/verify"
                        }
                        className="font-semibold text-primary hover:underline"
                      >
                        {t("Verify your email now →", "Xác minh email ngay →")}
                      </Link>
                    </p>
                  )}
                </div>
              )}
              <Button
                className="mt-1 h-10 w-full rounded-xl text-sm font-semibold transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]"
                disabled={real.isPending || rateLimitRemaining > 0}
                type="submit"
              >
                {real.isPending ? (
                  <>
                    <LoaderCircle className="animate-spin" />
                    {t("Signing in…", "Đang đăng nhập…")}
                  </>
                ) : rateLimitRemaining > 0 ? (
                  t(`Try again in ${rateLimitRemaining}s`, `Thử lại sau ${rateLimitRemaining} giây`)
                ) : (
                  <>
                    {t("Sign in", "Đăng nhập")}
                    <ArrowRight size={17} />
                  </>
                )}
              </Button>
            </form>
          )}
          {api.mode === "backend" && (
            <>
              <SocialSignIn compact onSignedIn={finish} nextPath={params.get("next")} />
              <p className="mt-3 text-center text-xs text-foreground/75 sm:text-[13px]">
                {t("No account?", "Chưa có tài khoản?")}{" "}
                <Link href="/auth/register" className="font-semibold text-primary hover:underline">
                  {t("Sign up", "Đăng ký")}
                </Link>
              </p>
            </>
          )}
        </section>
      </main>
      <footer className="shrink-0 px-4 py-1.5 text-center text-[11px] font-medium text-foreground/65">
        {t(
          "MAVIS · Microservices Architecture Visualization",
          "MAVIS · Trực quan hóa Kiến trúc Microservices",
        )}
      </footer>
    </div>
  );
}
function StudioStagePreview() {
  const { t } = useLocale();
  return (
    <figure className="mt-3.5 overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-md dark:border-border/90 dark:bg-card/95">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-border/70 dark:bg-muted/40">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground/90">
          <span className="size-2 rounded-full bg-emerald-500" aria-hidden="true" />
          <span>{t("MAVIS Studio 3D · Live Runtime", "MAVIS Studio 3D · Thực hành trực tiếp")}</span>
        </div>
        <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold text-foreground/70">
          <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 dark:border-border dark:bg-background/70">Docker</span>
          <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 dark:border-border dark:bg-background/70">OTel</span>
          <span className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-primary">
            SHA-256
          </span>
        </div>
      </div>

      {/* Real MAVIS Studio 3D stage (Gateway -> Services -> Database), tag-free and compact for 1366x768 fit */}
      <div className="relative aspect-[16/8.6] w-full overflow-hidden bg-slate-100 dark:bg-[#070d1a]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/homepage/login-studio-light.webp"
          alt={t(
            "Real MAVIS Studio 3D stage showing API Gateway, microservices, and database in light theme",
            "Sân khấu 3D thật của MAVIS Studio hiển thị API Gateway, microservices và database ở chế độ sáng",
          )}
          className="block h-full w-full object-cover object-center dark:hidden"
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/homepage/login-studio-dark.webp"
          alt={t(
            "Real MAVIS Studio 3D stage showing API Gateway, microservices, and database in dark theme",
            "Sân khấu 3D thật của MAVIS Studio hiển thị API Gateway, microservices và database ở chế độ tối",
          )}
          className="hidden h-full w-full object-cover object-center dark:block"
        />
      </div>
    </figure>
  );
}
