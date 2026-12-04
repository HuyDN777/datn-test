# Báo cáo triển khai Phase 1 – Messaging & Notification

Ngày kiểm tra **29/11/2026**. Tham chiếu [audit ban đầu](MESSAGING_NOTIFICATION_AUDIT.md). Backend sử dụng Spring Boot 4.1.1. Phạm vi gồm chat nhóm, trạng thái đọc, thông báo và scheduler tài chính. Các điều chỉnh Web/Mobile nằm ở khâu gửi, retry và xác nhận tin đã hiển thị.

## Các vấn đề đã sửa

| Khu vực | Nguyên nhân gốc và thuật toán trước | Thuật toán sau |
|---|---|---|
| Phân quyền chat | Kiểm membership không đồng đều giữa các thao tác, typing GET không có guard. Một số tham chiếu chỉ kiểm tồn tại, edit/delete/recall chỉ kiểm sender. | Kiểm member cho đọc và ghi, trạng thái ACTIVE cho ghi, tác giả cho edit/delete/recall. Rời nhóm và xóa thành viên được đồng bộ với khóa group của thao tác chat. Chặn SYSTEM từ API công khai. Expense card dùng phạm vi cùng nhóm và chính sách membership của API đọc expense. Reply phải trỏ đến tin còn sống cùng nhóm, mention phải là thành viên. Sender luôn lấy từ principal. |
| Attachment | File chờ upload chỉ có namespace nhóm. Download ký theo group/attachment, chưa kiểm membership khi tải. | Upload mới gắn file key với group và actor. Kiểm file thật trong thư mục, chặn symlink ở bước attach, kiểm file key chưa được gắn ở thời điểm gửi. Link mới ký cả viewer, kiểm membership khi tải, có expiry và ràng buộc group/message. Nếu request đã xác thực, principal phải khớp viewer. Link cũ cần JWT của member hiện hành. |
| Payload và rate limit | JSON chat và batch thiếu giới hạn nhất quán, limiter cũ chỉ chạy khi có idempotency header. | Rate limit riêng **100 thao tác ghi chat/phút/người dùng/instance**, sau JWT và áp dụng cả client không gửi key. JSON gửi/sửa/mark-read tối đa 64 KiB, batch đọc 100 ID, nội dung 4.000 ký tự, mention 50 và attachment 8. Upload vẫn theo multipart/file policy hiện có. |
| Idempotency gửi tin | Sau khi commit nhưng mất response, retry có thể tạo message, receipt và attachment mới. | Hỗ trợ header tùy chọn `Idempotency-Key`. Trong transaction giữ khóa group, tra key thuộc group + sender + thao tác send, đối chiếu SHA-256 của DTO và ghi message cùng receipt/attachment, cùng unique index partial bỏ qua key null. Replay trả cùng message ID, payload khác trả 409. Client giữ key và metadata upload cho cùng draft, retry lỗi mạng hoặc 5xx một lần tự động. Draft còn trên màn hình nếu gửi lỗi. |
| Read receipt và unread | Lưu receipt theo ID client bằng saveAll, có thể cập nhật readAt hoặc ghi ngoài group. Hai count khác nhau, client có thể gửi cả trang trước khi hiển thị. | Kiểm toàn bộ ID hợp lệ trước ghi, insert theo scope qua `INSERT … SELECT … ON CONFLICT DO NOTHING`, lọc ID trùng và sender. Hai API dùng cùng count trên repository receipt, loại sender và tin xóa mềm. Web dùng kiểm giao nhau viewport; Mobile dùng layout/scroll và AppState. Chỉ xác nhận các ID client đã hiển thị. |
| Scheduler | Đọc danh sách rồi thực hiện giao dịch trước kiểm claim bền vững. Một transaction cho nhiều lịch, xử lý lỗi trong cùng transaction. | Chọn ID ứng viên, mở transaction riêng theo lịch, khóa dòng schedule và đọc lại trạng thái/ngày/transactionId của occurrence. Unique theo lịch/ngày. Ghi giao dịch, số dư, trạng thái occurrence và mốc lịch cùng commit. Thất bại rollback rồi ghi trạng thái lỗi trong transaction riêng có kiểm lại trạng thái, để tick sau retry. Manual execute đã hoàn thành trả transactionId đã lưu. Nhắc lịch dùng cùng cơ chế khóa và marker. |
| Hộp thư thông báo | Mark một thông báo load-then-write, tổng trang tính từ số phần tử trang hiện tại, log có title và parser tự cắt JSON. | Mark-read có điều kiện theo owner, unread và chưa xóa. Request lặp giữ readAt đầu tiên. Pagination lấy tổng từ Page, sort phụ bằng ID và kiểm page từ 1 và size 1–100. Log format bỏ title, Jackson đọc dữ liệu JSON object đúng kiểu. |

## File thay đổi

- Bảo mật và media. `common/config/SecurityConfig.java`, `common/filter/IdempotencyRateLimitFilter.java`, `common/upload/AttachmentUrlSigner.java` trong backend.
- Group. `GroupController.java`, `GroupMessageService.java`, `GroupService.java`, `GroupMessage.java`, các DTO `SendMessageRequest`, `UpdateMessageRequest`, `MarkMessagesReadRequest`, cùng `GroupMessageRepository`, `GroupMessageReadRepository` và `GroupMessageAttachmentRepository`.
- Scheduler. `ScheduleService.java` và `ScheduleRepository.java`. `FinancialScheduleScheduler` giữ nhịp gọi hiện tại và sử dụng đường xử lý mới qua service.
- Notification. `NotificationController.java`, `NotificationService.java`, `NotificationRepository.java`, `NotificationListResponse.java`.
- Web/Mobile. `frontend-web/src/modules/group/api/groupApi.ts`, `GroupManagementScreen.tsx`, `frontend-app/src/modules/group/api/groupApi.ts`, `useVisibleMessageReceipts.ts`, `GroupScreen.tsx`, `FloatingChatIcons.tsx`.
- Kiểm thử. `MessagingPhaseOnePostgresTest.java`, `GroupMessageAttachmentAccessTest.java` và `AttachmentUrlSignerTest.java`.

## Migration và hợp đồng API

[V77__messaging_and_schedule_integrity.sql](../../backend/src/main/resources/db/migration/V77__messaging_and_schedule_integrity.sql) bổ sung:

- Constraint `uq_schedule_occurrence_date` theo `(schedule_id, scheduled_date)`. Migration dừng trước DDL nếu phát hiện lịch trùng và yêu cầu đối soát dữ liệu. Truy vấn chỉ đọc trên DB local thấy **0 cặp trùng** tại thời điểm kiểm tra. Các lần chạy Flyway thực hiện trên PostgreSQL test cô lập. Trước rollout cần chạy lại truy vấn trên DB đích và ghi nhận backup.
- Hai cột nullable `client_message_key`, `client_payload_hash` và unique partial index theo `group_id, sender_id, client_message_key` khi có key. Key cũ vắng mặt vẫn được chấp nhận. Migration bảo toàn các row hiện có.

| API | Hợp đồng |
|---|---|
| `POST /api/v1/groups/{groupId}/messages` | Header tùy chọn dài 1–128 ký tự hợp lệ. Lần đầu hoặc replay hợp lệ trả 201 cùng ID; key/payload lệch trả 409 `MESSAGE_IDEMPOTENCY_MISMATCH`. Replay dựng DTO hiện tại của message, và trả 404 nếu tin đã xóa. |
| `POST …/messages/mark-read` | Body cũ `messageIds` và 204 vẫn giữ. ID khác nhóm, không tồn tại hoặc đã xóa làm cả batch bị từ chối 404. Receipt cũ giữ timestamp. |
| `GET …/messages/typing` và các mutation chat | Chặn người ngoài group, payload sai bị từ chối. Nhóm archive có thể đọc lịch sử; mutation bị từ chối 409. |
| `GET …/messages/attachments/{id}` | Client tiếp tục dùng URL opaque do server trả. URL mới có viewer trong chữ ký; URL cache cũ cần JWT member và sẽ được thay khi client tải lại tin. File mới gắn chính chủ upload; client còn giữ file chờ upload cũ cần upload lại. |
| `GET /api/v1/notifications` | Giữ shape, `pagination.total_items` và `total_pages` là tổng thực. Giá trị ngoài giới hạn trả 400. |
| `PUT /api/v1/notifications/{id}/read` | Giữ response và trả lại timestamp lần đọc đầu. ID khác owner trả 404. |
| Execute occurrence | Gọi lại occurrence đã execute trả transactionId đã ghi. Không phát sinh thêm giao dịch. |

## Kết quả kiểm thử

- **Backend**. Maven `verify` build backend và tạo JAR thành công trong bản sao kiểm thử. **14/14 ca liên quan đã chạy và qua**, gồm 7 ca tích hợp trên PostgreSQL 15.19 và 7 unit test về phân quyền receipt/typing/attachment và chữ ký.
- **Chat**. MockMvc với JWT và PostgreSQL kiểm outsider đọc typing, batch khác nhóm ghi 0 receipt, reply/expense/mention ngoài phạm vi, cựu thành viên edit/delete/recall/reaction, SYSTEM, group archive và body quá 64 KiB. Hai request song song cùng key trả một ID, retry sau commit trả lại ID, payload khác trả 409. Hai lượt đọc song song giữ readAt và không xác nhận tin mới chưa có trong danh sách ID.
- **Scheduler**. Hai worker trên các thread/transaction độc lập chạy chung PostgreSQL, chỉ tạo một giao dịch. Số dư tổng hợp giảm đúng từ 1.000 xuống 900. Gọi lại sau commit và manual retry trả transaction ID cũ. Fault injection tại bước tính lần kế tiếp sau khi gọi nghiệp vụ ghi giao dịch đưa số dư về 1.000, không có transaction hoặc liên kết hoàn thành. Retry sau đó chỉ ghi một lần. Kiểm thử replay mô phỏng biên restart bằng DB đã commit; chưa chạy hai JVM hoặc kill process trong ca này.
- **Notification**. Kiểm owner, mark-read đồng thời, readAt giữ nguyên, và tổng trang chính xác ở trang 2. Kịch bản không tác động DB ứng dụng.
- **V77**. Flyway chạy qua trên PostgreSQL cô lập. Fixture riêng có hai occurrence trùng làm migration dừng; xác nhận giữ nguyên cả hai row và chưa tạo các cột chat mới.
- **Hồi quy**. Bộ FinanceApplicationTests đạt 38/39. Ca `twoDifferentSettlementRequestsCannotPayTheSameDebtTwice` bị từ chối khi tạo yêu cầu thanh toán thứ hai. Chạy lại riêng từ Git HEAD trước Phase 1 trên DB test tái hiện cùng lỗi. Giữ scope Phase 1 và ghi nhận lỗi hồi quy sẵn có.
- **Client**. Web production build thành công. Mobile typecheck của bản sao kiểm thử thành công khi lấy hai file Budget ngoài phạm vi từ Git HEAD. Typecheck trực tiếp workspace vướng lỗi cú pháp trong `frontend-app/src/modules/budget/api/budgetApi.ts`. Lint Mobile được thử nhưng workspace thiếu executable ESLint. Chưa kiểm tra viewport và retry trên thiết bị Android/iOS thật. [Expo SDK 58 Crypto](https://docs.expo.dev/versions/v58.0.0/sdk/crypto/) · [React Native ScrollView](https://reactnative.dev/docs/scrollview)

## Rủi ro còn lại và quyết định cần duyệt

- Lock theo group đơn giản hóa tính nhất quán nhưng serialize mutation trong cùng nhóm, kể cả mark-read. Đo contention và latency trước khi scale. Rate limit hiện theo process, nên giới hạn tổng cộng trên nhiều replica phụ thuộc số backend. JSON giới hạn chặt, multipart vẫn theo cấu hình hiện tại.
- Gửi lại từ cùng draft giữ key khi màn hình còn tồn tại. Offline outbox phía thiết bị chưa có. Với request từ bản client cũ thiếu key, server không thể phân biệt một thao tác gửi lại với hai tin có cùng nội dung.
- URL ảnh vẫn là capability có TTL nếu request không mang JWT, phục vụ thẻ img/Image hiện tại. Kiểm membership của viewer ký giúp thu hồi quyền sau khi rời nhóm. Chính sách muốn bắt buộc mọi request ảnh có JWT hoặc giới hạn chia sẻ link giữa thiết bị cần duyệt riêng.
- Scheduler giữ nhịp cũ và retry lần sau nếu trạng thái lỗi còn khớp occurrence. Chưa thay dedup của toàn bộ notification producer, chưa thêm retry backoff bền vững. Trường hợp occurrence cũ đã hoàn thành nhưng con trỏ lịch bất nhất được chặn thực thi lại và cần đối soát thủ công.
- Cần chốt quyền ghi nhóm archive, chính sách tải lại ảnh cũ, thời gian lưu idempotency khi xóa cứng, số lần retry scheduler và hành vi khi quá nhiều kỳ bị bỏ lỡ. Group typing vẫn lưu trong bộ nhớ từng instance.

## Rollback và Phase 2

1. Dừng rollout nếu V77 báo trùng. Xuất danh sách lịch/ngày và transaction ID để đối soát tài chính. Chờ phê duyệt trước mọi chỉnh sửa dữ liệu. Chuẩn bị cửa sổ DDL vì unique constraint có thể khóa ghi trong lúc build trên bảng lớn.
2. Nếu cần rollback ứng dụng, đồng bộ rollback backend/client trong cửa sổ bảo trì với scheduler tạm dừng. Giữ V77 và dữ liệu, tránh sửa lịch sử Flyway hoặc xóa/hợp nhất giao dịch. Với executable cũ, khóa ứng dụng mới không còn nên chỉ bật scheduler một instance sau khi đánh giá rủi ro. File chờ và link ảnh có thể cần tải lại sau đổi phiên bản.
3. Đề xuất Phase 2 tập trung vào cursor lịch sử, batch DTO, một nguồn summary/unread, index theo kế hoạch truy vấn, giảm polling fan-out và đo contention theo group. Realtime, Expo Push và outbox cần được triển khai theo các phase riêng sau khi được duyệt.
