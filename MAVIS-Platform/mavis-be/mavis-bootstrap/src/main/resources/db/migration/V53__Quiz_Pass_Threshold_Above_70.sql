-- Standardize the former 80% default to the current strict > 70% rule.
-- Any lecturer-defined threshold other than 80% remains unchanged.
UPDATE course_quiz_assets
SET pass_percent = 70
WHERE pass_percent = 80;

UPDATE course_quiz_drafts
SET pass_percent = 70
WHERE pass_percent = 80;

UPDATE course_quizzes
SET pass_percent = 70
WHERE pass_percent = 80;

-- Keep stored attempt status consistent with the strict comparison used at runtime.
UPDATE course_quiz_attempts attempt
SET passed = attempt.correct_count * 100 > quiz.pass_percent * jsonb_array_length(quiz.questions)
FROM course_quizzes quiz
WHERE quiz.assignment_id = attempt.assignment_id
  AND quiz.version = attempt.quiz_version;
