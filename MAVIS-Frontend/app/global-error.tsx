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
  const [locale, setLocale] = useState<ErrorLocale>("en");

  useEffect(() => {
    setLocale(getStoredLocale());
  }, []);

  const isVi = locale === "vi";

  const toggleLocale = () => {
    const next: ErrorLocale = isVi ? "en" : "vi";
    setLocale(next);
    try {
      window.localStorage?.setItem("mavis.locale", next);
    } catch {
      // ignore denied storage
    }
    if (typeof document !== "undefined") {
      document.documentElement.lang = next;
    }
  };

  return (
    <html lang={locale}>
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased dark:bg-slate-950 dark:text-slate-100">
        <main
          role="alert"
          className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 p-8"
        >
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-red-600 dark:text-red-400">
              MAVIS
            </p>
            <button
              type="button"
              onClick={toggleLocale}
              className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {isVi ? "EN" : "VI"}
            </button>
          </div>
          <h1 className="text-2xl font-semibold">
            {isVi ? "Không thể hiển thị ứng dụng" : "Something went wrong"}
          </h1>
          <p className="text-sm leading-6 text-slate-600 dark:text-slate-300">
            {isVi
              ? "Đã xảy ra sự cố không mong muốn. Bấm Tải lại để tiếp tục."
              : "Something went wrong. Select Try again to continue."}
          </p>
          {error.digest && (
            <p className="font-mono text-xs text-slate-500">
              {isVi ? `Mã hỗ trợ: ${error.digest}` : `Support code: ${error.digest}`}
            </p>
          )}
          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={reset}
              className="inline-flex h-9 items-center justify-center rounded-md bg-teal-600 px-4 text-sm font-medium text-white hover:bg-teal-700"
            >
              {isVi ? "Tải lại" : "Try again"}
            </button>
            <a
              href="/"
              className="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 px-4 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {isVi ? "Về trang chủ" : "Return to home"}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
