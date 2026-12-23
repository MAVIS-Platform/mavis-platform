# Studio Live — ma trận nghiệm thu T01–T20 (trạng thái bằng chứng)

Cập nhật 2026-12-23. Mức bằng chứng: **U** = unit/mock test trong repo, **D** = Docker thật qua CI (`bm04-docker-qa.yml`: Java→Runner full-stack + `ManagedDockerRuntimeTests` trên runner Ubuntu), **V** = chạy trên VPS production (chưa thực hiện trong đợt này — cần cửa sổ vận hành riêng, không ship kèm code).

| ID | Ca | Mức hiện có | Ghi chú |
|---|---|---|---|
| T01 | Poll cùng actionId 10 lần, một tác dụng Docker | U | Journal/recovery tests (`StudioActionJournalTests`, `StudioActionRecoveryEvidenceTests`) |
| T02 | Mất ACK sau Scale, giữ kết quả gốc | U | 1A ACK retry giữ payload; recovery evidence tests |
| T03 | Commit xong mất response, hội tụ | U | ACK 409 đối chiếu khi có hỗ trợ |
| T04 | Backend 500 rồi phục hồi, ACK giữ payload gốc | U | JavaRuntimeClient retry + Runner giữ kết quả chờ gửi |
| T05 | Restart trước/sau ghi kết quả | U | Chưa rõ → đối soát; đã rõ → phát lại ACK |
| T06 | Startup chậm còn heartbeat | U | Tách requested/dispatched/started/heartbeat/completed (1B) |
| T07 | Runner chết giữa lệnh | U | Phát hiện stale, chặn lệnh xung đột |
| T08 | Scale 1→3, ba replica ready | U+D | BM04 ManagedDocker + full-stack flow |
| T09 | Scale 3→1, không container thừa | U+D | Như trên |
| T10 | Throttle + Scale vòng, inspect quota từng replica | U | 2A desired/observed/verified; T11 cover lỗi docker update |
| T11 | docker update trả lỗi | U | Không báo CPU thành công đầy đủ |
| T12 | Pause/Resume ba replica đúng tập container | U | Gói 2B: exact container-ID set + subset-fail test |
| T13 | SET_ENV gây startup lỗi → rollback xác minh | U | Gói 2B: recreate-fail rollback, env verify không lộ giá trị |
| T14 | SWAP_VERSION gây crash → digest cũ + readiness | U+D* | U: digest-mismatch rollback; D* chỉ khi BM04 fixture có SWAP crash — chưa có ca crash thật, giữ U |
| T15 | Replica crash trong readiness | U | Không xác nhận sai (NOT_VERIFIED) |
| T16 | Probe phụ timeout ≠ lỗi thực thi | U | LIVE-08 warnings/verificationStatus |
| T17 | SSE đổi frame lúc chụp | U | LIVE-05 frameId pin + freeze; chưa browser E2E với Docker thật |
| T18 | Frame hết hạn → STUDIO_FRAME_EXPIRED | U | Không lưu frame khác; snapshot-count assert |
| T19 | Finish khi lệnh chưa rõ kết quả | U | Chặn hoàn thành đến khi đối soát (1B) |
| T20 | Cancel khi recreate | U | Gói 2B: ROLLBACK_SKIPPED_CANCELLED, override đã restore; real-Docker cancel thuộc BM04 mở rộng |

## Cách chạy bằng chứng Docker thật (gói 4)

Dispatch tay workflow `BM04 real Docker QA` (`.github/workflows/bm04-docker-qa.yml`) trên nhánh chứa thay đổi; workflow tự build fixture, chạy full-stack Java→Runner rồi `ManagedDockerRuntimeTests`. Báo cáo riêng các ca bị skip (điều kiện skip trong test phải được đọc trước khi kết luận).

## Gói 5 — tải đồng thời trong giới hạn VPS

Không chạy trong đợt ship code. Quy trình vận hành: đặt `MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS` thấp (hiện production cấu hình 1 theo handoff), ghi số phiên, độ trễ ACK, số thực thi trùng, container/network còn sót theo project sau mỗi phiên, prune image cũ trước khi chạy. Ép lỗi capacity live an toàn: xem [CAPACITY_LIVE_TEST.md](CAPACITY_LIVE_TEST.md).

Nightly/health đã dispatch tay và xác nhận chạy thật 2026-12-23: nightly run 51334818070 success (gồm job browser provenance), health run 51334825336 success.
