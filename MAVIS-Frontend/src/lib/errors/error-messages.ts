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

export const ERROR_KIND_MESSAGES: Record<ErrorKind, LocalizedErrorEntry> = {
  invalid: {
    vi: "Thông tin gửi lên chưa hợp lệ. Một số trường bị thiếu hoặc sai định dạng. Vui lòng kiểm tra các ô đánh dấu đỏ và thử lại.",
    en: publicErrors.VALIDATION_ERROR,
  },
  unauthorized: {
    vi: "Phiên đăng nhập đã hết hạn hoặc bạn chưa đăng nhập. Vì lý do bảo mật, hệ thống cần xác thực lại. Vui lòng đăng nhập lại để tiếp tục tại trang hiện tại.",
    en: "Your session has expired or sign-in is required. Please sign in again to continue.",
  },
  quota: {
    vi: "Hạn mức sử dụng AI hoặc tài nguyên hệ thống đã hết. Yêu cầu này tạm thời không thể thực hiện. Vui lòng thử lại sau hoặc liên hệ Quản trị viên để cấp thêm hạn mức.",
    en: "AI or system usage quota has been exhausted. Please wait or contact an administrator.",
  },
  forbidden: {
    vi: "Bạn không có quyền thực hiện thao tác này. Vai trò tài khoản hoặc trạng thái lớp hiện tại không cho phép truy cập. Hãy quay về trang làm việc của bạn hoặc liên hệ Giảng viên/Quản trị viên.",
    en: "You do not have permission to perform this action.",
  },
  "not-found": {
    vi: "Không tìm thấy dữ liệu bạn yêu cầu. Nội dung này có thể đã bị xóa hoặc đường dẫn không đúng. Vui lòng tải lại danh sách hoặc quay về trang trước.",
    en: "This resource is no longer available. Refresh your selection and try again.",
  },
  conflict: {
    vi: "Dữ liệu vừa được thay đổi ở nơi khác hoặc đang xung đột trạng thái hiện tại. Không thể ghi đè để tránh mất dữ liệu. Vui lòng tải lại bản mới nhất rồi thực hiện lại.",
    en: "This version has changed. Reload the latest version before saving again.",
  },
  "payload-too-large": {
    vi: "Tệp tải lên vượt quá dung lượng cho phép của hệ thống. Hãy chọn tệp nhẹ hơn hoặc nén gọn trước khi tải lại.",
    en: "The uploaded file exceeds the maximum allowed size limit.",
  },
  "unsupported-media": {
    vi: "Định dạng tệp hoặc kiểu dữ liệu gửi lên không được hỗ trợ. Hệ thống không thể đọc định dạng này. Vui lòng chuyển sang đúng định dạng yêu cầu rồi thử lại.",
    en: "This file format or request content type is not supported.",
  },
  validation: {
    vi: "Dữ liệu chưa đáp ứng đủ điều kiện nghiệp vụ. Một số mục bắt buộc vẫn còn thiếu hoặc chưa hợp lệ. Hãy kiểm tra thông báo chi tiết và bổ sung trước khi lưu.",
    en: "Some values could not be accepted. Review the form and try again.",
  },
  "rate-limit": {
    vi: "Bạn thao tác quá nhanh trong thời gian ngắn. Hệ thống tạm giới hạn để bảo vệ tài khoản và dịch vụ. Vui lòng đợi hết thời gian chờ rồi thử lại.",
    en: "Too many requests. Wait a moment before retrying.",
  },
  server: {
    vi: "Hệ thống gặp sự cố ngoài dự kiến khi xử lý yêu cầu. Dữ liệu của bạn vẫn được giữ an toàn. Vui lòng bấm Thử lại sau ít phút.",
    en: "The service could not complete this request. Please retry in a moment.",
  },
  "bad-gateway": {
    vi: "Không nhận được phản hồi hợp lệ từ dịch vụ xử lý phía sau. Dịch vụ liên kết có thể đang khởi động lại. Vui lòng đợi vài giây rồi bấm Thử lại.",
    en: "The backend service returned an invalid response. Wait a moment and retry.",
  },
  "service-unavailable": {
    vi: "Dịch vụ đang tạm bảo trì hoặc quá tải cục bộ. Yêu cầu chưa thể thực hiện ngay lúc này. Vui lòng đợi một lát rồi bấm Thử lại.",
    en: "The service is temporarily unavailable. Please wait a moment and retry.",
  },
  network: {
    vi: "Mất kết nối mạng tới máy chủ MAVIS. Thiết bị hiện không thể liên lạc với hệ thống. Hãy kiểm tra kết nối Wi-Fi/mạng rồi bấm Thử lại.",
    en: "Unable to reach the server. Check your internet connection and retry.",
  },
  cancelled: {
    vi: "Yêu cầu vừa được hủy bỏ trước khi hoàn tất. Chưa có thay đổi nào bị ghi nhận. Bạn có thể thực hiện lại thao tác bất cứ lúc nào.",
    en: "The request was cancelled before completion. You can try again.",
  },
  timeout: {
    vi: "Yêu cầu xử lý quá thời gian chờ. Máy chủ đang bận hoặc đường truyền mạng chậm. Vui lòng kiểm tra kết nối và bấm Thử lại.",
    en: "The service took too long to respond. Please check your connection and retry.",
  },
  contract: {
    vi: "Dữ liệu phản hồi từ máy chủ chưa đúng cấu trúc giao diện hỗ trợ. Có thể hệ thống vừa cập nhật phiên bản mới. Vui lòng tải lại trang hoặc báo Quản trị viên.",
    en: "The service returned data this interface cannot read. Refresh the page or contact your administrator.",
  },
  unconfigured: {
    vi: "Tính năng này chưa được cấu hình đầy đủ trên máy chủ kết nối. Hệ thống chưa thể thực thi tác vụ. Vui lòng liên hệ Quản trị viên để kiểm tra cấu hình.",
    en: "This backend operation is not configured. Ask your administrator to complete integration.",
  },
};

export const ERROR_CODE_MESSAGES: Record<PublicErrorCode, LocalizedErrorEntry> = {
  PREFLIGHT_FAILED: {
    vi: "Mã nguồn bài Lab chưa đạt kiểm tra cấu hình khởi chạy. Môi trường thực hành còn thiếu thiết lập cần thiết để chạy Docker. Vui lòng báo Giảng viên kiểm tra lại cấu hình Studio.",
    en: publicErrors.PREFLIGHT_FAILED,
  },
  INCOMPLETE_SCENARIO: {
    vi: "Phiên thực hành chưa có thao tác hợp lệ nào được xác nhận. Bạn cần thực hiện ít nhất một lệnh Bật, Tạm dừng hoặc Thay đổi số bản sao trước khi kết thúc. Hãy thao tác trên sơ đồ rồi bấm Hoàn tất lại.",
    en: publicErrors.INCOMPLETE_SCENARIO,
  },
  DELETE_BUSY: {
    vi: "Không thể xóa mục này vì đang có tiến trình phân tích hoặc phiên thực hành chạy ngầm. Việc xóa ngay lúc này sẽ làm gián đoạn xử lý. Hãy dừng các tiến trình đang chạy rồi thử xóa lại.",
    en: publicErrors.DELETE_BUSY,
  },
  DELETE_PROTECTED: {
    vi: "Không thể xóa dữ liệu này vì đang được gắn làm nguồn tham chiếu đã xuất bản hoặc liên kết với bài nộp của sinh viên. Hệ thống bắt buộc giữ lại để bảo toàn minh chứng học tập. Vui lòng chọn nguồn khác nếu cần dọn dẹp.",
    en: publicErrors.DELETE_PROTECTED,
  },
  DELETE_REFERENCED: {
    vi: "Bản chụp mã nguồn này đang có phiên bản mô hình hoặc dữ liệu phụ thuộc liên kết tới. Cần xóa dữ liệu phụ thuộc qua quy trình tương ứng trước hoặc giữ nguyên bản chụp này.",
    en: publicErrors.DELETE_REFERENCED,
  },
  LOGIN_CREDENTIALS: {
    vi: "Email hoặc mật khẩu chưa chính xác. Thông tin đăng nhập không khớp với tài khoản đã đăng ký. Vui lòng kiểm tra lại hoặc chọn Quên mật khẩu nếu cần đặt lại.",
    en: publicErrors.LOGIN_CREDENTIALS,
  },
  LOGIN_VERIFICATION: {
    vi: "Tài khoản của bạn chưa xác minh địa chỉ email. Hệ thống yêu cầu xác thực email trước khi đăng nhập lần đầu. Vui lòng kiểm tra hộp thư để nhập mã OTP 6 chữ số.",
    en: publicErrors.LOGIN_VERIFICATION,
  },
  LOGIN_LOCKED: {
    vi: "Tài khoản này đang bị tạm khóa hoặc vô hiệu hóa. Bạn không thể đăng nhập hay đặt lại mật khẩu lúc này. Vui lòng liên hệ Quản trị viên để được hỗ trợ mở khóa.",
    en: publicErrors.LOGIN_LOCKED,
  },
  AUTH_CODE_INVALID: {
    vi: "Mã xác minh 6 chữ số chưa chính xác. Mã bạn nhập không khớp với email mới nhất từ hệ thống. Vui lòng kiểm tra lại hộp thư (kể cả thư rác) và nhập lại đúng mã.",
    en: publicErrors.AUTH_CODE_INVALID,
  },
  AUTH_CODE_EXPIRED: {
    vi: "Mã xác minh đã hết hiệu lực. Mỗi mã OTP chỉ có giá trị trong thời gian quy định để đảm bảo an toàn. Hãy bấm Gửi lại mã mới để nhận mã khác.",
    en: publicErrors.AUTH_CODE_EXPIRED,
  },
  AUTH_CODE_USED: {
    vi: "Mã xác minh này đã được sử dụng trước đó. Mỗi mã OTP chỉ dùng được một lần. Hãy bấm Gửi lại mã mới hoặc chuyển sang Đăng nhập nếu tài khoản đã kích hoạt.",
    en: publicErrors.AUTH_CODE_USED,
  },
  AUTH_RESET_INVALID: {
    vi: "Mã đặt lại mật khẩu chưa chính xác. Mã OTP bạn nhập không khớp với yêu cầu đặt lại mới nhất. Vui lòng đối chiếu lại email và nhập đúng 6 chữ số.",
    en: publicErrors.AUTH_RESET_INVALID,
  },
  AUTH_RESET_EXPIRED: {
    vi: "Mã đặt lại mật khẩu đã hết hạn. Vì lý do bảo mật, mã khôi phục chỉ có hiệu lực trong 5 phút. Hãy bấm Gửi lại mã mới để tiếp tục.",
    en: publicErrors.AUTH_RESET_EXPIRED,
  },
  AUTH_RESET_USED: {
    vi: "Mã đặt lại mật khẩu này đã được sử dụng. Bạn không thể dùng lại mã cũ cho lần đổi mật khẩu mới. Vui lòng yêu cầu gửi mã đặt lại mật khẩu mới.",
    en: publicErrors.AUTH_RESET_USED,
  },
  AUTH_PASSWORD_POLICY: {
    vi: "Mật khẩu chưa đáp ứng quy chuẩn bảo mật (tối thiểu 6 ký tự, tối đa 100 ký tự). Mật khẩu quá ngắn hoặc chứa ký tự không hợp lệ. Vui lòng nhập mật khẩu mạnh hơn và thử lại.",
    en: publicErrors.AUTH_PASSWORD_POLICY,
  },
  AUTH_INPUT_INVALID: {
    vi: "Thông tin xác thực chưa đầy đủ hoặc sai định dạng. Một số trường bắt buộc bị trống hoặc không hợp lệ. Vui lòng kiểm tra các ô được đánh dấu đỏ và thử lại.",
    en: publicErrors.AUTH_INPUT_INVALID,
  },
  AUTH_VERIFICATION_UNAVAILABLE: {
    vi: "Không thể hoàn tất xác minh email với mã hiện tại. Mã có thể không còn hiệu lực hoặc tài khoản đã được kích hoạt trước đó. Hãy kiểm tra lại mã hoặc thử đăng nhập ngay.",
    en: publicErrors.AUTH_VERIFICATION_UNAVAILABLE,
  },
  AUTH_EMAIL_DELIVERY: {
    vi: "Hệ thống chưa thể gửi email xác thực vào lúc này. Dịch vụ gửi thư đang gặp gián đoạn tạm thời. Vui lòng đợi ít phút rồi bấm Gửi lại mã.",
    en: publicErrors.AUTH_EMAIL_DELIVERY,
  },
  AUTH_OAUTH_UNCONFIGURED: {
    vi: "Tính năng đăng nhập bằng Google/GitHub chưa được cấu hình trên môi trường này. Vui lòng đăng nhập bằng Email và mật khẩu đã đăng ký.",
    en: publicErrors.AUTH_OAUTH_UNCONFIGURED,
  },
  AUTH_OAUTH_FAILED: {
    vi: "Đăng nhập qua dịch vụ bên thứ ba thất bại. Nhà cung cấp OAuth từ chối hoặc kết nối xác thực bị gián đoạn. Vui lòng thử lại hoặc đăng nhập bằng Email.",
    en: publicErrors.AUTH_OAUTH_FAILED,
  },
  AUTH_OAUTH_EMAIL_UNVERIFIED: {
    vi: "Tài khoản bên thứ ba chưa xác minh địa chỉ email chính. Hệ thống cần email đã xác thực để liên kết tài khoản MAVIS. Vui lòng xác minh email bên Google/GitHub rồi thử lại.",
    en: publicErrors.AUTH_OAUTH_EMAIL_UNVERIFIED,
  },
  AUTH_OAUTH_CANCELLED: {
    vi: "Bạn đã hủy quá trình đăng nhập qua Google/GitHub. Chưa có phiên đăng nhập nào được tạo. Bạn có thể bấm đăng nhập lại hoặc dùng Email và mật khẩu.",
    en: publicErrors.AUTH_OAUTH_CANCELLED,
  },
  AUTH_NETWORK: {
    vi: "Không thể kết nối tới máy chủ xác thực MAVIS. Đường truyền mạng bị gián đoạn hoặc dịch vụ đang tạm nghỉ. Hãy kiểm tra kết nối Internet và thử lại.",
    en: publicErrors.AUTH_NETWORK,
  },
  AUTH_SERVER: {
    vi: "Máy chủ xác thực gặp sự cố ngoài dự kiến. Yêu cầu đăng nhập hoặc xác minh tạm thời chưa thể xử lý. Vui lòng đợi một lát rồi thử lại.",
    en: publicErrors.AUTH_SERVER,
  },
  AUTH_RATE_LIMIT: {
    vi: "Bạn vừa thực hiện quá nhiều lần thử trong thời gian ngắn. Hệ thống tạm giới hạn để bảo vệ tài khoản khỏi truy cập trái phép. Vui lòng đợi hết thời gian chờ rồi thử lại.",
    en: publicErrors.AUTH_RATE_LIMIT,
  },
  AUTH_RESEND_LIMIT: {
    vi: "Bạn vừa yêu cầu gửi lại mã OTP quá nhanh. Hệ thống tạm hoãn gửi thư mới để tránh lặp email liên tục. Vui lòng đợi hết thời gian đếm ngược rồi bấm gửi lại.",
    en: publicErrors.AUTH_RESEND_LIMIT,
  },
  SUBMISSION_DEADLINE: {
    vi: "Đã quá thời hạn nộp bài cho bài tập này. Hệ thống tự động khóa quyền nộp bài mới sau hạn chót. Vui lòng liên hệ Giảng viên nếu bạn cần gia hạn thời gian.",
    en: publicErrors.SUBMISSION_DEADLINE,
  },
  SUBMISSION_SCOPE: {
    vi: "Dự án bạn chọn không thuộc không gian lớp học của bài tập này. Mỗi bài tập cần nộp bằng dự án nằm đúng trong lớp học tương ứng. Hãy chọn hoặc tạo dự án đúng lớp rồi nộp lại.",
    en: publicErrors.SUBMISSION_SCOPE,
  },
  SUBMISSION_OWNER: {
    vi: "Chỉ chủ sở hữu của dự án mới có quyền nộp bài. Bạn đang chọn một dự án không thuộc quyền sở hữu tài khoản này. Vui lòng chọn dự án của chính bạn để nộp.",
    en: publicErrors.SUBMISSION_OWNER,
  },
  SUBMISSION_PARTIAL: {
    vi: "Phiên bản mô hình kiến trúc hiện mới phân tích được một phần và chưa được xác nhận. Bạn cần hoàn tất hoặc xác nhận bản phân tích này trước khi gửi bài cho Giảng viên.",
    en: publicErrors.SUBMISSION_PARTIAL,
  },
  SUBMISSION_MODEL_MISMATCH: {
    vi: "Phiên bản mô hình kiến trúc bạn chọn không khớp với dự án hiện tại. Vui lòng tải lại trang và chọn đúng phiên bản mô hình của dự án này.",
    en: publicErrors.SUBMISSION_MODEL_MISMATCH,
  },
  SUBMISSION_SNAPSHOT_MISSING: {
    vi: "Phiên bản mô hình hiện tại chưa gắn với bản chụp mã nguồn hợp lệ. Hệ thống cần bản chụp mã nguồn cố định để làm minh chứng nộp bài. Hãy phân tích lại mã nguồn trước khi nộp.",
    en: publicErrors.SUBMISSION_SNAPSHOT_MISSING,
  },
  SUBMISSION_DIAGRAM_MISMATCH: {
    vi: "Bộ sơ đồ kiến trúc được chọn không thuộc về phiên bản mô hình hiện tại. Vui lòng lưu lại sơ đồ mới nhất hoặc chọn đúng sơ đồ khớp với mô hình.",
    en: publicErrors.SUBMISSION_DIAGRAM_MISMATCH,
  },
  SUBMISSION_REQUIRED_DIAGRAM: {
    vi: "Bài nộp còn thiếu loại sơ đồ kiến trúc bắt buộc theo yêu cầu bài Lab. Hãy mở mục Kiến trúc, lưu đầy đủ các loại sơ đồ được yêu cầu rồi nộp lại.",
    en: publicErrors.SUBMISSION_REQUIRED_DIAGRAM,
  },
  SUBMISSION_SNAPSHOT_EXPLANATIONS_REQUIRED: {
    vi: "Bạn chưa nhập đầy đủ phần giải trình cho từng ảnh chụp (Snapshot) bắt buộc. Giảng viên cần đọc nhận xét của bạn bên cạnh mỗi minh chứng. Vui lòng bổ sung giải trình rõ ràng rồi nộp bài.",
    en: publicErrors.SUBMISSION_SNAPSHOT_EXPLANATIONS_REQUIRED,
  },
  SUBMISSION_SNAPSHOT_IDS_INVALID: {
    vi: "Danh sách ảnh chụp (Snapshot) đính kèm không còn khớp với phiên làm việc hiện tại. Hãy tải lại trang để cập nhật các ảnh chụp mới nhất trước khi nộp.",
    en: publicErrors.SUBMISSION_SNAPSHOT_IDS_INVALID,
  },
  SUBMISSION_STUDIO_RECEIPT_REQUIRED: {
    vi: "Chưa chọn biên nhận kết quả hợp lệ từ MAVIS Studio Live cho phiên bản mô hình này. Hãy chạy xong một phiên Studio Live có xác nhận hành động rồi đính kèm vào bài nộp.",
    en: publicErrors.SUBMISSION_STUDIO_RECEIPT_REQUIRED,
  },
  STUDIO_SESSION_REQUIRED: {
    vi: "Bài Lab này yêu cầu hoàn tất một phiên thực hành MAVIS Studio Live hợp lệ trước khi nộp bài. Bạn chưa hoàn thành bước thực hành Docker trực tiếp. Hãy mở Studio Live để thực hành và hoàn tất phiên.",
    en: publicErrors.STUDIO_SESSION_REQUIRED,
  },
  STUDIO_EVIDENCE_REQUIRED: {
    vi: "Phiên Studio Live chưa đủ bằng chứng hành động được xác nhận để nộp bài. Cần có biên nhận hợp lệ và ít nhất một thao tác được xác nhận trong phiên. Hãy thực hiện thao tác và hoàn tất lại phiên Studio.",
    en: publicErrors.STUDIO_EVIDENCE_REQUIRED,
  },
  STUDIO_SNAPSHOT_REQUIRED: {
    vi: "Bài Lab yêu cầu chụp ít nhất một ảnh chụp Studio (Snapshot) kèm ghi chú quan sát trước khi nộp. Vui lòng quay lại Studio Live để chụp và ghi nhận xét.",
    en: publicErrors.STUDIO_SNAPSHOT_REQUIRED,
  },
  SUBMISSION_QUIZ_REQUIRED: {
    vi: "Bạn chưa vượt qua bài kiểm tra Quiz của bài Lab này. Hệ thống yêu cầu hoàn thành bài kiểm tra đạt mức tối thiểu trước khi mở quyền nộp bài. Hãy làm Quiz trước rồi quay lại nộp.",
    en: publicErrors.SUBMISSION_QUIZ_REQUIRED,
  },
  SUBMISSION_LAB_PASSED: {
    vi: "Bài Lab này đã được chấm Đạt hoàn tất. Hệ thống khóa nộp lại để bảo toàn điểm số đã chốt của bạn. Bạn có thể xem lại điểm và nhận xét tại mục Bài nộp của tôi.",
    en: publicErrors.SUBMISSION_LAB_PASSED,
  },
  REVIEW_SNAPSHOT_GRADES_INCOMPLETE: {
    vi: "Bạn chưa nhập đủ điểm cho toàn bộ ảnh chụp (Snapshot) trong bài nộp này. Hệ thống yêu cầu chấm từng Snapshot trước khi chốt điểm công bố. Hãy điền đủ điểm rồi lưu lại.",
    en: publicErrors.REVIEW_SNAPSHOT_GRADES_INCOMPLETE,
  },
  REVIEW_SNAPSHOT_GRADES_INVALID: {
    vi: "Danh sách điểm Snapshot gửi lên không khớp với bài nộp hiện tại hoặc vượt ngoài thang 0–10. Vui lòng tải lại trang chấm bài để đồng bộ dữ liệu mới nhất rồi thử lại.",
    en: publicErrors.REVIEW_SNAPSHOT_GRADES_INVALID,
  },
  REVIEW_FROZEN_SNAPSHOTS_REQUIRED: {
    vi: "Bài nộp này chưa có ảnh chụp Snapshot đóng băng hợp lệ để chấm điểm. Bạn chỉ có thể trả lại bài kèm hướng dẫn để sinh viên bổ sung Snapshot trước khi nộp lại.",
    en: publicErrors.REVIEW_FROZEN_SNAPSHOTS_REQUIRED,
  },
  REVIEW_PASSED_FINAL: {
    vi: "Kết quả bài Lab này đã được chốt Đạt và mở khóa bài học tiếp theo nên không thể chỉnh sửa điểm lại. Hãy tải lại trang để xem điểm số đã công bố.",
    en: publicErrors.REVIEW_PASSED_FINAL,
  },
  REVIEW_SELF_GRADING_FORBIDDEN: {
    vi: "Bạn không thể tự chấm điểm cho bài nộp của chính tài khoản đang đăng nhập. Vui lòng nhờ một Giảng viên khác trong lớp đánh giá.",
    en: publicErrors.REVIEW_SELF_GRADING_FORBIDDEN,
  },
  REVIEW_SCORE_OUT_OF_RANGE: {
    vi: "Điểm số chưa hợp lệ. Điểm từng Snapshot phải nằm trong thang 0–10 (tối đa 2 chữ số thập phân). Vui lòng chỉnh lại các ô được đánh dấu đỏ rồi lưu.",
    en: publicErrors.REVIEW_SCORE_OUT_OF_RANGE,
  },
  REVIEW_VERSION_CONFLICT: {
    vi: "Phiếu chấm này vừa được cập nhật ở một phiên hoặc tab khác. Dữ liệu hiện tại đã cũ để tránh ghi đè. Hãy bấm Tải bản mới nhất trước khi chấm lại.",
    en: publicErrors.REVIEW_VERSION_CONFLICT,
  },
  ESSAY_SCORE_INVALID: {
    vi: "Điểm bài tự luận chưa hợp lệ. Điểm bắt buộc là một số từ 0 đến 100. Vui lòng nhập lại đúng thang điểm trước khi lưu.",
    en: publicErrors.ESSAY_SCORE_INVALID,
  },
  ESSAY_FEEDBACK_REQUIRED: {
    vi: "Bạn chưa nhập nhận xét hướng dẫn chỉnh sửa khi trả lại bài tự luận cho sinh viên. Vui lòng ghi rõ nội dung cần bổ sung rồi lưu.",
    en: publicErrors.ESSAY_FEEDBACK_REQUIRED,
  },
  FEEDBACK_NOT_FOUND: {
    vi: "Không tìm thấy nhận xét hoặc thành phần kiến trúc được gắn kèm. Dữ liệu có thể đã bị xóa trước đó. Hãy tải lại trang để cập nhật.",
    en: publicErrors.FEEDBACK_NOT_FOUND,
  },
  FEEDBACK_FORBIDDEN: {
    vi: "Bạn không có quyền chỉnh sửa hoặc xóa nhận xét do Giảng viên khác tạo. Bạn chỉ có thể thao tác trên nhận xét của chính mình.",
    en: publicErrors.FEEDBACK_FORBIDDEN,
  },
  FEEDBACK_INVALID: {
    vi: "Thành phần hoặc liên kết kiến trúc được chọn không thuộc phiên bản mô hình của bài nộp này. Hãy tải lại sơ đồ và gắn đúng nhận xét.",
    en: publicErrors.FEEDBACK_INVALID,
  },
  SUBMISSION_NOT_FOUND: {
    vi: "Không tìm thấy bài nộp được yêu cầu. Bài nộp có thể chưa tồn tại hoặc không thuộc lớp học hiện tại. Vui lòng quay lại danh sách bài nộp.",
    en: publicErrors.SUBMISSION_NOT_FOUND,
  },
  SUBMISSION_EVALUATION_MISMATCH: {
    vi: "Kết quả kiểm tra quy tắc kiến trúc không thuộc về phiên bản mô hình đã chọn. Hãy chạy đánh giá lại trên mô hình hiện tại rồi nộp bài.",
    en: publicErrors.SUBMISSION_EVALUATION_MISMATCH,
  },
  SUBMISSION_RUNTIME_MISMATCH: {
    vi: "Phiên thực nghiệm Runtime Trace đính kèm không khớp với dự án và bản chụp mã nguồn hiện tại. Hãy chọn đúng phiên thực nghiệm của lần chụp mã nguồn này.",
    en: publicErrors.SUBMISSION_RUNTIME_MISMATCH,
  },
  SUBMISSION_RUNTIME_REQUIRED: {
    vi: "Bài tập này bắt buộc đính kèm một phiên thực nghiệm Runtime Trace đã hoàn tất Đạt trên đúng bản chụp mã nguồn hiện tại. Hãy chạy xong bước thực nghiệm trước khi nộp bài.",
    en: publicErrors.SUBMISSION_RUNTIME_REQUIRED,
  },
  PROFILE_CURRENT_PASSWORD: {
    vi: "Mật khẩu hiện tại bạn nhập chưa chính xác. Vì lý do bảo mật, hệ thống chưa thể cập nhật mật khẩu mới. Vui lòng nhập lại đúng mật khẩu đang sử dụng.",
    en: publicErrors.PROFILE_CURRENT_PASSWORD,
  },
  PROFILE_PASSWORD_SAME_AS_CURRENT: {
    vi: "Mật khẩu mới không được trùng với mật khẩu hiện tại. Hãy chọn một mật khẩu khác để tăng tính bảo mật.",
    en: publicErrors.PROFILE_PASSWORD_SAME_AS_CURRENT,
  },
  PROFILE_AVATAR_URL_INVALID: {
    vi: "Đường dẫn ảnh đại diện không hợp lệ. Chỉ chấp nhận liên kết http(s) công khai hoặc ảnh tải lên trực tiếp qua MAVIS.",
    en: publicErrors.PROFILE_AVATAR_URL_INVALID,
  },
  AVATAR_TOO_LARGE: {
    vi: "Ảnh đại diện vượt quá giới hạn tối đa 2 MB. Vui lòng chọn ảnh có dung lượng nhỏ hơn hoặc nén lại trước khi tải lên.",
    en: publicErrors.AVATAR_TOO_LARGE,
  },
  AVATAR_UNSUPPORTED_FORMAT: {
    vi: "Định dạng ảnh đại diện chưa được hỗ trợ. Hệ thống chỉ nhận tệp ảnh PNG, JPEG hoặc WebP hợp lệ.",
    en: publicErrors.AVATAR_UNSUPPORTED_FORMAT,
  },
  AVATAR_EMPTY_OR_CORRUPT: {
    vi: "Tệp ảnh bạn chọn bị rỗng hoặc không đọc được nội dung ảnh hợp lệ. Vui lòng chọn một tệp ảnh khác.",
    en: publicErrors.AVATAR_EMPTY_OR_CORRUPT,
  },
  SUBMISSION_DIAGRAM: {
    vi: "Chưa có sơ đồ nào được lưu cho đúng phiên bản mô hình này. Vui lòng mở mục Sơ đồ, lưu bản vẽ kiến trúc hiện tại rồi thực hiện nộp bài lại.",
    en: publicErrors.SUBMISSION_DIAGRAM,
  },
  REFERENCE_MODEL: {
    vi: "Bản chụp mã nguồn mẫu chưa có phiên bản mô hình kiến trúc tương ứng. Cần hoàn tất phân tích mã nguồn tham chiếu trước khi thực hiện bước này. Hãy báo Giảng viên hoàn tất phân tích nguồn mẫu.",
    en: publicErrors.REFERENCE_MODEL,
  },
  GITHUB_URL: {
    vi: "Đường dẫn GitHub chưa đúng định dạng hợp lệ (ví dụ: https://github.com/ten-chu-so-huu/ten-repo). Hệ thống không thể phân tích liên kết này. Vui lòng sao chép lại đúng URL gốc của repository.",
    en: publicErrors.GITHUB_URL,
  },
  GITHUB_REPOSITORY: {
    vi: "Không tìm thấy repository công khai trên GitHub tại địa chỉ này. Repository có thể đang đặt chế độ Riêng tư (Private) hoặc sai đường dẫn. Hãy kiểm tra lại URL và bật quyền truy cập công khai (Public).",
    en: publicErrors.GITHUB_REPOSITORY,
  },
  GITHUB_BRANCH: {
    vi: "Nhánh (Branch) bạn chọn không còn tồn tại trên repository này. Nhánh có thể đã bị xóa hoặc đổi tên trên GitHub. Hãy bấm Tải lại danh sách nhánh và chọn nhánh khác.",
    en: publicErrors.GITHUB_BRANCH,
  },
  GITHUB_LIMIT: {
    vi: "GitHub đang tạm giới hạn số lượt tải dữ liệu từ máy chủ MAVIS. Yêu cầu nhập mã nguồn tạm thời bị từ chối. Vui lòng đợi ít phút rồi thử nhập lại.",
    en: publicErrors.GITHUB_LIMIT,
  },
  GITHUB_CONNECTION: {
    vi: "Không thể kết nối tới GitHub vào lúc này do sự cố mạng hoặc gián đoạn từ phía GitHub. Vui lòng đợi vài giây rồi bấm Thử lại.",
    en: publicErrors.GITHUB_CONNECTION,
  },
  GITHUB_EMPTY: {
    vi: "Repository GitHub này hiện đang trống hoặc không chứa mã nguồn Java/C# để phân tích. Vui lòng kiểm tra lại đúng nhánh có mã nguồn rồi thử lại.",
    en: publicErrors.GITHUB_EMPTY,
  },
  GITHUB_COMMIT_MISSING: {
    vi: "Không tìm thấy mã Commit SHA trong repository công khai này. Mã commit có thể không thuộc nhánh đã chọn hoặc đã bị thay đổi lịch sử. Vui lòng kiểm tra lại URL và mã Commit SHA.",
    en: publicErrors.GITHUB_COMMIT_MISSING,
  },
  GITHUB_COMMIT: {
    vi: "Mã Commit SHA chưa đúng định dạng chuẩn (cần đủ 40 ký tự thập lục phân 0–9 và a–f). Vui lòng để trống nếu muốn lấy commit mới nhất hoặc dán đủ 40 ký tự SHA.",
    en: publicErrors.GITHUB_COMMIT,
  },
  GITHUB_REPO_MISMATCH: {
    vi: "Dự án này đã được gắn cố định với một repository GitHub khác trước đó. Mỗi dự án chỉ theo dõi một kho mã nguồn duy nhất. Vui lòng giữ đúng đường dẫn cũ hoặc tạo dự án mới cho kho khác.",
    en: publicErrors.GITHUB_REPO_MISMATCH,
  },
  GITHUB_IMPORT: {
    vi: "Không thể tải về hoặc giải nén mã nguồn từ repository GitHub này. Hãy kiểm tra lại URL công khai, nhánh, mã Commit SHA và đảm bảo kho có tệp nguồn Java/C# hợp lệ.",
    en: publicErrors.GITHUB_IMPORT,
  },
  ZIP_TOO_LARGE: {
    vi: "Tệp ZIP tải lên vượt quá giới hạn tối đa 100 MB của hệ thống. Vui lòng xóa thư mục build (target/, node_modules/, bin/, obj/) rồi nén và tải lên lại.",
    en: publicErrors.ZIP_TOO_LARGE,
  },
  ZIP_INVALID_OR_CORRUPT: {
    vi: "Tệp tải lên không phải định dạng nén .zip hợp lệ hoặc bị hỏng cấu trúc. Hãy nén lại thư mục mã nguồn bằng chuẩn ZIP thông thường rồi tải lên.",
    en: publicErrors.ZIP_INVALID_OR_CORRUPT,
  },
  ZIP_EMPTY_OR_NO_SOURCES: {
    vi: "Kho mã nguồn hoặc tệp ZIP không chứa tệp nguồn hợp lệ nào để phân tích. Vui lòng kiểm tra lại đúng thư mục chứa mã nguồn Java hoặc C# rồi thử lại.",
    en: publicErrors.ZIP_EMPTY_OR_NO_SOURCES,
  },
  ZIP_BOMB_LIMIT: {
    vi: "Tệp ZIP khi giải nén vượt quá giới hạn an toàn về dung lượng hoặc số lượng tệp. Hãy loại bỏ thư mục thư viện nặng rồi nén và tải lên lại.",
    en: publicErrors.ZIP_BOMB_LIMIT,
  },
  ANALYSIS_PARSE_FAILED: {
    vi: "Quá trình đọc cú pháp mã nguồn không thành công do cấu trúc tệp chưa hỗ trợ hoặc mã nguồn bị lỗi. Hãy kiểm tra tính nguyên vẹn của mã nguồn rồi chạy phân tích lại.",
    en: publicErrors.ANALYSIS_PARSE_FAILED,
  },
  ANALYSIS_ALREADY_RUNNING: {
    vi: "Dự án này hiện đang có một tiến trình phân tích chạy ngầm chưa kết thúc. Không thể khởi chạy thêm lượt phân tích song song. Vui lòng đợi lượt hiện tại xong rồi thử lại.",
    en: publicErrors.ANALYSIS_ALREADY_RUNNING,
  },
  ANALYSIS_ARTIFACT_UNAVAILABLE: {
    vi: "Tệp lưu trữ mã nguồn của bản chụp này hiện không còn khả dụng để phân tích. Vui lòng nhập một bản chụp mã nguồn mới rồi chạy phân tích.",
    en: publicErrors.ANALYSIS_ARTIFACT_UNAVAILABLE,
  },
  ANALYSIS_OR_PUBLICATION_FAILED: {
    vi: "Quá trình phân tích kiến trúc hoặc lưu phiên bản mô hình chưa thể hoàn tất. Hãy kiểm tra lại mã nguồn đầu vào và bấm Phân tích lại.",
    en: publicErrors.ANALYSIS_OR_PUBLICATION_FAILED,
  },
  FILE_UPLOAD_FAILED: {
    vi: "Không thể lưu tệp nén tải lên vào hệ thống lưu trữ. Vui lòng kiểm tra lại tệp .zip và thử tải lên lại.",
    en: publicErrors.FILE_UPLOAD_FAILED,
  },
  WORKSPACE_INACTIVE: {
    vi: "Lớp học hiện đang ở trạng thái tạm ngưng hoặc đã lưu trữ. Bạn chỉ có thể xem lại các bài đã hoàn thành, không thể mở bài mới hoặc nộp bài. Vui lòng chờ Giảng viên kích hoạt lại lớp học.",
    en: publicErrors.WORKSPACE_INACTIVE,
  },
  PREREQUISITE_LOCKED: {
    vi: "Bài Lab này đang bị khóa theo lộ trình tuần tự của lớp. Bạn cần hoàn thành và đạt bài Lab trước để mở khóa. Hãy quay về lộ trình khóa học để hoàn thành bài tiên quyết.",
    en: publicErrors.PREREQUISITE_LOCKED,
  },
  RUNTIME_QUIZ_REQUIRED: {
    vi: "Bạn cần vượt qua bài kiểm tra (Quiz) của bài Lab với điểm từ 70% trở lên trước khi mở phòng thực hành MAVIS Studio Live. Hãy quay lại làm Quiz để mở khóa.",
    en: publicErrors.RUNTIME_QUIZ_REQUIRED,
  },
  INLINE_QUIZ_REQUIRED: {
    vi: "Bạn cần hoàn thành bài kiểm tra (Quiz) của chương trước khi mở phòng thực hành MAVIS Studio Live. Hãy mở lại bài Quiz trong chương và đạt tối thiểu 70%.",
    en: publicErrors.INLINE_QUIZ_REQUIRED,
  },
  QUIZ_STALE_VERSION: {
    vi: "Nội dung bài kiểm tra (Quiz) vừa được Giảng viên cập nhật lên phiên bản mới. Bài làm hiện tại không còn khớp bộ câu hỏi mới. Vui lòng bấm Tải lại đề mới để làm lại.",
    en: publicErrors.QUIZ_STALE_VERSION,
  },
  QUIZ_ATTEMPT_CONFLICT: {
    vi: "Lượt nộp bài kiểm tra bị trùng mã phiên với dữ liệu đã ghi nhận trước đó. Hãy kiểm tra lại đáp án của bạn hoặc làm lại lượt mới rồi nộp lại.",
    en: publicErrors.QUIZ_ATTEMPT_CONFLICT,
  },
  QUIZ_REQUIRES_STUDENT: {
    vi: "Chỉ tài khoản Sinh viên mới có thể nộp bài kiểm tra tính điểm. Tài khoản hiện tại đang ở chế độ xem trước. Hãy dùng tài khoản Sinh viên nếu muốn làm bài.",
    en: publicErrors.QUIZ_REQUIRES_STUDENT,
  },
  STUDIO_VALIDATION_REQUIRED: {
    vi: "Bài Lab chưa có phiên chạy thử Studio hợp lệ để xác nhận cấu trúc điều khiển. Cần hoàn tất ít nhất một thao tác Dừng/Bật/Scale trong Studio trước khi đóng băng bài tập.",
    en: publicErrors.STUDIO_VALIDATION_REQUIRED,
  },
  STUDIO_PUBLISH_FIRST: {
    vi: "Bài Lab cần được đưa vào lộ trình lớp học trước khi đóng băng cấu hình Studio Live. Hãy thêm bài Lab vào lớp rồi quay lại đóng băng topology.",
    en: publicErrors.STUDIO_PUBLISH_FIRST,
  },
  STUDIO_EVIDENCE_MISSING: {
    vi: "Phiên chạy thử Studio chưa có thao tác Dừng, Bật hoặc Thay đổi bản sao nào được xác nhận. Hãy thực hiện ít nhất một thao tác thành công trong Studio rồi đóng băng lại.",
    en: publicErrors.STUDIO_EVIDENCE_MISSING,
  },
  STUDIO_TOPOLOGY_MISSING: {
    vi: "Bài Lab chưa được chuẩn bị sơ đồ khối Studio Live từ hồ sơ thực thi. Hãy chạy tự động cấu hình Studio trước khi thực hiện bước này.",
    en: publicErrors.STUDIO_TOPOLOGY_MISSING,
  },
  STUDIO_TOPOLOGY_INVALID: {
    vi: "Khối trong Studio chỉ được gắn với các service ứng dụng đã cấu hình trong hồ sơ chạy Docker. Hãy kiểm tra lại danh sách service hợp lệ rồi cập nhật.",
    en: publicErrors.STUDIO_TOPOLOGY_INVALID,
  },
  RUNTIME_PROFILE_INVALID: {
    vi: "Cấu hình hồ sơ thực thi Docker chưa hợp lệ hoặc chứa giá trị không được phép. Vui lòng mở bước cấu hình Docker, đồng bộ lại rồi lưu.",
    en: publicErrors.RUNTIME_PROFILE_INVALID,
  },
  SANDBOX_IMAGE_MISSING: {
    vi: "Máy chủ thực hành đang thiếu một hoặc nhiều Docker image của bài Lab này nên chưa thể khởi chạy container. Hãy vào Cài đặt Studio và bấm Đồng bộ Docker trước khi chạy.",
    en: publicErrors.SANDBOX_IMAGE_MISSING,
  },
  STUDIO_QUEUE_FULL: {
    vi: "Hàng đợi MAVIS Studio Live hiện đã đầy chỗ do đang có nhiều sinh viên cùng thực hành đồng thời. Phiên của bạn chưa thể khởi chạy ngay lúc này. Vui lòng đợi 1–2 phút rồi thử lại.",
    en: publicErrors.STUDIO_QUEUE_FULL,
  },
  LAB_PUBLISH_CONTENT_REQUIRED: {
    vi: "Bài Lab chưa đủ nội dung tối thiểu để thêm vào lớp học. Cần có mô tả bài Lab, bài giảng lý thuyết đính kèm hoặc nguồn mã nguồn mẫu đã ghim. Hãy bổ sung một trong các mục trên rồi thử lại.",
    en: publicErrors.LAB_PUBLISH_CONTENT_REQUIRED,
  },
  WORKSPACE_CODE_EXISTS: {
    vi: "Mã lớp học này đã được sử dụng cho một lớp khác trong hệ thống. Mỗi lớp học cần có một mã định danh riêng để tránh nhầm lẫn. Vui lòng nhập một mã lớp khác.",
    en: publicErrors.WORKSPACE_CODE_EXISTS,
  },
  WORKSPACE_MEMBER_EXISTS: {
    vi: "Tài khoản này đã là thành viên trong lớp học hiện tại rồi. Không cần thêm lặp lại cùng một người dùng. Vui lòng kiểm tra lại danh sách thành viên bên dưới.",
    en: publicErrors.WORKSPACE_MEMBER_EXISTS,
  },
  WORKSPACE_CREATOR_PROTECTED: {
    vi: "Không thể xóa Giảng viên tạo lớp khỏi danh sách thành viên. Người tạo lớp phải luôn giữ quyền quản trị để lớp không bị mất chủ sở hữu.",
    en: publicErrors.WORKSPACE_CREATOR_PROTECTED,
  },
  WORKSPACE_ARCHIVED: {
    vi: "Lớp học này đã được chuyển sang trạng thái Lưu trữ nên chỉ có thể xem lại dữ liệu, không thể chỉnh sửa hay nộp bài mới. Hãy khôi phục lớp trước nếu cần cập nhật.",
    en: publicErrors.WORKSPACE_ARCHIVED,
  },
  PASSKEY_ALREADY_EXISTS: {
    vi: "Mã tham gia lớp (Passkey) này đã trùng với một lớp học khác. Mỗi lớp cần mã riêng để sinh viên vào đúng lớp của mình. Vui lòng chọn mã Passkey khác.",
    en: publicErrors.PASSKEY_ALREADY_EXISTS,
  },
  PASSKEY_RATE_LIMITED: {
    vi: "Bạn vừa nhập sai mã tham gia lớp quá nhiều lần liên tiếp. Hệ thống tạm khóa tính năng nhập mã trong thời gian ngắn để bảo vệ lớp học. Vui lòng đợi hết thời gian chờ rồi thử lại.",
    en: publicErrors.PASSKEY_RATE_LIMITED,
  },
  INVALID_PASSKEY_FORMAT: {
    vi: "Định dạng mã tham gia lớp (Passkey) chưa hợp lệ. Mã phải gồm 4–32 ký tự chữ cái, chữ số, dấu gạch ngang (-) hoặc gạch dưới (_). Vui lòng kiểm tra và nhập lại.",
    en: publicErrors.INVALID_PASSKEY_FORMAT,
  },
  PASSKEY_NOT_FOUND: {
    vi: "Không tìm thấy lớp học ứng với mã tham gia này. Bạn có thể đã gõ nhầm ký tự hoặc dùng mã cũ. Hãy đối chiếu lại mã tham gia lớp (Passkey) với Giảng viên rồi nhập lại.",
    en: publicErrors.PASSKEY_NOT_FOUND,
  },
  PASSKEY_COURSE_PAUSED: {
    vi: "Lớp học này hiện đang tạm ngưng hoạt động nên chưa mở ghi danh. Vui lòng xem thời gian dự kiến mở lại hoặc liên hệ Giảng viên để biết lịch học.",
    en: publicErrors.PASSKEY_COURSE_PAUSED,
  },
  PASSKEY_COURSE_ARCHIVED: {
    vi: "Lớp học này đã kết thúc và được chuyển sang trạng thái lưu trữ. Lớp không còn tiếp nhận sinh viên mới. Hãy liên hệ Giảng viên nếu bạn cần vào lớp đang mở.",
    en: publicErrors.PASSKEY_COURSE_ARCHIVED,
  },
  PASSKEY_EXPIRED: {
    vi: "Mã tham gia lớp (Passkey) này đã hết thời hạn sử dụng. Để đảm bảo bảo mật, mã cũ không còn hiệu lực. Vui lòng liên hệ Giảng viên để xin mã mới.",
    en: publicErrors.PASSKEY_EXPIRED,
  },
  PASSKEY_REVOKED: {
    vi: "Mã tham gia lớp (Passkey) này đã bị Giảng viên thu hồi. Hệ thống không chấp nhận ghi danh bằng mã đã khóa. Hãy liên hệ Giảng viên để nhận mã mới nhất.",
    en: publicErrors.PASSKEY_REVOKED,
  },
  PASSKEY_MAX_USES_REACHED: {
    vi: "Mã tham gia lớp (Passkey) này đã dùng hết số lượt ghi danh cho phép. Không thể dùng thêm lượt cho sinh viên mới. Vui lòng báo Giảng viên cấp mã khác hoặc tăng giới hạn.",
    en: publicErrors.PASSKEY_MAX_USES_REACHED,
  },
  PASSKEY_STUDENT_ONLY: {
    vi: "Chỉ tài khoản Sinh viên mới có thể ghi danh bằng mã tham gia lớp (Passkey). Tài khoản hiện tại thuộc vai trò khác nên không thể tự ghi danh. Hãy dùng chức năng quản lý lớp hoặc đổi sang tài khoản Sinh viên.",
    en: publicErrors.PASSKEY_STUDENT_ONLY,
  },
  INVALID_OR_EXPIRED_PASSKEY: {
    vi: "Mã tham gia lớp không đúng, đã hết hạn hoặc lớp chưa mở nhận sinh viên. Bạn có thể đã gõ nhầm ký tự hoặc dùng mã cũ. Hãy đối chiếu lại mã với Giảng viên rồi nhập lại.",
    en: publicErrors.INVALID_OR_EXPIRED_PASSKEY,
  },
  COURSE_CAPACITY_REACHED: {
    vi: "Lớp học đã đạt sĩ số sinh viên tối đa theo cấu hình hiện tại. Hệ thống không thể ghi danh thêm thành viên mới. Vui lòng liên hệ Giảng viên để kiểm tra hoặc mở rộng sĩ số lớp.",
    en: publicErrors.COURSE_CAPACITY_REACHED,
  },
  ALREADY_ENROLLED: {
    vi: "Bạn đã là thành viên của lớp học này rồi. Không cần nhập mã tham gia thêm lần nữa. Hãy bấm Vào lớp ngay để tiếp tục học.",
    en: publicErrors.ALREADY_ENROLLED,
  },
  ASSIGNMENT_HAS_SUBMISSIONS: {
    vi: "Không thể xóa bài Lab này vì đã có sinh viên nộp bài. Hệ thống giữ lại để bảo toàn điểm số và minh chứng học tập của lớp. Bạn có thể tạm ẩn hoặc giữ làm tham khảo.",
    en: publicErrors.ASSIGNMENT_HAS_SUBMISSIONS,
  },
  ASSIGNMENT_PUBLISHED_PROTECTED: {
    vi: "Bài Lab này đã xuất bản trong lộ trình khóa học nên không thể xóa trực tiếp. Nếu muốn thay đổi, hãy gỡ khỏi lộ trình bản nháp hoặc chỉnh sửa nội dung cho phép.",
    en: publicErrors.ASSIGNMENT_PUBLISHED_PROTECTED,
  },
  ASSIGNMENT_PINNED_SOURCE: {
    vi: "Bài Lab đã công bố phải giữ nguyên mã nguồn mẫu đã ghim để đảm bảo đề bài thống nhất cho toàn bộ sinh viên trong lớp.",
    en: publicErrors.ASSIGNMENT_PINNED_SOURCE,
  },
  ACCOUNT_EMAIL_EXISTS: {
    vi: "Email này đã được đăng ký tài khoản MAVIS trước đó. Mỗi địa chỉ email chỉ gắn với một tài khoản duy nhất. Vui lòng sử dụng email khác hoặc chuyển sang Đăng nhập.",
    en: publicErrors.ACCOUNT_EMAIL_EXISTS,
  },
  APPROVAL_SUMMARY_REQUIRED: {
    vi: "Chưa có nhận xét tổng kết khi công bố điểm bài nộp. Sinh viên cần đọc phản hồi của Giảng viên về bài làm. Vui lòng nhập nhận xét trước khi bấm Công bố điểm.",
    en: publicErrors.APPROVAL_SUMMARY_REQUIRED,
  },
  REJECTION_REASON_REQUIRED: {
    vi: "Bạn chưa nhập hướng dẫn chỉnh sửa khi yêu cầu sinh viên làm lại bài. Sinh viên cần biết điểm nào còn thiếu hoặc sai để sửa lại cho đúng. Vui lòng nhập lý do rõ ràng rồi gửi.",
    en: publicErrors.REJECTION_REASON_REQUIRED,
  },
  THEORY_ANSWER_REQUIRED: {
    vi: "Bạn chưa nhập phần giải thích lý thuyết hoặc ghi chú cho bài nộp này. Hãy trình bày phân tích kiến trúc của bạn vào ô trả lời trước khi nộp bài.",
    en: publicErrors.THEORY_ANSWER_REQUIRED,
  },
  LAB_SUBMISSION_AWAITING_REVIEW: {
    vi: "Bài nộp trước của bạn đang trong hàng chờ Giảng viên chấm điểm. Không thể gửi đè bài mới trong lúc Giảng viên đang đánh giá. Vui lòng đợi kết quả chấm trước khi thao tác tiếp.",
    en: publicErrors.LAB_SUBMISSION_AWAITING_REVIEW,
  },
  USER_ACTIVE_SESSION_LIMIT: {
    vi: "Bạn đang có một phiên MAVIS Studio Live khác đang hoạt động. Mỗi tài khoản chỉ chạy được một phiên Studio trực tiếp tại cùng một thời điểm. Hãy dừng hoặc kết thúc phiên kia trước khi mở phiên mới.",
    en: publicErrors.USER_ACTIVE_SESSION_LIMIT,
  },
  RUN_COOLDOWN_ACTIVE: {
    vi: "Bạn vừa khởi chạy một phiên Studio Live khác cách đây ít giây. Hệ thống cần thời gian dọn dẹp tài nguyên giữa hai lần chạy liên tiếp. Vui lòng đợi hết thời gian chờ rồi bấm Khởi chạy lại.",
    en: publicErrors.RUN_COOLDOWN_ACTIVE,
  },
  STUDIO_ACTION_NOT_ALLOWED: {
    vi: "Thao tác Docker này không được bật trong cấu hình của bài Lab hiện tại. Bạn chỉ có thể sử dụng các hành động được Giảng viên cho phép ở thanh công cụ.",
    en: publicErrors.STUDIO_ACTION_NOT_ALLOWED,
  },
  STUDIO_ACTION_BUDGET_EXCEEDED: {
    vi: "Bạn đã sử dụng hết số lượt thao tác tối đa của bài tập Studio Live này. Hãy chụp ảnh Snapshot làm minh chứng và bấm Hoàn tất phiên Studio để nộp bài.",
    en: publicErrors.STUDIO_ACTION_BUDGET_EXCEEDED,
  },
  STUDIO_RESOURCE_QUOTA_EXCEEDED: {
    vi: "Tổng tài nguyên bản sao (Pod) trong phiên Studio đã đạt mức trần cho phép. Hãy giảm bớt bản sao (Scale về 1x) của một service khác trước khi tăng thêm.",
    en: publicErrors.STUDIO_RESOURCE_QUOTA_EXCEEDED,
  },
  STUDIO_PREDICTION_REQUIRED: {
    vi: "Bạn chưa khóa dự đoán tác động kiến trúc trước khi điều khiển hệ thống sống. Studio Live yêu cầu đưa ra nhận định ban đầu trước khi tác động lên container. Hãy điền và khóa Dự đoán ở khung bên cạnh.",
    en: publicErrors.STUDIO_PREDICTION_REQUIRED,
  },
  REPLICA_BOUNDS_EXCEEDED: {
    vi: "Số lượng bản sao (Replica) chỉ được phép nằm trong khoảng từ 1 đến 3. Vui lòng chọn giá trị hợp lệ trong phạm vi cho phép.",
    en: publicErrors.REPLICA_BOUNDS_EXCEEDED,
  },
  OBSERVATION_WINDOW_ACTIVE: {
    vi: "Hệ thống đang trong cửa sổ quan sát 4 giây để thu thập đầy đủ chỉ số lan truyền từ thao tác vừa rồi. Vui lòng đợi vài giây rồi bấm Hoàn tất phiên Studio lại.",
    en: publicErrors.OBSERVATION_WINDOW_ACTIVE,
  },
  STUDIO_TARGET_SCOPE_RESTRICTED: {
    vi: "Bài tập này chỉ cho phép bật/tắt sự cố trên các khối dịch vụ mục tiêu đã được chỉ định. Vui lòng chọn đúng dịch vụ nằm trong nhiệm vụ của bài Lab.",
    en: publicErrors.STUDIO_TARGET_SCOPE_RESTRICTED,
  },
  STUDIO_LOAD_FLOOR_RESTRICTED: {
    vi: "Không thể giảm lưu lượng tải (RPS) xuống thấp hơn ngưỡng tối thiểu của bài thực hành này. Hãy giữ tải ở mức yêu cầu để đo đúng độ trễ.",
    en: publicErrors.STUDIO_LOAD_FLOOR_RESTRICTED,
  },
  STUDIO_ACTION_IN_PROGRESS: {
    vi: "Một thao tác Docker khác đang được thực thi trên container. Vui lòng đợi thao tác hiện tại xác nhận xong rồi mới gửi lệnh hoặc chụp Snapshot tiếp.",
    en: publicErrors.STUDIO_ACTION_IN_PROGRESS,
  },
  STUDIO_SNAPSHOT_LIMIT_REACHED: {
    vi: "Bạn đã đạt giới hạn tối đa 8 ảnh chụp Snapshot trong phiên Studio này. Hãy sử dụng các ảnh chụp đã lưu ở khung bên dưới để nộp bài.",
    en: publicErrors.STUDIO_SNAPSHOT_LIMIT_REACHED,
  },
  STUDIO_TELEMETRY_NOT_READY: {
    vi: "Hệ thống chưa nhận được khung dữ liệu telemetry đầu tiên từ container. Hãy đợi vài giây cho chỉ số thời gian thực xuất hiện rồi mới chụp ảnh Snapshot.",
    en: publicErrors.STUDIO_TELEMETRY_NOT_READY,
  },
  STUDIO_SESSION_NOT_RUNNING: {
    vi: "Phiên Studio Live này đã kết thúc, đang đóng gói hoặc không còn ở trạng thái RUNNING. Hãy khởi chạy một phiên Studio mới để tiếp tục thao tác.",
    en: publicErrors.STUDIO_SESSION_NOT_RUNNING,
  },
  DOCKER_DAEMON_UNAVAILABLE: {
    vi: "Không thể kết nối tới dịch vụ Docker trên máy chủ này để quét container tồn đọng (Docker đang tắt hoặc đang dùng Runner từ xa). Hãy kiểm tra trạng thái Runner trước khi thử lại.",
    en: publicErrors.DOCKER_DAEMON_UNAVAILABLE,
  },
  COURSE_MODULE_EMPTY: {
    vi: "Có một chương học chưa chứa bất kỳ bài học nào. Khóa học xuất bản không được phép có chương rỗng. Vui lòng thêm ít nhất một bài lý thuyết, Quiz hoặc Lab vào chương đó.",
    en: publicErrors.COURSE_MODULE_EMPTY,
  },
  COURSE_LAB_SCOPE: {
    vi: "Một mục thực hành đang liên kết tới bài Lab nằm ngoài lớp học này. Tất cả bài Lab trong lộ trình phải thuộc cùng lớp học hiện tại. Vui lòng chọn lại đúng Lab của lớp.",
    en: publicErrors.COURSE_LAB_SCOPE,
  },
  COURSE_THEORY_CONTENT: {
    vi: "Một bài giảng lý thuyết trong lộ trình đang bị bỏ trống nội dung. Sinh viên cần có tài liệu đầy đủ để đọc trước khi làm bài. Hãy mở bài lý thuyết đó để bổ sung nội dung.",
    en: publicErrors.COURSE_THEORY_CONTENT,
  },
  COURSE_QUIZ_EMPTY: {
    vi: "Một bài kiểm tra Quiz trong lộ trình hiện chưa có câu hỏi nào. Cần có tối thiểu một câu hỏi hợp lệ trước khi xuất bản khóa học. Hãy vào soạn câu hỏi cho Quiz đó.",
    en: publicErrors.COURSE_QUIZ_EMPTY,
  },
  COURSE_QUIZ_INVALID: {
    vi: "Có câu hỏi Quiz bị thiếu nội dung, thiếu phương án lựa chọn hoặc chưa chọn đáp án đúng. Vui lòng mở lại trình soạn Quiz để kiểm tra và hoàn thiện.",
    en: publicErrors.COURSE_QUIZ_INVALID,
  },
  COURSE_QUIZ_VERSION: {
    vi: "Một bài Quiz gắn với bài Lab chưa có phiên bản nào được xuất bản. Cần bấm Xuất bản cho bộ câu hỏi Quiz đó trước khi xuất bản cả khóa học.",
    en: publicErrors.COURSE_QUIZ_VERSION,
  },
  COURSE_LAB_LINK: {
    vi: "Một mục thực hành trong lộ trình chưa liên kết tới bài Lab hợp lệ của lớp học. Hãy chọn một bài Lab đã sẵn sàng trong lớp cho mục thực hành này.",
    en: publicErrors.COURSE_LAB_LINK,
  },
  COURSE_RUNTIME_REQUIRED: {
    vi: "Bài Lab thực hành Studio Live bắt buộc phải bật yêu cầu bằng chứng phiên chạy Runtime Trace trước khi xuất bản khóa học. Hãy bật tùy chọn tương ứng trong cấu hình bài Lab.",
    en: publicErrors.COURSE_RUNTIME_REQUIRED,
  },
  COURSE_STUDIO_TOPOLOGY: {
    vi: "Bài tập Studio Live đã được thiết lập nhưng cấu hình Docker runtime chưa sẵn sàng. Hãy vào Bước 5 của trình soạn Lab và chạy Đồng bộ Docker trước khi xuất bản khóa học.",
    en: publicErrors.COURSE_STUDIO_TOPOLOGY,
  },
  COURSE_REFERENCE_INVALID: {
    vi: "Nguồn mã nguồn mẫu hoặc mô hình tham chiếu của bài Lab chưa sẵn sàng để xuất bản. Hãy ghim nguồn hợp lệ và hoàn tất phân tích mô hình trước khi xuất bản.",
    en: publicErrors.COURSE_REFERENCE_INVALID,
  },
  PAYMENT_REQUIRED: {
    vi: "Hạn mức sử dụng AI hoặc tài nguyên hệ thống đã hết. Yêu cầu tạm thời chưa thể thực thi. Vui lòng thử lại sau hoặc liên hệ Quản trị viên.",
    en: publicErrors.PAYMENT_REQUIRED,
  },
  PAYLOAD_TOO_LARGE: {
    vi: "Tệp hoặc dữ liệu tải lên vượt quá giới hạn dung lượng cho phép của máy chủ. Hãy giảm kích thước tệp hoặc chia nhỏ trước khi tải lên lại.",
    en: publicErrors.PAYLOAD_TOO_LARGE,
  },
  UNSUPPORTED_MEDIA_TYPE: {
    vi: "Định dạng tệp hoặc kiểu dữ liệu gửi lên không được hỗ trợ. Vui lòng chuyển sang đúng định dạng tệp được yêu cầu rồi thử lại.",
    en: publicErrors.UNSUPPORTED_MEDIA_TYPE,
  },
  BAD_GATEWAY: {
    vi: "Không nhận được phản hồi hợp lệ từ máy chủ xử lý phía sau. Dịch vụ liên kết có thể đang tạm gián đoạn. Vui lòng đợi vài giây rồi thử lại.",
    en: publicErrors.BAD_GATEWAY,
  },
  SERVICE_UNAVAILABLE: {
    vi: "Dịch vụ đang tạm bảo trì hoặc quá tải cục bộ. Hệ thống chưa thể đáp ứng ngay lúc này. Vui lòng đợi một lát rồi bấm Thử lại.",
    en: publicErrors.SERVICE_UNAVAILABLE,
  },
  GATEWAY_TIMEOUT: {
    vi: "Dịch vụ xử lý phía sau phản hồi quá thời gian chờ. Máy chủ đang xử lý tác vụ lớn hoặc nghẽn kết nối. Vui lòng thử lại sau ít giây.",
    en: publicErrors.GATEWAY_TIMEOUT,
  },
  VALIDATION_ERROR: {
    vi: "Một số trường thông tin bạn nhập chưa đúng yêu cầu hoặc đang bị bỏ trống. Vui lòng kiểm tra các ô được đánh dấu đỏ và sửa lại.",
    en: publicErrors.VALIDATION_ERROR,
  },
  AUTH_UNAUTHORIZED: {
    vi: "Phiên đăng nhập đã hết hạn hoặc bạn chưa đăng nhập. Vì lý do bảo mật, hệ thống cần xác thực lại. Vui lòng đăng nhập lại để tiếp tục tại trang hiện tại.",
    en: publicErrors.AUTH_UNAUTHORIZED,
  },
  AUTH_EMAIL_ALREADY_EXISTS: {
    vi: "Email này đã được đăng ký tài khoản MAVIS. Mỗi email chỉ dùng cho một tài khoản duy nhất. Hãy chuyển sang Đăng nhập hoặc chọn Quên mật khẩu nếu bạn không nhớ mật khẩu.",
    en: publicErrors.AUTH_EMAIL_ALREADY_EXISTS,
  },
  AUTH_OTP_INCOMPLETE: {
    vi: "Mã xác minh chưa đủ 6 chữ số. Mã OTP gồm đúng 6 chữ số được gửi trong email của bạn. Vui lòng kiểm tra email và nhập đủ 6 số.",
    en: publicErrors.AUTH_OTP_INCOMPLETE,
  },
  AUTH_OAUTH_PROVIDER_UNAVAILABLE: {
    vi: "Không thể kết nối với dịch vụ đăng nhập Google/GitHub lúc này do gián đoạn tạm thời từ nhà cung cấp. Vui lòng thử lại sau ít giây hoặc đăng nhập bằng Email và mật khẩu.",
    en: publicErrors.AUTH_OAUTH_PROVIDER_UNAVAILABLE,
  },
  ACCESS_DENIED: {
    vi: "Bạn không có quyền truy cập mục này hoặc thực hiện thao tác vừa chọn. Vai trò tài khoản hiện tại bị giới hạn với chức năng này. Hãy quay về trang làm việc của bạn.",
    en: publicErrors.ACCESS_DENIED,
  },
  NOTIFICATION_INVALID_REQUEST: {
    vi: "Yêu cầu tải hoặc lọc thông báo chưa hợp lệ. Tham số trang hoặc bộ lọc không đúng định dạng. Vui lòng tải lại trang thông báo.",
    en: publicErrors.NOTIFICATION_INVALID_REQUEST,
  },
  NOTIFICATION_NOT_FOUND: {
    vi: "Thông báo bạn chọn không còn tồn tại hoặc đã được dọn dẹp khỏi hệ thống. Hãy tải lại danh sách thông báo để cập nhật.",
    en: publicErrors.NOTIFICATION_NOT_FOUND,
  },
  NOTIFICATION_STORAGE_UNAVAILABLE: {
    vi: "Không thể tải hoặc cập nhật trạng thái thông báo lúc này do kết nối dữ liệu tạm gián đoạn. Vui lòng đợi vài giây rồi bấm Thử lại.",
    en: publicErrors.NOTIFICATION_STORAGE_UNAVAILABLE,
  },
  INSUFFICIENT_AI_CREDITS: {
    vi: "Hạn mức lượt dùng AI giải thích hiện đã hết. Bạn vẫn có thể xem các phân tích bằng chứng tĩnh có sẵn trên màn hình, hoặc liên hệ Quản trị viên để cấp thêm hạn mức.",
    en: publicErrors.INSUFFICIENT_AI_CREDITS,
  },
  PROJECT_LIMIT_EXCEEDED: {
    vi: "Bạn đã đạt giới hạn số lượng dự án tối đa cho phép. Không thể tạo thêm dự án mới lúc này. Hãy xóa bớt dự án cũ không còn dùng hoặc liên hệ Quản trị viên.",
    en: publicErrors.PROJECT_LIMIT_EXCEEDED,
  },
  AI_RATE_LIMITED: {
    vi: "Bạn đã gửi quá nhiều câu hỏi cho trợ lý AI trong một phút. Hệ thống tạm giới hạn tần suất để bảo vệ dịch vụ AI. Vui lòng đợi hết thời gian chờ rồi hỏi tiếp.",
    en: publicErrors.AI_RATE_LIMITED,
  },
  AI_PROVIDER_UNAVAILABLE: {
    vi: "Dịch vụ trợ lý AI hiện đang tạm gián đoạn hoặc chưa cấu hình kết nối. Giao diện đang hiển thị phần tóm tắt bằng chứng tĩnh thay thế. Bạn có thể bấm Thử lại sau ít giây.",
    en: publicErrors.AI_PROVIDER_UNAVAILABLE,
  },
  AI_TIMEOUT: {
    vi: "Trợ lý AI phản hồi quá thời gian chờ với ngữ cảnh hiện tại. Hệ thống tạm hiển thị phân tích bằng chứng tĩnh để không làm gián đoạn việc xem của bạn. Hãy bấm Thử lại nếu cần AI diễn giải sâu.",
    en: publicErrors.AI_TIMEOUT,
  },
  AI_UNAUTHENTICATED: {
    vi: "Phiên đăng nhập đã hết hạn nên trợ lý AI tạm thời không thể xác thực người dùng. Vui lòng đăng nhập lại để tiếp tục hỏi AI.",
    en: publicErrors.AI_UNAUTHENTICATED,
  },
  AI_CREDITS_EXHAUSTED: {
    vi: "Hạn mức từ nhà cung cấp AI đã hết. Trợ lý AI tạm thời chưa thể tạo giải thích mới. Vui lòng liên hệ Quản trị viên để kiểm tra gói AI.",
    en: publicErrors.AI_CREDITS_EXHAUSTED,
  },
  IMPACT_WORKER_UNAVAILABLE: {
    vi: "Dịch vụ phân tích tác động (Impact Worker) đang tạm gián đoạn nên chưa thể tính đường lan truyền chính xác từ Worker. Hệ thống đang hiển thị đồ thị tĩnh tham chiếu; hãy bấm Thử lại.",
    en: publicErrors.IMPACT_WORKER_UNAVAILABLE,
  },
  IMPACT_MODEL_INCOMPLETE: {
    vi: "Mô hình kiến trúc hoặc thành phần đích chưa hoàn tất phân tích hoặc thiếu dữ liệu để tính tác động thay đổi. Hãy đợi phân tích hoàn tất hoặc chọn một thành phần dịch vụ hợp lệ.",
    en: publicErrors.IMPACT_MODEL_INCOMPLETE,
  },
  THEORY_ANSWER_INVALID: {
    vi: "Phần bài làm tự luận không được vượt quá 20.000 ký tự và tối đa 5 phần giải trình. Vui lòng rút gọn nội dung rồi nộp lại.",
    en: publicErrors.THEORY_ANSWER_INVALID,
  },
  THEORY_SECTION_INVALID: {
    vi: "Định danh phần bài nộp tự luận bị trùng hoặc không hợp lệ. Vui lòng tải lại trang bài Lab rồi nộp lại.",
    en: publicErrors.THEORY_SECTION_INVALID,
  },
  STEP_1_STATIC_ANALYZED: {
    vi: "Bạn cần hoàn tất phân tích tĩnh mã nguồn tham chiếu ở Bước 1 trước khi nộp bài Lab này.",
    en: publicErrors.STEP_1_STATIC_ANALYZED,
  },
  STUDIO_SNAPSHOT_EVIDENCE_INVALID: {
    vi: "Một hoặc nhiều ảnh chụp Studio đang bị trùng hoặc thiếu ghi chú quan sát. Hãy quay lại Studio để bổ sung ghi chú cho từng ảnh chụp trước khi nộp.",
    en: publicErrors.STUDIO_SNAPSHOT_EVIDENCE_INVALID,
  },
  ESSAY_ALREADY_GRADED: {
    vi: "Bài tự luận này đã được Giảng viên chấm điểm hoàn tất nên không thể chỉnh sửa lại. Bạn có thể xem điểm và nhận xét bên trên.",
    en: publicErrors.ESSAY_ALREADY_GRADED,
  },
  WORKSPACE_USER_NOT_FOUND: {
    vi: "Không tìm thấy tài khoản MAVIS tương ứng với email này. Người dùng cần đăng ký tài khoản trước khi được thêm vào lớp học.",
    en: publicErrors.WORKSPACE_USER_NOT_FOUND,
  },
  WORKSPACE_BATCH_EMAIL_INVALID: {
    vi: "Toàn bộ danh sách email bạn nhập đều chưa đúng định dạng email. Vui lòng kiểm tra lại và nhập mỗi email hợp lệ trên một dòng.",
    en: publicErrors.WORKSPACE_BATCH_EMAIL_INVALID,
  },
  COURSE_PAUSE_REASON_REQUIRED: {
    vi: "Vui lòng nhập lý do tạm ngưng lớp học để sinh viên nắm được thông báo trước khi xác nhận.",
    en: publicErrors.COURSE_PAUSE_REASON_REQUIRED,
  },
  COURSE_RESUME_TIME_FUTURE_REQUIRED: {
    vi: "Thời điểm dự kiến mở lại lớp phải nằm ở tương lai sau thời điểm hiện tại. Vui lòng chọn lại ngày và giờ hợp lệ.",
    en: publicErrors.COURSE_RESUME_TIME_FUTURE_REQUIRED,
  },
  COURSE_ROADMAP_REQUIRED: {
    vi: "Lớp học chưa có cấu trúc khóa học hoàn chỉnh nên chưa thể kích hoạt. Hãy mở mục Soạn khóa học để thêm ít nhất một chương và một bài học.",
    en: publicErrors.COURSE_ROADMAP_REQUIRED,
  },
  COURSE_PUBLISH_CHECKLIST_FAILED: {
    vi: "Khóa học vẫn còn mục chưa đạt điều kiện xuất bản. Vui lòng hoàn thiện từng mục được liệt kê trong danh sách kiểm tra trước khi xuất bản lại.",
    en: publicErrors.COURSE_PUBLISH_CHECKLIST_FAILED,
  },
  COURSE_ALREADY_PUBLISHED: {
    vi: "Nội dung khóa học này giống hệt phiên bản đã xuất bản gần nhất nên chưa cần tạo bản mới. Hãy chỉnh sửa nội dung trước khi xuất bản.",
    en: publicErrors.COURSE_ALREADY_PUBLISHED,
  },
  COURSE_ACTIVE_READ_ONLY: {
    vi: "Nội dung khóa học đang ở trạng thái đã xuất bản nên không thể sửa trực tiếp. Hãy tạo bản nháp mới hoặc tạm ngưng lớp học trước khi chỉnh sửa.",
    en: publicErrors.COURSE_ACTIVE_READ_ONLY,
  },
  COURSE_ESSAY_INVALID: {
    vi: "Một bài tự luận (Essay) trong lộ trình đang thiếu đề bài hoặc thiếu bảng tiêu chí chấm (Rubric). Hãy mở mục Essay để bổ sung đầy đủ.",
    en: publicErrors.COURSE_ESSAY_INVALID,
  },
  COURSE_ITEM_CONTENT_INVALID: {
    vi: "Một nội dung học tập trong lộ trình có dữ liệu cấu hình chưa hợp lệ. Hãy mở lại mục đó và lưu lại trước khi xuất bản.",
    en: publicErrors.COURSE_ITEM_CONTENT_INVALID,
  },
  QUIZ_INVALID: {
    vi: "Bộ câu hỏi Quiz chưa đầy đủ hoặc có câu bị thiếu nội dung, thiếu phương án hoặc chưa chọn đáp án đúng. Vui lòng kiểm tra các ô đánh dấu đỏ.",
    en: publicErrors.QUIZ_INVALID,
  },
  EMPTY_FILE: {
    vi: "Tệp tải lên đang bị trống. Vui lòng chọn một tệp có nội dung hợp lệ để nhập.",
    en: publicErrors.EMPTY_FILE,
  },
  FILE_TOO_LARGE: {
    vi: "Tệp lý thuyết vượt quá giới hạn dung lượng 20 MB cho phép. Hãy chia nhỏ chương hoặc nén tệp trước khi nhập lại.",
    en: publicErrors.FILE_TOO_LARGE,
  },
  UNSUPPORTED_FILE_TYPE: {
    vi: "Định dạng tệp chưa được hỗ trợ. Hệ thống chỉ nhận tệp PDF, DOCX, PPTX, Markdown (.md) hoặc văn bản (.txt).",
    en: publicErrors.UNSUPPORTED_FILE_TYPE,
  },
  FILE_READ_FAILED: {
    vi: "Không thể đọc dữ liệu từ tệp bạn vừa chọn. Tệp có thể bị lỗi hoặc đang bị khóa bởi ứng dụng khác; hãy kiểm tra và thử lại.",
    en: publicErrors.FILE_READ_FAILED,
  },
  PDF_EMPTY: {
    vi: "Tệp PDF bạn chọn không có trang nội dung nào để trích xuất. Vui lòng kiểm tra lại tệp nguồn.",
    en: publicErrors.PDF_EMPTY,
  },
  PDF_NO_TEXT_LAYER: {
    vi: "Tệp PDF này chỉ chứa hình ảnh scan và không có lớp văn bản để trích xuất. Hãy dùng PDF có thể bôi đen chữ hoặc chuyển sang .docx / .md.",
    en: publicErrors.PDF_NO_TEXT_LAYER,
  },
  INVALID_PDF: {
    vi: "Không thể giải mã tệp PDF vừa tải lên do tệp bị hỏng hoặc có mật khẩu bảo vệ. Hãy bỏ mật khẩu hoặc xuất lại file PDF chuẩn.",
    en: publicErrors.INVALID_PDF,
  },
  INVALID_DOCX: {
    vi: "Tệp Word (.docx) không hợp lệ hoặc bị hỏng cấu trúc. Hãy lưu lại tệp từ Word dưới dạng .docx chuẩn rồi nhập lại.",
    en: publicErrors.INVALID_DOCX,
  },
  INVALID_URL: {
    vi: "Đường dẫn URL chưa đúng định dạng http:// hoặc https://. Vui lòng dán lại đường dẫn web đầy đủ.",
    en: publicErrors.INVALID_URL,
  },
  INVALID_URL_SCHEME: {
    vi: "Hệ thống chỉ cho phép nhập đường dẫn bắt đầu bằng http:// hoặc https://. Các giao thức khác không được hỗ trợ.",
    en: publicErrors.INVALID_URL_SCHEME,
  },
  BLOCKED_HOST: {
    vi: "Đường dẫn này trỏ tới địa chỉ nội bộ hoặc máy chủ riêng nên bị chặn vì lý do bảo mật. Hãy sử dụng liên kết trang web công khai.",
    en: publicErrors.BLOCKED_HOST,
  },
  URL_UNREACHABLE: {
    vi: "Không thể kết nối hoặc phân giải tên miền của đường dẫn URL này. Hãy kiểm tra lại đường dẫn hoặc thử lại sau.",
    en: publicErrors.URL_UNREACHABLE,
  },
  TOO_MANY_REDIRECTS: {
    vi: "Đường dẫn URL chuyển hướng quá nhiều lần nên không thể đọc nội dung. Hãy dán liên kết đích cuối cùng của tài liệu.",
    en: publicErrors.TOO_MANY_REDIRECTS,
  },
  URL_FETCH_FAILED: {
    vi: "Không tải được nội dung từ đường dẫn URL do trang đích từ chối truy cập hoặc gặp lỗi máy chủ. Hãy tải file về máy rồi nhập trực tiếp.",
    en: publicErrors.URL_FETCH_FAILED,
  },
  URL_CONTENT_EMPTY: {
    vi: "Không trích xuất được nội dung văn bản từ đường dẫn này (trang có thể yêu cầu đăng nhập hoặc render bằng JavaScript). Hãy copy nội dung hoặc dùng file PDF/MD.",
    en: publicErrors.URL_CONTENT_EMPTY,
  },
  THEORY_ASSET_INVALID: {
    vi: "Tiêu đề, nội dung hoặc thuộc tính của bài lý thuyết chưa hợp lệ hoặc vượt quá giới hạn ký tự. Vui lòng kiểm tra lại trước khi lưu.",
    en: publicErrors.THEORY_ASSET_INVALID,
  },
  THEORY_STYLE_INVALID: {
    vi: "Phong cách hiển thị lý thuyết đã chọn không hợp lệ. Hãy chọn lại một kiểu định dạng được hỗ trợ.",
    en: publicErrors.THEORY_STYLE_INVALID,
  },
  LAB_BUNDLE_INVALID: {
    vi: "Tệp JSON bạn chọn không đúng chuẩn gói bài Lab của MAVIS hoặc phiên bản không tương thích. Hãy kiểm tra lại tệp đã xuất.",
    en: publicErrors.LAB_BUNDLE_INVALID,
  },
  LAB_IMPORT_INVALID_JSON: {
    vi: "Tệp tải lên không đúng định dạng JSON hợp lệ. Hãy chọn đúng tệp cấu hình Lab định dạng .json.",
    en: publicErrors.LAB_IMPORT_INVALID_JSON,
  },
  LAB_IMPORT_TOO_LARGE: {
    vi: "Tệp cấu hình Lab vượt quá dung lượng tối đa 5 MB. Vui lòng rút gọn nội dung trong gói hoặc tách bớt bài lý thuyết.",
    en: publicErrors.LAB_IMPORT_TOO_LARGE,
  },
  LAB_PREREQUISITE_CYCLE: {
    vi: "Thiết lập điều kiện tiên quyết này tạo ra vòng lặp phụ thuộc giữa các bài Lab. Hãy bỏ chọn một liên kết để đảm bảo thứ tự học hợp lý.",
    en: publicErrors.LAB_PREREQUISITE_CYCLE,
  },
  LAB_PREREQUISITE_INVALID: {
    vi: "Điều kiện tiên quyết phải là các bài Lab đã được xuất bản trong cùng lớp học này.",
    en: publicErrors.LAB_PREREQUISITE_INVALID,
  },
  ANNOUNCEMENT_NOT_FOUND: {
    vi: "Thông báo hệ thống bạn chọn không còn tồn tại hoặc đã bị xóa trước đó. Vui lòng làm mới danh sách để cập nhật.",
    en: publicErrors.ANNOUNCEMENT_NOT_FOUND,
  },
  ANNOUNCEMENT_SCHEDULE_INVALID: {
    vi: "Thời điểm hẹn công bố thông báo phải nằm ở tương lai. Hãy chọn lại ngày giờ hợp lệ hoặc để trống nếu muốn công bố ngay.",
    en: publicErrors.ANNOUNCEMENT_SCHEDULE_INVALID,
  },
  ANNOUNCEMENT_EXPIRE_BEFORE_PUBLISH: {
    vi: "Thời điểm hết hạn thông báo phải diễn ra sau thời điểm công bố. Vui lòng chỉnh lại ngày hết hạn rồi lưu lại.",
    en: publicErrors.ANNOUNCEMENT_EXPIRE_BEFORE_PUBLISH,
  },
  ANNOUNCEMENT_WORKSPACE_REQUIRED: {
    vi: "Khi chọn gửi thông báo theo lớp học, bạn cần chọn ít nhất một lớp học nhận thông báo.",
    en: publicErrors.ANNOUNCEMENT_WORKSPACE_REQUIRED,
  },
  ANNOUNCEMENT_WORKSPACE_NOT_FOUND: {
    vi: "Một hoặc nhiều lớp học đã chọn không còn tồn tại trên hệ thống. Vui lòng tải lại danh sách và chọn lại.",
    en: publicErrors.ANNOUNCEMENT_WORKSPACE_NOT_FOUND,
  },
  ANNOUNCEMENT_STATUS_INVALID: {
    vi: "Trạng thái thông báo không hợp lệ. Vui lòng chọn một bộ lọc trạng thái được hỗ trợ.",
    en: publicErrors.ANNOUNCEMENT_STATUS_INVALID,
  },
  ANNOUNCEMENT_FIELD_INVALID: {
    vi: "Giá trị mức ưu tiên, đối tượng hoặc trạng thái thông báo chưa hợp lệ. Hãy kiểm tra lại các trường thông tin.",
    en: publicErrors.ANNOUNCEMENT_FIELD_INVALID,
  },
  ADMIN_SELF_LOCK_FORBIDDEN: {
    vi: "Bạn không thể tự khóa tài khoản Quản trị viên đang đăng nhập để tránh mất quyền quản trị hệ thống. Nếu cần thay đổi, hãy nhờ một Quản trị viên khác thực hiện.",
    en: publicErrors.ADMIN_SELF_LOCK_FORBIDDEN,
  },
  ADMIN_SELF_DEMOTE_FORBIDDEN: {
    vi: "Bạn không thể tự hạ vai trò quản trị của chính tài khoản đang đăng nhập. Hãy nhờ một Quản trị viên khác thực hiện thao tác này.",
    en: publicErrors.ADMIN_SELF_DEMOTE_FORBIDDEN,
  },
  ADMIN_INVALID_ROLE: {
    vi: "Vai trò được chọn không hợp lệ. Chỉ hỗ trợ Sinh viên, Giảng viên hoặc Quản trị viên hệ thống.",
    en: publicErrors.ADMIN_INVALID_ROLE,
  },
  ADMIN_INVALID_STATUS: {
    vi: "Trạng thái tài khoản yêu cầu không hợp lệ. Chỉ hỗ trợ Hoạt động, Bị khóa hoặc Chờ kích hoạt.",
    en: publicErrors.ADMIN_INVALID_STATUS,
  },
  ADMIN_USER_NOT_FOUND: {
    vi: "Tài khoản người dùng này không còn tồn tại trên hệ thống. Hãy làm mới danh sách tài khoản.",
    en: publicErrors.ADMIN_USER_NOT_FOUND,
  },
  RUNTIME_PROFILE_NOT_FOUND: {
    vi: "Không tìm thấy hồ sơ thực thi Runtime được chọn. Hãy làm mới trang Cấu hình Studio để tải danh sách mới nhất.",
    en: publicErrors.RUNTIME_PROFILE_NOT_FOUND,
  },
  RUNTIME_PROFILE_BOUNDS_INVALID: {
    vi: "Thông số giới hạn tài nguyên vượt khung an toàn (RAM 64–2048 MiB, CPU 0.01–4 nhân, Timeout 1–300 giây). Vui lòng chỉnh lại các ô đang báo đỏ.",
    en: publicErrors.RUNTIME_PROFILE_BOUNDS_INVALID,
  },
  RUNTIME_PROFILE_CONFLICT: {
    vi: "Hồ sơ thực thi này vừa được cập nhật từ phiên quản trị khác. Hãy bấm Tải lại bản mới nhất trước khi lưu lại thay đổi.",
    en: publicErrors.RUNTIME_PROFILE_CONFLICT,
  },
  INTEGRATION_NOT_FOUND: {
    vi: "Không tìm thấy tích hợp bạn yêu cầu. Vui lòng làm mới trang để tải danh sách tích hợp hiện tại.",
    en: publicErrors.INTEGRATION_NOT_FOUND,
  },
  INTEGRATION_CONFLICT: {
    vi: "Cấu hình tích hợp này vừa thay đổi ở phiên khác. Vui lòng tải lại trạng thái mới nhất rồi bật/tắt lại.",
    en: publicErrors.INTEGRATION_CONFLICT,
  },
};

export const PUBLIC_ERROR_VI_DICTIONARY: Record<string, string> = {
  ...Object.fromEntries(
    (Object.keys(publicErrors) as PublicErrorCode[]).map((code) => [
      publicErrors[code],
      ERROR_CODE_MESSAGES[code].vi,
    ]),
  ),
  "Invalid or expired passkey. Check with your lecturer and try again.":
    ERROR_CODE_MESSAGES.INVALID_OR_EXPIRED_PASSKEY.vi,
  "The request is invalid. Review your selections and try again.": ERROR_KIND_MESSAGES.invalid.vi,
  "Your session has expired or sign-in is required.": ERROR_KIND_MESSAGES.unauthorized.vi,
  "AI or system usage quota has been exhausted. Wait or contact an administrator.":
    ERROR_KIND_MESSAGES.quota.vi,
  "You do not have permission to perform this action.": ERROR_KIND_MESSAGES.forbidden.vi,
  "This resource is no longer available. Refresh your selection.": ERROR_KIND_MESSAGES["not-found"].vi,
  "This version has changed. Reload the latest version before saving again.":
    ERROR_KIND_MESSAGES.conflict.vi,
  "The uploaded file exceeds the allowed size limit.": ERROR_KIND_MESSAGES["payload-too-large"].vi,
  "This file format or request content type is not supported.":
    ERROR_KIND_MESSAGES["unsupported-media"].vi,
  "Some values could not be accepted. Review the form and try again.": ERROR_KIND_MESSAGES.validation.vi,
  "Too many requests. Wait a moment before retrying.": ERROR_KIND_MESSAGES["rate-limit"].vi,
  "The service could not complete this request. Please retry.": ERROR_KIND_MESSAGES.server.vi,
  "The backend service returned an invalid response. Please retry.":
    ERROR_KIND_MESSAGES["bad-gateway"].vi,
  "The service is temporarily unavailable. Please wait and retry.":
    ERROR_KIND_MESSAGES["service-unavailable"].vi,
  "The service could not be reached. Check your connection and retry.":
    ERROR_KIND_MESSAGES.network.vi,
  "The request was cancelled. You can try again.": ERROR_KIND_MESSAGES.cancelled.vi,
  "The service took too long to respond. Please retry.": ERROR_KIND_MESSAGES.timeout.vi,
  "The service returned data this interface cannot read. Contact your administrator.":
    ERROR_KIND_MESSAGES.contract.vi,
  "This backend operation is not configured. Ask your administrator to complete API integration.":
    ERROR_KIND_MESSAGES.unconfigured.vi,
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
      lang === "vi"
        ? ` (Vui lòng đợi ${normalized.retryAfter} giây.)`
        : ` (Wait ${normalized.retryAfter}s.)`;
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
    const waitNote =
      lang === "vi" ? ` (Vui lòng đợi ${secs} giây.)` : ` (Wait ${secs}s.)`;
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
      lang === "vi" ? ` (Dịch vụ cho phép: ${list}.)` : ` (Allowed service(s): ${list}.)`;
    return `${base}${targetNote}`;
  }
  if (
    normalized.code === "STUDIO_LOAD_FLOOR_RESTRICTED" &&
    typeof normalized.details?.["minLoadRps"] === "number"
  ) {
    const floor = normalized.details["minLoadRps"];
    const floorNote =
      lang === "vi" ? ` (Ngưỡng tối thiểu: ${floor} RPS.)` : ` (Minimum load: ${floor} RPS.)`;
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

export function localizeFieldErrors(
  fieldErrors: Record<string, string> | undefined,
  locale?: ErrorLocale,
): Record<string, string> | undefined {
  if (!fieldErrors) return undefined;
  const lang = locale ?? getStoredLocale();
  const result: Record<string, string> = {};
  for (const [field, message] of Object.entries(fieldErrors)) {
    if (typeof message !== "string" || !message.trim()) continue;
    const translated = lang === "vi" ? PUBLIC_ERROR_VI_DICTIONARY[message] : undefined;
    result[field] = translated ?? message;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}
