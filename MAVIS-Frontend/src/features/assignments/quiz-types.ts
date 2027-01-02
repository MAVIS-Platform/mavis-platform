export type QuizQuestionType = "SINGLE_CHOICE" | "MULTI_CHOICE" | "TRUE_FALSE";

export type QuizImportFormat = "notebooklm" | "json" | "csv";

export type QuizQuestion = {
  id?: string;
  prompt: string;
  type: QuizQuestionType;
  options: string[];
  correctOption?: number | null;
  correctOptions?: number[] | null;
  explanation?: string;
  points?: number;
};

export type QuizDraft = {
  lesson: string;
  passPercent: number;
  questions: QuizQuestion[];
};

export const DEFAULT_PASS_PERCENT = 70;

/**
 * Detect a supported import format without changing the parser contract.
 * Returning null keeps ambiguous input explicit so the UI can ask the user
 * to choose a parser instead of silently guessing.
 */
export function detectQuizImportFormat(text: string): QuizImportFormat | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const strippedFence = trimmed
    .replace(/^```(?:json|markdown|md)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(strippedFence) as unknown;
    const root =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : { questions: parsed };
    const entries = Array.isArray(root["questions"])
      ? root["questions"]
      : Array.isArray(root["quiz"])
        ? root["quiz"]
        : Array.isArray(parsed)
          ? parsed
          : [];
    const hasNotebookLmShape = entries.some((entry) => {
      if (!entry || typeof entry !== "object") return false;
      const value = entry as Record<string, unknown>;
      return ["answerOptions", "choices", "rationale", "isCorrect"].some((key) => key in value);
    });
    if (hasNotebookLmShape || Array.isArray(root["quiz"])) return "notebooklm";
    if (entries.length > 0) {
      const hasQuizShape = entries.every(
        (entry) =>
          entry &&
          typeof entry === "object" &&
          ("prompt" in entry || "question" in entry) &&
          ("options" in entry || "choices" in entry),
      );
      if (hasQuizShape) return "json";
    }
  } catch {
    // Continue with CSV and NotebookLM Markdown detection.
  }

  const lines = trimmed.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length >= 2 && lines.some((line) => line.includes(","))) {
    const header = lines[0]!.split(",").map((value) => value.trim().toLowerCase());
    if (header.includes("prompt") || header.includes("type") || lines[1]!.split(",").length >= 4)
      return "csv";
  }

  const hasQuestion = lines.some((line) =>
    /^(?:#{1,4}\s*)?(?:\*\*)?(?:(?:Question|Câu)\s+\d+|\d+[.)])\s*[:.-]?/i.test(line.trim()),
  );
  const hasAnswer = lines.some(
    (line) =>
      /^(?:[-*]\s*)?(?:\*\*)?[A-Ha-h][.)]\s+/.test(line.trim()) ||
      /^[-*]?\s*\[[xX ]\]/.test(line.trim()) ||
      /^(?:\*\*)?(?:Answer|Correct|Đáp án)/i.test(line.trim()),
  );
  return hasQuestion && hasAnswer ? "notebooklm" : null;
}

export function emptyQuestion(type: QuizQuestionType = "SINGLE_CHOICE"): QuizQuestion {
  if (type === "TRUE_FALSE") {
    return {
      prompt: "",
      type,
      options: ["True", "False"],
      correctOption: 0,
      explanation: "",
      points: 1,
    };
  }
  if (type === "MULTI_CHOICE") {
    return {
      prompt: "",
      type,
      options: ["", "", ""],
      correctOptions: [],
      explanation: "",
      points: 1,
    };
  }
  return { prompt: "", type, options: ["", ""], correctOption: null, explanation: "", points: 1 };
}

export function questionErrors(question: QuizQuestion, index: number, locale: "en" | "vi" = "en") {
  const errors: string[] = [];
  const prefix = locale === "vi" ? `Câu ${index + 1}` : `Question ${index + 1}`;
  if (!question.prompt?.trim())
    errors.push(
      locale === "vi" ? `${prefix}: thiếu nội dung câu hỏi` : `${prefix}: prompt is required`,
    );
  const options = question.options ?? [];
  if (options.length < 2 || options.length > 8)
    errors.push(
      locale === "vi" ? `${prefix}: cần từ 2 đến 8 lựa chọn` : `${prefix}: needs 2–8 options`,
    );
  if (options.some((option) => !option?.trim()))
    errors.push(
      locale === "vi"
        ? `${prefix}: không được để trống lựa chọn`
        : `${prefix}: options cannot be empty`,
    );
  const type = question.type ?? "SINGLE_CHOICE";
  if (!["SINGLE_CHOICE", "MULTI_CHOICE", "TRUE_FALSE"].includes(type))
    errors.push(
      locale === "vi" ? `${prefix}: loại câu hỏi không hỗ trợ` : `${prefix}: unsupported type`,
    );
  if (type === "TRUE_FALSE" && options.length !== 2)
    errors.push(
      locale === "vi"
        ? `${prefix}: Đúng/Sai cần đúng 2 lựa chọn`
        : `${prefix}: true/false needs exactly 2 options`,
    );
  if (type === "MULTI_CHOICE") {
    const correct = question.correctOptions ?? [];
    if (!correct.length)
      errors.push(
        locale === "vi"
          ? `${prefix}: chọn ít nhất một đáp án đúng`
          : `${prefix}: choose at least one correct option`,
      );
    if (new Set(correct).size !== correct.length)
      errors.push(
        locale === "vi"
          ? `${prefix}: đáp án đúng bị trùng lặp`
          : `${prefix}: correct options contain duplicates`,
      );
    if (correct.some((value) => !Number.isInteger(value) || value < 0 || value >= options.length))
      errors.push(
        locale === "vi"
          ? `${prefix}: đáp án đúng nằm ngoài phạm vi`
          : `${prefix}: correct option is out of range`,
      );
  } else if (
    question.correctOption === null ||
    question.correctOption === undefined ||
    !Number.isInteger(question.correctOption) ||
    question.correctOption < 0 ||
    question.correctOption >= options.length
  ) {
    errors.push(
      locale === "vi" ? `${prefix}: chọn một đáp án đúng` : `${prefix}: choose one correct option`,
    );
  }
  const points = question.points ?? 1;
  if (!Number.isInteger(points) || points < 1 || points > 100)
    errors.push(
      locale === "vi" ? `${prefix}: điểm phải từ 1–100` : `${prefix}: points must be 1–100`,
    );
  return errors;
}

export function quizErrors(draft: QuizDraft, locale: "en" | "vi" = "en") {
  const errors: string[] = [];
  if (!draft.lesson?.trim())
    errors.push(locale === "vi" ? "Cần nhập tên/tóm tắt bài Quiz" : "Lesson text is required");
  if (!Number.isInteger(draft.passPercent) || draft.passPercent < 1 || draft.passPercent > 100)
    errors.push(locale === "vi" ? "Ngưỡng đạt phải từ 1–100%" : "Pass percent must be 1–100");
  if (!draft.questions?.length)
    errors.push(locale === "vi" ? "Cần thêm ít nhất một câu hỏi" : "Add at least one question");
  if (draft.questions.length > 50)
    errors.push(locale === "vi" ? "Tối đa 50 câu hỏi" : "At most 50 questions");
  draft.questions.forEach((question, index) =>
    errors.push(...questionErrors(question, index, locale)),
  );
  return errors;
}

function parseCorrect(value: string) {
  return value
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => Number(part));
}

function normalizeJsonType(value: unknown): QuizQuestionType {
  const type = typeof value === "string" ? value.trim().toUpperCase() : "SINGLE_CHOICE";
  if (type === "SINGLE_SELECT" || type === "SINGLE_CHOICE") return "SINGLE_CHOICE";
  if (type === "MULTI_SELECT" || type === "MULTI_CHOICE") return "MULTI_CHOICE";
  if (type === "TRUE_FALSE" || type === "TRUE/FALSE") return "TRUE_FALSE";
  return "SINGLE_CHOICE";
}

type JsonOption = { text: string; value?: string };

function normalizeJsonOptions(value: unknown): JsonOption[] {
  if (!Array.isArray(value)) return [];
  return value.map((option) => {
    if (option && typeof option === "object") {
      const record = option as Record<string, unknown>;
      return {
        text: typeof record["text"] === "string" ? record["text"] : String(record["value"] ?? ""),
        ...(typeof record["value"] === "string" ? { value: record["value"] } : {}),
      };
    }
    return { text: String(option) };
  });
}

function optionIndex(value: unknown, options: JsonOption[]): number | undefined {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  const byValue = options.findIndex((option) => option.value?.trim().toLowerCase() === normalized);
  if (byValue >= 0) return byValue;
  const byText = options.findIndex((option) => option.text.trim().toLowerCase() === normalized);
  if (byText >= 0) return byText;
  if (/^[a-z]$/i.test(normalized)) return normalized.charCodeAt(0) - "a".charCodeAt(0);
  const numeric = Number(normalized);
  return Number.isInteger(numeric) ? numeric : undefined;
}

function normalizeJsonQuestion(
  raw: unknown,
  index: number,
  locale: "en" | "vi" = "en",
): QuizQuestion {
  if (!raw || typeof raw !== "object") {
    throw new Error(
      locale === "vi"
        ? `Câu ${index + 1} phải là một đối tượng JSON hợp lệ.`
        : `Question ${index + 1} must be an object`,
    );
  }
  const value = raw as Record<string, unknown>;
  const sourceOptions = normalizeJsonOptions(value["options"]);
  const options = sourceOptions.map((option) => option.text);
  const type = normalizeJsonType(value["type"]);
  const rawMulti = Array.isArray(value["correctOptions"])
    ? value["correctOptions"]
    : Array.isArray(value["correctAnswers"])
      ? value["correctAnswers"]
      : null;
  const correctOptions = rawMulti
    ?.map((answer) => optionIndex(answer, sourceOptions))
    .filter((answer): answer is number => answer !== undefined);
  const correctOption = optionIndex(
    value["correctOption"] ?? value["correctAnswer"],
    sourceOptions,
  );
  return {
    ...(typeof value["id"] === "string" ? { id: value["id"] } : {}),
    prompt:
      typeof value["prompt"] === "string"
        ? value["prompt"]
        : typeof value["question"] === "string"
          ? value["question"]
          : "",
    type,
    options,
    ...(type === "MULTI_CHOICE" && correctOptions ? { correctOptions } : {}),
    ...(type !== "MULTI_CHOICE" && correctOption !== undefined ? { correctOption } : {}),
    explanation: typeof value["explanation"] === "string" ? value["explanation"] : "",
    points: typeof value["points"] === "number" ? value["points"] : 1,
  };
}

export function parseQuizJson(
  text: string,
  locale: "en" | "vi" = "en",
): { draft: QuizDraft; errors: string[] } {
  const parsed = JSON.parse(text) as unknown;
  const source =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { questions: parsed };
  const rawQuestions = Array.isArray(source["questions"]) ? source["questions"] : [];
  const questions = rawQuestions.map((question, index) =>
    normalizeJsonQuestion(question, index, locale),
  );
  const draft: QuizDraft = {
    lesson:
      typeof source["lesson"] === "string"
        ? source["lesson"]
        : typeof source["title"] === "string"
          ? source["title"]
          : "",
    passPercent:
      typeof source["passPercent"] === "number" ? source["passPercent"] : DEFAULT_PASS_PERCENT,
    questions,
  };
  const errors = questions.flatMap((question, index) => questionErrors(question, index, locale));
  if (!Number.isInteger(draft.passPercent) || draft.passPercent < 1 || draft.passPercent > 100)
    errors.push(locale === "vi" ? "Ngưỡng đạt phải từ 1–100%" : "Pass percent must be 1–100");
  return { draft, errors };
}

function parseCsvRows(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (character !== "\r") {
      cell += character;
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((value) => value.some((cellValue) => cellValue.trim()));
}

export function parseQuizCsv(
  text: string,
  locale: "en" | "vi" = "en",
): { draft: QuizDraft; errors: string[] } {
  const rows = parseCsvRows(text);
  if (!rows.length) {
    return {
      draft: { lesson: "", passPercent: DEFAULT_PASS_PERCENT, questions: [] },
      errors: [locale === "vi" ? "Tệp CSV đang trống." : "CSV is empty"],
    };
  }
  const first = rows[0]!.map((value) => value.trim().toLowerCase());
  const hasHeader = first.includes("prompt") || first.includes("type");
  const data = hasHeader ? rows.slice(1) : rows;
  const header = hasHeader
    ? first
    : ["type", "prompt", "options", "correct", "explanation", "points"];
  const questions: QuizQuestion[] = [];
  const errors: string[] = [];
  data.forEach((values, index) => {
    const record = Object.fromEntries(header.map((key, column) => [key, values[column] ?? ""]));
    const typeValue = (record["type"] || "SINGLE_CHOICE").trim().toUpperCase();
    const type = (
      ["SINGLE_CHOICE", "MULTI_CHOICE", "TRUE_FALSE"].includes(typeValue)
        ? typeValue
        : "SINGLE_CHOICE"
    ) as QuizQuestionType;
    const options = (record["options"] ?? "").split("|").map((value) => value.trim());
    const correct = parseCorrect(record["correct"] ?? "");
    const question: QuizQuestion = {
      prompt: record["prompt"] ?? "",
      type,
      options,
      ...(type === "MULTI_CHOICE"
        ? { correctOptions: correct }
        : { correctOption: correct[0] ?? null }),
      explanation: record["explanation"] ?? "",
      points: Number(record["points"] || 1),
    };
    questions.push(question);
    errors.push(...questionErrors(question, index, locale));
  });
  const draft: QuizDraft = {
    lesson: "",
    passPercent: DEFAULT_PASS_PERCENT,
    questions,
  };
  return { draft, errors };
}

export function quizToJson(draft: QuizDraft) {
  return JSON.stringify(draft, null, 2);
}

export function quizToCsv(questions: QuizQuestion[]) {
  const escape = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const lines = ["type,prompt,options,correct,explanation,points"];
  for (const question of questions) {
    const correct =
      question.type === "MULTI_CHOICE"
        ? (question.correctOptions ?? []).join("|")
        : String(question.correctOption ?? "");
    lines.push(
      [
        question.type,
        escape(question.prompt),
        escape(question.options.join("|")),
        correct,
        escape(question.explanation ?? ""),
        String(question.points ?? 1),
      ].join(","),
    );
  }
  return lines.join("\n");
}

export function parseNotebookLmQuiz(
  text: string,
  locale: "en" | "vi" = "en",
): { draft: QuizDraft; errors: string[] } {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      draft: { lesson: "", passPercent: DEFAULT_PASS_PERCENT, questions: [] },
      errors: [locale === "vi" ? "Nội dung NotebookLM đang trống." : "NotebookLM input is empty"],
    };
  }
  const strippedFence = trimmed
    .replace(/^```(?:json|markdown|md)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (strippedFence.startsWith("{") || strippedFence.startsWith("[")) {
    try {
      const rawParsed = JSON.parse(strippedFence) as unknown;
      const root =
        rawParsed && typeof rawParsed === "object" && !Array.isArray(rawParsed)
          ? (rawParsed as Record<string, unknown>)
          : { questions: rawParsed };
      const listRaw = Array.isArray(root["questions"])
        ? root["questions"]
        : Array.isArray(root["quiz"])
          ? root["quiz"]
          : [];
      const questions: QuizQuestion[] = listRaw.map((entry) => {
        const rec = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
        const prompt = String(rec["prompt"] ?? rec["question"] ?? "").trim();
        const answerOptions = Array.isArray(rec["answerOptions"])
          ? rec["answerOptions"]
          : Array.isArray(rec["options"])
            ? rec["options"]
            : Array.isArray(rec["choices"])
              ? rec["choices"]
              : [];
        const options: string[] = [];
        const correctIndexes: number[] = [];
        const rationales: string[] = [];
        answerOptions.forEach((opt, idx) => {
          if (opt && typeof opt === "object") {
            const optRec = opt as Record<string, unknown>;
            options.push(String(optRec["text"] ?? optRec["label"] ?? "").trim());
            if (optRec["isCorrect"] === true || optRec["correct"] === true) {
              correctIndexes.push(idx);
            }
            if (typeof optRec["rationale"] === "string" && optRec["rationale"].trim()) {
              rationales.push(optRec["rationale"].trim());
            }
          } else {
            options.push(String(opt ?? "").trim());
          }
        });
        if (correctIndexes.length === 0) {
          if (Array.isArray(rec["correctOptions"])) {
            for (const c of rec["correctOptions"]) {
              if (typeof c === "number") correctIndexes.push(c);
            }
          } else if (typeof rec["correctOption"] === "number") {
            correctIndexes.push(rec["correctOption"]);
          } else if (typeof rec["correctIndex"] === "number") {
            correctIndexes.push(rec["correctIndex"]);
          } else if (typeof rec["answer"] === "string") {
            const letter = rec["answer"].trim().toUpperCase();
            if (/^[A-H]$/.test(letter)) {
              correctIndexes.push(letter.charCodeAt(0) - 65);
            }
          }
        }
        const typeValue = typeof rec["type"] === "string" ? rec["type"].toUpperCase() : "";
        const type: QuizQuestionType =
          typeValue === "MULTI_CHOICE" || correctIndexes.length > 1
            ? "MULTI_CHOICE"
            : typeValue === "TRUE_FALSE"
              ? "TRUE_FALSE"
              : "SINGLE_CHOICE";
        const explanation = String(
          rec["explanation"] ?? rec["rationale"] ?? rationales[0] ?? "",
        ).trim();
        return {
          prompt,
          type,
          options,
          ...(type === "MULTI_CHOICE"
            ? { correctOptions: correctIndexes }
            : { correctOption: correctIndexes[0] ?? 0 }),
          explanation,
          points: typeof rec["points"] === "number" ? rec["points"] : 1,
        };
      });
      const draft: QuizDraft = {
        lesson: String(root["lesson"] ?? root["title"] ?? "").trim(),
        passPercent:
          typeof root["passPercent"] === "number" ? root["passPercent"] : DEFAULT_PASS_PERCENT,
        questions,
      };
      const errors = questions.length
        ? questions.flatMap((q, i) => questionErrors(q, i, locale))
        : [
            locale === "vi"
              ? "Không tìm thấy câu hỏi nào trong JSON NotebookLM."
              : "No questions found in NotebookLM JSON",
          ];
      return { draft, errors };
    } catch {
      // Fall through to Markdown parser below if JSON parse fails.
    }
  }

  const lines = strippedFence.split(/\r?\n/);
  const blocks: string[][] = [];
  let current: string[] = [];
  const questionStartRe =
    /^(?:#{1,4}\s*)?(?:\*\*)?(?:(?:Question|Câu)\s+\d+|\d+[.)])\s*[:.-]?\s*(?:\*\*)?/i;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (questionStartRe.test(line) && current.length > 0) {
      blocks.push(current);
      current = [line];
    } else if (questionStartRe.test(line) || current.length > 0) {
      current.push(line);
    }
  }
  if (current.length > 0) blocks.push(current);

  const questions: QuizQuestion[] = [];
  for (const block of blocks) {
    const promptLine = block[0]!.replace(questionStartRe, "").replace(/\*\*$/g, "").trim();
    const options: string[] = [];
    const checkedCorrect: number[] = [];
    let explicitCorrect: number[] = [];
    let explanation = "";
    for (let i = 1; i < block.length; i += 1) {
      const line = block[i]!;
      const checkedMatch = line.match(/^[-*]?\s*\[(x|X| )\]\s*(?:[A-Ha-h][.)]\s*)?(.+)$/);
      const optMatch = !checkedMatch
        ? line.match(/^(?:[-*]\s*)?(?:\*\*)?([A-Ha-h])[.)](?:\*\*)?\s+(.+)$/)
        : null;
      const ansMatch = line.match(
        /^(?:\*\*)?(?:Answer|Correct|Đáp án(?:\s+đúng)?)(?:\*\*)?\s*[:：]\s*(.+)$/i,
      );
      const expMatch = line.match(
        /^(?:\*\*)?(?:Explanation|Rationale|Giải thích)(?:\*\*)?\s*[:：]\s*(.+)$/i,
      );
      if (checkedMatch) {
        const idx = options.length;
        options.push(checkedMatch[2]!.trim());
        if (checkedMatch[1]!.toLowerCase() === "x") checkedCorrect.push(idx);
      } else if (optMatch) {
        let textVal = optMatch[2]!.trim();
        if (/\((?:đúng|correct)\)\s*$/i.test(textVal) || /^✓\s*/.test(textVal)) {
          checkedCorrect.push(options.length);
          textVal = textVal
            .replace(/\((?:đúng|correct)\)\s*$/i, "")
            .replace(/^✓\s*/, "")
            .trim();
        }
        options.push(textVal);
      } else if (ansMatch) {
        const letters = [...ansMatch[1]!.toUpperCase().matchAll(/\b([A-H])\b/g)].map(
          (m) => m[1]!.charCodeAt(0) - 65,
        );
        if (letters.length > 0) explicitCorrect = letters;
      } else if (expMatch) {
        explanation = expMatch[1]!.trim();
      } else if (options.length === 0 && !ansMatch && !expMatch) {
        // Multi-line prompt continuation ignored cleanly or keep concise
      }
    }
    const finalCorrect = explicitCorrect.length > 0 ? explicitCorrect : checkedCorrect;
    const uniqueCorrect = [...new Set(finalCorrect)].filter(
      (idx) => idx >= 0 && idx < options.length,
    );
    const type: QuizQuestionType = uniqueCorrect.length > 1 ? "MULTI_CHOICE" : "SINGLE_CHOICE";
    questions.push({
      prompt: promptLine,
      type,
      options,
      ...(type === "MULTI_CHOICE"
        ? { correctOptions: uniqueCorrect }
        : { correctOption: uniqueCorrect[0] ?? 0 }),
      explanation,
      points: 1,
    });
  }

  const draft: QuizDraft = { lesson: "", passPercent: DEFAULT_PASS_PERCENT, questions };
  const errors = questions.length
    ? questions.flatMap((q, i) => questionErrors(q, i, locale))
    : [
        locale === "vi"
          ? "Không nhận diện được câu hỏi từ Markdown hoặc JSON của NotebookLM."
          : "Could not recognize NotebookLM Markdown or JSON questions.",
      ];
  return { draft, errors };
}
