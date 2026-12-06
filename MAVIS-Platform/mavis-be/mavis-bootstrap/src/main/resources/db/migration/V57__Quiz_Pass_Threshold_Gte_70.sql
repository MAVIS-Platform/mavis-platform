-- Align stored quiz attempt pass status with BR-06 >= 70% threshold rule.
UPDATE course_quiz_attempts attempt
SET passed = attempt.correct_count * 100 >= quiz.pass_percent * jsonb_array_length(quiz.questions)
FROM course_quizzes quiz
WHERE quiz.assignment_id = attempt.assignment_id
  AND quiz.version = attempt.quiz_version
  AND quiz.pass_percent < 100;
