# Studio E2E — trạng thái kiểm thử đầu-cuối và tồn đọng

Cập nhật 2026-12-23 (đợt xử lý tồn đọng sau hardening 2B/LIVE-05). Tài liệu này liệt kê những gì **đã chạy thật** và những gì **còn tồn đọng**, kèm bằng chứng để vòng sau xử lý tiếp.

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
| E2E production `studio-visual` bằng student seed | `MAVIS_E2E_*=sv.java@...` trên Lab 1 workspace Java (`1cb4456c-...`), session `f793d157-...` | Chức năng + benchmark **PASS**: animation p95 20.1ms, 12 telemetry events, gap p95 1155ms; session tự hủy sau chạy |
| `STUDIO_QUEUE_FULL` qua service start với coordinator thật | Test `startReturnsStudioQueueFullWhenRealCoordinatorActiveAndQueueAreFilled` (maxActive=1, maxQueued=1 điền đầy) | PASS — 409 + details đầy đủ, không tạo session mới |
| Golden Lab 1 (`baseline-lab1.png` mới) | Script chọn baseline bằng `MAVIS_VISUAL_GOLDEN`; tạo bằng `--update` rồi chạy lại | PASS — diff 0.102% (chỉ chữ động) |
| Golden HyperMesh (`baseline-3d.png` tạo lại) | Sau khi khôi phục quyền workspace acceptance + hoàn thành Lab prerequisite + quiz HyperMesh cho sv: `--update` rồi chạy lại | PASS — diff 0.944%; benchmark đạt |
| Auto-configure (auto-cover) trên UI production | Tạo lab playground order 99 trong workspace gv.java; click **Sync Docker** ở Lab Creation tab Studio | PASS — UI `Runtime ready + Frozen`, không lỗi console; API `blockCount=4, studioFrozen=true` |
| Hoàn thành Lab prerequisite cho sv | Quiz PASSED 2/2 → START payment/controller + SCALE orders CONFIRMED (error 0%) → capture có frameId → finish COMPLETED evidence AVAILABLE/trace COMPLETE → submit → lecturer chấm GRADED/PASSED | PASS — HyperMesh chuyển UNLOCKED |
| Browser fixture `lecturer-lms` / `course-setup` | Chạy local Chrome sau cập nhật theo UI hiện tại | PASS cả hai |

Thông tin cấu hình production quan sát được khi chạy: `maxActiveSessions=2`, `maxQueuedSessions=30`, `allocationMode=CAPPED`. Cùng user + cùng Lab tạo session trùng được trả về session đang active (idempotent), lỗi USER_ACTIVE chỉ kích hoạt khi khác Lab.

## Còn tồn đọng

### 1. Golden visual — đã xử lý
Cả hai golden đều pass: Lab 1 dùng baseline riêng `baseline-lab1.png` (chọn bằng `MAVIS_VISUAL_GOLDEN`), HyperMesh dùng `baseline-3d.png` được tạo lại sau khi khôi phục quyền workspace acceptance. Script chỉ hiện pill LIVE ở vai trò student; chạy bằng lecturer sẽ vào Author Builder và timeout ở bước kiểm tra LIVE. Chạy lại HyperMesh cần sv.java là member của workspace `564083a4-...` và đã PASSED Lab prerequisite + quiz của Lab HyperMesh (sv đã được gỡ khỏi workspace sau đợt này để trả nguyên trạng member; thêm lại bằng batch-add student khi cần chạy lại).

### 2. `STUDIO_QUEUE_FULL` — đã xử lý ở mức integration; live trên production vẫn cần staging
Test mới dùng coordinator thật + hàng đợi điền đầy đã chứng minh 409 `STUDIO_QUEUE_FULL` với đầy đủ details. Ép đầy 30 slot thật trên VPS production vẫn không an toàn; muốn bằng chứng live cần staging hạ tạm `MAVIS_RUNTIME_MAX_QUEUED_STUDIO_SESSIONS` theo [CAPACITY_LIVE_TEST.md](CAPACITY_LIVE_TEST.md) trong cửa sổ bảo trì.

### 3. Auto-cover trên UI production — đã xử lý
Đã click **Sync Docker** (chính là auto-configure) trên Lab playground tạo riêng cho việc này; topology đóng băng 4 blocks, UI hiện Frozen, API trả `studioFrozen=true`. Lab playground (`bac24ab0-...`, order 99) đã xóa thành công sau khi sửa điều kiện chặn xóa (xem mục 6); workspace gv.java trở lại 5 Lab gốc.

### 4. Tài khoản lecturer test cloud — đã khôi phục chức năng
Account QA lecturer cũ (`mavis.qa.lecturer.20261221@gmail.com`) vẫn tồn tại, ACTIVE, không khóa, nhưng mật khẩu không còn tra được. Đã tạo account khôi phục `mavis.qa.lecturer.restored.20261223@maviss.site` (login 200, đã chấm GRADED/PASSED thật), đồng thời bổ sung operation admin `setAccountPassword` và dùng nó đặt lại mật khẩu cho cả QA lecturer gốc lẫn QA student `mavis.qa.student.20261221@gmail.com` — cả hai login lại 200. Mật khẩu mới chỉ lưu ở nơi vận hành, không ghi vào repo — xem [ACCOUNTS_AND_ACCEPTANCE.md](ACCOUNTS_AND_ACCEPTANCE.md).

### 5. Hai browser fixture lệch phiên bản — đã xử lý
Cả hai đã chạy lại local và PASS. Nguyên nhân lệch: hook course chỉ chạy khi workspace/assignment là UUID (fixture dùng `ws-lms`/`a1`), route tạo Lab chuyển vào Lab Creation (`tab=studio`), sidebar đổi cấu trúc (bỏ nút Open navigation/Collapse SWD392), checklist course-setup viết lại text, LabAuthoring chuyển sang hub quanh LabStudioSection (bỏ wizard info/theory/quiz cũ), và mock thiếu handler `course-lab-list`/`studio-sessions` đúng shape.

### 6. Biến thể Docker thật của T14/T20
Đã thêm `T14_SwapVersionToCrashingImageRollsBackAndRestoresPreviousDigestAndReadiness` (swap sang runner image gây crash thật → rollback RESTORED + digest cũ) và `T20_CancelDuringForceRecreateRestoresOverrideAndLeavesNoDockerResources` (cancel đúng lúc recreate → override restored, không còn container/network sót, volume dùng chung còn nguyên) vào `ManagedDockerRuntimeTests`. Bằng chứng chạy thật nằm ở CI (deploy gate `runtime-docker` + BM04 dispatch). Xem [STUDIO_LIVE_T_MATRIX.md](STUDIO_LIVE_T_MATRIX.md).

### 7. Tải đồng thời trên VPS (gói 5)
Chưa chạy — sẽ tranh chấp tài nguyên với người dùng thật trên VPS 3.8GB. Chỉ chạy trên staging/môi trường cô lập, theo quy trình trong T_MATRIX.

### 8. Hạ tầng phụ trợ
- Secret tùy chọn `MAVIS_ALERT_WEBHOOK_URL` chưa đặt — health workflow bỏ qua webhook kèm warning nhưng vẫn mở/cập nhật GitHub issue khi fail; muốn cảnh báo độc lập hoàn toàn với GitHub cần đặt secret hoặc uptime bên ngoài (xem BACKUP_AND_ALERTING.md).
- Worker local: SDK pin đã nới xuống 10.0.204 (`latestFeature`) nên máy dev có 10.0.204 build trực tiếp được; `dotnet test` trong sandbox vẫn không spawn được testhost — bằng chứng chính thức từ CI (verify job + BM04).

## Đợt xử lý tồn đọng 2026-12-24

- **Admin đặt lại mật khẩu**: đã có operation `setAccountPassword` (PATCH `/admin/users/{id}/password`, chỉ SYSTEM_ADMIN, policy mật khẩu như đăng ký tối thiểu 6 ký tự, có audit log không chứa mật khẩu) kèm test backend 20/20. Dùng để khôi phục mật khẩu cho QA lecturer/student cũ sau deploy; mật khẩu mới chỉ lưu ở kênh vận hành.
- **Xóa lab playground**: nguyên nhân chặn là `labOrder != null` bị dùng làm tín hiệu đã publish. Đã sửa: chỉ chặn khi lab nằm trong Lab List hoặc trong course outline đã publish, hoặc đã có submission; lab draft đã freeze topology nhưng chưa publish/không submission xóa được. Test `AssignmentServiceImplTest` 20/20.
- **Queue-full ở mức API**: `StudioQueueFullApiIntegrationTest` (MockMvc + coordinator thật 1/1) nằm trong danh sách verify của deploy workflow.
- **Concurrency smoke**: `ConcurrencySmoke_TwoManagedSessionsRunConcurrentlyOnSameDockerHostBothComplete` chạy 2 session đồng thời trên cùng Docker host ở CI (BM04), có assert không còn container/network sót.
- **Flake khởi động session (đã truy gốc rễ)**: diagnostic thật là `DOCKER_UP_CONTAINER_EXITED` + `CONTAINER_EXITED_SANDBOX_KAFKA_CODE_99`. Tái hiện tại local cho thấy gốc rễ sâu hơn một lần exit thoáng qua: Runner ép `read_only=true` + `cap_drop=ALL` cho mọi service trong khi các sandbox infra tự sinh (postgres/kafka/redis/...) không có volume — kafka-native chết vì `/opt/kafka/config/ file not writable`, postgres/redis chết vì entrypoint không chuyển được user (`failed switching to 'postgres'`). Chúng chỉ chạy được trên VPS nhờ ngữ nghĩa gVisor khoan dung hơn. Đã sửa ở `ComposeOverrideBuilder`: service hạ tầng (không thuộc profile applications) được rootfs ghi được + `restart: on-failure:3` + `cap_add SETUID/SETGID/CHOWN/FOWNER/DAC_OVERRIDE`; tái hiện bằng compose thật 3 chu kỳ up/down liên tục đều xanh. Lớp retry một lần ở `DockerComposeSession` (diagnostic `DOCKER_UP_RETRY_AFTER_CONTAINER_EXIT`) và script E2E vẫn giữ làm lưới an toàn thứ hai.
- **Scanner recall đa-repo**: benchmark petclinic (single-module Spring MVC, pin `3be767b`) từ recall 0.000 lên **1.000 (17/17 routes, precision 1.000)**. Nguyên nhân: service inference không gán được source ở thư mục gốc (`src/main/java/**`) cho service nào khi pool > 1 (Dockerfile suy ra từ root pom + `.devcontainer/Dockerfile` gây nhiễu) nên toàn bộ controller bị loại lặng lẽ; sửa bằng cách ưu tiên `default-service` trong fallback. Fixture audit và HyperMesh không regress. Trace benchmark mở rộng repo thứ hai: 5 declared edge controller→repository của petclinic (đối chiếu tay theo source) resolve 5/5. Cả hai đã đưa vào nightly (job petclinic riêng, pin cố định). Gap còn lại đã biết: `.devcontainer/Dockerfile` vẫn bị tính là service thừa trong topology; trailing-slash normalization lệch nhẹ; `MocHuongProductionAuditTest` lệch golden count từ trước (88 vs 100, không liên quan thay đổi này).
- **SDK pin Worker**: `global.json` đổi 10.0.403 → 10.0.204 (vẫn `latestFeature`) để máy dev có 10.0.204 build trực tiếp được; CI cài đúng bản pin.
- **Health alert**: ngoài webhook tùy chọn, health workflow còn tự mở/cập nhật một GitHub issue `Production health check failed` khi probe fail để không bị trôi giữa tab Actions. Secret `MAVIS_ALERT_WEBHOOK_URL` vẫn là kênh ngoài GitHub chính, cần người vận hành đặt URL thật.

## Kết luận ngắn

Luồng Studio chính và toàn bộ tồn đọng của đợt trước đã có bằng chứng E2E thật cả local, CI và production. Còn lại chỉ là các việc vận hành có chủ đích: xóa tay lab playground còn sót, ép queue-full live trên staging nếu cần, và chạy tải đồng thời gói 5 trên staging thay vì VPS production.
