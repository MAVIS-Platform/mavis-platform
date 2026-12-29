"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { ChevronDown, Layers3 } from "lucide-react";
import { useLocale } from "@/lib/i18n/locale-context";

export interface FloatingLegendEntry {
  id: string;
  label: string;
  preview: ReactNode;
  interactive?: boolean;
  active?: boolean;
  onToggle?: () => void;
  title?: string;
}

export function FloatingSymbolLegend({
  entries,
  // Keep the canvas unobstructed on first open. Users can expand the legend
  // explicitly when they need the symbol descriptions.
  defaultCollapsed = true,
  title,
  className = "",
}: {
  entries: ReadonlyArray<FloatingLegendEntry>;
  defaultCollapsed?: boolean;
  title?: string;
  className?: string;
}) {
  const { t } = useLocale();
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const contentId = useId().replace(/:/g, "");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia("(max-width: 640px)");
    if (media.matches) setCollapsed(true);
  }, []);

  if (!entries.length) return null;
  const resolvedTitle = title ?? t("Symbol", "Biểu tượng");

  return (
    <section
      aria-label={resolvedTitle}
      className={`pointer-events-auto absolute bottom-3 left-3 z-30 w-[min(220px,calc(100vw-24px))] rounded-xl border border-slate-200 bg-white p-3 text-slate-700 shadow-sm sm:bottom-6 sm:left-6 sm:w-[min(220px,calc(100vw-48px))] dark:border-border/70 dark:bg-background dark:text-foreground ${className}`}
    >
      <div className="flex min-h-6 items-center gap-2">
        <Layers3 className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-sm font-semibold">{resolvedTitle}</span>
        <button
          type="button"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-muted"
          aria-expanded={!collapsed}
          aria-controls={contentId}
          aria-label={collapsed ? t("Expand symbol", "Mở biểu tượng") : t("Collapse symbol", "Thu gọn biểu tượng")}
          onClick={() => setCollapsed((value) => !value)}
        >
          <ChevronDown className={`size-4 transition-transform motion-reduce:transition-none ${collapsed ? "-rotate-90" : ""}`} aria-hidden="true" />
        </button>
      </div>
      {!collapsed && (
        <div id={contentId} className="mt-2 max-h-[40vh] space-y-2 overflow-y-auto pr-1">
          {entries.map((entry) => {
            const content = (
              <>
                <span className="flex size-7 shrink-0 items-center justify-center" aria-hidden="true">
                  {entry.preview}
                </span>
                <span className={`min-w-0 truncate text-[13px] ${entry.active === false ? "text-muted-foreground line-through" : ""}`}>
                  {entry.label}
                </span>
              </>
            );
            if (entry.interactive) {
              return (
                <button
                  key={entry.id}
                  type="button"
                  title={entry.title}
                  aria-pressed={entry.active}
                  onClick={entry.onToggle}
                  className="flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-muted"
                >
                  {content}
                </button>
              );
            }
            return (
              <div key={entry.id} className="flex items-center gap-2 px-1 py-0.5">
                {content}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
