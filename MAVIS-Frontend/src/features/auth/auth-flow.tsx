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
import { contracts } from "@/lib/api/contracts";
import {
  focusFirstInvalidField,
  resolveLocalizedMessage,
  type LocalizedMessage,
} from "@/lib/errors/error-messages";
import { LocaleSwitchButton, useLocale } from "@/lib/i18n/locale-context";
export function AuthFlow({
  flow,
}: {
  flow: "register" | "verify" | "forgot-password" | "reset-password";
}) {
  const params = useSearchParams();
  const router = useRouter();
  const { locale = "en", t } = useLocale();
  const activeLocale = locale === "vi" ? "vi" : "en";
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [otp, setOtp] = useState("");
  const [message, setMessage] = useState<LocalizedMessage | null>(
    flow === "reset-password"
      ? {
          en: "If this email is registered, you will receive a password reset code.",
          vi: "Nếu email đã đăng ký, bạn sẽ nhận được mã đặt lại mật khẩu.",
        }
      : null,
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
  const [fieldErrors, setFieldErrors] = useState<Record<string, LocalizedMessage>>({});
  const current =
    flow === "register"
      ? register
      : flow === "verify"
        ? verify
        : flow === "forgot-password"
          ? forgot
          : reset;
  const busy = current.isPending || resend.isPending || forgot.isPending;
  const needsCode =
    (flow === "verify" && Boolean(verificationEmail) && email === verificationEmail) ||
    flow === "reset-password";
  const showsPassword =
    flow === "register" ||
    (flow === "reset-password" && (isCompleteVerificationCode(otp) || Boolean(password)));
  const clearServerErrors = () => {
    current.reset?.();
    resend.reset?.();
    forgot.reset?.();
  };
  const fieldErrorText = (key: string) => {
    const entry = fieldErrors[key];
    return entry ? resolveLocalizedMessage(entry, activeLocale, t) : "";
  };
  const validateEmailValue = (value: string): LocalizedMessage | undefined => {
    const trimmed = value.trim();
    if (!trimmed) {
      return { en: "Enter your email.", vi: "Vui lòng nhập email." };
    }
    if (trimmed.length > 255) {
      return {
        en: "Email must be 255 characters or fewer.",
        vi: "Email không vượt quá 255 ký tự.",
      };
    }
    if (!contracts.signIn.input.shape.email.safeParse(trimmed).success) {
      return { en: "Enter a valid email address.", vi: "Email không đúng định dạng." };
    }
    return undefined;
  };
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
    const nextFields: Record<string, LocalizedMessage> = {};
    const emailIssue = validateEmailValue(trimmedEmail);
    if (emailIssue) {
      nextFields["email"] = emailIssue;
    }
    if (flow === "register") {
      if (!trimmedName) {
        nextFields["fullName"] = {
          en: "Enter your full name.",
          vi: "Vui lòng nhập họ và tên.",
        };
      } else if (trimmedName.length > 255) {
        nextFields["fullName"] = {
          en: "Full name must be 255 characters or fewer.",
          vi: "Họ và tên không vượt quá 255 ký tự.",
        };
      }
    }
    if (needsCode && !isCompleteVerificationCode(otp)) {
      setValidation("Enter exactly six digits.");
      nextFields["otpCode"] = {
        en: "Enter the 6-digit code.",
        vi: "Nhập đủ 6 chữ số xác minh.",
      };
    }
    if (showsPassword) {
      if (!password) {
        nextFields["password"] = {
          en: "Enter your password.",
          vi: "Vui lòng nhập mật khẩu.",
        };
      } else if (password.length < 6 || password.length > 100) {
        nextFields["password"] = {
          en: "Password must be 6–100 characters.",
          vi: "Mật khẩu cần từ 6 đến 100 ký tự.",
        };
      }
      if (!confirm) {
        nextFields["confirmPassword"] = {
          en: "Confirm your password.",
          vi: "Vui lòng nhập lại mật khẩu.",
        };
      } else if (confirm !== password) {
        nextFields["confirmPassword"] = {
          en: "Passwords do not match.",
          vi: "Mật khẩu xác nhận chưa khớp.",
        };
      }
    }
    if (Object.keys(nextFields).length > 0) {
      clearServerErrors();
      setFieldErrors(nextFields);
      focusFirstInvalidField(
        [
          nextFields["fullName"] ? "auth-full-name" : "",
          nextFields["email"] ? "auth-email" : "",
          nextFields["otpCode"] ? "auth-otp-code" : "",
          nextFields["password"] ? "auth-password" : "",
          nextFields["confirmPassword"] ? "auth-confirm-password" : "",
        ].filter(Boolean),
      );
      return;
    }
    submitting.current = true;
    setValidation("");
    setFieldErrors({});
    setMessage(null);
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
      const nextServerFields: Record<string, LocalizedMessage> = {
        ...(failure.fieldErrors ?? {}),
      };
      if (failure.code === "AUTH_EMAIL_ALREADY_EXISTS") {
        nextServerFields["email"] = { code: "AUTH_EMAIL_ALREADY_EXISTS" };
      }
      if (failure.code === "AUTH_PASSWORD_POLICY") {
        nextServerFields["password"] = { code: "AUTH_PASSWORD_POLICY" };
      }
      if (failure.code?.startsWith("AUTH_CODE_") || failure.code?.startsWith("AUTH_RESET_")) {
        setOtp("");
        nextServerFields["otpCode"] = { code: failure.code };
      }
      if (Object.keys(nextServerFields).length > 0) {
        setFieldErrors(nextServerFields);
      }
      if (failure.kind === "rate-limit") setCooldown(failure.retryAfter ?? 60);
    } finally {
      submitting.current = false;
    }
  }
  async function requestAnotherCode() {
    const trimmedEmail = email.trim();
    if (submitting.current || busy || cooldown > 0) return;
    const emailIssue = validateEmailValue(trimmedEmail);
    if (emailIssue) {
      clearServerErrors();
      setValidation("");
      setFieldErrors({ email: emailIssue });
      focusFirstInvalidField(["auth-email"]);
      return;
    }
    submitting.current = true;
    setMessage(null);
    setValidation("");
    setFieldErrors({});
    clearServerErrors();
    try {
      if (flow === "verify") await resend.mutateAsync({ email: trimmedEmail });
      else await forgot.mutateAsync({ email: trimmedEmail });
      if (flow === "verify") setVerificationEmail(trimmedEmail);
      setOtp("");
      setMessage(
        flow === "verify"
          ? {
              en: "If this email needs verification, you will receive a new code.",
              vi: "Nếu email cần xác minh, bạn sẽ nhận được mã mới.",
            }
          : {
              en: "If this email is registered, you will receive a password reset code.",
              vi: "Nếu email đã đăng ký, bạn sẽ nhận được mã đặt lại mật khẩu.",
            },
      );
      setCooldown(60);
    } catch (error) {
      const failure = normalizeError(error);
      if (failure.kind === "rate-limit") setCooldown(failure.retryAfter ?? 60);
    } finally {
      submitting.current = false;
    }
  }
  const hasMappedFieldError = Boolean(
    fieldErrors["email"] ||
      fieldErrors["fullName"] ||
      fieldErrors["otpCode"] ||
      fieldErrors["password"] ||
      fieldErrors["confirmPassword"],
  );
  const fullNameError = fieldErrorText("fullName");
  const emailError = fieldErrorText("email");
  const passwordError =
    fieldErrorText("password") ||
    (password.length > 0 && password.length < 6
      ? resolveLocalizedMessage(
          { en: "Password must be 6–100 characters.", vi: "Mật khẩu cần từ 6 đến 100 ký tự." },
          activeLocale,
          t,
        )
      : "");
  const confirmPasswordError =
    fieldErrorText("confirmPassword") ||
    (confirm.length > 0 && confirm !== password
      ? resolveLocalizedMessage(
          { en: "Passwords do not match.", vi: "Mật khẩu xác nhận chưa khớp." },
          activeLocale,
          t,
        )
      : "");
  const emailAlreadyExists =
    normalizeError(current.error).code === "AUTH_EMAIL_ALREADY_EXISTS" ||
    (typeof fieldErrors["email"] === "object" &&
      fieldErrors["email"] !== null &&
      "code" in fieldErrors["email"] &&
      fieldErrors["email"].code === "AUTH_EMAIL_ALREADY_EXISTS");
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
          noValidate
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
                id="auth-full-name"
                required
                maxLength={255}
                autoComplete="name"
                aria-invalid={Boolean(fullNameError)}
                aria-describedby={fullNameError ? "auth-full-name-error" : undefined}
                className={`h-11 bg-card text-foreground ${
                  fullNameError ? "border-destructive ring-1 ring-destructive/30" : "border-slate-300 dark:border-border"
                }`}
                value={name}
                disabled={busy}
                onChange={(e) => {
                  setName(e.target.value);
                  setValidation("");
                  clearServerErrors();
                  if (fieldErrors["fullName"]) {
                    setFieldErrors((prev) => {
                      const next = { ...prev };
                      delete next["fullName"];
                      return next;
                    });
                  }
                }}
              />
              {fullNameError && (
                <p id="auth-full-name-error" role="alert" className="text-xs font-normal text-destructive">
                  {fullNameError}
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
                      "No email provided. Return to Forgot password to enter your email.",
                      "Chưa có địa chỉ email. Quay lại bước Quên mật khẩu để nhập email.",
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
            <div className="space-y-2">
              <label className="block space-y-2 text-sm font-semibold text-foreground">
                <span>Email</span>
                <Input
                  id="auth-email"
                  required
                  type="email"
                  maxLength={255}
                  autoComplete="email"
                  aria-invalid={Boolean(emailError)}
                  aria-describedby={emailError ? "auth-email-error" : undefined}
                  className={`h-11 bg-card text-foreground ${
                    emailError ? "border-destructive ring-1 ring-destructive/30" : "border-slate-300 dark:border-border"
                  }`}
                  value={email}
                  disabled={busy}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setValidation("");
                    clearServerErrors();
                    if (fieldErrors["email"]) {
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next["email"];
                        return next;
                      });
                    }
                    if (flow === "verify") {
                      setVerificationEmail("");
                      setOtp("");
                      setMessage(null);
                    }
                  }}
                />
              </label>
              {emailError && (
                <p id="auth-email-error" role="alert" className="text-xs font-normal text-destructive">
                  {emailError}
                </p>
              )}
              {flow === "register" && emailAlreadyExists && (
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
          {needsCode && (
            <VerificationCodeInput
              inputId="auth-otp-code"
              value={otp}
              error={fieldErrors["otpCode"]}
              onChange={(value) => {
                setOtp(value);
                setValidation("");
                clearServerErrors();
                if (fieldErrors["otpCode"]) {
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next["otpCode"];
                    return next;
                  });
                }
              }}
              disabled={busy}
              autoFocus={needsCode}
            />
          )}
          {showsPassword && (
            <>
              <div className="space-y-2">
                <label className="block space-y-2 text-sm font-semibold text-foreground">
                  <span>
                    {flow === "register"
                      ? t("Password", "Mật khẩu")
                      : t("New password", "Mật khẩu mới")}
                  </span>
                  <Input
                    id="auth-password"
                    required
                    type="password"
                    maxLength={100}
                    autoComplete="new-password"
                    minLength={6}
                    aria-invalid={Boolean(passwordError)}
                    aria-describedby={passwordError ? "auth-password-error" : undefined}
                    className={`h-11 bg-card text-foreground ${
                      passwordError ? "border-destructive ring-1 ring-destructive/30" : "border-slate-300 dark:border-border"
                    }`}
                    value={password}
                    disabled={busy}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setValidation("");
                      clearServerErrors();
                      if (fieldErrors["password"]) {
                        setFieldErrors((prev) => {
                          const next = { ...prev };
                          delete next["password"];
                          return next;
                        });
                      }
                    }}
                  />
                </label>
                {passwordError && (
                  <p id="auth-password-error" role="alert" className="text-xs font-normal text-destructive">
                    {passwordError}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <label className="block space-y-2 text-sm font-semibold text-foreground">
                  <span>{t("Confirm password", "Xác nhận mật khẩu")}</span>
                  <Input
                    id="auth-confirm-password"
                    required
                    type="password"
                    maxLength={100}
                    autoComplete="new-password"
                    minLength={6}
                    aria-invalid={Boolean(confirmPasswordError)}
                    aria-describedby={confirmPasswordError ? "auth-confirm-password-error" : undefined}
                    className={`h-11 bg-card text-foreground ${
                      confirmPasswordError ? "border-destructive ring-1 ring-destructive/30" : "border-slate-300 dark:border-border"
                    }`}
                    value={confirm}
                    disabled={busy}
                    onChange={(e) => {
                      setConfirm(e.target.value);
                      setValidation("");
                      clearServerErrors();
                      if (fieldErrors["confirmPassword"]) {
                        setFieldErrors((prev) => {
                          const next = { ...prev };
                          delete next["confirmPassword"];
                          return next;
                        });
                      }
                    }}
                  />
                </label>
                {confirmPasswordError && (
                  <p id="auth-confirm-password-error" role="alert" className="text-xs font-normal text-destructive">
                    {confirmPasswordError}
                  </p>
                )}
              </div>
            </>
          )}
          {current.isError && !hasMappedFieldError && (
            <div className="space-y-2">
              <ErrorState error={current.error} />
              {flow === "register" && emailAlreadyExists && (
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
          {validation && !hasMappedFieldError && (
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
              (flow === "verify" && !needsCode && cooldown > 0) ||
              (flow === "forgot-password" && cooldown > 0)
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
            {resolveLocalizedMessage(message, activeLocale, t)}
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
