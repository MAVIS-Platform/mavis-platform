# Studio E2E — trạng thái kiểm thử đầu-cuối và tồn đọng

Cập nhật 2026-12-23 (đợt rà soát E2E sau hardening 2B/LIVE-05). Tài liệu này liệt kê những gì **đã chạy thật** và những gì **còn tồn đọng**, kèm bằng chứng để vòng sau xử lý tiếp.

## Đã chạy và pass

| Hạng mục | Cách chạy | Kết quả |
|---|---|---|
| Full-stack Java→Runner→Docker (STOP/START/SCALE + capture trước/sau + finish/receipt) | `RuntimeStudioApiIntegrationTest#realManagedDotnetRunnerAndDockerFullStackStudioFlow` local (Docker thật) + CI gate `runtime-docker` trong deploy | PASS (local 104s; CI run 51347186631) |
| BM04 Docker QA độc lập (fixture build + full-stack + `ManagedDockerRuntimeTests`) | workflow_dispatch `bm04-docker-qa.yml` run 51351977819 | PASS |
| Browser fixture provenance (2D/3D EN/VI) | `npm run test:studio-provenance` local Chrome | PASS (`STUDIO-PROVENANCE-BROWSER-OK`) |
| Browser fixture 3E UI | `npm run test:three-e-ui` local | PASS (lưu ý: synthetic API) |
| Nightly (C#/Nest benchmarks + HyperMesh Java/trace + browser) | dispatch 51344567618 | PASS cả 2 job |
| Health production | dispatch 51334825336 + probe tay | PASS (401 như kỳ vọng) |
| Restore drill trên VPS | workflow `restore-drill.yml` dispatch 51349861109 | PASS (sau khi sửa bug docker-cp vào mount read-only) |
| Ép lỗi capacity live `USER_ACTIVE_SESSION_LIMIT` | Production thật: student giữ session Lab 1 (RUNNING), lecturer tạo Lab 1 (slot 2/2), tạo tiếp Lab 4 → **409 USER_ACTIVE_SESSION_LIMIT** với details `activeSessions=2/maxActiveSessions=2, availableSlots=0, atCapacity=true, activeUserSessions=1/maxActiveUserSessions=1, activeSessionId=...` | PASS — đã hủy cả 2 session, capacity về 0/2 (`CANCELLED/CONFIRMED`) |
| E2E production `studio-visual` bằng student seed | `MAVIS_E2E_*=sv.java@...` trên Lab 1 workspace Java (`1cb4456c-...`), session `f793d157-...` | Chức năng + benchmark **PASS**: animation p95 20.1ms, 12 telemetry events, gap p95 1155ms; session tự hủy sau chạy. Xem tồn đọng #1 cho visual diff |

Thông tin cấu hình production quan sát được khi chạy: `maxActiveSessions=2`, `maxQueuedSessions=30`, `allocationMode=CAPPED`. Cùng user + cùng Lab tạo session trùng được trả về session đang active (idempotent), lỗi USER_ACTIVE chỉ kích hoạt khi khác Lab.

## Còn tồn đọng

### 1. Golden visual của `studio-visual` gắn với Lab HyperMesh cũ
Baseline `tests/visual-baselines/studio-live/baseline-3d.png` được chụp trên Lab HyperMesh (10 service, trạng thái lỗi đỏ) thuộc workspace acceptance cũ (`564083a4-...`, Lab `b8f82421-...`). Chạy trên Lab 1 Java (4 service) cho diff 23.3% — khác topology/mission, **không phải regression UI** (ảnh thực tế render đúng: LIVE, 4/4, 0% err, legend provenance). Muốn xanh: chạy lại đúng Lab HyperMesh bằng tài khoản sở hữu workspace đó, hoặc chủ đích tạo golden mới cho Lab 1 bằng `--update` (ghi đè baseline đang commit). Lưu ý script chỉ hiện pill LIVE ở vai trò student; chạy bằng lecturer sẽ vào Author Builder và timeout ở bước kiểm tra LIVE.

### 2. `STUDIO_QUEUE_FULL` live chưa ép được an toàn
Production đặt `maxQueuedSessions=30` — ép đầy hàng đợi thật trên VPS production là không an toàn. Giữ bằng chứng unit test (`RuntimePlanningServiceTest`) hoặc ép trên staging bằng cách hạ `MAVIS_RUNTIME_MAX_QUEUED_STUDIO_SESSIONS` tạm thời theo [CAPACITY_LIVE_TEST.md](CAPACITY_LIVE_TEST.md) trong cửa sổ bảo trì.

### 3. Auto-cover/auto-configure trên UI production chưa click
3 tài khoản seed (gv.java lecturer / sv.java student) login production được (đã kiểm chứng 200), nên rào cản không còn là tài khoản. Chưa click vì thao tác này ghi cấu hình topology thật lên Lab production — cần chọn Lab playground và người giữ quyền production thực hiện, rồi verify bằng một phiên validation.

### 4. Tài khoản lecturer test cloud cũ vẫn 401
Account test-only dùng ở các vòng acceptance trước khác với seed `gv.java@mavis.edu.vn` (seed login 200 bình thường). Nếu cần nghiệm thu đúng owner của workspace acceptance cũ (`564083a4-...`), phải khôi phục/xoay account cloud đó theo [ACCOUNTS_AND_ACCEPTANCE.md](ACCOUNTS_AND_ACCEPTANCE.md); rotation mật khẩu test cũng theo tài liệu này.

### 5. Hai browser fixture lệch phiên bản
- `test:lecturer-lms`: timeout chờ text `Foundations` (dữ liệu/text UI đã đổi) — cần cập nhật fixture theo UI hiện tại, không phải lỗi runner.
- `test:course-setup`: kỳ vọng route cũ `/runtime-config?project=...`, UI hiện tại điều hướng `/lab-authoring?...&tab=studio` — cập nhật kỳ vọng trong fixture.

### 6. Biến thể Docker thật của T14/T20
SWAP_VERSION gây crash (T14) và cancel giữa recreate (T20) mới có unit/mock evidence; BM04/full-stack đã cover STOP/START/SCALE + capture + receipt trên Docker thật. Xem [STUDIO_LIVE_T_MATRIX.md](STUDIO_LIVE_T_MATRIX.md).

### 7. Tải đồng thời trên VPS (gói 5)
Chưa chạy — sẽ tranh chấp tài nguyên với người dùng thật trên VPS 3.8GB. Chỉ chạy trên staging/môi trường cô lập, theo quy trình trong T_MATRIX.

### 8. Hạ tầng phụ trợ
- Secret tùy chọn `MAVIS_ALERT_WEBHOOK_URL` chưa đặt — health workflow bỏ qua webhook kèm warning; muốn cảnh báo độc lập GitHub cần đặt secret hoặc uptime bên ngoài (xem BACKUP_AND_ALERTING.md).
- Worker local vẫn vướng SDK pin 10.0.403 (máy dev có 10.0.204); `dotnet test` trong sandbox không spawn được testhost — bằng chứng chính thức từ CI (verify job + BM04).

## Kết luận ngắn

Luồng Studio chính (session thật trên Docker, action START/STOP/SCALE, capture đồng bộ frame, receipt HMAC, capacity limit, UI LIVE + benchmark weak-client) đã có bằng chứng E2E thật cả local, CI và production. Tồn đọng còn lại chủ yếu là: golden visual gắn Lab cũ, queue-full cần staging, auto-cover cần thao tác có chủ đích trên dữ liệu production, và 2 fixture browser lệch phiên bản.
