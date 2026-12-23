# MAVIS Studio Live Docker — kế hoạch khắc phục

**Trạng thái** · Cập nhật 2026-12-23: gói 1A/1B/2A đã có trong HEAD; gói 2B (rollback xác minh, hậu kiểm readiness, tách lỗi probe) và gói 3/LIVE-05 (frameId đồng bộ snapshot/telemetry/action) đã triển khai kèm unit test. Ma trận T01–T20: xem [../STUDIO_LIVE_T_MATRIX.md](../STUDIO_LIVE_T_MATRIX.md) — bằng chứng Docker thật chạy qua workflow `bm04-docker-qa.yml` dispatch tay, tải đồng thời trên VPS vẫn là việc vận hành riêng. Chỉ áp dụng cho phiên Studio Live chạy Docker. Loại trừ Sandbox, simulatedSandbox và thay đổi giao diện ngoài phần đồng bộ trạng thái.

**Giao việc** · Sao chép [prompt DeepSeek](DEEPSEEK_PROMPT.md). Bắt đầu với 1A. Mỗi lượt chỉ thực hiện một gói và báo cáo bằng chứng trước khi chuyển gói. Đối chiếu [kế hoạch Studio hiện có](../STUDIO_HARDENING_PLAN.md) để tránh làm lại phần đã hoàn thành.

## Thứ tự triển khai

| Gói | Hạng mục | Phụ thuộc | Kiểm thử | Ngày công dự kiến |
|---|---|---|---|---|
| 1A | P0 LIVE-02 giữ nguyên kết quả ACK | — | T02–T04 | 1–2 |
| 1B | P0 LIVE-01 chống chạy lại và LIVE-03 phục hồi lệnh | 1A | T01–T07, T19 | 2–3 |
| 2A | P0 LIVE-04 xác minh CPU sau Scale | Có thể làm độc lập | T08–T11 | 1–2 |
| 2B | P1 LIVE-06 rollback, LIVE-07 readiness, LIVE-08 metrics | 1B, 2A | T12–T16, T20 | 2–3 |
| 3 | P0 LIVE-05 đồng bộ bằng chứng | Hợp đồng action ổn định | T17–T19 | 2–3 |
| 4 | Kiểm thử tích hợp và giả lập lỗi trên môi trường cô lập | 1A–3 | T01–T20 | 2–3 |
| 5 | Hồi quy, tải đồng thời và kiểm tra thu hồi tài nguyên | 4 | Lặp lại các ca trọng yếu | 1–2 |

Tổng ước tính 11–18 ngày công. Viết test hồi quy trong từng gói. Gói 4 kiểm tra xuyên hệ thống.

## Điểm vào mã nguồn

- Runner trong [MAVIS.Runner](../../../MAVIS.Worker/src/MAVIS.Runner/) gồm DockerComposeSession.cs, JavaRuntimeClient.cs và DockerCommands.cs.
- Backend trong [runtime/service](../../../MAVIS-Platform/mavis-be/mavis-analyzer/src/main/java/com/mavis/analyzer/runtime/service/) gồm RuntimeStudioService.java. Tìm StudioTelemetryHub theo tên lớp khi làm gói 3.
- Frontend trong [features/runtime](../../../MAVIS-Frontend/src/features/runtime/) gồm use-studio-session.ts và live-studio-workbench.tsx.
- Test hiện có gồm [RuntimeStudioServiceTest](../../../MAVIS-Platform/mavis-be/mavis-analyzer/src/test/java/com/mavis/analyzer/runtime/service/RuntimeStudioServiceTest.java) và [ManagedDockerRuntimeTests](../../../MAVIS.Worker/tests/MAVIS.Worker.Tests/Integration/ManagedDockerRuntimeTests.cs). Kiểm tra điều kiện skip trước khi báo kết quả.

## 1A — LIVE-02 · ACK không được thay đổi kết quả Docker

Trong DockerComposeSession.cs khoảng dòng 406–429, AcknowledgeActionSafeAsync có thể gửi FAILED/null sau khi gửi CONFIRMED gặp lỗi. JavaRuntimeClient.SendAsync đã có retry. Nếu Backend đã commit ACK ban đầu, Java có thể từ chối ACK mâu thuẫn. Ca nguy hiểm là ACK đầu chưa tới Backend.

1. Viết test mô phỏng mất request trước commit và mất response sau commit. Ghi lại từng payload ACK.
2. Bỏ fallback đổi trạng thái. Giữ nguyên actionId, status và result trong mọi lần gửi. Phân biệt lỗi mạng/5xx với lỗi hợp đồng 4xx. Khi 409, đối chiếu kết quả đã commit nếu API hỗ trợ.
3. Khi chưa xác nhận giao thành công, giữ kết quả chờ gửi trong phiên và chặn thực thi lại cùng lệnh. Cho phép hủy, giới hạn thời gian chờ, báo lỗi có ngữ cảnh khi hết hạn. Tránh nhân số lượt retry ở nhiều tầng.
4. Chưa coi 1A là chịu được restart. Phần lưu bền thuộc 1B.

## 1B — LIVE-01 và LIVE-03 · Phát lại, timeout và phục hồi

RuntimeStudioService.java khoảng 763–882 trả lại lệnh RUNNING khi poll. DockerComposeSession.cs khoảng 349–385 có thể chạy lại nếu ACK chưa tới. Mốc stale 300 giây tính từ requestedAt và Java chấp nhận ACK muộn cho INTERRUPTED.

1. Tận dụng cơ chế journal hiện có nếu phù hợp. Khóa theo sessionId + actionId, kiểm tra cùng nội dung lệnh. Lưu nguyên tử EXECUTING trước tác dụng phụ, sau đó lưu kết quả và ACK_PENDING trước khi gửi. Xóa theo vòng đời phiên sau đối soát. Không ghi bí mật hoặc giá trị env thô.
2. Nếu đã có kết quả, chỉ phát lại ACK. Nếu crash giữa lệnh Docker và ghi kết quả, đọc trạng thái container, replica, image và cấu hình. Khi còn mơ hồ, chặn thao tác xung đột và yêu cầu đối soát. Không hứa thực thi đúng một lần chỉ dựa vào journal.
3. Tách requestedAt, dispatchedAt, startedAt, lastHeartbeatAt và completedAt. Heartbeat action phải tiếp tục khi Docker CLI đang chờ. Phân biệt với heartbeat giao diện. Mốc thử nghiệm gồm heartbeat 10 giây, mất nhịp 45 giây, chờ nhận 60 giây, trần tổng 600 giây. Hiệu chỉnh theo số đo.
4. Kiểm tra ACK muộn, Finish, Cancel và runner cũ sau khi chuyển quyền xử lý. Không cho hai runner cùng thay đổi một phiên.

## 2A — LIVE-04 · CPU sau Scale

DockerComposeSession.cs khoảng 583–590 và 788 bỏ qua ExitCode của docker update. Telemetry khoảng 976 đọc cấu hình mong muốn từ _activeCpuLimits.

1. Kiểm tra mã thoát của từng cập nhật. Nếu Scale đã đổi số container nhưng cập nhật CPU lỗi, lưu số replica thực và lỗi áp dụng một phần.
2. Inspect từng container đang chạy. So sánh NanoCpus hoặc CpuQuota/CpuPeriod với giới hạn tính từ CPU cơ sở, kể cả làm tròn và mức tối thiểu. CpuShares là trọng số riêng. Không đồng nhất phần trăm quota với phần trăm CPU sử dụng.
3. Tách desired, observed và verified trong telemetry. Áp dụng cùng kiểm tra sau thao tác tạo lại container. Chỉ báo thành công đầy đủ khi mọi replica đạt yêu cầu.

## 2B — LIVE-06, LIVE-07, LIVE-08 · Recreate và xác minh

- **LIVE-06** · Trong SET_ENV và SWAP_VERSION khoảng 494–534, khôi phục file override chưa chứng minh container cũ đã phục hồi. Ghi nhận image digest, cấu hình trước thay đổi, replica và quota. Nếu recreate hoặc readiness lỗi, khôi phục cấu hình, dựng lại service cũ khi an toàn, kiểm tra lại và trả rollbackStatus. Không xóa volume. Nếu phiên đang bị hủy, ưu tiên cleanup theo lifecycle.
- **LIVE-07** · Sau readiness đọc lại từng container. STOP yêu cầu không còn replica chạy. PAUSE/RESUME phải đúng tập container. START/SCALE kiểm tra số lượng và health. SET_ENV kiểm tra cấu hình mà không lộ giá trị. SWAP_VERSION đối chiếu digest. SET_LOAD xác minh probe nhận tải mới. THROTTLE_CPU xác minh quota.
- **LIVE-08** · Khoảng 591–609, lỗi lấy metrics sau khi thay đổi Docker có thể đi vào nhánh FAILED. Tách kết quả thực thi, xác minh và quan sát. Probe phụ lỗi chỉ tạo cảnh báo nếu hậu điều kiện đã đủ. Probe bắt buộc thiếu dữ liệu thì chưa xác nhận.

## 3 — LIVE-05 · Ảnh, telemetry và đánh giá phải cùng thời điểm

use-studio-session.ts khoảng 581–606 lấy timestamp sau khi chụp. RuntimeStudioService.capture khoảng 169–221 chấp nhận timestamp gần đây nhưng lưu effectiveTelemetry mới nhất.

1. Backend cấp frameId theo phiên, sequence và actionRevision. Giữ buffer frame đầy đủ có giới hạn kích thước và thời gian.
2. Frontend cố định frame trước khi chụp, chờ render đúng frame rồi gửi frameId. Tiếp tục nhận SSE mà không thay đổi ảnh đang chụp. Luôn giải phóng trạng thái đóng băng khi lỗi.
3. Backend tra đúng frame trong phiên, cắt lịch sử action và telemetry tại frame đó khi đánh giá. Nếu hết hạn trả STUDIO_FRAME_EXPIRED và yêu cầu chụp lại. Video cần mốc đầu và cuối.
4. Với thay đổi API, triển khai Backend tương thích trước, sau đó Runner/Frontend. Xác định rõ hành vi client cũ và cách quay lui trước khi bật bắt buộc.

## 4–5 — Ma trận nghiệm thu

| ID | Thao tác | Bằng chứng đạt |
|---|---|---|
| T01 | Poll cùng actionId 10 lần | Một tác dụng Docker, cùng kết quả ACK |
| T02 | Mất ACK sau Scale | Giữ kết quả gốc, không Scale lại |
| T03 | Commit xong mất response | Backend và Runner hội tụ, không tạo action mới |
| T04 | Backend trả 500 rồi phục hồi | Mọi ACK giữ payload gốc |
| T05 | Restart trước và sau ghi kết quả | Đối soát khi chưa rõ, phát lại ACK khi đã rõ |
| T06 | Startup chậm còn heartbeat | Không ngắt trước hạn hợp lệ |
| T07 | Runner chết giữa lệnh | Phát hiện và chặn lệnh xung đột |
| T08 | Scale 1 → 3 | Ba replica ready |
| T09 | Scale 3 → 1 | Một replica, không còn container thừa |
| T10 | Throttle 25%, Scale 1 → 3 → 1 → 3 | Inspect từng replica đúng quota |
| T11 | docker update trả lỗi | Không báo áp dụng CPU thành công đầy đủ |
| T12 | Pause rồi Resume ba replica | Khôi phục đúng ba replica |
| T13 | SET_ENV gây startup lỗi | Xác minh phục hồi hoặc báo rollback thất bại |
| T14 | SWAP_VERSION gây crash | Kiểm tra digest cũ và readiness sau rollback |
| T15 | Replica crash trong lúc readiness | Không xác nhận sai |
| T16 | Probe phụ timeout | Phân biệt với lỗi thực thi |
| T17 | SSE đổi frame lúc chụp | Ảnh, metrics, action và đánh giá cùng frame |
| T18 | Frame đã hết hạn | Từ chối rõ ràng, không lưu frame khác |
| T19 | Finish khi lệnh chưa rõ kết quả | Chặn hoàn thành đến khi đối soát |
| T20 | Cancel khi recreate | Thu hồi đúng tài nguyên phiên, giữ volume cần bảo toàn |

Gói 5 chạy nhiều phiên test đồng thời trong giới hạn môi trường. Ghi số phiên, độ trễ ACK, số thực thi trùng, trạng thái cuối, container và network còn sót theo project. Không dùng tài nguyên production. Báo riêng các ca chưa chạy hoặc bị skip. Chỉ nghiệm thu Docker thật khi có bằng chứng từ Docker, Runner và Backend tương ứng.
