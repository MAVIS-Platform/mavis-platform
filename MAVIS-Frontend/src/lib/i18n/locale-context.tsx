"use client";

import React, { createContext, startTransition, useContext, useEffect, useMemo, useState } from "react";
import { PUBLIC_ERROR_VI_DICTIONARY } from "@/lib/errors/error-messages";

export type Locale = "en" | "vi";

interface LocaleContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  t: (enText: string, viText?: string) => string;
  tr: (text: string) => string;
}

const STORAGE_KEY = "mavis.locale";
const LOCALE_COOKIE_NAME = "mavis_locale";

function writeLocaleCookie(next: Locale) {
  if (typeof document === "undefined") return;
  try {
    document.cookie = `${LOCALE_COOKIE_NAME}=${next}; path=/; max-age=31536000; samesite=lax`;
  } catch {
    // ignore cookie write errors
  }
}

export const EXACT_VI_DICTIONARY: Record<string, string> = {
  "The Lab source failed Runner validation. Ask your lecturer to check the Studio configuration.":
    "Mã nguồn Lab chưa đạt kiểm tra Runner. Hãy báo Giảng viên kiểm tra lại cấu hình Studio.",
  "The Lab source has unresolved Runner requirements.":
    "Mã nguồn Lab còn thiếu điều kiện chạy trên Runner.",
  "The Lab source Compose was rejected.":
    "Tệp Docker Compose của Lab chưa hợp lệ với cấu hình Runner.",
  "Complete a verified Start, Stop, or Scale action before finishing the Studio session.":
    "Hãy thực hiện ít nhất một thao tác Start, Stop hoặc Scale được xác nhận trước khi kết thúc phiên Studio.",
  "The Studio Live queue is currently full. Please retry in a few moments as active sessions finish.":
    "Hàng chờ Studio Live đang đầy. Vui lòng thử lại sau ít phút khi các phiên hiện tại kết thúc.",
  "One or more local Docker images are missing on the Runner host. Open Studio Settings -> Sync Docker to rebuild before running.":
    "Runner đang thiếu image Docker cho Lab này. Giảng viên hãy mở Cài đặt Studio -> Đồng bộ Docker để build lại trước khi chạy.",
  "Runtime profile is invalid or exceeds limits. Re-sync Docker configuration and try again.":
    "Hồ sơ Runtime chưa hợp lệ hoặc vượt giới hạn tài nguyên. Hãy đồng bộ lại cấu hình Docker rồi thử lại.",
  "Your Studio Live session must have a verified receipt and at least one confirmed action before submitting.":
    "Phiên Studio Live cần có biên nhận đã xác minh và ít nhất một thao tác được ghi nhận trước khi nộp bài.",
  "Capture at least one Studio Snapshot with your observation note before submitting.":
    "Hãy chụp ít nhất 1 Snapshot kèm ghi chú quan sát trong Studio trước khi nộp bài.",
  "Finish a verified Studio Live session before submitting this Lab.":
    "Hãy hoàn thành một phiên Studio Live được xác nhận trước khi nộp bài Lab này.",
  Stats: "Thống kê",
  "Runtime topology and impact": "Sơ đồ runtime và tác động thay đổi",
  "Static dependencies (dashed)": "Phụ thuộc tĩnh (nét đứt)",
  "Observed runtime (solid)": "Runtime đã quan sát (nét liền)",
  "Compare captured snapshots": "Đối chiếu các minh chứng đã chụp",
  "Choose two different snapshots.": "Chọn hai minh chứng khác nhau.",
  "Studio snapshots attached": "Minh chứng Studio đã đính kèm",
  "Frozen Studio evidence": "Minh chứng Studio đã đóng băng",
  "Loading evidence": "Đang tải minh chứng",
  "Studio snapshot": "Minh chứng Studio",
  "Grading · SpeedGrader": "Chấm bài · Chấm nhanh",
  "Submission Review": "Đánh giá bài nộp",
  "Submissions Queue": "Danh sách chờ chấm",
  "Could not export graph": "Không thể xuất sơ đồ",
  "Worker verified impact paths": "Đường tác động đã được Worker xác minh",
  "Worker impact is unavailable. Static reference paths are shown above.":
    "Worker tác động chưa sẵn sàng. Phía trên là các đường tham chiếu tĩnh.",
  "Download signed receipt": "Tải biên nhận có chữ ký",
  "Rotate left": "Xoay trái",
  "Rotate right": "Xoay phải",
  "Export graph": "Xuất sơ đồ",
  "Export snapshot image": "Xuất ảnh minh chứng",
  "Dashed edges show static dependencies. Solid edges show captured trace interactions.":
    "Nét đứt là phụ thuộc tĩnh. Nét liền là tương tác đã ghi nhận từ trace.",
  "Waiting for observed telemetry from Runner.": "Đang chờ telemetry thực tế từ Runner.",
  "Static upstream impact": "Ảnh hưởng upstream từ phân tích tĩnh",
  "Direct callers": "Bên gọi trực tiếp",
  "Indirect callers": "Bên gọi gián tiếp",
  "Service metrics and logs": "Chỉ số và nhật ký dịch vụ",
  "Observed resilience events": "Sự kiện chịu lỗi đã ghi nhận",
  "No explicit resilience event captured.": "Chưa ghi nhận sự kiện chịu lỗi cụ thể.",
  "Container logs": "Nhật ký container",
  "No logs captured": "Chưa thu được nhật ký",
  "Trace spans": "Các span của trace",
  "Show all traces": "Hiển thị mọi trace",
  "No captured spans yet.": "Chưa thu được span.",
  "Scale replica slider": "Thanh điều chỉnh số replica",
  "Chaos Monkey experiment": "Thực nghiệm Chaos Monkey",
  "Stop the selected running service": "Dừng dịch vụ đang chạy đã chọn",
  "Confirm fault injection": "Xác nhận gây lỗi thực nghiệm",
  "Before/After trace evidence": "Bằng chứng trace trước và sau",
  "Capture evidence snapshot": "Chụp minh chứng thực nghiệm",
  "Explain the observed behavior": "Giải thích hành vi đã quan sát",
  "Download evidence": "Tải minh chứng",
  "Interactive Studio session": "Phiên Studio tương tác",
  "Start Studio session": "Khởi chạy phiên Studio",
  "Cancel Studio session": "Hủy phiên Studio",
  "Request metrics require a replayable GET/HEAD workload.":
    "Số liệu request cần workload GET/HEAD có thể chạy lại.",
  "Finish Studio and save evidence": "Kết thúc Studio và lưu minh chứng",
  "Finishing Studio and cleaning up": "Đang kết thúc Studio và dọn tài nguyên",
  "Waiting for Runner confirmation": "Đang chờ Runner xác nhận",
  "Studio session ready": "Phiên Studio sẵn sàng",
  "MAVIS Studio action": "Thao tác MAVIS Studio",
  "Observe only": "Chỉ quan sát",
  "Stop service": "Dừng dịch vụ",
  "Start service": "Khởi động dịch vụ",
  "Scale replicas": "Điều chỉnh số bản chạy",
  "Target service": "Dịch vụ mục tiêu",
  "Replicas (1–3)": "Số bản chạy (1–3)",
  "Replicas (1–8)": "Số bản chạy (1–8)",
  "Action not confirmed": "Chưa xác nhận được thao tác",
  "Studio Action Palette": "Bảng công cụ kéo thả Studio",
  "Drag an action block onto any service node on the 2D/3D canvas":
    "Kéo khối thao tác thả trực tiếp vào khối dịch vụ trên sơ đồ 2D/3D",
  "Drop onto a service node to execute": "Thả vào khối dịch vụ để thực thi",
  "Scale +1 Replica": "Tăng +1 Replica",
  "Scale ×2 Cluster": "Nhân rộng ×2 Cluster",
  "Scale ×3 Max Load": "Nhân rộng ×3 Tối đa",
  "Stop Container": "Dừng Container",
  "Restart Service": "Khởi động lại Dịch vụ",
  Layered: "Phân tầng",
  Circular: "Vòng tròn",
  Grid: "Lưới",
  "Snap to grid": "Bám lưới tọa độ",
  "Fit view": "Vừa khung hình",
  "Quick node controls": "Điều khiển nhanh trên khối",
  "Drop action here": "Thả công cụ vào đây",
  "Guided Lab Mission Checklist": "Lộ trình nhiệm vụ thực hành Lab",
  "Step 1: Capture baseline snapshot": "Bước 1: Chụp Snapshot Baseline ban đầu",
  "Step 2: Scale replicas (1 → 3) or inject fault": "Bước 2: Nhân rộng (1 → 3) hoặc gây lỗi",
  "Step 3: Capture post-change snapshot & compare":
    "Bước 3: Chụp Snapshot sau thay đổi & đối chiếu",
  "Step 4: Finish Studio & seal HMAC receipt": "Bước 4: Kết thúc Studio & ký biên nhận HMAC",
  "Project Deployment & Scaling Impact Matrix":
    "Bảng thông số Triển khai & Tác động Nhân rộng Dự án",
  "Static Architecture Footprint": "Thông số Kiến trúc Tĩnh (Static AST/C4)",
  "Live Deployment & Scaling Delta": "Thông số Triển khai & Biến thiên Scaling (1..3)",
  "Total running instances": "Tổng số instance đang chạy",
  "Total CPU load": "Tổng tải CPU",
  "Total RAM footprint": "Tổng bộ nhớ RAM",
  "Observed running instances": "Instance đang chạy quan sát được",
  "Average observed CPU / container": "CPU quan sát trung bình / container",
  "Observed RAM footprint": "Mức RAM quan sát được",
  "planned / not observed": "đã cấu hình / chưa quan sát được",
  "Layer / Type": "Tầng / Loại khối",
  "Inbound / Outbound": "Gọi vào / Gọi ra",
  "Replicas (Before → Now)": "Số bản chạy (Trước → Hiện tại)",
  "Per-instance CPU / RAM": "CPU / RAM mỗi instance",
  "Aggregated service RAM": "Tổng RAM dịch vụ",
  "Scaling & Fault Impact": "Tác động khi Scale / Lỗi",
  "503 / CIRCUIT OPEN": "503 / NGẮT MẠCH",
  "Load balanced across": "Cân bằng tải qua",
  instances: "instance",
  "Downstream bottleneck risk": "Cảnh báo nghẽn cổ chai downstream",
  "Single instance baseline": "Baseline 1 instance đơn lẻ",
  "Service stopped (Fault injected)": "Dịch vụ đã dừng (Đang tiêm lỗi)",
  Isometric: "Góc Isometric 3D",
  "Top-down": "Nhìn từ đỉnh",
  Elevation: "Mặt đứng 3D",
  "Tilt up": "Nghiêng lên",
  "Tilt down": "Nghiêng xuống",
  "Ingress / Edge Tier": "Tầng Cổng giao tiếp (Edge/Ingress)",
  "Core Service Tier": "Tầng Dịch vụ Nghiệp vụ (Core Services)",
  "Data & Downstream Tier": "Tầng Dữ liệu & Hạ tầng (Data/Downstream)",
  "Manage your personal information and account security.":
    "Quản lý thông tin cá nhân và bảo mật tài khoản.",
  "Profile summary": "Tóm tắt hồ sơ",
  "Personal Information": "Thông tin cá nhân",
  "Account Security": "Bảo mật tài khoản",
  "Account statistics": "Thống kê tài khoản",
  "Email not available": "Chưa có thông tin email",
  "Full name not available": "Chưa có thông tin họ tên",
  "Full Name is required.": "Vui lòng nhập họ và tên.",
  "Full Name must be 255 characters or fewer.": "Họ và tên không được vượt quá 255 ký tự.",
  "Profile updated successfully.": "Cập nhật hồ sơ thành công.",
  "Password changed successfully.": "Đổi mật khẩu thành công.",
  "Password changes require a real signed-in account. They are unavailable in sample previews.":
    "Chức năng đổi mật khẩu yêu cầu tài khoản đăng nhập thực tế và không khả dụng trong bản xem trước mẫu.",
  "Confirm New Password": "Xác nhận mật khẩu mới",
  "Current Password is required.": "Vui lòng nhập mật khẩu hiện tại.",
  "Current Password must be 100 characters or fewer.":
    "Mật khẩu hiện tại không được vượt quá 100 ký tự.",
  "New Password is required.": "Vui lòng nhập mật khẩu mới.",
  "New Password must be 6–100 characters.": "Mật khẩu mới phải có từ 6 đến 100 ký tự.",
  "Confirm New Password is required.": "Vui lòng xác nhận mật khẩu mới.",
  "Use 6–100 characters.": "Sử dụng từ 6 đến 100 ký tự.",
  "Current password is incorrect. Please try again.":
    "Mật khẩu hiện tại không đúng. Vui lòng thử lại.",
  "Show current password": "Hiện mật khẩu hiện tại",
  "Hide current password": "Ẩn mật khẩu hiện tại",
  "Show new password": "Hiện mật khẩu mới",
  "Hide new password": "Ẩn mật khẩu mới",
  "Show confirm new password": "Hiện mật khẩu xác nhận",
  "Hide confirm new password": "Ẩn mật khẩu xác nhận",
  "Some account statistics could not be loaded.": "Không thể tải một số thống kê tài khoản.",
  "Account ID copied.": "Đã sao chép mã tài khoản.",
  "Unable to copy. Select the Account ID to copy it.":
    "Không thể sao chép. Vui lòng chọn mã tài khoản để sao chép.",
  "Save Changes": "Lưu thay đổi",
  Insights: "Thông tin chuyên sâu",
  "Meaning of this service": "Ý nghĩa của dịch vụ này",
  "Meaning of this relationship": "Ý nghĩa của quan hệ này",
  "Meaning of this component": "Ý nghĩa của thành phần này",
  "Meaning of this data store": "Ý nghĩa của kho dữ liệu này",
  "Meaning of this messaging element": "Ý nghĩa của thành phần truyền tin này",
  "Meaning of this external system": "Ý nghĩa của hệ thống bên ngoài này",
  "Meaning of this element": "Ý nghĩa của phần tử này",
  Communication: "Giao tiếp",
  "Related dependencies": "Các phụ thuộc liên quan",
  "Conversation history": "Lịch sử hội thoại",
  "Evidence overview": "Tổng quan bằng chứng",
  "Connection evidence": "Bằng chứng kết nối",
  "Source snippets": "Đoạn mã nguồn",
  "Studio results (Before vs. After)": "Kết quả MAVIS Studio (Trước & Sau)",
  "Running replicas": "Số bản sao đang chạy",
  "Requests measured": "Số request đã đo",
  "p95 latency (ms)": "Độ trễ p95 (ms)",
  "Request error rate (%)": "Tỷ lệ lỗi request (%)",
  "Captured OTel spans": "Số span OTel thu được",
  Cleanup: "Dọn dẹp sandbox",
  "Selected 2D Service Node": "Nút Service 2D đang chọn",
  "Run new Studio experiment": "Chạy thực nghiệm Studio mới",
  "Each experiment starts a new sandbox run.": "Mỗi thực nghiệm khởi tạo một phiên sandbox mới.",
  "Stopped after experiment (0 replicas)": "Đã dừng sau thực nghiệm (0 replica)",
  "Replicas after experiment: {count}": "Số replica sau thực nghiệm: {count}",
  "No confirmed replica count": "Chưa có số replica được xác nhận",
  Stop: "Dừng",
  Start: "Khởi động",
  Scale: "Mở rộng (Scale)",
  "Insufficient telemetry samples": "Chưa đủ mẫu telemetry",
  "Measured before/after workload comparison captured":
    "Đã thu thập so sánh hiệu năng trước/sau khi chạy tải",
  "Complete the current step below before continuing":
    "Hoàn tất bước hiện tại bên dưới trước khi tiếp tục",
  "Captured Snapshots & Written Theoretical Explanations":
    "Ảnh chụp thực hành & Giải thích lý thuyết bằng văn bản",
  "Required before Guided Lab submission": "Bắt buộc trước khi nộp Guided Lab",
  "Optional snapshot theoretical notes": "Ghi chú giải thích lý thuyết (tùy chọn)",
  "Snapshot 1 · Static C1–C3 Architecture & 3E Reasoning":
    "Snapshot 1 · Kiến trúc tĩnh C1–C3 & Lập luận 3E",
  "Snapshot 2 · MAVIS Studio Runtime Stop/Scale Before-After Analysis":
    "Snapshot 2 · Phân tích Trước/Sau Stop/Scale trên MAVIS Studio",
  "Explain service boundaries, call-site evidence (3E), and dependency direction observed in C1–C3 views…":
    "Giải thích ranh giới dịch vụ, bằng chứng call-site (3E) và hướng phụ thuộc quan sát trong C1–C3…",
  "Explain observed OTel trace propagation and Stop/Start/Scale Before vs. After impact…":
    "Giải thích lan truyền OTel trace quan sát được và tác động Trước vs. Sau của thao tác Stop/Start/Scale…",
  "Enter at least one theoretical explanation or overall submission note before submitting this Guided Lab.":
    "Nhập ít nhất một giải thích lý thuyết hoặc ghi chú nộp bài trước khi nộp Guided Lab này.",
  "Add an explanation for each required Snapshot (up to 5,000 characters each).":
    "Hãy giải trình cho từng Snapshot bắt buộc (tối đa 5.000 ký tự mỗi Snapshot).",
  "The Snapshot selection has changed. Reload the Lab and review its required evidence.":
    "Danh sách Snapshot đã thay đổi. Hãy tải lại Lab và kiểm tra bằng chứng bắt buộc.",
  "Select a verified Studio receipt for the selected model version.":
    "Hãy chọn biên nhận Studio đã xác minh cho đúng phiên bản mô hình.",
  "Pass the current Lab Quiz before submitting.": "Hãy đạt Quiz hiện hành của Lab trước khi nộp.",
  "This Lab is already complete. View your passing submission in My Submissions.":
    "Lab đã hoàn thành. Bạn có thể xem bài đã đạt trong Bài nộp của tôi.",
  "Enter a grade for every frozen Snapshot before publishing.":
    "Hãy nhập điểm cho từng Snapshot đã đóng băng trước khi công bố.",
  "The Snapshot grades do not match this submission. Refresh the review.":
    "Điểm Snapshot không khớp với bài nộp này. Hãy tải lại trang chấm bài.",
  "Return this submission with instructions to resubmit the required Snapshots.":
    "Hãy trả bài kèm hướng dẫn nộp lại các Snapshot bắt buộc.",
  "This Lab result is finalized. Refresh the review to see the published grade.":
    "Kết quả Lab đã được chốt. Hãy tải lại trang để xem điểm đã công bố.",
  "Per-snapshot grading results (> 5.0 / 10 required)":
    "Kết quả chấm từng Snapshot (bắt buộc > 5.0 / 10)",
  "Apply the requested changes in your working project, save the new model/diagram revisions and submit again from the assignment. This submission remains unchanged.":
    "Thực hiện các chỉnh sửa theo yêu cầu trên dự án làm việc, lưu phiên bản mô hình/sơ đồ mới rồi nộp lại từ bài tập. Bản nộp này được giữ nguyên bất biến.",
  "Every required snapshot must score above 5.0 / 10 with a mandatory overall summary to pass and unlock the next Lab; any snapshot <= 5.0 results in NEEDS REVISION.":
    "Mọi Snapshot bắt buộc phải đạt trên 5.0 / 10 kèm nhận xét tổng thể mới đạt ĐẠT và mở khóa Lab tiếp theo; bất kỳ Snapshot nào từ 5.0 trở xuống sẽ là CẦN CHỈNH SỬA.",
  "Per-snapshot grading (0–10)": "Chấm điểm từng Snapshot (thang 0–10)",
  "PASS (> 5.0)": "ĐẠT (> 5.0)",
  "NEEDS REVISION (<= 5.0)": "CẦN SỬA (<= 5.0)",
  "Needs revision": "Cần chỉnh sửa",
  "needs revision": "Cần chỉnh sửa",
  NEEDS_REVISION: "Cần chỉnh sửa",
  "Snapshot comment (optional)": "Nhận xét cho Snapshot (tùy chọn)",
  "Computed overall equivalent": "Điểm tổng quy đổi tự động",
  "Enter a score between 0.0 and 10.0 for every snapshot (above 5.0 to pass).":
    "Nhập điểm từ 0.0 đến 10.0 cho từng Snapshot (trên 5.0 để đạt).",
  "Calculated outcome": "Kết quả dự kiến",
  "At least one snapshot scored <= 5.0 / 10 — publishing or returning this review will set Lab Outcome to NEEDS REVISION.":
    "Ít nhất một Snapshot <= 5.0 / 10 — công bố điểm hoặc trả lại sẽ gán Kết quả Lab là CẦN SỬA LẠI (NEEDS REVISION).",
  "Add an overall review before publishing or returning this snapshot.":
    "Thêm nhận xét tổng thể trước khi công bố điểm hoặc trả lại bản nộp.",
  "Publish this score and summary to the student?": "Công bố điểm và nhận xét này cho sinh viên?",
  "Return this submission with change requests?": "Trả lại bài nộp này kèm yêu cầu chỉnh sửa?",
  "Evidence details": "Chi tiết bằng chứng",
  "Interaction details": "Chi tiết tương tác",
  "Assessment summary": "Tóm tắt đánh giá",
  "Assessment limitations": "Giới hạn đánh giá",
  Findings: "Các phát hiện",
  Finding: "Phát hiện",
  "Email or password is incorrect.": "Email hoặc mật khẩu không đúng.",
  "Resend verification code": "Gửi lại mã xác minh",
  "Please verify your email before signing in.": "Vui lòng xác minh email trước khi đăng nhập.",
  "Your account is locked. Please contact the administrator for assistance.":
    "Tài khoản của bạn đã bị khóa. Vui lòng liên hệ quản trị viên để được hỗ trợ.",
  "The verification code is incorrect. Please try again.":
    "Mã xác minh không đúng. Vui lòng thử lại.",
  "The verification code has expired. Please request a new code.":
    "Mã xác minh đã hết hạn. Vui lòng yêu cầu mã mới.",
  "This verification code has already been used. Please request a new code.":
    "Mã xác minh này đã được sử dụng. Vui lòng yêu cầu mã mới.",
  "The password reset code is invalid. Please check it and try again.":
    "Mã đặt lại mật khẩu không hợp lệ. Vui lòng kiểm tra và thử lại.",
  "The password reset code has expired. Please request a new code.":
    "Mã đặt lại mật khẩu đã hết hạn. Vui lòng yêu cầu mã mới.",
  "This password reset code has already been used. Please request a new code.":
    "Mã đặt lại mật khẩu này đã được sử dụng. Vui lòng yêu cầu mã mới.",
  "Your password does not meet the requirements. Please review the password rules and try again.":
    "Mật khẩu chưa đáp ứng yêu cầu. Vui lòng xem quy tắc mật khẩu và thử lại.",
  "Please check the information entered and try again.":
    "Vui lòng kiểm tra thông tin đã nhập và thử lại.",
  "Email verification could not be completed. Please check your code or sign in if already verified.":
    "Không thể hoàn tất xác minh email. Vui lòng kiểm tra mã hoặc đăng nhập nếu đã xác minh.",
  "We couldn't send the email right now. Please try again later.":
    "Hiện chưa thể gửi email. Vui lòng thử lại sau.",
  "Third-party sign-in is not configured for this workspace.":
    "Đăng nhập bên thứ 3 chưa được cấu hình cho không gian làm việc này.",
  "Third-party sign-in failed. Please try again.":
    "Đăng nhập bên thứ 3 thất bại. Vui lòng thử lại.",
  "Your third-party account must have a verified email address to sign in.":
    "Tài khoản bên thứ 3 cần có địa chỉ email đã xác minh để đăng nhập.",
  "Third-party sign-in was cancelled.": "Đăng nhập bên thứ 3 đã bị hủy.",
  "Unable to connect. Please check your internet connection and try again.":
    "Không thể kết nối. Vui lòng kiểm tra kết nối Internet và thử lại.",
  "Something went wrong. Please try again later.": "Đã xảy ra lỗi. Vui lòng thử lại sau.",
  "Too many requests. Please wait a moment before trying again.":
    "Có quá nhiều yêu cầu. Vui lòng đợi một lát rồi thử lại.",
  "Too many requests. Please wait before requesting another code.":
    "Có quá nhiều yêu cầu. Vui lòng đợi trước khi yêu cầu mã mới.",
  "If this email is registered, you will receive a password reset code.":
    "Nếu email này đã được đăng ký, bạn sẽ nhận được mã đặt lại mật khẩu.",
  "If this email needs verification, you will receive a new code.":
    "Nếu email này cần xác minh, bạn sẽ nhận được mã mới.",
  "Enter the six-digit code from your email.": "Nhập mã gồm 6 chữ số trong email của bạn.",
  "Enter exactly six digits.": "Vui lòng nhập đúng 6 chữ số.",
  "Use at least 6 characters.": "Sử dụng ít nhất 6 ký tự.",
  "Request another code in": "Có thể yêu cầu mã mới sau",
  "Resend password reset code": "Gửi lại mã đặt lại mật khẩu",
  "Returning to sign in…": "Đang chuyển về trang đăng nhập…",
  ").": ").",
  "Announcements": "Thông báo hệ thống",
  "Avatar URL": "URL ảnh đại diện",
  "Preferred language": "Ngôn ngữ ưu tiên",
  "Source & artifact storage": "Lưu trữ mã nguồn & hiện vật",
  "Background Analysis Jobs": "Tác vụ phân tích nền",
  "Timedout": "Quá thời gian chờ",
  "TIMED_OUT": "Quá thời gian chờ",
  "Confirmed": "Đã xác nhận",
  "Degraded": "Suy giảm",
  "Expand sidebar": "Mở rộng thanh bên",
  "Collapse sidebar": "Thu gọn thanh bên",
  "+ Add Step": "+ Thêm bước",
  "+ Explore": "+ Khám phá",
  "- Docker / Infrastructure & Connectivity:": "- Docker / Hạ tầng & Kết nối mạng:",
  ". New revisions must branch from the latest revision (":
    ". Các bản sửa đổi mới phải được tạo từ bản mới nhất (",
  "1 Hop": "1 Hop",
  "1-Click Run Verification": "⚡ Chạy xác thực nhanh (1-Click Run)",
  "1. Source Snapshot & Compose Preflight Check":
    "1. Chọn Bản chụp & Kiểm tra điều kiện Docker Compose (Preflight)",
  "2+ Hops": "2+ Hops",
  "2. Service-to-Model Mapping & Protected Secret References":
    "2. Ánh xạ Container sang Mô hình & Biến môi trường bảo mật",
  "3. Execution Profile & Save Configuration": "3. Cấu hình Môi trường Thực thi & Lưu",
  "3E details": "Chi tiết 3E",
  "3E sections": "Các phần 3E",
  "503 / Conn Refused": "503 / Từ chối kết nối",
  "AI Explanation": "Giải thích AI (3E)",
  "AI Explanations": "Giải thích AI",
  "AI explanation": "Giải thích AI (3E)",
  "AI is responding…": "AI đang trả lời…",
  "About evidence availability": "Về tính khả dụng của bằng chứng",
  "About this evidence": "Thông tin về bằng chứng này",
  "Accept into model": "Chấp nhận vào mô hình",
  "Access Workspaces": "Truy cập không gian làm việc",
  "Access unavailable": "Không thể truy cập",
  "Account & security": "Tài khoản & bảo mật",
  "Account ID:": "ID tài khoản:",
  "Account access": "Truy cập tài khoản",
  "Account status": "Trạng thái tài khoản",
  Accounts: "Danh sách tài khoản",
  "Accounts & Roles": "Tài khoản & Phân quyền",
  Action: "Thao tác",
  Actions: "Thao tác",
  Active: "Đang hoạt động",
  "Active / stopping": "Đang chạy / đang dừng",
  "Active Project": "Dự án đang chọn",
  Activity: "Sơ đồ Hoạt động (Activity)",
  "Activity perspective": "Góc nhìn sơ đồ hoạt động (UML Activity)",
  "Activity type": "Loại hoạt động",
  "Actor not recorded": "Chưa ghi nhận người thao tác",
  Add: "Thêm",
  "Add Connection": "Thêm kết nối",
  "Add Element": "Thêm phần tử",
  "Add Step": "Thêm bước",
  "Add member": "Thêm thành viên",
  "Add students": "Thêm sinh viên",
  "Add students in bulk": "Thêm danh sách sinh viên hàng loạt",
  Admin: "Quản trị hệ thống",
  Administration: "Quản trị hệ thống",
  "Administrative audit trail": "Nhật ký kiểm toán quản trị",
  "All Projects": "Tất cả dự án",
  "All Relationships": "Tất cả mối quan hệ",
  "All Static + Config Edges": "Tất cả kết nối tĩnh & cấu hình",
  "All activity": "Tất cả hoạt động",
  "All layers": "Tất cả các tầng",
  "All packages": "Tất cả Package",
  "All relationships": "Tất cả mối quan hệ",
  "All required diagram types selected": "Đã chọn đủ các loại sơ đồ bắt buộc",
  "All roles": "Tất cả vai trò",
  "All services": "Tất cả Service",
  "All statuses": "Tất cả trạng thái",
  "All types": "Tất cả các loại",
  "Allowed profile ID": "Mã Profile được phép",
  "Ambiguous architectural items": "Các thành phần kiến trúc cần xác nhận",
  "An empty state explains what is missing and gives one useful next step.":
    "Trạng thái trống giải thích những gì còn thiếu và đưa ra bước tiếp theo hữu ích.",
  "An unexpected display error occurred. Try loading the page again.":
    "Đã xảy ra lỗi hiển thị ngoài ý muốn. Vui lòng tải lại trang.",
  Analysis: "Phân tích",
  "Analysis & Runtime": "Phân tích & Chạy thử Runtime",
  "Analysis & models": "Phân tích & mô hình",
  "Analysis History": "Lịch sử phân tích",
  "Analysis Jobs": "Tiến trình phân tích",
  "Analysis and deletion history across your projects · newest activity first":
    "Lịch sử phân tích và xóa dữ liệu · hoạt động mới nhất trước",
  "Analysis completed successfully": "Phân tích hoàn tất thành công",
  "Analysis failed": "Phân tích thất bại",
  "Analysis history": "Lịch sử phân tích",
  "Analysis jobs": "Tiến trình phân tích",
  "Analysis or model publication failed": "Phân tích hoặc xuất bản mô hình thất bại",
  "Analysis progress": "Tiến trình phân tích",
  "Analysis scope": "Phạm vi phân tích tác động",
  "Analysis status": "Trạng thái phân tích",
  "Analyze Snapshot": "Phân tích bản chụp",
  "Analyze Source": "Phân tích mã nguồn",
  "Analyze Source Snapshot": "Phân tích bản chụp mã nguồn",
  "Analyze a snapshot first": "Hãy phân tích một bản chụp trước",
  "Analyze another source or save a new revision to compare versions.":
    "Phân tích một mã nguồn khác hoặc lưu bản sửa đổi mới để so sánh phiên bản.",
  "Analyze impact →": "Phân tích tác động →",
  "Analyze latest snapshot": "Phân tích bản chụp mới nhất",
  "Analyze the same stored source and commit. A successful run creates a new revision; previous revisions are kept.":
    "Phân tích cùng mã nguồn đã lưu và commit. Lần chạy thành công sẽ tạo một phiên bản mới; các phiên bản trước được giữ nguyên.",
  Analyzed: "Đã phân tích",
  "Analyzed revision (Model Version)": "Phiên bản đã phân tích (Model Version)",
  "Analyzing...": "Đang phân tích...",
  "Analyzing…": "Đang phân tích…",
  "Announcement Management": "Quản lý Thông báo",
  "Any saved diagram": "Bất kỳ sơ đồ nào đã lưu",
  Appearance: "Giao diện hiển thị",
  "Appearance preferences": "Tùy chọn giao diện",
  "Application & Data Only (Excludes Compose)":
    "Tầng Ứng dụng & Dữ liệu (Không tính Docker Compose)",
  "Application sidebar": "Thanh bên ứng dụng",
  Apply: "Áp dụng",
  "Approve and queue": "Phê duyệt & xếp hàng",
  "Approve operator session": "Phê duyệt phiên chạy của người vận hành",
  Approved: "Đã phê duyệt",
  "Architectural elements": "Thành phần kiến trúc",
  Architecture: "Kiến trúc",
  "Architecture Atlas": "Bản đồ Kiến trúc",
  "Architecture Diagrams": "Sơ đồ Kiến trúc C4 & UML",
  "Architecture Evaluation": "Đánh giá Kiến trúc",
  "Architecture Graph": "Đồ thị Kiến trúc",
  "Architecture Graph Explorer": "Khám phá Đồ thị Kiến trúc",
  "Architecture Inspector · 3E": "Trình kiểm tra Kiến trúc · 3E",
  "Architecture Model Editor": "Trình chỉnh sửa Mô hình Kiến trúc",
  "Architecture Views": "Góc nhìn Kiến trúc",
  "Architecture diagrams": "Sơ đồ kiến trúc",
  "Architecture documents": "Tài liệu kiến trúc",
  "Architecture evaluation": "Đánh giá kiến trúc",
  "Architecture graph": "Đồ thị kiến trúc",
  "Architecture layer": "Tầng kiến trúc",
  "Back to analysis jobs": "Quay lại tiến trình phân tích",
  "Back to runtime summary": "Quay lại tổng quan Runtime",
  "Evidence records": "Bản ghi bằng chứng",
  "Uncertain relationships": "Quan hệ chưa chắc chắn",
  "Analysis result summary": "Tổng quan kết quả phân tích",
  "No architecture model is available for this job.": "Job này chưa có mô hình kiến trúc.",
  "Architecture revision": "Phiên bản kiến trúc",
  "Architecture revisions": "Phiên bản kiến trúc",
  "Architecture view": "Góc nhìn kiến trúc",
  "Archive workspace": "Lưu trữ lớp học",
  "Ask AI": "Hỏi AI",
  "Ask a follow-up": "Hỏi thêm AI về phần tử này",
  "Ask about this selection": "Đặt câu hỏi trong phạm vi phần tử đang chọn",
  "Assess what is supported": "Đánh giá kiến trúc & Rủi ro",
  "Assigned role": "Vai trò được gán",
  "Assignment GitHub repository URL": "Đường dẫn kho GitHub bài tập",
  "Assignment Submissions": "Bài nộp bài tập",
  "Assignment commit SHA": "Mã commit SHA bài tập",
  "Assignment coursework project in this class workspace":
    "Dự án bài tập trong không gian lớp học này",
  "Assignment instructions": "Hướng dẫn làm bài",
  "Assignment project & source version": "Dự án & phiên bản mã nguồn bài tập",
  "Assignment project ZIP": "File ZIP dự án bài tập",
  "Assignment title": "Tiêu đề bài tập",
  "Assignment to review": "Bài tập cần chấm",
  Assignments: "Bài tập",
  "Assignments & Submit": "Bài tập & Nộp bài",
  "Assumptions & unknowns": "Giả định & Điểm chưa xác minh",
  "At least 6 characters": "Tối thiểu 6 ký tự",
  "Attach reference source": "Đính kèm mã nguồn mẫu",
  Attached: "Đã đính kèm",
  Audit: "Kiểm toán & Nhật ký",
  "Audit Logs": "Nhật ký hệ thống",
  "Audit Records": "Nhật ký hệ thống & Quản trị",
  "Audit Trail": "Nhật ký hệ thống",
  "REMOTE_WORKER mode without MAVIS_RUNNER_SANDBOX_REGISTRY: Dockerfile-built Labs need a shared registry so remote Worker VPSs can pull images.":
    "Chế độ Worker từ xa chưa cấu hình kho chứa image dùng chung: các bài Lab dùng Dockerfile cần một Registry chung để Worker tải image.",
  "Remote worker mode is active without a shared container registry: custom Dockerfile labs require a shared image registry.":
    "Chế độ Worker từ xa chưa cấu hình kho chứa image dùng chung: các bài Lab dùng Dockerfile cần một Registry chung để Worker tải image.",
  "No remote worker poll received yet.":
    "Chưa nhận được tín hiệu hoạt động từ Worker từ xa.",
  "Author & Analyze Projects": "Tạo & phân tích dự án",
  "Auto-confirm high confidence": "Tự động xác nhận mục có độ tin cậy cao",
  "Auto-detected scenario": "Kịch bản tự động nhận diện",
  Available: "Khả dụng",
  "Available runtime evidence": "Bằng chứng Runtime hiện có",
  "Awaiting lecturer review. Inline feedback may be available below.":
    "Đang chờ giảng viên chấm bài. Nhận xét chi tiết sẽ hiển thị bên dưới.",
  "Awaiting review": "Đang chờ đánh giá",
  Back: "Quay lại",
  "Back to Diagram View": "Quay lại xem sơ đồ",
  "Back to sign in": "Quay lại trang đăng nhập",
  "Backend JVM memory": "Bộ nhớ JVM Backend",
  "Backend uptime": "Thời gian hoạt động Backend",
  "Balanced sandbox": "Cấu hình Sandbox cân bằng",
  "Basis for this suggestion (document reference or your own assertion)":
    "Cơ sở cho đề xuất này (tham chiếu tài liệu hoặc khẳng định của bạn)",
  Blueprint: "Bản vẽ kỹ thuật",
  "Both directions": "Cả hai chiều",
  Branch: "Nhánh",
  "Branch / Commit": "Nhánh / Commit",
  "Branch / commit": "Nhánh / Commit",
  Breadcrumb: "Thanh điều hướng phân cấp (Breadcrumb)",
  "Bulk import members": "Nhập danh sách sinh viên hàng loạt",
  By: "Bởi",
  "C4 & UML Diagrams": "Sơ đồ C4 & UML",
  "C4 Component View": "Sơ đồ Component C4",
  "C4 Container View": "Sơ đồ Container C4",
  "C4 System Context": "Sơ đồ Ngữ cảnh Hệ thống C4",
  "CPU cores": "Số nhân CPU",
  Cached: "Đã lưu cache",
  Cancel: "Hủy",
  "Cancel edit": "Hủy chỉnh sửa",
  Cancelled: "Đã hủy",
  Cancelling: "Đang hủy",
  "Change Impact": "Phân tích tác động",
  "Change Impact Analysis": "Phân tích Tác động Thay đổi & Sự cố",
  "Change Password": "Đổi mật khẩu",
  "Change impact": "Tác động thay đổi",
  "Change integration configuration?": "Thay đổi cấu hình tích hợp?",
  Channel: "Kênh liên lạc",
  "Check runtime eligibility (Compose Preflight)":
    "Kiểm tra tính tương thích Docker Compose (Preflight)",
  "Check sidebar collapse, narrow layouts, keyboard focus, and evidence labels.":
    "Kiểm tra thu gọn thanh bên, bố cục hẹp, điều hướng bàn phím và nhãn bằng chứng.",
  "Check your connection and try again.": "Vui lòng kiểm tra kết nối mạng và thử lại.",
  "Checking session…": "Đang kiểm tra phiên làm việc…",
  Choose: "Lựa chọn",
  "Choose a model": "Chọn một mô hình",
  "Choose a project": "Chọn một dự án",
  "Choose a project from this class to prepare your submission.":
    "Chọn một dự án từ lớp học này để chuẩn bị nộp bài.",
  "Choose a relationship": "Chọn một mối quan hệ",
  "Choose a service to calculate impact.": "Chọn một service để tính toán bán kính ảnh hưởng.",
  "Choose a workspace": "Chọn một không gian làm việc",
  "Choose an element": "Chọn một phần tử",
  "Choose an element to inspect": "Chọn một phần tử để kiểm tra",
  "Choose from the 9 diagram views and Graph available in the workspace.":
    "Chọn từ 9 góc nhìn sơ đồ và Đồ thị có sẵn trong không gian làm việc.",
  "Choose one member relationship": "Chọn một mối quan hệ thành phần",
  "Choose sample role": "Chọn vai trò mẫu",
  "Class / Interface": "Class / Interface",
  "Class Members": "Thành viên lớp học",
  "Class Overview": "Tổng quan lớp học",
  "Class Workspace": "Không gian lớp học",
  "Class assignments": "Bài tập của lớp",
  "Class code": "Mã lớp học",
  "Class description": "Mô tả lớp học",
  "Class name": "Tên lớp học",
  "Class role": "Vai trò trong lớp",
  "Class settings": "Cài đặt lớp học",
  "Classifier to explore": "Classifier cần khám phá",
  "Cleanup Containers": "Dọn dẹp các Container",
  "Cleanup needs review": "Dọn dẹp cần được xem xét",
  "Cleanup status": "Trạng thái dọn dẹp",
  Clear: "Xóa sạch",
  "Clear architecture. Traceable evidence.": "Kiến trúc rõ ràng. Bằng chứng có thể truy vết.",
  "Clear chat": "Xóa hội thoại",
  "Clear filter": "Xóa bộ lọc",
  "Clear filters": "Xóa bộ lọc",
  "Clear search": "Xóa tìm kiếm",
  "Clear selection": "Bỏ chọn",
  "Click any Service node on the graph to open the Component Inspection Drawer (source files, dependencies, evaluation warnings), or click any Edge arrow (A ↔ B) to inspect exact code and config connection evidence.":
    "Nhấp vào bất kỳ nút Service nào trên đồ thị để mở Ngăn thông tin chi tiết thành phần (tệp mã nguồn, phụ thuộc, cảnh báo quy tắc), hoặc nhấp vào mũi tên kết nối (A ↔ B) để xem bằng chứng mã nguồn và cấu hình.",
  Close: "Đóng",
  "Close 3E": "Đóng trình 3E",
  "Close connection details": "Đóng chi tiết kết nối",
  "Close detail panel": "Đóng bảng chi tiết",
  "Close inspector": "Đóng bảng kiểm tra",
  Code: "Mã nguồn",
  "Code Dependency": "Phụ thuộc mã nguồn",
  Collapse: "Thu gọn",
  "Collapse service internals": "Thu gọn thành phần bên trong Service",
  "Commit SHA": "Mã Commit SHA",
  "Commit SHA (optional)": "Mã Commit SHA (tùy chọn)",
  Compare: "So sánh",
  "Compare Model Versions": "So sánh Phiên bản Mô hình",
  "Compare Revisions": "So sánh Phiên bản",
  "Compare Versions": "So sánh phiên bản",
  "Compare revisions →": "So sánh các phiên bản →",
  Completed: "Hoàn tất",
  "Completed runs": "Phân tích thành công",
  "Completed · Ready for architecture review": "Hoàn tất · Sẵn sàng rà soát kiến trúc",
  "Completed · Legacy static model": "Hoàn tất · Mô hình tĩnh cũ",
  "Completion tokens": "Token đầu ra",
  Component: "Sơ đồ Component",
  "Component Granularity (Include Internal Components)": "Mức chi tiết Component / Class nội bộ",
  "Component shape": "Hình dạng Component",
  Components: "Thành phần (Component)",
  "Configure Advanced Steps": "Cấu hình kịch bản nâng cao",
  Confirm: "Xác nhận",
  "Confirm Password": "Xác nhận mật khẩu",
  "Confirm a destructive action": "Xác nhận hành động xóa / thay đổi quan trọng",
  "Confirm and create revision": "Xác nhận và tạo phiên bản",
  "Confirm example": "Ví dụ xác nhận",
  "Confirm new password": "Xác nhận mật khẩu mới",
  "Confirm password": "Xác nhận mật khẩu",
  "Connected service": "Service kết nối - Đối tác",
  "Connection details": "Chi tiết kết nối",
  "Connection direction": "Chiều kết nối",
  "Connection evidence for": "Bằng chứng kết nối của",
  "Connection to explore": "Kết nối cần khám phá",
  "Connection to remove": "Kết nối cần gỡ bỏ",
  "Connection type": "Loại kết nối",
  Connections: "Kết nối",
  "Connections in selected group": "Các kết nối trong nhóm đã chọn",
  "Context Review": "Rà soát ngữ cảnh",
  "Context incomplete · external callers require review":
    "Ngữ cảnh chưa hoàn chỉnh · cần kiểm tra các bên gọi ngoài",
  "Contextual detail panel": "Bảng chi tiết ngữ cảnh",
  "Contextual evidence": "Bằng chứng theo ngữ cảnh",
  "Contextual navigation": "Điều hướng theo ngữ cảnh",
  "Contract & resolution details": "Chi tiết hợp đồng giao tiếp (Feign / HTTP Contract)",
  Copied: "Đã sao chép",
  Copy: "Sao chép",
  "Copy Account ID": "Sao chép ID tài khoản",
  "Could not refresh this view. Showing the last loaded data.":
    "Không thể làm mới. Đang hiển thị dữ liệu đã tải trước đó.",
  Coursework: "Học tập",
  "Coursework Project": "Dự án bài tập",
  "Coursework submissions": "Danh sách bài tập nộp",
  "Coverage and review status": "Trạng thái bao phủ và đánh giá",
  "Covered lifelines:": "Các đường sinh tồn (Lifelines) được bao phủ:",
  Create: "Tạo mới",
  "Create & Approve Runtime Scenario Session": "Tạo & Phê duyệt Phiên chạy Kịch bản Runtime",
  "Create a teaching workspace": "Tạo không gian làm việc giảng dạy",
  "Create an account": "Tạo tài khoản",
  "Create another model revision to compare.": "Tạo thêm một phiên bản mô hình khác để so sánh.",
  "Create assignment": "Tạo bài tập mới",
  "Create coursework project": "Tạo dự án bài tập nộp",
  "Create designed copy": "Tạo bản sao thiết kế",
  "Create reference project": "Tạo dự án tham chiếu",
  "Create workspace": "Tạo lớp học mới",
  Created: "Thời gian tạo",
  "Created At": "Thời gian tạo",
  "Current Password": "Mật khẩu hiện tại",
  "Current password": "Mật khẩu hiện tại",
  "Cyclic dependencies between services": "Phụ thuộc vòng giữa các Service",
  Cylinder: "Hình trụ",
  "DB / Queues": "Database / Hàng đợi",
  Dark: "Tối",
  "Dark Mode": "Nền tối",
  "Dashed (Deployment / Declared)": "Nét đứt (Triển khai / Khai báo)",
  "Data Persistence": "Tầng lưu trữ dữ liệu",
  "Data ownership boundaries between services": "Ranh giới quyền sở hữu dữ liệu giữa các Service",
  "Data store": "Cơ sở dữ liệu",
  Database: "Cơ sở dữ liệu",
  "Database / Data Store": "Database / Kho dữ liệu",
  "Database Access (Read / Write)": "Truy cập Database (Đọc / Ghi)",
  Datastore: "Kho dữ liệu",
  "Deadline (optional)": "Hạn nộp (tùy chọn)",
  "Declaration location recorded:": "Vị trí khai báo đã ghi nhận:",
  "Declared dependencies · not a Sequence": "Phụ thuộc đã khai báo · không phải Sơ đồ tuần tự",
  "Declared dependencies · not a Sequence diagram":
    "Phụ thuộc đã khai báo · không phải Sơ đồ Tuần tự",
  "Deep AI Grounded Synthesis": "Tổng hợp sâu có đối sánh bằng chứng qua AI",
  "Define API request steps": "Định nghĩa các bước gọi HTTP API",
  "Defined in:": "Được định nghĩa tại:",
  Delete: "Xóa",
  "Delete Step": "Xóa bước",
  "Delete assignment": "Xóa bài tập",
  "Delete feedback": "Xóa phản hồi",
  "Dependency graph": "Đồ thị phụ thuộc",
  "Dependency kind": "Loại phụ thuộc",
  "Deployment dependencies": "Phụ thuộc triển khai (Docker Compose)",
  "Describe the new element": "Mô tả phần tử mới",
  "Describe this element": "Mô tả phần tử này",
  Description: "Mô tả",
  "Description (optional)": "Mô tả (tùy chọn)",
  "Design foundation": "Nền tảng thiết kế",
  "Design preview · All content is illustrative. No live system data.":
    "Bản xem trước thiết kế · Dữ liệu minh họa.",
  Details: "Chi tiết",
  "Detected Services in Compose:": "Các Service phát hiện được trong Docker Compose:",
  "Diagnostic summary": "Tóm tắt kết quả phân tích",
  Diagnostics: "Kết quả kiểm tra",
  Diagram: "Sơ đồ",
  "Diagram color theme": "Chủ đề màu sơ đồ",
  "Diagram palette": "Bảng màu sơ đồ",
  "Diagram rendering service": "Dịch vụ kết xuất sơ đồ",
  "Diagram shape measurement": "Đo lường hình dạng sơ đồ",
  "Diagram type": "Loại sơ đồ",
  "Diagram versions to submit": "Các phiên bản sơ đồ cần nộp",
  "Diagram zoom": "Thu phóng sơ đồ",
  Diagrams: "Sơ đồ C4 & UML",
  "Direct callers:": "Các bên gọi trực tiếp:",
  "Direct dependencies:": "Các phụ thuộc trực tiếp:",
  "Direct impact (1 hop)": "Ảnh hưởng trực tiếp (1 chặng)",
  Direction: "Chiều kết nối",
  "Direction:": "Chiều kết nối:",
  Disabled: "Đã tắt",
  "Discard Changes": "Hủy các thay đổi",
  "Discard draft": "Hủy bản nháp",
  "Discover microservices": "Khám phá các microservice",
  "Discovered components": "Component đã nhận diện",
  "Discovered services": "Service đã nhận diện",
  "Dismiss preview feedback": "Bỏ qua phản hồi xem trước",
  "Displayed in view:": "Đang hiển thị trong góc nhìn:",
  "Displayed:": "Đang hiển thị:",
  "Displays the mobile sidebar.": "Mở thanh điều hướng di động.",
  "Docker & Configuration Evidence": "Bằng chứng Docker & Cấu hình",
  "Docker Compose Dependency": "Phụ thuộc triển khai Docker Compose",
  "Docker/Config": "Docker/Cấu hình",
  "Document revision": "Phiên bản tài liệu",
  "Document title": "Tiêu đề tài liệu",
  "Domain Service": "Tầng nghiệp vụ",
  Done: "Xong",
  "Dotted (Uncertain mapping)": "Nét đứt (Ánh xạ chưa chắc chắn)",
  Download: "Tải xuống",
  "Download .drawio": "Tải file .drawio",
  "Download SVG": "Tải file SVG",
  "Download assigned source ZIP": "Tải file ZIP mã nguồn bài tập",
  "Download diagram JSON": "Tải file sơ đồ JSON",
  "Download submitted draw.io": "Tải file sơ đồ draw.io đã nộp",
  "Downstream dependencies": "Phụ thuộc hạ nguồn",
  Draft: "Bản nháp",
  "Draw.io diagram editor": "Trình chỉnh sửa sơ đồ Draw.io",
  "Due date": "Hạn nộp bài",
  Duplicate: "Nhân bản",
  Duration: "Thời lượng",
  "Edge / Gateway": "Tầng biên / API Gateway",
  "Edge properties": "Thuộc tính cạnh nối",
  Edit: "Chỉnh sửa",
  "Edit Element": "Sửa phần tử",
  "Edit Step": "Sửa bước",
  "Edit feedback text": "Chỉnh sửa nội dung phản hồi",
  "Edit in draw.io": "Chỉnh sửa trong Draw.io",
  Education: "Giáo dục",
  "Element Role": "Vai trò phần tử",
  "Element details": "Chi tiết phần tử",
  "Relationships and saved evidence": "Quan hệ và bằng chứng đã lưu",
  "Close element details": "Đóng chi tiết phần tử",
  "Select an analyzed model and at least one request.":
    "Chọn một mô hình đã phân tích và ít nhất một yêu cầu kiểm thử.",
  "Complete request services, relative paths (starting with '/'), and HTTP status codes (100–599).":
    "Kiểm tra lại service, đường dẫn (bắt đầu bằng '/') và mã HTTP (100–599).",
  "A JSON request body is not valid JSON. Fix or click Format on the highlighted payload.":
    "Nội dung JSON không hợp lệ. Vui lòng sửa hoặc bấm Định dạng lại.",
  "Runtime inputs exceed the supported size.":
    "Dữ liệu tham số vượt quá kích thước cho phép.",
  "Saving complete Step 1 & Step 2 runtime configuration...":
    "Đang lưu cấu hình thực thi Bước 1 và Bước 2...",
  "Saving confirmed scenario...": "Đang lưu kịch bản kiểm thử...",
  "Approving the confirmed scenario and dispatching execution...":
    "Đang phê duyệt kịch bản và điều phối phiên chạy...",
  "Select an analyzed snapshot and model in Step 1 first.":
    "Hãy chọn bản chụp và mô hình đã phân tích ở Bước 1 trước.",
  "Saving Step 1 & Step 2 runtime configuration and launching workflow...":
    "Đang lưu cấu hình Bước 1–2 và khởi chạy quy trình kiểm thử...",
  "Element kind": "Loại phần tử",
  "Element name": "Tên phần tử",
  "Element to edit": "Phần tử cần chỉnh sửa",
  "Element to explore": "Phần tử cần khám phá",
  "Element to remove": "Phần tử cần xóa",
  "Element type": "Loại phần tử",
  Elements: "Phần tử",
  "Elements:": "Phần tử:",
  Email: "Email",
  "Email address": "Email",
  "Enter your email to receive a verification code.": "Nhập email để nhận mã xác minh.",
  "Send verification code": "Gửi mã xác minh",
  Enabled: "Đã bật",
  "Enter a label to identify this snapshot.": "Nhập nhãn để nhận diện bản chụp này.",
  "Enter a score between 0 and 100 with at most two decimal places.":
    "Nhập điểm từ 0 đến 100, tối đa hai chữ số thập phân.",
  "Enter fullscreen": "Toàn màn hình",
  "Enter verification code": "Nhập mã xác thực",
  "Enter your current password and choose a new one.":
    "Nhập mật khẩu hiện tại và chọn mật khẩu mới.",
  "Enter your display name": "Nhập tên hiển thị của bạn",
  "Enter your password": "Nhập mật khẩu của bạn",
  Environment: "Môi trường",
  Evaluate: "Đánh giá",
  Evaluation: "Đánh giá quy tắc",
  "Evaluation run": "Lần chạy đánh giá",
  "Evaluation run to submit": "Lần chạy đánh giá để nộp",
  Evidence: "Bằng chứng",
  "Evidence availability": "Tính khả dụng của bằng chứng",
  "Evidence has a visible origin": "Bằng chứng có nguồn gốc rõ ràng",
  "Evidence is scoped to its source snapshot or recorded runtime session.":
    "Bằng chứng được giới hạn trong bản chụp nguồn hoặc phiên Runtime đã ghi nhận.",
  "Evidence kind": "Loại bằng chứng",
  "Evidence language": "Ngôn ngữ bằng chứng",
  "Evidence status": "Trạng thái bằng chứng",
  "Evidence sufficiency": "Mức độ đầy đủ của bằng chứng",
  "Evidence:": "Bằng chứng:",
  "Execution Profile ID": "Mã cấu hình thực thi (Profile ID)",
  "Execution Sessions": "Danh sách Phiên chạy (Sessions)",
  "Execution status": "Trạng thái thực thi",
  "Exit fullscreen": "Thoát toàn màn hình",
  "Exit fullscreen (Esc)": "Thoát toàn màn hình (Esc)",
  Expand: "Mở rộng",
  "Expand service internals": "Mở rộng thành phần bên trong Service",
  Explain: "Giải thích",
  "Explain selection": "Giải thích phần tử đã chọn",
  "Explain the actor role or why this system is outside the project boundary":
    "Giải thích vai trò của Actor hoặc lý do hệ thống này nằm ngoài ranh giới dự án",
  "Explain this selection": "Giải thích phần tử đang chọn",
  Explanation: "Giải thích",
  Explanations: "Giải thích",
  "Explanations with context.": "Giải thích kiến trúc kèm ngữ cảnh mã nguồn.",
  Explore: "Khám phá",
  "Explore application architecture, service internals and deployment dependencies.":
    "Khám phá kiến trúc ứng dụng, cấu trúc nội bộ Service và phụ thuộc triển khai.",
  "Explore cluster symbols": "Khám phá biểu tượng cụm (Cluster)",
  "Explore model": "Khám phá mô hình",
  "Explore the architecture": "Khám phá kiến trúc",
  Export: "Xuất file",
  "Export Draw.io XML": "Xuất file XML Draw.io",
  "Export JSON": "Xuất tệp JSON",
  "Export PNG": "Xuất ảnh PNG",
  "Export PNG image": "Xuất file ảnh PNG",
  "Export SVG": "Xuất ảnh SVG",
  "Export SVG vector": "Xuất file vector SVG",
  "Export diagram": "Xuất sơ đồ",
  "Export format": "Định dạng xuất",
  "Export frozen bundle": "Xuất gói hồ sơ bài nộp",
  "Export frozen submission bundle": "Xuất gói bài nộp đóng băng (Bundle)",
  "External System": "Hệ thống bên ngoài",
  "External boundary": "Ranh giới ngoài",
  Failed: "Thất bại",
  "Failed / timed out": "Thất bại / Quá thời gian chờ",
  "Failed runs": "Phân tích thất bại",
  Feedback: "Nhận xét",
  "Feedback on this submission version": "Nhận xét cho phiên bản bài nộp này",
  "Feedback target": "Đối tượng nhận phản hồi",
  "Feign / HTTP Contract Details": "Chi tiết hợp đồng giao tiếp HTTP / Feign",
  "File & Line:": "File & Dòng:",
  Filter: "Bộ lọc",
  "Filter Runtime Calls Only": "Chỉ xem kết nối Runtime",
  "Filter by name, type, service...": "Lọc theo tên, loại, service...",
  "Filter items…": "Lọc danh sách mục…",
  "Filter members": "Lọc thành viên",
  "Filter services…": "Lọc service…",
  "Filtered by origin:": "Lọc theo nguồn gốc:",
  Filters: "Bộ lọc",
  "Find a relationship": "Tìm kiếm mối quan hệ",
  "Find a service…": "Tìm một service…",
  Finish: "Hoàn thành",
  Fit: "Căn vừa",
  "Fit diagram": "Căn vừa sơ đồ",
  "Fit graph": "Căn vừa khung nhìn",
  "Fit graph — show the entire graph": "Căn vừa khung hình — hiển thị toàn bộ đồ thị",
  "Flagged uncertain — verify the evidence.":
    "Được đánh dấu chưa chắc chắn — cần kiểm tra lại bằng chứng.",
  "Flow summary": "Tóm tắt luồng xử lý",
  "Focus matches": "Tập trung vào các mục khớp",
  "Forgot password?": "Quên mật khẩu?",
  "Form states": "Các trạng thái biểu mẫu",
  "Found in source code:": "Tìm thấy trong mã nguồn:",
  Foundation: "Nền tảng",
  "Foundation review · No backend connected": "Rà soát nền tảng · Chưa kết nối backend",
  "Foundation sections": "Các phần nền tảng",
  "Freeze artifacts": "Đóng băng hồ sơ bài nộp",
  "Frozen model": "Mô hình đã chốt",
  "Frozen submitted diagrams": "Sơ đồ đã nộp",
  "Full 40-character SHA": "Mã SHA đầy đủ 40 ký tự",
  "Full Architecture (Source + Messaging + Deployment)":
    "Toàn bộ Kiến trúc (Code + Messaging + Docker Compose)",
  "Full Name": "Họ và tên",
  "Full name": "Họ và tên",
  Fullscreen: "Toàn màn hình",
  "Fullscreen — expand the workspace": "Toàn màn hình — mở rộng không gian làm việc",
  General: "Chung",
  "Generated model projections": "Các góc nhìn mô hình được sinh ra",
  "Generated revisions": "Phiên bản được tạo",
  "GitHub repository": "Kho lưu trữ GitHub",
  "GitHub repository URL": "Đường dẫn kho lưu trữ GitHub",
  "Global navigation": "Điều hướng toàn cục",
  "Go home": "Về trang chủ",
  "Go to Source Snapshots": "Đi đến Bản chụp mã nguồn",
  "Go to next page": "Sang trang tiếp theo",
  "Go to previous page": "Về trang trước",
  "Google quota measurements": "Đo lường hạn ngạch Google",
  "Google sign-in could not load. Use email sign-in.":
    "Không thể tải đăng nhập Google. Vui lòng đăng nhập bằng email.",
  "Governance & Config": "Quản trị & Cấu hình",
  Graded: "Đã chấm điểm",
  "Graph Explorer": "Đồ thị Kiến trúc",
  "Graph controls": "Bộ lọc đồ thị",
  "Graph elements (keyboard navigation)": "Danh sách phần tử đồ thị (điều hướng bàn phím)",
  "Graph guide": "Hướng dẫn sử dụng đồ thị",
  "Graph help": "Trợ giúp đồ thị",
  "Graph options": "Tùy chọn hiển thị đồ thị",
  "Graph presentation": "Trình bày đồ thị",
  "Grounded explanation": "Giải thích có căn cứ mã nguồn",
  "Grouped relationships between two elements; calls in both directions are not implied":
    "Các mối quan hệ được nhóm giữa hai phần tử; không ngụ ý lệnh gọi theo cả hai chiều",
  "HTTP Scenario Steps": "Các bước gửi request HTTP",
  "Hide advanced options": "Ẩn tùy chọn nâng cao",
  "Hide datastores": "Ẩn kho dữ liệu",
  "Historical Revision": "Bản sửa đổi lịch sử",
  History: "Lịch sử",
  "How to complete & submit coursework": "Cách hoàn thành & nộp bài tập",
  "I approve these pinned inputs for the dedicated Runner.":
    "Tôi phê duyệt các đầu vào đã ghim này cho Runner chuyên dụng.",
  "Ignore as noise": "Bỏ qua thành phần nhiễu",
  "Illustrative dependency graph": "Đồ thị phụ thuộc minh họa",
  "Impact Analysis": "Phân tích tác động",
  Import: "Nhập dữ liệu",
  "Import & analyze source": "Nhập & phân tích mã nguồn",
  "Import Project Source": "Nhập mã nguồn dự án",
  "Import Snapshot": "Nhập mã nguồn mới",
  "Import Source": "Nhập mã nguồn",
  "Import new snapshot": "Nhập bản chụp mới",
  "Import project source": "Nhập mã nguồn dự án",
  "Import source and run analysis": "Nhập mã nguồn và chạy phân tích",
  "In progress": "Đang xử lý",
  Inactive: "Ngừng hoạt động",
  "Inbound connections": "Kết nối gọi đến",
  "Inbox unavailable": "Hộp thư tạm thời không khả dụng",
  "Incomplete evidence": "Bằng chứng chưa đầy đủ",
  "Indirect impact (2+ hops)": "Ảnh hưởng gián tiếp (2+ chặng)",
  "Input tokens": "Token đầu vào (Prompt)",
  Inspect: "Kiểm tra",
  "Inspect 3E": "Xem 3E",
  "Inspect a connection": "Kiểm tra kết nối & Bằng chứng",
  "Inspect evidence & 3E": "Xem bằng chứng & Phân tích 3E",
  "Inspect relationship evidence": "Xem bằng chứng của mối quan hệ này",
  "Inspect relationships as a list": "Kiểm tra các mối quan hệ dưới dạng danh sách",
  "Inspect sessions": "Kiểm tra các phiên chạy",
  "Inspect source evidence": "Xem bằng chứng mã nguồn chi tiết",
  "Inspect the caller, receiver and configuration snippets attached to this selection.":
    "Kiểm tra đoạn code bên gọi (caller), bên nhận (receiver) và file cấu hình của phần tử đang chọn.",
  "Inspect:": "Kiểm tra:",
  "Inspector sidebar": "Thanh bên kiểm tra (Inspector)",
  Instructions: "Hướng dẫn",
  "Integration Management": "Quản lý tích hợp",
  Integrations: "Tích hợp hệ thống",
  "Interaction direction": "Chiều tương tác",
  "Interactive Runtime Sequence Diagram": "Sơ đồ Tuần tự Runtime Tương tác",
  "Interface theme": "Giao diện hệ thống",
  Internal: "Nội bộ",
  "Internal Component": "Component nội bộ",
  "Internal element involved": "Phần tử nội bộ liên quan",
  "Internal:": "Nội bộ:",
  "Interpretation · verify against evidence": "Diễn giải · đối chiếu lại với bằng chứng",
  "Job status": "Trạng thái tiến trình",
  "Just imported": "Vừa nhập",
  "Just now": "Vừa xong",
  "Keep this dialog open": "Giữ hộp thoại này mở",
  "Keep this dialog open until the import finishes.":
    "Vui lòng giữ hộp thoại này mở cho đến khi quá trình nhập hoàn tất.",
  Keyboard: "Phím tắt bàn phím",
  "Keyboard shortcuts": "Phím tắt bàn phím",
  Kind: "Phân loại",
  Language: "Ngôn ngữ",
  Latest: "Mới nhất",
  "Latest 50 analysis jobs · refresh every 30 seconds":
    "50 tiến trình phân tích gần nhất · tự động làm mới mỗi 30 giây",
  "Latest 50 sessions · inspect before stopping a run":
    "50 phiên chạy gần nhất · kiểm tra trước khi dừng chạy",
  "Latest 50 sessions · inspect or force-stop active runs":
    "50 phiên chạy gần nhất · kiểm tra hoặc dừng khẩn cấp phiên đang chạy",
  "1. Runtime Workflow Visualization": "1. Trực quan hóa luồng thực thi Runtime",
  "Runtime Workflow Visualization": "Trực quan hóa luồng thực thi Runtime",
  "Planned Service Call Topology": "Sơ đồ gọi dịch vụ dự kiến",
  "Observed Service Call Topology": "Sơ đồ gọi dịch vụ thực tế",
  Nodes: "Nút",
  Channels: "Kênh",
  "GitHub Source Provider": "Nhà cung cấp mã nguồn GitHub",
  "PLANNED: built from your Step 2 requests and real model edges. Select an application service to run a new Studio experiment.":
    "DỰ KIẾN: dựng từ yêu cầu Bước 2 và cạnh mô hình thực. Chọn một service ứng dụng để chạy thí nghiệm Studio mới.",
  "OBSERVED: built from captured trace spans. Select an application service to run a new Studio experiment.":
    "QUAN SÁT THỰC TẾ: dựng từ các span trace thu được. Chọn một service ứng dụng để chạy thí nghiệm Studio mới.",
  "Latest Revision": "Bản sửa đổi mới nhất",
  Layer: "Tầng kiến trúc",
  "Learning & analysis": "Học tập & phân tích",
  Learning: "Học tập",
  Progress: "Tiến độ",
  "My Courses": "Khóa học của tôi",
  "Join Course": "Tham gia khóa học",
  "Course Roadmap": "Lộ trình khóa học",
  "Lab Workspace": "Không gian thực hành",
  "Lab Library": "Kho Lab",
  "Lab Creation": "Tạo Lab",
  "Labs & Quiz Studio": "Thiết kế Lab & Quiz",
  "Theory Library": "Thư viện lý thuyết",
  "Learning Space": "Không gian học tập",
  "My Classes": "Lớp học của tôi",
  "Lab Roadmap & Course": "Lộ trình & Bài Lab",
  "Submissions & Grades": "Bài nộp & Điểm số",
  "Student Submission · read-only": "Bài nộp sinh viên · chỉ đọc",
  "Learning project": "Dự án học tập",
  Lecturer: "Giảng viên",
  "Lecturer review & grade": "Giảng viên đánh giá & Chấm điểm",
  "Lecturer score (out of 100)": "Điểm giảng viên (thang điểm 100)",
  "Lifelines covered:": "Các Lifeline tham gia:",
  Light: "Sáng",
  "Light Pastel": "Sáng dịu",
  "Line style": "Kiểu đường nối",
  "Live checks · refresh every 30 seconds": "Kiểm tra trực tiếp · tự động cập nhật mỗi 30 giây",
  "Load observed sequence": "Tải sơ đồ tuần tự thực tế (Trace)",
  "Load runtime sequence trace": "Tải sơ đồ tuần tự Runtime",
  "Loading architecture revisions…": "Đang tải danh sách phiên bản kiến trúc…",
  "Loading architecture workspace": "Đang tải không gian kiến trúc",
  "Loading notifications…": "Đang tải thông báo…",
  "Loading profile…": "Đang tải hồ sơ…",
  "Loading saved evidence…": "Đang tải bằng chứng mã nguồn…",
  "Loading selected revision…": "Đang tải phiên bản đã chọn…",
  "Loading state": "Trạng thái đang tải",
  "Loading...": "Đang tải...",
  "Loading…": "Đang tải…",
  "Lock account": "Khóa tài khoản",
  Locked: "Đã khóa",
  "Log out": "Đăng xuất",
  "Logical Datastore": "Kho dữ liệu logic",
  "MAVIS home": "Trang chủ MAVIS",
  "MAVIS navigation": "Điều hướng MAVIS",
  "MAVIS · Microservices Architecture Visualization":
    "MAVIS · Trực quan hóa Kiến trúc Microservices",
  Manage: "Quản lý",
  "Manage access and teaching roles": "Quản lý quyền truy cập và vai trò giảng dạy",
  "Manage access and teaching roles. Click Save at the end of a row to apply changes.":
    "Quản lý quyền truy cập và vai trò giảng dạy. Bấm Lưu ở cuối dòng để áp dụng.",
  "Manage integrations": "Quản lý tích hợp hệ thống",
  "Manage teaching references": "Quản lý dự án mẫu & Tài liệu giảng dạy",
  "Manage your account": "Quản lý tài khoản của bạn",
  "Manage your account information and password.":
    "Quản lý thông tin tài khoản và mật khẩu của bạn.",
  "Mapping status": "Trạng thái ánh xạ mô hình",
  "Mark all as read": "Đánh dấu tất cả đã đọc",
  "Mark as read": "Đánh dấu đã đọc",
  "Matched rules": "Quy tắc kiến trúc phù hợp",
  "Max concurrent sessions": "Số phiên chạy đồng thời tối đa",
  Members: "Thành viên",
  "Memory (MiB)": "Bộ nhớ (MiB)",
  "Message Channel": "Kênh thông điệp",
  "Message sort:": "Sắp xếp thông điệp:",
  Messaging: "Hàng đợi / Messaging",
  Method: "Phương thức",
  Metrics: "Chỉ số",
  Model: "Mô hình",
  "Model Editor": "Chỉnh sửa mô hình",
  "Model Element Name / ID": "Tên / Mã phần tử mô hình",
  "Model Governance": "Quản trị Mô hình",
  "Model Revision": "Phiên bản mô hình",
  "Model context only": "Chỉ có thông tin mô hình",
  "Model version": "Phiên bản mô hình",
  "Monitor execution and sequence diagrams": "Theo dõi quá trình chạy & sơ đồ tuần tự thực tế",
  Monitoring: "Giám sát",
  Monochrome: "Đơn sắc",
  More: "Thêm nữa",
  "More pages": "Thêm trang",
  "Move & zoom": "Di chuyển & Phóng to/Thu nhỏ",
  "My Profile": "Hồ sơ của tôi",
  "My Projects": "Dự án của tôi",
  "My Submissions": "Bài nộp của tôi",
  "My Submissions / Assignment Submissions": "Bài nộp của tôi",
  "My Workspaces": "Không gian làm việc của tôi",
  Name: "Tên",
  "Name your project": "Đặt tên cho dự án của bạn",
  Navigation: "Điều hướng",
  "Navigation context": "Ngữ cảnh điều hướng",
  "Needs attention": "Cần chú ý",
  "Network policy": "Chính sách mạng Container",
  "New Password": "Mật khẩu mới",
  "New coursework project name": "Tên dự án bài tập mới",
  "New element name": "Tên phần tử mới",
  "New elements and connections can only be added to the latest revision.":
    "Phần tử và kết nối mới chỉ có thể được thêm vào bản sửa đổi mới nhất.",
  "New password (optional)": "Mật khẩu mới (tùy chọn)",
  "New password and confirmation do not match.": "Mật khẩu mới và mật khẩu xác nhận không khớp.",
  Next: "Tiếp tục",
  "Next slide": "Trang tiếp theo",
  "Next steps": "Các bước tiếp theo",
  "Next:": "Tiếp theo:",
  "No ambiguous items remaining": "Không còn thành phần nào cần xác nhận",
  "No architecture model has been generated for this project yet. Run snapshot analysis to extract architecture models, components, and diagrams.":
    "Chưa có mô hình kiến trúc nào được tạo cho dự án này. Hãy chạy phân tích bản chụp mã nguồn để trích xuất kiến trúc, thành phần và sơ đồ.",
  "No architecture model revisions found": "Không tìm thấy phiên bản mô hình kiến trúc nào",
  "No architecture revisions yet.": "Chưa có phiên bản kiến trúc nào.",
  "No assignments in this workspace. Create an assignment before reviewing submissions.":
    "Chưa có bài tập nào trong lớp học này. Hãy tạo bài tập trước khi chấm bài nộp.",
  "No class description added yet.": "Chưa có mô tả cho lớp học này.",
  "No confirmed actor interaction is recorded in this revision. HTTP endpoints identify interfaces, not human roles. Runtime traces can support service interactions but do not establish business actors or system ownership. Review and document the system boundary and confirmed actors before treating this as a complete context diagram.":
    "Chưa ghi nhận tương tác từ tác nhân (Actor) xác thực trong bản sửa đổi này. Các HTTP Endpoint chỉ xác định giao diện kết nối chứ không xác định vai trò người dùng. Dữ liệu Runtime Trace hỗ trợ xác minh giao tiếp giữa các Service nhưng không xác lập tác nhân nghiệp vụ. Hãy rà soát ranh giới hệ thống trước khi xem đây là sơ đồ Context hoàn chỉnh.",
  "No data available": "Không có dữ liệu",
  "No dependency paths": "Không có đường dẫn phụ thuộc",
  "No diff items match the current filter.": "Không có mục khác biệt nào khớp với bộ lọc hiện tại.",
  "No direct AST code line recorded in this service (inferred from peer or configuration).":
    "Chưa ghi nhận dòng mã AST trực tiếp tại Service này (được suy ra từ Service đối tác hoặc tệp cấu hình).",
  "No direct Docker Compose declaration is available; this connection is recorded at code or API level.":
    "Không có khai báo trực tiếp trong Docker Compose; kết nối này được ghi nhận ở tầng Code hoặc API.",
  "No directly dependent services identified": "Không có service nào phụ thuộc trực tiếp (1 chặng)",
  "No downstream dependencies identified": "Không có phụ thuộc hạ nguồn nào",
  "No editable elements": "Không có phần tử nào có thể chỉnh sửa",
  "No elements available for this filter.": "Không có phần tử nào khớp với bộ lọc hiện tại.",
  "No elements match.": "Không có phần tử nào phù hợp.",
  "No evidence attached": "Chưa đính kèm bằng chứng",
  "No evidence recorded for this selection.":
    "Chưa ghi nhận bằng chứng nào cho phần được chọn này.",
  "No feedback saved for this submission.": "Chưa có nhận xét nào được lưu cho bài nộp này.",
  "No findings recorded for this evaluation.":
    "Không có phát hiện nào được ghi nhận cho lần đánh giá này.",
  "No indirect service impact identified": "Không có service nào bị ảnh hưởng gián tiếp (2+ chặng)",
  "No items selected": "Chưa chọn mục nào",
  "No matching connections.": "Không có kết nối nào khớp bộ lọc.",
  "No matching items found": "Không tìm thấy mục nào phù hợp",
  "No matching records": "Không có bản ghi phù hợp",
  "Try another filter or create your first record.":
    "Hãy thử bộ lọc khác hoặc tạo bản ghi đầu tiên.",
  "No model published": "Chưa có mô hình",
  "No notifications": "Không có thông báo mới",
  "No notifications yet": "Chưa có thông báo nào",
  "No observed interactions recorded for this session.":
    "Không ghi nhận được tương tác nào trong phiên chạy này.",
  "No projects match the current filter.": "Không có dự án nào khớp với bộ lọc hiện tại.",
  'No projects yet. Click "Import project source" to create and import your first project.':
    "Chưa có dự án nào. Nhấp vào “Nhập mã nguồn dự án” để tạo và nhập dự án đầu tiên của bạn.",
  "No projects yet. Click “Import project source” to create and import your first project.":
    "Chưa có dự án nào. Nhấp vào “Nhập mã nguồn dự án” để tạo và nhập dự án đầu tiên của bạn.",
  "No recorded activity yet.": "Chưa có hoạt động được ghi nhận.",
  "No recorded requests match this search.":
    "Không có yêu cầu đã ghi nhận nào khớp với tìm kiếm này.",
  "No records found": "Không tìm thấy bản ghi nào",
  "No reference source": "Chưa có mã nguồn tham chiếu",
  "No relationships match these connection filters.":
    "Không có mối quan hệ nào khớp bộ lọc kết nối này.",
  "No results yet": "Chưa có kết quả nào",
  "Choose a source or adjust your filters.": "Chọn một nguồn hoặc điều chỉnh bộ lọc của bạn.",
  "No revisions yet": "Chưa có phiên bản mô hình",
  "No runtime trace attached": "Không đính kèm phiên chạy Runtime",
  "No saved diagram documents for this model yet.":
    "Chưa có tài liệu sơ đồ nào được lưu cho mô hình này.",
  "No sequence evidence is available for this scenario.":
    "Chưa có bằng chứng tuần tự nào cho kịch bản này.",
  "No services detected": "Không phát hiện service nào",
  "No source file or snippet is recorded for this reference.":
    "Chưa có file hoặc đoạn code nào được ghi nhận cho tham chiếu này.",
  "No source snapshot yet": "Chưa có bản chụp mã nguồn nào",
  "No source snapshots imported yet.": "Chưa nhập bản chụp mã nguồn nào.",
  "No students have submitted work for this assignment yet.":
    "Chưa có sinh viên nào nộp bài cho bài tập này.",
  "No submitted work yet. Open an assignment in your workspace to submit a model version.":
    "Chưa có bài nộp nào. Hãy mở một bài tập trong lớp học của bạn để nộp phiên bản mô hình.",
  "No trace available": "Chưa có dữ liệu Trace",
  "No verified remaining credit balance is available.":
    "Không có số dư tín dụng khả dụng đã xác minh.",
  "No visible connections": "Không có kết nối hiển thị",
  "No workspaces are available for this account yet. Open My Workspaces for class access information.":
    "Tài khoản này chưa có không gian làm việc nào. Mở Lớp học của tôi để xem thông tin truy cập lớp.",
  "Not Started": "Chưa bắt đầu",
  "Not available": "Không khả dụng",
  "Not captured": "Chưa ghi nhận được",
  "Not checked": "Chưa kiểm tra",
  "Not submitted": "Chưa nộp",
  Notices: "Thông báo chú ý",
  Notifications: "Thông báo",
  "Notifications could not be loaded. Your other work is unaffected.":
    "Không thể tải thông báo. Các công việc khác của bạn không bị ảnh hưởng.",
  "OBSERVED RUNTIME": "QUAN SÁT TỪ RUNTIME",
  "Observed Runtime": "Quan sát từ Runtime",
  "Observed interactions": "Các tương tác quan sát được",
  "Observed runtime": "Runtime quan sát được",
  "Observed trace": "Trace quan sát được",
  "Showing calls recorded by OpenTelemetry for this session.":
    "Hiển thị các cuộc gọi do OpenTelemetry ghi nhận trong phiên này.",
  "Waiting for OpenTelemetry evidence from the Runner.":
    "Đang chờ Runner gửi bằng chứng OpenTelemetry.",
  "This session has no recorded service calls.": "Phiên này chưa ghi nhận cuộc gọi dịch vụ nào.",
  "Trace evidence is partial.": "Bằng chứng trace mới ghi nhận được một phần.",
  "One plain line per pair · select for direction, source & evidence":
    "Mỗi cặp hiển thị 1 đường nối gộp · Bấm vào đường nối hoặc node để xem chiều gọi, mã nguồn & bằng chứng",
  "One registered email per line": "Mỗi dòng một địa chỉ email đã đăng ký",
  "One visual language for learning, exploring architecture, and reviewing evidence.":
    "Một ngôn ngữ trực quan thống nhất để học tập, khám phá kiến trúc và rà soát bằng chứng.",
  "Only grouped metadata is loaded for this relationship. Its individual evidence is not inferred from the group.":
    "Chỉ có siêu dữ liệu gom nhóm cho mối quan hệ này. Bằng chứng riêng lẻ không được suy diễn tự động từ nhóm.",
  Open: "Mở",
  "Open Assignment": "Mở bài tập",
  "Open Details": "Mở chi tiết",
  "Open Diagrams": "Mở Sơ đồ",
  "Open Enriched Architecture Graph": "Mở Đồ thị Kiến trúc đã làm giàu Runtime",
  "Open Graph": "Mở Đồ thị",
  "Open architecture": "Mở kiến trúc",
  "Open in 3E": "Mở trong 3E",
  "Open in Draw.io Editor": "Mở trong trình chỉnh sửa Draw.io",
  "Open in new tab": "Mở trong tab mới",
  "Open navigation": "Mở menu điều hướng",
  "Open project overview": "Mở tổng quan dự án",
  "Open →": "Mở →",
  "Opening Graph…": "Đang mở đồ thị…",
  "Opening diagrams": "Đang mở sơ đồ",
  "Opening graph": "Đang mở đồ thị",
  "Optional +": "Tùy chọn +",
  "Optional project-wide usage and limits are separate from MAVIS token tracking.":
    "Mức sử dụng và giới hạn tùy chọn trên toàn dự án tách biệt với việc theo dõi token MAVIS.",
  "Optional question about this selection": "Câu hỏi tùy chọn về phần tử đang chọn này",
  "Optional: Ask a specific architectural question about this target…":
    "Tùy chọn: Đặt câu hỏi kiến trúc cụ thể về mục tiêu này…",
  Origin: "Nguồn gốc",
  "Origin:": "Nguồn gốc:",
  "Outage Blast Radius Map": "Bản đồ bán kính ảnh hưởng sự cố",
  "Outbound connections": "Kết nối gọi đi",
  "Output revision": "Phiên bản đầu ra",
  "Output tokens": "Token đầu ra (Completion)",
  "Overall review / changes requested": "Đánh giá chung / Yêu cầu chỉnh sửa",
  Overview: "Tổng quan",
  "Overview:": "Tổng quan:",
  Owner: "Chủ sở hữu",
  Package: "Sơ đồ Gói (Package)",
  "Page not found": "Không tìm thấy trang yêu cầu",
  Pagination: "Phân trang",
  "Parent service container": "Container Service cha",
  Partial: "Hoàn tất một phần",
  "Partial capture does not describe complete behavior":
    "Dữ liệu ghi nhận một phần không phản ánh toàn bộ hành vi",
  "Partial extraction completed": "Trích xuất một phần hoàn tất",
  Password: "Mật khẩu",
  "Passwords do not match.": "Mật khẩu xác nhận không khớp.",
  Peer: "Đối tác kết nối",
  Pending: "Chờ chấm",
  "Pending verification": "Chờ xác minh",
  Personal: "Cá nhân",
  "Personal Architecture Exploration": "Khám phá Kiến trúc Cá nhân",
  "Pinned analysis": "Phân tích đã ghim",
  "Pinned model": "Mô hình đã ghim",
  "Pinned source snapshot": "Bản chụp mã nguồn đã ghim",
  Planned: "Đã lên kế hoạch",
  "Platform / Messaging": "Tầng nền tảng / Messaging",
  "Platform Monitoring": "Giám sát hệ thống",
  "Platform Usage": "Mức sử dụng hệ thống",
  "Platform inventory": "Tổng quan tài nguyên hệ thống",
  "Please select a valid option": "Vui lòng chọn một tùy chọn hợp lệ",
  "Please wait...": "Vui lòng đợi...",
  "Please wait…": "Vui lòng đợi…",
  "Potential failure propagation if": "Khả năng lan truyền sự cố nếu",
  "Preflight Result:": "Kết quả kiểm tra điều kiện (Preflight):",
  "Prepare coursework submission": "Chuẩn bị bài nộp môn học",
  "Preparing diagram…": "Đang chuẩn bị sơ đồ…",
  Preview: "Bản xem trước",
  "Preview role": "Xem trước vai trò",
  "Preview unavailable. Download the original submitted diagram below.":
    "Không thể xem trước. Tải xuống sơ đồ nộp gốc bên dưới.",
  Previous: "Trước",
  "Previous slide": "Trang trước",
  "Previous steps": "Các bước trước",
  "Primary action": "Thao tác chính",
  "Print / Save PDF": "In / Lưu file PDF",
  "Process queue": "Hàng đợi xử lý",
  Processing: "Đang xử lý",
  "Processing...": "Đang xử lý...",
  "Processing…": "Đang xử lý…",
  Profile: "Hồ sơ cá nhân",
  "Profile & Security": "Hồ sơ & Bảo mật",
  "Profile ID": "Mã hồ sơ thực thi",
  "Profile Information": "Thông tin hồ sơ",
  "Profile and password updated successfully.": "Cập nhật hồ sơ và mật khẩu thành công.",
  "Profile display name updated.": "Đã cập nhật tên hiển thị hồ sơ.",
  "Profile information": "Thông tin hồ sơ cá nhân",
  "Profile menu": "Menu hồ sơ",
  "Profile saved.": "Đã lưu hồ sơ.",
  "Profile:": "Hồ sơ:",
  Project: "Dự án",
  "Project Not Analyzed Yet": "Dự án chưa được phân tích",
  "Project Overview": "Tổng quan dự án",
  "Project ZIP (up to 100 MB)": "File ZIP dự án (tối đa 100 MB)",
  "Project activity": "Hoạt động dự án",
  "Project model rate limits": "Giới hạn tần suất gọi mô hình của dự án",
  "Project name": "Tên dự án",
  "Project removed": "Đã gỡ dự án",
  "Project workspace": "Không gian dự án",
  Projects: "Dự án",
  "Prompt tokens": "Token đầu vào",
  "Protected Secret References (Allowlist)": "Biến môi trường bảo mật (Danh sách cho phép)",
  Protocol: "Giao thức",
  "Provenance:": "Nguồn gốc:",
  "Provider account data": "Dữ liệu tài khoản nhà cung cấp",
  Publish: "Xuất bản",
  "Publish grade": "Công bố điểm",
  "Publish reference snapshot": "Xuất bản bản chụp tham chiếu",
  "Published assignments": "Bài tập đã giao",
  "Published reference data, submitted coursework and runtime-linked snapshots must be retained and cannot be deleted here.":
    "Không thể xóa dữ liệu tham chiếu đã công bố, bài đã nộp hoặc bản chụp liên kết runtime để giữ nguyên lịch sử.",
  "Published revisions": "Phiên bản đã xuất bản",
  Question: "Câu hỏi",
  "Question about this selection": "Câu hỏi về phần tử đang chọn",
  "Question:": "Câu hỏi:",
  "Queue / Message Broker": "Hàng đợi / Message Broker",
  Queued: "Đang xếp hàng",
  "Queued for analysis...": "Đang xếp hàng phân tích...",
  "Queued for analysis…": "Đang xếp hàng phân tích…",
  "Quick services:": "Các service nhanh:",
  "Re-enter new password": "Nhập lại mật khẩu mới",
  "Re-run analysis": "Phân tích lại",
  Read: "Đọc",
  "Read Projects & Models": "Xem dự án & mô hình",
  "Read-only · latest 100 audit records": "Chỉ đọc · 100 bản ghi kiểm toán gần nhất",
  "Readability details": "Chi tiết độ rõ ràng",
  Ready: "Sẵn sàng",
  "Ready projects": "Dự án sẵn sàng",
  "Recent activity": "Hoạt động gần đây",
  "Recent activity across your projects": "Hoạt động gần đây trong các dự án của bạn",
  "Recent analysis jobs": "Tiến trình phân tích gần đây",
  "Recent execution history": "Lịch sử thực thi gần đây",
  "Recent projects": "Dự án gần đây",
  "Recent runtime sessions": "Các phiên Runtime gần đây",
  "Recent sessions": "Phiên chạy gần đây",
  "Recommended Profile:": "Profile đề xuất:",
  "Recommended actions": "Hành động đề xuất",
  "Reconnect to analysis": "Kết nối lại với phân tích",
  Record: "Bản ghi",
  "Recorded MAVIS requests · all time since tracking began":
    "Các yêu cầu MAVIS đã ghi nhận · toàn bộ thời gian kể từ khi theo dõi",
  "Recorded model usage": "Mức sử dụng mô hình đã ghi nhận",
  "Recorded requests": "Yêu cầu đã ghi nhận",
  "Reference Source Versions": "Phiên bản mã nguồn tham chiếu",
  "Reference Sources": "Mã nguồn mẫu",
  "Reference architecture elements": "Các phần tử thuộc kiến trúc mẫu",
  "Reference project": "Dự án tham chiếu",
  "Reference project name": "Tên dự án tham chiếu",
  "Reference published to the workspace.": "Tài liệu tham chiếu đã được xuất bản vào lớp học.",
  "Reference source": "Mã nguồn mẫu",
  Refresh: "Làm mới",
  "Refresh Session Status": "Làm mới trạng thái phiên chạy",
  "Refresh review": "Làm mới đánh giá",
  "Refresh source candidates": "Làm mới danh sách mã nguồn đề xuất",
  "Refreshing...": "Đang làm mới...",
  "Refreshing…": "Đang làm mới…",
  "Registered member email": "Email thành viên đã đăng ký",
  Reject: "Từ chối",
  Rejected: "Bị từ chối",
  "Relationship details": "Chi tiết mối quan hệ",
  "Relationship mapping is uncertain": "Ánh xạ mối quan hệ chưa chắc chắn",
  "Relationship origin": "Nguồn gốc mối quan hệ",
  "Relationship source": "Nguồn của mối quan hệ",
  "Relationship to explore": "Mối quan hệ cần khám phá",
  "Relationship type": "Loại mối quan hệ",
  Relayout: "Bố cục lại sơ đồ",
  "Reload branches": "Tải lại danh sách nhánh",
  Remove: "Gỡ bỏ",
  "Remove Item": "Xóa mục",
  Rename: "Đổi tên",
  "Rename and save class settings": "Đổi tên và lưu cấu hình lớp học",
  "Reopen workspace": "Mở lại không gian làm việc",
  "Require runtime trace": "Yêu cầu đính kèm kết quả chạy Runtime",
  "Required Diagrams:": "Các sơ đồ bắt buộc:",
  "Required diagram types": "Các loại sơ đồ yêu cầu",
  "Required diagrams:": "Các sơ đồ bắt buộc:",
  "Required views": "Các góc nhìn sơ đồ yêu cầu",
  Reset: "Đặt lại",
  "Reset layout": "Đặt lại bố cục",
  "Reset view": "Đặt lại góc nhìn",
  "Resize inspector": "Thay đổi kích thước bảng kiểm tra",
  "Resolution:": "Độ phân giải:",
  "Responsibility / Description (optional)": "Trách nhiệm / Mô tả (tùy chọn)",
  Results: "Kết quả",
  Retry: "Thử lại",
  "Retry analysis": "Thử phân tích lại",
  "Retry analysis of imported source": "Thử phân tích lại mã nguồn đã nhập",
  "Retry editor": "Tải lại trình chỉnh sửa",
  "Retry evidence": "Tải lại bằng chứng",
  "Retry model": "Tải lại mô hình",
  "Return for changes": "Yêu cầu sửa đổi lại",
  "Return for revision": "Trả bài để chỉnh sửa",
  "Return to MAVIS": "Quay lại MAVIS",
  "Return to dashboard": "Quay lại bảng điều khiển",
  "Return to selection": "Quay lại phần đang chọn",
  "Return to your workspace": "Quay lại không gian làm việc của bạn",
  Returned: "Đã trả bài",
  Review: "Đánh giá & Chấm điểm",
  "Review & Save Revision": "Xem lại & Lưu bản sửa đổi",
  "Review Submissions": "Đánh giá bài nộp",
  "Review analysis jobs": "Rà soát các tiến trình phân tích",
  "Review and queue a runtime session": "Rà soát và xếp hàng phiên chạy Runtime",
  "Review controls only. Role preview does not grant access.":
    "Chỉ xem trước giao diện. Chế độ xem trước vai trò không cấp quyền truy cập.",
  "Review feedback": "Xem lại phản hồi",
  "Review new revision": "Rà soát phiên bản mới",
  "Review notes": "Ghi chú đánh giá",
  "Review result": "Kết quả chấm",
  "Review submissions for this assignment": "Chấm và duyệt bài nộp của bài tập này",
  "Review supporting evidence": "Xem lại bằng chứng đối chiếu",
  "Review this foundation": "Rà soát nền tảng này",
  "Review unavailable": "Chưa có kết quả chấm",
  Revision: "Phiên bản",
  "Revision note (optional)": "Ghi chú phiên bản (tùy chọn)",
  Role: "Vai trò",
  "Role code": "Mã vai trò",
  "Role permissions & quick access": "Quyền hạn vai trò & truy cập nhanh",
  "Run Scenario in Sandbox": "Chạy kịch bản trong Sandbox",
  "Run preflight above to auto-detect service containers from docker-compose.yml.":
    "Chạy kiểm tra điều kiện (Preflight) ở trên để tự động nhận diện các container từ docker-compose.yml.",
  "Run runtime session": "Chạy phiên Runtime",
  Running: "Đang thực thi",
  "Running sessions": "Các phiên đang chạy",
  Runtime: "Kiểm thử Runtime",
  "Runtime Administration": "Quản trị Runtime",
  "Runtime Configuration": "Cấu hình Runtime Sandbox",
  "Runtime Execution Profiles": "Hồ sơ thực thi Runtime",
  "Runtime Profiles": "Hồ sơ cấu hình Runtime",
  "Runtime Scenarios": "Kịch bản Runtime",
  "Runtime Sessions": "Phiên chạy Runtime & Trace",
  "Runtime Summary": "Tổng quan Runtime",
  "Runtime Trace": "Quan sát thực thi Runtime",
  "Runtime Trace Evidence:": "Bằng chứng Runtime Trace:",
  "Runtime Trace Optional": "Runtime Trace không bắt buộc",
  "Runtime Trace Required": "Bắt buộc có Runtime Trace",
  "Runtime Verification & Execution": "Xác thực Runtime & Thực thi Kịch bản",
  "Runtime capable": "Hỗ trợ Runtime",
  "Runtime evidence is separate": "Bằng chứng Runtime được lưu tách biệt",
  "Runtime evidence not submitted": "Chưa đính kèm bằng chứng Runtime",
  "Runtime observation": "Quan sát từ Runtime",
  "Runtime observations": "Quan sát thực thi (Runtime Trace)",
  "Runtime session": "Phiên chạy Runtime",
  "Runtime session completed. Recorded connections are available for inspection.":
    "Phiên Runtime đã hoàn tất. Các kết nối ghi nhận được đã sẵn sàng để kiểm tra.",
  "Runtime sessions": "Phiên chạy Runtime",
  "Runtime span:": "Runtime Span:",
  "Runtime-Enriched Model Active:": "Đang mở Mô hình đã làm giàu từ Runtime:",
  "Runtime-observed": "Quan sát từ Runtime",
  Save: "Lưu",
  "Save As Pending Session": "Lưu thành phiên chờ duyệt",
  "Save Runtime Configuration": "Lưu cấu hình Runtime",
  "Save as New Revision": "Lưu thành Bản sửa đổi mới",
  "Save changes": "Lưu thay đổi",
  "Save changes?": "Lưu thay đổi?",
  "Save class settings": "Lưu cài đặt lớp học",
  "Save draft": "Lưu bản nháp",
  "Save grading draft": "Lưu bản nháp chấm điểm",
  "Save pinned configuration": "Lưu cấu hình đã ghim",
  "Save profile": "Lưu hồ sơ",
  Saved: "Đã lưu",
  "Saved Scenarios": "Các kịch bản đã lưu",
  "Saved evidence context": "Ngữ cảnh bằng chứng đã lưu",
  "Saved evidence could not be loaded. Any previews below remain model context only.":
    "Không thể tải bằng chứng đã lưu. Các bản xem trước bên dưới chỉ mang tính tham khảo theo ngữ cảnh mô hình.",
  "Saved scenario": "Kịch bản đã lưu",
  "Saved scenarios": "Các kịch bản đã lưu",
  "Saved snippets are source evidence. Metadata previews are reconstructions. Static evidence does not prove runtime execution.":
    "Đoạn code đã lưu là bằng chứng trực tiếp từ mã nguồn. Bản xem trước metadata là dữ liệu tái tạo từ AST.",
  "Saving...": "Đang lưu...",
  "Saving…": "Đang lưu…",
  Scenario: "Kịch bản",
  "Scenario Name": "Tên kịch bản kiểm thử",
  "Scenario name": "Tên kịch bản",
  "Scenario source": "Nguồn kịch bản",
  "Scenario status": "Trạng thái kịch bản",
  "Scheduled deadlines": "Hạn nộp đã lên lịch",
  Scope: "Phạm vi",
  "Scope:": "Phạm vi:",
  Search: "Tìm kiếm",
  "Search action, actor or resource": "Tìm kiếm hành động, actor hoặc tài nguyên",
  "Search connections…": "Tìm kiếm kết nối…",
  "Search elements…": "Tìm kiếm phần tử…",
  "Search graph": "Tìm kiếm trên đồ thị",
  "Search graph...": "Tìm kiếm trên đồ thị...",
  "Search job, project or message": "Tìm kiếm tiến trình, dự án hoặc thông điệp",
  "Search name or email": "Tìm kiếm theo tên hoặc email",
  "Search name, type or source path": "Tìm kiếm theo tên, loại hoặc đường dẫn",
  "Search services": "Tìm kiếm service",
  "Search service…": "Tìm kiếm service…",
  "Search session or scenario": "Tìm kiếm phiên chạy hoặc kịch bản",
  "Search submissions": "Tìm kiếm bài nộp",
  "Search user, email, provider or model": "Tìm kiếm người dùng, email, nhà cung cấp hoặc mô hình",
  "Search...": "Tìm kiếm...",
  "Search:": "Tìm kiếm:",
  "Search…": "Tìm kiếm…",
  Secondary: "Phụ",
  Security: "Bảo mật",
  "Security Warnings / Prerequisites:": "Cảnh báo bảo mật / Điều kiện tiên quyết:",
  "See the connections.": "Xem các mối liên kết.",
  Select: "Chọn",
  "Select a class to review its assignments and student submissions.":
    "Chọn một lớp học để xem danh sách bài tập và bài nộp của sinh viên.",
  "Select a class under My Workspaces in the left sidebar to view class information.":
    "Hãy chọn một lớp học trong mục Lớp học của tôi ở thanh bên trái để xem thông tin chi tiết.",
  "Select a model version": "Chọn một phiên bản mô hình",
  "Select a pair": "Chọn một cặp phần tử",
  "Select a project": "Chọn một dự án",
  "Select a project to check source eligibility and inspect its runtime sessions.":
    "Chọn một dự án để kiểm tra điều kiện mã nguồn và rà soát các phiên Runtime.",
  "Select a project to configure runtime execution.":
    "Chọn một dự án để cấu hình thực thi Runtime.",
  "Select a service or relationship.": "Chọn một service hoặc mối quan hệ.",
  "Select a workspace": "Chọn một không gian làm việc",
  "Select an element and request an explanation grounded in its evidence.":
    "Chọn một phần tử và yêu cầu giải thích có đối chiếu bằng chứng mã nguồn.",
  "Select an element on the graph": "Chọn một phần tử trên đồ thị",
  "Select artifacts to include": "Chọn các tài liệu đính kèm vào bài nộp",
  "Select or search classifiers…": "Chọn hoặc tìm kiếm Classifier…",
  "Select or search connections…": "Chọn hoặc tìm kiếm kết nối…",
  "Select or search elements…": "Chọn hoặc tìm kiếm phần tử…",
  "Select or search relationships…": "Chọn hoặc tìm kiếm mối quan hệ…",
  "Select or search…": "Chọn hoặc tìm kiếm…",
  "Select to inspect": "Bấm để kiểm tra chi tiết",
  Selected: "Đã chọn",
  "Selected diagram preview": "Xem trước sơ đồ đã chọn",
  "Selected element": "Phần tử đã chọn",
  "Selected job": "Tiến trình đã chọn",
  "Selected project": "Dự án đang chọn",
  "Selected relationship": "Mối quan hệ đã chọn",
  "Selected service": "Service đang chọn - Chủ thể",
  "Selected source, model and evidence details.":
    "Chi tiết mã nguồn, mô hình và bằng chứng đã chọn.",
  "Selected workspace": "Không gian làm việc đang chọn",
  "Selection details & relationships": "Chi tiết phần tử & Danh sách quan hệ",
  Send: "Gửi",
  "Sequence resolution:": "Độ phân giải tuần tự:",
  "Sequence scope:": "Phạm vi tuần tự:",
  Service: "Service",
  "Service Container (Microservice)": "Service Container (Microservice)",
  "Service HTTP Call (REST / gRPC)": "Lệnh gọi HTTP giữa các Service (REST / gRPC)",
  "Service Mapping": "Ánh xạ Service",
  "Service dependency network": "Mạng lưới phụ thuộc service",
  "Service overview": "Tổng quan Service",
  "Service overview canvas": "Khung nhìn tổng quan Service",
  "Service · Micro": "Service · Micro",
  Services: "Số lượng Service",
  "Services indexed": "Service đã lập chỉ mục",
  Session: "Phiên chạy",
  Sessions: "Danh sách phiên chạy",
  "Set as target": "Chọn làm tâm điểm",
  "Set resource limits and discover services":
    "Thiết lập tài nguyên & nhận diện service từ Compose",
  Settings: "Cài đặt",
  "Show advanced options": "Hiện tùy chọn nâng cao",
  "Show all": "Hiển thị tất cả",
  "Show datastores": "Hiện kho dữ liệu",
  Showing: "Đang hiển thị",
  "Showing Only Runtime Calls": "Đang chỉ xem kết nối Runtime",
  Sidebar: "Thanh bên",
  "Sign in": "Đăng nhập",
  "Sign in options": "Tùy chọn đăng nhập",
  "Sign in required": "Yêu cầu đăng nhập",
  "Sign in to continue": "Đăng nhập để tiếp tục",
  "Sign in to continue exploring your architecture.":
    "Đăng nhập để tiếp tục khám phá kiến trúc của bạn.",
  "Sign in to edit your profile.": "Đăng nhập để chỉnh sửa hồ sơ của bạn.",
  "Sign in to view your profile.": "Đăng nhập để xem hồ sơ của bạn.",
  "Sign in with email": "Đăng nhập bằng Email",
  "Sign out": "Đăng xuất",
  "Simulated Outage Target": "Tâm điểm giả lập sự cố",
  "Skip to content": "Chuyển đến nội dung chính",
  "Snapshot and generated revisions removed": "Đã xóa bản chụp và các revision sinh ra",
  "Snapshot deleted": "Đã xóa bản chụp",
  "Snapshot label": "Nhãn bản chụp",
  "Snapshot source": "Nguồn bản chụp",
  Snapshots: "Bản chụp mã nguồn",
  "Snippet content is empty.": "Đoạn mã nguồn trống.",
  "Soft delete · history retained": "Xóa mềm · giữ nguyên lịch sử",
  "Solid (Source-inferred call)": "Nét liền (Lệnh gọi suy luận từ mã nguồn)",
  "Solid (Static Code Dependency)": "Nét liền (Phụ thuộc mã nguồn tĩnh)",
  "Something went wrong on our end. You can try refreshing or head back home.":
    "Đã xảy ra sự cố từ phía hệ thống. Bạn có thể thử làm mới hoặc quay lại trang chủ.",
  "Something went wrong. Please try again.": "Đã xảy ra lỗi. Vui lòng thử lại.",
  Source: "Mã nguồn",
  "Source Code Evidence (Class / Controller / Client)":
    "Bằng chứng Mã nguồn (Class / Controller / Client)",
  "Source Snapshots": "Bản chụp mã nguồn",
  "Source analysis. Runtime evidence.": "Phân tích mã nguồn. Bằng chứng Runtime.",
  "Source and configuration": "Mã nguồn & Cấu hình (Static)",
  "Source and target elements must be different.": "Phần tử nguồn và phần tử đích phải khác nhau.",
  "Source archive": "Tệp nén mã nguồn",
  "Source context attached": "Đã đính kèm bằng chứng mã nguồn",
  saved: "đã lưu",
  preview: "xem trước",
  previews: "xem trước",
  "Source element (Caller)": "Phần tử nguồn (Bên gọi)",
  "Source evidence": "Bằng chứng mã nguồn",
  "Source location": "Vị trí trong mã nguồn",
  "Source model:": "Mô hình nguồn:",
  "Source snapshot": "Bản chụp mã nguồn",
  "Source snapshot to publish": "Bản chụp mã nguồn cần xuất bản",
  "Source snapshots": "Bản chụp mã nguồn",
  "Source snapshots & analysis runs": "Bản chụp mã nguồn & Lượt phân tích",
  "Source version": "Phiên bản mã nguồn",
  "Source-inferred": "Suy luận từ mã nguồn",
  "Source. Architecture. Evidence.": "Mã nguồn. Kiến trúc. Bằng chứng.",
  "Split (Side-by-Side)": "Chia đôi (Song song)",
  "Start Runtime Session": "Khởi chạy phiên Runtime",
  "Start an Automated Runtime Test (Recommended)": "Bắt đầu kiểm thử Runtime tự động (Khuyên dùng)",
  Static: "Mã nguồn & cấu hình tĩnh",
  "Static Design": "Thiết kế tĩnh",
  "Static analysis in progress...": "Đang phân tích tĩnh...",
  "Static analysis in progress…": "Đang phân tích tĩnh…",
  "Static analysis view": "Góc nhìn phân tích tĩnh",
  "Static evaluation:": "Đánh giá tĩnh:",
  Status: "Trạng thái",
  "Step 1: Configure Sandbox": "Bước 1: Cấu hình Sandbox",
  "Step 1: Runtime Config": "Bước 1: Cấu hình Runtime",
  "Step 2: Scenarios": "Bước 2: Kịch bản chạy thử",
  "Step 2: Test Scenarios": "Bước 2: Kịch bản Kiểm thử",
  "Step 3: Run & Trace": "Bước 3: Chạy & Xem kết quả Trace",
  "Stop active analysis/runtime work and resolve cleanup before deleting this item.":
    "Cần dừng phân tích/runtime và xử lý việc dọn dẹp còn tồn trước khi xóa.",
  "Stop session": "Dừng phiên chạy",
  "Storage free": "Dung lượng trống",
  "Strict Confirmed HTTP Calls": "Chỉ kết nối HTTP đã xác nhận",
  "Strict Confirmed HTTP Policy (Worker Only)": "Chỉ các kết nối HTTP đã xác nhận (Strict Worker)",
  Student: "Sinh viên",
  "Student / Individual Learner": "Sinh viên",
  "Student email list": "Danh sách email sinh viên",
  "Student project": "Dự án của sinh viên",
  "Students enrolled": "Số sinh viên tham gia",
  "Submission Details & Review": "Chi tiết & Đánh giá bài nộp",
  "Submission Readiness Checklist": "Danh sách kiểm tra sẵn sàng nộp bài",
  "Submission notes": "Ghi chú bài nộp",
  "Submission readiness": "Mức độ sẵn sàng nộp bài",
  "Submission review": "Đánh giá bài nộp",
  Submissions: "Bài nộp",
  "Submissions & Grading": "Bài nộp & Chấm điểm",
  "Submissions & feedback": "Bài nộp & nhận xét",
  Submit: "Nộp bài",
  "Submit Coursework": "Nộp bài tập",
  "Submit coursework": "Nộp bài tập",
  "Submit these result versions?": "Bạn có chắc chắn muốn nộp các phiên bản kết quả này?",
  Submitted: "Thời gian nộp",
  "Submitted Analysis Results": "Kết quả phân tích đã nộp",
  "Submitted Architecture Explorer": "Khám phá kiến trúc đã nộp",
  "Submitted Runtime Evidence": "Bằng chứng Runtime đã nộp",
  "Submitted diagram": "Sơ đồ đã nộp",
  "Submitted result versions": "Danh sách phiên bản bài nộp",
  "Submitted snapshot": "Bản chụp đã nộp",
  "Submitted snapshot · read-only": "Bản chụp đã nộp · chỉ đọc",
  "Submitted · read-only": "Bài đã nộp",
  Success: "Thành công",
  "Successfully deleted!": "Đã xóa thành công!",
  "Successfully saved!": "Đã lưu thành công!",
  "Successfully updated!": "Đã cập nhật thành công!",
  Summary: "Tóm tắt",
  Supported: "Được hỗ trợ",
  "Supporting source": "Mã nguồn minh chứng",
  "Swap Base and Target revisions": "Đổi vị trí phiên bản Gốc và Đích",
  "Switch to Revision": "Chuyển sang Bản sửa đổi",
  System: "Theo hệ sinh thái",
  "System Admin": "Quản trị viên",
  "System Administration": "Quản trị hệ thống",
  "System Administrator": "Quản trị viên",
  "System Health": "Sức khỏe hệ thống",
  "System administrator": "Quản trị viên",
  "System alerts": "Cảnh báo hệ thống",
  "System · Macro": "Hệ thống · Macro",
  Target: "Mục tiêu",
  "Target element (Callee)": "Phần tử đích (Bên được gọi)",
  "Target element to analyze": "Chọn phần tử mục tiêu cần phân tích (Giả lập sập/thay đổi)",
  "Target revision": "Phiên bản kiểm thử (Revision)",
  "Target service:": "Service đích:",
  "Target type to remove": "Loại phần tử đích cần xóa",
  "Target:": "Mục tiêu:",
  Teaching: "Giảng dạy",
  "Teaching reference project": "Dự án mẫu giảng dạy",
  "Teaching workspace": "Không gian giảng dạy",
  "Technical data table": "Bảng dữ liệu kỹ thuật",
  "Technology stack": "Ngăn xếp công nghệ (Tech Stack)",
  "Technology stack (optional)": "Ngăn xếp công nghệ (tùy chọn)",
  "The architecture model has been updated with": "Mô hình kiến trúc đã được cập nhật với",
  "The branch list is truncated. You can pin a commit SHA for an unlisted branch.":
    "Danh sách nhánh bị giới hạn. Bạn có thể ghim trực tiếp mã Commit SHA cho nhánh chưa hiển thị.",
  "The saved version could not load. Retry before saving.":
    "Không thể tải phiên bản đã lưu. Vui lòng thử lại trước khi lưu.",
  Theme: "Chủ đề giao diện",
  "There are no items to display.": "Không có mục nào để hiển thị.",
  "There are no unread updates in this view.":
    "Không có thông báo chưa đọc nào trong chế độ xem này.",
  "This action cannot be undone.": "Thao tác này không thể hoàn tác.",
  "This frozen submission does not contain a runtime session.":
    "Bản chốt bài nộp này không bao gồm phiên chạy thử Runtime.",
  "This is taking longer than usual. You can continue using the navigation while this view loads.":
    "Quá trình tải đang lâu hơn thường lệ. Bạn vẫn có thể sử dụng thanh điều hướng trong lúc chờ.",
  "This line groups source relationships, not a single call or observed traffic. Choose an individual relationship for its source evidence and 3E.":
    "Đường nối này gom nhóm các mối quan hệ trong mã nguồn, không đại diện cho một lệnh gọi đơn lẻ hay lưu lượng thực tế. Hãy chọn từng mối quan hệ bên dưới để xem bằng chứng mã nguồn và phân tích 3E.",
  "This model has not been evaluated yet.": "Mô hình này chưa được đánh giá.",
  "This page could not be displayed": "Không thể hiển thị trang này",
  "This page didn't load": "Trang này không tải được",
  "This project does not have an analyzed model version yet.":
    "Dự án này chưa có phiên bản mô hình được phân tích.",
  "This snapshot has dependent revisions or protected records. Delete the dependent data only through its own supported workflow, or retain this snapshot.":
    "Bản chụp này có revision phụ thuộc hoặc dữ liệu được bảo vệ. Cần giữ bản chụp hoặc xử lý dữ liệu phụ thuộc qua chức năng tương ứng.",
  "This snippet supports the suggestion, not the business role.":
    "Đoạn mã này hỗ trợ đề xuất, không phản ánh vai trò nghiệp vụ.",
  Time: "Thời gian",
  "Timed out": "Quá thời gian chờ",
  Timeline: "Dòng thời gian",
  "Timeout (seconds)": "Thời gian chờ tối đa (giây)",
  Title: "Tiêu đề",
  "Toggle Sidebar": "Đóng / Mở thanh bên",
  "Toggle language between English and Vietnamese":
    "Chuyển đổi ngôn ngữ giữa Tiếng Anh và Tiếng Việt",
  "Toggle navigation": "Bật/Tắt thanh điều hướng",
  Tokens: "Số token",
  Topology: "Cấu trúc mạng",
  "Total analysis runs": "Tổng số lần phân tích",
  "Total blast radius": "Tổng bán kính ảnh hưởng",
  "Trace a relationship from its source to its supporting evidence.":
    "Truy vết mối quan hệ từ mã nguồn đến bằng chứng đối sánh.",
  "Trace it to the source": "Truy vết tới mã nguồn (Source Evidence)",
  "Trace quality": "Chất lượng Trace",
  "Trace to source evidence": "Truy vết về mã nguồn",
  "Trace:": "Truy vết:",
  "Try again": "Thử lại",
  "Try clearing the filters or refresh to check for new records.":
    "Thử xóa bộ lọc hoặc làm mới để kiểm tra các bản ghi mới.",
  Type: "Loại",
  "Type, source, resolution or ID": "Loại giao thức, nguồn, trạng thái hoặc ID",
  "Type:": "Loại:",
  "UML Class Diagram": "Sơ đồ Lớp UML",
  "UML Component Diagram": "Sơ đồ Thành phần UML",
  "UML Sequence Diagram": "Sơ đồ Tuần tự UML",
  Unavailable: "Không khả dụng",
  "Uncertain mapping": "Ánh xạ chưa chắc chắn",
  Uncertainty: "Độ không chắc chắn",
  Unclassified: "Chưa phân tầng",
  "Understand this selection": "Hiểu về phần tử đang chọn",
  "Understand your services.": "Hiểu rõ các service của bạn.",
  Unknown: "Không xác định",
  "Unknown: ": "Chưa xác định: ",
  "Unlock account": "Mở khóa tài khoản",
  Unread: "Chưa đọc",
  "Unsaved changes": "Thay đổi chưa lưu",
  "Unverified inference: ": "Suy luận chưa xác minh: ",
  Update: "Cập nhật",
  "Update the password you use to sign in.": "Cập nhật mật khẩu bạn dùng để đăng nhập.",
  Updated: "Cập nhật",
  "Updated At": "Thời gian cập nhật",
  "Updates about your work and account will appear here.":
    "Các cập nhật về công việc và tài khoản của bạn sẽ hiển thị tại đây.",
  Updating: "Đang cập nhật",
  "Updating...": "Đang cập nhật...",
  "Updating…": "Đang cập nhật…",
  Upload: "Tải lên",
  "Upload ZIP": "Tải lên file ZIP",
  Uptime: "Thời gian hoạt động",
  "Usage by model": "Mức sử dụng theo mô hình",
  "Usage logs": "Nhật ký sử dụng",
  "Usage logs are unavailable. Check the usage storage and apply migration V23.":
    "Nhật ký sử dụng không khả dụng. Kiểm tra bộ lưu trữ mức sử dụng và áp dụng migration V23.",
  "Use a GitHub repository root URL: https://github.com/owner/repository":
    "Sử dụng URL gốc của kho mã nguồn GitHub: https://github.com/owner/repository",
  "Use selected graph item": "Sử dụng mục đang chọn trên đồ thị",
  "Use the verified account provided for your workspace.":
    "Sử dụng tài khoản đã xác minh được cung cấp cho không gian làm việc của bạn.",
  User: "Người dùng",
  "User Account List": "Danh sách tài khoản người dùng",
  "User Management": "Quản lý người dùng",
  "User accounts": "Tài khoản người dùng",
  Username: "Tên đăng nhập",
  "Users & Roles": "Người dùng & Phân quyền",
  "Validating Compose...": "Đang kiểm tra Docker Compose...",
  "Verification code": "Mã xác thực",
  Version: "Phiên bản",
  "Vibrant C4": "C4 Sắc nét",
  View: "Xem",
  "View AI usage": "Xem mức sử dụng AI",
  "View all notifications": "Xem tất cả thông báo",
  "View details": "Xem chi tiết",
  "View diagram": "Xem sơ đồ",
  "View evidence": "Xem bằng chứng mã nguồn",
  "View findings": "Xem danh sách phát hiện",
  "View full report": "Xem toàn bộ báo cáo",
  "View generated XML source": "Xem mã nguồn XML của sơ đồ",
  "View history": "Xem lịch sử",
  "View in Full Diagram Workspace": "Mở trong Không gian Sơ đồ Đầy đủ",
  "View log output": "Xem nhật ký tiến trình",
  "View source reference": "Xem mã nguồn tham chiếu",
  "View submitted version": "Xem phiên bản đã nộp",
  "Violations found": "Vi phạm kiến trúc phát hiện được",
  "Visible element types": "Các loại phần tử đang hiển thị",
  "Visual UML Sequence Diagram": "Sơ đồ Tuần tự UML Trực quan",
  Warnings: "Cảnh báo",
  "Welcome back": "Chào mừng bạn quay lại",
  "What does this connection mean?": "Kết nối này hoạt động như thế nào?",
  "Whole submission": "Toàn bộ bài nộp",
  "Analyze impact": "Phân tích tác động",
  "3E analyzing…": "Đang phân tích 3E…",
  "Instant 3E Architectural Summary": "Tóm tắt Kiến trúc 3E Tức thì",
  "1. Explain (Role & Responsibilities)": "1. Giải thích (Vai trò & Trách nhiệm)",
  "2. Explore (Source Code & Configuration Evidence)": "2. Khám phá (Bằng chứng Mã nguồn & Cấu hình)",
  "2. Explore (Model Metadata Previews)": "2. Khám phá (Bản xem trước Siêu dữ liệu Mô hình)",
  "View source/config evidence": "Xem bằng chứng mã nguồn/cấu hình",
  "View metadata previews": "Xem siêu dữ liệu mô hình",
  "3. Evaluate (Dependencies & Architectural Risks)": "3. Đánh giá (Phụ thuộc & Rủi ro Kiến trúc)",
  "Generate a persisted explanation verified against model relationships and source excerpts.": "Tạo bản giải thích lưu trữ lâu dài được kiểm chứng theo quan hệ mô hình và trích đoạn mã nguồn.",
  "What is the main architectural role and responsibility of this element?": "Vai trò kiến trúc và trách nhiệm chính của thành phần này là gì?",
  "Which components could be affected if this element changes?": "Những thành phần nào có thể bị ảnh hưởng nếu thành phần này thay đổi?",
  "What coupling risks and assumptions need further verification?": "Những rủi ro liên kết chặt và giả định nào cần được kiểm chứng thêm?",
  "Regenerate explanation": "Tạo lại giải thích",
  "Request explanation": "Yêu cầu giải thích",
  "Why it matters": "Ý nghĩa kiến trúc",
  Workflow: "Quy trình",
  Workspace: "Không gian làm việc",
  "Workspace Members": "Thành viên không gian làm việc",
  "Workspace Overview": "Tổng quan không gian làm việc",
  "Workspace code": "Mã không gian làm việc",
  "Workspace members": "Thành viên lớp học",
  "Workspace name": "Tên lớp học",
  Workspaces: "Lớp học",
  "Workspaces joined": "Lớp học đã tham gia",
  You: "Bạn",
  "You are inspecting historical": "Bạn đang xem Bản sửa đổi lịch sử",
  "You are not enrolled in a class yet. Ask your lecturer for a Passkey.":
    "Bạn chưa ghi danh vào lớp nào. Hãy xin Passkey từ giảng viên.",
  "You have no teaching workspaces yet. Create a class above, then add students by their registered email.":
    "Bạn chưa có lớp học (Workspace) giảng dạy nào. Hãy tạo lớp học ở phía trên, sau đó thêm sinh viên bằng email đã đăng ký.",
  "You have not been added to a class yet. Ask your lecturer to add your registered account email. Students can view assignments and submit work after joining a class.":
    "Bạn chưa được thêm vào lớp học nào. Vui lòng nhờ giảng viên thêm email tài khoản của bạn vào lớp. Sinh viên có thể xem bài tập và nộp bài sau khi tham gia lớp học.",
  "Your account does not have permission to view this page.":
    "Tài khoản của bạn không có quyền xem trang này.",
  "Your activity inbox": "Hộp thư hoạt động của bạn",
  "Your architecture projects": "Các dự án kiến trúc của bạn",
  "Your session is unavailable or has expired. Sign in to continue.":
    "Phiên làm việc đã hết hạn hoặc không khả dụng. Vui lòng đăng nhập lại.",
  "Your session is unavailable. Sign in to continue.":
    "Phiên làm việc của bạn đã hết hạn hoặc không khả dụng. Đăng nhập để tiếp tục.",
  "Your workspace awaits": "Không gian làm việc của bạn",
  "Your workspace will appear here when the data is ready.":
    "Không gian làm việc sẽ hiển thị tại đây khi dữ liệu sẵn sàng.",
  "You’re all caught up": "Bạn đã xem hết thông báo",
  "ZIP archive (up to 100 MB)": "Tệp nén ZIP (tối đa 100 MB)",
  "ZIP upload": "Tải lên file ZIP",
  "Zoom +": "Phóng to +",
  "Zoom -": "Thu nhỏ -",
  "Zoom graph in": "Phóng to đồ thị",
  "Zoom graph out": "Thu nhỏ đồ thị",
  "Zoom in": "Phóng to",
  "Zoom out": "Thu nhỏ",
  "Zoom overview in": "Phóng to tổng quan",
  "Zoom overview out": "Thu nhỏ tổng quan",
  "A class with this code already exists. Choose a different class code.":
    "Mã lớp học này đã tồn tại. Hãy chọn mã lớp khác.",
  "This user is already a member of this class.":
    "Người dùng này đã là thành viên của lớp học.",
  "The class creator cannot be removed from the class.":
    "Không thể xóa người tạo khỏi lớp học.",
  "This class is archived and cannot be modified.":
    "Lớp học này đã được lưu trữ nên không thể chỉnh sửa.",
  "This passkey already exists. Choose a different passkey.":
    "Passkey này đã tồn tại. Hãy chọn passkey khác.",
  "Passkey format is invalid. Use letters, numbers, hyphens (-), or underscores (_).":
    "Định dạng passkey không hợp lệ. Chỉ dùng chữ cái, số hoặc dấu gạch ngang.",
  "Invalid or expired passkey. Check with your lecturer and try again.":
    "Passkey không hợp lệ hoặc đã hết hạn. Hãy kiểm tra lại với giảng viên.",
  "This class has reached its maximum student capacity.":
    "Lớp học này đã đạt số lượng sinh viên tối đa.",
  "You are already enrolled in this class.": "Bạn đã tham gia lớp học này rồi.",
  "Cannot delete a Lab that already has student submissions.":
    "Không thể xóa Lab đã có sinh viên nộp bài.",
  "Published Labs are part of the course roadmap and cannot be deleted.":
    "Lab đã xuất bản nằm trong lộ trình học nên không thể xóa.",
  "A published Lab keeps its pinned reference source.":
    "Lab đã xuất bản không thể thay đổi mã nguồn mẫu đã ghim.",
  "An account with this email already exists.": "Email này đã tồn tại trong hệ thống.",
  "Your session has expired or you are not signed in. Please sign in again to continue.":
    "Phiên đăng nhập đã hết hạn hoặc bạn chưa đăng nhập. Vui lòng đăng nhập lại để tiếp tục.",
  "The request is invalid. Review your selections and try again.":
    "Yêu cầu không hợp lệ. Vui lòng kiểm tra lại lựa chọn và thử lại.",
  "Your session has expired or sign-in is required.":
    "Phiên đăng nhập đã hết hạn hoặc yêu cầu đăng nhập lại.",
  "You do not have permission to perform this action.":
    "Bạn không có quyền truy cập hoặc thực hiện thao tác này.",
  "This resource is no longer available. Refresh your selection.":
    "Tài nguyên này không còn khả dụng. Vui lòng quay lại và chọn lại.",
  "This version has changed. Reload the latest version before saving again.":
    "Phiên bản dữ liệu đã thay đổi ở nơi khác. Hãy tải lại dữ liệu mới nhất trước khi lưu.",
  "Some values could not be accepted. Review the form and try again.":
    "Một số giá trị chưa hợp lệ. Vui lòng kiểm tra lại biểu mẫu và thử lại.",
  "Every module must contain at least one learning item before publishing.":
    "Mỗi học phần phải có ít nhất một nội dung học trước khi công bố.",
  "A learning item links to a Lab outside this class.":
    "Có nội dung đang liên kết tới Lab không thuộc lớp học này.",
  "A Theory lesson is missing its content.": "Có bài Theory chưa có nội dung.",
  "A Quiz must contain at least one question.": "Có Quiz chưa có câu hỏi.",
  "A Quiz question is incomplete or has an invalid answer.":
    "Có câu hỏi Quiz chưa hoàn chỉnh hoặc đáp án không hợp lệ.",
  "A linked Lab Quiz must have a published version.":
    "Quiz liên kết với Lab phải có phiên bản đã công bố.",
  "A Practice item must link to a Lab in this class.":
    "Nội dung Practice phải liên kết với một Lab trong lớp này.",
  "A Studio Practice must use a Lab with Runtime/Studio configured.":
    "Studio Practice phải sử dụng Lab đã cấu hình Runtime/Studio.",
  "The Studio mission is configured, but its Docker runtime topology is not ready. Sync Docker before publishing.":
    "Student Mission đã được cấu hình nhưng Docker runtime topology chưa sẵn sàng. Hãy Sync Docker trước khi công bố.",
  "The Lab Reference Model or pinned source is not ready for publishing.":
    "Reference Model hoặc source được ghim của Lab chưa sẵn sàng để công bố.",
  "Too many requests. Wait a moment before retrying.":
    "Quá nhiều yêu cầu liên tiếp. Vui lòng chờ giây lát rồi thử lại.",
  "The service could not complete this request. Please retry.":
    "Hệ thống chưa thể hoàn tất yêu cầu. Vui lòng thử lại.",
  "The service could not be reached. Check your connection and retry.":
    "Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại.",
  "Enter written feedback before publishing this grade.":
    "Vui lòng nhập nhận xét cho sinh viên trước khi công bố điểm.",
  "Enter revision instructions before returning this submission.":
    "Vui lòng nhập hướng dẫn chỉnh sửa trước khi trả bài.",
  "Enter your written architectural explanation before submitting.":
    "Vui lòng nhập phần giải thích kiến trúc trước khi nộp bài.",
  "Your submission is awaiting Lecturer grading and cannot be replaced until reviewed.":
    "Bài nộp đang chờ Giảng viên chấm điểm nên chưa thể nộp đè cho tới khi có kết quả.",
  "You already have an active Studio Live session running in another Lab. Stop or finish it first.":
    "Bạn đang có một phiên MAVIS Studio khác đang chạy. Hãy kết thúc hoặc hủy phiên đó trước.",
  "Please wait a few seconds before starting another Studio Live session.":
    "Vui lòng chờ vài giây trước khi khởi chạy phiên MAVIS Studio mới.",
  "This Docker action is not enabled for this Lab exercise.":
    "Thao tác Docker này không nằm trong phạm vi cho phép của bài Lab.",
  "Replica count must be between 1 and 3.": "Số lượng replica phải nằm trong khoảng từ 1 đến 3.",
  "Loading workspace…": "Đang tải không gian làm việc…",
  "Loading Studio Live…": "Đang tải Studio Live…",
  "Submit to Assignment →": "Nộp sang bài tập →",
  "Archive this class when the term ends. You can reopen it later.":
    "Lưu trữ lớp học khi kết thúc học kỳ. Bạn có thể mở lại sau.",
  "Zoom to fit": "Căn vừa khung hình",
  "active session": "Phiên đang hoạt động",
  "activity events": "sự kiện hoạt động",
  all: "Tất cả",
  "becomes unavailable": "ngừng hoạt động",
  "code reference(s)": "tham chiếu mã nguồn",
  completed: "hoàn tất",
  "completed (review)": "hoàn tất (cần rà soát)",
  "completed (legacy)": "hoàn tất (mô hình cũ)",
  "elements ·": "phần tử ·",
  failed: "Thất bại",
  "hidden within collapsed containers": "ẩn bên trong container thu gọn",
  "not analyzed": "chưa phân tích",
  "Not analyzed": "Chưa phân tích",
  partial: "Hoàn tất một phần",
  "peer(s)": "phần tử kết nối",
  pending: "đang chờ",
  processing: "Đang xử lý",
  ready: "Sẵn sàng",
  "relationship(s)": "mối quan hệ",
  relationships: "mối quan hệ",
  "relationships verified via OpenTelemetry traces are highlighted in solid emerald green on the graph. Click any green edge to inspect its runtime trace evidence.":
    "mối quan hệ đã được xác thực qua OpenTelemetry Trace đang được tô nổi bật bằng màu xanh ngọc đậm trên đồ thị. Nhấp vào cạnh màu xanh để xem bằng chứng Runtime Trace.",
  running: "đang chạy",
  "to inspect infrastructure and source evidence":
    "để kiểm tra bằng chứng cấu hình hạ tầng và mã nguồn",
  "underlying relationships": "mối quan hệ cơ sở",
  "visible connections ·": "kết nối hiển thị ·",
  "⚡ Fill Sample Steps": "⚡ Điền nhanh kịch bản mẫu",
  "✓ Runtime configuration saved successfully!": "✓ Đã lưu cấu hình Runtime thành công!",
  "✦ Explore": "✦ Khám phá",
  "💥 OUTAGE": "💥 GIÁN ĐOẠN",
  "🔴 Unavailable": "🔴 Bị sập / Ngừng hoạt động",
  "🔵 Downstream dependencies": "🔵 Phụ thuộc hạ nguồn (DB / Queue / Service được gọi)",
  "🚀 Create & Approve Run": "🚀 Tạo & Chạy kiểm thử ngay",
  "🟠 Direct impact (1 hop)": "🟠 Ảnh hưởng trực tiếp (1 chặng)",
  "🟡 Indirect impact (2+ hops)": "🟡 Ảnh hưởng dây chuyền (2+ chặng)",
  "System Context": "Sơ đồ Ngữ cảnh Hệ thống (System Context)",
  Container: "Sơ đồ Container",
  Sequence: "Sơ đồ Tuần tự (Sequence)",
  Class: "Sơ đồ Lớp (Class)",
  Deployment: "Sơ đồ Triển khai (Deployment)",
  "State Machine": "Sơ đồ Máy trạng thái (State Machine)",
  "No items in this scope": "Không có mục nào trong phạm vi này",
  "Loading local draw.io editor…": "Đang tải trình chỉnh sửa sơ đồ Draw.io…",
  "Loading local draw.io editor...": "Đang tải trình chỉnh sửa sơ đồ Draw.io…",
  "Local draw.io has not connected. Start it with docker compose -f compose.drawio.yml up -d, then retry.":
    "Chưa kết nối được container Draw.io cục bộ (cổng 8090). Bạn có thể bấm Dùng Draw.io Trực tuyến hoặc Xem nhanh SVG.",
  "Ready to edit": "Sẵn sàng chỉnh sửa",
  "Unsaved edits · click Save to persist": "Có thay đổi chưa lưu · bấm Lưu để ghi nhận",
  "Theme applied · click Save to persist": "Đã đổi chủ đề màu · bấm Lưu để ghi nhận",
  "Relayout applied · click Save to persist": "Đã sắp xếp lại bố cục · bấm Lưu để ghi nhận",
  "Only explicit model actors and declared dependencies are shown; no roles are inferred from endpoint or entity names.":
    "Chỉ hiển thị các tác nhân (Actor) và phụ thuộc đã được xác nhận rõ ràng trong mô hình; không tự suy diễn vai trò từ tên Endpoint hay thực thể.",
  "Only known external dependencies are shown. Internal services and infrastructure stay inside the system.":
    "Chỉ hiển thị các phụ thuộc bên ngoài đã xác định. Các Service nội bộ và hạ tầng nằm bên trong ranh giới hệ thống.",
  "System boundary only: this analysis has no identified actors or external systems. Add confirmed context in draw.io; no actors have been invented.":
    "Chỉ hiển thị ranh giới hệ thống: bản phân tích này chưa có tác nhân hoặc hệ thống ngoài nào được xác nhận.",
  "LEARNING & ANALYSIS": "HỌC TẬP & PHÂN TÍCH",
  "PROJECT WORKSPACE": "KHÔNG GIAN DỰ ÁN",
  EXPLANATIONS: "GIẢI THÍCH",
  "PROFILE INFORMATION": "THÔNG TIN HỒ SƠ",
  "CHANGE PASSWORD": "ĐỔI MẬT KHẨU",
  "Project overview": "Tổng quan dự án",
  All: "Tất cả",
  unknown: "Không xác định",
  "Stay up to date with your assignments, projects and account.":
    "Cập nhật kịp thời bài Lab, dự án kiến trúc và tài khoản của bạn.",
  "Stay informed about graded submissions, course updates, and system alerts.":
    "Cập nhật kịp thời kết quả chấm bài, nội dung khóa học và cảnh báo hệ thống.",
  Pass: "Đạt",
  PASS: "Đạt",
  READY: "Sẵn sàng",
  PASSED: "Đạt",
  LOCKED: "Đang khóa",
  VERIFIED: "Đã xác minh",
  INFO: "Thông tin",
  Info: "Thông tin",
  WARNING: "Cảnh báo",
  ERROR: "Lỗi",
  PUBLISHED: "Đã xuất bản",
  DRAFT: "Bản nháp",
  ACTIVE: "Đang hoạt động",
  STATIC_CODE: "Mã nguồn tĩnh",
  "HTTP Test Scenario Builder": "Trình dựng kịch bản kiểm thử HTTP",
  "Test Flow": "Luồng kiểm thử (Test Flow)",
  "Scenario Flow Summary": "Tóm tắt luồng kịch bản kiểm thử",
  Regenerate: "Tạo lại kịch bản",
  "Generating...": "Đang tạo...",
  "Generating…": "Đang tạo…",
  "Synthesizing end-to-end test flow & variable bindings...":
    "Đang tổng hợp luồng kiểm thử toàn trình & liên kết biến...",
  "Service Chain": "Chuỗi gọi Service",
  "Confirm & Run in Step 3": "Xác nhận & Chạy ở Bước 3",
  "Confirm & Run in Step 3 →": "Xác nhận & Chạy ở Bước 3 →",
  "← Step 1": "← Bước 1",
  "↺ Reset": "↺ Đặt lại",
  "Auth & User Identity Flow": "Luồng Xác thực & Định danh Người dùng",
  "Auth & User Identity": "Xác thực & Định danh Người dùng",
  "Auth & Identity": "Xác thực & Định danh",
  "Catalog & Inventory Flow": "Luồng Danh mục & Kho hàng",
  "Catalog & Inventory": "Danh mục & Kho hàng",
  "Catalog & Inventory / Coupons": "Danh mục, Kho hàng & Mã giảm giá",
  "Order, Cart & Coupon Checkout Flow": "Luồng Giỏ hàng, Mã giảm giá & Đặt hàng",
  "Order, Cart & Coupon Flow": "Luồng Đơn hàng, Giỏ hàng & Mã giảm giá",
  "Order & Coupon Checkout": "Đặt hàng & Mã giảm giá",
  "Order & Coupon": "Đơn hàng & Mã giảm giá",
  "Order & Payment Verification": "Xác minh Đơn hàng & Thanh toán",
  "Payment & Billing Flow": "Luồng Thanh toán & Hóa đơn",
  "Payment & Checkout URL Flow": "Luồng Thanh toán & Cổng Checkout",
  "Payment & Checkout": "Thanh toán & Checkout",
  "Payment & Billing": "Thanh toán & Hóa đơn",
  "Notification & Messaging Flow": "Luồng Thông báo & Sự kiện",
  "Notification & Messaging": "Thông báo & Sự kiện",
  Notification: "Thông báo",
  "Core Business API Flow": "Luồng Nghiệp vụ Chính",
  "Core Business": "Nghiệp vụ Chính",
  "Service Discovery & Health": "Khám phá Dịch vụ & Sức khỏe",
  "Discovery / Health": "Khám phá / Sức khỏe",
  "Cleanup & Compensation": "Dọn dẹp & Hoàn tác",
  "Health & Readiness": "Sức khỏe & Sẵn sàng",
  "Read-Only Smoke & Health Flow (GET only)": "Luồng Kiểm tra Nhanh & Sức khỏe (Chỉ gọi GET)",
  "Edge-Case, Status & Compensation Flow": "Luồng Ngoại lệ, Trạng thái & Hoàn tác",
  "Custom Focus (Describe your own flow...)": "Tùy chỉnh luồng kiểm thử (Tự mô tả luồng...)",
  "Describe a custom flow or edge case to test and press Enter...":
    "Mô tả luồng nghiệp vụ hoặc trường hợp biên cần kiểm thử rồi nhấn Enter...",
  "Auto-generated Architecture Verification Scenario": "Kịch bản Xác thực Kiến trúc Tự động",
  "End-to-End Business Journey Verification": "Kịch bản Xác thực Luồng Nghiệp vụ Toàn trình",
  "Auth & User Identity Verification Scenario": "Kịch bản Xác thực & Định danh Người dùng",
  "Catalog & Inventory Verification Scenario": "Kịch bản Xác thực Danh mục & Kho hàng",
  "Order, Cart, Coupon Checkout & Payment Scenario":
    "Kịch bản Giỏ hàng, Mã giảm giá, Đặt hàng & Thanh toán",
  "Payment & Billing Verification Scenario": "Kịch bản Xác thực Thanh toán & Hóa đơn",
  "Notification & Messaging Verification Scenario": "Kịch bản Xác thực Thông báo & Sự kiện",
  "Read-Only Smoke & Health Verification Scenario": "Kịch bản Kiểm tra Nhanh & Sức khỏe (Chỉ đọc)",
  "Admin & Compensating Workflow Scenario": "Kịch bản Quản trị & Luồng Hoàn tác",
  "Checkout Fulfillment with Inventory and Payment Verification":
    "Hoàn tất Đặt hàng kèm Xác minh Tồn kho và Thanh toán",
  "Authenticated Checkout with Coupon and Inventory Deduction":
    "Đặt hàng có Xác thực kèm Mã giảm giá và Trừ tồn kho",
  "Customer Checkout with Coupon and Inventory Deduction":
    "Khách đặt hàng kèm Mã giảm giá và Trừ tồn kho",
  "Project Workspace": "Không gian làm việc dự án",
  INSIGHTS: "THÔNG TIN CHI TIẾT",
  PROJECT: "DỰ ÁN",
  ARCHITECTURE: "KIẾN TRÚC",
  ANALYSIS: "PHÂN TÍCH",
  RUNTIME: "KIỂM THỬ RUNTIME",
  WORKSPACE: "KHÔNG GIAN LÀM VIỆC",
  "CLASS WORKSPACE": "KHÔNG GIAN LỚP HỌC",
  "ACCOUNT & SECURITY": "TÀI KHOẢN & BẢO MẬT",
  "APPEARANCE PREFERENCES": "TÙY CHỌN GIAO DIỆN",
  "ROLE PERMISSIONS & QUICK ACCESS": "QUYỀN VAI TRÒ & TRUY CẬP NHANH",
  "Import new project": "Nhập dự án mới",
  "Link original GitHub repository": "Liên kết kho GitHub gốc",
  "Enter a repository URL first": "Nhập đường dẫn kho trước",
  "Loading branches…": "Đang tải danh sách nhánh…",
  "Branches unavailable": "Không có sẵn danh sách nhánh",
  "Leave empty for the latest commit on the selected branch. A SHA overrides the branch selection.":
    "Để trống để lấy commit mới nhất trên nhánh đã chọn. SHA sẽ ghi đè lựa chọn nhánh.",
  "Choose a non-empty ZIP up to 100 MB.":
    "Vui lòng chọn tệp ZIP hợp lệ không rỗng và tối đa 100 MB.",
  "Select a ZIP file containing project source code (e.g. Java, Spring, microservices). Maximum file size is 100 MB.":
    "Chọn tệp ZIP chứa mã nguồn dự án (ví dụ Java, Spring, microservices). Dung lượng tối đa 100 MB.",
  "Snapshot imported. Retry analysis will reuse this snapshot and the same request key.":
    "Đã nhập bản chụp. Thử lại phân tích sẽ tái sử dụng bản chụp này cùng mã yêu cầu tương ứng.",
  "Project created. Retry will import into the same project; its name and repository are now fixed.":
    "Đã tạo dự án. Thử lại sẽ nhập vào cùng dự án; tên và kho lưu trữ hiện đã được cố định.",
  "Retry import & analyze": "Thử lại nhập & phân tích",
  "Import & analyze": "Nhập & phân tích",
  "Worker:": "Worker:",
  "Standalone Shared Workbench": "Không gian MAVIS Studio dùng chung (Độc lập)",
  "Use this shared MAVIS Studio directly without stepping through course labs or quizzes. Design topologies, drag & drop scaling actions, inject faults, or attach to any live Docker session.":
    "Vào thẳng MAVIS Studio dùng chung mà không cần đi qua từng bước bài tập hay quiz. Thiết kế cấu trúc 2D/3D, kéo thả nhân bản 1 → 3 instance, tiêm lỗi hoặc gắn vào phiên Docker thực tế.",
  "Interactive Studio Sandbox (Instant)": "Sandbox Studio tương tác tức thì",
  "Connect Live Docker Session": "Kết nối phiên Docker thực tế",
  "Select active or recent runtime session": "Chọn phiên chạy Docker đang mở hoặc gần đây",
  "No live Docker sessions found": "Chưa có phiên chạy Docker trực tiếp nào",
  "Switch to Instant Sandbox Builder": "Chuyển sang chế độ Sandbox dựng sẵn tức thì",
  "No live Docker session is currently active. Switch to Interactive Studio Sandbox above to test 2D/3D scaling and fault injection immediately.":
    "Hiện chưa có phiên Docker trực tiếp nào đang mở. Hãy chuyển sang chế độ Sandbox Studio tương tác ở trên để test kéo thả 2D/3D và nhân bản 1 → 3 ngay lập tức.",
  "Architecture Preset Template": "Mẫu kiến trúc dự án dựng sẵn (Template)",
  "Custom Studio Block Builder & Chaos Controls": "Trình thêm khối 3D tùy chỉnh & Chaos Monkey",
  "Block name": "Tên khối Service / DB",
  "3D Archetype": "Loại khối 3D",
  "Add Block": "Thêm khối",
  "Reset cluster": "Khôi phục mặc định",
  "snapshots captured": "bản chụp đã lưu",
  "Open Standalone MAVIS Studio": "Mở MAVIS Studio độc lập",
  "Open MAVIS Studio": "Mở MAVIS Studio",
  "Exit Studio": "Thoát Studio về Web",
  "Drag onto any 3D/2D block or click to apply to":
    "Kéo thả vào khối 3D/2D hoặc bấm để áp dụng cho",
  "3D Block Library (Add Node)": "Thư viện khối 3D (Thêm Node)",
  "Resilience & Chaos": "Tiêm lỗi & Chaos Monkey",
  "Chaos Monkey (Kill Random)": "Chaos Monkey (Dừng ngẫu nhiên)",
  "Cluster Nodes": "Danh sách khối trong cụm",
  "Direct Replica & Fault Control": "Điều khiển số bản sao & Lỗi",
  "Architecture & Scaling Explanation": "Giải thích Kiến trúc & Tác động nhân bản",
  "503 / CIRCUIT OPEN — Service Unavailable": "503 / NGẮT MẠCH — Service ngừng hoạt động",
  "Static Dependency Blast Radius": "Bán kính ảnh hưởng phụ thuộc (Blast Radius)",
  "Learning workspace": "Không gian học tập",
  "Curriculum & Labs": "Giáo trình & Bài Lab",
  "System Overview": "Tổng quan hệ thống",
  "Studio": "Studio",
  "Studio Setup": "Cấu hình Studio",
  "Governance & Audit": "Quản trị & Nhật ký",
  "My Grades & Submissions": "Điểm & Bài nộp",
  "Back to home": "Quay lại trang chủ",
  "Explore your architecture, trace dependencies, and make changes with the source evidence in view.":
    "Khám phá kiến trúc, lần theo các phụ thuộc và kiểm chứng tác động thay đổi với bằng chứng mã nguồn rõ ràng.",
  "Email verified. You can sign in now.": "Email đã được xác minh. Bạn có thể đăng nhập ngay.",
  "Password updated. Sign in with your new password.":
    "Mật khẩu đã được cập nhật. Hãy đăng nhập bằng mật khẩu mới.",
  "You’re signed out.": "Bạn đã đăng xuất.",
  "You're signed out.": "Bạn đã đăng xuất.",
  "Experience": "Trải nghiệm",
  "Static C1–C3 & AI": "Kiến trúc tĩnh C1–C3 & AI",
  "Theory & Module Quiz": "Lý thuyết & Trắc nghiệm",
  "Live Runtime View": "Trực quan Runtime thật",
  "MAVIS Studio & Submit": "MAVIS Studio & Nộp bài",
  "Every required snapshot must exceed 5.0 / 10 to unlock the next Lab.":
    "Mọi Snapshot bắt buộc phải đạt trên 5.0 / 10 để tự động mở khóa bài Lab tiếp theo.",
  "Overall written evaluation is required before publishing grades.":
    "Bắt buộc nhập nhận xét tổng thể trước khi công bố kết quả chấm điểm.",
  "Modules": "Học phần",
  "Labs": "Bài Lab",
  "Grades": "Chấm điểm",
  "Overview & Setup": "Tổng quan & Khởi tạo",
  "Curriculum & Materials": "Đề cương & Học liệu",
  "Grading & Gradebook": "Chấm bài & Bảng điểm",
  "Students & Access": "Sinh viên & Phân quyền",
  "Responding to authenticated requests.": "Phản hồi ổn định với các yêu cầu đã xác thực.",
  "Connection validation succeeded.": "Kiểm tra kết nối cơ sở dữ liệu thành công.",
  "Readiness endpoint responded successfully.": "Điểm kiểm tra sẵn sàng phản hồi thành công.",
  "Storage volume is accessible.": "Ổ lưu trữ có thể truy cập bình thường.",
  "Connection validation failed.": "Kiểm tra kết nối cơ sở dữ liệu thất bại.",
  "Database connection could not be validated.": "Không thể xác minh kết nối cơ sở dữ liệu.",
  "Check database availability and connection settings.": "Kiểm tra trạng thái cơ sở dữ liệu và cấu hình kết nối.",
  "Worker is disabled in server configuration.": "Worker phân tích đang được tắt trong cấu hình máy chủ.",
  "Enable the Worker before starting analysis that requires it.": "Bật Worker phân tích trước khi chạy các tác vụ yêu cầu Worker.",
  "Worker readiness could not be reached.": "Không thể kết nối tới điểm kiểm tra sẵn sàng của Worker.",
  "Check Worker availability and its readiness diagnostics.": "Kiểm tra trạng thái Worker và thông tin chẩn đoán kết nối.",
  "Check Worker connectivity and readiness diagnostics.": "Kiểm tra kết nối mạng tới Worker và thông tin chẩn đoán.",
  "Less than 10% of the storage volume is available.": "Dung lượng ổ lưu trữ khả dụng còn dưới 10%.",
  "Review retained uploads and artifacts before running more jobs.": "Dọn bớt tệp tải lên và tài nguyên cũ trước khi chạy thêm tác vụ.",
  "Storage volume could not be measured.": "Không thể đo dung lượng ổ lưu trữ.",
  "Check the configured upload directory and filesystem permissions.": "Kiểm tra thư mục lưu trữ đã cấu hình và quyền truy cập tệp.",
  "GitHub API is reachable.": "Kết nối tới GitHub API ổn định.",
  "Gemini API key verified.": "Khóa Gemini API đã được xác thực.",
  "Local Docker daemon is unreachable on the backend host.": "Không thể kết nối Docker trên máy chủ xử lý.",
  "Control-plane Docker unreachable: lab image builds unavailable.": "Không thể kết nối Docker trên máy chủ điều phối: chưa thể build image Lab.",
  "No remote worker poll received yet in REMOTE_WORKER mode.": "Chưa nhận được tín hiệu kết nối nào từ máy chủ Worker từ xa.",
  "Explicit gVisor runtime (runsc) is configured but not installed on host. Install gVisor on the Runner host to enable sandbox execution.":
    "Runtime gVisor (runsc) đang được cấu hình nhưng chưa cài đặt trên máy chủ Runner.",
  "gVisor (runsc) not installed on host — running in hardened runc mode. Install gVisor on the Runner host to enable kernel isolation.":
    "Chưa cài gVisor (runsc) trên máy chủ — đang chạy ở chế độ runc tăng cường bảo mật.",
  "Application API": "API Ứng dụng",
  "Backend process and its configured dependencies; host-wide metrics and workload Runner are not probed.":
    "Tiến trình máy chủ và các dịch vụ phụ thuộc đã cấu hình; chỉ số toàn máy chủ và Runner thực thi không được thăm dò ở đây.",
  "gVisor (runsc) not installed on host — running in hardened runc mode. Run sudo bash /opt/mavis/deploy/install-gvisor.sh to enable Stage 3 kernel isolation.":
    "gVisor (runsc) chưa được cài trên máy chủ — đang chạy ở chế độ runc tăng cường bảo mật. Chạy sudo bash /opt/mavis/deploy/install-gvisor.sh để bật cách ly nhân Stage 3.",
  "Explicit gVisor runtime (runsc) is configured but not installed on host. Run: sudo bash /opt/mavis/deploy/install-gvisor.sh":
    "Runtime gVisor (runsc) được cấu hình tường minh nhưng chưa cài trên máy chủ. Chạy: sudo bash /opt/mavis/deploy/install-gvisor.sh",
  "Backend API": "API Máy chủ (Backend)",
  PostgreSQL: "Cơ sở dữ liệu PostgreSQL",
  "Analysis Worker": "Worker Phân tích",
  "File Storage": "Lưu trữ tệp tin",
  "Live infrastructure checks · refresh every 30 seconds":
    "Kiểm tra hạ tầng trực tiếp · tự động làm mới mỗi 30 giây",
  "Core services are responding": "Các dịch vụ cốt lõi đang hoạt động ổn định",
  "Attention required": "Cần kiểm tra hạ tầng",
  "Some checks are unavailable": "Một số dịch vụ kiểm tra chưa khả dụng",
  "Authenticated request served": "Đã phục vụ yêu cầu xác thực",
  "Filesystem / configuration check": "Kiểm tra hệ thống tệp / cấu hình",
  "Manage accounts": "Quản lý tài khoản",
  "Since the application process started": "Tính từ lúc khởi động tiến trình ứng dụng",
  "Not measured": "Chưa đo",
  "Upload volume": "Ổ lưu trữ tải lên",
  "Active Lecturers": "Giảng viên hoạt động",
  "Active Students": "Sinh viên hoạt động",
  "Locked Accounts": "Tài khoản bị khóa",
  "Guided Labs": "Bài Lab hướng dẫn",
  "Execution Profiles": "Hồ sơ thực thi Runtime",
  "Live Sessions & Force-Stop": "Phiên chạy thực tế & Dừng khẩn cấp",
  "AI Quotas & Integrations": "Hạn mức AI & Tích hợp",
  "Latest 50 sessions returned by the server": "50 phiên gần nhất máy chủ trả về",
  "Not applicable": "Không áp dụng",
  NOT_APPLICABLE: "Không áp dụng",
  "Not required": "Không yêu cầu",
  NOT_REQUIRED: "Không yêu cầu",
  "Inspect session details": "Xem chi tiết phiên",
  "Force Stop": "Dừng khẩn cấp",
  "Manage access, pending activations, and teaching roles with 1-click updates.":
    "Quản lý quyền truy cập, tài khoản chờ kích hoạt và vai trò giảng dạy chỉ với 1 chạm.",
  "Provision Active User Account": "Cấp tài khoản người dùng mới",
  "Create Account": "Tạo tài khoản",
  "Close form": "Đóng biểu mẫu",
  "All Users": "Tất cả người dùng",
  Lecturers: "Giảng viên",
  Students: "Sinh viên",
  "Pending Activation": "Chờ kích hoạt",
  "Profile changes affect new runtime sessions. Review limits before enabling a profile.":
    "Thay đổi hồ sơ sẽ áp dụng cho các phiên Runtime mới. Hãy kiểm tra kỹ giới hạn tài nguyên trước khi bật.",
  "Review resource limits before saving.": "Kiểm tra kỹ giới hạn tài nguyên trước khi lưu.",
  "Requesting…": "Đang gửi yêu cầu…",
  "This prepared service is not marked canScale in the assigned topology.":
    "Service chuẩn bị sẵn này chưa được đánh dấu cho phép mở rộng (canScale) trong cấu trúc bài Lab.",
  Before: "Trước",
  After: "Sau",
  "Drag to connect to another service": "Kéo để kết nối tới service khác",
  "Waiting for telemetry": "Đang chờ dữ liệu telemetry",
  "Disconnect selected wire": "Ngắt kết nối đường dây đang chọn",
  "Observed at": "Ghi nhận lúc",
  Network: "Mạng",
  "Captured spans": "Span đã ghi nhận",
  "Studio sound effects": "Hiệu ứng âm thanh Studio",
  "Mute Studio sounds": "Tắt âm thanh Studio",
  "Enable Studio sounds": "Bật âm thanh Studio",
  "Studio volume settings": "Cài đặt âm lượng Studio",
  "Effects volume": "Âm lượng hiệu ứng",
  "Preview sound": "Nghe thử âm thanh",
  "Expand telemetry panel": "Mở rộng bảng telemetry",
  "Collapse telemetry panel": "Thu gọn bảng telemetry",
  "Snapshot nodes": "Các node trong ảnh chụp",
  "Snapshot connections": "Các kết nối trong ảnh chụp",
  "Node name": "Tên node",
  "Double-click to rename node": "Nhấp đúp để đổi tên node",
  "Clone node · Ctrl+C then Ctrl+V": "Nhân bản node · Ctrl+C rồi Ctrl+V",
  "Could not freeze or save Studio topology.": "Không thể khóa hoặc lưu cấu trúc Studio.",
  "Studio Live session failed on Runner. Check diagnostics or click Run to retry.":
    "Phiên Studio Live gặp sự cố trên máy chủ Runner. Hãy kiểm tra chẩn đoán ở Terminal hoặc bấm Chạy để mở phiên mới.",
  "Execution profile must be a valid JSON object.":
    "Cấu hình thực thi (Profile) phải là một đối tượng JSON hợp lệ.",
  "Enter at least one valid HTTP step JSON object.":
    "Vui lòng nhập ít nhất một bước kiểm thử HTTP dưới dạng JSON hợp lệ.",
  "Create scenario": "Tạo kịch bản",
  "Scenario execution failed; review step diagnostics and retry.":
    "Kịch bản chạy kiểm thử thất bại; hãy kiểm tra chi tiết từng bước bên dưới và thử lại.",
  "No scenario steps recorded for this session.":
    "Chưa ghi nhận bước kịch bản HTTP nào cho phiên chạy này.",
  "Session cancelled": "Phiên đã hủy",
  "Session timed out": "Phiên hết thời gian",
  "Scenario verification failed (HTTP expectation mismatch)":
    "Kịch bản kiểm thử thất bại (mã phản hồi HTTP không khớp kỳ vọng)",
  "Execution did not pass all assertions, though captured spans were preserved below.":
    "Quá trình chạy chưa đạt toàn bộ tiêu chí kiểm thử, nhưng các span trace thu được vẫn được lưu bên dưới.",
  "No observed trace spans were captured; no synthetic trace was generated.":
    "Chưa thu thập được OpenTelemetry span nào; hệ thống không tự tạo trace giả lập.",
  "Captured OpenTelemetry spans from executed steps are shown below (held non-promoted so your baseline latest model remains protected).":
    "Các OpenTelemetry span ghi nhận được từ những bước đã chạy được hiển thị bên dưới (tạm giữ riêng để bảo vệ mô hình chuẩn hiện tại).",
  "Because no OpenTelemetry spans were recorded, the topology below shows only the PLANNED workflow without invented latency or status.":
    "Do chưa có OpenTelemetry span nào được ghi nhận, sơ đồ bên dưới chỉ hiển thị luồng dự kiến mà không bịa độ trễ hay trạng thái giả.",
  "Runner Diagnostics": "Chẩn đoán từ Runner",
  "Runtime configuration": "Cấu hình Runtime",
  ...PUBLIC_ERROR_VI_DICTIONARY,
};

export const PATTERN_REPLACEMENTS: Array<[RegExp, string]> = [
  [/^Readiness check returned HTTP (\d+)\.$/i, "Điểm kiểm tra sẵn sàng không phản hồi thành công (mã $1)."],
  [
    /^Host free disk space is low \((\d+) MiB free; threshold (\d+) MiB\)\.$/i,
    "Dung lượng đĩa trống máy chủ thấp (còn $1 MiB; ngưỡng cảnh báo $2 MiB).",
  ],
  [
    /^Remote worker heartbeat is stale \((\d+)s since last poll; threshold (\d+)s\)\.$/i,
    "Tín hiệu từ Worker từ xa bị trễ ($1 giây chưa phản hồi; ngưỡng $2 giây).",
  ],
  [
    /^Oldest queued Studio session has waited (\d+)s \(threshold (\d+)s\)\.$/i,
    "Phiên Studio chờ lâu nhất đã đợi $1 giây (ngưỡng $2 giây).",
  ],
  [
    /^Full End-to-End Architecture Flow \((\d+) services?\)$/i,
    "Luồng Kiến trúc Toàn trình End-to-End ($1 service)",
  ],
  [/^(.+) Workflow \((.+)\)$/i, "Luồng nghiệp vụ $1 ($2)"],
  [/^(\d+) steps? · (\d+) services?$/i, "$1 bước · $2 service"],
  [/^Flow Groups \((\d+) groups? · (\d+) steps?\)$/i, "Nhóm Luồng Nghiệp vụ ($1 nhóm · $2 bước)"],
  [/^HTTP Steps \((\d+)\)$/i, "Các bước gọi HTTP ($1)"],
  [/^(\d+) runnable apps?$/i, "$1 ứng dụng chạy được"],
  [/^(\d+) env vars?$/i, "$1 biến môi trường"],
  [
    /^Automatically synthesized (\d+) causal test steps covering (\d+) of (\d+) runnable services discovered in Step 1\. Review and confirm below before running\.$/i,
    "Đã tự động tổng hợp $1 bước kiểm thử theo trình tự nhân quả, bao phủ $2/$3 service chạy được phát hiện ở Bước 1. Vui lòng xem lại và xác nhận bên dưới trước khi chạy.",
  ],
  [
    /^Entry\/upstream call ([A-Z]+) (\/\S*) on ([A-Za-z0-9_.-]+) to fan out cross-service OpenTelemetry traces\.$/i,
    "Gọi đầu vào $1 $2 trên $3 để lan tỏa OpenTelemetry trace liên service.",
  ],
  [
    /^Verify ([A-Z]+) (\/\S*) on ([A-Za-z0-9_.-]+) to capture cross-service OpenTelemetry traces\.$/i,
    "Xác minh $1 $2 trên $3 để thu thập OpenTelemetry trace liên service.",
  ],
  [
    /^Verify ([A-Z]+) (\/\S*) on ([A-Za-z0-9_.-]+) \(detected from (.+)\)\.$/i,
    "Xác minh $1 $2 trên $3 (phát hiện từ $4).",
  ],
  [
    /^Ensure end-to-end trace coverage reaches ([A-Za-z0-9_.-]+)\.?$/i,
    "Đảm bảo độ phủ trace toàn trình đi tới $1.",
  ],
  [
    /^Showing (\d+) extracted\/designed classifiers in the selected scope\. Missing client or model types require inspecting this revision\'s extracted metadata; they are not invented from field names\.$/i,
    "Đang hiển thị $1 Classifier được trích xuất/thiết kế trong phạm vi đã chọn. Các kiểu dữ liệu chưa rõ cần được kiểm tra từ siêu dữ liệu của phiên bản này chứ không tự suy diễn từ tên trường.",
  ],
  [
    /^Showing (\d+) recognized service containers, including infrastructure and isolated services\. (\d+) lower-level element\(s\) and (\d+) relationship\(s\) are outside this view\. Startup dependencies are shown in Deployment; configuration across profiles is declared, not observed runtime traffic\.$/i,
    "Đang hiển thị $1 Service Container đã nhận diện (bao gồm cả hạ tầng và các Service độc lập). Có $2 phần tử mức thấp và $3 mối quan hệ nằm ngoài góc nhìn này. Phụ thuộc khởi động được hiển thị ở sơ đồ Triển khai; cấu hình giữa các profile là khai báo tĩnh, không phải lưu lượng thực tế lúc chạy.",
  ],
  [
    /^The analysis declares (\d+) HTTP entrypoint component\(s\), but no external caller or actor is established by this model; the context shows the system alone and callers require review\.$/i,
    "Kết quả phân tích ghi nhận $1 thành phần HTTP Entrypoint, nhưng chưa xác định được tác nhân hoặc hệ thống gọi từ bên ngoài; sơ đồ ngữ cảnh hiện chỉ hiển thị hệ thống nội bộ và cần rà soát thêm các bên gọi.",
  ],
  [/^(\d+) items?$/i, "$1 mục"],
  [/^My Projects \((\d+)\)$/i, "Dự án của tôi ($1)"],
  [/^My Workspaces \((\d+)\)$/i, "Không gian làm việc của tôi ($1)"],
  [/^Run ([a-f0-9]+) · Snapshot ([a-f0-9]+)$/i, "Lần chạy $1 · Bản chụp $2"],
  [/^Run (.+) · Snapshot (.+)$/i, "Lần chạy $1 · Bản chụp $2"],
  [/^All Relationships \((\d+)\)$/i, "Tất cả mối quan hệ ($1)"],
  [/^Filter Runtime Calls Only \((\d+)\)$/i, "Chỉ xem kết nối Runtime ($1)"],
  [/^⚡ Filter Runtime Calls Only \((\d+)\)$/i, "⚡ Chỉ xem kết nối Runtime ($1)"],
  [/^⚡ Showing Only Runtime Calls$/i, "⚡ Đang chỉ xem kết nối Runtime"],
  [/^Updated (.+)$/i, "Cập nhật lúc $1"],
  // Numbers & Versions
  [/^Revision (\d+)$/i, "Phiên bản $1"],
  [/^→ Revision (\d+)$/i, "→ Phiên bản $1"],
  [/^Snapshot #(\d+)$/i, "Bản chụp #$1"],
  [/^Snapshots \((\d+)\)$/i, "Bản chụp ($1)"],
  [/^History \((\d+)\)$/i, "Lịch sử ($1)"],
  [/^Model revision (\d+)$/i, "Mô hình phiên bản $1"],
  [/^Step (\d+) of (\d+)(?:: (.+))?$/i, "Bước $1 / $2: $3"],
  [/^Step (\d+): (.+)$/i, "Bước $1: $2"],
  [/^Page (\d+) of (\d+)$/i, "Trang $1 / $2"],
  [/^Showing (\d+) to (\d+) of (\d+) results$/i, "Hiển thị $1 đến $2 trong tổng số $3 kết quả"],
  [/^Showing (\d+) to (\d+) of (\d+)$/i, "Hiển thị $1 đến $2 trong $3"],

  // Quantities & Counts
  [/^(\d+) of (\d+) selected$/i, "Đã chọn $1 / $2"],
  [/^(\d+) selected$/i, "Đã chọn $1"],
  [/^(\d+) element\(s\)$/i, "$1 phần tử"],
  [/^(\d+) connection\(s\)$/i, "$1 kết nối"],
  [/^(\d+) relationship\(s\)$/i, "$1 mối quan hệ"],
  [/^(\d+) service\(s\)$/i, "$1 service"],
  [/^(\d+) container\(s\)$/i, "$1 container"],
  [/^(\d+) member\(s\)$/i, "$1 thành viên"],
  [/^(\d+) student\(s\)$/i, "$1 sinh viên"],
  [/^(\d+) assignment\(s\)$/i, "$1 bài tập"],
  [/^(\d+) submission\(s\)$/i, "$1 bài nộp"],
  [/^(\d+) job\(s\)$/i, "$1 tiến trình"],
  [/^(\d+) file\(s\)$/i, "$1 file"],
  [/^(\d+) item\(s\)$/i, "$1 mục"],
  [/^(\d+) finding\(s\)$/i, "$1 phát hiện quy tắc"],
  [/^(\d+) code reference\(s\)$/i, "$1 vị trí trong code"],
  [/^(\d+) saved · (\d+) preview(?:s)?$/i, "$1 đã lưu · $2 xem trước"],
  [
    /^(\d+) elements within the potential blast radius$/i,
    "$1 phần tử nằm trong bán kính ảnh hưởng",
  ],

  // Time ago
  [/^(\d+) second(?:s)? ago$/i, "$1 giây trước"],
  [/^(\d+) minute(?:s)? ago$/i, "$1 phút trước"],
  [/^(\d+) hour(?:s)? ago$/i, "$1 giờ trước"],
  [/^(\d+) day(?:s)? ago$/i, "$1 ngày trước"],
  [/^(\d+) week(?:s)? ago$/i, "$1 tuần trước"],
  [/^(\d+) month(?:s)? ago$/i, "$1 tháng trước"],
  [/^(\d+) year(?:s)? ago$/i, "$1 năm trước"],

  // Labeled values
  [/^Created: (.+)$/i, "Thời gian tạo: $1"],
  [/^Updated: (.+)$/i, "Cập nhật lúc: $1"],
  [/^Status: (.+)$/i, "Trạng thái: $1"],
  [/^Role: (.+)$/i, "Vai trò: $1"],
  [/^Scope: (.+)$/i, "Phạm vi: $1"],
  [/^Deadline: (.+)$/i, "Hạn chót: $1"],
  [/^Branch: (.+)$/i, "Nhánh: $1"],

  // Impact & Evidence Patterns
  [/^Direct · (\d+) hops?$/i, "Trực tiếp · $1 chặng"],
  [/^Indirect · (\d+) hops?$/i, "Gián tiếp · $1 chặng"],
  [/^Transitive · (\d+) hops?$/i, "Bắc cầu · $1 chặng"],
  [/^Connection evidence for (.+) \((\d+) peer\(s\)\)$/i, "Bằng chứng kết nối của $1 ($2 đối tác)"],
  [/^Source evidence for both sides \((.+)\):$/i, "Bằng chứng mã nguồn ở cả 2 đầu ($1):"],
  [/^Class \/ Component in (.+):$/i, "Class / Component trong $1:"],
  [/^Source evidence in (.+):$/i, "Đoạn code bằng chứng trong $1:"],
  [/^Impacted if (.+) changes \((\d+)\)$/i, "Các phần tử bị ảnh hưởng nếu $1 gặp sự cố / thay đổi ($2)"],
  [/^Downstream dependencies of (.+) \((\d+)\)$/i, "Các phần tử hạ nguồn mà $1 phụ thuộc vào ($2)"],
  [
    /^No upstream elements depend on (.+) under the selected scope\.$/i,
    "Không có phần tử đầu nguồn nào phụ thuộc vào $1 trong phạm vi đã chọn.",
  ],
  [
    /^However, (.+) depends on (\d+) downstream element\(s\) listed below\.$/i,
    "Tuy nhiên, $1 phụ thuộc vào $2 phần tử hạ nguồn bên dưới.",
  ],
  [
    /^(.+) has no outgoing dependencies in the selected scope \(leaf \/ infrastructure node\)\.$/i,
    "$1 không có phụ thuộc đi ra trong phạm vi đã chọn (nút lá / hạ tầng).",
  ],
  [/^Relationship · (.+) → (.+) \((.+)\)$/i, "Mối quan hệ · $1 → $2 ($3)"],
  [/^Relationship · (.+) · (.+)$/i, "Mối quan hệ · $1 · $2"],
  [/^Element · (.+)$/i, "Phần tử · $1"],
  [/^(.+) · #([a-f0-9]{8}) \((\d+) spans\)$/i, "$1 · #$2 ($3 span)"],
  [/^Revision (\d+) · (.+)$/i, "Phiên bản $1 · $2"],
  [/^Showing (\d+) of (\d+) items$/i, "Đang hiển thị $1 trên tổng số $2 mục"],
];

const SCENARIO_PROSE_GUARD =
  /\b(journey|checkout|catalog|inventory|order|orders|coupon|coupons|payment|payments|verify|verifies|verification|seed|seeds|seeding|register|registers|login|logins|auth|authenticated|exercise|exercises|triggers|trigger|orchestrates|orchestration|endpoint|endpoints|trace|traces|spans|fulfillment|deduction|variant|variants|cart|shipping|address|addresses|wishlist|wishlists|validates|validate|state|transitions|across|response|provides|confirm|sandbox|sellable|product|products|stock|billing|notification|notifications|gateway|read-only|smoke|compensating|workflow|scenario)\b/i;

const SCENARIO_PROSE_RULES: Array<[RegExp, string]> = [
  [/\bEnd-to-end top-down business journey\b/gi, "Hành trình nghiệp vụ toàn trình từ trên xuống"],
  [/\bTop-down business journey that\b/gi, "Hành trình nghiệp vụ từ trên xuống:"],
  [/\bTop-down business journey\b/gi, "Hành trình nghiệp vụ từ trên xuống"],
  [/\bEnd-to-end business journey\b/gi, "Hành trình nghiệp vụ toàn trình"],
  [/\bregister\/login to obtain\b/gi, "đăng ký/đăng nhập để lấy"],
  [/\bregisters?\/logs? in to obtain\b/gi, "đăng ký/đăng nhập để lấy"],
  [
    /\bseeds? a sellable product so checkout has a valid catalog item and stock\b/gi,
    "Khởi tạo sản phẩm có thể bán để bước đặt hàng có mặt hàng và tồn kho hợp lệ",
  ],
  [
    /\bresponse provides product id and SKU for later reference\b/gi,
    "phản hồi trả về ID sản phẩm và mã SKU để tham chiếu ở các bước sau",
  ],
  [/\bseeds? a product in the catalog\b/gi, "khởi tạo sản phẩm trong danh mục"],
  [/\bseeds? an admin coupon\b/gi, "tạo mã giảm giá từ quản trị"],
  [/\bcreates? a user shipping address\b/gi, "tạo địa chỉ giao hàng của người dùng"],
  [/\breads? catalog variant info\b/gi, "đọc thông tin biến thể sản phẩm"],
  [/\badds? an item to cart\b/gi, "thêm sản phẩm vào giỏ hàng"],
  [/\bpreviews? coupon\b/gi, "kiểm tra thử mã giảm giá"],
  [/\bperforms? a customer checkout via the API Gateway\b/gi, "thực hiện đặt hàng qua API Gateway"],
  [/\bperforms? checkout\b/gi, "thực hiện đặt hàng (checkout)"],
  [
    /\bwhich orchestrates order creation and payment charge across\b/gi,
    "điều phối việc tạo đơn hàng và thu phí thanh toán qua",
  ],
  [/\bwhich triggers\b/gi, "kích hoạt"],
  [/\bthat triggers\b/gi, "kích hoạt"],
  [/\bthen verifies state across services\b/gi, "sau đó xác minh trạng thái trên các service"],
  [/\bverifies state across services\b/gi, "xác minh trạng thái trên các service"],
  [/\bverify state across services\b/gi, "xác minh trạng thái trên các service"],
  [/\bthen verify order state and inventory\b/gi, "sau đó xác minh trạng thái đơn hàng và tồn kho"],
  [/\bverif(?:y|ies) order state and inventory\b/gi, "xác minh trạng thái đơn hàng và tồn kho"],
  [/\(order,\s*product stock,\s*payment\)/gi, "(đơn hàng, tồn kho sản phẩm, thanh toán)"],
  [
    /\bThis exercise triggers cross-service orchestration and message flows\b/gi,
    "Kịch bản này kích hoạt điều phối liên service và luồng thông điệp",
  ],
  [/\border-events\s*(?:->|→)\s*stock listener\b/gi, "sự kiện đơn hàng → bộ lắng nghe tồn kho"],
  [
    /\band validates end-to-end state transitions\b/gi,
    "đồng thời kiểm chứng chuyển đổi trạng thái toàn trình",
  ],
  [/\bvalidates end-to-end state transitions\b/gi, "kiểm chứng chuyển đổi trạng thái toàn trình"],
  [/\bThis exercises\b/gi, "Kịch bản này kiểm thử"],
  [/\bfan-out via gateway-driven calls\b/gi, "lan tỏa qua các lệnh gọi từ Gateway"],
  [
    /\band creates cross-service OpenTelemetry spans across the critical\b/gi,
    "và sinh các span OpenTelemetry liên service trên các luồng trọng yếu",
  ],
  [/\border\/coupon\/inventory paths\b/gi, "đơn hàng / mã giảm giá / tồn kho"],
  [
    /\bCheck wishlists \(empty by default\) to exercise read-only wishlist endpoint and broaden trace coverage across\b/gi,
    "Kiểm tra danh sách yêu thích (mặc định trống) để kiểm thử endpoint chỉ đọc và mở rộng độ phủ trace trên",
  ],
  [
    /\bVerify inventory state for the variant after checkout\/complete to confirm inventory was deducted by the platform flow\b/gi,
    "Xác minh trạng thái tồn kho của biến thể sau khi hoàn tất đặt hàng để xác nhận tồn kho đã được trừ bởi luồng hệ thống",
  ],
  [
    /\bRegister sandbox user account before login so authentication succeeds on a clean database\b/gi,
    "Đăng ký tài khoản người dùng sandbox trước khi đăng nhập để xác thực thành công trên cơ sở dữ liệu mới",
  ],
  [
    /\bPlace an order via checkout to trigger cross-service inventory deduction and notification events\b/gi,
    "Đặt đơn hàng qua bước checkout để kích hoạt trừ tồn kho liên service và sự kiện thông báo",
  ],
  [/\bcross-service OpenTelemetry spans\b/gi, "các span OpenTelemetry liên service"],
  [/\bcross-service OpenTelemetry traces\b/gi, "các trace OpenTelemetry liên service"],
  [/\bcross-service orchestration\b/gi, "điều phối liên service"],
  [/\binventory deduction\b/gi, "trừ tồn kho"],
  [/\bpayment verification\b/gi, "xác minh thanh toán"],
  [/\binventory verification\b/gi, "xác minh tồn kho"],
  [/\border verification\b/gi, "xác minh đơn hàng"],
  [/\bstate verification\b/gi, "xác minh trạng thái"],
  [/\bstate transitions\b/gi, "chuyển đổi trạng thái"],
  [/\border creation\b/gi, "tạo đơn hàng"],
  [/\bpayment charge\b/gi, "thu phí thanh toán"],
  [/\bcustomer checkout\b/gi, "khách đặt hàng"],
  [/\bcheckout fulfillment\b/gi, "hoàn tất đặt hàng"],
  [/\bshipping address\b/gi, "địa chỉ giao hàng"],
  [/\bproduct stock\b/gi, "tồn kho sản phẩm"],
  [/\bcatalog item\b/gi, "mặt hàng trong danh mục"],
  [/\bsellable product\b/gi, "sản phẩm có thể bán"],
  [/\bfor later reference\b/gi, "để tham chiếu ở bước sau"],
  [/\bfor subsequent steps\b/gi, "cho các bước tiếp theo"],
  [/\bvia the API Gateway\b/gi, "qua API Gateway"],
  [/\bvia API Gateway\b/gi, "qua API Gateway"],
  [/\bvia gateway-driven calls\b/gi, "qua các lệnh gọi từ Gateway"],
  [/\bacross all services\b/gi, "trên toàn bộ các service"],
  [/\bacross services\b/gi, "trên các service"],
  [/\bin the catalog\b/gi, "trong danh mục"],
  [/\bto cart\b/gi, "vào giỏ hàng"],
  [/\bin cart\b/gi, "trong giỏ hàng"],
  [/\bfrom cart\b/gi, "từ giỏ hàng"],
  [/\bto obtain\b/gi, "để lấy"],
  [/\bto confirm\b/gi, "để xác nhận"],
  [/\bto verify\b/gi, "để xác minh"],
  [/\bto trigger\b/gi, "để kích hoạt"],
  [/\bto exercise\b/gi, "để kiểm thử"],
  [/\bto ensure\b/gi, "để đảm bảo"],
  [/\bresponse provides\b/gi, "phản hồi cung cấp"],
  [/\bresponse returns\b/gi, "phản hồi trả về"],
  [/\bcross-service\b/gi, "liên service"],
  [/\bend-to-end\b/gi, "toàn trình"],
  [/\btop-down\b/gi, "từ trên xuống"],
  [/\bbusiness journey\b/gi, "hành trình nghiệp vụ"],
  [/\bread-only\b/gi, "chỉ đọc"],
];

function translateScenarioProseToVi(text: string): string {
  if (
    text.length < 10 ||
    text.startsWith("/") ||
    text.startsWith("{") ||
    /^[A-Za-z0-9_.-]+$/.test(text) ||
    !SCENARIO_PROSE_GUARD.test(text)
  ) {
    return text;
  }
  let out = text;
  for (const [pattern, replacement] of SCENARIO_PROSE_RULES) {
    out = out.replace(pattern, replacement);
  }
  if (out !== text) {
    out = out
      .replace(/\bacross\b/gi, "trên")
      .replace(/\band\b/gi, "và")
      .replace(/\bwith\b/gi, "kèm")
      .replace(/\bthen\b/gi, "sau đó");
  }
  return out;
}

export function translateText(text: string, locale: Locale): string {
  if (locale === "en") return text;
  return translateStringToVi(text);
}

export function translateStringToVi(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;

  // 1. Exact match
  const exact = EXACT_VI_DICTIONARY[trimmed];
  if (exact) {
    return raw.replace(trimmed, exact);
  }

  // 2. Trailing punctuation checks
  if (trimmed.endsWith(":")) {
    const base = trimmed.slice(0, -1).trim();
    if (EXACT_VI_DICTIONARY[base]) {
      return raw.replace(trimmed, EXACT_VI_DICTIONARY[base] + ":");
    }
  }

  if (trimmed.endsWith("...") || trimmed.endsWith("…")) {
    const base = trimmed.replace(/\.{3}$|…$/, "").trim();
    if (EXACT_VI_DICTIONARY[base]) {
      return raw.replace(trimmed, EXACT_VI_DICTIONARY[base] + "…");
    }
  }

  if (trimmed.endsWith("→") || trimmed.endsWith("->")) {
    const base = trimmed.replace(/→$|->$/, "").trim();
    if (EXACT_VI_DICTIONARY[base]) {
      return raw.replace(trimmed, EXACT_VI_DICTIONARY[base] + " →");
    }
  }

  if (trimmed.endsWith("?")) {
    const base = trimmed.slice(0, -1).trim();
    if (EXACT_VI_DICTIONARY[base]) {
      return raw.replace(trimmed, EXACT_VI_DICTIONARY[base] + "?");
    }
  }

  // 3. Numbered prefix or version suffix decomposition (e.g. "1. Catalog & Inventory", "Scenario Name (v1)")
  const numberedMatch = /^(\d+)\.\s+(.+)$/.exec(trimmed);
  if (numberedMatch) {
    const innerTranslated = translateStringToVi(numberedMatch[2]!);
    if (innerTranslated !== numberedMatch[2]) {
      return raw.replace(trimmed, `${numberedMatch[1]}. ${innerTranslated}`);
    }
  }

  const versionSuffixMatch = /^(.+)\s+\(v(\d+)\)$/i.exec(trimmed);
  if (versionSuffixMatch) {
    const innerTranslated = translateStringToVi(versionSuffixMatch[1]!);
    if (innerTranslated !== versionSuffixMatch[1]) {
      return raw.replace(trimmed, `${innerTranslated} (v${versionSuffixMatch[2]})`);
    }
  }

  // 4. Dynamic pattern matching
  for (const [regex, replacement] of PATTERN_REPLACEMENTS) {
    if (regex.test(trimmed)) {
      return raw.replace(trimmed, trimmed.replace(regex, replacement));
    }
  }

  // 5. Scenario & architectural prose translation (AI summaries, stage chips, step rationales)
  const proseTranslated = translateScenarioProseToVi(trimmed);
  if (proseTranslated !== trimmed) {
    return raw.replace(trimmed, proseTranslated);
  }

  return raw;
}

const LocaleContext = createContext<LocaleContextValue>({
  locale: "en",
  setLocale: () => {},
  toggleLocale: () => {},
  t: (en) => en,
  tr: (text) => text,
});

export function LocaleProvider({
  children,
  initialLocale = "en",
}: {
  children: React.ReactNode;
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved !== "vi" && saved !== "en") return undefined;
      document.documentElement.lang = saved;
      writeLocaleCookie(saved);
      if (saved === initialLocale) return undefined;

      let timerId: ReturnType<typeof setTimeout> | null = null;
      let applied = false;
      const applySavedLocale = () => {
        if (applied) return;
        applied = true;
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        startTransition(() => setLocaleState(saved));
      };
      const scheduleAfterHydration = () => {
        timerId = setTimeout(applySavedLocale, 0);
      };
      const waitingForLoad =
        typeof window !== "undefined" &&
        typeof window.addEventListener === "function" &&
        typeof document.readyState === "string" &&
        document.readyState !== "complete";

      if (waitingForLoad) {
        window.addEventListener("load", scheduleAfterHydration, { once: true });
        timerId = setTimeout(applySavedLocale, 1500);
        return () => {
          window.removeEventListener("load", scheduleAfterHydration);
          if (timerId !== null) clearTimeout(timerId);
        };
      }
      scheduleAfterHydration();
      return () => {
        if (timerId !== null) clearTimeout(timerId);
      };
    } catch {
      return undefined;
    }
  }, [initialLocale]);

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      document.documentElement.lang = next;
      writeLocaleCookie(next);
    } catch {
      // ignore
    }
  };

  const toggleLocale = () => setLocale(locale === "en" ? "vi" : "en");

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t: (enText: string, viText?: string) => {
        if (locale === "en") return enText;
        return viText ?? translateStringToVi(enText);
      },
      tr: (text: string) => {
        if (locale === "en") return text;
        return translateStringToVi(text);
      },
    }),
    [locale],
  );

  return (
    <LocaleContext.Provider value={value}>
      <AutoDomTranslator locale={locale} />
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale() {
  return useContext(LocaleContext);
}

interface TrackedTextRecord {
  original: string;
  lastRendered: string;
}
const originalTextMap = new WeakMap<Node, TrackedTextRecord>();
const originalAttrMap = new WeakMap<Element, Map<string, TrackedTextRecord>>();
let isApplyingDomTranslation = false;

function shouldSkipElement(el: Element | null): boolean {
  if (!el) return true;
  const tag = el.tagName;
  if (
    tag === "SCRIPT" ||
    tag === "STYLE" ||
    tag === "CODE" ||
    tag === "PRE" ||
    tag === "TEXTAREA" ||
    tag === "SVG" ||
    tag === "PATH" ||
    tag === "CANVAS" ||
    tag === "IFRAME" ||
    tag === "OBJECT" ||
    tag === "EMBED" ||
    tag === "NOSCRIPT"
  ) {
    return true;
  }
  if (
    (el as { isContentEditable?: boolean }).isContentEditable === true ||
    el.getAttribute?.("contenteditable") === "true"
  ) {
    return true;
  }
  if (
    el.closest(
      "code, pre, script, style, textarea, svg, canvas, iframe, [contenteditable='true'], [data-no-translate]",
    )
  ) {
    return true;
  }
  return false;
}

function applyDomTranslation(root: Node, locale: Locale) {
  if (typeof document === "undefined" || isApplyingDomTranslation) return;
  isApplyingDomTranslation = true;
  try {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let current: Node | null = root.nodeType === 3 ? root : walker.nextNode();
    while (current) {
      const parent = current.parentElement;
      if (!shouldSkipElement(parent)) {
        const currentVal = current.nodeValue ?? "";
        let record = originalTextMap.get(current);
        if (!record) {
          record = { original: currentVal, lastRendered: currentVal };
          originalTextMap.set(current, record);
        } else if (currentVal !== record.lastRendered && currentVal !== record.original) {
          // React dynamically updated this text node! Update the baseline original text.
          record.original = currentVal;
        }
        const nextVal = locale === "vi" ? translateStringToVi(record.original) : record.original;
        if (currentVal !== nextVal) {
          current.nodeValue = nextVal;
        }
        record.lastRendered = nextVal;
      }
      current = walker.nextNode();
    }

    if (root instanceof Element || root instanceof Document) {
      const container = root instanceof Document ? root.body : root;
      const elements = [
        ...(root instanceof Element ? [root] : []),
        ...(container?.querySelectorAll?.("[placeholder], [title], [aria-label]") ?? []),
      ];
      elements?.forEach((el) => {
        if (shouldSkipElement(el)) return;
        let attrMap = originalAttrMap.get(el);
        if (!attrMap) {
          attrMap = new Map();
          originalAttrMap.set(el, attrMap);
        }
        for (const attr of ["placeholder", "title", "aria-label"]) {
          const val = el.getAttribute(attr);
          if (!val) continue;
          let rec = attrMap.get(attr);
          if (!rec) {
            rec = { original: val, lastRendered: val };
            attrMap.set(attr, rec);
          } else if (val !== rec.lastRendered && val !== rec.original) {
            rec.original = val;
          }
          const nextVal = locale === "vi" ? translateStringToVi(rec.original) : rec.original;
          if (val !== nextVal) {
            el.setAttribute(attr, nextVal);
          }
          rec.lastRendered = nextVal;
        }
      });
    }
  } finally {
    isApplyingDomTranslation = false;
  }
}

function AutoDomTranslator({ locale }: { locale: Locale }) {
  useEffect(() => {
    if (typeof document === "undefined" || !document.body) return;

    let rafId = 0;
    let initRafId = 0;
    const pending = new Set<Node>();
    const observation = {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["placeholder", "title", "aria-label"],
    };
    const collect = (records: MutationRecord[]) => {
      for (const record of records) {
        if (record.type === "characterData") {
          if (shouldSkipElement(record.target.parentElement)) continue;
          const tracked = originalTextMap.get(record.target);
          if (!tracked || record.target.nodeValue !== tracked.lastRendered)
            pending.add(record.target);
        } else if (record.type === "attributes" && record.target instanceof Element) {
          if (shouldSkipElement(record.target)) continue;
          const attribute = record.attributeName;
          if (!attribute) continue;
          const tracked = originalAttrMap.get(record.target)?.get(attribute);
          if (!tracked || record.target.getAttribute(attribute) !== tracked.lastRendered)
            pending.add(record.target);
        } else {
          if (record.target instanceof Element && shouldSkipElement(record.target)) continue;
          record.addedNodes.forEach((node) => {
            const el = node instanceof Element ? node : node.parentElement;
            if (!shouldSkipElement(el)) pending.add(node);
          });
        }
      }
    };
    const observer = new MutationObserver((records) => {
      collect(records);
      if (rafId || !pending.size) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        collect(observer.takeRecords());
        // Translation writes must not schedule another pass over the same text.
        observer.disconnect();
        try {
          for (const node of pending) {
            if (!node.isConnected) continue;
            let parent = node.parentNode;
            while (parent && !pending.has(parent)) parent = parent.parentNode;
            if (!parent) applyDomTranslation(node, "vi");
          }
        } finally {
          pending.clear();
          if (document.body) observer.observe(document.body, observation);
        }
      });
    });

    // Defer full-body DOM walk to the next frame (and after window load on initial hydration
    // so we never mutate unhydrated SSR text nodes inside React <Suspense> boundaries, avoiding #418).
    let loadFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let started = false;
    const scheduleInitialSweep = () => {
      if (started) return;
      started = true;
      if (loadFallbackTimer !== null) {
        clearTimeout(loadFallbackTimer);
        loadFallbackTimer = null;
      }
      initRafId = requestAnimationFrame(() => {
        initRafId = 0;
        if (!document.body) return;
        applyDomTranslation(document.body, locale);
        if (locale === "vi") observer.observe(document.body, observation);
      });
    };

    const waitingForLoad =
      typeof window !== "undefined" &&
      typeof window.addEventListener === "function" &&
      typeof document.readyState === "string" &&
      document.readyState !== "complete";

    if (waitingForLoad) {
      window.addEventListener("load", scheduleInitialSweep, { once: true });
      loadFallbackTimer = setTimeout(scheduleInitialSweep, 1500);
    } else {
      scheduleInitialSweep();
    }

    return () => {
      if (waitingForLoad && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("load", scheduleInitialSweep);
      }
      if (loadFallbackTimer !== null) clearTimeout(loadFallbackTimer);
      if (initRafId) cancelAnimationFrame(initRafId);
      if (rafId) cancelAnimationFrame(rafId);
      pending.clear();
      observer.disconnect();
    };
  }, [locale]);

  return null;
}

export function LocaleSwitchButton() {
  const { locale, toggleLocale } = useLocale();
  const label =
    locale === "vi"
      ? "Chuyển sang Tiếng Anh (Switch to English)"
      : "Chuyển sang Tiếng Việt (Switch to Vietnamese)";
  return (
    <button
      type="button"
      data-no-translate
      onClick={toggleLocale}
      title={label}
      aria-label={label}
      className="inline-flex size-11 items-center justify-center rounded-md text-xs font-semibold cursor-pointer transition-colors hover:bg-accent active:bg-pressed hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      {locale === "vi" ? "VI" : "EN"}
    </button>
  );
}
