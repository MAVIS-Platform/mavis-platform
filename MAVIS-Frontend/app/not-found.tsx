"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { getStoredLocale, type ErrorLocale } from "@/lib/errors/error-messages";

export default function NotFound() {
  const [locale, setLocale] = useState<ErrorLocale>("en");

  useEffect(() => {
    setLocale(getStoredLocale());
  }, []);

  const isVi = locale === "vi";

  return (
    <main className="mx-auto max-w-lg space-y-4 p-8">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">404</p>
      <h1 className="text-xl font-semibold">
        {isVi ? "Không tìm thấy trang bạn yêu cầu" : "Page not found"}
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        {isVi
          ? "Đường dẫn này không tồn tại hoặc nội dung đã được chuyển sang vị trí khác. Vui lòng kiểm tra lại địa chỉ hoặc quay về trang chủ MAVIS."
          : "The requested URL does not exist or may have moved. Check the address or return to MAVIS."}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/">{isVi ? "Về trang chủ MAVIS" : "Return to MAVIS"}</Link>
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            if (typeof window !== "undefined") window.history.back();
          }}
        >
          {isVi ? "Quay lại trang trước" : "Go back"}
        </Button>
      </div>
    </main>
  );
}
