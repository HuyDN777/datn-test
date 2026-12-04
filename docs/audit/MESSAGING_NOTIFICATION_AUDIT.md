# Audit backend Finora – Tin nhắn và thông báo

Ngày audit **29/11/2026** · Phạm vi **backend Java, Web React, Mobile Expo, PostgreSQL, Redis, Nginx và Docker Compose**. Báo cáo dựa trên mã nguồn trong workspace và phép đo SQL tổng hợp ở mục 12. Các nhận định về cấu hình VPS đang chạy cần được kiểm chứng riêng.

## 1. Executive Summary

**49/100.** Tin nhắn và hộp thư thông báo có lưu bền vững trong PostgreSQL. Web và Mobile đồng bộ bằng REST polling. Không tìm thấy WebSocket/STOMP, SSE, long polling, Redis Pub/Sub hoặc đường gửi remote push đang hoạt động trong luồng này. Backend thực tế khai báo **Spring Boot 4.1.1**, khác phiên bản trong mô tả đầu bài. [pom.xml:5](../../backend/pom.xml#L5)

Ba việc nên ưu tiên trước realtime:

1. Siết phân quyền và kiểm tra quan hệ dữ liệu chat. Đặc biệt, API đọc typing thiếu kiểm tra thành viên và thao tác đánh dấu đã đọc ghi receipt mà chưa ràng buộc message vào nhóm.
2. Làm cho gửi tin, thông báo theo ngưỡng và job định kỳ an toàn khi retry. Chuyển tải chat sang cursor, dùng một nguồn unread và loại bỏ polling lịch sử từng nhóm.
3. Sau khi ổn định các bước trên, dùng một luồng sự kiện foreground theo người dùng cho cả chat và thông báo. PostgreSQL giữ trạng thái, REST xử lý ghi và bù dữ liệu. Bổ sung Expo push sau khi có thiết kế vòng đời token và chính sách bảo mật payload.

| Tiêu chí | Điểm | Cơ sở |
|---|---:|---|
| Correctness | 11/20 | Có transaction và khóa chính receipt. Thiếu idempotency gửi, phạm vi receipt, thứ tự ổn định và thống nhất unread giữa client và server. |
| Performance | 8/20 | Có index và phân trang. Có N+1 DTO, polling fan-out, nhiều truy vấn count và scheduler tải toàn bảng. |
| Realtime | 4/15 | Có polling 2,5–30 giây theo màn hình và làm mới khi active ở một số luồng. Chưa có realtime transport hoặc push nền. |
| Security | 12/20 | JWT và kiểm tra owner/member ở nhiều đường dẫn. Typing, receipt, tham chiếu chéo nhóm, vòng đời link ảnh/token và giới hạn tài nguyên còn thiếu. |
| Reliability | 8/15 | PostgreSQL giữ bản ghi, broadcast có worker bền vững. Nhiều nguồn khác thiếu retry, dedup nguyên tử, lịch chạy bù và đồng bộ sau reconnect. |
| Maintainability | 6/10 | Module tách lớp và DTO có cấu trúc. Nguồn thông báo rải nhiều service, preferences phân tán, client tự đếm theo từng màn hình. |
| **Tổng** | **49/100** | Điểm audit thiết kế và source, không phải chỉ số uptime hoặc kết quả load test. |

## 2. Kiến trúc AS-IS và đồng bộ

```mermaid
flowchart LR
    W[Web React] -->|JWT REST| N[Nginx]
    M[Mobile Expo] -->|JWT REST| N
    N --> C[GroupController]
    N --> I[NotificationController]
    C --> S[GroupMessageService]
    S -->|JPA transaction| P[(PostgreSQL)]
    S --> T[Typing map trong JVM]
    S --> F[File ảnh trên đĩa]
    I --> NS[NotificationService]
    I --> D[NotificationDeviceService]
    B[Business services] -->|Gọi đồng bộ| NS
    J[Scheduled jobs và broadcast worker] --> NS
    J -->|INSERT hoặc saveAll| P
    NS --> P
    D -->|Đăng ký token| P
    W -.->|Polling| N
    M -.->|Polling| N
    R[(Redis)] --- A[AI Gateway và kiểm tra sức khỏe]
```

Redis có trong Compose và được AI Gateway sử dụng. Cấu hình Nginx cho API hiện là reverse proxy HTTP, không thấy route stream/upgrade cho messaging. Module chat nhóm dùng group làm room, PostgreSQL lưu messages, attachments, reads và reactions. Chat FinAI có lịch sử riêng và không tham gia luồng chat nhóm. [docker-compose.yml:38](../../docker-compose.yml#L38) [ai_gateway.py:165](../../pfm-ai-service/ai_gateway.py#L165) [nginx.conf:99](../../nginx/nginx.conf#L99) [V6__create_groups_tables.sql:169](../../backend/src/main/resources/db/migration/V6__create_groups_tables.sql#L169) [V29__create_group_message_reactions_table.sql:1](../../backend/src/main/resources/db/migration/V29__create_group_message_reactions_table.sql#L1) [V45__create_ai_chat_history_tables.sql:1](../../backend/src/main/resources/db/migration/V45__create_ai_chat_history_tables.sql#L1)

| Client | Cơ chế và chu kỳ | Khi chạy nền và trùng request |
|---|---|---|
| Web chat | Tải trang đầu khi chọn nhóm. Tab CHAT tải messages và typing mỗi **2,5 giây**, tự mark-read các ID đang có trong trang tải. | Không có guard visibility trong interval chat. Trình duyệt có thể throttle timer của tab ẩn. Poll, tải chi tiết và làm mới sau gửi có thể cùng chạy. |
| Mobile chat màn hình nhóm | Trang nhóm lấy danh sách nhóm và preview từng nhóm. Tab chat gọi lại messages mỗi **4 giây**. | Timer phòng phụ thuộc tab/nhóm, không thấy guard AppState tại timer này. Hệ điều hành có thể đình chỉ app. |
| Mobile chat nổi | Danh sách nhóm lấy `/groups` và messages trang đầu cho **từng nhóm** mỗi **15 giây** khi popup đóng, **4 giây** khi mở. Phòng trong popup gọi messages mỗi **3,5 giây**. | Timer danh sách kiểm tra AppState và tải lại khi active. Timer phòng nổi không có guard đó. Widget gắn ở App nên timer của widget và màn hình nhóm có thể gọi lại cùng endpoint; popup phòng còn trùng với vòng lấy preview riêng. |
| Web thông báo | Dropdown lấy trang 30 mỗi **30 giây**, làm mới khi tab hiện lại. Trang thông báo lấy trang 50 khi mở và xử lý đọc tại chỗ. | Dropdown bỏ lượt poll khi `document.hidden`. Trang danh sách có thể cùng gọi endpoint khi mount, không có timer riêng trong màn hình này. |
| Mobile thông báo | HomeHeader lấy `/notifications/unread-count` mỗi **30 giây** và khi active. Profile có lần lấy khi vào màn hình. Màn hình thông báo tải danh sách và hỗ trợ refresh. | HomeHeader có guard AppState. Không có đường nhận nền hoặc khi app đóng trong code hiện tại. |

Bằng chứng client. [GroupManagementScreen.tsx:618](../../frontend-web/src/modules/group/screen/GroupManagementScreen.tsx#L618) [GroupManagementScreen.tsx:789](../../frontend-web/src/modules/group/screen/GroupManagementScreen.tsx#L789) [GroupManagementScreen.tsx:830](../../frontend-web/src/modules/group/screen/GroupManagementScreen.tsx#L830) [GroupScreen.tsx:558](../../frontend-app/src/modules/group/screen/GroupScreen.tsx#L558) [GroupScreen.tsx:900](../../frontend-app/src/modules/group/screen/GroupScreen.tsx#L900) [FloatingChatIcons.tsx:381](../../frontend-app/src/components/FloatingChatIcons.tsx#L381) [FloatingChatIcons.tsx:437](../../frontend-app/src/components/FloatingChatIcons.tsx#L437) [App.tsx:680](../../frontend-app/App.tsx#L680) [NotificationDropdown.tsx:201](../../frontend-web/src/modules/notification/components/NotificationDropdown.tsx#L201) [NotificationScreen.tsx:200](../../frontend-web/src/modules/notification/screen/NotificationScreen.tsx#L200) [HomeHeader.tsx:30](../../frontend-app/src/modules/dashboard/components/HomeHeader.tsx#L30) [ProfileScreen.tsx:56](../../frontend-app/src/modules/profile/screen/ProfileScreen.tsx#L56) [NotificationsScreen.tsx:67](../../frontend-app/src/modules/notifications/screen/NotificationsScreen.tsx#L67)

Nhiều thiết bị dùng cùng dữ liệu trên server khi gọi lại. Không thấy broadcast cập nhật trạng thái đọc, cursor replay hoặc hàng đợi offline cho chat nhóm. Push mới có bảng thiết bị và API register/unregister. Không tìm thấy call site lấy active device để phát push hay mã đăng ký từ các client. Comment trong `sendMessage` nói về push nhưng method kết thúc bằng trả DTO. [NotificationController.java:170](../../backend/src/main/java/com/finance/finance/modules/notification/controller/NotificationController.java#L170) [NotificationDeviceService.java:27](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationDeviceService.java#L27) [NotificationDeviceRepository.java:27](../../backend/src/main/java/com/finance/finance/modules/notification/repository/NotificationDeviceRepository.java#L27) [GroupMessageService.java:166](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L166)

## 3. Tin nhắn nhóm

### Đường đi và bảo đảm hiện tại

- `GroupController.sendMessage` lấy sender từ JWT principal và gọi `GroupMessageService.sendMessage`. Trong một transaction, service kiểm tra membership, lưu message, attachment rows và receipt của sender, rồi dựng DTO. Upload ảnh là request riêng trước khi gửi và có side effect trên filesystem. Người nhận chỉ thấy khi GET. POST thành công thể hiện server đã chấp nhận giao dịch, receipt thể hiện thao tác đọc do client báo. Không có ACK đã giao tới thiết bị. [GroupController.java:544](../../backend/src/main/java/com/finance/finance/modules/group/controller/GroupController.java#L544) [GroupMessageService.java:86](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L86) [GroupMessageService.java:117](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L117) [GroupMessageService.java:143](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L143)
- Gửi đồng thời dùng UUID và timestamp, không có sequence theo nhóm hay thứ tự phụ theo ID. Các insert độc lập có thể thành công, thứ tự timestamp không đảm bảo thứ tự commit. Nếu mạng đứt trước khi server commit, client cần gửi lại. Nếu server đã commit nhưng mất response, retry có thể tạo tin thứ hai. Controller/DTO/service không dùng kho idempotency sẵn có cho send. Không thấy outbox gửi offline ở các luồng Web/Mobile. [GroupMessageService.java:131](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L131) [GroupMessageRepository.java:50](../../backend/src/main/java/com/finance/finance/modules/group/repository/GroupMessageRepository.java#L50) [SendMessageRequest.java:16](../../backend/src/main/java/com/finance/finance/modules/group/dto/request/SendMessageRequest.java#L16) [GroupManagementScreen.tsx:723](../../frontend-web/src/modules/group/screen/GroupManagementScreen.tsx#L723) [FloatingChatIcons.tsx:589](../../frontend-app/src/components/FloatingChatIcons.tsx#L589) [GroupScreen.tsx:972](../../frontend-app/src/modules/group/screen/GroupScreen.tsx#L972)
- Kiểu message bắt buộc, nhưng thiếu ràng buộc TEXT không rỗng, độ dài/batch size, quan hệ của reply và mention, và expense thuộc cùng nhóm. `EXPENSE_CARD` mới kiểm tra expense tồn tại nếu ID được cung cấp. Không thấy chính sách deny client gửi kiểu `SYSTEM` trong luồng này. Edit/recall/delete ràng buộc group ID và chủ tin nhưng thiếu kiểm tra membership hiện hành. Tạo/đọc kiểm tra membership, chưa kiểm tra trạng thái ACTIVE/ARCHIVED hay soft-delete của group trong service chat. [SendMessageRequest.java:16](../../backend/src/main/java/com/finance/finance/modules/group/dto/request/SendMessageRequest.java#L16) [GroupMessageService.java:118](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L118) [GroupMessageService.java:213](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L213) [GroupMessageService.java:241](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L241) [GroupMessageService.java:313](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L313) [GroupService.java:167](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupService.java#L167)

### Truy vấn và phân trang

`getMessages` dùng `Page`/OFFSET, lấy message theo `createdAt DESC`, với index partial `(group_id, created_at DESC) WHERE deleted_at IS NULL`. Web/Mobile luôn gọi `page=0&size=50`, lấy content, rồi sort hiển thị. Không thấy luồng tải trang cũ khi cuộn lên trong ba màn hình chat đã kiểm tra. Page sâu bị dịch cửa sổ khi thêm/xóa tin, có thể gặp trùng/bỏ sót khi timestamp trùng. [GroupMessageService.java:180](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L180) [GroupMessageRepository.java:51](../../backend/src/main/java/com/finance/finance/modules/group/repository/GroupMessageRepository.java#L51) [V6__create_groups_tables.sql:169](../../backend/src/main/resources/db/migration/V6__create_groups_tables.sql#L169) [groupApi.ts:869](../../frontend-web/src/modules/group/api/groupApi.ts#L869) [groupApi.ts:713](../../frontend-app/src/modules/group/api/groupApi.ts#L713)

DTO được dựng từng tin, mỗi tin tra attachment, receipt, reaction và tổ hợp lookup sender/user phản ứng. Persistence context có thể tái sử dụng entity user, nhưng các query theo message vẫn lặp. Page 50 tương đương **150** lần gọi repository attachment/read/reaction trước user lookup, truy vấn trang, đếm trang nếu phát sinh và kiểm tra quyền. Payload readByUserIds tăng theo số người đọc. `GroupService.buildGroupResponse` còn đếm unread và các tổng hợp tài chính từng nhóm. [GroupMessageService.java:359](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L359) [GroupService.java:722](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupService.java#L722)

| Lịch sử mỗi nhóm | Thiết kế truy vấn |
|---|---|
| 1.000 | Trang 30–50, đặt thứ tự ổn định `(created_at,id)`. Batch lookup theo danh sách ID, dùng DTO projection cho metadata, lấy `limit+1` để biết còn trang. |
| 10.000 | Keyset trước cursor bằng điều kiện tuple `(created_at,id) < (:at,:id)` với cùng thứ tự DESC và index partial cùng khóa. Tách preview/unread khỏi danh sách tin; sync sự kiện thay vì tải cả trang khi không thay đổi. |
| 100.000 | Giữ keyset, tách receipt chi tiết theo nhu cầu, giới hạn body và fan-out. Dùng sequence theo nhóm nếu chuyển unread sang watermark và cần catch-up ổn định; cấp thứ tự commit bằng khóa dòng counter từng nhóm, theo dõi contention. Chỉ xem xét partition khi dữ liệu và EXPLAIN cho thấy cần. |

### Unread và tình huống cạnh tranh

`GroupMessageRead` lưu từng `(message_id,user_id)`. Chat endpoint dùng `COUNT + NOT IN`; danh sách nhóm dùng `COUNT + NOT EXISTS`. Cả hai lọc soft-delete và không lọc sender trực tiếp, dựa vào receipt lúc gửi. Client thường tự loại sender và đếm tối đa trên trang 50, nên có thể hiển thị thiếu khi unread lớn hơn 50. [GroupMessageService.java:166](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L166) [GroupMessageService.java:330](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L330) [GroupMessageRepository.java:53](../../backend/src/main/java/com/finance/finance/modules/group/repository/GroupMessageRepository.java#L53) [GroupMessageReadRepository.java:27](../../backend/src/main/java/com/finance/finance/modules/group/repository/GroupMessageReadRepository.java#L27) [V6__create_groups_tables.sql:205](../../backend/src/main/resources/db/migration/V6__create_groups_tables.sql#L205) [FloatingChatIcons.tsx:393](../../frontend-app/src/components/FloatingChatIcons.tsx#L393) [GroupManagementScreen.tsx:817](../../frontend-web/src/modules/group/screen/GroupManagementScreen.tsx#L817)

| Tình huống | AS-IS | Chính sách đề xuất |
|---|---|---|
| Đọc Web, Mobile chưa đổi | Cùng PostgreSQL, Mobile đổi khi GET lại hoặc cập nhật UI. | Phát `read.updated` cho mọi thiết bị của chính user, rồi hội tụ từ server. |
| Người gửi tự thấy unread | Receipt của sender được tạo cùng tin, client cũng loại sender. Dữ liệu cũ thiếu receipt có thể làm server đếm sai. | Loại `sender_id = user` trong truy vấn theo hợp đồng. |
| Rời rồi vào lại | Membership bị xóa, receipts gắn user/message vẫn còn, count không dựa trên joinedAt. Lịch sử chưa đọc cũ có thể quay lại. | Chốt chính sách với sản phẩm. Đề xuất khởi tạo unread tại head lúc tái gia nhập, xử lý quyền xem lịch sử riêng. |
| Xóa hoặc thu hồi | Xóa mềm được loại khỏi count. Thu hồi thay nội dung, giữ row và có thể vẫn tính unread. | Giữ tombstone để sync. Chốt rõ unread của tin thu hồi, rồi dùng cùng điều kiện giữa 2 API/card. |
| Hai thiết bị mark-read cùng ID | Khóa chính ngăn hai receipt tồn tại. `saveAll` thiếu `ON CONFLICT`, có khả năng tranh chấp insert hoặc cập nhật lại readAt. | Ngắn hạn insert có scope và `ON CONFLICT DO NOTHING`. Watermark dùng `GREATEST`, không lùi. |
| Tin đến trong khi mark-read | Chỉ những ID được gửi được đánh dấu. Poll tiếp mới thấy tin mới. | Cursor xác nhận **đến đúng tin đã hiển thị**, không đánh dấu bằng head hiện tại của server. |

Rời/loại thành viên và xóa/thu hồi. [GroupService.java:250](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupService.java#L250) [GroupService.java:584](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupService.java#L584) [GroupMessageService.java:241](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L241) [GroupMessageService.java:312](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L312)

| Cách tính | Chi phí và nhất quán |
|---|---|
| COUNT tất cả messages | Một aggregate nhưng không phân biệt đọc nếu thiếu điều kiện trạng thái. Theo số row trong phạm vi cần đếm. |
| Receipt từng tin | Chính xác cho đọc rời rạc, lưu/xử lý tới O(tin × người đọc), count anti-join phải duyệt ứng viên. Hữu ích nếu sản phẩm cần “ai đã đọc tin này”. |
| Last-read message ID | Một row/user/nhóm, UUID hiện tại cần lookup thứ tự hoặc lưu tuple; xóa mềm nên giữ mốc, hard delete cần mốc độc lập. |
| Last-read timestamp | Nhẹ nhưng timestamp trùng, lệch clock và commit muộn làm watermark thiếu chính xác nếu dùng riêng. Tuple thêm ID giúp thứ tự ổn định, riêng reconnect vẫn cần overlap hoặc event log. |
| Last-read sequence | Một row/user/nhóm; count theo range O(log N + U), U là số ứng viên sau mốc. Đọc tiến đơn điệu. Không dùng head − cursor làm số chính xác khi có xóa, tin của mình hoặc khoảng trống. |
| Redis counter | Đọc nominal O(1), cần fan-out ghi theo thành viên, rebuild và reconciliation khi mất cache/delivery, khó chính xác khi đọc–gửi–xóa đồng thời. |

**Chọn cho Finora** trước mắt hợp nhất hai count theo `NOT EXISTS`, scope batch receipt và nguồn badge server, đo lại. Chuyển tới watermark số khi cần scale, giữ API/receipt hiện có trong thời gian tương thích. Không backfill watermark theo ID đã đọc lớn nhất nếu còn lỗ unread. Backfill mốc liên tục hoặc giữ fallback receipts cho phần lịch sử. [PostgreSQL SELECT](https://www.postgresql.org/docs/15/sql-select.html)


## 4. Thông báo

### Kiểm kê producer

Các trạng thái ghi “In-app” bên dưới nghĩa là đã có đường ghi notification trong code. Người dùng đọc hộp thư qua REST. Dấu “—” trong dedup nghĩa là không thấy khóa dedup cấp thông báo ở luồng đó.

| Nguồn | Event và service | Người nhận, điều kiện | Chống trùng hiện tại | Trạng thái |
|---|---|---|---|---|
| Tin nhắn nhóm | `GroupMessageService.sendMessage` | Thành viên xem tin qua API chat | Receipt sender, không dedup send | Chat REST. Không có hàng thông báo và không tìm thấy push sender. [GroupMessageService.java:118](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L118) |
| Lời mời nhóm | `GROUP_INVITATION`, `SYSTEM` khi chấp nhận trong GroupService | Người được mời, inviter khi chấp nhận | Kiểm tra trạng thái invitation. Không có key cho notification | In-app. [GroupService.java:286](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupService.java#L286) [GroupService.java:407](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupService.java#L407) |
| Giao dịch nhóm | `GROUP_EXPENSE`, GroupExpenseService | Thành viên khác actor có bật group notifications | — | In-app. [GroupExpenseService.java:192](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupExpenseService.java#L192) |
| Bình luận | `GROUP_COMMENT`, CommentService | Tác giả khoản chi khi người khác bình luận trên khoản chi hỗ trợ | — | In-app. [CommentService.java:55](../../backend/src/main/java/com/finance/finance/modules/group/service/CommentService.java#L55) |
| Nạp quỹ nhóm | `GROUP_FUND_DEPOSIT`, GroupFundService | Các thành viên khác actor có bật thông báo | — | In-app. [GroupFundService.java:137](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupFundService.java#L137) |
| Kỳ đóng quỹ, contribution, settlement, hoàn quỹ | `GROUP_FUND_DEPOSIT` qua GroupFinanceNotifications | Thành viên đủ quyền, bật thông báo, không phải child profile; tùy event gửi người đóng, người cần xác nhận, hoặc người thụ hưởng | Kiểm tra user + action URL trước insert; một số kỳ có khóa hàng | In-app. [GroupFinanceNotifications.java:21](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupFinanceNotifications.java#L21) [ContributionPeriodService.java:187](../../backend/src/main/java/com/finance/finance/modules/group/service/ContributionPeriodService.java#L187) [GroupFundService.java:183](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupFundService.java#L183) [GroupSettlementService.java:224](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupSettlementService.java#L224) [FundReimbursementService.java:131](../../backend/src/main/java/com/finance/finance/modules/group/service/FundReimbursementService.java#L131) |
| Ví trẻ em | `CHILD_MONEY_REQUEST`, `CHILD_REQUEST_RESPONDED`, `CHILD_MONEY_RECEIVED`, `SYSTEM` | Quản lý gia đình khi xin tiền, trẻ khi duyệt/từ chối/nạp/tiêu vặt hoặc thay đổi liên kết, tùy trạng thái có user liên kết | Kiểm tra trạng thái nghiệp vụ ở một số thao tác, không có key notification | In-app. [ChildManagementService.java:100](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildManagementService.java#L100) [ChildManagementService.java:353](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildManagementService.java#L353) [ChildManagementService.java:419](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildManagementService.java#L419) [ChildWalletService.java:424](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildWalletService.java#L424) [ChildWalletService.java:509](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildWalletService.java#L509) [ChildWalletService.java:558](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildWalletService.java#L558) [WeeklyAllowanceScheduler.java:114](../../backend/src/main/java/com/finance/finance/modules/group/scheduler/WeeklyAllowanceScheduler.java#L114) |
| Chia sẻ dữ liệu trẻ | `SYSTEM`, ChildDataSharingService | Trẻ/phụ huynh theo yêu cầu, duyệt, từ chối hoặc thu hồi chia sẻ | Trạng thái nghiệp vụ, không có key notification | In-app. [ChildDataSharingService.java:119](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildDataSharingService.java#L119) [ChildDataSharingService.java:172](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildDataSharingService.java#L172) [ChildDataSharingService.java:199](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildDataSharingService.java#L199) [ChildDataSharingService.java:278](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildDataSharingService.java#L278) |
| Nhiệm vụ và thưởng | `CHILD_CHORE_ASSIGNED/COMPLETED`, nhận thưởng hoặc phản hồi | Trẻ khi giao, thưởng hoặc xử lý nhiệm vụ; bên quản lý khi trẻ báo hoàn thành | Chuyển trạng thái; không có key notification | In-app. [ChildManagementService.java:507](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildManagementService.java#L507) [ChildManagementService.java:577](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildManagementService.java#L577) [ChildManagementService.java:724](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildManagementService.java#L724) [ChildManagementService.java:776](../../backend/src/main/java/com/finance/finance/modules/group/service/ChildManagementService.java#L776) |
| Ngân sách | `BUDGET_ALERT`, `BUDGET_EXCEEDED`, TransactionService; nhắc đầu tháng trong DailyNotificationScheduler | Chủ ngân sách khi thêm khoản chi làm tỷ lệ đạt ngưỡng hoặc vẫn ở trên ngưỡng. Nhắc tháng cho user phù hợp template | Không khóa theo budget item/ngưỡng/kỳ | In-app. [TransactionService.java:169](../../backend/src/main/java/com/finance/finance/modules/transaction/service/TransactionService.java#L169) [TransactionService.java:1304](../../backend/src/main/java/com/finance/finance/modules/transaction/service/TransactionService.java#L1304) [DailyNotificationScheduler.java:273](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L273) |
| Giao dịch bất thường | Không tìm được producer ghi notification tương ứng trong call sites backend | — | — | Chưa xác minh luồng thông báo; tính năng phân tích AI nằm ngoài đường notification này. |
| Nhắc nhở tài chính | `RECURRING_DUE`, `ScheduleService`; nhắc nhập chi tiêu `SYSTEM` | Chủ lịch bật notification hoặc user active đủ điều kiện nhắc 20:00 | `notification_sent_at` theo occurrence cho upcoming; template lock cho job 20:00 | In-app. [ScheduleService.java:499](../../backend/src/main/java/com/finance/finance/modules/schedule/service/ScheduleService.java#L499) [ScheduleService.java:592](../../backend/src/main/java/com/finance/finance/modules/schedule/service/ScheduleService.java#L592) [DailyNotificationScheduler.java:61](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L61) |
| Khoản vay/nợ | `DEBT_REMINDER`, DebtService | Chủ khoản nợ khi ghi trả nợ hoặc nợ active đến hạn trong 0–3 ngày | Kiểm tra user + URL + ngày cho nhắc hạn, không unique | In-app. [DebtService.java:361](../../backend/src/main/java/com/finance/finance/modules/debt/service/DebtService.java#L361) [DebtService.java:811](../../backend/src/main/java/com/finance/finance/modules/debt/service/DebtService.java#L811) |
| Mục tiêu | `GOAL_ACHIEVED`, `GOAL_MILESTONE`, GoalService | Chủ mục tiêu khi đạt đích hoặc đóng góp khiến tiến độ nằm trong khoảng 50–<55% | Đạt đích dựa vào status. Mốc 50% chưa có dedup, có thể lặp/bỏ mốc nếu nhảy qua khoảng | In-app theo hành động. Không thấy job riêng cho mục tiêu. [GoalService.java:398](../../backend/src/main/java/com/finance/finance/modules/goal/service/GoalService.java#L398) |
| Tiết kiệm/đầu tư | Không tìm thấy call site tạo notification độc lập cho module tiết kiệm/đầu tư | — | — | Chưa thấy producer riêng trong phạm vi audit. |
| Báo cáo định kỳ | `WEEKLY_SUMMARY`, DailyNotificationScheduler | User đủ điều kiện audience, có dữ liệu và preference tuần phù hợp | Lock theo template, không chốt kỳ bằng unique. `NotificationService.ensureWeeklyFinancialReportNotification` có logic dò bản ghi nhưng không tìm thấy caller | Tuần có in-app. Job đầu tháng là nhắc ngân sách, chưa tìm được producer báo cáo tháng. [DailyNotificationScheduler.java:142](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L142) [NotificationService.java:260](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L260) [DailyNotificationScheduler.java:273](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L273) |
| Hệ thống | `SYSTEM`, AuthService, OcrService, AdminService, VIP job, AdminBroadcastService | User mục tiêu theo luồng tài khoản, OCR, phản hồi hỗ trợ, hết hạn VIP hoặc audience chiến dịch | OCR theo URL/ngày đầu tháng; VIP theo URL/cửa sổ thời gian. Broadcast unique campaign/user và worker khóa hàng | In-app. [AuthService.java:1031](../../backend/src/main/java/com/finance/finance/modules/auth/service/AuthService.java#L1031) [OcrService.java:296](../../backend/src/main/java/com/finance/finance/modules/ocr/service/OcrService.java#L296) [AdminService.java:538](../../backend/src/main/java/com/finance/finance/modules/admin/service/AdminService.java#L538) [DailyNotificationScheduler.java:322](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L322) [AdminBroadcastService.java:122](../../backend/src/main/java/com/finance/finance/modules/admin/service/AdminBroadcastService.java#L122) [V70__admin_feedback_and_broadcast_workflows.sql:33](../../backend/src/main/resources/db/migration/V70__admin_feedback_and_broadcast_workflows.sql#L33) |

### Transaction, retry và preferences

`NotificationService.createNotification` lưu row đồng bộ và dùng `@Transactional` mặc định REQUIRED. Khi business đã mở transaction, cả hai cùng commit hoặc rollback; row chưa thấy từ connection khác trước commit. Không có gửi push trước commit trong đường thực thi hiện tại. Với gọi ngoài transaction, service tự mở và commit. DB write, tính toán, vòng lặp recipient và logging nằm trên đường xử lý đồng bộ. Một exception runtime qua proxy có thể đánh dấu transaction rollback-only dù phía business bắt exception; lỗi flush cũng có thể xuất hiện khi commit. Vì thế `try/catch` không bảo đảm nghiệp vụ vẫn thành công. Không tìm thấy `ApplicationEventPublisher`, `@Async`, `@TransactionalEventListener` cho messaging/notification. Nhiều producer gọi trực tiếp hoặc lưu repository theo batch. Broadcast là ngoại lệ có hàng chờ trong DB, claim và insert theo lô. [NotificationService.java:96](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L96) [GroupExpenseService.java:192](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupExpenseService.java#L192) [GoalService.java:406](../../backend/src/main/java/com/finance/finance/modules/goal/service/GoalService.java#L406) [AdminBroadcastService.java:122](../../backend/src/main/java/com/finance/finance/modules/admin/service/AdminBroadcastService.java#L122)

Preferences có bảng user notification settings, cờ thông báo thành viên nhóm, cờ lịch và mẫu admin. `createNotification` không áp policy chung. Producer có nơi áp opt-out của nhóm hoặc báo cáo tuần và có nơi không kiểm tra. Tách quy tắc bắt buộc nghiệp vụ khỏi opt-out, in-app, foreground và push. Khi đặt chính sách, đánh giá trên từng loại event. [NotificationService.java:48](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L48) [NotificationService.java:96](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L96) [V47__create_user_notification_settings_table.sql:1](../../backend/src/main/resources/db/migration/V47__create_user_notification_settings_table.sql#L1) [V48__add_notification_enabled_to_group_members.sql:1](../../backend/src/main/resources/db/migration/V48__add_notification_enabled_to_group_members.sql#L1) [DailyNotificationScheduler.java:170](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L170) [ScheduleService.java:629](../../backend/src/main/java/com/finance/finance/modules/schedule/service/ScheduleService.java#L629)

| Cơ chế dedup | Nên dùng | Ưu và nhược |
|---|---|---|
| Idempotency key | Retry cùng một send hoặc command, scope actor + group + operation, kiểm tra hash body | Trả cùng kết quả khi mất response. Client phải giữ key qua retry, dữ liệu khác với cùng key trả 409. |
| Event ID | Outbox và consumer retry | Truy vết một sự kiện. Hai sự kiện nghiệp vụ bị phát nhầm hai ID vẫn cần business key. |
| Business dedup key | Budget item/kỳ/ngưỡng, goal/mốc, reminder occurrence/offset, báo cáo/tuần, campaign/user | Diễn đạt đúng nghĩa “chỉ một lần”. Phải chốt quy tắc reset, múi giờ và loại event. |
| Unique constraint | Cưỡng chế `(user_id, dedup_key)` cho key có giá trị, insert on conflict | Bảo vệ nhiều instance và restart. Cần dọn dữ liệu hoặc migration tương thích; không đưa key đã xóa mềm về trạng thái có thể gửi lại ngoài chủ đích. |
| Cooldown | Tần suất nhắc tùy chọn và chống spam | Giảm thông báo lặp theo chính sách, không thay thế unique. Nên gắn business key, tránh dùng deep-link chung như `/pricing` để phân biệt event. |
| Redis lock | Chỉ cân nhắc khi cần điều phối công việc tốn kém đã đo được | TTL có thể hết trong khi worker còn chạy; cần ownership/fencing khi cần nhất quán. Unique PostgreSQL và claim bằng khóa hàng đủ cho các bước đầu. |

Cùng transaction có thể kích hoạt nhiều notification hợp lệ cho nhiều budget item, nhưng cùng item/kỳ/ngưỡng cần một bản. Retry client không được suy ra từ nội dung. Scheduler khởi động lại phải có khóa theo kỳ và catch-up. Tránh self-notification ở fan-out nhóm, nhưng cho phép nhắc ngân sách hoặc xác nhận cá nhân khi có chủ đích. Thiết kế rõ recipient, actor, và event cho tất cả producer.

**Dùng PostgreSQL transactional outbox có chọn lọc.** Bảo đảm domain write và outbox row cùng transaction khi sự kiện cần phát đáng tin cậy hoặc fan-out nặng. Worker claim theo batch, write idempotent, retry có backoff/jitter, dừng sau số lần thử xác định và có dashboard/replay cho lỗi kéo dài. Thông báo đơn giản có thể ghi trực tiếp trong transaction nếu bắt buộc phải tồn tại cùng sự kiện và ít recipient. `AFTER_COMMIT` có thể phát tín hiệu tối ưu độ trễ, tuy nhiên process chết giữa commit và callback vẫn mất tín hiệu. Broadcast hiện có là mẫu có thể tái sử dụng. Chưa cần Kafka/RabbitMQ. [AdminBroadcastService.java:128](../../backend/src/main/java/com/finance/finance/modules/admin/service/AdminBroadcastService.java#L128) [PostgreSQL SELECT và SKIP LOCKED](https://www.postgresql.org/docs/15/sql-select.html)

### Đọc, lọc, xóa và hiệu năng hộp thư

- Controller hỗ trợ list có `is_read/type/priority/page/page_size`, unread count, mark một/tất cả, xóa mềm một hoặc clear tất cả đã đọc. Lookup theo ID đồng thời lọc user và `deletedAt`. Mark-all/clear dùng bulk UPDATE. Không thấy archive theo tuổi của thông báo thông thường. [NotificationController.java:34](../../backend/src/main/java/com/finance/finance/modules/notification/controller/NotificationController.java#L34) [NotificationController.java:92](../../backend/src/main/java/com/finance/finance/modules/notification/controller/NotificationController.java#L92) [NotificationController.java:132](../../backend/src/main/java/com/finance/finance/modules/notification/controller/NotificationController.java#L132) [NotificationRepository.java:24](../../backend/src/main/java/com/finance/finance/modules/notification/repository/NotificationRepository.java#L24) [NotificationRepository.java:65](../../backend/src/main/java/com/finance/finance/modules/notification/repository/NotificationRepository.java#L65)
- List dùng offset từ `PageRequest`, sắp theo createdAt không kèm ID. Controller dùng kích thước trang trả về làm totalItems, nên metadata không biểu thị tổng thật và có thể khiến thêm trang không khả dụng. Không thấy clamp page/page_size tại controller. Client hiện chỉ tải trang đầu ở các màn hình đang audit. [NotificationController.java:37](../../backend/src/main/java/com/finance/finance/modules/notification/controller/NotificationController.java#L37) [NotificationController.java:53](../../backend/src/main/java/com/finance/finance/modules/notification/controller/NotificationController.java#L53) [NotificationService.java:123](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L123) [NotificationRepository.java:30](../../backend/src/main/java/com/finance/finance/modules/notification/repository/NotificationRepository.java#L30) [notificationApi.ts:30](../../frontend-app/src/modules/notifications/api/notificationApi.ts#L30)
- Unread endpoint chạy một count tổng cộng thêm một count cho **mỗi** priority và **mỗi** type. HomeHeader chỉ dùng số tổng. Index partial hiện có giúp lọc unread/type, tuy nhiên chi phí query lặp vẫn tăng theo enum và số row. Page hàng nghìn thông báo cần cursor `(created_at,id)` trên index sống theo user, API badge chỉ trả total và endpoint phân tích bucket dùng một aggregate. So sánh query plan theo filter trước khi thêm index type/priority hoặc dọn các index ít dùng. [NotificationService.java:155](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L155) [NotificationRepository.java:43](../../backend/src/main/java/com/finance/finance/modules/notification/repository/NotificationRepository.java#L43) [V24__create_notifications_tables.sql:34](../../backend/src/main/resources/db/migration/V24__create_notifications_tables.sql#L34) [HomeHeader.tsx:30](../../frontend-app/src/modules/dashboard/components/HomeHeader.tsx#L30)
- Mark-one load rồi update, hai request đồng thời có thể ghi lại readAt. Dùng update có điều kiện và giữ lần đọc đầu. Mark-all hiện cập nhật theo snapshot statement, thông báo insert sau đó vẫn unread; không có “đọc đến vị trí đang thấy” trong request. Broadcast lại trạng thái tới mọi thiết bị, client revalidate sau thành công/thất bại và giữ optimistic state theo phiên bản. [NotificationService.java:187](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L187) [NotificationRepository.java:65](../../backend/src/main/java/com/finance/finance/modules/notification/repository/NotificationRepository.java#L65) [NotificationScreen.tsx:219](../../frontend-web/src/modules/notification/screen/NotificationScreen.tsx#L219)

## 5. Job định kỳ và phục hồi

Các cron nghiệp vụ dưới đây khai báo `Asia/Ho_Chi_Minh` trực tiếp hoặc qua hằng số. `LocalDate.now()` không truyền timezone trong budget alert cần thống nhất theo business timezone, không dựa vào mặc định của JVM. Cron cố định sau downtime không tự phát lại tick đã qua. [TransactionService.java:1310](../../backend/src/main/java/com/finance/finance/modules/transaction/service/TransactionService.java#L1310)

| Job | Cron và điều kiện | Khóa, batch, downtime và retry |
|---|---|---|
| Thực hiện lịch tài chính | `0 */5 * * * ?` · `FinancialScheduleScheduler.executeDueSchedules` | Quét ACTIVE đến hôm nay nên có thể thấy lịch quá hạn khi lên lại. Occurrence find-then-create, không thấy claim/unique cho schedule + ngày ở các migration liên quan. Một transaction cho danh sách và có catch từng lịch, không có backoff/policy retry bền vững. Hai instance có thể cùng xử lý. |
| Nhắc lịch và nhắc nợ | `0 0 * * * ?` · `sendUpcomingReminders` | Lịch quét giới hạn hôm nay đến 7 ngày, làm tròn lead minutes theo ngày tối thiểu một ngày. Marker per occurrence nhưng check rồi write, chưa khóa claim. Nợ cửa sổ 0–3 ngày, dedup theo URL/ngày, không backfill nếu hạn đã qua, ưu tiên dueDate trước nextPaymentDate khi có cả hai. Những trường hợp lịch trả góp cần test riêng. |
| Nhắc ghi chi tiêu 20:00 | `0 0 20 * * ?` · `checkAndSendDailyExpenseReminder` | Lock theo template nếu tồn tại, không ledger theo ngày. Tải users và transactions qua `findAll`, lọc bộ nhớ, saveAll một lượt. Có thể mất tick khi downtime hoặc gửi lặp tuần tự. |
| Báo cáo tuần | `0 0 8 ? * MON` · `sendWeeklyFinancialReportNotifications` | Lock template, quét users/settings/transactions, aggregate Java, saveAll. Không có unique recipient/kỳ hoặc catch-up theo kỳ đã bỏ lỡ. |
| Nhắc ngân sách tháng | `0 0 8 1 * ?` · `sendMonthlyBudgetReminder` | Lock template, quét users, saveAll, không job ledger tháng. Cảnh báo ngưỡng là đồng bộ khi tạo khoản chi. |
| Nhắc VIP | `0 0 9 * * ?` · `sendVipExpiryReminders` | Lock template và query exists theo user/URL/cửa sổ. Có thể trùng nghĩa với loại notification khác có cùng URL; không có durable retry. |
| Kỳ đóng quỹ | `0 0 8 * * *` nhắc, `0 5 8 * * *` rollover | Khóa row theo period, dedup link ở producer, query aggregate theo nghĩa vụ. Rollover kiểm tra hạn và điều kiện hiện tại; không có dead-letter hay lịch phát lại từng reminder. |
| Tiêu vặt | `0 0 6 * * *` | Quét ví đến hạn, cập nhật ngày tiếp theo. Chưa thấy claim phân tán trong scheduler; kiểm tra downtime và nhiều instance trước scale. |
| Broadcast admin | Fixed delay mặc định **1.000 ms** | Durable campaign và batch claim `FOR UPDATE SKIP LOCKED`, insert `ON CONFLICT`, tiến độ trong transaction. Có thể tiếp tục sau restart. |
| Mục tiêu | Chạy khi góp tiền | Chưa thấy cron riêng. |

Bằng chứng job. [FinancialScheduleScheduler.java:23](../../backend/src/main/java/com/finance/finance/modules/schedule/scheduler/FinancialScheduleScheduler.java#L23) [ScheduleService.java:528](../../backend/src/main/java/com/finance/finance/modules/schedule/service/ScheduleService.java#L528) [ScheduleService.java:592](../../backend/src/main/java/com/finance/finance/modules/schedule/service/ScheduleService.java#L592) [V1__init_schema.sql:821](../../backend/src/main/resources/db/migration/V1__init_schema.sql#L821) [V46__add_schedule_occurrence_notification_tracking.sql:1](../../backend/src/main/resources/db/migration/V46__add_schedule_occurrence_notification_tracking.sql#L1) [DebtService.java:811](../../backend/src/main/java/com/finance/finance/modules/debt/service/DebtService.java#L811) [DailyNotificationScheduler.java:61](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L61) [DailyNotificationScheduler.java:142](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L142) [DailyNotificationScheduler.java:273](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L273) [DailyNotificationScheduler.java:322](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L322) [NotificationTemplateRepository.java:18](../../backend/src/main/java/com/finance/finance/modules/admin/repository/NotificationTemplateRepository.java#L18) [ContributionPeriodScheduler.java:21](../../backend/src/main/java/com/finance/finance/modules/group/service/ContributionPeriodScheduler.java#L21) [ContributionPeriodService.java:187](../../backend/src/main/java/com/finance/finance/modules/group/service/ContributionPeriodService.java#L187) [WeeklyAllowanceScheduler.java:53](../../backend/src/main/java/com/finance/finance/modules/group/scheduler/WeeklyAllowanceScheduler.java#L53) [AdminBroadcastService.java:122](../../backend/src/main/java/com/finance/finance/modules/admin/service/AdminBroadcastService.java#L122)

Đưa công việc định kỳ về business slot bền vững và unique theo đối tượng/kỳ. Cho phép catch-up theo cửa sổ và giới hạn tốc độ. Tách query đủ điều kiện theo thời gian và index từ aggregate theo batch. Mỗi batch có giới hạn, transaction ngắn và retry riêng. Khoản chi định kỳ cần khóa occurrence trước thực hiện và transaction ID hoặc idempotency key liên kết occurrence trước khi bật thêm instance. Các báo cáo/ví bị lỗi cần trạng thái và mã lỗi truy vết được.

## 6. Vấn đề bảo mật và mức độ

Mức **Critical** dành cho bằng chứng chiếm quyền hoặc đọc dữ liệu nhạy cảm trên diện rộng; chưa xác minh được trường hợp thuộc mức đó. **High** gồm mất tính toàn vẹn qua API, rủi ro tài chính hoặc tải hệ thống rõ trong code, có thể ưu tiên ngay. **Medium/Low** dùng cho rủi ro hạn chế hoặc cần tiền điều kiện hoặc lệch hành vi. Đây là nhận định source review, chưa thử trên tài khoản thật.

| Mức | Vấn đề và bằng chứng | Hướng xử lý |
|---|---|---|
| High | `markAsRead` kiểm tra thành viên của group trong path nhưng không kiểm tra từng message ID thuộc group, còn sống và user có quyền đọc; FK chỉ xác minh message tồn tại. Hai count dùng điều kiện khác nhau. [GroupMessageService.java:330](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L330) [V6__create_groups_tables.sql:205](../../backend/src/main/resources/db/migration/V6__create_groups_tables.sql#L205) | Insert từ SELECT có scope group/membership trong DB, ràng buộc batch và bỏ qua receipt đã tồn tại. |
| High | Tham chiếu expense chỉ dùng exists, reply/mention chưa ràng buộc nhóm; response có ID tham chiếu và metadata. Không có bằng chứng từ luồng này rằng client đọc được nội dung tài chính nhóm khác. [GroupMessageService.java:118](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L118) [GroupMessageService.java:400](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L400) | Validate cùng group trong cùng transaction và kiểm tra permission theo finance type. Tham chiếu ngoài scope trả lỗi nhất quán. |
| High | Race scheduler tài chính giữa hai instance vì claim không nguyên tử. Có thể tác động số dư nếu hai lượt tự thực hiện cùng occurrence. [ScheduleService.java:528](../../backend/src/main/java/com/finance/finance/modules/schedule/service/ScheduleService.java#L528) [ScheduleService.java:620](../../backend/src/main/java/com/finance/finance/modules/schedule/service/ScheduleService.java#L620) | Unique occurrence, khóa claim, xử lý idempotent trước khi scale. |
| High | Thiếu send idempotency và giới hạn JSON/batch tại DTO. Filter rate limit chỉ áp khi client gửi Idempotency-Key. Nginx `client_max_body_size 100M` là giới hạn chung, multipart được Spring cấu hình riêng 10/11 MB. [SendMessageRequest.java:16](../../backend/src/main/java/com/finance/finance/modules/group/dto/request/SendMessageRequest.java#L16) [GroupController.java:544](../../backend/src/main/java/com/finance/finance/modules/group/controller/GroupController.java#L544) [IdempotencyRateLimitFilter.java:53](../../backend/src/main/java/com/finance/finance/common/filter/IdempotencyRateLimitFilter.java#L53) [nginx.conf:28](../../nginx/nginx.conf#L28) [application.yml:14](../../backend/src/main/resources/application.yml#L14) | Giới hạn body và chiều dài/batch theo route, rate limit theo user/nhóm/IP kể cả request không có key. Giữ multipart policy riêng. |
| High | Mobile lấy trang chat mỗi nhóm và DTO gây N+1; scheduler nhắc/báo cáo tải toàn bộ transactions vào bộ nhớ. [FloatingChatIcons.tsx:383](../../frontend-app/src/components/FloatingChatIcons.tsx#L383) [GroupMessageService.java:359](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L359) [DailyNotificationScheduler.java:178](../../backend/src/main/java/com/finance/finance/modules/notification/scheduler/DailyNotificationScheduler.java#L178) | Batch projection, summary, SQL aggregate, giới hạn song song và kích thước workload. |
| Medium | GET typing thiếu membership, trả UUID trạng thái nếu biết group ID. TTL được lọc khi đọc, không có sweep xóa entry hết hạn. Hai instance không chia sẻ state. [GroupController.java:664](../../backend/src/main/java/com/finance/finance/modules/group/controller/GroupController.java#L664) [GroupMessageService.java:44](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L44) | Gate theo membership, giới hạn/cắt kích thước state và TTL thực; khi đủ nhiều replica dùng tín hiệu TTL nhẹ. |
| Medium | Edit/recall/delete thiếu membership hiện hành. Gửi thiếu check group archived/deleted. Sender ID do principal cung cấp, nhưng kiểu SYSTEM chưa có guard vai trò. [GroupMessageService.java:118](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L118) [GroupMessageService.java:213](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L213) [GroupMessageService.java:241](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L241) [GroupMessageService.java:313](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L313) | Policy thống nhất và DTO public allowlist; archive read-only nếu sản phẩm yêu cầu. |
| Medium | Attachment GET là capability URL công khai có HMAC và expiry, có kiểm tra group/message tồn tại. Link đã cấp chưa gắn với người dùng hoặc kiểm tra membership tại thời điểm đọc, nên có thể tiếp tục dùng trong TTL sau revoke. Upload trước send để lại khả năng file mồ côi. [SecurityConfig.java:88](../../backend/src/main/java/com/finance/finance/common/config/SecurityConfig.java#L88) [AttachmentUrlSigner.java:34](../../backend/src/main/java/com/finance/finance/common/upload/AttachmentUrlSigner.java#L34) [GroupMessageService.java:86](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L86) [GroupMessageService.java:435](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L435) | Token ngắn hạn, scope người dùng/membership nếu cần revoke tức thời, access endpoint xác thực, cleanup upload bỏ dở. Quản lý lưu trữ chia sẻ khi scale. |
| Medium | Token thiết bị unique nhưng register cho phép gán lại user sở hữu với token client cung cấp; hiện chưa có remote delivery. Sau khi bật push có nguy cơ sai liên kết hoặc đăng ký song song. [NotificationDeviceService.java:27](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationDeviceService.java#L27) [V24__create_notifications_tables.sql:48](../../backend/src/main/resources/db/migration/V24__create_notifications_tables.sql#L48) | Bind token theo installation và project, chuyển tài khoản có xác thực, unregister khi logout, xử lý đồng thời và vô hiệu token hỏng. |
| Medium | Budget/milestone/reminder không dedup theo business key và title được ghi log trong tạo notification. Dữ liệu title có thể chứa tên mục tiêu/danh mục. [TransactionService.java:1304](../../backend/src/main/java/com/finance/finance/modules/transaction/service/TransactionService.java#L1304) [GoalService.java:423](../../backend/src/main/java/com/finance/finance/modules/goal/service/GoalService.java#L423) [NotificationService.java:106](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L106) | Unique từ business key, log loại/ID/correlation thay nội dung nhạy cảm. |
| Medium | Notification pagination metadata không phản ánh tổng, unread count nhiều round trip, vài client nuốt lỗi bằng danh sách rỗng. [NotificationController.java:53](../../backend/src/main/java/com/finance/finance/modules/notification/controller/NotificationController.java#L53) [NotificationService.java:155](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L155) [notificationApi.ts:44](../../frontend-app/src/modules/notifications/api/notificationApi.ts#L44) | Cursor/hasMore, retry có backoff, giữ dữ liệu cũ và trạng thái lỗi nếu offline. |
| Low | DTO dùng heuristic updatedAt chênh >2 giây để gắn cờ chỉnh sửa. Notification tự parse JSON bằng split dấu phẩy/dấu hai chấm. [GroupMessageService.java:396](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L396) [NotificationService.java:385](../../backend/src/main/java/com/finance/finance/modules/notification/service/NotificationService.java#L385) | Lưu editedAt rõ nghĩa, dùng serializer chuẩn và schema allowlist cho payload. |

**Các kiểm soát có bằng chứng.** JWT filter giải mã access token và kiểm sessionVersion, ID chủ thể lấy từ principal. Nhánh get-one message kiểm membership/group/deleted. Notification read/delete lọc theo user sở hữu. Không thấy render raw HTML cho nội dung chat tại các đường hiển thị đang audit; React/React Native render text, vẫn cần test link và deep-link hợp lệ. Không có hiện trạng limit số kết nối realtime hoặc subscribe JWT vì chưa có endpoint. Khi triển khai stream phải kiểm exp lúc mở và chấm dứt kết nối khi token hết hạn/session bị thu hồi, recheck quyền group hoặc gửi event theo recipient đã xác thực, kể cả sau đổi membership. Không đưa dư nợ, số dư, tin nhắn thô, link ký hay tên trẻ lên màn hình khóa theo mặc định. [JwtAuthenticationFilter.java:30](../../backend/src/main/java/com/finance/finance/common/security/JwtAuthenticationFilter.java#L30) [JwtTokenProvider.java:82](../../backend/src/main/java/com/finance/finance/common/security/JwtTokenProvider.java#L82) [SecurityConfig.java:94](../../backend/src/main/java/com/finance/finance/common/config/SecurityConfig.java#L94) [GroupMessageService.java:192](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L192) [NotificationRepository.java:24](../../backend/src/main/java/com/finance/finance/modules/notification/repository/NotificationRepository.java#L24) [FloatingChatIcons.tsx:1447](../../frontend-app/src/components/FloatingChatIcons.tsx#L1447)


## 7. Hiệu năng và các lựa chọn realtime

### Mô hình tải hiện tại

Một phiên Web đang mở CHAT phát khoảng `2/2,5 + 1/30 = 0,833` GET/s cho chat, typing và thông báo nếu dropdown được mount. Mobile với G nhóm và widget đóng phát `(1+G)/15 + 1/30` GET/s nếu HomeHeader được mount. Popup đang mở phòng dùng `(1+G)/4 + 1/3,5`, cộng badge nếu header đang chạy. Chưa tính API nghiệp vụ, retry, mark-read, ảnh, focus reload và màn hình nhóm chạy cùng widget. Các phép tính giả định healthy latency và timer đều, không tính browser throttle.

| Số phiên active | Web đang mở CHAT + dropdown, GET/s | Mobile có 5 nhóm, widget đóng + HomeHeader, GET/s |
|---:|---:|---:|
| 10 | 8,3 | 4,3 |
| 50 | 41,7 | 21,7 |
| 100 | 83,3 | 43,3 |
| 500 | 416,7 | 216,7 |

Ví dụ 500 Web clients cùng chat tương đương khoảng 200 GET messages/s. Với mỗi page đủ 50 tin, riêng ba truy vấn phụ mỗi tin có thể tạo khoảng 30.000 lần gọi repository/s trước cache, query trang và các lookup khác. Đây là ngoại suy từ cấu trúc code, không phải năng lực thực tế của hệ thống. Ở Mobile, nguồn chi phí lớn nhất là lấy preview bằng cả page 50 cho mọi nhóm. Chuyển về summary trả unread và tin cuối trong một request, giữ một in-flight request/tài nguyên, dùng exponential backoff/jitter và dừng timer khi app nền. Kiểm tra plan badge/list, p95 database pool và JSON size trước khi thêm cache. [GroupMessageService.java:359](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupMessageService.java#L359) [FloatingChatIcons.tsx:383](../../frontend-app/src/components/FloatingChatIcons.tsx#L383) [GroupManagementScreen.tsx:789](../../frontend-web/src/modules/group/screen/GroupManagementScreen.tsx#L789)

### So sánh phương án

| Phương án | Độ trễ và tài nguyên | Spring, client, JWT, proxy | Mở rộng và app nền |
|---|---|---|---|
| HTTP short polling | Độ trễ theo chu kỳ, nhiều HTTP request/bytes và query thừa nếu không đổi; CPU/RAM kết nối thấp hơn stream idle nhưng xử lý lặp | Có sẵn với Spring MVC, Web/Expo và JWT header. Dễ vận hành Nginx/Compose | Ngang dễ, DB chịu tải poll; dùng refresh khi resume, không làm remote push |
| HTTP long polling | Nhận nhanh khi có event, giữ request chờ với timeout và reconnect. Request ít hơn poll ngắn ở lúc idle, nhiều reconnect khi event dày hoặc proxy timeout | Spring MVC async/DeferredResult, fetch + JWT ở hai client. Cần timeout cân đối Nginx, giới hạn in-flight và async executor | Multi-instance cần event fan-out và bù cursor; foreground, mobile có thể bị suspend |
| SSE | Một chiều, một HTTP stream/session, ít bytes idle ngoài heartbeat; giữ socket và buffer, tải DB tùy strategy invalidate | Spring MVC SseEmitter. Web native EventSource tự reconnect nhưng không có Authorization header tùy chỉnh, nên chọn fetch stream với Bearer hoặc ticket ngắn hạn. Kiểm thử Expo streaming với SDK/build hiện tại, fallback polling. Tắt proxy buffering đúng route, heartbeat nhỏ hơn proxy timeout | Một instance dùng registry local. Nhiều instance cần fan-out hoặc durable replay. Foreground, không thay push |
| Native WebSocket | Độ trễ thấp, khung nhỏ, hai chiều. Cần heartbeat, giới hạn buffer và slow consumer | Thêm Spring WebSocket, React/WebSocket và RN. Browser không gắn Bearer tùy ý lúc upgrade; dùng ticket ngắn hoặc xác thực frame đầu trước đăng ký. Nginx Upgrade/Connection, kiểm Origin | Dùng gateway shard/fan-out và resync, socket nền không được bảo đảm |
| WebSocket + STOMP | Cùng chi phí socket, thêm frame protocol, subscription và broker state; tiện nếu cần nhiều topic/hai chiều | Spring Messaging/STOMP và client tương thích, interceptor auth CONNECT/SUBSCRIBE/SEND cùng destination ACL. Nginx websocket; kiểm heartbeat trên mobile | Broker đơn giản trong JVM chỉ local; nhiều instance cần relay/fan-out. Foreground, chưa cần cho bài toán hiện tại |
| WebSocket + Redis Pub/Sub | Một socket và relay ngang nhanh, thêm traffic/message vào Redis và xử lý fan-out | Như WebSocket, thêm Spring Data Redis/Lettuce và namespace/ACL riêng, Compose có Redis sẵn | Pub/Sub at-most-once, khi mất listener phải đọc bù PostgreSQL. Redis DOWN ưu tiên giữ REST và dữ liệu bền vững. Không có push nền |
| Expo Push / FCM / APNs | Độ trễ và delivery phụ thuộc OS/provider, không cần socket app khi đóng. Worker gửi theo lô, retry và thu receipt | Expo dùng development/release build, push credentials/permissions/token. Spring gửi HTTPS, PostgreSQL lưu trạng thái delivery. Provider receipt không phải ACK người dùng | Dùng cho nền/đóng app; quyền OS, Doze, network có thể trì hoãn. Reconcile qua REST khi mở app. |

Nguồn kỹ thuật của phương án. [Spring MVC async và SSE](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-ann-async.html) [Spring STOMP](https://docs.spring.io/spring-framework/reference/web/websocket/stomp.html) [HTML Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html) [Nginx WebSocket proxy](https://nginx.org/en/docs/http/websocket.html) [Nginx proxy buffering](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering) [Redis Pub/Sub delivery semantics](https://redis.io/docs/latest/develop/pubsub/) [Expo push và receipt](https://docs.expo.dev/push-notifications/sending-notifications/) [Expo notifications khi nền](https://docs.expo.dev/push-notifications/what-you-need-to-know/)

**Quyết định đề xuất.** Ban đầu giữ REST + polling đã giảm tải, sau đó thí điểm một SSE foreground mỗi phiên hoặc thiết bị cho cả tin nhắn, unread và thông báo. Giữ gửi tin và mark-read trên REST. Một kết nối riêng cho mỗi module làm tăng socket và xử lý JWT/reconnect mà không tăng giá trị với quy mô hiện tại. Typing có thể tạm giữ REST với TTL nếu cần. Nếu Expo streaming không đạt độ ổn định trên thiết bị hỗ trợ, dùng adaptive polling trên Mobile, chỉ chuyển sang WebSocket chung khi cần tương tác hai chiều và đã đo phương án. Push dùng luồng riêng cho các loại quan trọng khi app nền hoặc đã đóng.

## 8. Kiến trúc TO-BE

- **Messaging Service** là module Spring hiện tại đã chuẩn hóa quyền, payload, idempotency, cursor lịch sử và quy tắc read state. Ghi message và event trong một transaction. Pending draft phía client dùng `clientMessageId` ổn định, retry cùng key và hoà giải với server ID.
- **Notification Service** tạo inbox từ domain event và policy theo event/recipient, dùng unique dedup. Broadcast giữ cơ chế batch hiện có. API list/badge đọc từ PostgreSQL. Retention dọn theo lô và giữ idempotency đủ lâu theo loại sự kiện.
- **Event Dispatcher** poll outbox PostgreSQL với claim/lease bằng `SKIP LOCKED`, retry có lịch, idempotent consumer, tách claim khỏi thao tác mạng để tránh transaction dài. Inbox/gateway event được ghi trước khi phát. Khi có nhiều backend replica, Redis Pub/Sub chỉ làm tín hiệu nhẹ để fan-out; consumer đọc offset hoặc revalidate khi mất sự kiện. Một instance chưa cần tích hợp Redis mới.
- **Realtime Gateway** dùng SSE endpoint theo principal, không nhận user ID từ client. Chỉ phát event mà user có quyền nhận. Nếu dùng event theo group, phải recheck membership ở lần phát/replay và thu quyền khi rời nhóm. Hạn chế số phiên trên user/IP, heartbeat, queue hữu hạn, đóng stream lỗi và dùng cursor resume; xác thực expiry/refresh/sessionVersion và kiểm Origin nếu dùng cookie/ticket. Nếu cần ticket, TTL ngắn, scope audience, dùng một lần, không đưa JWT dài hạn vào URL hay log.
- **Reconnect/offline** dùng cursor riêng cho stream có retention giới hạn. Cursor phát theo thứ tự DB đã chốt, ví dụ dispatcher tuần tự hoặc log theo từng luồng được cấp sequence dưới khóa commit. Không dùng `bigserial` cấp trước commit làm mốc bỏ qua các transaction commit muộn. Client reconnect bằng cursor cuối đã áp dụng, dedup theo event ID và hợp nhất theo entity ID/version. Nếu hết retention hoặc gap, reset về REST snapshot có watermark và replay sau mốc. Preview/unread/notification list dùng chung store giữa các màn hình cùng app.
- **Push Notification Service** là worker riêng trong module sau khi bật feature flag. Token được gắn installation và user xác thực, xử lý quyền và logout. Payload tối thiểu gồm loại và ID điều hướng vô hại; đọc chi tiết qua REST sau xác thực. Dùng tag/collapse cho tín hiệu có thể gộp, retry lỗi tạm thời và deactivate token không còn đăng ký. Khi DB chậm, Redis mất hoặc push provider lỗi, business writes và inbox vẫn dựa PostgreSQL, REST catch-up phục hồi khi DB sẵn sàng.
- **Observability** theo dõi outbox lag, queue age, publish failure, duplicate conflict, SSE sockets, heartbeat timeout, reconnect, push receipt status và delivery latency bằng correlation ID không chứa nội dung tài chính.

### 8.1 Gửi và nhận tin nhắn

```mermaid
sequenceDiagram
    participant A as Thiết bị gửi
    participant S as Messaging Service
    participant DB as PostgreSQL
    participant D as Dispatcher
    participant G as SSE Gateway
    participant B as Thiết bị nhận
    A->>S: POST message + clientMessageId
    S->>DB: Kiểm quyền, insert message và outbox, commit
    S-->>A: DTO hoặc kết quả đã lưu của cùng key
    D->>DB: Claim và ghi event có cursor
    D->>G: Báo event đã sẵn sàng
    G-->>B: message.created + cursor
    B->>S: GET delta nếu cần dữ liệu
```

### 8.2 Tạo và nhận thông báo

```mermaid
sequenceDiagram
    participant B as Business Service
    participant DB as PostgreSQL
    participant D as Dispatcher
    participant N as Notification Service
    participant G as Gateway
    participant C as Client
    B->>DB: Commit nghiệp vụ và domain event
    D->>DB: Claim domain event
    D->>N: Áp policy và xác định recipient
    N->>DB: Commit inbox theo dedup key và lưu event
    D->>G: Báo inbox thay đổi
    G-->>C: notification.created
    C->>N: GET inbox hoặc badge
```

### 8.3 Đánh dấu đã đọc

```mermaid
sequenceDiagram
    participant C as Client đang xem
    participant S as REST
    participant DB as PostgreSQL
    participant G as Dispatcher và Gateway
    participant O as Thiết bị khác cùng tài khoản
    C->>S: Mark-read tới đúng mốc đã hiển thị
    S->>DB: Update có điều kiện hoặc GREATEST, commit event
    S-->>C: Mốc và unread hiện tại
    DB-->>G: read.updated đã commit
    G-->>O: Mốc mới theo user
    O->>S: Lấy lại badge nếu cần
```

### 8.4 Mất kết nối và reconnect

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway
    participant DB as PostgreSQL
    participant R as REST API
    C--xG: Mất kết nối
    C->>C: Lưu cursor đã áp dụng, backoff và làm mới JWT nếu cần
    C->>G: Reconnect với cursor
    G->>DB: Kiểm quyền, đọc event sau cursor
    alt Cursor còn trong retention
        G-->>C: Replay rồi tiếp tục stream
        C->>C: Dedup theo event ID
    else Cursor hết hạn
        G-->>C: reset_required
        C->>R: Tải snapshot và watermark
        C->>G: Reconnect sau watermark
    end
```

### 8.5 Mobile đang chạy nền

```mermaid
sequenceDiagram
    participant DB as PostgreSQL
    participant P as Push Worker
    participant E as Expo và FCM/APNs
    participant M as Thiết bị Mobile
    participant R as REST API
    P->>DB: Claim delivery và kiểm preference/token
    P->>E: Payload tối thiểu và ID điều hướng
    E-->>M: OS hiển thị nếu đủ điều kiện
    E-->>P: Ticket và receipt khi truy vấn
    P->>DB: Ghi trạng thái, retry hoặc vô hiệu token
    M->>R: Mở app từ push, xác thực và tải chi tiết
```

### 8.6 Đồng bộ Web và Mobile

```mermaid
sequenceDiagram
    participant W as Web
    participant M as Mobile
    participant S as REST và PostgreSQL
    participant G as Một stream mỗi phiên
    W->>S: Gửi tin hoặc mark-read
    S-->>W: Kết quả bền vững
    S-->>G: Event đã commit theo user/nhóm có quyền
    G-->>W: Cursor + entity version
    G-->>M: Cùng event ở foreground
    M->>S: Reconcile delta khi active hoặc thấy gap
    S-->>M: Trạng thái có thẩm quyền
```


## 9. Danh sách thay đổi dự kiến và roadmap

Các phase dùng migration bổ sung và rollout qua feature flag khi có thể. Giữ hợp đồng REST hiện tại cho client cũ, thêm hành vi qua field hoặc endpoint mới. Tên migration dưới đây là mô tả nội dung, chốt số Flyway khi triển khai. Không sửa migration đã áp dụng.

| Phase và mục tiêu | File/module dự kiến | DB và dependency | API và tương thích | Rủi ro, test, acceptance | Rollback |
|---|---|---|---|---|---|
| **1. Logic, bảo mật, nhất quán** | GroupController, GroupMessageService, Send/UpdateMessageRequest, MarkMessagesReadRequest, GroupMessageReadRepository, SecurityConfig, ScheduleService và repository; Web/Mobile groupApi | Unique client message theo actor/group khi key có giá trị; kiểm tra trùng occurrence trước unique theo lịch/ngày. Dùng JPA/JDBC hiện có | Optional clientMessageId hoặc Idempotency-Key với request hash. Ràng buộc references/media, permissions, status, batch; giữ endpoint mark-read | Request cũ có thể đang dùng payload lỏng. Test client hiện tại, 2 sender, retry cùng key và body khác, rời nhóm và rollback. Pass nếu một key cho một row, requester không hợp lệ không tạo side effect, mỗi occurrence tối đa một giao dịch | Giữ migration bổ sung, tắt rollout idempotency nếu cần, giữ các kiểm soát phân quyền đã xác minh. Giữ consumer cũ chịu được field mới |
| **2. Index, pagination và unread** | GroupMessageRepository, GroupMessageReadRepository, GroupService, GroupMessageService, NotificationRepository/Service/Controller và API client | Index partial chat và notification theo `timestamp,id`, query unread thống nhất; migration watermark tùy kết quả đo. Không thêm dependency | Thêm cursor/hasMore và summary preview/badge. API cũ giữ offset và read receipts, dùng adapter khi mở client mới | Lock khi build index, lỗi tie/race và UI nhảy. Test 1k/10k/100k, timestamp trùng, quyền, xóa/recall, cursor invalid. Pass nếu keyset không trùng/bỏ tin trong lịch sử đã chốt và query đọc trang có số lượt bounded | Feature flag về GET cũ, giữ index. Nếu dùng `CREATE INDEX CONCURRENTLY` kiểm soát Flyway transaction và dọn index invalid khi fail |
| **3. Notification Event** | NotificationService/Repository, DailyNotificationScheduler, ScheduleService, DebtService, GroupFinanceNotifications, GoalService, TransactionService, AdminBroadcastService làm mẫu | Outbox, unique dedup recipient/key, job slot/lease và retry state. Dùng PostgreSQL hiện có | Hộp thư API giữ nguyên. Thêm internal event contract và phạm vi rollout theo producer | Dual-write có thể tạo trùng, thứ tự và load worker. Test rollback sau insert, crash sau claim/commit, retry nhiều instance, re-run scheduler, opt-out và actor. Pass nếu một business key cho một inbox row/user và job phục hồi trong cửa sổ theo quy định | Tắt worker từng producer, drain/đóng băng backlog và quay về một đường ghi với cùng dedup key. Giữ row/ledger |
| **4. Realtime Gateway** | Module mới `modules/realtime`, SecurityConfig, Nginx, Compose khi có Redis fan-out | Event log có retention/cursor, index replay, có thể dùng outbox chung nếu đảm bảo thứ tự và ACL. Spring MVC có sẵn, Redis client chỉ khi nhiều replica | Thêm GET stream và reset semantics, giữ REST fallback | Slow client, cursor expired, token revoked, proxy buffering, replication lag. Pass nếu JWT sai/hết hạn bị chặn hoặc stream đóng, revoke chặn sự kiện mới, event được replay sau restart; DB write vẫn hoạt động khi transport lỗi | Tắt route/flag, fallback REST. Không xóa event ngoài retention bình thường |
| **5. Đồng bộ Web/Mobile** | GroupManagementScreen, GroupScreen, FloatingChatIcons, NotificationDropdown/Screen, HomeHeader, notification API, store/hook đồng bộ | Không migration riêng. Web fetch stream và thí điểm thư viện Expo phù hợp nếu nền tảng yêu cầu | Dùng summary/cursor khi khả dụng, single-flight/focus refresh, version/dedup và polling fallback | Test 2 thiết bị, hidden/active/offline, đổi nhóm nhanh, token refresh, rolling deploy. Pass nếu một fetch cùng tài nguyên mỗi lần, read/preview/badge hội tụ, và không có poll request nền ngoài chủ đích trên client hỗ trợ | Feature flag từng client, trả về polling đã chuẩn hóa |
| **6. Mobile push nếu cần** | NotificationDeviceService/Controller/Repository, worker mới, app config và lifecycle auth/permission Mobile | Device installation metadata, unique provider binding, delivery ticket/attempt/receipt. `expo-notifications` và credentials build; backend HTTPS client hiện có | Giữ register/unregister cũ trong tương thích, thêm provider và installation identity | Kiểm tra Android/iOS foreground/background/terminated, đổi user, token chết, outage và payload lock screen. Pass nếu payload không lộ thông tin tài chính và lỗi push không xóa inbox | Disable worker/remote push, giữ inbox và foreground; vô hiệu credential riêng nếu cần, giữ opt-out |
| **7. Benchmark và regression** | Test backend integration/security, test Web/Mobile và harness trong môi trường QA dự kiến | Database/Redis cô lập, seed tổng hợp. Không thay schema production chỉ để benchmark. Chọn runner trong toolchain có sẵn hoặc sau phê duyệt | Đo song song API cũ và mới, đối chiếu response contract | Chạy bộ tình huống mục 10–11. Pass khi kết quả đạt SLO chốt từ baseline, không tăng error/duplicate và không lọt quyền | Dừng thử, thu dọn stack test theo phạm vi QA và rollback feature cờ có hồi quy |

### File và nhóm dữ liệu trọng tâm

- Chat và quyền. `GroupController.java`, `GroupMessageService.java`, DTO, repository message/read/reaction/attachment, `GroupService.java` và `SecurityConfig.java`. Schema `group_messages`, `group_message_reads`, membership và attachment lifecycle.
- Hộp thư và schedule. `NotificationController.java`, `NotificationService.java`, `NotificationRepository.java`, `NotificationDeviceService.java`, `DailyNotificationScheduler.java`, `ScheduleService.java`, `DebtService.java`, producers đã kiểm kê. Schema `notifications`, `notification_devices`, `schedule_occurrences`; đề xuất outbox, job slots và delivery receipts.
- Client và hạ tầng. Các màn hình/API nêu ở mục 2, tài nguyên lưu trữ ảnh nếu chạy nhiều replica, `nginx/nginx.conf`, `docker-compose.yml` và `docker-compose.prod.yml`. Theo dõi thay đổi deployment flags tách khỏi migration.

## 10. Test plan

| Nhóm | Ca kiểm thử và kết quả cần đạt |
|---|---|
| Quyền | User A không đọc/ghi/mark/reply/mention/subscribe dữ liệu ngoài scope. User rời nhóm không nhận event mới hoặc replay trái quyền. Notification GET/mark/delete scope user. Token hết hạn/đổi session đóng stream. Test trường hợp link ảnh còn TTL và chính sách thu hồi đã chốt. |
| Gửi và đọc | Nhiều sender với timestamp trùng, retry timeout trước và sau commit, duplicate posts đồng thời, cùng key khác body, duplicate mark-read, tin mới đến trong khi mark, xóa và thu hồi, rời rồi vào lại. Khóa business key cho một row, read cursor không lùi. |
| Hộp thư | Một notification mỗi budget item/kỳ/ngưỡng, goal nhảy qua mốc, self-notification đúng policy, preferences từng kênh, lọc/mark-all/clear và nhiều trang khi đang insert. Thiết bị khác hội tụ cả badge và trạng thái đã đọc. |
| Scheduler | Hai instance cùng tick, restart trong/sau claim, chạy lại kỳ, downtime qua mốc timezone/day/week/month, lịch trả góp có cả dueDate và nextPaymentDate, DST của server không đổi timezone nghiệp vụ. Một occurrence không được trừ tiền hai lần. |
| Realtime và offline | Web/Mobile foreground, mất mạng, client chậm, tab ẩn hoặc AppState nền, resume, cursor hết hạn, reconnect lặp, event trùng hoặc đến ngược, logout/login, relay mất Redis. Sau resync đối chiếu DB về tổng tin/unread/notification. |
| Push | Thiết bị thật Android/iOS với app nền/đóng, quyền bị từ chối, account switch, expired token, lỗi rate/provider, deep-link kiểm quyền, payload lock screen. Dùng thiết bị/tài khoản và dữ liệu QA. |
| Tương thích | Web/Mobile cũ với backend mới và client mới fallback khi endpoint thiếu, keep queue tương thích khi rollback, không dịch migration hoặc mất lịch sử cũ. |

## 11. Benchmark tích hợp đề xuất

Chạy trên stack QA cô lập có seed người dùng giả và nhóm 1k/10k/100k tin. Ghi CPU/RAM/DB pool baseline trước run, warm-up, chạy lặp theo 10/50/100/500 phiên và tách số liệu theo kịch bản. So sánh cùng seed, phần cứng và cấu hình. Không dùng tài khoản thật, database đang phục vụ app, hoặc external push thật cho tải lớn.

| Kịch bản | Điều cần đo |
|---|---|
| Poll/read và unread nhiều người, mở nhiều nhóm ở Mobile | Avg/p50/p95/p99, RPS, HTTP bytes, queries/request, cache hit, DB connections, process CPU/RSS và error rate. |
| Đồng thời gửi cùng nhóm | Commit-to-visible theo Web/Mobile, duplicate message rate theo clientMessageId, contention/lock theo nhóm, lỗi ghi và query count. |
| Nhiều recipient một event/broadcast | DB write batch, thời gian commit đến inbox, lag hàng đợi, retry và duplicate notification rate. |
| Disconnect/reconnect, restart backend | Thời gian catch-up sau reconnect, event missed/replayed, connections sau recovery, DB load spike, count cuối so với nguồn. |
| Redis mất kết nối và PostgreSQL chậm | REST vẫn dùng được khi Redis unavailable trong thiết kế mới, reconnect/retry có jitter, không mất row đã commit, backlog catch-up. Ghi Redis ops/RAM/connections và lỗi theo thời gian. |
| Push mô phỏng với provider stub | Queue/receipt latency, retry, duplicate delivery record, token vô hiệu đúng. Đo delivery thiết bị thật ở test chức năng nhỏ. |

SLO sản phẩm chưa có. Ngưỡng acceptance đề xuất cho thử nghiệm trước khi chốt bằng baseline tích hợp gồm duplicate persisted **0** trong test idempotency, lỗi quyền **0**, outbox mất sự kiện đã commit **0** sau recovery, và p95 commit-to-visible foreground dưới **1 giây** ở kịch bản 100 phiên khi hạ tầng healthy. Các con số này là mục tiêu kiểm thử đề xuất, không phải kết quả.

## 12. Benchmark baseline đã đo và giới hạn

Chạy `EXPLAIN (ANALYZE, BUFFERS)` trên **PostgreSQL 15.19**, container test mới từ image local `postgres:15-alpine`, network none, không mount volume repo, không dùng DB của app, container tự xóa khi kết thúc. Seed **111.000** message rows synthetic cho ba nhóm 1k/10k/100k, **92.499** receipt rows cho user 7, soft-delete 1%, content 80 ký tự, index partial theo group/time và PK receipt như cấu trúc hiện tại, `VACUUM ANALYZE` trước khi đo. Các phép đo một lần, một session ở nhóm 100k, không bao gồm Spring/JPA, mạng, COUNT pagination hay query DTO; cache theo thời điểm đo hiển thị trong bảng.

| Truy vấn | Execution Time | Buffers / dòng đọc | Nhận xét |
|---|---:|---|---|
| AS-IS trang đầu `ORDER BY created_at DESC LIMIT 50` | 0,074 ms | 5 hit, index trả 50 | Index hiện tại phù hợp để lấy đầu trang. |
| AS-IS trang sâu `LIMIT 50 OFFSET 95000` | 13,864 ms | 2.401 hit, scan 95.050 rows | Tăng theo offset, vẫn phải bỏ các row trước vị trí cần trả. |
| AS-IS unread `COUNT … id NOT IN (SELECT message_id FROM reads WHERE user_id=7)` | 51,681 ms | 2.609 hit, 92.499 receipt rows, seq scan messages | Với phân bố seed này planner chọn hashed subplan. Đây là case endpoint unread, không phải phép đo query NOT EXISTS danh sách nhóm. |
| TO-BE keyset ở độ sâu tương tự | 0,242 ms | 2 hit + 4 read, index trả 50 | Index mới `(group_id,created_at DESC,id DESC)`, tuple trước mốc tin 4.041. |
| Mô phỏng unread theo watermark gần đầu mới nhất | 0,374 ms | 20 hit + 8 read, 907 ứng viên sau khi lọc sender | Dùng range timestamp sau tin 99.000 như proxy cho range sequence. Phân bố unread khác nhau và semantics khác baseline, không trình bày như tỷ lệ tăng tốc trực tiếp. |

Để tái lập, tạo bảng `messages(id,group_id,sender_id,created_at,deleted_at,content)` và `reads(message_id,user_id)` với PK tương ứng. Sinh ID `md5(group||':'||i)::uuid`, timestamp `2026-01-01T00:00:00Z + i giây`, sender `1+i%12`, deleted nếu `i%100=0`. Tạo receipt user 7 khi `sender_id%5<>0`. Chạy các mẫu query trên với `group_id=3 AND deleted_at IS NULL`, thêm index cursor trước hai phép đo cuối. Đây là đo operator SQL có kiểm soát. Chưa chạy full-stack 10/50/100/500, fault injection, CPU/RAM/load profile, latency percentile hay duplicate rate thực tế.

## 13. Các vấn đề chưa xác minh và quyết định cần duyệt

- Quy mô nhóm và retention thật, số phiên active, phân phối read receipts, query plan và cấu hình JVM/pool/DB/Redis trên VPS. Không ngoại suy phép đo Docker Desktop thành sức chịu tải production.
- Kết quả race khi hai instance cùng xử lý occurrence, duplicate read lúc concurrent và quan sát end-to-end sau reconnect/restart. Đây là case phải chuyển thành integration test, mức độ hiện tại dựa trên đường code.
- Cấu hình forwarding, TLS, gateway/rate limiting hoặc scheduler bên ngoài repository và dữ liệu vận hành. Không truy cập VPS hoặc gửi push trong audit.
- Mức độ tương thích của Expo streaming trên build Android/iOS đang hỗ trợ, callback OS lúc app nền/đóng, nhu cầu push và chính sách hiển thị nội dung trên màn hình khóa.
- Chính sách sản phẩm về lịch sử khi join lại, thu hồi ảnh tức thời, cờ đã đọc theo tin đến đâu, sự kiện nào cho phép báo actor, và khoảng catch-up cho job theo ngày/tuần.
- Chờ phê duyệt thứ tự ưu tiên, thiết kế SSE foreground và phạm vi push trước khi triển khai roadmap.
