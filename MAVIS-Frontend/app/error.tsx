"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { getStoredLocale, type ErrorLocale } from "@/lib/errors/error-messages";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [locale, setLocale] = useState<ErrorLocale>("en");

  useEffect(() => {
    setLocale(getStoredLocale());
  }, []);

  const isVi = locale === "vi";

  return (
    <main role="alert" className="mx-auto max-w-lg space-y-4 p-8">
      <h1 className="text-xl font-semibold">
        {isVi
          ? "Trang này tạm thời không thể hiển thị"
          : "This page could not be displayed"}
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        {isVi
          ? "Đã xảy ra sự cố ngoài dự kiến khi tải nội dung màn hình này. Dữ liệu của bạn không bị ảnh hưởng. Hãy bấm Thử lại hoặc quay về trang chủ MAVIS."
          : "An unexpected display error occurred while loading this view. Your data has not been lost. Try reloading this page or return to the MAVIS home page."}
      </p>
      {error.digest && (
        <p className="font-mono text-xs text-muted-foreground">
          {isVi ? `Mã tham chiếu: ${error.digest}` : `Reference: ${error.digest}`}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button onClick={reset}>{isVi ? "Thử lại" : "Try again"}</Button>
        <Button asChild variant="outline">
          <Link href="/">{isVi ? "Về trang chủ MAVIS" : "Return to MAVIS"}</Link>
        </Button>
      </div>
    </main>
  );
}
