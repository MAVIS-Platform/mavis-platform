"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Lock, RotateCcw, XCircle } from "lucide-react";
import { DetailPanel } from "@/components/shared/data";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MarkdownPreview } from "@/components/shared/markdown-preview";
import { useSession } from "@/hooks/use-api";
import { api, ApiError } from "@/lib/mainflow-api";
import { getLocalizedErrorMessage } from "@/lib/errors/error-messages";
import { useLocale } from "@/lib/i18n/locale-context";
import { formatQuizQuestionPrompt, sanitizeQuizPlainText } from "@/lib/format/course-display";
import { calculateQuizDurationMinutes, QuizCountdownBanner } from "./quiz-timer";

type QuestionType = "SINGLE_CHOICE" | "MULTI_CHOICE" | "TRUE_FALSE";
type Question = {
  id?: string;
  prompt: string;
  type?: QuestionType;
  options: string[];
  points?: number;
};
type Quiz = {
  version: number;
  lesson: string;
  passPercent: number;
  passed: boolean;
  latestStatus: "PASSED" | "NEEDS_RETRY" | "NOT_ATTEMPTED" | null;
  latestCorrectCount?: number | null;
  latestSubmittedAt?: string | null;
  bestPassedCorrectCount?: number | null;
  runtimeUnlocked: boolean;
  questions: Question[];
};
type QuestionResult = { id: string; correct: boolean; explanation: string };
type Result = {
  correctCount: number;
  totalQuestions: number;
  status: "PASSED" | "NEEDS_RETRY";
  questionResults?: QuestionResult[];
};

export function useCourseQuiz(workspaceId: string, labId: string, enabled: boolean) {
  const path = `workspaces/${workspaceId}/course-labs/${labId}/quiz`;
  return useQuery({
    queryKey: ["api", "course-quiz", workspaceId, labId],
    queryFn: ({ signal }) => api<Quiz>(path, { signal }),
    retry: false,
    enabled,
  });
}

export function CourseQuiz({
  workspaceId,
  labId,
  canSubmit,
  runtimeStepHref,
  submissionHref,
  showNextCta = false,
}: {
  workspaceId: string;
  labId: string;
  canSubmit: boolean;
  runtimeStepHref?: string;
  submissionHref?: string | undefined;
  showNextCta?: boolean;
}) {
  const { locale, t } = useLocale();
  const cache = useQueryClient();
  const path = `workspaces/${workspaceId}/course-labs/${labId}/quiz`;
  const quiz = useCourseQuiz(workspaceId, labId, true);
  const resolvedRuntimeHref =
    runtimeStepHref ??
    `/lab?workspace=${encodeURIComponent(workspaceId)}&assignment=${encodeURIComponent(labId)}&step=3`;
  const quizApiError = quiz.error instanceof ApiError ? quiz.error : undefined;
  const quizLocked = quizApiError?.status === 403;
  const prereqTitle =
    quizApiError?.details && typeof quizApiError.details["prerequisiteLabTitle"] === "string"
      ? quizApiError.details["prerequisiteLabTitle"]
      : undefined;
  return (
    <DetailPanel title={t("Theory and Quiz", "Lý thuyết và Quiz")}>
      {quiz.isPending && <p role="status">{t("Loading Quiz…", "Đang tải Quiz…")}</p>}
      {quiz.isError && (
        <div role="alert" className="space-y-2 text-sm">
          <p>
            {quizApiError?.status === 404
              ? t("The Quiz has not been published for this Lab.", "Lab này chưa công bố Quiz.")
              : prereqTitle
                ? t(
                    `This Quiz is locked until you pass "${prereqTitle}".`,
                    `Bài kiểm tra đang bị khóa — cần hoàn thành "${prereqTitle}" trước.`,
                  )
                : quiz.error
                  ? getLocalizedErrorMessage(quiz.error, locale)
                  : t("The Quiz could not be loaded.", "Không thể tải Quiz.")}
          </p>
          {!quizLocked && (
            <Button variant="outline" onClick={() => void quiz.refetch()}>
              {t("Retry", "Thử lại")}
            </Button>
          )}
        </div>
      )}
      {!quiz.isError && quiz.data && (
        <AttemptForm
          key={`${path}:${quiz.data.version}`}
          quiz={quiz.data}
          path={path}
          reload={() => void quiz.refetch()}
          canSubmit={canSubmit}
          runtimeStepHref={resolvedRuntimeHref}
          submissionHref={submissionHref}
          showNextCta={showNextCta}
          refreshReadiness={() => {
            void cache.invalidateQueries({ queryKey: ["api", "course-quiz", workspaceId, labId] });
            void cache.invalidateQueries({
              queryKey: ["api", "student-lab-context", workspaceId, labId],
            });
            void cache.invalidateQueries({ queryKey: ["api", "course-roadmap", workspaceId] });
            void cache.invalidateQueries({ queryKey: ["api", "workspace-gradebook", workspaceId] });
            void cache.invalidateQueries({ queryKey: ["api", "workspaces"] });
          }}
        />
      )}
    </DetailPanel>
  );
}

function questionType(question: Question): QuestionType {
  return question.type ?? "SINGLE_CHOICE";
}

function AttemptForm({
  quiz,
  path,
  reload,
  canSubmit,
  runtimeStepHref,
  submissionHref,
  showNextCta = false,
  refreshReadiness,
}: {
  quiz: Quiz;
  path: string;
  reload: () => void;
  canSubmit: boolean;
  runtimeStepHref: string;
  refreshReadiness: () => void;
  submissionHref?: string | undefined;
  showNextCta?: boolean;
}) {
  const { locale, t } = useLocale();
  const session = useSession();
  const userId = session.data?.user?.id ?? "anon";
  const [answers, setAnswers] = useState<Record<number, number[]>>({});
  const [attemptId, setAttemptId] = useState<string>();
  const [retakeMode, setRetakeMode] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [showMissingAlert, setShowMissingAlert] = useState(false);
  const timerKey = `mavis:course-quiz-timer:${userId}:${path}:v${quiz.version}`;
  const durationMinutes = calculateQuizDurationMinutes(quiz.questions.length);
  const durationSeconds = durationMinutes * 60;
  const [startedAt, setStartedAt] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!canSubmit || (quiz.runtimeUnlocked && !retakeMode) || typeof window === "undefined") {
      setStartedAt(undefined);
      return;
    }
    try {
      const stored = window.localStorage.getItem(timerKey);
      if (stored && Number.isFinite(Date.parse(stored))) {
        setStartedAt(stored);
      } else {
        const now = new Date().toISOString();
        window.localStorage.setItem(timerKey, now);
        setStartedAt(now);
      }
    } catch {
      setStartedAt(new Date().toISOString());
    }
  }, [canSubmit, quiz.runtimeUnlocked, retakeMode, timerKey]);

  const submit = useMutation({
    mutationFn: (id: string) =>
      api<Result>(`${path}/attempts`, {
        method: "POST",
        body: JSON.stringify({
          attemptId: id,
          version: quiz.version,
          selections: quiz.questions.map((_, index) => answers[index] ?? []),
        }),
      }),
    onSuccess: (result) => {
      if (result.status === "PASSED") {
        setRetakeMode(false);
        try {
          window.localStorage.removeItem(timerKey);
        } catch {
          // Ignore storage removal errors
        }
      }
      refreshReadiness();
    },
  });
  const handleRetake = () => {
    const now = new Date().toISOString();
    try {
      window.localStorage.setItem(timerKey, now);
    } catch {}
    setAnswers({});
    setAttemptId(undefined);
    setStartedAt(now);
    setRetakeMode(true);
    setTimedOut(false);
    setShowMissingAlert(false);
    submit.reset();
  };
  const attemptIdRef = useRef<string | undefined>(undefined);
  const missingQuestionNumbers = quiz.questions
    .map((_, index) => ((answers[index]?.length ?? 0) === 0 ? index + 1 : null))
    .filter((num): num is number => num !== null);
  const answered = missingQuestionNumbers.length === 0;
  const triggerSubmit = (allowPartial = false) => {
    if (submit.isPending) return;
    if (!answered && !allowPartial && !timedOut) {
      setShowMissingAlert(true);
      const firstMissing = missingQuestionNumbers[0];
      if (typeof document !== "undefined" && firstMissing) {
        document
          .getElementById(`course-quiz-q-${firstMissing - 1}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }
    setShowMissingAlert(false);
    const id = attemptIdRef.current ?? attemptId ?? crypto.randomUUID();
    attemptIdRef.current = id;
    setAttemptId(id);
    submit.mutate(id);
  };

  const toggle = (questionIndex: number, optionIndex: number, multi: boolean) => {
    setAnswers((current) => {
      const selected = current[questionIndex] ?? [];
      const next = multi
        ? selected.includes(optionIndex)
          ? selected.filter((value) => value !== optionIndex)
          : [...selected, optionIndex].sort((left, right) => left - right)
        : [optionIndex];
      return { ...current, [questionIndex]: next };
    });
    setShowMissingAlert(false);
    attemptIdRef.current = undefined;
    setAttemptId(undefined);
    submit.reset();
  };

  const answeredCount = quiz.questions.filter(
    (_, index) => (answers[index] ?? []).length > 0,
  ).length;

  return (
    <div className="space-y-5">
      {quiz.lesson && (
        <details open className="rounded-xl border bg-muted/20 p-3.5">
          <summary className="cursor-pointer select-none text-xs font-semibold text-teal-800 dark:text-teal-300">
            {t(
              "Reference Theory & Lesson Summary",
              "Nội dung Lý thuyết tham chiếu trước khi làm Quiz",
            )}
          </summary>
          <div className="mt-3 border-t pt-3">
            <MarkdownPreview markdown={quiz.lesson} />
          </div>
        </details>
      )}
      {canSubmit && (!quiz.runtimeUnlocked || retakeMode) && !submit.data && startedAt && (
        <QuizCountdownBanner
          startedAt={startedAt}
          durationSeconds={durationSeconds}
          stopped={submit.isPending}
          failed={timedOut && submit.isError}
          onExpire={() => {
            setTimedOut(true);
            if (!submit.isPending) {
              triggerSubmit(true);
            }
          }}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200/80 bg-gradient-to-r from-teal-50/80 via-emerald-50/50 to-card px-4 py-3 dark:border-teal-800/70 dark:from-teal-950/40 dark:via-emerald-950/25 dark:to-card">
        <div className="flex flex-wrap items-center gap-3 text-sm text-foreground/85">
          <span className="font-semibold text-teal-900 dark:text-teal-200">
            {t("Module Quiz", "Bài kiểm tra kiến thức")}
          </span>
          <span className="text-xs text-muted-foreground">
            {t("Passing score", "Điểm đạt")} {quiz.passPercent}% ·{" "}
            {t(
              `${answeredCount}/${quiz.questions.length} answered`,
              `Đã trả lời ${answeredCount}/${quiz.questions.length} câu`,
            )}
          </span>
        </div>
        <Badge
          variant={
            quiz.runtimeUnlocked
              ? "default"
              : (submit.data?.status ?? quiz.latestStatus) === "NEEDS_RETRY"
                ? "destructive"
                : "outline"
          }
        >
          {!canSubmit
            ? `v${quiz.version} · ${t("Preview", "Xem trước")}`
            : quiz.runtimeUnlocked
              ? `${t("Passed", "Đã đạt")} (v${quiz.version})`
              : (submit.data?.status ?? quiz.latestStatus) === "NEEDS_RETRY"
                ? `${t("Needs retry", "Chưa đạt")} (v${quiz.version})`
                : `${t("Not attempted", "Chưa hoàn thành")} (v${quiz.version})`}
        </Badge>
      </div>

      {!canSubmit ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t(
              "Preview for instructors — correct answers are hidden here.",
              "Bản xem trước cho giảng viên — đáp án đúng không hiển thị ở đây.",
            )}
          </p>
          <ol className="space-y-3">
            {quiz.questions.map((question, index) => (
              <li key={question.id ?? index} className="space-y-1 rounded-lg border p-3">
                <p className="text-sm font-medium">
                  {index + 1}. {formatQuizQuestionPrompt(question.prompt)}
                </p>
                <ul className="space-y-1 text-sm text-muted-foreground">
                  {question.options.map((option, optionIndex) => (
                    <li key={optionIndex}>{sanitizeQuizPlainText(option)}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      ) : quiz.runtimeUnlocked && !retakeMode ? (
        <div className="space-y-4 rounded-2xl border border-emerald-400 bg-emerald-50/90 p-5 text-emerald-950 shadow-sm dark:border-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-base font-bold">
                {t(
                  "Congratulations! You passed the quiz",
                  "Chúc mừng! Bạn đã hoàn thành bài kiểm tra",
                )}
              </p>
              <p role="status" className="text-sm font-medium opacity-90">
                {t("Passed", "Đã đạt")} (v{quiz.version}) ·{" "}
                {t("Quiz passed · Next step unlocked!", "Đã đạt Quiz · Đã mở khóa bước tiếp theo!")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={handleRetake}>
                <RotateCcw className="mr-2 size-4" aria-hidden="true" />
                {t("Retake Quiz", "Làm lại bài")}
              </Button>
              {showNextCta && (
                <Button
                  asChild
                  className="w-full bg-emerald-600 text-white hover:bg-emerald-700 sm:w-auto"
                >
                  <Link href={submissionHref ?? runtimeStepHref}>
                    {submissionHref
                      ? t("Proceed to Lab Submission", "Chuyển sang Nộp bài Lab")
                      : t(
                          "Proceed to Runtime Studio & Submit",
                          "Tiếp tục Runtime Studio & Nộp bài",
                        )}
                    <ArrowRight />
                  </Link>
                </Button>
              )}
            </div>
          </div>
          {submit.data?.questionResults && submit.data.questionResults.length > 0 && (
            <details className="rounded-xl border border-emerald-200 bg-white/90 p-3 text-foreground dark:bg-background/90">
              <summary className="cursor-pointer text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                {t("Review Answer Explanations", "Xem giải thích chi tiết từng câu hỏi")}
              </summary>
              <ul className="mt-3 space-y-2 text-sm">
                {submit.data.questionResults.map((result, index) => (
                  <li key={`${result.id}-${index}`} className="rounded-lg border p-3">
                    <p className="flex items-center gap-2 font-medium">
                      {result.correct ? (
                        <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <XCircle className="size-4 text-destructive" aria-hidden="true" />
                      )}
                      {t("Question", "Câu")} {index + 1}:{" "}
                      {formatQuizQuestionPrompt(quiz.questions[index]?.prompt)}
                    </p>
                    {result.explanation && (
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        💡 {sanitizeQuizPlainText(result.explanation)}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      ) : submit.data?.status === "PASSED" ? (
        <div className="space-y-2">
          <p role="status">{t("Verifying your result…", "Đang xác nhận kết quả…")}</p>
          <Button variant="outline" onClick={reload}>
            {t("Refresh result", "Tải lại kết quả")}
          </Button>
        </div>
      ) : (
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            triggerSubmit();
          }}
        >
          <div
            role="note"
            className="flex items-start gap-2 rounded-xl border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground"
          >
            <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              {t(
                submissionHref
                  ? `Score ${quiz.passPercent >= 100 ? "100%" : `>= ${quiz.passPercent}%`} on the current Quiz (v${quiz.version}) before submitting this Lab.`
                  : `Runtime Studio & Submission is locked until you score ${quiz.passPercent >= 100 ? "100%" : `>= ${quiz.passPercent}%`} on the current Quiz version (v${quiz.version}). Review the theory and retry if needed.`,
                submissionHref
                  ? `Hãy đạt tối thiểu ${quiz.passPercent >= 100 ? "100%" : `${quiz.passPercent}%`} ở Quiz hiện tại (v${quiz.version}) trước khi nộp Lab.`
                  : `Runtime Studio & Nộp bài đang bị khóa cho đến khi bạn đạt tối thiểu ${quiz.passPercent >= 100 ? "100%" : `${quiz.passPercent}%`} ở phiên bản Quiz hiện tại (v${quiz.version}). Hãy ôn lại lý thuyết và làm lại nếu cần.`,
              )}
            </span>
          </div>
          {quiz.questions.map((question, index) => {
            const type = questionType(question);
            const multi = type === "MULTI_CHOICE";
            const selectedOptions = answers[index] ?? [];
            const isMissingHighlight = showMissingAlert && selectedOptions.length === 0;
            return (
              <fieldset
                id={`course-quiz-q-${index}`}
                key={question.id ?? index}
                className={`space-y-3 rounded-2xl border bg-card p-4 shadow-xs ${
                  isMissingHighlight ? "border-destructive ring-1 ring-destructive/40" : ""
                }`}
                disabled={submit.isPending || !!submit.data}
              >
                <legend className="flex flex-wrap items-center gap-2 px-1 text-sm font-semibold text-foreground">
                  <span className="inline-flex items-center rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-800 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200">
                    {t("Question", "Câu")} {index + 1}
                  </span>
                  <span>{formatQuizQuestionPrompt(question.prompt)}</span>
                  {multi && (
                    <span className="text-xs font-normal text-muted-foreground">
                      ({t("Select all that apply", "Chọn tất cả đáp án đúng")})
                    </span>
                  )}
                </legend>
                <div className="grid gap-2 pt-1">
                  {question.options.map((option, optionIndex) => {
                    const isChecked = selectedOptions.includes(optionIndex);
                    return (
                      <label
                        key={optionIndex}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition ${
                          isChecked
                            ? "border-teal-500 bg-teal-50/70 font-medium text-teal-950 dark:border-teal-500/70 dark:bg-teal-950/40 dark:text-teal-100"
                            : "border-border/80 bg-background hover:border-teal-400/70 hover:bg-muted/40"
                        }`}
                      >
                        <input
                          type={multi ? "checkbox" : "radio"}
                          name={`question-${index}`}
                          className="mt-1 accent-teal-600"
                          required={!multi}
                          checked={isChecked}
                          onChange={() => toggle(index, optionIndex, multi)}
                        />
                        <span className="leading-6">{sanitizeQuizPlainText(option)}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
          {submit.data ? (
            <div className="space-y-4 rounded-2xl border border-rose-300 bg-rose-50/90 p-5 text-rose-950 shadow-sm dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-100">
              <div className="space-y-1">
                <p className="text-base font-bold">
                  {t("Quiz needs another attempt", "Chưa đạt điểm yêu cầu — hãy thử lại")}
                </p>
                <p role="status" className="text-sm font-medium opacity-90">
                  {t("Needs retry", "Chưa đạt")}{" "}
                  · {submit.data.correctCount}/{submit.data.totalQuestions} (
                  {Math.round(
                    (submit.data.correctCount / Math.max(submit.data.totalQuestions, 1)) * 100,
                  )}
                  %)
                </p>
              </div>
              {submit.data.questionResults && submit.data.questionResults.length > 0 && (
                <ul className="space-y-2 text-sm">
                  {submit.data.questionResults.map((result, index) => (
                    <li
                      key={`${result.id}-${index}`}
                      className="rounded-lg border bg-background/95 p-3 text-foreground"
                    >
                      <p className="flex items-center gap-2 font-medium">
                        {result.correct ? (
                          <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <XCircle className="size-4 text-destructive" aria-hidden="true" />
                        )}
                        {t("Question", "Câu")} {index + 1}:{" "}
                        {result.correct ? t("Correct", "Đúng") : t("Incorrect", "Sai")}
                        {quiz.questions[index]?.prompt
                          ? ` — ${formatQuizQuestionPrompt(quiz.questions[index].prompt)}`
                          : ""}
                      </p>
                      {result.explanation && (
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          💡 {sanitizeQuizPlainText(result.explanation)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <Button
                type="button"
                variant="outline"
                className="bg-background text-foreground"
                onClick={handleRetake}
              >
                <RotateCcw className="mr-2 size-4" aria-hidden="true" />
                {t("Retake Quiz", "Làm lại bài")}
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {showMissingAlert && missingQuestionNumbers.length > 0 && (
                <p
                  role="alert"
                  className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
                >
                  {t(
                    `You still have ${missingQuestionNumbers.length} unanswered question(s): Question ${missingQuestionNumbers.join(", ")}. Please select an answer for each highlighted question before submitting.`,
                    `Bạn còn ${missingQuestionNumbers.length} câu chưa chọn đáp án (Câu ${missingQuestionNumbers.join(", ")}). Vui lòng chọn đáp án ở các câu viền đỏ trước khi nộp bài.`,
                  )}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-end gap-3">
                <Button type="submit" disabled={submit.isPending}>
                  {submit.isPending
                    ? t("Submitting…", "Đang nộp bài…")
                    : timedOut && submit.isError
                      ? t("Resubmit quiz", "Gửi lại bài làm")
                      : t("Submit Quiz", "Nộp Quiz")}
                </Button>
              </div>
            </div>
          )}
          {submit.isError && (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
            >
              <p>{getLocalizedErrorMessage(submit.error, locale)}</p>
              {submit.error instanceof ApiError &&
                (submit.error.code === "QUIZ_STALE_VERSION" ||
                  (submit.error.status === 409 && submit.error.code !== "QUIZ_ATTEMPT_CONFLICT")) && (
                  <Button type="button" variant="outline" size="sm" onClick={reload}>
                    {t("Reload latest quiz", "Tải lại đề mới")}
                  </Button>
                )}
            </div>
          )}
        </form>
      )}
    </div>
  );
}
