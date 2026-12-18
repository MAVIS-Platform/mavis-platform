"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n/locale-context";

export default function NotFound() {
  const { locale, setLocale } = useLocale();
  const isVi = locale === "vi";

  return (
    <main className="mx-auto max-w-lg space-y-4 p-8">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">404</p>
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
        {isVi ? "Không tìm thấy trang" : "Page not found"}
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        {isVi
          ? "Không tìm thấy trang bạn yêu cầu."
          : "The page you're looking for doesn't exist."}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/">{isVi ? "Về trang chủ" : "Return to home"}</Link>
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            if (typeof window !== "undefined") window.history.back();
          }}
        >
          {isVi ? "Quay lại" : "Go back"}
        </Button>
      </div>
    </main>
  );
}
