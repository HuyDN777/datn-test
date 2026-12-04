# Finora Phase 6 Final — Messaging & Notification

**Ngày kiểm chứng** 30/11/2026. Môi trường cục bộ gồm Windows 16 luồng logic/15,7 GiB RAM, Docker Desktop 7,62 GiB RAM, PostgreSQL 15.19, JDK 21, Chromium, React/Vite và Expo SDK 58. Backend tải chạy trên database cô lập.

## 1. Kiến trúc trước và sau

Trước Phase 1, PostgreSQL lưu dữ liệu chat và inbox, giao diện đồng bộ bằng polling 2,5–30 giây và một số màn hình tải lịch sử riêng cho từng nhóm. Điểm audit thiết kế ban đầu là 49/100. Sau Phase 5, REST giữ quyền truy cập, thao tác ghi và trạng thái chuẩn. Một socket STOMP trên mỗi tab hoặc app foreground nhận tín hiệu sau commit từ PostgreSQL. Client đồng bộ đúng tài nguyên, giữ REST fallback và đối soát 120 giây khi socket khỏe. Inbox lưu bền vững, các nguồn Phase 3 đi qua outbox có lease và retry. [Audit ban đầu](MESSAGING_NOTIFICATION_AUDIT.md)

## 2. Tổng hợp Phase 1–5

| Phase | Thay đổi |
| --- | --- |
| 1 | Membership, khóa group, idempotency gửi tin, ràng buộc receipt/attachment, unique occurrence và mark-read theo owner. [Phase 1](MESSAGING_NOTIFICATION_PHASE_1_REPORT.md) |
| 2 | Cursor timestamp/ID, index partial, DTO batch, summary một request, badge nhẹ. [Phase 2](MESSAGING_NOTIFICATION_PHASE_2_REPORT.md) |
| 3 | Transactional outbox, business key, claim/lease/retry, dedup inbox, scheduler theo slot và batch. Một số producer cũ ghi trực tiếp. [Phase 3](MESSAGING_NOTIFICATION_PHASE_3_REPORT.md) |
| 4 | Spring STOMP, PostgreSQL LISTEN/NOTIFY, JWT và ACL ở đích cá nhân, hàng đợi/giới hạn phiên, telemetry. [Phase 4](MESSAGING_NOTIFICATION_PHASE_4_REPORT.md) |
| 5 | Singleton Web/Expo, gom invalidation theo scope, cursor recovery, typing, AppState, fallback và safety. [Phase 5](MESSAGING_NOTIFICATION_PHASE_5_REPORT.md) |

## 3. Thuật toán và mẫu thiết kế

- Transaction và unique key cùng row lock cho gửi tin, receipt theo nhóm và scheduler occurrence. Key gửi được đối chiếu fingerprint; replay giữ ID, payload không khớp trả 409.
- Keyset pagination dùng timestamp và ID. Cursor gắn group hoặc owner/filter; DTO tải attachment, receipt, reaction và người dùng theo lô.
- Outbox ghi cùng transaction nghiệp vụ. Worker dùng FOR UPDATE SKIP LOCKED, claim token, lease và tối đa sáu lần thử. Quá hạn về DEAD. DONE dọn theo lô sau 30 ngày.
- Fan-out PostgreSQL sau commit, batch 100, chat và inbox có executor độc lập và giới hạn. Redis hỗ trợ phần stack hiện có, gateway dùng PostgreSQL để chuyển tín hiệu.
- Single-flight theo account/resource. Gom 75 ms, dirty flag cho lượt chạy tiếp theo, abort và generation bảo vệ callback cũ. Event dedup 2.048 ID, phòng giữ 400 mục, tìm anchor tối đa bốn trang. Reconnect có jitter tối đa 30 giây và safety 120 giây.

## 4. Hiệu năng trước và sau

Đây là số đo lịch sử cùng workload trong từng phase. Cửa sổ đo gateway thật ở mục 5 dùng workload khác.

| Hạng mục | Trước | Sau |
| --- | ---: | ---: |
| Chat history 100.000 tin, API P95 | 236,27 ms | 41,52 ms |
| SQL mỗi trang chat ở nhóm 100.000 tin | 157 | 9 |
| Summary 20 nhóm, API P95 | 3.701,31 ms | 59,25 ms |
| HTTP để lấy summary 20 nhóm | 21 | 1 |
| Badge 10.000 thông báo, API P95 | 38,88 ms | 13,59 ms |
| Tạo khoản chi, 100 người nhận, API P95 | 169,14 ms | 51,88 ms |
| Idle 10/50/100/200 client mô phỏng, REST/phút | 540 / 2.700 / 5.400 / 10.800 | 15 / 75 / 150 / 300 |
| Web production cục bộ Phase 5, POST đến DOM tab nhận | Chưa đo cùng kịch bản | P50 248 ms, P95 278 ms, P99 278 ms |

Nguồn số liệu. [Phase 2](MESSAGING_NOTIFICATION_PHASE_2_REPORT.md) [Phase 3](MESSAGING_NOTIFICATION_PHASE_3_REPORT.md) [Phase 5](MESSAGING_NOTIFICATION_PHASE_5_REPORT.md)

## 5. Benchmark WebSocket thật

| Socket | CONNECT P50/P95/P99 ms | Chat commit→frame ms | Notification commit→frame ms | Chat commit→relay ước tính ms |
| ---: | --- | --- | --- | --- |
| 10 | 1029.37 / 1030.06 / 1030.06 | 12.76 / 22.77 / 23.02 | 10.87 / 11.36 / 11.36 | 8.25 / 16.13 / 16.51 |
| 50 | 59.27 / 86.70 / 103.43 | 14.83 / 22.92 / 23.13 | 23.80 / 25.50 / 25.50 | 6.43 / 16.00 / 16.28 |
| 100 | 59.77 / 96.93 / 106.45 | 18.56 / 29.20 / 30.12 | 22.17 / 25.72 / 25.76 | 9.85 / 16.76 / 17.41 |
| 200 | 102.31 / 217.38 / 265.79 | 18.49 / 21.42 / 21.96 | 16.75 / 20.33 / 20.38 | 9.13 / 11.85 / 12.15 |

| Socket | Chat/inbox frame | STOMP RX byte | SQL | CPU JVM ms | Heap MiB | Thread JVM | Hikari active/total/wait | GC ms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| 10 | 40 / 4 | 35968 | 53 | 1813 | 169.4 | 86 | 2 / 7 / 0 | 0 |
| 50 | 200 / 14 | 176060 | 55 | 2000 | 219.4 | 118 | 1 / 9 / 0 | 0 |
| 100 | 400 / 26 | 351114 | 53 | 2172 | 230.4 | 119 | 1 / 10 / 0 | 0 |
| 200 | 800 / 51 | 702392 | 53 | 1000 | 231.0 | 121 | 2 / 10 / 0 | 0 |

Tất cả bốn mức nhận đúng số frame dự kiến. Không thấy frame chat/inbox dư trong cửa sổ, sự kiện sai nhóm, drop từ gateway hoặc queue còn tồn cuối lượt. SQL gồm cả các câu ghi synthetic. Cohort 10 có CONNECT P95 hơn 1 giây trong lần warm-up, tách khỏi độ trễ chat sau commit.

Spring, PostgreSQL và Java socket thật chạy cục bộ. Bốn nhóm, 16 commit chat lần lượt, một INSERT notification lô và một tài khoản có hai thiết bị. Timestamp Spring afterCommit đến callback STOMP Java, không bao gồm DOM. SQL top-level lấy từ pg_stat_statements theo DB, gồm hoạt động nền có mặt trong cửa sổ. Byte là UTF-8 STOMP nhận ở client, gồm frame phụ, chưa tính WebSocket framing, TCP/TLS hay HTTP. HTTP nghiệp vụ bằng 0 trong cửa sổ fan-out; HTTP Upgrade nằm trước warm-up. CPU tính tích lũy Spring và driver Java chạy cùng JVM. Hikari và queue là snapshot cuối lượt. GC dùng collector time, chưa có phân vị pause của từng lượt. [pg_stat_statements](https://www.postgresql.org/docs/15/pgstatstatements.html)

- Chạy reconnect đồng loạt trên 40 tài khoản, năm kết nối mỗi tài khoản. 200/200 thiết lập lại trước timeout, CONNECT đến gửi subscription P50/P95/P99 là 446,90 / 537,39 / 546,61 ms. CONNECT là STOMP nhận ACK, còn registry xác nhận đủ subscription ở cuối lượt.
- Idle thật giữ 200 socket trong 30,02 giây, 0 HTTP nghiệp vụ, 1.200 byte heartbeat STOMP gửi và 400 byte nhận. JVM tiêu thụ 4.968,8 ms CPU tích lũy, GC 71 ms, heap 175,4 MiB và 116 JVM thread ở cuối cửa sổ. Sau cửa sổ này, reconnect lần hai đạt 200/200, P50/P95/P99 223,73 / 262,07 / 264,71 ms.
- Burst Web Phase 5 có tám POST đồng thời, hai lần GET lịch sử ở tab nhận. Notification bulk/read trên nhiều thiết bị, slow consumer không chặn client khác, và restart có regression PostgreSQL riêng. Tiêm lỗi riêng trên stack Docker cô lập bằng cách ngắt phiên LISTEN PostgreSQL. Socket còn mở, signal lúc gián đoạn không replay, REST đọc được thông báo đã commit và signal kế tiếp đến sau khi listener hồi phục. Ca slow consumer có phạm vi cô lập, chưa đo ngưỡng bão hòa.
- Outbox với chín người nhận, mười mẫu lấy mốc business commit. Commit đến inbox P50/P95/P99 là 26,13 / 76,72 / 76,72 ms và commit đến frame là 37,18 / 93,24 / 93,24 ms. Harness gọi worker trực tiếp, không cộng thời gian đợi tick production.
- Backlog 10.000 event × năm người nhận, bốn worker. 50.000 inbox, 30,684 s, 325,90 event/s; enqueue đến DONE P50/P95/P99 là 19.002 / 30.516 / 31.361 ms. Worker claim và replay/dedup có assertion database. Backlog production, HTTPS/WSS và CDN dưới tải chưa đo.

## 6. Soak test và điều tra spike

Soak giữ **50 WebSocket thật trong 30 phút**, chia bốn nhóm, một tài khoản có hai thiết bị. Mỗi 5 giây commit một tin cho mỗi nhóm và gửi heartbeat từ mọi socket; mỗi 30 giây ghi notification kiểm hai thiết bị và gọi REST lịch sử/badge. Đây là JVM chứa cả backend và driver. Kết quả 61 snapshot gồm mốc 0 và một mẫu mỗi 30 giây.

| Chỉ số | Kết quả |
| --- | --- |
| Phiên | 50 ở mọi snapshot, 0 sau khi đóng |
| Giao chat | 18000 frame dự kiến đã nhận, 0 không nhận, 0 drop từ bộ đếm gateway trong khoảng đo |
| Notification và badge | 120 frame notification kiểm theo ID, 120 GET lịch sử/badge và badge khớp count SQL ở 60 lần đối chiếu |
| Heartbeat | 18000 lượt gửi từ client |
| Chat commit→frame | P50 7.41 ms, P95 21.46 ms, P99 33.02 ms |
| Tail theo mẫu 30 giây | P95 4.52–51.03 ms, P99 cao nhất 69.71 ms |
| CPU và GC | CPU JVM tích lũy xấp xỉ 102.9 s theo các cửa sổ, collector time tăng 1256 ms |
| RAM | JVM heap 127–360.5 MiB; working set OS 359.3–699.5 MiB theo 59 mẫu bên ngoài |
| Thread và Hikari | 72–88 JVM thread; 1–2 active, 6–7 total và tối đa 0 chờ lúc lấy mẫu |
| Queue | Dispatch tối đa 0 tại các snapshot. Tỷ lệ NOTIFY queue cao nhất 0.0000028610. Backlog quan sát tối đa 0. |

Không thấy mất phiên hoặc tăng heap liên tục qua các chu kỳ GC trong cửa sổ đã đo. Thread và pool gồm phát sinh nóng máy và hoạt động nền. Mẫu 30 giây chưa quan sát được mọi peak ngắn. Soak không đưa backlog lớn vào worker vì worker được tắt trong fixture này; kết quả backlog 10.000 event được đo riêng. Soak chạy trên snapshot gateway đầu Phase 6; kiểm thử riêng và hồi quy cuối kiểm bản vá REST typing. [Harness soak](../../backend/src/test/java/com/finance/finance/modules/realtime/RealtimeGatewaySoakTest.java)

Log Phase 4 ghi P95 chat 995 ms ở 10 socket, 1.366 ms ở 200 socket và 2.702 ms ở 100 socket trong các lượt khác nhau. Một lượt 100 socket ghi P95 notification 2.739 ms trong khi P95 chat cùng lượt là 19,60 ms. Các mẫu notification ở lượt đó chậm đồng loạt. Log cũ thiếu đồng thời từng stage, GC pause và queue lúc spike nên chưa xác định được nguyên nhân. P95/P99 cửa sổ soak không tái hiện các spike giây. P99 cửa sổ lớn nhất là 69.71 ms, nên không thể suy ra từng frame cực trị hay nguyên nhân của các lượt trước. JFR ghi 480 giây trong soak, có 19 sự kiện GCPhasePause và pause dài nhất 82,04 ms. Đây là cửa sổ Phase 6, chưa có JFR tương ứng ở các lượt Phase 4.

Việc khoanh vùng tiếp theo cần đo stage trên cùng một signal, pool wait, queue ingress/egress, thời gian LISTEN chậm và JVM safepoint/JFR, trên staging có tài nguyên và proxy giống VPS.

## 7. Security audit

REST lấy actor từ principal và kiểm membership theo group/message trước ghi. Batch receipt sai phạm vi bị từ chối nguyên tử. Attachment ràng buộc viewer, group, message, filesystem và expiry. Gateway kiểm chữ ký JWT, issuer, thời hạn, user status và session version lúc kết nối và khi dọn phiên. Chỉ đăng ký đích cá nhân và giới hạn số phiên, frame, kích thước hàng đợi. Tín hiệu chỉ mang định danh. Nginx ghi log riêng cho WebSocket theo status/thời gian, không ghi query string.

Giới hạn backend trong source là 420 phiên/instance, tám phiên/user, frame 8 KiB, send buffer 32 KiB và timeout gửi 5 giây. Inbound STOMP có một thread, outbound 4–8 thread; mỗi queue 256. Chat/inbox có hai thread và 64 việc chờ cho mỗi lane, typing dùng một thread và queue 64. Bộ giới hạn làm chậm/drop tín hiệu thay vì mở rộng queue vô hạn; phần vượt tải vẫn cần safety REST. Lock ghi chat đi từ group đến message và luồng remove membership dùng cùng khóa group. Hồi quy cạnh tranh không ghi nhận deadlock. Một nhóm rất nóng vẫn có thể tranh chấp cùng khóa.

Phase 6 sửa một lỗi Web đổi tài khoản trong tab khác khi cờ đã đăng nhập vẫn true. Cây màn hình giờ gắn account và epoch, tránh inbox cũ còn hiển thị. Chromium xác nhận cả đổi cùng tab lẫn qua tab. Khi rollout, cấu hình JWT secret mạnh, allowlist origin chính xác, kiểm Swagger/OpenAPI ở edge và giới hạn metrics trong mạng quản trị.

## 8. Database, scheduler và lưu trữ

| Hạng mục | Kết luận |
| --- | --- |
| V77 | Dừng nếu lịch/ngày có nhiều occurrence để bảo toàn sổ sách. Unique key gửi tin áp dụng khi có key, tin cũ có null. |
| V78 | Index partial cho lịch sử còn sống, CREATE INDEX thông thường đặt lock_timeout 5 giây. Cần diễn tập thời gian build và khóa trên bản sao lớn. |
| V79 | Outbox và dedup theo recipient, index due/retention. Thông báo cũ giữ nội dung, cột mới null. Replay DEAD giữ business identity. |
| V80 | Trigger phát ID sau commit. LISTEN mất kết nối sẽ bỏ lỡ signal trong khoảng đó. Relay giữ một kết nối Hikari khi bật. |
| Scheduler | Slot có khóa theo ngày và batch có giới hạn. Worker mặc định tick 1 giây, claim 20 job với lease 60 giây. Claim, lỗi/rollback và retry đã có test. Các producer legacy ghi trực tiếp nằm ngoài backlog này. |
| SQL | DTO chat và summary đã bỏ vòng lặp N+1 chính. GET /groups legacy vẫn có bốn lượt tra theo từng nhóm để dựng metadata tài chính và member. Unread vẫn cần đếm/anti-join qua receipt ở nhóm rất lớn. |

Bài test nâng cấp từ V76 có tin nhắn, notification và lịch. V77 chặn hai occurrence trùng và giữ nguyên hai dòng trước khi fixture thử nghiệm được chỉnh. Sau đó V77–V80 chạy và validate, tin/inbox cũ còn nội dung, hai index hợp lệ, INSERT mới phát signal đúng. Bản sao production và các giao dịch đồng thời trên VPS cần diễn tập riêng. [Kiểm thử nâng cấp](../../backend/src/test/java/com/finance/finance/MessagingUpgradePostgresTest.java) [PostgreSQL NOTIFY](https://www.postgresql.org/docs/15/sql-notify.html)

GET /groups gộp unread theo danh sách ID, nhưng GroupService.buildGroupResponse vẫn lookup đếm member, đếm child wallet, tổng expense và membership cho từng group trên trang. Đây là N+1 còn lại ở danh sách chi tiết/khởi tạo. Sự kiện chat đi qua chat-summary nên không chạy bốn lookup đó mỗi invalidation. Bước tối ưu riêng phù hợp là nạp bốn aggregate theo tập ID và khóa kết quả đồng nhất theo group, có kiểm JSON tương thích. [GroupService](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupService.java)

## 9. Web audit

Root giữ singleton ngoài route. Visibility, online/offline và auth epoch điều khiển socket và polling. Axios và STOMP dùng chung refresh promise; Web Locks phối hợp các tab khi trình duyệt hỗ trợ. Subscription được gửi trước snapshot; safety bù khoảng lệch nếu Simple Broker chưa đăng ký khi REST bắt đầu. Cửa sổ history cập nhật edit/reaction/delete ở ngoài head qua API theo ID. Mở inbox theo nhu cầu. Build production và Chromium đã kiểm đổi tài khoản. Phase 5 có kiểm send, typing, badge/inbox, edit/recall/delete ngoài head, revoke, reconnect và fallback.

Phase 6 sửa giữ bộ nhớ của đường REST typing fallback. Bucket nhóm được bỏ khi người cuối ngừng nhập và scheduler thu hồi cả nhóm không được đọc lại. Cập nhật và dọn theo khóa map của nhóm giữ renew đến cùng lúc.

## 10. Mobile audit

Expo SDK 58 và STOMP 7.5. Thư viện STOMP là JavaScript và gọi WebSocket/AppState có sẵn của React Native. Metro nạp shared TypeScript từ workspace; Android và iOS bundle export đạt với realtime bật. Android có thể tự sinh Origin theo WS/WSS, nên QA cần cho phép origin API LAN/công khai tương ứng. Manager suspend ở background/inactive, foreground reconnect và đối soát. Mạng đổi khi active dựa socket close/heartbeat. Token dùng refresh qua authFetch và ghi phiên tuần tự. Phase 6 chuyển pull-to-refresh inbox sang cùng scheduler với realtime để gom lượt đọc và tránh hai snapshot chạy song song. Shared-client test xác nhận refresh chờ lượt đồng bộ nếu đang có request. **Native Expo Go, lock/unlock và chuyển mạng thực tế NOT TESTED.** [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) [Expo Go](https://docs.expo.dev/get-started/set-up-your-environment/) [WebSocket React Native](https://reactnative.dev/docs/global-WebSocket) [React Native AppState](https://reactnative.dev/docs/appstate)

## 11. Regression và build

| Kiểm tra | Kết quả |
| --- | --- |
| Maven package và test sửa REST typing | PASS, hai ca cleanup |
| Hồi quy Messaging / Notification và gateway, PostgreSQL cô lập | PASS 59/59, gồm 2 ca typing và restart |
| Flyway V76→V80 với dữ liệu hiện có | PASS, gồm kiểm guard dữ liệu trùng |
| WebSocket benchmark 10/50/100/200, idle, reconnect và ngắt relay | PASS; kết quả mục 5 |
| Outbox backlog riêng | PASS, 8 ca trong lớp benchmark/backlog |
| Shared client Node | PASS 7/7, gồm coalescing/manual refresh, dedup, epoch và safety |
| Chromium đổi tài khoản | PASS cùng tab và qua tab, 2/2 socket cũ đóng |
| Web production build, Docker Web và Nginx | PASS; đã xác nhận endpoint nhúng vào bundle và luồng qua proxy |
| Mobile TypeScript, Expo export Android và iOS | PASS; Metro bỏ cache cũ sau cảnh báo deserialize và hoàn thành export |
| Lint có phạm vi | Web App/shared resources PASS. Dùng ESLint cấu hình Web để kiểm file inbox Mobile thấy hai finding effect đã có. Expo Go runtime NOT TESTED |
| Maven toàn bộ | 254 ca khai báo, 180 PASS, 3 lỗi baseline, 71 skip theo điều kiện/opt-in. Các benchmark và migration trong phạm vi Phase 6 được chạy riêng |

Ba lỗi suite đầy đủ đều tái hiện trên nguồn đầu Phase 6. Settlement nguyên bản bị từ chối ở yêu cầu thứ hai như mục 12. GoalServiceCreationAndProgressTest.contributeUpdatesAmountRemainingAndTriggersMilestoneNotification nhận GoalNotFoundException ở đường lấy goal; fixture mock findByIdAndUserId trong khi service khóa goal qua findOwnedForUpdate. TransactionServiceOwnershipTest.movingExpenseBetweenOwnedAccountsKeepsBalancesConsistent có BudgetAlerts null trong fixture, nên không đến phần assertion số dư. Không phát hiện lỗi hồi quy mới trong suite messaging sau bản vá.

Lệnh tái lập. Dùng database test cô lập và biến môi trường ghi trong các lớp test.

    mvn -B -o -DskipTests package
    mvn -B -o -Dtest=RealtimeGatewayBenchmarkTest#fourRoomsAndMultipleDevicesAtGroupedLoad test
    mvn -B -o -Dtest=RealtimeGatewaySoakTest#holdsRealSocketsForThirtyMinutes test
    node --experimental-transform-types --test tests/realtime/client.test.mjs
    npm run build
    npm run tsc
    npx expo export --platform all

## 12. Lỗi tồn đọng theo mức độ

| Mức | Tình trạng | Bằng chứng hoặc giới hạn |
| --- | --- | --- |
| Critical | Chưa ghi nhận trong phạm vi đã thử | Kết luận theo fixture, audit và regression được liệt kê. |
| High | Đã sửa | Web giữ state inbox cũ khi đổi tài khoản trong tab khác. Chromium kiểm account isolation và đóng socket cũ. |
| High | Điều kiện cấu hình | JWT secret mặc định trong chạy standalone không phù hợp public deployment. Production phải inject secret riêng. |
| Medium | Baseline settlement | Kỳ vọng test không khớp quy tắc giữ chỗ. Race tạo đồng thời vẫn có thể để hai pending dù confirm kiểm lại. |
| Medium | Đã sửa | REST fallback typing giữ bucket nhóm hết hạn. Dọn theo lịch và xóa bucket khi hết người. |
| Medium | Còn theo dõi | Relay không replay, broker không có receipt cho SUBSCRIBE, client dựa safety 120 giây. Chưa giải thích nhân quả các đợt spike cũ. |
| Medium | Đã sửa | Pull-to-refresh Mobile từng có thể đọc song song với realtime inbox. Dùng chung resource và kiểm callback trong shared test. |
| Medium | Còn theo dõi | N+1 ở GET /groups legacy, unread nhóm rất lớn, native, CDN và capacity VPS. |
| Low | Còn theo dõi | Web lint toàn repo có finding đã có. Expo lint wrapper chưa được cấu hình riêng, bundle/typecheck có kết quả riêng. |

### Settlement

Ca gốc tạo hai yêu cầu tuần tự cùng 600.000 VND đối với nghĩa vụ 600.000 VND. Yêu cầu đầu giữ chỗ bằng row PENDING; lần hai trừ tổng pending khỏi nghĩa vụ khả dụng và nhận IllegalStateException tại validateCurrentDebt. Test dừng trước khi chạy hai confirm. Đã chạy lại nguyên bản và giữ kết quả fail khớp baseline.

Một fixture tách biệt xác nhận lần tạo hai bị từ chối và chỉ có một pending. Sau đó chèn một pending legacy chồng lấn riêng trong DB synthetic để thử hai confirm đồng thời qua service. Hai confirm lấy khóa row nhóm trước, khóa row settlement và kiểm nợ còn lại. Kết quả chỉ một CONFIRMED, ví gửi 400.000 VND, ví nhận 1.600.000 VND, ví nguồn của chủ nhóm 200.000 VND và dư nợ bằng 0. Đây là bằng chứng không hạch toán kép trong kịch bản đã kiểm.

Ở bước tạo, kiểm tổng PENDING và insert chưa nằm sau cùng khóa nhóm. Hai request tạo đồng thời có thể cùng thấy số khả dụng trước khi insert, sinh hai yêu cầu chờ hoặc thông báo chồng lấn. Nếu được duyệt sửa settlement, thêm regression tạo tuần tự, tạo đồng thời cùng cặp, xác nhận hai pending legacy và replay cùng ID. Đồng bộ reservation/create với thứ tự khóa của confirm; chốt chính sách hết hạn/hủy reservation và scope các thay đổi dư nợ. Working tree giữ nghiệp vụ và test settlement nguyên bản. [Settlement service](../../backend/src/main/java/com/finance/finance/modules/group/service/GroupSettlementService.java) [Test gốc](../../backend/src/test/java/com/finance/finance/FinAiWriteAcceptance.java)

## 13. Checklist Expo Go

1. Chọn QA có HTTPS/WSS tin cậy hoặc LAN riêng. Cài Expo Go tương thích SDK 58, xác nhận API health từ điện thoại, dùng host điện thoại truy cập được thay vì localhost máy dev. Với Metro LAN, để hai thiết bị cùng Wi-Fi.
2. Trong frontend-app, cấu hình EXPO_PUBLIC_REALTIME_ENABLED=true, EXPO_PUBLIC_API_URL=https://qa.example.test/api/v1 và EXPO_PUBLIC_REALTIME_URL=wss://qa.example.test/ws/realtime nếu cần override. Đặt origin QA trên backend. Chạy npx expo start --lan --clear và quét QR.
3. Dùng Web và điện thoại với hai tài khoản cùng nhóm. Gửi cả hai chiều và kiểm trùng. Thả reaction, sửa/xóa/thu hồi cả tin ngoài head, quan sát typing, badge và đọc thông báo từ thiết bị khác.
4. Tắt Wi-Fi, chuyển 4G/5G với QA công khai, khóa/mở màn hình, đưa app xuống nền rồi mở lại. Gửi khi mất mạng và kiểm history bù. Restart backend QA để kiểm fallback rồi phục hồi.
5. Logout, đổi tài khoản và xác minh room/inbox/badge đúng account. Lặp lại Android và iOS, ghi máy, OS, phiên bản Expo Go, mạng và thời gian.

Mọi bước trên điện thoại **NOT TESTED**. Bundle export và Chromium có phạm vi kiểm chứng riêng.

## 14. Rollout VPS

Bản Phase 6 truyền cờ backend vào Compose và cờ Web vào Docker build stage. Nginx Docker có exact route /ws/realtime với HTTP/1.1, Upgrade/Connection, giữ Origin và timeout 75 giây. Compose config, nginx -t, Docker build và endpoint nhúng vào bundle đã được xác nhận cục bộ. Smoke qua hai container backend và Nginx nhận 101 với Origin hợp lệ; Origin ngoài allowlist và token query đều nhận 403. Một kết nối STOMP qua proxy nhận notification commit; access log không chứa marker query.

| Biến | Cách dùng |
| --- | --- |
| APP_REALTIME_ENABLED | Giữ false lúc migrate/smoke, sau đó true cho gateway canary |
| APP_REALTIME_ALLOWED_ORIGINS | Danh sách origin chính xác phân cách bằng dấu phẩy, gồm origin browser và Android QA thực gửi |
| VITE_REALTIME_ENABLED | true khi build bundle Web canary; thay env container tĩnh không thay JS đã build |
| VITE_REALTIME_URL | Tùy chọn; mặc định dùng origin của VITE_API_URL và /ws/realtime |
| EXPO_PUBLIC_REALTIME_ENABLED | true khi bật trên Expo Go QA, độc lập Web |
| EXPO_PUBLIC_REALTIME_URL | Tùy chọn; lấy origin của EXPO_PUBLIC_API_URL nếu trống. Public dùng wss:// |

**Edge.** Trên Nginx tổng, route /ws/realtime tới Nginx Docker, forward Upgrade, Connection, Host, Origin và X-Forwarded-Proto, dùng HTTP/1.1 và timeout lớn hơn heartbeat. Trên Cloudflare, kiểm TLS Full (strict), cấu hình WebSockets và WAF ở HTTP 101. VPS Nginx ngoài, chứng chỉ và cấu hình Cloudflare chưa được xác nhận trực tiếp. [Nginx WebSocket proxy](https://nginx.org/en/docs/http/websocket.html) [Cloudflare WebSockets](https://developers.cloudflare.com/network/websockets/) [Vite env](https://vite.dev/guide/env-and-mode)

Ví dụ cho Nginx ngoài. Khai báo map trong khối http và location trong server TLS hiện có. Nếu Nginx ngoài nằm trên cùng host, bind cổng publish Nginx Docker vào loopback hoặc chặn truy cập trực tiếp ở firewall.

    map $http_upgrade $finora_ws_connection {
        default upgrade;
        '' close;
    }

    location = /ws/realtime {
        proxy_pass http://127.0.0.1:1116;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header Origin $http_origin;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $finora_ws_connection;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 75s;
        proxy_send_timeout 75s;
        proxy_next_upstream off;
    }

**Backup.** Lưu schema history, image digest, Compose/Nginx, PostgreSQL pg_dump -Fc và xác nhận pg_restore trên database riêng. Đã diễn tập pg_dump -Fc và pg_restore qua DB test khác; giữ 2 tin, 1 thông báo, 1 occurrence và Flyway v80 trong fixture. Lưu volume uploads và Redis AOF nếu quy trình dùng. Backup role toàn cluster nếu restore qua cluster mới. Soát occurrence trùng trước V77, đo lock/index V78 trên bản restore lớn, kiểm headroom đĩa và chạy migration một lần. PostgreSQL/Redis giữ mạng nội bộ, dùng mật khẩu Redis đúng cấu hình production.

**Canary.** /health ở Nginx chỉ probe proxy. Kiểm /actuator/health để xác nhận backend/DB; cấu hình mặc định chỉ expose health/conditions. Nếu cần metrics, expose trên interface quản trị và hạn chế truy cập. Theo dõi HTTP 101/403, latency, active sessions, relay errors, SQL/Hikari, JVM/GC, queue/drop, pg_notification_queue_usage và outbox due/dead. Compose chưa đặt giới hạn CPU/RAM cho stack; chọn dựa trên staging có cùng cấu hình và ulimit. Bật backend trước, Web sau và Expo Go sau khi xác nhận thiết bị.

## 15. Rollback

Đặt VITE_REALTIME_ENABLED=false và dựng lại Web hoặc phục hồi artifact REST-only. Tắt EXPO_PUBLIC_REALTIME_ENABLED và restart Metro QA. Tắt APP_REALTIME_ENABLED nếu gateway/relay không ổn định để mọi client về REST. Giữ các migration đã apply. Nếu phải rollback dữ liệu hoặc schema, dùng snapshot đã diễn tập/PITR, kiểm giao dịch sau backup và chốt cửa sổ bảo trì trước restore. Tránh thay checksum hoặc sửa migration đã áp dụng.

## 16. Điểm đánh giá theo audit ban đầu

Điểm đánh giá thiết kế, không dùng làm SLA.

| Tiêu chí | Trước | Sau | Căn cứ |
| --- | ---: | ---: | --- |
| Correctness | 11/20 | 17/20 | Idempotency, receipt, cursor và cache scope có test; fixture settlement vẫn là baseline cần sửa. |
| Performance | 8/20 | 17/20 | Giảm N+1 chính, 200 socket và soak local; chưa đo VPS, unread sâu còn chi phí. |
| Realtime | 4/15 | 11/15 | Gateway và Web có evidence, có fallback/safety; native chưa xác nhận. |
| Security | 12/20 | 17/20 | ACL, JWT, origin, revoke và account isolation; cần cấu hình kho secret, edge và native. |
| Reliability | 8/15 | 12/15 | Outbox, lease, restart và safety. Tín hiệu thiếu replay, spike cũ chưa có nguyên nhân. |
| Maintainability | 6/10 | 8/10 | Shared transport, regression có fixture và rollout/rollback; còn producer legacy. |
| **Tổng** | **49/100** | **82/100** | |

## 17. Giới hạn và Expo Push

Phase 6 kết thúc ở WebSocket foreground, REST và inbox PostgreSQL. Expo Push, FCM, APNs, push worker và EAS nằm ngoài đợt này. Khi có native build phù hợp, thiết kế token theo thiết bị, thu hồi khi logout, dedup notification ID, retry bền vững, deep link có xác thực và kiểm opt-out/background/terminated trên hai hệ điều hành. Capacity VPS và ổn định CDN cần kịch bản thật riêng.
