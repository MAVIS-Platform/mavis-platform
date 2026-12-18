"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n/locale-context";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { locale, setLocale } = useLocale();
  const isVi = locale === "vi";

  return (
    <main role="alert" className="mx-auto max-w-lg space-y-4 p-8">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-destructive">MAVIS</p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setLocale(isVi ? "en" : "vi")}
        >
          {isVi ? "EN" : "VI"}
        </Button>
      </div>
      <h1 className="text-xl font-semibold">
        {isVi ? "Không thể hiển thị trang này" : "Something went wrong"}
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        {isVi
          ? "Đã xảy ra sự cố không mong muốn. Bấm Thử lại để tiếp tục."
          : "Something went wrong. Select Try again to continue."}
      </p>
      {error.digest && (
        <p className="font-mono text-xs text-muted-foreground">
          {isVi ? `Mã hỗ trợ: ${error.digest}` : `Support code: ${error.digest}`}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button onClick={reset}>{isVi ? "Thử lại" : "Try again"}</Button>
        <Button asChild variant="outline">
          <Link href="/">{isVi ? "Về trang chủ" : "Return to home"}</Link>
        </Button>
      </div>
    </main>
  );
}
