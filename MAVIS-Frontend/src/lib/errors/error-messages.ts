import {
  normalizeError,
  publicErrors,
  type ErrorKind,
  type PublicErrorCode,
} from "./api-error";

export type ErrorLocale = "vi" | "en";

export interface LocalizedErrorEntry {
  vi: string;
  en: string;
}

export type LocalizedMessage =
  | string
  | { vi: string; en: string }
  | { code: PublicErrorCode; params?: Record<string, string | number> };

export const ERROR_KIND_MESSAGES: Record<ErrorKind, LocalizedErrorEntry> = {
  invalid: {
    vi: "Dữ liệu gửi lên chưa hợp lệ. Hãy kiểm tra lại các ô được đánh dấu.",
    en: "The request is invalid. Review your selections and try again.",
  },
  unauthorized: {
    vi: "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.",
    en: "Your session has expired or sign-in is required.",
  },
  quota: {
    vi: "Đã hết hạn mức AI hoặc hệ thống. Vui lòng thử lại sau.",
    en: "AI or system usage quota has been exhausted. Wait or contact an administrator.",
  },
  forbidden: {
    vi: "Bạn không có quyền thực hiện thao tác này.",
    en: "You do not have permission to perform this action.",
  },
  "not-found": {
    vi: "Không tìm thấy dữ liệu yêu cầu. Hãy tải lại danh sách.",
    en: "This resource is no longer available. Refresh your selection.",
  },
  conflict: {
    vi: "Dữ liệu đã thay đổi ở nơi khác. Tải lại bản mới nhất rồi thử lại.",
    en: "This version has changed. Reload the latest version before saving again.",
  },
  "payload-too-large": {
    vi: "Tệp tải lên vượt quá dung lượng cho phép.",
    en: "The uploaded file exceeds the allowed size limit.",
  },
  "unsupported-media": {
    vi: "Định dạng tệp hoặc kiểu dữ liệu này không được hỗ trợ.",
    en: "This file format or request content type is not supported.",
  },
  validation: {
    vi: "Một số thông tin chưa đạt yêu cầu. Hãy kiểm tra lại biểu mẫu.",
    en: "Some values could not be accepted. Review the form and try again.",
  },
  "rate-limit": {
    vi: "Bạn thao tác quá nhanh. Vui lòng đợi trước khi thử lại.",
    en: "Too many requests. Wait a moment before retrying.",
  },
  server: {
    vi: "Hệ thống gặp sự cố tạm thời. Vui lòng thử lại sau.",
    en: "The service could not complete this request. Please retry.",
  },
  "bad-gateway": {
    vi: "Dịch vụ liên kết phản hồi không hợp lệ. Hãy thử lại.",
    en: "The backend service returned an invalid response. Please retry.",
  },
  "service-unavailable": {
    vi: "Hệ thống đang tạm bận. Vui lòng thử lại sau ít phút.",
    en: "The service is temporarily unavailable. Please wait and retry.",
  },
  network: {
    vi: "Mất kết nối mạng. Kiểm tra Internet và thử lại.",
    en: "The service could not be reached. Check your connection and retry.",
  },
  cancelled: {
    vi: "Yêu cầu đã được hủy. Bạn có thể thực hiện lại bất cứ lúc nào.",
    en: "The request was cancelled. You can try again.",
  },
  timeout: {
    vi: "Yêu cầu phản hồi quá lâu. Vui lòng thử lại.",
    en: "The service took too long to respond. Please retry.",
  },
  contract: {
    vi: "Dữ liệu phản hồi chưa đúng định dạng. Hãy tải lại trang.",
    en: "The service returned data this interface cannot read. Contact your administrator.",
  },
  unconfigured: {
    vi: "Tính năng này chưa được cấu hình. Liên hệ quản trị viên.",
    en: "This backend operation is not configured. Ask your administrator to complete API integration.",
  },
};

export const ERROR_CODE_MESSAGES: Record<PublicErrorCode, LocalizedErrorEntry> = {
  PREFLIGHT_FAILED: {
    vi: "Cấu hình môi trường bài Lab chưa hợp lệ. Hãy báo giảng viên kiểm tra lại.",
    en: publicErrors.PREFLIGHT_FAILED,
  },
  INCOMPLETE_SCENARIO: {
    vi: "Hãy thực hiện ít nhất một thao tác Bật, Dừng hoặc Scale trước khi kết thúc.",
    en: publicErrors.INCOMPLETE_SCENARIO,
  },
  DELETE_BUSY: {
    vi: "Hãy dừng các tiến trình đang chạy trước khi xóa mục này.",
    en: publicErrors.DELETE_BUSY,
  },
  DELETE_PROTECTED: {
    vi: "Không thể xóa dữ liệu đã xuất bản, đã nộp hoặc đang gắn phiên thực hành.",
    en: publicErrors.DELETE_PROTECTED,
  },
  DELETE_REFERENCED: {
    vi: "Kho hoặc bản chụp này đang được liên kết trong bài học nên chưa thể xóa.",
    en: publicErrors.DELETE_REFERENCED,
  },
  LOGIN_CREDENTIALS: {
    vi: "Email hoặc mật khẩu không đúng.",
    en: publicErrors.LOGIN_CREDENTIALS,
  },
  LOGIN_VERIFICATION: {
    vi: "Email chưa được xác minh. Hãy nhập mã OTP từ hộp thư.",
    en: publicErrors.LOGIN_VERIFICATION,
  },
  LOGIN_LOCKED: {
    vi: "Tài khoản đang bị khóa. Liên hệ quản trị viên để được hỗ trợ.",
    en: publicErrors.LOGIN_LOCKED,
  },
  AUTH_CODE_INVALID: {
    vi: "Mã xác minh chưa đúng. Vui lòng kiểm tra và thử lại.",
    en: publicErrors.AUTH_CODE_INVALID,
  },
  AUTH_CODE_EXPIRED: {
    vi: "Mã xác minh đã hết hạn. Bấm Gửi lại mã mới.",
    en: publicErrors.AUTH_CODE_EXPIRED,
  },
  AUTH_CODE_USED: {
    vi: "Mã xác minh này đã được sử dụng. Hãy yêu cầu mã mới.",
    en: publicErrors.AUTH_CODE_USED,
  },
  AUTH_RESET_INVALID: {
    vi: "Mã đặt lại mật khẩu chưa đúng. Kiểm tra lại email và thử lại.",
    en: publicErrors.AUTH_RESET_INVALID,
  },
  AUTH_RESET_EXPIRED: {
    vi: "Mã đặt lại mật khẩu đã hết hạn. Bấm Gửi lại mã mới.",
    en: publicErrors.AUTH_RESET_EXPIRED,
  },
  AUTH_RESET_USED: {
    vi: "Mã đặt lại mật khẩu này đã được sử dụng. Hãy yêu cầu mã mới.",
    en: publicErrors.AUTH_RESET_USED,
  },
  AUTH_PASSWORD_POLICY: {
    vi: "Mật khẩu cần có từ 6 đến 100 ký tự.",
    en: publicErrors.AUTH_PASSWORD_POLICY,
  },
  AUTH_INPUT_INVALID: {
    vi: "Hãy kiểm tra lại các ô được đánh dấu đỏ và thử lại.",
    en: publicErrors.AUTH_INPUT_INVALID,
  },
  AUTH_VERIFICATION_UNAVAILABLE: {
    vi: "Không thể xác minh với mã hiện tại. Kiểm tra mã hoặc đăng nhập.",
    en: publicErrors.AUTH_VERIFICATION_UNAVAILABLE,
  },
  AUTH_EMAIL_DELIVERY: {
    vi: "Chưa thể gửi email lúc này. Vui lòng thử lại sau ít phút.",
    en: publicErrors.AUTH_EMAIL_DELIVERY,
  },
  AUTH_OAUTH_UNCONFIGURED: {
    vi: "Chưa bật đăng nhập bên thứ ba. Hãy dùng Email và mật khẩu.",
    en: publicErrors.AUTH_OAUTH_UNCONFIGURED,
  },
  AUTH_OAUTH_FAILED: {
    vi: "Đăng nhập Google/GitHub thất bại. Vui lòng thử lại.",
    en: publicErrors.AUTH_OAUTH_FAILED,
  },
  AUTH_OAUTH_EMAIL_UNVERIFIED: {
    vi: "Email của tài khoản liên kết chưa được xác minh.",
    en: publicErrors.AUTH_OAUTH_EMAIL_UNVERIFIED,
  },
  AUTH_OAUTH_CANCELLED: {
    vi: "Bạn đã hủy đăng nhập bằng Google/GitHub.",
    en: publicErrors.AUTH_OAUTH_CANCELLED,
  },
  AUTH_NETWORK: {
    vi: "Không thể kết nối máy chủ xác thực. Kiểm tra mạng và thử lại.",
    en: publicErrors.AUTH_NETWORK,
  },
  AUTH_SERVER: {
    vi: "Hệ thống xác thực đang gặp sự cố. Vui lòng thử lại sau.",
    en: publicErrors.AUTH_SERVER,
  },
  AUTH_RATE_LIMIT: {
    vi: "Thao tác quá nhanh. Vui lòng đợi trước khi thử lại.",
    en: publicErrors.AUTH_RATE_LIMIT,
  },
  AUTH_RESEND_LIMIT: {
    vi: "Bạn yêu cầu gửi lại mã OTP quá nhanh. Vui lòng đợi.",
    en: publicErrors.AUTH_RESEND_LIMIT,
  },
  SUBMISSION_DEADLINE: {
    vi: "Đã quá hạn nộp bài. Liên hệ giảng viên nếu cần gia hạn.",
    en: publicErrors.SUBMISSION_DEADLINE,
  },
  SUBMISSION_SCOPE: {
    vi: "Hãy chọn dự án nằm trong lớp học của bài tập này.",
    en: publicErrors.SUBMISSION_SCOPE,
  },
  SUBMISSION_OWNER: {
    vi: "Chỉ chủ sở hữu dự án mới có quyền nộp bài.",
    en: publicErrors.SUBMISSION_OWNER,
  },
  SUBMISSION_PARTIAL: {
    vi: "Hãy hoàn tất hoặc xác nhận bản phân tích này trước khi nộp.",
    en: publicErrors.SUBMISSION_PARTIAL,
  },
  SUBMISSION_MODEL_MISMATCH: {
    vi: "Phiên bản mô hình không thuộc dự án đã chọn. Hãy tải lại trang.",
    en: publicErrors.SUBMISSION_MODEL_MISMATCH,
  },
  SUBMISSION_SNAPSHOT_MISSING: {
    vi: "Mô hình này chưa có bản chụp mã nguồn. Hãy phân tích lại trước khi nộp.",
    en: publicErrors.SUBMISSION_SNAPSHOT_MISSING,
  },
  SUBMISSION_DIAGRAM_MISMATCH: {
    vi: "Sơ đồ kiến trúc không khớp với phiên bản mô hình đã chọn.",
    en: publicErrors.SUBMISSION_DIAGRAM_MISMATCH,
  },
  SUBMISSION_REQUIRED_DIAGRAM: {
    vi: "Bài nộp còn thiếu loại sơ đồ bắt buộc. Hãy lưu đủ sơ đồ trước khi nộp.",
    en: publicErrors.SUBMISSION_REQUIRED_DIAGRAM,
  },
  SUBMISSION_SNAPSHOT_EXPLANATIONS_REQUIRED: {
    vi: "Nhập giải trình cho từng ảnh chụp bắt buộc (tối đa 5.000 ký tự).",
    en: publicErrors.SUBMISSION_SNAPSHOT_EXPLANATIONS_REQUIRED,
  },
  SUBMISSION_SNAPSHOT_IDS_INVALID: {
    vi: "Danh sách ảnh chụp đã thay đổi. Tải lại trang để kiểm tra minh chứng.",
    en: publicErrors.SUBMISSION_SNAPSHOT_IDS_INVALID,
  },
  SUBMISSION_STUDIO_RECEIPT_REQUIRED: {
    vi: "Hãy chọn biên nhận Studio hợp lệ cho phiên bản mô hình này.",
    en: publicErrors.SUBMISSION_STUDIO_RECEIPT_REQUIRED,
  },
  STUDIO_SESSION_REQUIRED: {
    vi: "Hoàn tất một phiên MAVIS Studio Live trước khi nộp bài Lab này.",
    en: publicErrors.STUDIO_SESSION_REQUIRED,
  },
  STUDIO_EVIDENCE_REQUIRED: {
    vi: "Phiên Studio cần biên nhận hợp lệ và ít nhất một thao tác xác nhận.",
    en: publicErrors.STUDIO_EVIDENCE_REQUIRED,
  },
  STUDIO_SNAPSHOT_REQUIRED: {
    vi: "Hãy chụp ít nhất một ảnh Studio kèm ghi chú trước khi nộp bài.",
    en: publicErrors.STUDIO_SNAPSHOT_REQUIRED,
  },
  STUDIO_FRAME_EXPIRED: {
    vi: "Khung telemetry đã hết hạn. Hãy làm mới giao diện Studio và chụp lại khung hiện tại.",
    en: publicErrors.STUDIO_FRAME_EXPIRED,
  },
  STUDIO_SNAPSHOT_CAPTURE_FAILED: {
    vi: "Không thể tạo ảnh snapshot. Đợi sơ đồ hiển thị xong rồi thử chụp lại.",
    en: publicErrors.STUDIO_SNAPSHOT_CAPTURE_FAILED,
  },
  SUBMISSION_QUIZ_REQUIRED: {
    vi: "Bạn cần đạt bài Quiz của bài Lab trước khi nộp bài.",
    en: publicErrors.SUBMISSION_QUIZ_REQUIRED,
  },
  SUBMISSION_LAB_PASSED: {
    vi: "Bài Lab này đã đạt. Xem lại kết quả tại mục Bài nộp của tôi.",
    en: publicErrors.SUBMISSION_LAB_PASSED,
  },
  REVIEW_SNAPSHOT_GRADES_INCOMPLETE: {
    vi: "Nhập đủ điểm cho từng ảnh chụp trước khi công bố kết quả.",
    en: publicErrors.REVIEW_SNAPSHOT_GRADES_INCOMPLETE,
  },
  REVIEW_SNAPSHOT_GRADES_INVALID: {
    vi: "Điểm ảnh chụp không khớp với bài nộp. Hãy tải lại trang chấm bài.",
    en: publicErrors.REVIEW_SNAPSHOT_GRADES_INVALID,
  },
  REVIEW_FROZEN_SNAPSHOTS_REQUIRED: {
    vi: "Hãy trả lại bài kèm hướng dẫn để sinh viên nộp bổ sung ảnh chụp.",
    en: publicErrors.REVIEW_FROZEN_SNAPSHOTS_REQUIRED,
  },
  REVIEW_PASSED_FINAL: {
    vi: "Bài Lab này đã chốt Đạt. Tải lại trang để xem điểm đã công bố.",
    en: publicErrors.REVIEW_PASSED_FINAL,
  },
  REVIEW_SELF_GRADING_FORBIDDEN: {
    vi: "Bạn không thể tự chấm bài nộp của chính mình.",
    en: publicErrors.REVIEW_SELF_GRADING_FORBIDDEN,
  },
  REVIEW_SCORE_OUT_OF_RANGE: {
    vi: "Điểm phải từ 0 đến 10 mỗi ảnh (hoặc 0–100 tổng), tối đa 2 số thập phân.",
    en: publicErrors.REVIEW_SCORE_OUT_OF_RANGE,
  },
  REVIEW_VERSION_CONFLICT: {
    vi: "Phiếu chấm vừa thay đổi ở nơi khác. Tải bản mới nhất trước khi lưu.",
    en: publicErrors.REVIEW_VERSION_CONFLICT,
  },
  ESSAY_SCORE_INVALID: {
    vi: "Điểm bài tự luận phải nằm trong khoảng từ 0 đến 100.",
    en: publicErrors.ESSAY_SCORE_INVALID,
  },
  ESSAY_FEEDBACK_REQUIRED: {
    vi: "Nhập nhận xét hướng dẫn khi yêu cầu sinh viên làm lại bài.",
    en: publicErrors.ESSAY_FEEDBACK_REQUIRED,
  },
  FEEDBACK_NOT_FOUND: {
    vi: "Không tìm thấy nhận xét hoặc thành phần kiến trúc này.",
    en: publicErrors.FEEDBACK_NOT_FOUND,
  },
  FEEDBACK_FORBIDDEN: {
    vi: "Bạn chỉ có thể sửa hoặc xóa nhận xét do chính mình tạo.",
    en: publicErrors.FEEDBACK_FORBIDDEN,
  },
  FEEDBACK_INVALID: {
    vi: "Thành phần được chọn không thuộc phiên bản mô hình của bài nộp này.",
    en: publicErrors.FEEDBACK_INVALID,
  },
  SUBMISSION_NOT_FOUND: {
    vi: "Không tìm thấy bài nộp được yêu cầu.",
    en: publicErrors.SUBMISSION_NOT_FOUND,
  },
  SUBMISSION_EVALUATION_MISMATCH: {
    vi: "Kết quả đánh giá không thuộc phiên bản mô hình đã chọn.",
    en: publicErrors.SUBMISSION_EVALUATION_MISMATCH,
  },
  SUBMISSION_RUNTIME_MISMATCH: {
    vi: "Phiên thực nghiệm không khớp với dự án và bản chụp mã nguồn này.",
    en: publicErrors.SUBMISSION_RUNTIME_MISMATCH,
  },
  SUBMISSION_RUNTIME_REQUIRED: {
    vi: "Bài tập yêu cầu phiên thực nghiệm đạt yêu cầu trên cùng bản chụp mã nguồn.",
    en: publicErrors.SUBMISSION_RUNTIME_REQUIRED,
  },
  PROFILE_CURRENT_PASSWORD: {
    vi: "Mật khẩu hiện tại không đúng.",
    en: publicErrors.PROFILE_CURRENT_PASSWORD,
  },
  PROFILE_PASSWORD_SAME_AS_CURRENT: {
    vi: "Mật khẩu mới phải khác mật khẩu hiện tại.",
    en: publicErrors.PROFILE_PASSWORD_SAME_AS_CURRENT,
  },
  PROFILE_AVATAR_URL_INVALID: {
    vi: "Hãy nhập liên kết ảnh hợp lệ hoặc tải ảnh trực tiếp.",
    en: publicErrors.PROFILE_AVATAR_URL_INVALID,
  },
  AVATAR_TOO_LARGE: {
    vi: "Ảnh đại diện không được vượt quá 2 MB.",
    en: publicErrors.AVATAR_TOO_LARGE,
  },
  AVATAR_UNSUPPORTED_FORMAT: {
    vi: "Chỉ hỗ trợ ảnh định dạng PNG, JPG hoặc WebP.",
    en: publicErrors.AVATAR_UNSUPPORTED_FORMAT,
  },
  AVATAR_EMPTY_OR_CORRUPT: {
    vi: "Không thể đọc tệp ảnh đã chọn. Hãy thử tệp ảnh khác.",
    en: publicErrors.AVATAR_EMPTY_OR_CORRUPT,
  },
  SUBMISSION_DIAGRAM: {
    vi: "Hãy lưu sơ đồ cho phiên bản mô hình này trước khi nộp bài.",
    en: publicErrors.SUBMISSION_DIAGRAM,
  },
  REFERENCE_MODEL: {
    vi: "Bản chụp mẫu chưa có mô hình hoàn chỉnh. Hãy báo giảng viên kiểm tra.",
    en: publicErrors.REFERENCE_MODEL,
  },
  GITHUB_URL: {
    vi: "Địa chỉ GitHub phải có dạng https://github.com/owner/repo.",
    en: publicErrors.GITHUB_URL,
  },
  GITHUB_REPOSITORY: {
    vi: "Không tìm thấy kho mã công khai trên GitHub. Kiểm tra lại đường dẫn.",
    en: publicErrors.GITHUB_REPOSITORY,
  },
  GITHUB_BRANCH: {
    vi: "Nhánh đã chọn không còn tồn tại. Tải lại danh sách nhánh và chọn lại.",
    en: publicErrors.GITHUB_BRANCH,
  },
  GITHUB_LIMIT: {
    vi: "GitHub đang giới hạn tần suất tải. Vui lòng thử lại sau ít phút.",
    en: publicErrors.GITHUB_LIMIT,
  },
  GITHUB_CONNECTION: {
    vi: "Không kết nối được tới GitHub lúc này. Vui lòng thử lại sau.",
    en: publicErrors.GITHUB_CONNECTION,
  },
  GITHUB_EMPTY: {
    vi: "Kho mã nguồn này đang trống hoặc không có tệp nguồn hợp lệ.",
    en: publicErrors.GITHUB_EMPTY,
  },
  GITHUB_COMMIT_MISSING: {
    vi: "Không tìm thấy mã Commit SHA trong kho công khai này.",
    en: publicErrors.GITHUB_COMMIT_MISSING,
  },
  GITHUB_COMMIT: {
    vi: "Mã Commit SHA phải gồm đúng 40 ký tự thập lục phân.",
    en: publicErrors.GITHUB_COMMIT,
  },
  GITHUB_REPO_MISMATCH: {
    vi: "Dự án này đã gắn với một kho GitHub khác. Hãy tạo dự án mới.",
    en: publicErrors.GITHUB_REPO_MISMATCH,
  },
  GITHUB_IMPORT: {
    vi: "Không thể tải hoặc xử lý kho GitHub. Kiểm tra URL, nhánh và mã nguồn.",
    en: publicErrors.GITHUB_IMPORT,
  },
  ZIP_TOO_LARGE: {
    vi: "Tệp ZIP vượt quá 100 MB. Xóa thư mục build rồi nén lại.",
    en: publicErrors.ZIP_TOO_LARGE,
  },
  ZIP_INVALID_OR_CORRUPT: {
    vi: "Tệp tải lên không phải .zip hợp lệ hoặc bị hỏng cấu trúc.",
    en: publicErrors.ZIP_INVALID_OR_CORRUPT,
  },
  ZIP_EMPTY_OR_NO_SOURCES: {
    vi: "Kho mã hoặc tệp ZIP không chứa mã nguồn Java hay C# hợp lệ.",
    en: publicErrors.ZIP_EMPTY_OR_NO_SOURCES,
  },
  ZIP_BOMB_LIMIT: {
    vi: "Tệp ZIP giải nén vượt giới hạn an toàn. Loại bỏ thư mục build rồi thử lại.",
    en: publicErrors.ZIP_BOMB_LIMIT,
  },
  ANALYSIS_PARSE_FAILED: {
    vi: "Không đọc được cú pháp mã nguồn. Kiểm tra lại tệp dự án rồi phân tích lại.",
    en: publicErrors.ANALYSIS_PARSE_FAILED,
  },
  ANALYSIS_ALREADY_RUNNING: {
    vi: "Dự án này đang có lượt phân tích chạy ngầm. Đợi hoàn tất rồi thử lại.",
    en: publicErrors.ANALYSIS_ALREADY_RUNNING,
  },
  ANALYSIS_ARTIFACT_UNAVAILABLE: {
    vi: "Tệp mã nguồn của bản chụp này không còn khả dụng. Hãy nhập bản chụp mới.",
    en: publicErrors.ANALYSIS_ARTIFACT_UNAVAILABLE,
  },
  ANALYSIS_OR_PUBLICATION_FAILED: {
    vi: "Chưa hoàn tất được phân tích hoặc lưu mô hình. Hãy kiểm tra nguồn và thử lại.",
    en: publicErrors.ANALYSIS_OR_PUBLICATION_FAILED,
  },
  FILE_UPLOAD_FAILED: {
    vi: "Không thể lưu tệp tải lên. Kiểm tra tệp và thử lại.",
    en: publicErrors.FILE_UPLOAD_FAILED,
  },
  WORKSPACE_INACTIVE: {
    vi: "Lớp học đang tạm ngưng. Chờ giảng viên kích hoạt lại để tiếp tục.",
    en: publicErrors.WORKSPACE_INACTIVE,
  },
  PREREQUISITE_LOCKED: {
    vi: "Hãy hoàn thành bài Lab tiên quyết trước khi mở bài này.",
    en: publicErrors.PREREQUISITE_LOCKED,
  },
  RUNTIME_QUIZ_REQUIRED: {
    vi: "Vượt qua bài Quiz của Lab trước khi mở MAVIS Studio Live.",
    en: publicErrors.RUNTIME_QUIZ_REQUIRED,
  },
  INLINE_QUIZ_REQUIRED: {
    vi: "Vượt qua bài Quiz yêu cầu của chương trước khi mở bài Lab này.",
    en: publicErrors.INLINE_QUIZ_REQUIRED,
  },
  QUIZ_STALE_VERSION: {
    vi: "Bài Quiz vừa được cập nhật. Tải lại đề mới nhất trước khi nộp.",
    en: publicErrors.QUIZ_STALE_VERSION,
  },
  QUIZ_ATTEMPT_CONFLICT: {
    vi: "Lượt nộp Quiz bị trùng phiên. Kiểm tra đáp án và nộp lại.",
    en: publicErrors.QUIZ_ATTEMPT_CONFLICT,
  },
  QUIZ_REQUIRES_STUDENT: {
    vi: "Chỉ tài khoản sinh viên mới có thể nộp bài Quiz tính điểm.",
    en: publicErrors.QUIZ_REQUIRES_STUDENT,
  },
  STUDIO_VALIDATION_REQUIRED: {
    vi: "Hãy thực hiện một thao tác Bật, Dừng hoặc Scale trong Studio trước khi đóng băng.",
    en: publicErrors.STUDIO_VALIDATION_REQUIRED,
  },
  STUDIO_PUBLISH_FIRST: {
    vi: "Xuất bản bài Lab vào lớp học trước khi đóng băng cấu hình Studio.",
    en: publicErrors.STUDIO_PUBLISH_FIRST,
  },
  STUDIO_EVIDENCE_MISSING: {
    vi: "Hãy thực hiện một thao tác Bật, Dừng hoặc Scale hợp lệ trước khi đóng băng.",
    en: publicErrors.STUDIO_EVIDENCE_MISSING,
  },
  STUDIO_TOPOLOGY_MISSING: {
    vi: "Chưa cấu hình kiến trúc chạy cho bài Lab này.",
    en: publicErrors.STUDIO_TOPOLOGY_MISSING,
  },
  STUDIO_TOPOLOGY_INVALID: {
    vi: "Chỉ các dịch vụ ứng dụng trong cấu hình chạy mới được thêm vào Studio.",
    en: publicErrors.STUDIO_TOPOLOGY_INVALID,
  },
  RUNTIME_PROFILE_INVALID: {
    vi: "Cấu hình chạy chưa hợp lệ hoặc vượt giới hạn tài nguyên.",
    en: publicErrors.RUNTIME_PROFILE_INVALID,
  },
  SANDBOX_IMAGE_MISSING: {
    vi: "Thiếu image chạy thực hành. Báo giảng viên đồng bộ lại cấu hình Studio.",
    en: publicErrors.SANDBOX_IMAGE_MISSING,
  },
  STUDIO_QUEUE_FULL: {
    vi: "Hàng đợi Studio đang đầy. Vui lòng thử lại sau ít phút.",
    en: publicErrors.STUDIO_QUEUE_FULL,
  },
  STUDIO_CAPACITY_FULL: {
    vi: "Studio đang đầy slot thực hành. Vui lòng thử lại sau ít phút.",
    en: publicErrors.STUDIO_CAPACITY_FULL,
  },
  LAB_PUBLISH_CONTENT_REQUIRED: {
    vi: "Hãy thêm mô tả, bài lý thuyết hoặc mã nguồn mẫu trước khi đưa bài vào lớp.",
    en: publicErrors.LAB_PUBLISH_CONTENT_REQUIRED,
  },
  WORKSPACE_CODE_EXISTS: {
    vi: "Mã lớp học này đã tồn tại. Vui lòng chọn mã khác.",
    en: publicErrors.WORKSPACE_CODE_EXISTS,
  },
  WORKSPACE_MEMBER_EXISTS: {
    vi: "Người dùng này đã là thành viên của lớp học.",
    en: publicErrors.WORKSPACE_MEMBER_EXISTS,
  },
  WORKSPACE_CREATOR_PROTECTED: {
    vi: "Không thể xóa giảng viên tạo lớp khỏi lớp học.",
    en: publicErrors.WORKSPACE_CREATOR_PROTECTED,
  },
  WORKSPACE_ARCHIVED: {
    vi: "Lớp học đã lưu trữ và không thể chỉnh sửa.",
    en: publicErrors.WORKSPACE_ARCHIVED,
  },
  PASSKEY_ALREADY_EXISTS: {
    vi: "Mã tham gia lớp này đã được dùng ở lớp khác.",
    en: publicErrors.PASSKEY_ALREADY_EXISTS,
  },
  PASSKEY_RATE_LIMITED: {
    vi: "Bạn thử sai mã quá nhiều lần. Vui lòng đợi trước khi thử lại.",
    en: publicErrors.PASSKEY_RATE_LIMITED,
  },
  INVALID_PASSKEY_FORMAT: {
    vi: "Mã tham gia gồm 4–32 ký tự chữ, số, '-' hoặc '_'.",
    en: publicErrors.INVALID_PASSKEY_FORMAT,
  },
  PASSKEY_NOT_FOUND: {
    vi: "Không tìm thấy lớp học với mã này. Kiểm tra lại với giảng viên.",
    en: publicErrors.PASSKEY_NOT_FOUND,
  },
  PASSKEY_COURSE_INACTIVE: {
    vi: "Lớp học chưa mở tham gia. Vui lòng đợi giảng viên kích hoạt.",
    en: publicErrors.PASSKEY_COURSE_INACTIVE,
  },
  PASSKEY_COURSE_PAUSED: {
    vi: "Lớp học đang tạm ngưng và chưa nhận sinh viên mới.",
    en: publicErrors.PASSKEY_COURSE_PAUSED,
  },
  PASSKEY_COURSE_ARCHIVED: {
    vi: "Lớp học đã lưu trữ và không nhận sinh viên mới.",
    en: publicErrors.PASSKEY_COURSE_ARCHIVED,
  },
  PASSKEY_EXPIRED: {
    vi: "Mã tham gia đã hết hạn. Hãy liên hệ giảng viên để lấy mã mới.",
    en: publicErrors.PASSKEY_EXPIRED,
  },
  PASSKEY_REVOKED: {
    vi: "Mã tham gia đã bị thu hồi. Hãy xin mã mới từ giảng viên.",
    en: publicErrors.PASSKEY_REVOKED,
  },
  PASSKEY_MAX_USES_REACHED: {
    vi: "Mã tham gia đã hết lượt sử dụng. Hãy liên hệ giảng viên để cấp mã mới.",
    en: publicErrors.PASSKEY_MAX_USES_REACHED,
  },
  PASSKEY_STUDENT_ONLY: {
    vi: "Chỉ tài khoản sinh viên mới có thể tham gia lớp bằng mã này.",
    en: publicErrors.PASSKEY_STUDENT_ONLY,
  },
  INVALID_OR_EXPIRED_PASSKEY: {
    vi: "Mã tham gia không đúng hoặc đã hết hạn. Kiểm tra lại với giảng viên.",
    en: publicErrors.INVALID_OR_EXPIRED_PASSKEY,
  },
  COURSE_CAPACITY_REACHED: {
    vi: "Lớp học đã đủ sĩ số. Liên hệ giảng viên để được hỗ trợ.",
    en: publicErrors.COURSE_CAPACITY_REACHED,
  },
  ALREADY_ENROLLED: {
    vi: "Bạn đã tham gia lớp học này rồi.",
    en: publicErrors.ALREADY_ENROLLED,
  },
  ASSIGNMENT_HAS_SUBMISSIONS: {
    vi: "Không thể xóa bài Lab đã có sinh viên nộp bài.",
    en: publicErrors.ASSIGNMENT_HAS_SUBMISSIONS,
  },
  ASSIGNMENT_PUBLISHED_PROTECTED: {
    vi: "Bài Lab đã xuất bản trong lộ trình và không thể xóa trực tiếp.",
    en: publicErrors.ASSIGNMENT_PUBLISHED_PROTECTED,
  },
  ASSIGNMENT_PINNED_SOURCE: {
    vi: "Bài Lab đã công bố phải giữ nguyên mã nguồn mẫu đã ghim.",
    en: publicErrors.ASSIGNMENT_PINNED_SOURCE,
  },
  ACCOUNT_EMAIL_EXISTS: {
    vi: "Email này đã tồn tại trên hệ thống.",
    en: publicErrors.ACCOUNT_EMAIL_EXISTS,
  },
  APPROVAL_SUMMARY_REQUIRED: {
    vi: "Nhập nhận xét tổng kết trước khi công bố điểm.",
    en: publicErrors.APPROVAL_SUMMARY_REQUIRED,
  },
  REJECTION_REASON_REQUIRED: {
    vi: "Nhập hướng dẫn chỉnh sửa trước khi trả lại bài nộp.",
    en: publicErrors.REJECTION_REASON_REQUIRED,
  },
  THEORY_ANSWER_REQUIRED: {
    vi: "Nhập nội dung giải trình trước khi nộp bài.",
    en: publicErrors.THEORY_ANSWER_REQUIRED,
  },
  LAB_SUBMISSION_AWAITING_REVIEW: {
    vi: "Bài nộp của bạn đang chờ chấm, chưa thể nộp thay thế lúc này.",
    en: publicErrors.LAB_SUBMISSION_AWAITING_REVIEW,
  },
  USER_ACTIVE_SESSION_LIMIT: {
    vi: "Bạn đang mở một phiên Studio khác. Hãy dừng phiên đó trước khi tạo phiên mới.",
    en: publicErrors.USER_ACTIVE_SESSION_LIMIT,
  },
  RUN_COOLDOWN_ACTIVE: {
    vi: "Đợi hết thời gian chờ trước khi khởi chạy phiên Studio mới.",
    en: publicErrors.RUN_COOLDOWN_ACTIVE,
  },
  STUDIO_ACTION_NOT_ALLOWED: {
    vi: "Thao tác này không được bật cho bài tập Studio hiện tại.",
    en: publicErrors.STUDIO_ACTION_NOT_ALLOWED,
  },
  STUDIO_ACTION_BUDGET_EXCEEDED: {
    vi: "Đã dùng hết lượt thao tác cho phép. Chụp ảnh và hoàn tất phiên để nộp.",
    en: publicErrors.STUDIO_ACTION_BUDGET_EXCEEDED,
  },
  STUDIO_RESOURCE_QUOTA_EXCEEDED: {
    vi: "Đã chạm giới hạn tài nguyên. Giảm bớt bản chạy của dịch vụ khác về 1x trước.",
    en: publicErrors.STUDIO_RESOURCE_QUOTA_EXCEEDED,
  },
  STUDIO_PREDICTION_REQUIRED: {
    vi: "Hãy khóa dự đoán tác động trước khi chạy các thao tác trực tiếp.",
    en: publicErrors.STUDIO_PREDICTION_REQUIRED,
  },
  REPLICA_BOUNDS_EXCEEDED: {
    vi: "Số bản chạy (replica) phải từ 1 đến 3.",
    en: publicErrors.REPLICA_BOUNDS_EXCEEDED,
  },
  OBSERVATION_WINDOW_ACTIVE: {
    vi: "Hệ thống đang ổn định chỉ số từ thao tác vừa rồi. Đợi vài giây rồi bấm lại.",
    en: publicErrors.OBSERVATION_WINDOW_ACTIVE,
  },
  STUDIO_TARGET_SCOPE_RESTRICTED: {
    vi: "Bài tập này chỉ cho phép thao tác trên các dịch vụ mục tiêu đã chỉ định.",
    en: publicErrors.STUDIO_TARGET_SCOPE_RESTRICTED,
  },
  STUDIO_LOAD_FLOOR_RESTRICTED: {
    vi: "Không thể giảm tải thấp hơn ngưỡng tối thiểu của bài thực hành.",
    en: publicErrors.STUDIO_LOAD_FLOOR_RESTRICTED,
  },
  STUDIO_ACTION_IN_PROGRESS: {
    vi: "Một thao tác khác đang chạy. Đợi hoàn tất trước khi tiếp tục.",
    en: publicErrors.STUDIO_ACTION_IN_PROGRESS,
  },
  STUDIO_SNAPSHOT_LIMIT_REACHED: {
    vi: "Đã đạt giới hạn 8 ảnh chụp cho phiên này. Hãy chọn ảnh có sẵn để nộp.",
    en: publicErrors.STUDIO_SNAPSHOT_LIMIT_REACHED,
  },
  STUDIO_TELEMETRY_NOT_READY: {
    vi: "Chỉ số trực tiếp đang tải. Đợi xuất hiện dữ liệu rồi mới chụp ảnh.",
    en: publicErrors.STUDIO_TELEMETRY_NOT_READY,
  },
  STUDIO_SESSION_NOT_RUNNING: {
    vi: "Phiên Studio này đã kết thúc. Mở phiên mới để tiếp tục thao tác.",
    en: publicErrors.STUDIO_SESSION_NOT_RUNNING,
  },
  STUDIO_SEALING_FAILED: {
    vi: "Không thể niêm phong kết quả phiên này. Hãy mở phiên mới để thử lại.",
    en: publicErrors.STUDIO_SEALING_FAILED,
  },
  DOCKER_DAEMON_UNAVAILABLE: {
    vi: "Dịch vụ chạy container hiện không khả dụng. Vui lòng thử lại sau.",
    en: publicErrors.DOCKER_DAEMON_UNAVAILABLE,
  },
  COURSE_MODULE_EMPTY: {
    vi: "Mỗi chương cần có ít nhất một bài học hoặc bài tập trước khi xuất bản.",
    en: publicErrors.COURSE_MODULE_EMPTY,
  },
  COURSE_LAB_SCOPE: {
    vi: "Một mục thực hành đang liên kết tới bài Lab ngoài lớp học này.",
    en: publicErrors.COURSE_LAB_SCOPE,
  },
  COURSE_THEORY_CONTENT: {
    vi: "Một bài lý thuyết đang thiếu nội dung.",
    en: publicErrors.COURSE_THEORY_CONTENT,
  },
  COURSE_QUIZ_EMPTY: {
    vi: "Bài kiểm tra Quiz phải có ít nhất một câu hỏi.",
    en: publicErrors.COURSE_QUIZ_EMPTY,
  },
  COURSE_QUIZ_INVALID: {
    vi: "Có câu hỏi Quiz bị thiếu nội dung hoặc chưa chọn đáp án đúng.",
    en: publicErrors.COURSE_QUIZ_INVALID,
  },
  COURSE_QUIZ_VERSION: {
    vi: "Bài Quiz liên kết cần có phiên bản đã xuất bản.",
    en: publicErrors.COURSE_QUIZ_VERSION,
  },
  COURSE_LAB_LINK: {
    vi: "Mục thực hành cần liên kết tới bài Lab hợp lệ trong lớp.",
    en: publicErrors.COURSE_LAB_LINK,
  },
  COURSE_RUNTIME_REQUIRED: {
    vi: "Bài Lab Studio phải bật yêu cầu bằng chứng phiên thực hành trực tiếp.",
    en: publicErrors.COURSE_RUNTIME_REQUIRED,
  },
  COURSE_STUDIO_TOPOLOGY: {
    vi: "Cấu hình Studio chưa sẵn sàng. Hãy đồng bộ lại trước khi xuất bản.",
    en: publicErrors.COURSE_STUDIO_TOPOLOGY,
  },
  COURSE_REFERENCE_INVALID: {
    vi: "Mô hình hoặc mã nguồn mẫu của bài Lab chưa sẵn sàng để xuất bản.",
    en: publicErrors.COURSE_REFERENCE_INVALID,
  },
  PAYMENT_REQUIRED: {
    vi: "Đã hết hạn mức AI hoặc tài nguyên hệ thống. Thử lại sau hoặc báo quản trị viên.",
    en: publicErrors.PAYMENT_REQUIRED,
  },
  PAYLOAD_TOO_LARGE: {
    vi: "Tệp tải lên vượt quá dung lượng cho phép.",
    en: publicErrors.PAYLOAD_TOO_LARGE,
  },
  UNSUPPORTED_MEDIA_TYPE: {
    vi: "Định dạng tệp hoặc kiểu dữ liệu không được hỗ trợ.",
    en: publicErrors.UNSUPPORTED_MEDIA_TYPE,
  },
  BAD_GATEWAY: {
    vi: "Dịch vụ xử lý phản hồi không hợp lệ. Vui lòng thử lại.",
    en: publicErrors.BAD_GATEWAY,
  },
  SERVICE_UNAVAILABLE: {
    vi: "Hệ thống đang tạm bận. Vui lòng thử lại sau ít phút.",
    en: publicErrors.SERVICE_UNAVAILABLE,
  },
  GATEWAY_TIMEOUT: {
    vi: "Yêu cầu phản hồi quá lâu. Vui lòng thử lại.",
    en: publicErrors.GATEWAY_TIMEOUT,
  },
  REQUEST_TIMEOUT: {
    vi: "Yêu cầu hết thời gian chờ. Vui lòng thử lại.",
    en: publicErrors.REQUEST_TIMEOUT,
  },
  METHOD_NOT_ALLOWED: {
    vi: "Thao tác này không được hỗ trợ.",
    en: publicErrors.METHOD_NOT_ALLOWED,
  },
  BAD_REQUEST: {
    vi: "Hãy kiểm tra lại thông tin đã nhập và thử lại.",
    en: publicErrors.BAD_REQUEST,
  },
  VALIDATION_ERROR: {
    vi: "Một số thông tin chưa hợp lệ. Kiểm tra lại các ô được đánh dấu.",
    en: publicErrors.VALIDATION_ERROR,
  },
  AUTH_UNAUTHORIZED: {
    vi: "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.",
    en: publicErrors.AUTH_UNAUTHORIZED,
  },
  AUTH_EMAIL_ALREADY_EXISTS: {
    vi: "Email này đã được đăng ký. Đăng nhập hoặc đặt lại mật khẩu.",
    en: publicErrors.AUTH_EMAIL_ALREADY_EXISTS,
  },
  AUTH_OTP_INCOMPLETE: {
    vi: "Nhập đủ 6 chữ số xác minh.",
    en: publicErrors.AUTH_OTP_INCOMPLETE,
  },
  AUTH_OAUTH_PROVIDER_UNAVAILABLE: {
    vi: "Dịch vụ đăng nhập ngoài đang tạm bận. Thử lại hoặc dùng email.",
    en: publicErrors.AUTH_OAUTH_PROVIDER_UNAVAILABLE,
  },
  ACCESS_DENIED: {
    vi: "Bạn không có quyền thực hiện thao tác này.",
    en: publicErrors.ACCESS_DENIED,
  },
  NOTIFICATION_INVALID_REQUEST: {
    vi: "Yêu cầu thông báo chưa hợp lệ. Tải lại danh sách và thử lại.",
    en: publicErrors.NOTIFICATION_INVALID_REQUEST,
  },
  NOTIFICATION_NOT_FOUND: {
    vi: "Thông báo này không còn tồn tại.",
    en: publicErrors.NOTIFICATION_NOT_FOUND,
  },
  NOTIFICATION_STORAGE_UNAVAILABLE: {
    vi: "Không tải được thông báo lúc này. Vui lòng thử lại.",
    en: publicErrors.NOTIFICATION_STORAGE_UNAVAILABLE,
  },
  INSUFFICIENT_AI_CREDITS: {
    vi: "Đã hết hạn mức AI hôm nay. Bạn vẫn xem được phân tích tĩnh.",
    en: publicErrors.INSUFFICIENT_AI_CREDITS,
  },
  PROJECT_LIMIT_EXCEEDED: {
    vi: "Bạn đã đạt giới hạn số dự án tối đa cho tài khoản.",
    en: publicErrors.PROJECT_LIMIT_EXCEEDED,
  },
  AI_RATE_LIMITED: {
    vi: "Bạn gửi yêu cầu AI quá nhanh. Đợi giây lát rồi thử lại.",
    en: publicErrors.AI_RATE_LIMITED,
  },
  AI_PROVIDER_UNAVAILABLE: {
    vi: "Trợ lý AI tạm gián đoạn; đang hiển thị tóm tắt tĩnh.",
    en: publicErrors.AI_PROVIDER_UNAVAILABLE,
  },
  AI_TIMEOUT: {
    vi: "Trợ lý AI phản hồi quá lâu; đang hiển thị tóm tắt tĩnh.",
    en: publicErrors.AI_TIMEOUT,
  },
  AI_UNAUTHENTICATED: {
    vi: "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục hỏi AI.",
    en: publicErrors.AI_UNAUTHENTICATED,
  },
  AI_CREDITS_EXHAUSTED: {
    vi: "Đã hết hạn mức dịch vụ AI. Liên hệ quản trị viên để kiểm tra.",
    en: publicErrors.AI_CREDITS_EXHAUSTED,
  },
  IMPACT_WORKER_UNAVAILABLE: {
    vi: "Máy chủ phân tích tác động tạm bận. Vui lòng thử lại sau.",
    en: publicErrors.IMPACT_WORKER_UNAVAILABLE,
  },
  IMPACT_MODEL_INCOMPLETE: {
    vi: "Mô hình hoặc dịch vụ mục tiêu chưa sẵn sàng để phân tích tác động.",
    en: publicErrors.IMPACT_MODEL_INCOMPLETE,
  },
  THEORY_ANSWER_INVALID: {
    vi: "Nội dung giải trình tối đa 20.000 ký tự và không quá 5 phần.",
    en: publicErrors.THEORY_ANSWER_INVALID,
  },
  THEORY_SECTION_INVALID: {
    vi: "Mã phần giải trình chưa hợp lệ. Tải lại bài Lab rồi nộp lại.",
    en: publicErrors.THEORY_SECTION_INVALID,
  },
  STEP_1_STATIC_ANALYZED: {
    vi: "Hãy hoàn tất phân tích mã nguồn ở Bước 1 trước khi nộp bài.",
    en: publicErrors.STEP_1_STATIC_ANALYZED,
  },
  STUDIO_SNAPSHOT_EVIDENCE_INVALID: {
    vi: "Mỗi ảnh chụp Studio đính kèm cần duy nhất và có ghi chú quan sát.",
    en: publicErrors.STUDIO_SNAPSHOT_EVIDENCE_INVALID,
  },
  ESSAY_ALREADY_GRADED: {
    vi: "Bài tự luận này đã được chấm điểm và không thể chỉnh sửa.",
    en: publicErrors.ESSAY_ALREADY_GRADED,
  },
  WORKSPACE_USER_NOT_FOUND: {
    vi: "Không tìm thấy tài khoản nào ứng với email này.",
    en: publicErrors.WORKSPACE_USER_NOT_FOUND,
  },
  WORKSPACE_BATCH_EMAIL_INVALID: {
    vi: "Danh sách email đều chưa đúng định dạng. Kiểm tra lại rồi thử lại.",
    en: publicErrors.WORKSPACE_BATCH_EMAIL_INVALID,
  },
  COURSE_PAUSE_REASON_REQUIRED: {
    vi: "Vui lòng nhập lý do trước khi tạm ngưng lớp học.",
    en: publicErrors.COURSE_PAUSE_REASON_REQUIRED,
  },
  COURSE_RESUME_TIME_FUTURE_REQUIRED: {
    vi: "Chọn thời điểm dự kiến mở lại lớp nằm ở tương lai.",
    en: publicErrors.COURSE_RESUME_TIME_FUTURE_REQUIRED,
  },
  COURSE_ROADMAP_REQUIRED: {
    vi: "Thêm ít nhất một chương và bài học trước khi kích hoạt lớp.",
    en: publicErrors.COURSE_ROADMAP_REQUIRED,
  },
  COURSE_PUBLISH_CHECKLIST_FAILED: {
    vi: "Hoàn thiện tất cả mục còn thiếu trước khi xuất bản khóa học.",
    en: publicErrors.COURSE_PUBLISH_CHECKLIST_FAILED,
  },
  COURSE_ALREADY_PUBLISHED: {
    vi: "Nội dung chưa có thay đổi mới so với bản đã xuất bản.",
    en: publicErrors.COURSE_ALREADY_PUBLISHED,
  },
  COURSE_ACTIVE_READ_ONLY: {
    vi: "Khóa học đã lưu trữ hoặc bị khóa nên không thể chỉnh sửa.",
    en: publicErrors.COURSE_ACTIVE_READ_ONLY,
  },
  COURSE_ESSAY_INVALID: {
    vi: "Bài tự luận đang thiếu đề bài hoặc tiêu chí chấm điểm.",
    en: publicErrors.COURSE_ESSAY_INVALID,
  },
  COURSE_ESSAY_EMPTY: {
    vi: "Bài tự luận cần có đề bài trước khi xuất bản.",
    en: publicErrors.COURSE_ESSAY_EMPTY,
  },
  COURSE_ITEM_CONTENT_INVALID: {
    vi: "Một mục học tập có nội dung chưa hợp lệ hoặc còn thiếu.",
    en: publicErrors.COURSE_ITEM_CONTENT_INVALID,
  },
  ESSAY_NOT_FOUND: {
    vi: "Không tìm thấy bài nộp tự luận này.",
    en: publicErrors.ESSAY_NOT_FOUND,
  },
  QUIZ_INVALID: {
    vi: "Một số câu hỏi hoặc đáp án Quiz chưa hợp lệ. Kiểm tra lại các ô đánh dấu.",
    en: publicErrors.QUIZ_INVALID,
  },
  QUIZ_ASSET_INVALID: {
    vi: "Nội dung bộ câu hỏi chưa đầy đủ hoặc không hợp lệ.",
    en: publicErrors.QUIZ_ASSET_INVALID,
  },
  QUIZ_ASSET_NOT_FOUND: {
    vi: "Không tìm thấy bộ câu hỏi này.",
    en: publicErrors.QUIZ_ASSET_NOT_FOUND,
  },
  THEORY_ASSET_NOT_FOUND: {
    vi: "Không tìm thấy bài lý thuyết này.",
    en: publicErrors.THEORY_ASSET_NOT_FOUND,
  },
  THEORY_LINK_NOT_FOUND: {
    vi: "Không tìm thấy liên kết lý thuyết này.",
    en: publicErrors.THEORY_LINK_NOT_FOUND,
  },
  LAB_NOT_FOUND: {
    vi: "Không tìm thấy bài Lab này.",
    en: publicErrors.LAB_NOT_FOUND,
  },
  STUDIO_EXERCISE_FROZEN: {
    vi: "Bài thực hành Studio này đã đóng băng và không thể chỉnh sửa.",
    en: publicErrors.STUDIO_EXERCISE_FROZEN,
  },
  STUDIO_EXERCISE_INVALID: {
    vi: "Cấu hình bài thực hành Studio chưa hợp lệ. Kiểm tra lại biểu mẫu.",
    en: publicErrors.STUDIO_EXERCISE_INVALID,
  },
  ANALYSIS_FAILED: {
    vi: "Phân tích kiến trúc thất bại. Kiểm tra mã nguồn và thử lại.",
    en: publicErrors.ANALYSIS_FAILED,
  },
  EMPTY_FILE: {
    vi: "Tệp tải lên đang trống. Hãy chọn tệp khác.",
    en: publicErrors.EMPTY_FILE,
  },
  FILE_TOO_LARGE: {
    vi: "Tệp tải lên vượt quá giới hạn 20 MB.",
    en: publicErrors.FILE_TOO_LARGE,
  },
  UNSUPPORTED_FILE_TYPE: {
    vi: "Chỉ hỗ trợ tệp PDF, DOCX, PPTX, Markdown (.md) hoặc văn bản (.txt).",
    en: publicErrors.UNSUPPORTED_FILE_TYPE,
  },
  FILE_READ_FAILED: {
    vi: "Không đọc được tệp đã chọn. Kiểm tra tệp và thử lại.",
    en: publicErrors.FILE_READ_FAILED,
  },
  PDF_EMPTY: {
    vi: "Tệp PDF này không chứa trang nội dung nào.",
    en: publicErrors.PDF_EMPTY,
  },
  PDF_NO_TEXT_LAYER: {
    vi: "Tệp PDF này là ảnh quét không có chữ chọn được. Dùng PDF chuẩn hoặc .docx/.md.",
    en: publicErrors.PDF_NO_TEXT_LAYER,
  },
  INVALID_PDF: {
    vi: "Không đọc được tệp PDF do tệp hỏng hoặc có mật khẩu.",
    en: publicErrors.INVALID_PDF,
  },
  INVALID_DOCX: {
    vi: "Tệp Word (.docx) không hợp lệ hoặc bị hỏng.",
    en: publicErrors.INVALID_DOCX,
  },
  DOCX_EMPTY: {
    vi: "Tệp Word (.docx) này không có nội dung văn bản.",
    en: publicErrors.DOCX_EMPTY,
  },
  INVALID_URL: {
    vi: "Nhập đường dẫn http:// hoặc https:// hợp lệ.",
    en: publicErrors.INVALID_URL,
  },
  INVALID_URL_SCHEME: {
    vi: "Chỉ hỗ trợ đường dẫn bắt đầu bằng http:// hoặc https://.",
    en: publicErrors.INVALID_URL_SCHEME,
  },
  BLOCKED_HOST: {
    vi: "Địa chỉ nội bộ hoặc mạng riêng bị chặn. Dùng liên kết công khai.",
    en: publicErrors.BLOCKED_HOST,
  },
  URL_UNREACHABLE: {
    vi: "Không kết nối được tới đường dẫn vừa nhập.",
    en: publicErrors.URL_UNREACHABLE,
  },
  TOO_MANY_REDIRECTS: {
    vi: "Đường dẫn chuyển hướng quá nhiều lần. Hãy dùng liên kết đích.",
    en: publicErrors.TOO_MANY_REDIRECTS,
  },
  URL_FETCH_FAILED: {
    vi: "Không tải được nội dung từ đường dẫn này.",
    en: publicErrors.URL_FETCH_FAILED,
  },
  URL_CONTENT_EMPTY: {
    vi: "Không trích xuất được chữ từ trang này. Hãy sao chép nội dung hoặc tải tệp.",
    en: publicErrors.URL_CONTENT_EMPTY,
  },
  THEORY_ASSET_INVALID: {
    vi: "Tiêu đề, nội dung hoặc thuộc tính bài lý thuyết chưa hợp lệ.",
    en: publicErrors.THEORY_ASSET_INVALID,
  },
  THEORY_STYLE_INVALID: {
    vi: "Kiểu hiển thị lý thuyết đã chọn không được hỗ trợ.",
    en: publicErrors.THEORY_STYLE_INVALID,
  },
  LAB_BUNDLE_INVALID: {
    vi: "Tệp đã chọn không đúng chuẩn gói bài Lab MAVIS.",
    en: publicErrors.LAB_BUNDLE_INVALID,
  },
  LAB_IMPORT_INVALID_JSON: {
    vi: "Tệp tải lên không đúng định dạng JSON hợp lệ.",
    en: publicErrors.LAB_IMPORT_INVALID_JSON,
  },
  LAB_IMPORT_TOO_LARGE: {
    vi: "Gói bài Lab không được vượt quá 5 MB.",
    en: publicErrors.LAB_IMPORT_TOO_LARGE,
  },
  LAB_PREREQUISITE_CYCLE: {
    vi: "Thiết lập này tạo vòng lặp điều kiện tiên quyết giữa các bài Lab.",
    en: publicErrors.LAB_PREREQUISITE_CYCLE,
  },
  LAB_PREREQUISITE_INVALID: {
    vi: "Điều kiện tiên quyết phải là bài Lab đã xuất bản trong lớp này.",
    en: publicErrors.LAB_PREREQUISITE_INVALID,
  },
  ANNOUNCEMENT_NOT_FOUND: {
    vi: "Không tìm thấy thông báo này. Tải lại danh sách.",
    en: publicErrors.ANNOUNCEMENT_NOT_FOUND,
  },
  ANNOUNCEMENT_SCHEDULE_INVALID: {
    vi: "Thời gian đăng thông báo phải nằm ở tương lai.",
    en: publicErrors.ANNOUNCEMENT_SCHEDULE_INVALID,
  },
  ANNOUNCEMENT_EXPIRE_BEFORE_PUBLISH: {
    vi: "Thời gian hết hạn phải sau thời gian đăng.",
    en: publicErrors.ANNOUNCEMENT_EXPIRE_BEFORE_PUBLISH,
  },
  ANNOUNCEMENT_EXPIRE_IN_PAST: {
    vi: "Thời gian hết hạn phải ở tương lai.",
    en: publicErrors.ANNOUNCEMENT_EXPIRE_IN_PAST,
  },
  ANNOUNCEMENT_WORKSPACE_REQUIRED: {
    vi: "Chọn ít nhất một lớp khi gửi thông báo theo lớp.",
    en: publicErrors.ANNOUNCEMENT_WORKSPACE_REQUIRED,
  },
  ANNOUNCEMENT_WORKSPACE_NOT_FOUND: {
    vi: "Một hoặc nhiều lớp đã chọn không còn tồn tại.",
    en: publicErrors.ANNOUNCEMENT_WORKSPACE_NOT_FOUND,
  },
  ANNOUNCEMENT_STATUS_INVALID: {
    vi: "Bộ lọc trạng thái thông báo không hợp lệ.",
    en: publicErrors.ANNOUNCEMENT_STATUS_INVALID,
  },
  ANNOUNCEMENT_FIELD_INVALID: {
    vi: "Thông tin mức ưu tiên, đối tượng hoặc trạng thái chưa hợp lệ.",
    en: publicErrors.ANNOUNCEMENT_FIELD_INVALID,
  },
  ADMIN_SELF_LOCK_FORBIDDEN: {
    vi: "Bạn không thể tự khóa hoặc vô hiệu hóa tài khoản của chính mình.",
    en: publicErrors.ADMIN_SELF_LOCK_FORBIDDEN,
  },
  ADMIN_SELF_DEMOTE_FORBIDDEN: {
    vi: "Bạn không thể tự hạ quyền quản trị của chính mình.",
    en: publicErrors.ADMIN_SELF_DEMOTE_FORBIDDEN,
  },
  ADMIN_INVALID_ROLE: {
    vi: "Vai trò không hợp lệ. Chọn Sinh viên, Giảng viên hoặc Quản trị viên.",
    en: publicErrors.ADMIN_INVALID_ROLE,
  },
  ADMIN_INVALID_STATUS: {
    vi: "Trạng thái không hợp lệ. Chọn Hoạt động, Bị khóa hoặc Chờ xác minh.",
    en: publicErrors.ADMIN_INVALID_STATUS,
  },
  ADMIN_INVALID_PASSWORD: {
    vi: "Mật khẩu phải từ 6 đến 100 ký tự.",
    en: publicErrors.ADMIN_INVALID_PASSWORD,
  },
  ADMIN_USER_NOT_FOUND: {
    vi: "Không tìm thấy tài khoản người dùng này. Tải lại danh sách.",
    en: publicErrors.ADMIN_USER_NOT_FOUND,
  },
  RUNTIME_PROFILE_NOT_FOUND: {
    vi: "Không tìm thấy cấu hình thực thi này. Tải lại trang và thử lại.",
    en: publicErrors.RUNTIME_PROFILE_NOT_FOUND,
  },
  RUNTIME_PROFILE_BOUNDS_INVALID: {
    vi: "Giới hạn tài nguyên phải trong mức RAM 64–2048 MiB, CPU 0.01–4, Timeout 1–300s.",
    en: publicErrors.RUNTIME_PROFILE_BOUNDS_INVALID,
  },
  RUNTIME_PROFILE_CONFLICT: {
    vi: "Cấu hình này vừa thay đổi ở phiên khác. Tải lại bản mới trước khi lưu.",
    en: publicErrors.RUNTIME_PROFILE_CONFLICT,
  },
  INTEGRATION_NOT_FOUND: {
    vi: "Không tìm thấy cấu hình tích hợp này. Tải lại trang và thử lại.",
    en: publicErrors.INTEGRATION_NOT_FOUND,
  },
  INTEGRATION_CONFLICT: {
    vi: "Cấu hình tích hợp vừa thay đổi ở phiên khác. Tải lại và thử lại.",
    en: publicErrors.INTEGRATION_CONFLICT,
  },
  RUNTIME_RUNNER_UNAVAILABLE: {
    vi: "Dịch vụ thực thi Studio tạm thời không khả dụng. Vui lòng thử lại sau.",
    en: publicErrors.RUNTIME_RUNNER_UNAVAILABLE,
  },
  RUNTIME_EXECUTION_FAILED: {
    vi: "Không thể thực thi phiên Studio. Hãy xem nhật ký hoặc mở phiên mới.",
    en: publicErrors.RUNTIME_EXECUTION_FAILED,
  },
  ESSAY_ANSWER_REQUIRED: {
    vi: "Vui lòng nhập nội dung bài làm trước khi nộp.",
    en: publicErrors.ESSAY_ANSWER_REQUIRED,
  },
  DIAGRAM_EXPORT_EMPTY: {
    vi: "Chưa có sơ đồ nào để xuất.",
    en: publicErrors.DIAGRAM_EXPORT_EMPTY,
  },
  PASSKEY_MAX_USES_TOO_LOW: {
    vi: "Số lượt tối đa không được nhỏ hơn số lượt đã dùng.",
    en: publicErrors.PASSKEY_MAX_USES_TOO_LOW,
  },
  THEORY_FILE_INVALID: {
    vi: "Tệp phải không rỗng và tối đa 20 MB.",
    en: publicErrors.THEORY_FILE_INVALID,
  },
  THEORY_URL_INVALID: {
    vi: "Liên kết phải bắt đầu bằng https://.",
    en: publicErrors.THEORY_URL_INVALID,
  },
  LAB_BUNDLE_SIZE_INVALID: {
    vi: "Tệp Lab phải không rỗng và tối đa 5 MB.",
    en: publicErrors.LAB_BUNDLE_SIZE_INVALID,
  },
  LAB_BUNDLE_JSON_INVALID: {
    vi: "Tệp này không phải tệp Lab JSON hợp lệ.",
    en: publicErrors.LAB_BUNDLE_JSON_INVALID,
  },
  IMPORT_TITLE_REQUIRED: {
    vi: "Hãy nhập tên Lab trước.",
    en: publicErrors.IMPORT_TITLE_REQUIRED,
  },
  IMPORT_PROJECT_NAME_REQUIRED: {
    vi: "Vui lòng nhập tên dự án để tiếp tục.",
    en: publicErrors.IMPORT_PROJECT_NAME_REQUIRED,
  },
  IMPORT_ZIP_INVALID: {
    vi: "Chỉ hỗ trợ tệp nén .zip không rỗng (tối đa 100 MB).",
    en: publicErrors.IMPORT_ZIP_INVALID,
  },
  IMPORT_GITHUB_BRANCH_REQUIRED: {
    vi: "Đợi tải danh sách nhánh rồi chọn nhánh cần phân tích.",
    en: publicErrors.IMPORT_GITHUB_BRANCH_REQUIRED,
  },
  IMPORT_PROJECT_UNAVAILABLE: {
    vi: "Không tải được thông tin dự án. Hãy tải lại trang.",
    en: publicErrors.IMPORT_PROJECT_UNAVAILABLE,
  },
  IMPORT_SNAPSHOT_MISMATCH: {
    vi: "Bản chụp vừa nhập không khớp dự án. Hãy thử lại.",
    en: publicErrors.IMPORT_SNAPSHOT_MISMATCH,
  },
  IMPORT_SNAPSHOT_REQUIRED: {
    vi: "Vui lòng chọn bản chụp mã nguồn trước khi phân tích.",
    en: publicErrors.IMPORT_SNAPSHOT_REQUIRED,
  },
};

export const PUBLIC_ERROR_VI_DICTIONARY: Record<string, string> = {
  ...Object.fromEntries(
    (Object.keys(publicErrors) as PublicErrorCode[]).map((code) => [
      publicErrors[code],
      ERROR_CODE_MESSAGES[code].vi,
    ]),
  ),
  ...Object.fromEntries(
    (Object.keys(ERROR_KIND_MESSAGES) as ErrorKind[]).map((kind) => [
      ERROR_KIND_MESSAGES[kind].en,
      ERROR_KIND_MESSAGES[kind].vi,
    ]),
  ),
  // Keep legacy wording fallback for old cached assertions if referenced
  "Invalid or expired passkey. Check with your lecturer and try again.":
    ERROR_CODE_MESSAGES.INVALID_OR_EXPIRED_PASSKEY.vi,
  "Email or password is incorrect.": ERROR_CODE_MESSAGES.LOGIN_CREDENTIALS.vi,
  "Please verify your email before signing in.": ERROR_CODE_MESSAGES.LOGIN_VERIFICATION.vi,
  "Your account is locked. Please contact the administrator for assistance.":
    ERROR_CODE_MESSAGES.LOGIN_LOCKED.vi,
};

export function getStoredLocale(): ErrorLocale {
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage?.getItem("mavis.locale");
      if (saved === "vi" || saved === "en") return saved;
    } catch {
      // ignore denied storage
    }
  }
  if (typeof document !== "undefined") {
    const lang = document.documentElement?.lang;
    if (lang === "vi" || lang === "en") return lang;
  }
  return "en";
}

export function resolveLocalizedMessage(
  msg: LocalizedMessage | null | undefined,
  locale: ErrorLocale,
  fallbackTranslate?: (text: string) => string,
): string {
  if (!msg) return "";
  if (typeof msg === "string") {
    if (locale === "vi" && PUBLIC_ERROR_VI_DICTIONARY[msg]) {
      return PUBLIC_ERROR_VI_DICTIONARY[msg];
    }
    const translated = translateFieldMessage(msg, locale);
    if (translated && translated !== msg.trim()) {
      return translated;
    }
    return fallbackTranslate ? fallbackTranslate(msg) : msg;
  }
  if ("vi" in msg && "en" in msg) {
    return locale === "vi" ? msg.vi : msg.en;
  }
  if ("code" in msg) {
    const entry = ERROR_CODE_MESSAGES[msg.code];
    let text = entry ? entry[locale] : "";
    if (msg.params) {
      for (const [k, v] of Object.entries(msg.params)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  }
  return "";
}

export function getLocalizedErrorMessage(error: unknown, locale?: ErrorLocale): string {
  const lang = locale ?? getStoredLocale();
  const normalized = normalizeError(error);
  let base = normalized.code
    ? ERROR_CODE_MESSAGES[normalized.code]?.[lang]
    : ERROR_KIND_MESSAGES[normalized.kind]?.[lang];
  if (!base) {
    base = ERROR_KIND_MESSAGES[normalized.kind]?.[lang] ?? ERROR_KIND_MESSAGES.server[lang];
  }
  if (normalized.kind === "rate-limit" && normalized.retryAfter && normalized.retryAfter > 0) {
    const countdown =
      lang === "vi" ? ` (Đợi ${normalized.retryAfter} giây.)` : ` (Wait ${normalized.retryAfter}s.)`;
    if (!base.includes(`${normalized.retryAfter}`)) {
      return `${base}${countdown}`;
    }
  }
  if (
    (normalized.code === "RUN_COOLDOWN_ACTIVE" || normalized.code === "OBSERVATION_WINDOW_ACTIVE") &&
    typeof normalized.details?.["retryAfterSeconds"] === "number" &&
    normalized.details["retryAfterSeconds"] > 0
  ) {
    const secs = Math.ceil(normalized.details["retryAfterSeconds"]);
    const waitNote = lang === "vi" ? ` (Đợi ${secs} giây.)` : ` (Wait ${secs}s.)`;
    if (!base.includes(`${secs}`)) {
      return `${base}${waitNote}`;
    }
  }
  if (
    normalized.code === "STUDIO_TARGET_SCOPE_RESTRICTED" &&
    Array.isArray(normalized.details?.["targetServices"]) &&
    normalized.details["targetServices"].length > 0
  ) {
    const list = normalized.details["targetServices"].map(String).join(", ");
    const targetNote =
      lang === "vi" ? ` (Dịch vụ: ${list}.)` : ` (Allowed: ${list}.)`;
    return `${base}${targetNote}`;
  }
  if (
    normalized.code === "STUDIO_LOAD_FLOOR_RESTRICTED" &&
    typeof normalized.details?.["minLoadRps"] === "number"
  ) {
    const floor = normalized.details["minLoadRps"];
    const floorNote =
      lang === "vi" ? ` (Tối thiểu: ${floor} RPS.)` : ` (Minimum: ${floor} RPS.)`;
    return `${base}${floorNote}`;
  }
  const maxMb = normalized.details?.["maxMb"];
  if (
    normalized.kind === "payload-too-large" &&
    typeof maxMb === "number" &&
    maxMb > 0 &&
    !base.includes(`${maxMb} MB`)
  ) {
    const limitNote = lang === "vi" ? ` (Giới hạn: ${maxMb} MB.)` : ` (Limit: ${maxMb} MB.)`;
    return `${base}${limitNote}`;
  }
  return base;
}

const FIELD_ERROR_PAIRS: Array<{ pattern: RegExp; vi: string; en: string }> = [
  { pattern: /^(Invalid email format|Email không đúng định dạng)$/i, vi: "Email không đúng định dạng.", en: "Enter a valid email address." },
  { pattern: /^(Email is required|Vui lòng nhập email\.?)$/i, vi: "Vui lòng nhập email.", en: "Enter your email." },
  { pattern: /^(Password is required|Vui lòng nhập mật khẩu\.?)$/i, vi: "Vui lòng nhập mật khẩu.", en: "Enter your password." },
  { pattern: /^(Full name is required|Vui lòng nhập họ và tên\.?)$/i, vi: "Vui lòng nhập họ và tên.", en: "Enter your full name." },
  { pattern: /^must not be blank$/i, vi: "Trường này không được để trống.", en: "This field is required." },
  { pattern: /^Tên lớp là bắt buộc$/i, vi: "Vui lòng nhập tên lớp.", en: "Enter the class name." },
  { pattern: /^Mã lớp đã tồn tại$/i, vi: "Mã lớp đã tồn tại.", en: "This class code already exists." },
  { pattern: /^Không tìm thấy người dùng với email:/i, vi: "Không tìm thấy tài khoản với email này.", en: "No account found with this email." },
  { pattern: /^Each snapshot score must be between 0 and 10/i, vi: "Điểm mỗi ảnh chụp phải từ 0 đến 10 (tối đa 2 số thập phân).", en: "Enter a score from 0 to 10 (max 2 decimals)." },
  { pattern: /^Score must be between 0 and 100/i, vi: "Điểm phải nằm trong khoảng từ 0 đến 100.", en: "Score must be between 0 and 100." },
  { pattern: /^Max uses cannot be lower than current usage$/i, vi: "Số lượt tối đa không được nhỏ hơn số lượt đã dùng.", en: "Max uses cannot be lower than current usage." },
  { pattern: /^Revision instructions are required$/i, vi: "Nhập nhận xét hướng dẫn khi yêu cầu sửa lại.", en: "Enter feedback when requesting a revision." },
  { pattern: /^Overall feedback is required$/i, vi: "Nhập nhận xét tổng quan trước khi chấm điểm.", en: "Enter overall feedback before grading." },
  { pattern: /^Essay score is required$/i, vi: "Vui lòng nhập điểm bài tự luận.", en: "Enter an essay score." },
  { pattern: /^(Expiration time must be in the future\.?|Thời gian hết hạn phải ở tương lai\.?)$/i, vi: "Thời gian hết hạn phải ở tương lai.", en: "Expiration time must be in the future." },
  { pattern: /^(Expiration must follow publication\.?|Expiration time must be after the publish time\.?)$/i, vi: "Thời gian hết hạn phải sau thời điểm đăng.", en: "Expiration time must be after publish time." },
  { pattern: /^(Scheduled publish time must be in the future\.?|Publish time cannot be in the past\.?)$/i, vi: "Thời điểm đăng phải ở tương lai.", en: "Publish time must be in the future." },
  { pattern: /^(Select at least one class workspace\.?)$/i, vi: "Chọn ít nhất một lớp học.", en: "Select at least one class." },
  { pattern: /^Selected workspace does not exist\.?$/i, vi: "Lớp học đã chọn không còn tồn tại.", en: "Selected class no longer exists." },
  { pattern: /^(RAM|Memory) must be/i, vi: "RAM phải là số nguyên từ 64 đến 2048 MiB.", en: "RAM must be a whole number between 64 and 2048 MiB." },
  { pattern: /^CPU must be/i, vi: "CPU phải từ 0.01 đến 4 nhân.", en: "CPU must be between 0.01 and 4 cores." },
  { pattern: /^Timeout must be/i, vi: "Thời gian chờ phải từ 1 đến 300 giây.", en: "Timeout must be between 1 and 300 seconds." },
  { pattern: /^Họ tên tối đa 255 ký tự$/i, vi: "Họ và tên tối đa 255 ký tự.", en: "Full name must be 255 characters or fewer." },
  { pattern: /^Mật khẩu phải từ 8 đến 100 ký tự$/i, vi: "Mật khẩu cần từ 8 đến 100 ký tự.", en: "Password must be 8–100 characters." },
];

export function translateFieldMessage(message: string, locale: ErrorLocale): string {
  const trimmed = message.trim();
  if (!trimmed) return "";
  const exactDict = PUBLIC_ERROR_VI_DICTIONARY[trimmed];
  if (exactDict) {
    return locale === "vi" ? exactDict : trimmed;
  }
  for (const entry of FIELD_ERROR_PAIRS) {
    if (entry.pattern.test(trimmed)) {
      return entry[locale];
    }
  }
  return trimmed;
}

export function localizeFieldErrors(
  fieldErrors: Record<string, string> | undefined,
  locale?: ErrorLocale,
): Record<string, string> | undefined {
  if (!fieldErrors) return undefined;
  const lang = locale ?? getStoredLocale();
  const result: Record<string, string> = {};
  for (const [field, message] of Object.entries(fieldErrors)) {
    if (typeof message !== "string" || !message.trim()) continue;
    result[field] = translateFieldMessage(message, lang);
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function focusFirstInvalidField(target?: ParentNode | readonly string[] | null): void {
  if (typeof document === "undefined") return;
  let element: HTMLElement | null = null;
  if (Array.isArray(target)) {
    if (typeof document.getElementById === "function") {
      for (const id of target) {
        const candidate = document.getElementById(id);
        if (candidate) {
          element = candidate;
          break;
        }
      }
    }
  } else {
    const scope = (target ?? document) as ParentNode | null;
    if (scope && typeof scope.querySelector === "function") {
      element = scope.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]');
    }
  }
  if (!element) return;
  if (typeof element.focus === "function") {
    element.focus({ preventScroll: true });
  }
  if (typeof element.scrollIntoView === "function") {
    element.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}
