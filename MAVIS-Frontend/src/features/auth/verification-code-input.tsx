"use client";
import { useId } from "react";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { useLocale } from "@/lib/i18n/locale-context";
import { resolveLocalizedMessage, type LocalizedMessage } from "@/lib/errors/error-messages";

export function VerificationCodeInput({
  value,
  onChange,
  disabled,
  autoFocus = false,
  error,
  inputId,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  autoFocus?: boolean;
  error?: LocalizedMessage | undefined;
  inputId?: string;
}) {
  const generatedId = useId();
  const id = inputId ?? generatedId;
  const { locale = "en", t } = useLocale();
  const errorText = error ? resolveLocalizedMessage(error, locale === "vi" ? "vi" : "en", t) : "";
  const hasError = Boolean(errorText);
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium">
        {t("Verification code", "Mã xác minh 6 chữ số")}
      </label>
      <InputOTP
        id={id}
        value={value}
        onChange={onChange}
        maxLength={6}
        minLength={6}
        pattern={REGEXP_ONLY_DIGITS}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus={autoFocus}
        required
        disabled={disabled}
        aria-invalid={hasError}
        aria-describedby={hasError ? `${id}-error` : `${id}-hint`}
        containerClassName="w-full"
        pasteTransformer={(text) => text.replace(/[\s-]/g, "")}
      >
        <InputOTPGroup className="w-full justify-between gap-1.5 sm:gap-2">
          {Array.from({ length: 6 }, (_, index) => (
            <InputOTPSlot
              key={index}
              index={index}
              className={`h-11 min-w-0 flex-1 rounded-md border text-lg first:rounded-md last:rounded-md ${
                hasError ? "border-destructive ring-1 ring-destructive/30" : "border-input"
              }`}
            />
          ))}
        </InputOTPGroup>
      </InputOTP>
      {hasError ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {errorText}
        </p>
      ) : (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {t("Enter the six-digit code from your email.", "Nhập 6 chữ số đã được gửi tới email của bạn.")}
        </p>
      )}
    </div>
  );
}
