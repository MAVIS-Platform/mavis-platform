"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, FileText, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/shared/request-state";
import { MarkdownPreview } from "@/components/shared/markdown-preview";
import { useLocale } from "@/lib/i18n/locale-context";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import {
  useCourseEssays,
  useGradeCourseEssay,
  useSubmitCourseEssay,
  type CourseEssaySubmission,
} from "@/features/workspaces/course-access";

export type RubricRow = {
  title?: string | undefined;
  criterion?: string | undefined;
  points?: number | undefined;
  weightPoints?: number | undefined;
  maxScore?: number | undefined;
  description?: string | undefined;
  excellentDescription?: string | undefined;
};

/**
 * Interactive Coursera-style Essay assignment panel for course syllabus items
 * (renders prompt Markdown, 100-pt rubric table, student Markdown composer, and lecturer inline grading).
 */
export function CourseEssayItemPanel({
  workspaceId,
  itemId,
  promptMarkdown,
  rubric,
  canManage,
  active,
}: {
  workspaceId: string;
  itemId: string;
  promptMarkdown: string;
  rubric?: RubricRow[] | undefined;
  canManage: boolean;
  active: boolean;
}) {
  const { locale, t } = useLocale();
  const essaysQuery = useCourseEssays(workspaceId);
  const submitEssay = useSubmitCourseEssay(workspaceId);
  const submissions = (essaysQuery.data ?? []).filter((s) => s.courseItemId === itemId);
  const mySubmission = !canManage ? submissions[0] : undefined;

  const [answer, setAnswer] = useState("");
  const [previewMode, setPreviewMode] = useState(false);

  useEffect(() => {
    if (mySubmission?.answerMarkdown && !answer.trim()) {
      setAnswer(mySubmission.answerMarkdown);
    }
  }, [mySubmission?.answerMarkdown]);

  const wordCount = answer.trim() ? answer.trim().split(/\s+/).length : 0;

  return (
    <div className="mt-3 space-y-4 rounded-xl border border-teal-200/80 bg-teal-50/30 p-4 dark:border-teal-900 dark:bg-teal-950/20">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-teal-800 dark:text-teal-300">
            <FileText className="size-3.5" aria-hidden="true" />
            {t("Architectural Case Study Essay", "Bài Tập Tự Luận Kiến Trúc (Case Study)")}
          </span>
          {mySubmission && (
            <Badge
              variant={
                mySubmission.status === "GRADED"
                  ? "success"
                  : mySubmission.status === "RETURNED"
                    ? "destructive"
                    : "secondary"
              }
            >
              {mySubmission.status === "GRADED"
                ? t(
                    `Graded: ${mySubmission.score ?? 0}/100`,
                    `Đã chấm: ${mySubmission.score ?? 0}/100 điểm`,
                  )
                : mySubmission.status === "RETURNED"
                  ? t("Revision Requested", "Cần chỉnh sửa")
                  : t("Submitted · Pending Review", "Đã nộp · Chờ chấm")}
            </Badge>
          )}
        </div>
        <div className="rounded-lg border bg-background p-3 text-sm">
          <MarkdownPreview markdown={promptMarkdown} />
        </div>
      </div>

      {Array.isArray(rubric) && rubric.length > 0 && (
        <div className="overflow-x-auto rounded-lg border bg-background">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-semibold">{t("Rubric Criterion", "Tiêu chí chấm điểm")}</th>
                <th className="px-3 py-2 font-semibold">{t("Weight", "Điểm tối đa")}</th>
                <th className="px-3 py-2 font-semibold">{t("Standard", "Mô tả đạt xuất sắc")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rubric.map((row, idx) => (
                <tr key={idx}>
                  <td className="px-3 py-2 font-medium">{row.title || row.criterion || t(`Criterion ${idx + 1}`, `Tiêu chí ${idx + 1}`)}</td>
                  <td className="mavis-tabular px-3 py-2 font-semibold text-primary">
                    {row.weightPoints ?? row.maxScore ?? row.points ?? 0} {t("pts", "đ")}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {row.description ?? row.excellentDescription ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {essaysQuery.isError && (
        <ErrorState
          error={essaysQuery.error}
          onRetry={() => void essaysQuery.refetch()}
        />
      )}

      {mySubmission?.status === "RETURNED" && (
        <div
          role="status"
          className="space-y-1.5 rounded-lg border border-amber-400 bg-amber-50/80 p-3 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/35 dark:text-amber-100"
        >
          <p className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            {t("Revision Feedback from Lecturer", "Yêu cầu chỉnh sửa từ Giảng viên")}
          </p>
          {mySubmission.feedback && (
            <p className="whitespace-pre-wrap leading-5">{mySubmission.feedback}</p>
          )}
          <p className="text-[11px] opacity-85">
            {t(
              "Update your answer below and resubmit when ready.",
              "Chỉnh sửa bài làm bên dưới và nộp lại khi sẵn sàng.",
            )}
          </p>
        </div>
      )}

      {mySubmission?.status === "GRADED" && (
        <div className="space-y-2 rounded-lg border border-emerald-300 bg-emerald-50/70 p-3 text-xs text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100">
          <p className="flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
            {t("Lecturer Feedback", "Nhận xét của Giảng viên")} · {mySubmission.score ?? 0}/100
          </p>
          {mySubmission.feedback && (
            <p className="mt-1 whitespace-pre-wrap leading-5">{mySubmission.feedback}</p>
          )}
          <p className="border-t border-emerald-300/60 pt-2 text-[11px] font-medium text-emerald-900 dark:border-emerald-800 dark:text-emerald-200">
            {t(
              "This essay has already been graded, so it is now read-only.",
              "Bài tự luận này đã được Giảng viên chấm điểm hoàn tất và chuyển sang chế độ chỉ đọc.",
            )}
          </p>
        </div>
      )}

      {!canManage && mySubmission?.status === "GRADED" && mySubmission.answerMarkdown && (
        <div className="space-y-1.5 rounded-lg border bg-background p-3 text-sm">
          <p className="text-xs font-semibold text-muted-foreground">
            {t("Your graded submission", "Bài làm tự luận đã chấm")}
          </p>
          <MarkdownPreview markdown={mySubmission.answerMarkdown} />
        </div>
      )}

      {!canManage && active && mySubmission?.status !== "GRADED" && (
        <div className="space-y-2 border-t border-teal-200/70 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-foreground" htmlFor={`essay-${itemId}`}>
              {t("Your Essay Answer (Markdown)", "Bài làm Tự luận của bạn (hỗ trợ Markdown & code Java/C#/YAML)")}
            </label>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>{wordCount} {t("words", "từ")}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => setPreviewMode((p) => !p)}
              >
                {previewMode ? t("Edit", "Soạn thảo") : t("Preview", "Xem trước")}
              </Button>
            </div>
          </div>
          {previewMode ? (
            <div className="min-h-36 rounded-lg border bg-background p-3 text-sm">
              <MarkdownPreview markdown={answer || t("*Nothing written yet*", "*Chưa có nội dung*")} />
            </div>
          ) : (
            <textarea
              id={`essay-${itemId}`}
              className="min-h-36 w-full rounded-lg border bg-background p-3 text-sm"
              value={answer}
              maxLength={50000}
              placeholder={t(
                "Write your architectural analysis, code snippets, or Saga/Gateway configuration here…",
                "Nhập bài phân tích kiến trúc, đoạn mã Java/C#/YAML hoặc bảng trạng thái tại đây…",
              )}
              onChange={(event) => {
                setAnswer(event.target.value);
                submitEssay.reset();
              }}
            />
          )}
          {submitEssay.error && (
            <p role="alert" className="text-xs text-destructive">
              {getLocalizedErrorMessage(submitEssay.error, locale)}
            </p>
          )}
          {submitEssay.isSuccess && (
            <p role="status" className="text-xs font-medium text-emerald-700">
              {t("Essay submitted! Pending lecturer review.", "Đã nộp bài tự luận thành công!")}
            </p>
          )}
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              className="bg-teal-600 text-white hover:bg-teal-700"
              disabled={!answer.trim() || submitEssay.isPending}
              onClick={() => submitEssay.mutate({ itemId, answerMarkdown: answer.trim() })}
            >
              <Send className="mr-1.5 size-3.5" aria-hidden="true" />
              {submitEssay.isPending
                ? t("Submitting…", "Đang nộp…")
                : mySubmission
                  ? t("Update Essay Submission", "Cập nhật Bài Tự luận")
                  : t("📤 Submit Chapter Essay", "📤 Nộp Bài Tự Luận Chương Này")}
            </Button>
          </div>
        </div>
      )}

      {canManage && (
        <div className="space-y-2 border-t border-teal-200/70 pt-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-teal-950 dark:text-teal-100">
            <Clock3 className="size-3.5 text-teal-600" aria-hidden="true" />
            {t("Student Essay Submissions for This Chapter", "Bài Tự Luận Sinh Viên Đã Nộp Ở Chương Này")} ({submissions.length})
          </p>
          {submissions.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("No student submissions for this essay yet.", "Chưa có sinh viên nào nộp bài tự luận này.")}
            </p>
          ) : (
            <div className="space-y-3">
              {submissions.map((sub) => (
                <LecturerEssayRow key={sub.id} workspaceId={workspaceId} submission={sub} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function LecturerEssayRow({
  workspaceId,
  submission,
}: {
  workspaceId: string;
  submission: CourseEssaySubmission;
}) {
  const { locale, t } = useLocale();
  const grade = useGradeCourseEssay(workspaceId);
  const [score, setScore] = useState<string>(submission.score != null ? String(submission.score) : "");
  const [feedback, setFeedback] = useState<string>(submission.feedback ?? "");
  const [validationError, setValidationError] = useState<{ en: string; vi: string } | null>(null);
  const parsedScore = score.trim() === "" ? Number.NaN : Number(score);
  const scoreInvalid = !Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 100;
  const finalized = submission.status === "GRADED";

  return (
    <div className="space-y-3 rounded-xl border bg-background p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-semibold text-foreground">{submission.studentName}</span>{" "}
          <span className="text-muted-foreground">({submission.studentEmail})</span>
          <p className="text-[11px] text-muted-foreground">
            {submission.itemTitle} · {new Date(submission.submittedAt).toLocaleString()}
          </p>
        </div>
        <Badge
          variant={
            finalized
              ? "success"
              : submission.status === "RETURNED"
                ? "warning"
                : "secondary"
          }
        >
          {finalized
            ? `${submission.score ?? 0}/100`
            : submission.status === "RETURNED"
              ? t("Revision requested", "Đã yêu cầu sửa")
              : t("Submitted", "Chờ chấm")}
        </Badge>
      </div>
      <div className="max-h-56 overflow-y-auto rounded-lg border bg-muted/20 p-3 text-sm">
        <MarkdownPreview markdown={submission.answerMarkdown} />
      </div>
      {finalized ? (
        <div className="space-y-1 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
          <p className="font-medium">
            {t("Finalized grade — read-only.", "Đã chốt điểm — chỉ đọc.")}
          </p>
          {submission.feedback && (
            <p className="whitespace-pre-wrap text-foreground/85">{submission.feedback}</p>
          )}
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-[120px_minmax(0,1fr)_auto_auto]">
          <input
            type="number"
            min={0}
            max={100}
            step={0.5}
            aria-label={t("Essay score out of 100", "Điểm tự luận (/100)")}
            aria-invalid={Boolean(validationError) && scoreInvalid}
            placeholder="0–100"
            className={`h-9 rounded-md border bg-background px-2.5 text-xs font-semibold ${
              validationError && scoreInvalid ? "border-destructive" : ""
            }`}
            value={score}
            onChange={(e) => {
              setValidationError(null);
              if (grade.error || grade.isSuccess) grade.reset();
              setScore(e.target.value);
            }}
          />
          <input
            type="text"
            maxLength={10000}
            aria-label={t("Lecturer feedback", "Nhận xét cho sinh viên")}
            placeholder={t("Enter rubric feedback…", "Nhập nhận xét theo Rubric…")}
            className="h-9 rounded-md border bg-background px-2.5 text-xs"
            value={feedback}
            onChange={(e) => {
              setValidationError(null);
              if (grade.error || grade.isSuccess) grade.reset();
              setFeedback(e.target.value);
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={grade.isPending}
            onClick={() => {
              if (!feedback.trim()) {
                grade.reset();
                setValidationError({
                  en: "Enter feedback when requesting a revision.",
                  vi: "Nhập nhận xét hướng dẫn khi yêu cầu sửa lại.",
                });
                return;
              }
              setValidationError(null);
              grade.mutate({
                submissionId: submission.id,
                score: score.trim() && !scoreInvalid ? parsedScore : null,
                feedback: feedback.trim(),
                status: "RETURNED",
              });
            }}
          >
            {t("Request Revision", "Yêu cầu làm lại")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={grade.isPending}
            onClick={() => {
              if (scoreInvalid) {
                grade.reset();
                setValidationError({
                  en: "Enter an essay score between 0 and 100.",
                  vi: "Nhập điểm tự luận từ 0 đến 100.",
                });
                return;
              }
              setValidationError(null);
              grade.mutate({
                submissionId: submission.id,
                score: parsedScore,
                feedback: feedback.trim(),
                status: "GRADED",
              });
            }}
          >
            {grade.isPending ? t("Saving…", "Đang lưu…") : t("Save Grade", "Lưu Điểm")}
          </Button>
        </div>
      )}
      {validationError && (
        <p role="alert" className="text-xs text-destructive">
          {t(validationError.en, validationError.vi)}
        </p>
      )}
      {grade.error && <ErrorState error={grade.error} />}
      {grade.isSuccess && (
        <p role="status" className="text-[11px] font-medium text-emerald-700">
          {t("Grade saved.", "Đã lưu điểm & nhận xét.")}
        </p>
      )}
    </div>
  );
}
