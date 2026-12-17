"use client";

import { useState } from "react";
import { Megaphone, Pencil, Pin, Send, Undo2, Trash2 } from "lucide-react";
import { useApiMutation, useApiQuery } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateTimePicker } from "@/components/shared/date-time-picker";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/shared/forms";
import { ErrorState, RequestState } from "@/components/shared/request-state";
import { formatLocalizedDateTime } from "@/lib/format/date-time";
import { useLocale } from "@/lib/i18n/locale-context";
import type { Response } from "@/lib/api/contracts";

type Announcement = Response<"adminAnnouncements">[number];
type Priority = Announcement["priority"];
type Audience = Announcement["audienceType"];
type Status = Announcement["status"];

function priorityText(value: Priority, t: (en: string, vi?: string) => string) {
  switch (value) {
    case "LOW":
      return t("Low", "Thấp");
    case "HIGH":
      return t("High", "Cao");
    case "URGENT":
      return t("Urgent", "Khẩn cấp");
    default:
      return t("Normal", "Bình thường");
  }
}

function audienceText(value: Audience, t: (en: string, vi?: string) => string) {
  switch (value) {
    case "STUDENT":
      return t("Students", "Sinh viên");
    case "LECTURER":
      return t("Lecturers", "Giảng viên");
    default:
      return t("Everyone", "Mọi người");
  }
}

function announcementStatusText(value: Status, t: (en: string, vi?: string) => string) {
  switch (value) {
    case "DRAFT":
      return t("Draft", "Bản nháp");
    case "SCHEDULED":
      return t("Scheduled", "Đã lên lịch");
    case "PUBLISHED":
      return t("Published", "Đã công bố");
    case "EXPIRED":
      return t("Expired", "Hết hạn");
    case "ARCHIVED":
      return t("Archived", "Đã lưu trữ");
    default:
      return value;
  }
}

const emptyForm = {
  title: "",
  content: "",
  priority: "NORMAL" as Priority,
  audienceType: "ALL" as Audience,
  pinned: false,
  publishAt: "",
  expireAt: "",
};

function localDateTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function iso(value: string): string | null {
  if (!value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function AdminAnnouncements() {
  const { locale, t } = useLocale();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status | undefined>();
  const [editingId, setEditingId] = useState<string>();
  const [form, setForm] = useState(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<{
    publishAt?: string | undefined;
    expireAt?: string | undefined;
  }>({});
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Announcement | null>(null);
  const announcements = useApiQuery("adminAnnouncements", { search, status });
  const create = useApiMutation("createAnnouncement");
  const update = useApiMutation("updateAnnouncement");
  const publish = useApiMutation("publishAnnouncement");
  const unpublish = useApiMutation("unpublishAnnouncement");
  const remove = useApiMutation("deleteAnnouncement");
  const saving = create.isPending || update.isPending;
  const actionError =
    create.error || update.error || publish.error || unpublish.error || remove.error;

  function clearMutationErrors() {
    create.reset();
    update.reset();
    publish.reset();
    unpublish.reset();
    remove.reset();
    setFieldErrors({});
    setFormError("");
  }

  function reset() {
    setEditingId(undefined);
    setForm(emptyForm);
    setFieldErrors({});
    setFormError("");
  }

  function edit(item: Announcement) {
    clearMutationErrors();
    setEditingId(item.id);
    setForm({
      title: item.title,
      content: item.content,
      priority: item.priority,
      audienceType: item.audienceType,
      pinned: item.pinned,
      publishAt: localDateTime(item.publishAt),
      expireAt: localDateTime(item.expireAt),
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    clearMutationErrors();
    const nextErrors: { publishAt?: string; expireAt?: string } = {};
    if (!form.title.trim() || !form.content.trim()) {
      setFormError(
        t(
          "Enter both announcement title and content before saving.",
          "Vui lòng nhập đầy đủ tiêu đề và nội dung thông báo trước khi lưu.",
        ),
      );
      return;
    }
    const publishIso = iso(form.publishAt);
    if (form.publishAt.trim() && !publishIso) {
      nextErrors.publishAt = t(
        "Publish date and time is invalid.",
        "Ngày giờ công bố không đúng định dạng hợp lệ.",
      );
    } else if (publishIso && new Date(publishIso).getTime() < Date.now() - 120_000) {
      nextErrors.publishAt = t(
        "Scheduled publish time cannot be in the past. Choose a future time or clear it.",
        "Thời điểm hẹn công bố không được nằm ở quá khứ. Hãy chọn thời điểm trong tương lai hoặc xóa trống để đăng ngay.",
      );
    }
    const expireIso = iso(form.expireAt);
    if (form.expireAt.trim() && !expireIso) {
      nextErrors.expireAt = t(
        "Expiration date and time is invalid.",
        "Ngày giờ hết hạn không đúng định dạng hợp lệ.",
      );
    } else if (expireIso && publishIso && new Date(expireIso).getTime() <= new Date(publishIso).getTime()) {
      nextErrors.expireAt = t(
        "Expiration time must be strictly after the publish time.",
        "Thời điểm hết hạn phải diễn ra sau thời điểm công bố. Vui lòng chọn lại ngày giờ hợp lệ.",
      );
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setFormError(nextErrors.publishAt ?? nextErrors.expireAt ?? "");
      return;
    }
    const payload = {
      title: form.title.trim(),
      content: form.content.trim(),
      priority: form.priority,
      status: "DRAFT" as const,
      audienceType: form.audienceType,
      pinned: form.pinned,
      publishAt: publishIso,
      expireAt: expireIso,
      workspaceIds: [],
    };
    if (editingId) {
      update.mutate({ ...payload, announcementId: editingId }, { onSuccess: reset });
    } else {
      create.mutate(payload, { onSuccess: reset });
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-card p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-primary/10 p-2 text-primary">
            <Megaphone className="size-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">
              {editingId
                ? t("Edit announcement", "Chỉnh sửa thông báo")
                : t("Create announcement", "Tạo thông báo mới")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t(
                "Announcements are administrator-authored site content. They are separate from personal notifications.",
                "Thông báo hệ thống do quản trị viên phát hành toàn trang, tách biệt với thông báo cá nhân.",
              )}
            </p>
          </div>
        </div>
        <form className="mt-5 grid gap-4" onSubmit={submit}>
          <label className="grid gap-1.5 text-sm font-medium">
            {t("Title", "Tiêu đề")}
            <Input
              required
              maxLength={160}
              value={form.title}
              onChange={(event) =>
                setForm((current) => ({ ...current, title: event.target.value }))
              }
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {t("Content", "Nội dung")}
            <Textarea
              required
              rows={5}
              maxLength={12000}
              value={form.content}
              onChange={(event) =>
                setForm((current) => ({ ...current, content: event.target.value }))
              }
            />
          </label>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <label className="grid gap-1.5 text-sm font-medium">
              {t("Priority", "Mức ưu tiên")}
              <select
                className="h-10 rounded-md border bg-background px-3 text-sm"
                value={form.priority}
                onChange={(event) =>
                  setForm((current) => ({ ...current, priority: event.target.value as Priority }))
                }
              >
                {(["LOW", "NORMAL", "HIGH", "URGENT"] as const).map((value) => (
                  <option key={value} value={value}>
                    {priorityText(value, t)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              {t("Audience", "Đối tượng")}
              <select
                className="h-10 rounded-md border bg-background px-3 text-sm"
                value={form.audienceType}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    audienceType: event.target.value as Audience,
                  }))
                }
              >
                <option value="ALL">{t("Everyone", "Mọi người")}</option>
                <option value="STUDENT">{t("Students", "Sinh viên")}</option>
                <option value="LECTURER">{t("Lecturers", "Giảng viên")}</option>
              </select>
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              {t("Publish at", "Thời điểm công bố")}
              <DateTimePicker
                value={form.publishAt}
                onValueChange={(publishAt) => {
                  setForm((current) => ({ ...current, publishAt }));
                  if (fieldErrors.publishAt) {
                    setFieldErrors((prev) => ({ ...prev, publishAt: undefined }));
                  }
                }}
              />
              {fieldErrors.publishAt && (
                <span role="alert" className="text-xs font-normal text-destructive">
                  {fieldErrors.publishAt}
                </span>
              )}
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              {t("Expires at", "Thời điểm hết hạn")}
              <DateTimePicker
                value={form.expireAt}
                onValueChange={(expireAt) => {
                  setForm((current) => ({ ...current, expireAt }));
                  if (fieldErrors.expireAt) {
                    setFieldErrors((prev) => ({ ...prev, expireAt: undefined }));
                  }
                }}
              />
              {fieldErrors.expireAt && (
                <span role="alert" className="text-xs font-normal text-destructive">
                  {fieldErrors.expireAt}
                </span>
              )}
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={form.pinned}
              onChange={(event) =>
                setForm((current) => ({ ...current, pinned: event.target.checked }))
              }
            />
            {t("Pin this announcement", "Ghim thông báo này")}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={saving || !form.title.trim() || !form.content.trim()}>
              {saving
                ? t("Saving…", "Đang lưu…")
                : editingId
                  ? t("Save draft", "Lưu bản nháp")
                  : t("Create draft", "Tạo bản nháp")}
            </Button>
            {editingId && (
              <Button type="button" variant="outline" onClick={reset}>
                {t("Cancel", "Hủy")}
              </Button>
            )}
          </div>
        </form>
        {formError && (
          <p role="alert" className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
            {formError}
          </p>
        )}
        {actionError && !formError && (
          <div className="mt-4">
            <ErrorState error={actionError} onRetry={() => clearMutationErrors()} />
          </div>
        )}
      </section>

      <section className="space-y-4" aria-labelledby="announcement-list-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="announcement-list-title" className="text-xl font-semibold">
              {t("Announcements", "Thông báo hệ thống")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t(
                "Draft, schedule, publish or remove MAVIS site announcements.",
                "Soạn nháp, lên lịch, công bố hoặc gỡ thông báo toàn trang MAVIS.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              className="w-64"
              placeholder={t("Search announcements", "Tìm kiếm thông báo")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <select
              className="h-10 rounded-md border bg-card px-3 text-sm"
              value={status ?? ""}
              onChange={(event) =>
                setStatus((event.target.value || undefined) as Status | undefined)
              }
            >
              <option value="">{t("All statuses", "Tất cả trạng thái")}</option>
              {(["DRAFT", "SCHEDULED", "PUBLISHED", "EXPIRED", "ARCHIVED"] as const).map(
                (value) => (
                  <option key={value} value={value}>
                    {announcementStatusText(value, t)}
                  </option>
                ),
              )}
            </select>
          </div>
        </div>
        <RequestState query={announcements} empty={false}>
          {announcements.data?.length ? (
            <div className="grid gap-3">
              {announcements.data.map((item) => (
                <article key={item.id} className="rounded-2xl border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {item.pinned && (
                          <Pin className="size-4 text-primary" aria-label={t("Pinned", "Đã ghim")} />
                        )}
                        <h3 className="font-semibold">{item.title}</h3>
                        <Badge>{announcementStatusText(item.status, t)}</Badge>
                        <Badge variant="outline">{priorityText(item.priority, t)}</Badge>
                        <Badge variant="secondary">{audienceText(item.audienceType, t)}</Badge>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                        {item.content}
                      </p>
                      <p className="mt-3 text-xs text-muted-foreground">
                        {t("Updated", "Cập nhật lúc")}{" "}
                        {formatLocalizedDateTime(item.updatedAt, locale)}{" "}
                        {t("by", "bởi")} {item.createdByName}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant="outline" onClick={() => edit(item)}>
                        <Pencil className="size-4" />
                        {t("Edit", "Sửa")}
                      </Button>
                      {item.status === "PUBLISHED" || item.status === "SCHEDULED" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={unpublish.isPending}
                          onClick={() => {
                            clearMutationErrors();
                            unpublish.mutate({ announcementId: item.id });
                          }}
                        >
                          <Undo2 className="size-4" />
                          {t("Unpublish", "Gỡ công bố")}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          disabled={publish.isPending}
                          onClick={() => {
                            clearMutationErrors();
                            publish.mutate({ announcementId: item.id });
                          }}
                        >
                          <Send className="size-4" />
                          {t("Publish", "Công bố")}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={remove.isPending}
                        onClick={() => {
                          clearMutationErrors();
                          setDeleteTarget(item);
                        }}
                      >
                        <Trash2 className="size-4" />
                        {t("Delete", "Xóa")}
                      </Button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
              {t(
                "No announcements match the current filters.",
                "Không có thông báo nào khớp bộ lọc hiện tại.",
              )}
            </p>
          )}
        </RequestState>
      </section>
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={t("Delete announcement?", "Xóa thông báo hệ thống?")}
        description={t(
          `Announcement “${deleteTarget?.title ?? ""}” will be permanently removed and hidden from all users.`,
          `Thông báo “${deleteTarget?.title ?? ""}” sẽ bị xóa vĩnh viễn và không còn hiển thị với người dùng.`,
        )}
        pending={remove.isPending}
        error={remove.error ? <ErrorState error={remove.error} /> : undefined}
        onConfirm={() => {
          if (deleteTarget) {
            remove.mutate(
              { announcementId: deleteTarget.id },
              {
                onSuccess: () => {
                  if (editingId === deleteTarget.id) reset();
                  setDeleteTarget(null);
                },
              },
            );
          }
        }}
      />
    </div>
  );
}
