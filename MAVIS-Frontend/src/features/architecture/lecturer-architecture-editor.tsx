"use client";

import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/shared/request-state";
import { useApi, useApiQuery } from "@/hooks/use-api";
import { useLocale } from "@/lib/i18n/locale-context";
import type { ArchitecturalModel } from "@/types/domain";
import {
  emptyLecturerArchitectureOverrides,
  LECTURER_ARCHITECTURE_OVERRIDES_VIEW,
  parseLecturerArchitectureOverrides,
  serializeLecturerArchitectureOverrides,
  type LecturerArchitectureOverrides,
} from "./lecturer-architecture-overrides";

export function LecturerArchitectureEditor({
  model,
  onSaved,
}: {
  model: ArchitecturalModel;
  onSaved?: () => void;
}) {
  const { t } = useLocale();
  const api = useApi();
  const saved = useApiQuery("architectureDocument", {
    modelId: model.id,
    viewId: LECTURER_ARCHITECTURE_OVERRIDES_VIEW,
  });
  const [overrides, setOverrides] = useState<LecturerArchitectureOverrides>(
    emptyLecturerArchitectureOverrides,
  );
  const [selectedId, setSelectedId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!saved.data) return;
    setOverrides(parseLecturerArchitectureOverrides(saved.data.xml));
  }, [saved.data]);

  const selected = useMemo(
    () => model.elements.find((element) => element.id === selectedId) ?? model.elements[0],
    [model.elements, selectedId],
  );
  const current = selected ? (overrides.elements[selected.id] ?? {}) : {};

  const updateSelected = (patch: { name?: string; description?: string; hidden?: boolean }) => {
    if (!selected) return;
    setOverrides((currentOverrides) => ({
      ...currentOverrides,
      elements: {
        ...currentOverrides.elements,
        [selected.id]: { ...currentOverrides.elements[selected.id], ...patch },
      },
    }));
  };

  const resetSelected = () => {
    if (!selected) return;
    setOverrides((currentOverrides) => {
      const elements = { ...currentOverrides.elements };
      delete elements[selected.id];
      return { ...currentOverrides, elements };
    });
  };

  const save = async () => {
    if (!saved.data) return;
    setSaving(true);
    setError("");
    try {
      await api.execute("saveArchitectureDocument", {
        modelId: model.id,
        viewId: LECTURER_ARCHITECTURE_OVERRIDES_VIEW,
        expectedRevision: saved.data.revision,
        xml: serializeLecturerArchitectureOverrides(overrides),
      });
      await saved.refetch();
      onSaved?.();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("Could not save overrides.", "Không thể lưu tuỳ chỉnh."),
      );
    } finally {
      setSaving(false);
    }
  };

  if (saved.isPending)
    return (
      <LoadingState label={t("Loading lecturer overrides…", "Đang tải tuỳ chỉnh của Lecturer…")} />
    );
  if (saved.isError) return <ErrorState error={saved.error} onRetry={() => void saved.refetch()} />;

  return (
    <section
      className="grid min-h-0 gap-4 lg:grid-cols-[19rem_minmax(0,1fr)]"
      aria-label={t("Architecture editor", "Trình chỉnh sửa kiến trúc")}
    >
      <aside className="rounded-xl border bg-muted/15 p-3">
        <p className="mb-2 text-sm font-semibold">
          {t("Analyzed elements", "Phần tử đã phân tích")}
        </p>
        <p className="mb-3 text-xs leading-5 text-muted-foreground">
          {t(
            "The source analysis remains read-only. These changes are only the teaching layer.",
            "Dữ liệu phân tích gốc vẫn chỉ đọc. Các thay đổi này chỉ thuộc lớp giảng dạy.",
          )}
        </p>
        <div className="max-h-[48svh] space-y-1 overflow-y-auto pr-1">
          {model.elements.map((element) => {
            const overridden = overrides.elements[element.id];
            return (
              <button
                key={element.id}
                type="button"
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${selected?.id === element.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                onClick={() => setSelectedId(element.id)}
              >
                <span className="min-w-0 truncate">{overridden?.name?.trim() || element.name}</span>
                {overridden?.hidden ? <EyeOff className="size-3.5 shrink-0" /> : null}
              </button>
            );
          })}
        </div>
        <div className="mt-4 border-t pt-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("Relationships", "Quan hệ")}
          </p>
          <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
            {model.edges.map((relationship) => {
              const from =
                model.elements.find((element) => element.id === relationship.from)?.name ??
                relationship.from;
              const to =
                model.elements.find((element) => element.id === relationship.to)?.name ??
                relationship.to;
              const hidden = Boolean(overrides.relationships[relationship.id]?.hidden);
              return (
                <button
                  key={relationship.id}
                  type="button"
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-muted"
                  onClick={() =>
                    setOverrides((currentOverrides) => ({
                      ...currentOverrides,
                      relationships: {
                        ...currentOverrides.relationships,
                        [relationship.id]: { hidden: !hidden },
                      },
                    }))
                  }
                  aria-pressed={hidden}
                >
                  <span className="min-w-0 truncate">
                    {from} → {to}
                  </span>
                  {hidden ? (
                    <EyeOff className="size-3.5 shrink-0" />
                  ) : (
                    <Eye className="size-3.5 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </aside>
      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              {t("Lecturer overrides", "Tuỳ chỉnh của Lecturer")}
            </p>
            <h3 className="mt-1 text-lg font-semibold">
              {selected?.name ?? t("Select an element", "Chọn một phần tử")}
            </h3>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={resetSelected}
            disabled={!selected}
          >
            {t("Reset element", "Khôi phục phần tử")}
          </Button>
        </div>
        {selected && (
          <div className="mt-5 max-w-3xl space-y-4">
            <label className="block space-y-1.5 text-sm font-medium">
              <span>{t("Display name", "Tên hiển thị")}</span>
              <input
                className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                value={current.name ?? selected.name}
                onChange={(event) => updateSelected({ name: event.target.value })}
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              <span>{t("Teaching description", "Mô tả phục vụ giảng dạy")}</span>
              <textarea
                className="min-h-28 w-full rounded-md border bg-background p-3 text-sm"
                value={current.description ?? selected.description}
                onChange={(event) => updateSelected({ description: event.target.value })}
              />
            </label>
            <label className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm">
              {current.hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              <input
                type="checkbox"
                checked={Boolean(current.hidden)}
                onChange={(event) => updateSelected({ hidden: event.target.checked })}
              />
              <span>
                {t(
                  "Hide this element from the learner diagram",
                  "Ẩn phần tử này khỏi sơ đồ của sinh viên",
                )}
              </span>
            </label>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end border-t pt-4">
              <Button type="button" onClick={() => void save()} disabled={saving}>
                <Save className="mr-1.5 size-4" />
                {saving ? t("Saving…", "Đang lưu…") : t("Save teaching layer", "Lưu lớp giảng dạy")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
