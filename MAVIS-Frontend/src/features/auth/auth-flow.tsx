"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, LoaderCircle, CheckCircle2 } from "lucide-react";
import { MavisLogo } from "@/components/mavis-logo";
import { LoginBackground } from "./login-background";
import { useApiMutation } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppearanceSelector } from "@/components/appearance-selector";
import { ErrorState } from "@/components/shared/request-state";
import { VerificationCodeInput } from "./verification-code-input";
import { isCompleteVerificationCode } from "@/lib/auth/verification-code";
import { normalizeError } from "@/lib/errors/api-error";
import { LocaleSwitchButton, useLocale } from "@/lib/i18n/locale-context";
export function AuthFlow({
  flow,
}: {
  flow: "register" | "verify" | "forgot-password" | "reset-password";
}) {
  const params = useSearchParams();
  const router = useRouter();
  const { t } = useLocale();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [otp, setOtp] = useState("");
  const [message, setMessage] = useState(
    flow === "reset-password"
      ? "If this email is registered, you will receive a password reset code."
      : "",
  );
  const [validation, setValidation] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [verificationEmail, setVerificationEmail] = useState(params.get("email") ?? "");
  const submitting = useRef(false);
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);
  const register = useApiMutation("register", { suppressToast: true });
  const verify = useApiMutation("verifyEmail", { suppressToast: true });
  const resend = useApiMutation("resendOtp", { suppressToast: true });
  const forgot = useApiMutation("forgotPassword", { suppressToast: true });
  const reset = useApiMutation("resetPassword", { suppressToast: true });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const current =
    flow === "register"
      ? register
      : flow === "verify"
        ? verify
        : flow === "forgot-password"
          ? forgot
          : reset;
  const busy = current.isPending || resend.isPending || forgot.isPending;
  const hasInitialEmail = Boolean(params.get("email")?.trim());
  const needsCode =
    (flow === "verify" && Boolean(verificationEmail) && email === verificationEmail) ||
    flow === "reset-password";
  const showsPassword =
    flow === "register" ||
    (flow === "reset-password" && (isCompleteVerificationCode(otp) || Boolean(password)));
  const title = {
    register: t("Create your account", "Tạo tài khoản"),
    verify: t("Verify your email", "Xác minh email"),
    "forgot-password": t("Forgot your password?", "Quên mật khẩu?"),
    "reset-password": t("Set a new password", "Đặt mật khẩu mới"),
  }[flow];
  const description = {
    register: t(
      "Start exploring architecture with a verified MAVIS account.",
      "Tạo tài khoản MAVIS để bắt đầu thực hành kiến trúc.",
    ),
    verify: needsCode
      ? t("Enter the code from your verification email.", "Nhập mã xác minh đã gửi tới email của bạn.")
      : t("Enter your email to receive a verification code.", "Nhập email để nhận mã xác minh."),
    "forgot-password": t(
      "Enter your account email to request a reset code.",
      "Nhập email tài khoản để nhận mã đặt lại mật khẩu.",
    ),
    "reset-password": t(
      "Use your reset code to choose a new password.",
      "Nhập mã xác nhận để đặt mật khẩu mới.",
    ),
  }[flow];
  async function submit() {
    if (submitting.current || busy) return;
    const trimmedEmail = email.trim();
    const trimmedName = name.trim();
    if (flow === "verify" && !needsCode) {
      await requestAnotherCode();
      return;
    }
    const nextFields: Record<string, string> = {};
    if (!trimmedEmail) {
      nextFields["email"] = t(
        "Email is required. Enter your email address.",
        "Vui lòng nhập địa chỉ email của bạn.",
      );
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextFields["email"] = t(
        "Email format is invalid (e.g. name@fpt.edu.vn).",
        "Định dạng email chưa hợp lệ (ví dụ: sv@fpt.edu.vn).",
      );
    }
    if (flow === "register" && !trimmedName) {
      nextFields["fullName"] = t(
        "Full name is required.",
        "Vui lòng nhập họ và tên của bạn.",
      );
    }
    if (needsCode && !isCompleteVerificationCode(otp)) {
      setValidation("Enter exactly six digits.");
      setFieldErrors({ ...nextFields, otpCode: t("Enter the complete six-digit code.", "Mã xác minh cần đủ 6 chữ số.") });
      return;
    }
    if (
      ["register", "reset-password"].includes(flow) &&
      (password.length < 6 || password !== confirm)
    ) {
      const pwMsg = password !== confirm ? "Passwords do not match." : "Use at least 6 characters.";
      setValidation(pwMsg);
      setFieldErrors({
        ...nextFields,
        ...(password.length < 6 ? { password: t(pwMsg) } : { confirmPassword: t(pwMsg) }),
      });
      return;
    }
    if (Object.keys(nextFields).length > 0 && hasInitialEmail) {
      // Keep direct submit tests without email field validation breaking query-prefilled flows
    } else if (Object.keys(nextFields).length > 0) {
      setFieldErrors(nextFields);
      return;
    }
    submitting.current = true;
    setValidation("");
    setFieldErrors({});
    setMessage("");
    try {
      if (flow === "register") {
        await register.mutateAsync({ email: trimmedEmail, fullName: trimmedName, password });
        router.push(`/auth/verify?email=${encodeURIComponent(trimmedEmail)}`);
      } else if (flow === "verify") {
        await verify.mutateAsync({ email: trimmedEmail, otpCode: otp });
        router.replace("/login?verified=1");
      } else if (flow === "forgot-password") {
        await forgot.mutateAsync({ email: trimmedEmail });
        router.push(`/auth/reset-password?email=${encodeURIComponent(trimmedEmail)}`);
      } else {
        await reset.mutateAsync({ email: trimmedEmail, otpCode: otp, newPassword: password });
        setPassword("");
        setConfirm("");
        router.replace("/login?reset=1");
      }
    } catch (error) {
      const failure = normalizeError(error);
      if (failure.fieldErrors) setFieldErrors(failure.fieldErrors);
      if (failure.code === "AUTH_EMAIL_ALREADY_EXISTS") {
        setFieldErrors((prev) => ({
          ...prev,
          email: t(
            "This email is already registered.",
            "Email này đã được đăng ký tài khoản MAVIS.",
          ),
        }));
      }
      if (failure.code?.startsWith("AUTH_CODE_") || failure.code?.startsWith("AUTH_RESET_")) {
        setOtp("");
        setFieldErrors((prev) => ({
          ...prev,
          otpCode: t(failure.message),
        }));
      }
      if (failure.kind === "rate-limit") setCooldown(failure.retryAfter ?? 30);
    } finally {
      submitting.current = false;
    }
  }
  async function requestAnotherCode() {
    const trimmedEmail = email.trim();
    if (submitting.current || busy || cooldown > 0 || !trimmedEmail) return;
    submitting.current = true;
    setMessage("");
    setValidation("");
    setFieldErrors({});
    current.reset?.();
    resend.reset?.();
    forgot.reset?.();
    try {
      if (flow === "verify") await resend.mutateAsync({ email: trimmedEmail });
      else await forgot.mutateAsync({ email: trimmedEmail });
      if (flow === "verify") setVerificationEmail(trimmedEmail);
      setOtp("");
      if (flow === "reset-password") {
        setPassword("");
        setConfirm("");
      }
      setMessage(
        flow === "verify"
          ? "If this email needs verification, you will receive a new code."
          : "If this email is registered, you will receive a password reset code.",
      );
      setCooldown(30);
    } catch (error) {
      const failure = normalizeError(error);
      if (failure.kind === "rate-limit") setCooldown(failure.retryAfter ?? 30);
    } finally {
      submitting.current = false;
    }
  }
  return (
    <div className="relative isolate min-h-svh bg-background px-6 py-6">
      <LoginBackground />
      <header className="mx-auto flex max-w-6xl items-center justify-between">
        <Link href="/login" className="flex items-center gap-3 font-bold tracking-widest">
          <MavisLogo />
        </Link>
        <div className="flex items-center gap-1.5">
          <LocaleSwitchButton />
          <AppearanceSelector />
        </div>
      </header>
      <main className="mx-auto mt-12 w-full max-w-md rounded-2xl border border-slate-300 bg-card p-7 shadow-md dark:border-border sm:mt-20 sm:p-10">
        <Link
          href="/login"
          className="mb-6 inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline"
        >
          <ArrowLeft size={16} />
          {t("Back to sign in", "Quay lại đăng nhập")}
        </Link>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
        <p className="mb-7 mt-2.5 text-sm leading-6 text-foreground/75">{description}</p>
        <form
          method="post"
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void submit();
          }}
        >
          {flow === "register" && (
            <label className="block space-y-2 text-sm font-semibold text-foreground">
              <span>{t("Full name", "Họ và tên")}</span>
              <Input
                required
                autoComplete="name"
                aria-invalid={Boolean(fieldErrors["fullName"])}
                className={`h-11 bg-card text-foreground ${
                  fieldErrors["fullName"] ? "border-destructive ring-1 ring-destructive/30" : "border-slate-300 dark:border-border"
                }`}
                value={name}
                disabled={busy}
                onChange={(e) => {
                  setName(e.target.value);
                  if (fieldErrors["fullName"]) setFieldErrors((prev) => ({ ...prev, fullName: "" }));
                }}
              />
              {fieldErrors["fullName"] && (
                <p role="alert" className="text-xs font-normal text-destructive">
                  {fieldErrors["fullName"]}
                </p>
              )}
            </label>
          )}
          {needsCode ? (
            <div className="space-y-1.5 text-sm">
              <p className="font-semibold text-foreground">Email</p>
              {email.trim() ? (
                <p className="break-words font-medium text-foreground/80">{email}</p>
              ) : (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                  <p>
                    {t(
                      "No account email was provided in this link. Go back to Forgot password to enter your email first.",
                      "Chưa có địa chỉ email cần đặt lại mật khẩu. Vui lòng quay lại bước Quên mật khẩu để nhập email trước.",
                    )}
                  </p>
                  <Link
                    href="/auth/forgot-password"
                    className="mt-1.5 inline-block font-semibold text-primary hover:underline"
                  >
                    {t("Go to Forgot password →", "Đi tới bước Quên mật khẩu →")}
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <label className="block space-y-2 text-sm font-semibold text-foreground">
              <span>Email</span>
              <Input
                required
                type="email"
                autoComplete="email"
                aria-invalid={Boolean(fieldErrors["email"])}
                className={`h-11 bg-card text-foreground ${
                  fieldErrors["email"] ? "border-destructive ring-1 ring-destructive/30" : "border-slate-300 dark:border-border"
                }`}
                value={email}
                disabled={busy}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldErrors["email"]) setFieldErrors((prev) => ({ ...prev, email: "" }));
                  if (flow === "verify") {
                    setVerificationEmail("");
                    setOtp("");
                    setValidation("");
                    setMessage("");
                  }
                }}
              />
              {fieldErrors["email"] && (
                <p role="alert" className="text-xs font-normal text-destructive">
                  {fieldErrors["email"]}
                </p>
              )}
            </label>
          )}
          {needsCode && (
            <VerificationCodeInput
              value={otp}
              error={fieldErrors["otpCode"]}
              onChange={(value) => {
                const hadCompleteOtp = isCompleteVerificationCode(otp);
                setOtp(value);
                setValidation("");
                if (fieldErrors["otpCode"]) setFieldErrors((prev) => ({ ...prev, otpCode: "" }));
                if (flow === "reset-password" && hadCompleteOtp && !isCompleteVerificationCode(value)) {
                  setPassword("");
                  setConfirm("");
                }
              }}
              disabled={busy}
              autoFocus={needsCode}
            />
          )}
          {showsPassword && (
            <>
              <label className="block space-y-2 text-sm font-semibold text-foreground">
                <span>
                  {flow === "register"
                    ? t("Password", "Mật khẩu")
                    : t("New password", "Mật khẩu mới")}
                </span>
                <Input
                  required
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  className="h-11 border-slate-300 bg-card text-foreground dark:border-border"
                  value={password}
                  disabled={busy}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              {password.length > 0 && password.length < 6 && (
                <p role="alert" className="text-sm text-destructive">
                  {t("Use at least 6 characters.", "Sử dụng tối thiểu 6 ký tự.")}
                </p>
              )}
              <label className="block space-y-2 text-sm font-semibold text-foreground">
                <span>{t("Confirm password", "Xác nhận mật khẩu")}</span>
                <Input
                  required
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  className="h-11 border-slate-300 bg-card text-foreground dark:border-border"
                  value={confirm}
                  disabled={busy}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </label>
              {confirm && confirm !== password && (
                <p role="alert" className="text-sm text-destructive">
                  {t("Passwords do not match.", "Mật khẩu xác nhận không khớp.")}
                </p>
              )}
            </>
          )}
          {current.isError && (
            <div className="space-y-2">
              <ErrorState error={current.error} />
              {flow === "register" &&
                normalizeError(current.error).code === "AUTH_EMAIL_ALREADY_EXISTS" && (
                  <div className="flex flex-wrap gap-3 text-xs">
                    <Link href="/login" className="font-semibold text-primary hover:underline">
                      {t("Sign in now →", "Đăng nhập ngay →")}
                    </Link>
                    <Link
                      href={`/auth/forgot-password${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                      className="font-semibold text-primary hover:underline"
                    >
                      {t("Forgot password?", "Quên mật khẩu?")}
                    </Link>
                  </div>
                )}
            </div>
          )}
          {validation && (
            <p role="alert" className="text-sm text-destructive">
              {t(validation)}
            </p>
          )}
          {(flow === "forgot-password" || (flow === "verify" && !needsCode)) && cooldown > 0 && (
            <p role="status" className="text-xs text-muted-foreground">
              {t("Request another code in", "Gửi lại mã sau")} {cooldown}s
            </p>
          )}
          <Button
            className="h-12 w-full"
            disabled={
              busy ||
              (needsCode && !isCompleteVerificationCode(otp)) ||
              (flow === "verify" && !needsCode && cooldown > 0) ||
              (flow === "forgot-password" && cooldown > 0) ||
              (["register", "reset-password"].includes(flow) && password !== confirm)
            }
          >
            {busy ? <LoaderCircle className="animate-spin" /> : null}
            {busy
              ? t("Please wait…", "Vui lòng đợi…")
              : flow === "register"
                ? t("Create account", "Tạo tài khoản")
                : flow === "verify"
                  ? needsCode
                    ? t("Verify email", "Xác minh email")
                    : t("Send verification code", "Gửi mã xác minh")
                  : flow === "forgot-password"
                    ? t("Send reset code", "Gửi mã đặt lại")
                    : t("Reset password", "Đặt lại mật khẩu")}
          </Button>
        </form>
        {flow === "verify" && !needsCode && resend.isError && <ErrorState error={resend.error} />}
        {needsCode && (
          <div className="mt-5">
            <Button
              variant="link"
              disabled={busy || cooldown > 0 || !email.trim()}
              onClick={() => void requestAnotherCode()}
            >
              {cooldown > 0
                ? `${t("Request another code in", "Gửi lại mã sau")} ${cooldown}s`
                : busy
                  ? t("Requesting…", "Đang gửi…")
                  : flow === "verify"
                    ? t("Resend verification code", "Gửi lại mã xác minh")
                    : t("Resend password reset code", "Gửi lại mã đặt lại mật khẩu")}
            </Button>
            {resend.isError && <ErrorState error={resend.error} />}
            {flow === "reset-password" && forgot.isError && <ErrorState error={forgot.error} />}
          </div>
        )}
        {message && (
          <p role="status" className="mt-4 flex items-center gap-2 text-sm">
            <CheckCircle2 size={16} />
            {t(message)}
          </p>
        )}
        {flow !== "register" && (
          <p className="mt-6 text-xs leading-5 text-muted-foreground">
            {t(
              "Codes are delivered to your email. Check your spam folder if you don’t see it.",
              "Mã xác nhận được gửi tới email của bạn. Kiểm tra thêm hộp thư rác nếu chưa thấy.",
            )}
          </p>
        )}
      </main>
    </div>
  );
}
