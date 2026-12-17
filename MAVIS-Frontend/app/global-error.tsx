"use client";

import { useEffect, useState } from "react";
import { getStoredLocale, type ErrorLocale } from "@/lib/errors/error-messages";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [locale, setLocale] = useState<ErrorLocale>("vi");

  useEffect(() => {
    setLocale(getStoredLocale());
  }, []);

  const isVi = locale === "vi";

  return (
    <html lang={locale}>
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased dark:bg-slate-950 dark:text-slate-100">
        <main
          role="alert"
          className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 p-8"
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-red-600 dark:text-red-400">
            MAVIS
          </p>
          <h1 className="text-2xl font-semibold">
            {isVi
              ? "Không thể hiển thị ứng dụng lúc này"
              : "The application could not be displayed"}
          </h1>
          <p className="text-sm leading-6 text-slate-600 dark:text-slate-300">
            {isVi
              ? "Giao diện vừa gặp sự cố bất ngờ trong quá trình hiển thị. Dữ liệu của bạn trên hệ thống vẫn an toàn. Vui lòng bấm Tải lại trang hoặc quay về trang chủ MAVIS."
              : "An unexpected rendering error occurred. Your saved data remains safe. Reload the page or return to MAVIS home."}
          </p>
          {error.digest && (
            <p className="font-mono text-xs text-slate-500">
              {isVi ? `Mã tham chiếu: ${error.digest}` : `Reference: ${error.digest}`}
            </p>
          )}
          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={reset}
              className="inline-flex h-9 items-center justify-center rounded-md bg-teal-600 px-4 text-sm font-medium text-white hover:bg-teal-700"
            >
              {isVi ? "Tải lại trang" : "Try again"}
            </button>
            <a
              href="/"
              className="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 px-4 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {isVi ? "Về trang chủ" : "Return to MAVIS"}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
