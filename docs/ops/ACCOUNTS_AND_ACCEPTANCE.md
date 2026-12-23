# Tài khoản test, auto-cover production và vệ sinh acceptance

Cập nhật 2026-12-23. Tài liệu này **không** chứa mật khẩu. Không tạo/sửa tài khoản production như một phần của đợt ship code — các bước dưới đây là thao tác vận hành có chủ đích trên VPS/DB, thực hiện bởi người giữ quyền production.

## 1. Lecturer test login 401

- Cập nhật 2026-12-23: seed lecturer `gv.java@mavis.edu.vn` (migration V43) login production **thành công (200)** và dùng được cho E2E (xem STUDIO_E2E_STATUS.md). Account 401 là tài khoản test cloud cũ của workspace acceptance, không phải seed này.
- Cập nhật 2026-12-23 (đợt xử lý tồn đọng): account QA lecturer cũ `mavis.qa.lecturer.20261221@gmail.com` vẫn ACTIVE trong workspace acceptance `564083a4-...` nhưng mật khẩu không còn tra được. Đã tạo account khôi phục `mavis.qa.lecturer.restored.20261223@maviss.site` (role lecturer toàn hệ thống), thêm vào workspace acceptance với member role lecturer, login và chấm bài thật thành công. Sau đó đã bổ sung operation admin `setAccountPassword` (chỉ SYSTEM_ADMIN, có audit) và dùng nó đặt lại mật khẩu cho cả QA lecturer gốc lẫn QA student `mavis.qa.student.20261221@gmail.com` — cả hai login lại 200. Mật khẩu chỉ lưu ở kênh vận hành riêng, không ghi vào repo.
- Triệu chứng đã ghi nhận: tài khoản lecturer test cũ login 401 trên DB production hiện tại (không còn hoặc khác mật khẩu); acceptance vừa rồi dùng Admin thay thế.
- Account seed chuẩn của hệ thống là migration V43 (3 role LECTURER/STUDENT/SYSTEM_ADMIN, idempotent). Nếu lecturer test bị thiếu, khôi phục bằng đúng cơ chế seed/reset của V43 (hash mật khẩu mới sinh tại chỗ, không commit), thay vì INSERT tay tùy tiện.
- Sau khi khôi phục: login đúng vai trò LECTURER, kiểm tra `/auth/me`, rồi mới nghiệm thu các luồng cần đúng vai trò (kể cả auto-cover bên dưới).

## 2. Xoay mật khẩu tài khoản test

- Xoay toàn bộ mật khẩu test đã dùng qua nhiều vòng acceptance: sinh mật khẩu mới, cập nhật hash qua cơ chế reset/seed, cập nhật nơi lưu credential cục bộ của người vận hành (ngoài repo), đăng nhập lại để xác nhận, hủy các phiên cũ nếu hệ thống hỗ trợ thu hồi.
- Không ghi mật khẩu vào repo, docs, log hay commit message.

## 3. Auto-cover trên UI production (chưa click thử)

- Bằng chứng hiện có: unit test frontend (775/775 tại thời điểm 2026-12-23).
- Checklist click thử sau khi có lecturer test đúng vai trò: mở Lab có Studio exercise → chạy auto-cover/auto-configure trên UI production → xác nhận topology/image digest/readiness hiển thị đúng → chạy một phiên validation thật → lưu kết quả (screenshot + session id) vào ghi chép acceptance, không lưu credential.

## 4. Ép lỗi capacity live

- Xem [CAPACITY_LIVE_TEST.md](CAPACITY_LIVE_TEST.md): đổi `MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS=1`, kích hoạt `USER_ACTIVE_SESSION_LIMIT` bằng phiên thứ hai cùng user, quan sát capacity panel, khôi phục `.env.production` từ bản sao lưu. Lưu ý `STUDIO_CAPACITY_FULL` chỉ tồn tại ở frontend (backend không phát mã này).

## 5. Worker local SDK pin 10.0.403

- Máy dev chỉ có SDK 9.0.312/10.0.101/10.0.204 nên `dotnet test` trong `MAVIS.Worker` không chạy trực tiếp; CI dùng `global.json` pin và chạy được. Workaround dev: chạy dotnet từ thư mục cha của `MAVIS.Worker` để bỏ qua `global.json` khi cần kiểm tra cục bộ, nhưng kết quả chính thức vẫn là CI. Không nới pin trong repo chỉ để tiện máy dev.

## 6. adjustedStepCount

- Backend đã trả `adjustedStepCount`; UI scenario preview đã dùng từ 2026-12-23 (chỉ hiển thị khi > 0). Không còn tồn đọng mục này.
