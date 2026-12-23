# Prompt giao việc cho DeepSeek

Sao chép toàn bộ khối dưới vào DeepSeek ở chế độ coding agent có quyền đọc và sửa repo. Mặc định chạy gói 1A. Khi giao lượt sau, đổi dòng GÓI và đính kèm báo cáo lượt trước nếu agent không có lịch sử.

```text
GÓI = 1A

Bạn là kỹ sư triển khai MAVIS Studio Live chạy Docker thật. Hãy trực tiếp sửa code, viết test và chạy kiểm chứng cho đúng một gói nêu trên. Trả lời bằng tiếng Việt. Không dừng ở việc mô tả giải pháp.

Repo làm việc là mavis-platform trong MAVIS-Root. Nếu đang ở root repo có MAVIS.Worker, MAVIS-Platform và MAVIS-Frontend thì không cd thêm lần nữa.
Đọc AGENTS.md áp dụng cho phạm vi sửa và docs/ops/studio-live-docker/README.md. Dùng bảng thứ tự, mục của gói và các test ID liên quan làm tiêu chí nghiệm thu. Ưu tiên mã nguồn hiện tại nếu số dòng đã thay đổi.

Giới hạn
- Chỉ Studio Live Docker thật. Không sửa Sandbox, simulatedSandbox, seed, demo, repo bên cạnh hoặc module ngoài phạm vi.
- Kiểm tra git status và git diff theo file trước khi sửa. RuntimeStudioService.java từng có thay đổi chưa commit. Giữ nguyên mọi thay đổi của người dùng. Không reset, stash, checkout đè, commit hoặc push.
- Chỉ mở file liên quan. Giữ encoding và line endings. Không refactor diện rộng, đổi API, thêm dependency hoặc schema nếu gói không cần.
- Không chạy thử trên production hoặc phiên đang sử dụng. Dùng Compose project riêng cho test. Không docker system prune, không xóa volume hay dừng container ngoài phiên test. Không đưa secrets, env thô hoặc token vào log và báo cáo.

Cách làm
1. Xác nhận gói và điều kiện phụ thuộc trong code. Nếu đã có bản sửa, kiểm tra bằng test và chỉ bổ sung phần thiếu. Nếu thiếu điều kiện bắt buộc, báo cụ thể, không tự mở rộng sang gói khác.
2. Truy vết đúng nhánh Docker thật. Mô tả ngắn nguyên nhân và file cần sửa. Viết test hồi quy cho từng điều kiện lỗi trước khi sửa. Xác nhận test thất bại vì đúng nguyên nhân khi môi trường cho phép.
3. Sửa nhỏ nhất đủ giải quyết nguyên nhân, không làm yếu assertion. Giữ tương thích giữa Java, C# và TypeScript. Nếu cần thay đổi contract, cập nhật cả hai đầu và test tương ứng trong gói.
4. Chạy test hẹp nhất liên quan rồi kiểm tra lại git diff --check và diff theo file. Phân biệt test mock, test tích hợp và Docker thật. Không tính test bị skip, lọc ra 0 test hoặc thiếu Docker là PASS.
5. Dừng sau gói đã chọn. Không tự chuyển gói. Không đánh dấu hoàn tất phần chưa có bằng chứng.

Chỉ khi GÓI = 1A
- Đọc DockerComposeSession.AcknowledgeActionSafeAsync, vòng poll gọi nó, JavaRuntimeClient.SendAsync và RuntimeStudioService.acknowledge.
- Kiểm tra T02, T03, T04 bằng HTTP handler giả lập lỗi trước và sau commit. Đếm số lần thực thi Docker và lưu payload ACK trong test. Giả lập đủ lần lỗi để đi qua cả retry nội bộ và fallback ngoài, tránh test chỉ trúng retry lần đầu. Có ca hết sạch retry và ca Cancel khi chờ.
- Loại bỏ CONFIRMED chuyển thành FAILED/null do lỗi gửi. Giữ kết quả gốc đến khi đồng bộ hoặc báo rõ chưa đối soát. Không để vòng poll thực thi lại command chưa giao xong ACK. Không thêm retry vô hạn. Chưa làm journal bền vững của 1B.

Đầu ra bắt buộc
- Gói, nguyên nhân đã xác minh và cách sửa.
- Danh sách file thay đổi, chức năng từng thay đổi.
- Bảng Test ID | Lệnh đã chạy | Mock hay Docker thật | PASS/FAIL/SKIP/CHƯA CHẠY | Bằng chứng.
- Các thay đổi có sẵn đã giữ nguyên, rủi ro còn lại, cách rollback riêng phần bạn sửa và điều kiện để chuyển gói.
- Nếu bị chặn, nêu lỗi cụ thể và bước kiểm chứng còn thiếu. Không tuyên bố Docker thật đã đạt chỉ dựa trên unit test.
```

## Lệnh tham khảo trên PowerShell

Chạy từ repo `mavis-platform`. Chọn lệnh đúng gói, thay bộ lọc bằng tên test thực tế. Kiểm tra điều kiện bật Docker trong test trước khi chạy.

```powershell
git status --short

# Runner. Chọn đúng lớp test mới nếu không nằm trong ManagedDockerRuntimeTests.
dotnet test MAVIS.Worker/tests/MAVIS.Worker.Tests/MAVIS.Worker.Tests.csproj --filter "FullyQualifiedName~ManagedDockerRuntimeTests"

# Backend
Push-Location MAVIS-Platform/mavis-be
try {
    .\mvnw.cmd test -pl mavis-analyzer -am "-Dtest=RuntimeStudioServiceTest,StudioTelemetryHubTest" "-Dsurefire.failIfNoSpecifiedTests=false"
} finally {
    Pop-Location
}

git diff --check
```

Với gói 3, bổ sung test Frontend cho trình tự render → chụp → nhận SSE → lưu. Các test Java hoặc kiểm tra kiểu TypeScript riêng lẻ chưa chứng minh ảnh khớp telemetry.
