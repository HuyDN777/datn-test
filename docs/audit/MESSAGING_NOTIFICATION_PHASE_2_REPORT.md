# Báo cáo Phase 2 – Hiệu năng Messaging & Notification

Ngày kiểm tra **29/11/2026**. Đối chiếu [audit ban đầu](MESSAGING_NOTIFICATION_AUDIT.md) và [báo cáo Phase 1](MESSAGING_NOTIFICATION_PHASE_1_REPORT.md). Backend tiếp tục dùng Spring Boot 4.1.1. Thay đổi tập trung vào REST, SQL và hành vi đồng bộ client.

## 1. Executive Summary

- Trang 50 tin giảm **157 → 9** statement Hibernate ở cả ba cỡ nhóm, gồm kiểm JWT/owner/membership trong request.
- Summary 20 nhóm giảm **21 → 1** HTTP request, **3.323 → 4** statement và **793.253 → 10.061** byte JSON.
- Badge inbox 10.000 thông báo giảm **30 → 3** statement trong toàn request. Cursor deep chat chỉ đọc 50 dòng trong phép đo SQL.
- Maven verify hoàn tất **18/18 ca**, Web build và Mobile typecheck đạt. Test settlement ngoài phạm vi vẫn lỗi ở baseline Phase 2.

## 2. Thuật toán trước và sau

| Hạng mục | Trước | Sau |
|---|---|---|
| DTO trang chat | Tra attachment, receipt, reaction cho từng tin và tra user nhiều lần. | Tải attachments/receipts/reactions theo tập ID của trang, users theo tập sender và reactor. Dựng DTO trong bộ nhớ, giữ sender, signed URL, reactions và toàn bộ read receipts. |
| Lịch sử chat | Offset, thứ tự chủ yếu theo \`created_at\`. | Keyset bằng tuple \`(created_at, id)\`, sắp xếp DESC cùng cả hai cột, lấy \`limit + 1\`. Edit thay \`updated_at\` nên vị trí lịch sử giữ ổn định. Cả cursor và offset kế thừa gate membership và điều kiện chưa xóa. |
| Unread chat | Hai API dùng cùng bộ lọc Phase 1 nhưng danh sách nhóm đếm từng nhóm, một số màn hình tự đếm trong 50 tin. | Thêm một aggregate theo danh sách group ID đã xác thực, tái sử dụng predicate \`NOT EXISTS\`, bỏ sender và soft-delete. Summary, group list và unread endpoint cho cùng định nghĩa. Receipt insert và timestamp Phase 1 được giữ. |
| Preview | Mobile widget tải \`/groups\` rồi gọi lịch sử tin đầu từng nhóm, mang theo DTO và số liệu tài chính. | Snapshot summary qua membership, lấy tin cuối bằng lateral index scan và một query aggregate unread. Nhóm trống vẫn có row. Tin xóa bị bỏ qua, preview tin thu hồi và expense card dùng nội dung chung. |
| Notification | Offset có total, badge dùng tổng cộng thêm count riêng cho enum priority/type. | Cursor giữ filter, offset giữ total đã sửa ở Phase 1. Badge dùng một count đơn. Endpoint breakdown cũ gom bucket \`GROUP BY (type,priority)\` trong một truy vấn rồi cộng các tổng trong service. |
| Polling | Nhiều timer theo màn hình, callback có thể chồng lên nhau, Mobile gọi lịch sử cho cả danh sách nhóm. | Mỗi tài nguyên theo tài khoản có một vòng hẹn lần sau khi request hoàn tất. Single-flight, hủy timer khi không còn subscriber, dừng timer khi background, tải lại khi focus/active, retry lũy thừa với jitter trần 120 giây. Dữ liệu đã hiển thị được giữ khi request lỗi. |

## 3. File thay đổi

- Backend cursor và cấu hình. \`common/pagination/HistoryCursor.java\`, \`application.yml\` và migration V78.
- Chat. \`GroupController\`, \`GroupMessageService\`, \`GroupService\`, \`GroupMessageRepository\`, \`GroupMessageReadRepository\`. Repository attachment và reaction tái sử dụng query batch hiện có.
- Notification. \`NotificationController\`, \`NotificationService\`, \`NotificationRepository\`.
- Web. \`restPolling.ts\`, \`groupApi.ts\`, \`useChatHistory.ts\`, \`GroupManagementScreen.tsx\`, \`notificationApi.ts\`, \`NotificationDropdown.tsx\` và \`NotificationScreen.tsx\`.
- Mobile. \`restPolling.ts\`, \`groupApi.ts\`, \`useChatHistory.ts\`, \`GroupScreen.tsx\`, \`FloatingChatIcons.tsx\`, \`notificationApi.ts\`, \`NotificationsScreen.tsx\`, \`HomeHeader.tsx\` và \`ProfileScreen.tsx\`.
- QA. \`MessagingPhaseTwoPostgresTest.java\` và \`MessagingPhaseTwoBenchmarkTest.java\`.

## 4. API contract mới

| Endpoint | Hợp đồng |
|---|---|
| \`GET /api/v1/groups/{id}/messages/history?size=50&cursor=…\` | \`{items, hasMore, nextCursor}\`, mới nhất trước, 1–100 tin, 400 nếu cursor không hợp lệ/sai nhóm, 404 nếu user ngoài phạm vi. Không tính tổng lịch sử. |
| \`GET /api/v1/groups/chat-summary\` | Mảng summary gồm groupId/name/avatar/type, memberCount, lastMessageId/preview/type/at, lastSenderId/name, unreadCount và notificationEnabled. Chỉ nhóm còn tồn tại và user là member. Sort theo timestamp hoạt động, tie-break bằng group ID. |
| \`GET /api/v1/notifications/history?page_size=30&cursor=…\` | Envelope có \`data.items/hasMore/nextCursor\`. Có \`is_read,type,priority\`. Cursor gắn owner và filter. 1–100 mục. |
| \`GET /api/v1/notifications/badge\` | \`data.unread_count\`. Endpoint \`/unread-count\` cũ vẫn trả theo tổng, priority và type. |
| API offset và ghi hiện tại | Duy trì shape và metadata tổng. POST gửi lại, mark-read và các API ghi, gồm scheduler, giữ xử lý Phase 1. |

Cursor là chuỗi Base64 URL-safe chứa phiên bản, phạm vi và tuple, được kiểm tra cấu trúc và phạm vi ở API. Backend cấp quyền riêng trước truy vấn. Cursor lịch sử dùng thứ tự dữ liệu hiện tại, không mang ý nghĩa commit sequence hoặc replay realtime.

## 5. Migration và index

[V78__messaging_notification_history_indexes.sql](../../backend/src/main/resources/db/migration/V78__messaging_notification_history_indexes.sql) thêm hai index partial với \`deleted_at IS NULL\`:

- \`idx_group_messages_live_history (group_id, created_at DESC, id DESC)\`
- \`idx_notifications_live_history (user_id, created_at DESC, id DESC)\`

Hai index bổ sung cột tie-break và phạm vi sống so với các index hiện có. Giữ các index cũ, PK receipt \`(message_id,user_id)\`, index user của receipt và partial index unread của notification. Không thêm index receipt hoặc unread mới trong phase này. Các operation unread giữ định nghĩa hiện tại và được đo bên dưới.

Đã thử index concurrent trên hai DB kiểm thử. Cả hai chờ `virtualxid`, kể cả khi chuyển Flyway sang advisory lock cấp phiên. V78 cuối cùng dựng index trong transaction và giới hạn thời gian **chờ** khóa bằng `SET LOCAL lock_timeout = '5s'`. Cần cửa sổ bảo trì trên DB đích vì DDL có thể chặn writes trong lúc build sau khi lấy được khóa. Hai index được kiểm `pg_index.indisvalid` sau migrate. [Flyway PostgreSQL lock](https://documentation.red-gate.com/flyway/reference/configuration/flyway-namespace/flyway-postgresql-namespace/flyway-postgresql-transactional-lock-setting) · [PostgreSQL 15 CREATE INDEX](https://www.postgresql.org/docs/15/sql-createindex.html)

## 6. SQL execution plan

| Workload | Baseline | Phase 2 |
|---|---|---|
| Offset 99.900, LIMIT 50, nhóm 100.000, dùng cùng thứ tự timestamp+ID để cô lập hiệu quả index | 103,065 ms, index cũ trả 100.000 row qua sort có spill, 3.388 shared hit | 31,683 ms trên index mới, scan 99.950 row, 3.783 shared hit |
| Keyset ở cùng vùng sâu | Offset là luồng baseline | 0,102 ms, index mới, trả 50 row, 6 shared hit |
| Unread NOT EXISTS, nhóm 100.000, plan tại thời điểm chạy harness | 124,102 ms, index scan 100.000 messages, 236.722 shared hit | 175,560 ms, scan 100.000 messages, 237.117 shared hit. Không có bằng chứng tăng tốc cho phép đếm đơn lẻ này. |
| Badge SQL, 10.000 thông báo | 2,104 ms, 6.666 unread, 239 shared hit | 2,421 ms, 6.666 unread, 264 shared hit. Lợi ích API đến từ giảm số query. |

Kiểm thêm ứng viên receipt `(user_id,message_id)` sau `VACUUM ANALYZE`. Ở nhóm 100.000 tin, planner dùng Hash Anti Join và scan tuần tự receipt với hoặc không có ứng viên, cùng **4.524 shared hits**. Các lần đo đơn lẻ là 135,668 và 120,231 ms, khác thời điểm/cache. Kết quả không chứng minh lợi ích từ index vì plan không chọn nó. Index thử nghiệm được rollback.

Hai index mới chiếm **13.230.080 byte** cho chat và **720.896 byte** cho notification trên fixture đã seed. Dựng index trên DB baseline đã seed mất 159,010 ms và 16,382 ms trong lần thử rollback. V78 trên DB test mới chạy 14 ms, `indisvalid=true` cho cả hai. Không dùng các mốc này để dự báo thời gian rollout production.

INSERT tổng hợp 1.000 row trong transaction rollback cho thấy chat tăng shared hits từ **11.068 → 14.085**, notification **21.234 → 23.103** sau khi tạo index. Thời gian chat 103,855 → 76,796 ms và notification 52,620 → 52,062 ms trong hai lượt nóng lạnh khác nhau. Số buffer thể hiện thêm công việc ghi index, còn độ trễ ghi ổn định cần nhiều lượt trên dữ liệu production-like.

## 7. Benchmark API và database

Hai DB PostgreSQL 15.19 cô lập cùng Docker host. Baseline lấy snapshot source trước các chỉnh sửa Phase 2, giữ migration V77. Optimized dùng V78. Seed tổng hợp có nhóm 1.000, 10.000 và 100.000 tin, body 80 ký tự và receipt cho gần 1/3 tin ở tài khoản đọc trang. Danh sách summary được thử với 1/5/10/20 nhóm, mỗi nhóm 1.000 tin. Inbox thử 100/1.000/10.000 thông báo.

Mỗi case dùng 3 lượt warm-up, 10 lượt đo liên tiếp. Thời gian MockMvc qua Spring Security, controller, Hibernate, PostgreSQL và serialize JSON; payload là byte UTF-8 chưa nén. SQL là số prepared statement Hibernate, gồm auth khi phát sinh, không gồm câu JDBC riêng của seed/plan. Luồng 1+G baseline phát requests nối tiếp trong harness, nên latency tổng không đại diện chính xác wall-clock của client gửi song song. P95 và P99 trùng trong mẫu 10 lượt theo nearest-rank. Không đo mạng VPS, CPU/RAM hoặc giới hạn throughput production.

| Workload | Trước avg/p50/p95/p99 ms | Sau avg/p50/p95/p99 ms | SQL trước → sau | JSON byte trước → sau | HTTP trước → sau |
|---|---:|---:|---:|---:|---:|
| Trang chat 1.000 | 201,99 / 193,28 / 272,11 / 272,11 | 40,72 / 37,79 / 52,45 / 52,45 | 157 → 9 | 39.169 → 38.995 | 1 → 1 |
| Trang chat 10.000 | 204,26 / 191,37 / 273,60 / 273,60 | 30,77 / 29,04 / 37,08 / 37,08 | 157 → 9 | 39.171 → 39.033 | 1 → 1 |
| Trang chat 100.000 | 198,97 / 194,34 / 236,27 / 236,27 | 34,70 / 33,84 / 41,52 / 41,52 | 157 → 9 | 39.173 → 39.033 | 1 → 1 |
| Nhóm summary 1 | 175,31 / 175,11 / 182,84 / 182,84 | 21,06 / 20,83 / 23,95 / 23,95 | 169 → 4 | 39.984 → 504 | 2 → 1 |
| Nhóm summary 5 | 801,84 / 786,34 / 915,40 / 915,40 | 28,52 / 27,97 / 32,27 / 32,27 | 833 → 4 | 198.554 → 2.516 | 6 → 1 |
| Nhóm summary 10 | 1.407,63 / 1.369,58 / 1.491,78 / 1.491,78 | 33,09 / 32,04 / 37,82 / 37,82 | 1.663 → 4 | 396.663 → 5.031 | 11 → 1 |
| Nhóm summary 20 | 3.050,54 / 2.923,01 / 3.701,31 / 3.701,31 | 49,83 / 48,77 / 59,25 / 59,25 | 3.323 → 4 | 793.253 → 10.061 | 21 → 1 |
| Inbox 100 | 16,67 / 17,38 / 18,16 / 18,16 | 12,06 / 11,73 / 13,15 / 13,15 | 5 → 3 | 12.076 → 12.172 | 1 → 1 |
| Badge 100 | 29,74 / 29,33 / 31,73 / 31,73 | 9,43 / 9,30 / 10,49 / 10,49 | 30 → 3 | 113 → 43 | 1 → 1 |
| Inbox 1.000 | 15,36 / 15,70 / 17,14 / 17,14 | 12,94 / 12,84 / 14,66 / 14,66 | 5 → 3 | 12.029 → 12.172 | 1 → 1 |
| Badge 1.000 | 35,21 / 33,82 / 43,67 / 43,67 | 10,24 / 10,31 / 10,96 / 10,96 | 30 → 3 | 117 → 44 | 1 → 1 |
| Inbox 10.000 | 20,99 / 20,72 / 24,07 / 24,07 | 10,29 / 10,18 / 11,45 / 11,45 | 5 → 3 | 12.082 → 12.122 | 1 → 1 |
| Badge 10.000 | 36,29 / 35,97 / 38,88 / 38,88 | 10,89 / 10,40 / 13,59 / 13,59 | 30 → 3 | 121 → 45 | 1 → 1 |

Mỗi workload trong bảng có 0 lỗi trong 10 lượt đo. Harness: [MessagingPhaseTwoBenchmarkTest.java](../../backend/src/test/java/com/finance/finance/MessagingPhaseTwoBenchmarkTest.java).

## 8. Kết quả giảm N+1

Cả nhóm 1.000, 10.000 và 100.000 tin đều giảm 157 → 9 statement cho trang 50 tin. Trong 9 câu có bước bảo mật, membership và batch DTO. Cursor loại COUNT lịch sử. Trang offset cũ cũng dùng batch DTO nhưng có thể thêm COUNT phục vụ metadata.

Giữ \`readByUserIds\` cho tương thích. Mỗi UUID trong JSON array tốn xấp xỉ 39 byte gồm dấu nháy và phân cách, chưa tính key và cấu trúc JSON. Nhóm có nhiều người đọc có thể tăng payload theo số receipt. Phase 2 chỉ tách payload preview/badge, chưa tách API receipt chi tiết khỏi lịch sử.

## 9. Kết quả giảm HTTP request

Widget chỉ lấy một summary cho cả danh sách. Shared resource cấp cùng dữ liệu summary cho widget và danh sách nhóm Mobile; màn hình quản lý tài chính vẫn lấy metadata nhóm qua API hiện có khi mở hoặc refresh. Không gọi trang 50 tin theo từng group cho preview. Chủ động giữ polling phòng Web 2,5 giây và Mobile 3,5–4 giây theo màn hình; resource trùng dùng interval ngắn hơn và không có hai timer song song. Summary Mobile 4 giây lúc popup mở và 15 giây ở nền giao diện foreground, Web 10 giây trong CHAT và 15 giây ngoài phòng. Badge 30 giây; chỉ tải inbox khi ở trang inbox hoặc dropdown mở. Poll dừng khi Web hidden hoặc Mobile background.

## 10. Kết quả concurrency và group lock

| Workload | Thao tác | Ops/s | Avg transaction proxy ms | P95 ms | Backend bị block cộng dồn / lượt lấy mẫu | Lỗi |
|---|---:|---:|---:|---:|---:|---:|
| Gửi cùng nhóm | 16 | 25,28 | 147,78 | 281,52 | 96 / 37 | 0 |
| Mark-read cùng nhóm | 16 | 66,94 | 54,82 | 85,93 | 36 / 15 | 0 |
| Gửi cùng mark-read | 16 | 49,87 | 71,60 | 94,05 | 48 / 21 | 0 |
| Gửi nhiều nhóm | 16 | 74,10 | 50,26 | 87,72 | 20 / 14 | 0 |
| Gửi cùng thu hồi thành viên | 2 | 18,62 | 65,68 | 107,15 | 0 / 7 | 0 |

Mỗi workload dùng tối đa 4 thread và transaction PostgreSQL thật. Mẫu quan sát dùng `pg_stat_activity`, tổng backend bị block không phải tổng mili giây. Probe riêng giữ row lock 75 ms và đo round trip chờ khóa 80,41 ms. Lượt gửi–thu hồi quan sát được thứ tự gửi thắng; regression Phase 1 kiểm nhánh còn lại bằng thao tác sau khi đã mất quyền. Không thấy deadlock, timeout hoặc lỗi bất ngờ trong workload. Giữ nguyên group row lock của Phase 1.

## 11. Kết quả Web và Mobile

- Web production build đạt, Mobile `tsc --noEmit` đạt. Lỗi cú pháp Budget ghi trong Phase 1 đã không còn xuất hiện ở baseline Phase 2. Không chỉnh các file Budget để đạt kiểm thử.
- Thử chạy lint Mobile bằng toolchain sẵn có nhưng thiếu executable ESLint. Chưa đo UI trên thiết bị thật.

Room polling hợp nhất trang đầu với phần lịch sử đang xem. Khi rời room, epoch của view làm response cũ mất hiệu lực. Tải thêm khi gần đầu danh sách. Web và group screen Mobile giữ scroll offset theo phần chiều cao tăng khi prepend. Widget dùng cơ chế giữ child đang thấy của ScrollView. Hành vi tự cuộn xuống khi bấm gửi hoặc mở room vẫn theo thao tác người dùng. Receipt do màn hình xác nhận từ viewport như Phase 1. [React Native ScrollView](https://reactnative.dev/docs/scrollview#maintainvisiblecontentposition)

## 12. Regression test

- Baseline chạy 14 ca Phase 1 thành công và tái hiện một lỗi settlement ngoài phạm vi.
- Maven verify bản Phase 2 hoàn tất 18/18. Gồm 14 ca Phase 1, hai ca tích hợp mới và hai workload benchmark.
- Integration test kiểm lịch sử có timestamp trùng, tin xóa mềm, không trả trùng/bỏ sót trong tập ổn định, cursor sai group/filter, ngoài membership, unread 1.001 tin, badge/breakdown, concurrent mark-one/mark-all/insert và giữ readAt cũ.
- Các kiểm thử Phase 1 giữ phân quyền/attachment, idempotency, race receipt và mỗi occurrence chỉ ghi một giao dịch.

## 13. Blocker và rủi ro còn lại

- Regression \`twoDifferentSettlementRequestsCannotPayTheSameDebtTwice\` tái hiện ở baseline trước sửa Phase 2. Phạm vi tối ưu không chạm xử lý nghiệp vụ thanh toán.
- Offset client cũ vẫn có chi phí count và offset sâu. Cursor giảm chi phí ở đường mới. Unread ở nhóm rất lớn phải duyệt tập ứng viên thực tế. Redis counter và watermark cần được cân nhắc qua dữ liệu chạy thật và yêu cầu giữ lịch sử đọc.
- Shared polling tập trung trong từng instance JavaScript. Nhiều tab Web tách biệt vẫn có thể poll riêng. Đọc/xóa tin ngoài cửa sổ head sẽ cập nhật khi mở lại hoặc tải trang liên quan. Nếu đã bỏ lỡ cả cửa sổ head, client làm mới mốc lịch sử thay vì ghép các đoạn không liên tục.
- V78 thêm dung lượng và công việc cập nhật index khi insert hoặc soft-delete. Giá ghi thực tế và thời gian DDL trên dữ liệu production cần đo khi lập kế hoạch rollout.
- Chưa xác minh scroll bằng thiết bị Android/iOS thật; kết quả benchmark và concurrency là local.

## 14. Rollback

Roll back client trước hoặc cùng backend vì client mới gọi API bổ sung. API offset cũ còn dùng được. Giữ V78 và dữ liệu khi rollback ứng dụng. Nếu DDL gián đoạn, kiểm index valid/invalid và lịch sử Flyway trước khi recovery; chỉ xử lý index mới theo phê duyệt, không sửa migration cũ hay dữ liệu. Khóa group, unique schedule occurrence, idempotency và quyền Phase 1 được giữ qua rollback về Phase 1.

## 15. Phạm vi Phase 3 đề xuất

Chuẩn hóa `NotificationEvent` ở các producer có nguy cơ lặp, dùng business dedup key và unique theo recipient. Tối ưu scheduler quét theo SQL/batch, đo backlog và restart/retry. Đặt ngân sách latency và đo thêm trên fixture sát workload thật trước khi quyết định triển khai gateway realtime.
