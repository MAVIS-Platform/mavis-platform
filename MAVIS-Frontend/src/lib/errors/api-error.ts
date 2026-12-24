export const publicErrors = {
  PREFLIGHT_FAILED: "Lab source failed environment validation. Ask your lecturer to check Studio setup.",
  INCOMPLETE_SCENARIO: "Complete a Start, Stop, or Scale action before finishing the Studio session.",
  DELETE_BUSY: "Stop active analysis or runtime sessions before deleting this item.",
  DELETE_PROTECTED:
    "Published references, submitted work, and runtime-linked snapshots cannot be deleted.",
  DELETE_REFERENCED:
    "This resource is linked to active labs or revisions and cannot be deleted.",
  LOGIN_CREDENTIALS: "Incorrect email or password.",
  LOGIN_VERIFICATION: "Verify your email before signing in.",
  LOGIN_LOCKED: "Your account is locked. Contact an administrator for help.",
  AUTH_CODE_INVALID: "Incorrect verification code. Check and try again.",
  AUTH_CODE_EXPIRED: "Verification code expired. Request a new code.",
  AUTH_CODE_USED: "This verification code was already used. Request a new code.",
  AUTH_RESET_INVALID: "Incorrect password reset code. Check and try again.",
  AUTH_RESET_EXPIRED: "Password reset code expired. Request a new code.",
  AUTH_RESET_USED: "This password reset code was already used. Request a new code.",
  AUTH_PASSWORD_POLICY: "Password must be 6–100 characters.",
  AUTH_INPUT_INVALID: "Check the highlighted fields and try again.",
  AUTH_VERIFICATION_UNAVAILABLE: "Could not verify email with this code. Check it or sign in.",
  AUTH_EMAIL_DELIVERY: "Could not send the email right now. Try again shortly.",
  AUTH_OAUTH_UNCONFIGURED: "Third-party sign-in is not configured here. Use email instead.",
  AUTH_OAUTH_FAILED: "Third-party sign-in failed. Please try again.",
  AUTH_OAUTH_EMAIL_UNVERIFIED: "Verify your email with the sign-in provider first.",
  AUTH_OAUTH_CANCELLED: "Third-party sign-in was cancelled.",
  AUTH_NETWORK: "Cannot connect to the server. Check your connection and retry.",
  AUTH_SERVER: "Something went wrong. Please try again later.",
  AUTH_RATE_LIMIT: "Too many attempts. Wait before trying again.",
  AUTH_RESEND_LIMIT: "Too many code requests. Wait before requesting another code.",
  SUBMISSION_DEADLINE: "The assignment deadline has passed. Ask your lecturer to extend it.",
  SUBMISSION_SCOPE: "Use a project created for this assignment's workspace.",
  SUBMISSION_OWNER: "Only the project owner can submit this work.",
  SUBMISSION_PARTIAL: "Complete or confirm this partial analysis before submitting.",
  SUBMISSION_MODEL_MISMATCH: "The selected model version does not belong to this project.",
  SUBMISSION_SNAPSHOT_MISSING:
    "The selected model version is missing an immutable source snapshot.",
  SUBMISSION_DIAGRAM_MISMATCH: "The selected diagram bundle does not belong to this model version.",
  SUBMISSION_REQUIRED_DIAGRAM:
    "One or more required diagram types are missing from your selection. Save or select the required diagrams first.",
  SUBMISSION_SNAPSHOT_EXPLANATIONS_REQUIRED: "Add an explanation for each required Snapshot (up to 5,000 characters each).",
  SUBMISSION_SNAPSHOT_IDS_INVALID: "The Snapshot selection has changed. Reload the Lab and review its required evidence.",
  SUBMISSION_STUDIO_RECEIPT_REQUIRED: "Select a verified Studio receipt for the selected model version.",
  STUDIO_SESSION_REQUIRED: "Finish a verified Studio Live session before submitting this Lab.",
  STUDIO_EVIDENCE_REQUIRED: "Your Studio Live session must have a verified receipt and at least one confirmed action before submitting.",
  STUDIO_SNAPSHOT_REQUIRED: "Capture at least one Studio Snapshot with your observation note before submitting.",
  STUDIO_FRAME_EXPIRED:
    "That telemetry frame expired. Refresh the Studio view and capture the current frame again.",
  STUDIO_SNAPSHOT_CAPTURE_FAILED:
    "Could not render the snapshot image. Wait for the topology to finish drawing, then try again.",
  SUBMISSION_QUIZ_REQUIRED: "Pass the current Lab Quiz before submitting.",
  SUBMISSION_LAB_PASSED: "This Lab is already complete. View your passing submission in My Submissions.",
  REVIEW_SNAPSHOT_GRADES_INCOMPLETE: "Enter a grade for every frozen Snapshot before publishing.",
  REVIEW_SNAPSHOT_GRADES_INVALID: "The Snapshot grades do not match this submission. Refresh the review.",
  REVIEW_FROZEN_SNAPSHOTS_REQUIRED: "Return this submission with instructions to resubmit the required Snapshots.",
  REVIEW_PASSED_FINAL: "This Lab result is finalized. Refresh the review to see the published grade.",
  REVIEW_SELF_GRADING_FORBIDDEN: "You cannot grade your own submission.",
  REVIEW_SCORE_OUT_OF_RANGE:
    "Review scores must be between 0 and 10 per snapshot (or 0–100 overall) with at most 2 decimal places.",
  REVIEW_VERSION_CONFLICT:
    "This review was modified in another session. Reload the latest version before saving.",
  ESSAY_SCORE_INVALID: "Essay score must be a valid number between 0 and 100.",
  ESSAY_FEEDBACK_REQUIRED:
    "Enter revision instructions before returning an essay submission.",
  FEEDBACK_NOT_FOUND: "This feedback comment or target element could not be found.",
  FEEDBACK_FORBIDDEN: "You can only edit or delete feedback comments you authored.",
  FEEDBACK_INVALID: "This feedback target does not belong to the submission's model version.",
  SUBMISSION_NOT_FOUND: "The selected submission could not be found.",
  SUBMISSION_EVALUATION_MISMATCH:
    "The selected evaluation run does not belong to this model version.",
  SUBMISSION_RUNTIME_MISMATCH:
    "The selected runtime session does not match this project and source snapshot.",
  SUBMISSION_RUNTIME_REQUIRED:
    "This assignment requires a completed (PASSED) Runtime Trace session on the same source snapshot.",
  PROFILE_CURRENT_PASSWORD: "Current password is incorrect.",
  PROFILE_PASSWORD_SAME_AS_CURRENT: "New password must differ from your current password.",
  PROFILE_AVATAR_URL_INVALID: "Enter a valid image link or upload a photo.",
  AVATAR_TOO_LARGE: "Avatar image must be 2 MB or smaller.",
  AVATAR_UNSUPPORTED_FORMAT: "Use a PNG, JPG, or WebP image.",
  AVATAR_EMPTY_OR_CORRUPT: "Could not read the selected image file.",
  SUBMISSION_DIAGRAM: "Save a diagram for this exact model version before submitting.",
  REFERENCE_MODEL:
    "This published snapshot has no matching model version. Ask the lecturer to finish the reference analysis.",
  GITHUB_URL: "Invalid GitHub URL. Use https://github.com/owner/repository.",
  GITHUB_REPOSITORY:
    "Public GitHub repository not found. Check that the repository URL is correct and publicly accessible.",
  GITHUB_BRANCH:
    "The selected branch does not exist or has been deleted. Reload the branch list and select again.",
  GITHUB_LIMIT: "GitHub rate limit reached. Please try again later.",
  GITHUB_CONNECTION:
    "Unable to connect to GitHub or GitHub is experiencing an outage. Please try again.",
  GITHUB_EMPTY: "This repository has no branches or source files to import.",
  GITHUB_COMMIT_MISSING:
    "Commit not found in this public repository. Verify the repository URL and Commit SHA.",
  GITHUB_COMMIT: "Commit SHA must be a full 40-character hexadecimal string.",
  GITHUB_REPO_MISMATCH:
    "This project is already linked to a different GitHub repository. Create a separate project for another repository.",
  GITHUB_IMPORT:
    "Unable to download or process the GitHub repository archive. Verify the URL, branch, commit SHA, and Java/C# source files.",
  ZIP_TOO_LARGE:
    "The uploaded ZIP archive exceeds the 100 MB size limit. Remove build artifacts and upload a smaller archive.",
  ZIP_INVALID_OR_CORRUPT:
    "The uploaded file is not a valid ZIP archive or is corrupted. Re-compress your project folder as a standard .zip file.",
  ZIP_EMPTY_OR_NO_SOURCES:
    "The archive contains no readable source files. Ensure your repository or ZIP includes Java or C# project files.",
  ZIP_BOMB_LIMIT:
    "The ZIP archive exceeds safe extraction size or entry count limits. Remove compiled binaries (target/, node_modules/, bin/) and try again.",
  ANALYSIS_PARSE_FAILED:
    "Static code parsing failed due to unsupported syntax or malformed project files. Check source integrity and re-analyze.",
  ANALYSIS_ALREADY_RUNNING:
    "An analysis job is already running for this project. Wait for it to finish before starting another run.",
  ANALYSIS_ARTIFACT_UNAVAILABLE:
    "The stored source artifact for this snapshot is unavailable. Import a fresh snapshot and retry.",
  ANALYSIS_OR_PUBLICATION_FAILED:
    "Architecture analysis could not complete or publish this revision. Review the archive sources and retry analysis.",
  FILE_UPLOAD_FAILED:
    "Could not save the uploaded ZIP archive to storage. Verify the file and try again.",
  WORKSPACE_INACTIVE: "This class is currently paused. Wait for your lecturer to reactivate it.",
  PREREQUISITE_LOCKED: "Complete the prerequisite Lab before opening this Lab.",
  RUNTIME_QUIZ_REQUIRED: "Pass the Lab Quiz before opening MAVIS Studio Live.",
  INLINE_QUIZ_REQUIRED: "Pass the required module Quiz before opening this Lab.",
  QUIZ_STALE_VERSION: "This Quiz was updated. Reload the latest version before submitting.",
  QUIZ_ATTEMPT_CONFLICT: "Quiz submission conflicted with a previous attempt. Try again.",
  QUIZ_REQUIRES_STUDENT: "Only student accounts can submit graded Quiz attempts.",
  STUDIO_VALIDATION_REQUIRED: "Complete a Start, Stop, or Scale action in Studio before freezing.",
  STUDIO_PUBLISH_FIRST: "Publish this Lab to the class before freezing its Studio topology.",
  STUDIO_EVIDENCE_MISSING: "Complete a Start, Stop, or Scale action in Studio before freezing.",
  STUDIO_TOPOLOGY_MISSING: "Runtime topology is not configured yet for this Lab.",
  STUDIO_TOPOLOGY_INVALID: "Only application services in the runtime profile can be added.",
  RUNTIME_PROFILE_INVALID: "Runtime configuration is invalid or exceeds resource limits.",
  RUNTIME_RUNNER_UNAVAILABLE: "Runtime runner is temporarily unavailable. Try again shortly.",
  RUNTIME_EXECUTION_FAILED: "Runtime session failed to execute. Check session logs or start a new session.",
  SANDBOX_IMAGE_MISSING: "Required container images are missing. Ask your lecturer to sync Studio setup.",
  STUDIO_QUEUE_FULL: "Studio queue is full. Please try again shortly.",
  STUDIO_CAPACITY_FULL: "Studio capacity is full. Please try again shortly.",
  LAB_PUBLISH_CONTENT_REQUIRED:
    "Add a description, theory lesson, or reference source before adding to class.",
  WORKSPACE_CODE_EXISTS: "A class with this code already exists. Choose another code.",
  WORKSPACE_MEMBER_EXISTS: "This user is already a member of this class.",
  WORKSPACE_USER_NOT_FOUND: "No account found with that email address.",
  WORKSPACE_BATCH_EMAIL_INVALID: "All entered email addresses are invalid. Check the list and retry.",
  WORKSPACE_CREATOR_PROTECTED: "The class creator cannot be removed from the class.",
  WORKSPACE_ARCHIVED: "This class is archived and cannot be modified.",
  COURSE_PAUSE_REASON_REQUIRED: "Enter a pause reason before pausing this class.",
  COURSE_RESUME_TIME_FUTURE_REQUIRED: "Choose a future reopening date and time.",
  COURSE_ROADMAP_REQUIRED: "Add at least one module and learning item before activating this class.",
  PASSKEY_ALREADY_EXISTS: "This passkey is already used by another class.",
  PASSKEY_RATE_LIMITED: "Too many invalid attempts. Wait before trying again.",
  INVALID_PASSKEY_FORMAT: "Passkey must be 4–32 letters, numbers, '-' or '_'.",
  PASSKEY_NOT_FOUND: "No class matches this passkey. Check with your lecturer.",
  PASSKEY_COURSE_INACTIVE: "This class is not open yet. Wait for your lecturer to activate it.",
  PASSKEY_COURSE_PAUSED: "This class is paused and not accepting new enrollments.",
  PASSKEY_COURSE_ARCHIVED: "This class is archived and no longer accepting enrollments.",
  PASSKEY_EXPIRED: "This passkey has expired. Ask your lecturer for a new one.",
  PASSKEY_REVOKED: "This passkey has been revoked. Ask your lecturer for a new one.",
  PASSKEY_MAX_USES_REACHED: "This passkey has reached its maximum uses. Ask your lecturer for a new one.",
  PASSKEY_STUDENT_ONLY: "Only student accounts can join a class using a passkey.",
  INVALID_OR_EXPIRED_PASSKEY: "Passkey is invalid or expired. Check with your lecturer.",
  COURSE_CAPACITY_REACHED: "This class is full. Contact your lecturer for help.",
  ALREADY_ENROLLED: "You are already enrolled in this class.",
  ASSIGNMENT_HAS_SUBMISSIONS: "Cannot delete a Lab that already has student submissions.",
  ASSIGNMENT_PUBLISHED_PROTECTED:
    "Published Labs are part of the course roadmap and cannot be deleted.",
  ASSIGNMENT_PINNED_SOURCE: "A published Lab keeps its pinned reference source.",
  ACCOUNT_EMAIL_EXISTS: "This email is already in use.",
  APPROVAL_SUMMARY_REQUIRED: "Enter written feedback before publishing this grade.",
  REJECTION_REASON_REQUIRED: "Enter revision instructions before returning this submission.",
  THEORY_ANSWER_REQUIRED: "Enter your explanation before submitting.",
  THEORY_ANSWER_INVALID: "Explanation must be 20,000 characters or fewer across at most 5 sections.",
  THEORY_SECTION_INVALID: "Section identifier is invalid. Reload the Lab and try again.",
  STEP_1_STATIC_ANALYZED: "Analyze the source snapshot in Step 1 before submitting.",
  STUDIO_SNAPSHOT_EVIDENCE_INVALID: "Each attached Snapshot must include a written observation.",
  ESSAY_ALREADY_GRADED: "This essay has already been graded and cannot be edited.",
  LAB_SUBMISSION_AWAITING_REVIEW: "Your submission is awaiting grading and cannot be replaced yet.",
  USER_ACTIVE_SESSION_LIMIT: "Another Studio session is already running. Stop it before starting a new one.",
  RUN_COOLDOWN_ACTIVE: "Wait for the cooldown to finish before starting a new session.",
  STUDIO_ACTION_NOT_ALLOWED: "This action is not enabled for this Lab exercise.",
  STUDIO_ACTION_BUDGET_EXCEEDED: "Action budget reached. Capture a Snapshot and finish Studio to submit.",
  STUDIO_RESOURCE_QUOTA_EXCEEDED: "Resource limit reached. Scale another service down to 1x first.",
  STUDIO_PREDICTION_REQUIRED: "Lock your impact prediction before running live actions.",
  REPLICA_BOUNDS_EXCEEDED: "Replicas must be between 1 and 3.",
  OBSERVATION_WINDOW_ACTIVE: "Telemetry is still settling after your last action. Wait a few seconds and retry.",
  STUDIO_TARGET_SCOPE_RESTRICTED: "Only the target service(s) can be modified in this exercise.",
  STUDIO_LOAD_FLOOR_RESTRICTED: "Load cannot go below the minimum rate for this Lab.",
  STUDIO_ACTION_IN_PROGRESS: "Another action is in progress. Wait for it to finish.",
  STUDIO_SNAPSHOT_LIMIT_REACHED: "Maximum of 8 snapshots reached for this session.",
  STUDIO_TELEMETRY_NOT_READY: "Metrics are still loading. Wait a moment before capturing.",
  STUDIO_SESSION_NOT_RUNNING: "This Studio session is no longer running. Start a new one to continue.",
  STUDIO_SEALING_FAILED: "Could not seal this session's receipt. Start a new session to retry.",
  DOCKER_DAEMON_UNAVAILABLE: "Container runtime is currently unavailable. Please try again shortly.",
  COURSE_MODULE_EMPTY: "Every module must contain at least one learning item before publishing.",
  COURSE_LAB_SCOPE: "A learning item links to a Lab outside this class.",
  COURSE_THEORY_CONTENT: "A Theory lesson is missing its content.",
  COURSE_QUIZ_EMPTY: "A Quiz must contain at least one question.",
  COURSE_QUIZ_INVALID: "A Quiz question is incomplete or has an invalid answer.",
  COURSE_QUIZ_VERSION: "A linked Lab Quiz must have a published version.",
  COURSE_LAB_LINK: "A Practice item must link to a Lab in this class.",
  COURSE_RUNTIME_REQUIRED: "A Studio Practice must use a Lab with Runtime/Studio configured.",
  COURSE_STUDIO_TOPOLOGY: "Studio topology is not ready yet. Sync Studio setup before publishing.",
  COURSE_REFERENCE_INVALID: "Reference model or pinned source is not ready for publishing.",
  COURSE_PUBLISH_CHECKLIST_FAILED: "Complete all highlighted checklist items before publishing.",
  COURSE_ALREADY_PUBLISHED: "No changes since the last published version.",
  COURSE_ACTIVE_READ_ONLY: "This course is archived or locked and cannot be edited.",
  COURSE_ESSAY_INVALID: "An Essay item is missing its prompt or grading criteria.",
  COURSE_ESSAY_EMPTY: "An Essay item requires a prompt before publishing.",
  ESSAY_ANSWER_REQUIRED: "Enter your answer before submitting.",
  DIAGRAM_EXPORT_EMPTY: "No diagram is available to export.",
  COURSE_ITEM_CONTENT_INVALID: "A learning item has invalid or incomplete content.",
  ESSAY_NOT_FOUND: "This essay submission could not be found.",
  QUIZ_INVALID: "Some Quiz questions or answers are incomplete. Review highlighted fields.",
  QUIZ_ASSET_INVALID: "Quiz asset content is incomplete or invalid.",
  QUIZ_ASSET_NOT_FOUND: "This quiz asset could not be found.",
  THEORY_ASSET_NOT_FOUND: "This theory lesson could not be found.",
  THEORY_LINK_NOT_FOUND: "This theory link could not be found.",
  LAB_NOT_FOUND: "This Lab could not be found.",
  STUDIO_EXERCISE_FROZEN: "This Studio exercise is frozen and cannot be modified.",
  STUDIO_EXERCISE_INVALID: "Studio exercise settings are invalid. Review the form and try again.",
  ANALYSIS_FAILED: "Architecture analysis failed. Review your source files and retry.",
  DOCX_EMPTY: "The uploaded DOCX file contains no readable text.",
  EMPTY_FILE: "The uploaded file is empty. Select a non-empty file to import.",
  FILE_TOO_LARGE: "The uploaded file exceeds the 20 MB import limit.",
  UNSUPPORTED_FILE_TYPE:
    "Unsupported file type. Upload PDF, DOCX, PPTX, Markdown (.md), or text (.txt).",
  FILE_READ_FAILED: "Could not read the uploaded file. Check the file and try again.",
  PDF_EMPTY: "The selected PDF file contains no readable pages.",
  PDF_NO_TEXT_LAYER:
    "This PDF appears to be scanned images with no selectable text layer. Use a text-based PDF, DOCX, or Markdown.",
  INVALID_PDF: "Could not parse the PDF file. The file may be corrupted or encrypted.",
  INVALID_DOCX: "The uploaded DOCX file is invalid or damaged.",
  INVALID_URL: "Enter a valid public http:// or https:// URL.",
  INVALID_URL_SCHEME: "Only http:// and https:// URLs are supported.",
  BLOCKED_HOST:
    "Local, private, or internal network URLs are blocked for security reasons.",
  URL_UNREACHABLE: "Could not resolve or connect to the entered URL.",
  TOO_MANY_REDIRECTS: "The entered URL exceeded the maximum number of redirects.",
  URL_FETCH_FAILED: "Could not download content from the entered URL.",
  URL_CONTENT_EMPTY:
    "Could not extract readable text from this URL (it may require sign-in or client-side rendering).",
  THEORY_ASSET_INVALID: "The theory lesson title, content, or metadata is invalid.",
  THEORY_STYLE_INVALID: "The selected theory lesson style is not supported.",
  LAB_BUNDLE_INVALID: "The selected file is not a valid MAVIS Lab bundle.",
  LAB_IMPORT_INVALID_JSON: "The selected file does not contain valid JSON.",
  LAB_IMPORT_TOO_LARGE: "The Lab bundle exceeds the 5 MB file limit.",
  LAB_PREREQUISITE_CYCLE:
    "The selected prerequisites would create a circular dependency between Labs.",
  LAB_PREREQUISITE_INVALID:
    "Every prerequisite must be a published Lab inside this class.",
  PAYMENT_REQUIRED: "System or AI quota is exhausted. Wait or contact an administrator.",
  PAYLOAD_TOO_LARGE: "The uploaded file exceeds the allowed size limit.",
  UNSUPPORTED_MEDIA_TYPE: "This file format or media type is not supported.",
  BAD_GATEWAY: "The service returned an invalid response. Please try again.",
  SERVICE_UNAVAILABLE: "Service temporarily unavailable. Try again in a moment.",
  GATEWAY_TIMEOUT: "The request took too long to respond. Please try again.",
  REQUEST_TIMEOUT: "The request timed out. Please try again.",
  METHOD_NOT_ALLOWED: "This action is not supported.",
  BAD_REQUEST: "Please check your input and try again.",
  VALIDATION_ERROR: "Some submitted fields are invalid. Check the highlighted fields.",
  AUTH_UNAUTHORIZED: "Your session expired. Sign in again to continue.",
  AUTH_EMAIL_ALREADY_EXISTS: "This email is already registered. Sign in or reset your password.",
  AUTH_OTP_INCOMPLETE: "Enter the 6-digit verification code.",
  AUTH_OAUTH_PROVIDER_UNAVAILABLE: "Third-party sign-in is temporarily unavailable. Try again or use email.",
  ACCESS_DENIED: "You do not have permission to perform this action.",
  NOTIFICATION_INVALID_REQUEST: "Invalid notification request. Refresh and try again.",
  NOTIFICATION_NOT_FOUND: "This notification is no longer available.",
  NOTIFICATION_STORAGE_UNAVAILABLE: "Notifications are temporarily unavailable. Try again shortly.",
  INSUFFICIENT_AI_CREDITS: "AI quota reached for today. Static insights remain available.",
  PROJECT_LIMIT_EXCEEDED: "You have reached the project limit for your account.",
  AI_RATE_LIMITED: "Too many AI requests. Wait a moment before asking again.",
  AI_PROVIDER_UNAVAILABLE: "AI assistant is temporarily unavailable; showing static summary.",
  AI_TIMEOUT: "AI response timed out; showing static summary.",
  AI_UNAUTHENTICATED: "Your session expired. Sign in again to use AI explanations.",
  AI_CREDITS_EXHAUSTED: "AI provider quota is exhausted. Contact an administrator.",
  IMPACT_WORKER_UNAVAILABLE: "Change-impact analysis is temporarily unavailable. Retry shortly.",
  IMPACT_MODEL_INCOMPLETE: "The selected model version or target is not ready for impact analysis.",
  ANNOUNCEMENT_NOT_FOUND: "This announcement could not be found. Refresh the list.",
  ANNOUNCEMENT_SCHEDULE_INVALID: "Publish time must be in the future.",
  ANNOUNCEMENT_EXPIRE_BEFORE_PUBLISH: "Expiration time must be after the publish time.",
  ANNOUNCEMENT_EXPIRE_IN_PAST: "Expiration time must be in the future.",
  ANNOUNCEMENT_WORKSPACE_REQUIRED: "Select at least one class for a class announcement.",
  ANNOUNCEMENT_WORKSPACE_NOT_FOUND: "One or more selected classes no longer exist.",
  ANNOUNCEMENT_STATUS_INVALID: "Invalid announcement status filter.",
  ANNOUNCEMENT_FIELD_INVALID: "Invalid announcement settings. Check the form and try again.",
  ADMIN_SELF_LOCK_FORBIDDEN: "You cannot lock or deactivate your own account.",
  ADMIN_SELF_DEMOTE_FORBIDDEN: "You cannot remove admin permissions from your own account.",
  ADMIN_INVALID_ROLE: "Invalid role. Choose Student, Lecturer, or System Admin.",
  ADMIN_INVALID_STATUS: "Invalid status. Choose Active, Locked, or Pending Verification.",
  ADMIN_INVALID_PASSWORD: "Password must be between 6 and 100 characters.",
  ADMIN_USER_NOT_FOUND: "This user account could not be found. Refresh the list.",
  RUNTIME_PROFILE_NOT_FOUND: "This execution profile could not be found. Refresh and retry.",
  RUNTIME_PROFILE_BOUNDS_INVALID: "Limits must stay within Memory 64–2048 MiB, CPU 0.01–4 cores, Timeout 1–300s.",
  RUNTIME_PROFILE_CONFLICT: "This profile changed in another session. Reload before saving.",
  INTEGRATION_NOT_FOUND: "This integration setting could not be found. Refresh and retry.",
  INTEGRATION_CONFLICT: "This integration setting changed elsewhere. Reload and try again.",
  PASSKEY_MAX_USES_TOO_LOW: "Max uses cannot be lower than current usage.",
  THEORY_FILE_INVALID: "File must be non-empty and up to 20 MB.",
  THEORY_URL_INVALID: "Link must start with https://.",
  LAB_BUNDLE_SIZE_INVALID: "Lab file must be non-empty and up to 5 MB.",
  LAB_BUNDLE_JSON_INVALID: "This file is not a valid JSON Lab bundle.",
  IMPORT_TITLE_REQUIRED: "Enter the Lab title first.",
  IMPORT_PROJECT_NAME_REQUIRED: "Enter a project name to continue.",
  IMPORT_ZIP_INVALID: "Upload a valid .zip archive (max 100 MB).",
  IMPORT_GITHUB_BRANCH_REQUIRED: "Wait for branches to load and select a branch.",
  IMPORT_PROJECT_UNAVAILABLE: "Project details are unavailable. Refresh and try again.",
  IMPORT_SNAPSHOT_MISMATCH: "Imported snapshot does not match this project. Try again.",
  IMPORT_SNAPSHOT_REQUIRED: "Select a source snapshot before starting analysis.",
} as const;
export type PublicErrorCode = keyof typeof publicErrors;
// Match only reviewed business messages. Arbitrary upstream text can contain secrets.
export function backendErrorCode(
  path: string,
  status: number,
  message: unknown,
): PublicErrorCode | undefined {
  if (typeof message !== "string") return undefined;
  if (status === 409) {
    if (path.endsWith("/studio/snapshots") && message === "STUDIO_FRAME_EXPIRED")
      return "STUDIO_FRAME_EXPIRED";
    if (
      message ===
      "Deletion is blocked while analysis or runtime work is active or cleanup is unresolved."
    )
      return "DELETE_BUSY";
    if (
      [
        "Deletion is blocked for published reference data or submitted coursework.",
        "Deletion is blocked for published, submitted or runtime-linked snapshots.",
      ].includes(message)
    )
      return "DELETE_PROTECTED";
    if (message === "This snapshot has dependent revisions or protected records.")
      return "DELETE_REFERENCED";
  }
  if (/^submissions\/[^/]+\/review$/.test(path)) {
    if (status === 409 && message === "PASSED_LAB_REVIEW_FINAL") return "REVIEW_PASSED_FINAL";
    if (status === 400 && message === "APPROVAL_SUMMARY_REQUIRED") return "APPROVAL_SUMMARY_REQUIRED";
    if (status === 400 && message === "REJECTION_REASON_REQUIRED") return "REJECTION_REASON_REQUIRED";
    if (status === 400 && message === "SNAPSHOT_GRADES_INCOMPLETE") return "REVIEW_SNAPSHOT_GRADES_INCOMPLETE";
    if (status === 400 && message === "INVALID_SNAPSHOT_GRADE_IDS") return "REVIEW_SNAPSHOT_GRADES_INVALID";
    if (status === 400 && ["SUBMISSION_SNAPSHOTS_REQUIRED", "INVALID_SUBMISSION_SNAPSHOTS"].includes(message))
      return "REVIEW_FROZEN_SNAPSHOTS_REQUIRED";
  }
  if (path === "submissions") {
    if (status === 409 && message === "LAB_SUBMISSION_ALREADY_PASSED") return "SUBMISSION_LAB_PASSED";
    if (status === 409 && message === "LAB_SUBMISSION_AWAITING_REVIEW") return "LAB_SUBMISSION_AWAITING_REVIEW";
    if ((status === 422 || status === 400) && message === "THEORY_ANSWER_REQUIRED")
      return "THEORY_ANSWER_REQUIRED";
    if (status === 400 && message === "THEORY_ANSWER_INVALID")
      return "THEORY_ANSWER_INVALID";
    if (status === 400 && message === "THEORY_SECTION_INVALID")
      return "THEORY_SECTION_INVALID";
    if (status === 400 && message === "STEP_1_STATIC_ANALYZED")
      return "STEP_1_STATIC_ANALYZED";
    if ((status === 422 || status === 400) && message === "STUDIO_SNAPSHOT_EVIDENCE_INVALID")
      return "STUDIO_SNAPSHOT_EVIDENCE_INVALID";
    if ((status === 422 || status === 400) && message === "SUBMISSION_SNAPSHOT_EXPLANATIONS_REQUIRED")
      return "SUBMISSION_SNAPSHOT_EXPLANATIONS_REQUIRED";
    if (status === 400 && message === "SUBMISSION_SNAPSHOT_IDS_INVALID")
      return "SUBMISSION_SNAPSHOT_IDS_INVALID";
    if ((status === 422 || status === 400) && message === "STEP_4_SIGNED_RUNTIME_RECEIPT")
      return "SUBMISSION_STUDIO_RECEIPT_REQUIRED";
    if ((status === 422 || status === 400) && message === "STUDIO_SESSION_REQUIRED")
      return "STUDIO_SESSION_REQUIRED";
    if ((status === 422 || status === 400) && message === "STUDIO_EVIDENCE_REQUIRED")
      return "STUDIO_EVIDENCE_REQUIRED";
    if ((status === 422 || status === 400) && message === "STUDIO_SNAPSHOT_REQUIRED")
      return "STUDIO_SNAPSHOT_REQUIRED";
    if (status === 403 && message === "Pass the current Lab Quiz before submitting")
      return "SUBMISSION_QUIZ_REQUIRED";
    if (status === 403 && message === "Pass the required module Quiz before submitting")
      return "INLINE_QUIZ_REQUIRED";
    if (status === 400 && message === "Đã quá hạn nộp bài cho đề bài này")
      return "SUBMISSION_DEADLINE";
    if (status === 400 && message === "Dự án không thuộc về không gian làm việc của đề bài")
      return "SUBMISSION_SCOPE";
    if (status === 403 && message === "Chỉ chủ sở hữu của dự án mới có quyền nộp bài")
      return "SUBMISSION_OWNER";
    if (
      status === 400 &&
      message ===
        "Không thể nộp phiên bản mô hình chưa hoàn thiện (PARTIAL) trừ khi đã được xác nhận"
    )
      return "SUBMISSION_PARTIAL";
    if (status === 400 && message === "Phiên bản mô hình không thuộc về dự án đã chọn")
      return "SUBMISSION_MODEL_MISMATCH";
    if (status === 400 && message === "ModelVersion không gắn với SourceSnapshot bất biến hợp lệ")
      return "SUBMISSION_SNAPSHOT_MISSING";
    if (status === 400 && message === "Bản vẽ sơ đồ không thuộc về phiên bản mô hình đã chọn")
      return "SUBMISSION_DIAGRAM_MISMATCH";
    if (status === 400 && message.startsWith("Missing required diagram type:"))
      return "SUBMISSION_REQUIRED_DIAGRAM";
    if (
      status === 400 &&
      message === "Kết quả chấm quy tắc kiến trúc không thuộc về phiên bản mô hình đã chọn"
    )
      return "SUBMISSION_EVALUATION_MISMATCH";
    if (
      status === 400 &&
      (message === "Phiên thực nghiệm không thuộc về dự án đã chọn" ||
        message === "Phiên thực nghiệm không chạy trên cùng SourceSnapshot với ModelVersion" ||
        message === "Phiên thực nghiệm không khớp với phiên thực nghiệm gắn trên ModelVersion")
    )
      return "SUBMISSION_RUNTIME_MISMATCH";
    if (
      status === 400 &&
      (message === "Đề bài này bắt buộc đính kèm phiên chạy thực nghiệm Runtime Trace" ||
        message ===
          "Đề bài yêu cầu Runtime Trace hợp lệ đã hoàn tất (PASSED) trên đúng SourceSnapshot của mô hình")
    )
      return "SUBMISSION_RUNTIME_REQUIRED";
  }
  if (message === "Run a verified Studio validation session before freezing this Lab's exercise")
    return "STUDIO_VALIDATION_REQUIRED";
  if (message === "Publish the Lab before freezing its Studio topology")
    return "STUDIO_PUBLISH_FIRST";
  if (message === "Studio session has no verified Stop/Start/Scale evidence")
    return "STUDIO_EVIDENCE_MISSING";
  if (message === "The reference runtime profile has no prepared Studio topology for this source/model")
    return "STUDIO_TOPOLOGY_MISSING";
  if (message.startsWith("Invalid prepared Studio topology"))
    return "STUDIO_TOPOLOGY_INVALID";
  if (message === "Profile must be a bounded object without literal secrets")
    return "RUNTIME_PROFILE_INVALID";
  if (message.startsWith("Docker image for service(s) "))
    return "SANDBOX_IMAGE_MISSING";
  if (message.startsWith("The Studio Live queue is full"))
    return "STUDIO_QUEUE_FULL";
  if (
    message ===
    "Add a Lab description, attach a Theory lesson, or pin a published Reference Source before publishing the Lab"
  )
    return "LAB_PUBLISH_CONTENT_REQUIRED";
  if (path === "workspaces" && (status === 409 || status === 400) && message.startsWith("Mã lớp học đã tồn tại"))
    return "WORKSPACE_CODE_EXISTS";
  if ((status === 409 || status === 400) && message === "Người dùng đã là thành viên của lớp học này")
    return "WORKSPACE_MEMBER_EXISTS";
  if (status === 404 && message.startsWith("Không tìm thấy người dùng với email:"))
    return "WORKSPACE_USER_NOT_FOUND";
  if (status === 400 && message === "All provided email addresses have an invalid format")
    return "WORKSPACE_BATCH_EMAIL_INVALID";
  if (status === 400 && message === "Không thể xóa người tạo khỏi lớp học")
    return "WORKSPACE_CREATOR_PROTECTED";
  if (status === 400 && message === "A pause reason is required when deactivating a class")
    return "COURSE_PAUSE_REASON_REQUIRED";
  if (status === 400 && message === "A future expected resume time is required when deactivating a class")
    return "COURSE_RESUME_TIME_FUTURE_REQUIRED";
  if (status === 400 && message === "Create the course roadmap before activating this course")
    return "COURSE_ROADMAP_REQUIRED";
  if (status === 409 && (message === "This workspace is archived" || message === "Workspace is archived"))
    return "WORKSPACE_ARCHIVED";
  if (status === 400 && message.startsWith("Không thể xóa đề bài tập đã có sinh viên nộp bài"))
    return "ASSIGNMENT_HAS_SUBMISSIONS";
  if (status === 409 && message === "Published Labs are part of the course roadmap")
    return "ASSIGNMENT_PUBLISHED_PROTECTED";
  if (status === 409 && message === "A published Lab keeps its pinned source")
    return "ASSIGNMENT_PINNED_SOURCE";
  if (status === 409 && message.startsWith("Email đã tồn tại trong hệ thống"))
    return "ACCOUNT_EMAIL_EXISTS";
  if (status === 409 && (message === "USER_ACTIVE_SESSION_LIMIT" || message.startsWith("You already have an active Studio Live session")))
    return "USER_ACTIVE_SESSION_LIMIT";
  if (status === 409 && (message === "RUN_COOLDOWN_ACTIVE" || message.startsWith("Please wait ") && message.includes("Studio Live session")))
    return "RUN_COOLDOWN_ACTIVE";
  if (status === 403 && message === "STUDIO_ACTION_NOT_ALLOWED")
    return "STUDIO_ACTION_NOT_ALLOWED";
  if (
    status === 409 &&
    (message === "STUDIO_ACTION_BUDGET_EXCEEDED" ||
      message.startsWith("Action budget exhausted") ||
      message.includes("STUDIO_ACTION_BUDGET_EXCEEDED"))
  )
    return "STUDIO_ACTION_BUDGET_EXCEEDED";
  if (
    status === 409 &&
    (message === "STUDIO_RESOURCE_QUOTA_EXCEEDED" ||
      message.startsWith("Cluster resource quota exceeded") ||
      message.includes("STUDIO_RESOURCE_QUOTA_EXCEEDED"))
  )
    return "STUDIO_RESOURCE_QUOTA_EXCEEDED";
  if (
    status === 409 &&
    (message === "STUDIO_PREDICTION_REQUIRED" ||
      message.includes("STUDIO_PREDICTION_REQUIRED"))
  )
    return "STUDIO_PREDICTION_REQUIRED";
  if (status === 400 && message.startsWith("REPLICA_BOUNDS_EXCEEDED"))
    return "REPLICA_BOUNDS_EXCEEDED";
  if (status === 409 && (message === "OBSERVATION_WINDOW_ACTIVE" || message.includes("Wait a few seconds for live telemetry")))
    return "OBSERVATION_WINDOW_ACTIVE";
  if (status === 403 && (message === "STUDIO_TARGET_SCOPE_RESTRICTED" || message.startsWith("On Change Impact labs, run fault/recovery actions only on prescribed")))
    return "STUDIO_TARGET_SCOPE_RESTRICTED";
  if (status === 403 && (message === "STUDIO_LOAD_FLOOR_RESTRICTED" || message.startsWith("Load cannot be lowered below the lab's required traffic floor")))
    return "STUDIO_LOAD_FLOOR_RESTRICTED";
  if (status === 409 && (message === "STUDIO_ACTION_IN_PROGRESS" || message.includes("Wait for the current action") || message.includes("Wait for the action result")))
    return "STUDIO_ACTION_IN_PROGRESS";
  if (status === 409 && (message === "STUDIO_SNAPSHOT_LIMIT_REACHED" || message === "Snapshot limit reached."))
    return "STUDIO_SNAPSHOT_LIMIT_REACHED";
  if ((status === 422 || status === 400) && (message === "STUDIO_TELEMETRY_NOT_READY" || message === "Wait for observed telemetry before capturing evidence."))
    return "STUDIO_TELEMETRY_NOT_READY";
  if (status === 409 && (message === "STUDIO_SESSION_NOT_RUNNING" || message === "Studio session is not running." || message === "Studio is finishing."))
    return "STUDIO_SESSION_NOT_RUNNING";
  if (status === 503 && (message === "DOCKER_DAEMON_UNAVAILABLE" || message.includes("Docker daemon is unavailable")))
    return "DOCKER_DAEMON_UNAVAILABLE";
  if (status === 403 && message === "INLINE_QUIZ_REQUIRED")
    return "INLINE_QUIZ_REQUIRED";
  if (status === 422 && message === "Every module must contain at least one learning item")
    return "COURSE_MODULE_EMPTY";
  if (status === 422 && message === "A course item references a Lab outside this workspace")
    return "COURSE_LAB_SCOPE";
  if (status === 422 && message === "Theory item requires content.body")
    return "COURSE_THEORY_CONTENT";
  if (status === 422 && message === "Quiz item requires at least one inline question")
    return "COURSE_QUIZ_EMPTY";
  if (
    status === 422 &&
    message === "Inline Quiz questions require a prompt, two options, and a valid answer"
  )
    return "COURSE_QUIZ_INVALID";
  if (status === 422 && message === "Quiz item must link to a Lab with a published Quiz version")
    return "COURSE_QUIZ_VERSION";
  if (status === 422 && message === "Lab item must link to a published Workspace Assignment")
    return "COURSE_LAB_LINK";
  if (status === 422 && message === "Runtime Lab must require a runtime trace")
    return "COURSE_RUNTIME_REQUIRED";
  if (
    status === 409 &&
    message ===
      "Studio Live exercise is configured, but Docker runtime topology is not ready yet. Run Sync Docker in Step 5 before publishing."
  )
    return "COURSE_STUDIO_TOPOLOGY";
  if (
    status === 400 &&
    message === "Attach a published reference model and a pinned source archive before publishing the Lab"
  )
    return "COURSE_REFERENCE_INVALID";
  return undefined;
}
export function publicErrorCode(value: unknown): PublicErrorCode | undefined {
  return typeof value === "string" && Object.hasOwn(publicErrors, value)
    ? (value as PublicErrorCode)
    : undefined;
}
export type ErrorKind =
  | "invalid"
  | "unauthorized"
  | "quota"
  | "forbidden"
  | "not-found"
  | "conflict"
  | "payload-too-large"
  | "unsupported-media"
  | "validation"
  | "rate-limit"
  | "server"
  | "bad-gateway"
  | "service-unavailable"
  | "network"
  | "cancelled"
  | "timeout"
  | "contract"
  | "unconfigured";
const messages: Record<ErrorKind, string> = {
  invalid: "The request is invalid. Review your selections and try again.",
  unauthorized: "Your session has expired or sign-in is required.",
  quota: "AI or system usage quota has been exhausted. Wait or contact an administrator.",
  forbidden: "You do not have permission to perform this action.",
  "not-found": "This resource is no longer available. Refresh your selection.",
  conflict: "This version has changed. Reload the latest version before saving again.",
  "payload-too-large": "The uploaded file exceeds the allowed size limit.",
  "unsupported-media": "This file format or request content type is not supported.",
  validation: "Some values could not be accepted. Review the form and try again.",
  "rate-limit": "Too many requests. Wait a moment before retrying.",
  server: "The service could not complete this request. Please retry.",
  "bad-gateway": "The backend service returned an invalid response. Please retry.",
  "service-unavailable": "The service is temporarily unavailable. Please wait and retry.",
  network: "The service could not be reached. Check your connection and retry.",
  cancelled: "The request was cancelled. You can try again.",
  timeout: "The service took too long to respond. Please retry.",
  contract: "The service returned data this interface cannot read. Contact your administrator.",
  unconfigured:
    "This backend operation is not configured. Ask your administrator to complete API integration.",
};
export class ApiError extends Error {
  constructor(
    public readonly kind: ErrorKind,
    public readonly status?: number,
    public readonly code?: PublicErrorCode,
    public readonly retryAfter?: number,
    public readonly fieldErrors?: Record<string, string>,
    public readonly details?: Record<string, unknown>,
    public readonly traceId?: string,
  ) {
    super(code ? publicErrors[code] : messages[kind]);
    this.name = "ApiError";
  }
}
export function fromStatus(status: number) {
  if (status === 405) return new ApiError("invalid", 405, "METHOD_NOT_ALLOWED");
  if (status === 502) return new ApiError("server", 502, "BAD_GATEWAY");
  if (status === 503) return new ApiError("server", 503, "SERVICE_UNAVAILABLE");
  if (status === 504) return new ApiError("timeout", 504, "GATEWAY_TIMEOUT");
  const kinds: Record<number, ErrorKind> = {
    400: "invalid",
    401: "unauthorized",
    402: "quota",
    403: "forbidden",
    404: "not-found",
    408: "timeout",
    409: "conflict",
    413: "payload-too-large",
    415: "unsupported-media",
    422: "validation",
    429: "rate-limit",
    501: "unconfigured",
  };
  return new ApiError(kinds[status] ?? "server", status);
}
export function normalizeError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error && "status" in error && typeof error.status === "number") {
    const base = fromStatus(error.status);
    const maybeCode =
      "code" in error
        ? publicErrorCode(error.code)
        : "errorCode" in error
          ? publicErrorCode(error.errorCode)
          : undefined;
    const maybeFieldErrors =
      "fieldErrors" in error && error.fieldErrors && typeof error.fieldErrors === "object"
        ? (error.fieldErrors as Record<string, string>)
        : undefined;
    const maybeDetails =
      "details" in error && error.details && typeof error.details === "object"
        ? (error.details as Record<string, unknown>)
        : undefined;
    const maybeTraceId =
      "traceId" in error && typeof error.traceId === "string" ? error.traceId : undefined;
    const maybeRetryAfter =
      "retryAfter" in error && typeof error.retryAfter === "number" ? error.retryAfter : undefined;
    return new ApiError(
      base.kind,
      error.status,
      maybeCode ?? base.code,
      maybeRetryAfter,
      maybeFieldErrors,
      maybeDetails,
      maybeTraceId,
    );
  }
  if (
    (error instanceof DOMException || error instanceof Error) &&
    error.name === "TimeoutError"
  )
    return new ApiError("timeout", 408);
  if (
    (error instanceof DOMException || error instanceof Error) &&
    ["AbortError", "CancelledError"].includes(error.name)
  )
    return new ApiError("cancelled");
  return new ApiError("network");
}
