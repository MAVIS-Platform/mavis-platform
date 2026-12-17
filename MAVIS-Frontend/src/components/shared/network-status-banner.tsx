"use client";

import { useEffect, useRef, useState } from "react";
import { WifiOff, RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale } from "@/lib/i18n/locale-context";

export function NetworkStatusBanner() {
  const queryClient = useQueryClient();
  const { locale } = useLocale();
  const [offline, setOffline] = useState(false);
  const [reconnected, setReconnected] = useState(false);
  const wasOffline = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const initialOffline = window.navigator.onLine === false;
    setOffline(initialOffline);
    wasOffline.current = initialOffline;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const handleOffline = () => {
      wasOffline.current = true;
      setOffline(true);
      setReconnected(false);
      if (timer) clearTimeout(timer);
    };
    const handleOnline = () => {
      setOffline(false);
      if (wasOffline.current) {
        wasOffline.current = false;
        setReconnected(true);
        void queryClient.invalidateQueries();
        timer = setTimeout(() => setReconnected(false), 4000);
      }
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [queryClient]);

  if (!offline && !reconnected) return null;

  const isVi = locale === "vi";

  if (reconnected) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="sticky top-0 z-50 flex items-center justify-center gap-2 border-b border-emerald-500/30 bg-emerald-600 px-4 py-2 text-xs font-medium text-white shadow-sm"
      >
        <RefreshCw className="size-3.5" aria-hidden="true" />
        <span>
          {isVi
            ? "Đã khôi phục kết nối mạng. Hệ thống đang đồng bộ lại dữ liệu mới nhất."
            : "Connection restored. Refreshing latest data."}
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="assertive"
      className="sticky top-0 z-50 flex items-center justify-center gap-2 border-b border-amber-500/40 bg-amber-600 px-4 py-2 text-xs font-medium text-white shadow-sm"
    >
      <WifiOff className="size-3.5 shrink-0" aria-hidden="true" />
      <span>
        {isVi
          ? "Bạn đang mất kết nối mạng. Các thay đổi chưa thể gửi lên máy chủ. Vui lòng kiểm tra kết nối Internet để hệ thống tự đồng bộ lại."
          : "You are offline. Changes cannot be sent to the server until Internet connectivity returns."}
      </span>
    </div>
  );
}
