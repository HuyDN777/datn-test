# Finora ? Phase 4 WebSocket Realtime Gateway

## T?m t?t

Gateway cung c?p m?t WebSocket STOMP t?i `/ws/realtime` v? m?t subscription `/user/queue/realtime` tr?n m?i k?t n?i. Spring Boot 4.1.1 resolve Spring Framework 7.0.9 v?i starter WebSocket, Spring Messaging v? Tomcat. Ph??ng ?n d?ng Simple Broker ?? tr?nh duy?t v? React Native c? th? g?i JWT trong frame CONNECT, gi? m?t k?t n?i cho chat, inbox, badge, typing v? presence. PostgreSQL v?n l?u chat, receipt, h?p th? v? outbox. C?c REST API c?a Phase 1?3 ti?p t?c x? l? nghi?p v? v? ??ng b? d? li?u.

Gateway b?t theo c?u h?nh `APP_REALTIME_ENABLED=true`. Tr?nh duy?t c?n exact origin trong `APP_REALTIME_ALLOWED_ORIGINS`, v? d? `https://finora.example.com`. Kh?ng c? origin m?c ??nh cho realtime. V?i origin web m?i, th?m c?ng origin v?o CORS hi?n h?nh th?ng qua `app.security.allowed-origins`. Client native b? tr?ng Origin ?i qua c?ng b??c x?c th?c JWT. [Spring Boot WebSockets](https://docs.spring.io/spring-boot/reference/messaging/websockets.html) [Spring token authentication](https://docs.spring.io/spring-framework/reference/web/websocket/stomp/authentication-token-based.html)

## R? ngu?n v? ranh gi?i transaction

?? ??i chi?u c?c b?o c?o Phase 1?3 v?i SecurityConfig, JwtAuthenticationFilter, JwtTokenProvider, AuthService/TokenService, GroupService, GroupMessageService, repository receipt, NotificationService/Repository, c?c tr?nh ghi inbox JDBC, NotificationConsumer, AdminBroadcastService, Docker Compose v? nginx trong repo. T?i ch?nh nh?m, quy?n xem attachment v? c?c cursor REST thu?c ph?m vi ki?m so?t hi?n h?u.

| Ngu?n | C?ng transaction | B?t s? ki?n |
|---|---|---|
| G?i chat c? Idempotency-Key, s?a, thu h?i, x?a | Message, attachment/metadata v? receipt c?a ng??i g?i nh? lu?ng hi?n h?u | Trigger message INSERT/UPDATE/DELETE theo thay ??i th?t. Replay ??c row c? n?n kh?ng c? INSERT. |
| Reaction th?m, ??i ho?c b? | Row reaction | Trigger tra group qua message. |
| Mark read | Native INSERT receipt c? ON CONFLICT | Statement trigger tr?n rows ?? insert, g?p theo group trong transaction. Receipt c?a ch?nh t?c gi? kh?ng ph?t read event. |
| ??i member, role/quy?n ri?ng t?, r?i/x?a th?nh vi?n, archive/x?a nh?m, t?n/?nh nh?m | Group/member rows | Trigger theo membership v? group. Event revoke g?i ??ng user b? thu h?i. |
| Auth, nh?m, goal, budget, debt, schedule, OCR, ph?n h?i v? c?c producer JPA | Inbox row t?y boundary nghi?p v? Phase 3 | Trigger tr?n core.notifications. |
| NotificationInbox ghi tr?c ti?p ho?c batch, GroupExpenseDelivery, scheduled slot | Inbox row v? ti?n tr?nh outbox c?ng commit trong consumer | Trigger transition table ch? ??c row th?c s? insert. Enqueue, DEAD v? replay conflict kh?ng t?o notification event. |
| AdminBroadcastService | Batch insert inbox v? campaign progress | C?ng INSERT trigger, dispatch theo chunk 100 v? lane inbox ri?ng. |
| Mark one, mark all, clear read, x?a ??n, refresh tu?n | Row changes JDBC ho?c JPA | Statement transition table l?c thay ??i ? c?c c?t li?n quan. Bulk REST c? c? SET LOCAL trong c?ng transaction, k? c? khi m?t row thay ??i. |
| Typing/presence | State b? nh? c?a phi?n, quy?n ??c t? truy v?n ng?n | TTL v? tr?ng th?i k?t n?i, kh?ng c? b?t to?n PostgreSQL khi g? ho?c heartbeat. |
| Logout | Thu h?i refresh token theo AuthService | Spring event AFTER_COMMIT ??nh d?u c?c socket ?ang m?. Watchdog ??ng socket ngo?i transaction. |

```mermaid
sequenceDiagram
    participant R as REST ho?c worker
    participant P as PostgreSQL
    participant L as LISTEN relay
    participant D as Executor gateway
    participant W as WebSocket
    R->>P: Ghi domain ho?c inbox
    P->>P: Trigger ??t commit signal t? row thay ??i
    R->>P: COMMIT
    P-->>L: NOTIFY v?i ID t?i thi?u
    L-->>D: Submit l? c? gi?i h?n
    D->>P: ??c current membership v? tr?ng th?i t?i kho?n
    D-->>W: Invalidation theo socket ?? x?c th?c
```

Migration m?i V80 d?ng NOTIFY transactional ?? bao ph? c? Hibernate v? c?u SQL ghi h?ng lo?t m? kh?ng thay thu?t to?n nghi?p v?. PostgreSQL chuy?n NOTIFY sau commit. LISTEN gi? m?t connection autocommit, reconnect khi l?i. M?i truy v?n quy?n t?ch kh?i transaction nghi?p v?. Socket write ch?y sau khi truy v?n quy?n tr? k?t n?i. Socket l?i ho?c h?ng ??i ??y ch? ?nh h??ng transport. NOTIFY l? best-effort khi relay ?ang k?t n?i, PostgreSQL c? th? g?p payload gi?ng nhau trong c?ng transaction.

K?nh NOTIFY thu?c trust boundary PostgreSQL. C?c role k?t n?i c?ng database c? th? LISTEN theo quy?n h? th?ng PostgreSQL, v? v?y k?nh ch? g?i ID v? d?a tr?n vi?c database Finora gi?i h?n role/k?t n?i cho d?ch v? tin c?y. Payload kh?ng ch?a JWT, t?i ch?nh hay n?i dung chat.

Gi?i h?n b?o v? queue PostgreSQL b? t?n hi?u m?i khi `pg_notification_queue_usage()` ??t 1%. M?c n?y ?? l?i kho?ng ??m l?n. T?nh hu?ng to?n database l?p ??y queue gi?a l?c trigger ki?m tra v? COMMIT v?n l? r?i ro PostgreSQL. Theo d?i m?c s? d?ng queue v? d?ng relay l?i n?u n? gi? k?t n?i trong transaction d?i. Relay Finora s? d?ng autocommit. [PostgreSQL 15 NOTIFY](https://www.postgresql.org/docs/15/sql-notify.html)

## V?ng ??i, x?c th?c v? routing

1. HTTP GET ch?nh x?c `/ws/realtime` cho ph?p upgrade. Handshake t? ch?i query string v? origin ngo?i allowlist. SockJS kh?ng ???c ??ng k?.
2. Client g?i STOMP 1.2 CONNECT v?i `Authorization: Bearer <access token>`. Gateway d?ng JWT signature/issuer v? subject nh? REST, ki?m tra expiry, ACTIVE, locked-until, maintenance t?i CONNECT v? session_version. Principal ch?a UUID x?c th?c. Gateway x?a auth header kh?i frame tr??c khi ?i ti?p v? d?ng l?i STOMP chung.
3. Server gi?i h?n 420 socket m?i instance, 8 socket m?i user v? m?t subscription m?i socket. Frame STOMP t?i ?a 8 KiB. Gi?i h?n m?i c?a s? 10 gi?y l? 90 WebSocket frame v? 45 STOMP frame tr?n m?i socket. Ch? cho SUBSCRIBE ??ch c? nh?n ch?nh x?c. Ch? ch?p nh?n SEND t?i `/app/chat/typing`, JSON ??ng hai field `groupId` v? `typing`.
4. CONNECT c? t?i ?a 5 gi?y. Heartbeat STOMP 10 gi?y hai chi?u, stale timeout 45 gi?y. Watchdog m?i gi?y ki?m tra expiry, session_version v? tr?ng th?i account theo batch. Logout k? th?a vi?c thu h?i refresh token c?a lu?ng REST, sau commit ??nh d?u c?c socket ?ang m? ?? ng?ng routing v? ??ng ch?ng. Access JWT c?n h?n v?n theo hi?u l?c hi?n t?i c?a REST. Vi?c ??i session_version v? hi?u h?a token c?.
5. L?c ph?t, m?t truy v?n batch l?y tr?ng th?i user v? membership c?a c?c user ?ang ???c c?n nh?c. User event ch? g?i v?o ID socket ?? x?c th?c c?a ch?nh ch?. Group event ch? g?i cho user c?n membership, nh?m ch?a x?a. Nh?m archive ti?p t?c nh?n invalidation ??c theo REST. S? ki?n typing v? presence ch? d?ng group ACTIVE.
6. Khi group v?a b? revoke, query sau commit lo?i ng??i ?? m?t quy?n. Revocation signal g?i ri?ng ng??i b? x?a v? ki?m tra tr??ng h?p ?? ???c th?m l?i tr??c khi ph?t. Frame ?? ???c x?p h?ng sau snapshot quy?n tr??c khi thu h?i c? th? t?i mu?n. Payload b?n v?ng ch? mang ID v? invalidation. Vi?c ??c message, attachment v? d? li?u t?i ch?nh v?n qua REST ki?m tra quy?n hi?n t?i.

Lifecycle transport d?n socket khi close ho?c th?t b?i. Boot gi? `applicationTaskExecutor` cho c?c t?c v? `@Async` nh? g?i email. C?u h?nh realtime ??ng k? executor STOMP t??ng minh sau configurer m?c ??nh c?a Boot 4.1.1. Test x?c nh?n hai bean channel kh?c executor ?ng d?ng v? c? ??ng queue/pool ?? ??t. STOMP inbound broker d?ng 1 thread v? queue 256, outbound 4?8 threads v? queue 256. M?i lane chat/inbox c? 2 threads v? queue 64 task. Typing validation c? 1 thread, queue 64. Send buffer 32 KiB, send timeout 5 gi?y, g?m timeout ghi native Tomcat. Kh?ng b?t ch? ?? buffer ??t th? t? theo session c?a broker. Processor b?o t?i v? drop c? l? do h?u h?n, kh?ng d?ng user/group ID l?m metric label. [Spring WebSocket performance](https://docs.spring.io/spring-framework/reference/web/websocket/stomp/configuration-performance.html) [Spring Boot task execution](https://docs.spring.io/spring-boot/4.1/reference/features/task-execution-and-scheduling.html)

## Contract v? t?ch h?p chat/inbox

```json
{
  "eventId": "02d12c3d-9314-4ea6-bf15-d17d0a04225c",
  "eventType": "message.created",
  "schemaVersion": 1,
  "occurredAt": "2026-11-30T00:00:00Z",
  "scope": "GROUP",
  "groupId": "4b2bb522-ad4a-4a78-b44c-e022e0143259",
  "resourceId": "d991ce95-cc5d-4dd9-93af-5a8166ae7b4b",
  "payload": {}
}
```

D?ng `PublicChangeEvent` v1. `occurredAt` ? gateway l? th?i ?i?m relay nh?n signal ho?c t?o signal t?m th?i. `eventId` l? UUID ri?ng c?a event, c?ng UUID g?i nhi?u thi?t b? trong m?t l?n dispatch. Signal kh?ng ch?a content, title/body inbox, signed URL, JWT ho?c gi? tr? t?i ch?nh. Scope USER ch? ?i v?o h?ng ??i socket c?a ch? account. `groupId` v? `resourceId` ch? c? khi ph? h?p.

- Chat c? `message.created`, `message.updated`, `message.deleted`, `message.recalled`, `reaction.updated`, `chat.read.updated` v? `chat.summary.updated`. Summary ???c t?o t? c?ng k?t qu? authorization khi s? ki?n thay ??i chat ho?c quy?n ?nh h??ng danh s?ch ph?ng. Client refresh l?y d? li?u th?t qua REST.
- Inbox c? `notification.created`, `notification.read.updated`, `notification.deleted`, `notification.bulk.updated` v? `badge.updated`. Badge l? invalidation, g?p m?t l?n m?i t?i kho?n trong l?. Burst tr?n 32 thay ??i d?n v?o c?ng m?t owner trong c?u INSERT ho?c l? relay ph?t m?t `notification.bulk.updated` ?? client ??c l?i inbox qua REST. C?c row inbox v?n commit ??y ??. Gateway kh?ng t?nh unread ri?ng cho t?ng thi?t b?. REST gi? cursor/read semantics Phase 2.
- Membership c? `group.membership.updated` v? `group.access.revoked`.
- Ephemeral c? `typing.started`, `typing.stopped`, `presence.updated`. Payload typing ch? c? actor l?y t? principal. Presence c? actor v? connected flag. Typing throttle 750 ms, TTL 6 gi?y, renew kh?ng l?p frame start, gi? tr?ng th?i khi m?t tab d?ng nh?ng tab kh?c v?n g?. Stop khi TTL h?t ho?c socket cu?i cho actor/ph?ng ??ng. REST typing c? d?ng nh? tr??c. Presence ch? b?o thay ??i k?t n?i c?a nh?m ?ang ho?t ??ng, d?a tr?n s? socket c?n h?p l?. Ph?t b? t?i ?a 512 c?p actor/ph?ng m?i v?ng watchdog ?? ch?n burst. Presence kh?ng ghi last-seen v? kh?ng c? endpoint li?t k? online to?n h? th?ng.

## Single-instance, reconnect v? recovery

Compose c? m?t backend v? Redis cho c?c ???ng t?ch h?p hi?n t?i. Phase 4 ???c tri?n khai v? ?o theo topology m?t backend. N?u ch?y nhi?u backend c?ng DB, PostgreSQL c? th? chuy?n signal t?i t?ng listener. Gi?i h?n phi?n/typing/presence hi?n l? b? nh? ri?ng. Ch?a c? ch?nh s?ch distributed session/logout/presence ho?c test failover Redis, n?n multi-instance ??y ?? realtime n?m ngo?i ph?m vi ?? ch?ng minh.

Client gi? m?t socket d?ng chung v? m?t ti?n tr?nh reconnect v?i backoff nh?n ??i, jitter v? tr?n 30 gi?y. N?u phi?n h?t h?n, refresh qua REST r?i CONNECT l?i. Web v? Mobile gi? polling hi?n t?i. Sau reconnect lu?n refresh chat summary, badge, inbox n?u ?ang m? v? l?ch s? ph?ng hi?n t?i. D?ng cursor history Phase 2 ?? t?i t? head cho ??n anchor ?? bi?t theo s? trang gi?i h?n. Reload trang ho?c ph?m vi ?? cache khi c? invalidation c? ngo?i head. N?u m?t k?t n?i l?u ho?c thi?u anchor, h?y cache room hi?n t?i v? t?i l?i c?c ph?m vi ?ang hi?n th? b?ng REST. Return 404/403 ho?c `group.access.revoked` lo?i ph?ng kh?i cache. Dedupe theo eventId trong LRU nh?, debounce invalidation v? coi refresh l? idempotent. UUID v? bigserial kh?ng ph?i v? tr? replay. Frame c? th? t?i l?ch th? t?. History gi? th? t? theo REST.

## Diff Nginx ?? xu?t

?p d?ng khi tri?n khai qua k?nh v?n h?nh. Trong repo, upstream `backend_api` tr? t?i `backend:8080`, Nginx hi?n l?ng nghe c?ng 80 v? ch?n /api/internal/. B? sung exact location trong c?ng server, kh?ng c?n public port m?i. WSS ???c terminate ? edge ?ang ph?c v? HTTPS ho?c t?i Nginx c? TLS. Khi TLS ???c terminate b?n ngo?i, chu?n h?a forwarded headers ? proxy tin c?y v? ch? ti?p nh?n scheme HTTPS t? edge ?? x?c th?c. Origin allowlist l?y t? c?u h?nh ?ng d?ng.

```diff
--- a/nginx/nginx.conf
+++ b/nginx/nginx.conf
@@ -8,6 +8,11 @@
 }
 
 http {
+    map $http_upgrade $finora_connection_upgrade {
+        default upgrade;
+        '' close;
+    }
+
     include /etc/nginx/mime.types;
     default_type application/octet-stream;
 
@@ -96,6 +101,23 @@
             proxy_next_upstream off;
         }
 
+        location = /ws/realtime {
+            if ($args != "") { return 403; }
+            proxy_pass http://backend_api;
+            proxy_http_version 1.1;
+            proxy_set_header Upgrade $http_upgrade;
+            proxy_set_header Connection $finora_connection_upgrade;
+            proxy_set_header Host $host;
+            proxy_set_header X-Forwarded-For $remote_addr;
+            proxy_set_header X-Forwarded-Proto $scheme;
+            proxy_read_timeout 65s;
+            proxy_send_timeout 15s;
+            proxy_cache off;
+            proxy_buffering off;
+            proxy_next_upstream off;
+            access_log off;
+        }
+
         location /api/ {
             proxy_pass http://backend_api/api/;
             proxy_http_version 1.1;
```

Diff ?? qua `git apply --ignore-space-change --check` tr?n working copy CRLF v? ki?m tra c? ph?p tr?n image Nginx c?c b? v?i upstream thay b?ng ??a ch? loopback test. Ki?m tra staging b?ng `nginx -t`, m? WSS nh?n HTTP 101, CONNECT, SUBSCRIBE, heartbeat qua edge. Ki?m tra l?i 403 cho Origin l?, token trong query v? internal route. N?u d?ng Cloudflare, x?c nh?n WebSockets ???c b?t, TLS ??n origin ph? h?p v? STOMP heartbeat kh?ng b? idle timeout. Cloudflare c? th? ng?t socket khi edge thay phi?n b?n. Kh?ng c? x?c nh?n c?u h?nh Cloudflare c?a domain th?c trong m?i tr??ng test. [Nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html) [Cloudflare WebSockets](https://developers.cloudflare.com/network/websockets/)

## Observability v? security review

Micrometer theo d?i socket m?, socket x?c th?c, t? ch?i theo m?, s? frame inbound/outbound, th?i gian lane, queue depth, drop, send limit, typing/presence state, l?i relay v? PostgreSQL queue utilization. Reconnect kh?ng ???c ph?n bi?t t? k?t n?i m?i ch? theo IP, device tracking thu?c t?ch h?p client. STOMP handler tr?nh ghi raw auth header, l?i tr? v? chung. Origin ???c ki?m tra ? HTTP. JWT ???c x?c th?c ? STOMP CONNECT. REST v?n ki?m tra membership trong transaction hi?n h?u v? x? l? c?c quy?n tr?n signed URL. Ghi log SQL c?a m?i tr??ng production c?n gi? ch?nh s?ch mask c?c parameter.

## K?t qu? ki?m th? v? benchmark

### Ki?m th?

Maven package ho?n t?t v?i **57 test m?c ti?u pass**. Trong ?? c? 43 l??t h?i quy Phase 1?3 v? attachment, 11 ca PostgreSQL/WebSocket Phase 4, 2 unit test quota/origin v? 1 ca restart. Pool email/Async v? hai pool STOMP ???c x?c minh theo bean runtime. Nginx diff qua ki?m tra c? ph?p.

Ca ch?n ?o?n ri?ng `twoDifferentSettlementRequestsCannotPayTheSameDebtTwice` v?n g?p `IllegalStateException` khi t?o y?u c?u th? hai ? `FinAiWriteAcceptance.java:351`. K?t qu? tr?ng v?i baseline trong b?o c?o Phase 3 v? n?m ngo?i 57 test m?c ti?u k? tr?n.

C?c ca WebSocket th?c ch?y b?ng JDK HttpClient, TCP loopback v? STOMP frame t? g?i/??c. Ki?m tra CONNECT h?p l? v? c?c tr??ng h?p token sai, h?t h?n, account kh?a, Origin sai, token query, tr?i quy?n subscription, gi? m?o actor v? SEND v?o broker. Test t?o/s?a/thu h?i/x?a/reaction/read receipt ch?y qua REST th?t. C? test rollback, idempotent replay, quy?n nh?m khi logout/r?i nh?m, barrier c?nh tranh gi?a remove v? truy v?n dispatch, V79 outbox enqueue/replay, broadcast batch, notification mark-all tr?n h?n 1.000 rows, m?t client d?ng ??c khi c? burst, multi-device v? typing TTL/disconnect. B?i restart ??ng context Tomcat/backend th? nh?t, ghi inbox khi gateway offline, m? context m?i v? ??ng b? REST r?i nh?n s? ki?n sau ??.

Trong l??t h?i quy sau khi ??ng h? runner thay ??i, timestamp JVM c?a event ?i tr??c transaction timestamp PostgreSQL kho?ng 65?67 ms. C?ch t?nh c? khi?n event t?c th?i ch? ?? ?i?u ki?n claim sau kho?ng l?ch ??. S?a t?i thi?u trong enqueue ?? timestamp s?n s?ng b?ng timestamp transaction PostgreSQL cho event t?c th?i. Slot job t??ng lai v?n d?ng l?ch nghi?p v?. Test outbox ki?m tra `next_attempt_at=created_at` tr??c claim, r?i x?c minh replay v?n idempotent.

Fixture ch? n?m trong c?c database PostgreSQL 15.19 c?c b?. Docker Compose, Nginx ?ang ch?y v? d? li?u production kh?ng d?ng cho benchmark.

### Benchmark tr??c khi b? sung gom burst theo owner

Harness m? WebSocket th?t v? gi? 10, 50, 100, 200 k?t n?i ??ng th?i, g?m b?n nh?m v? hai thi?t b? c?a m?t user. M?i k?ch c? ghi 16 message t?ng h?p, sau ?? m?t l? notification cho m?t nh?m. Th?i ?i?m b?t ??u ?o delivery l?y ? transaction callback afterCommit tr?n JVM test. Th?i ?i?m k?t th?c ghi ? listener WebSocket c?a client. CPU v? heap l? m?u c?a JVM ch?y chung server/client, g?m c?ng vi?c n?n. Thread count v? queue l? m?u cu?i workload, ch?a ph?i ??nh. C?c ph?p th? ng?n h?n kh?ng x?c nh?n h?nh vi memory d?i h?n. Setup g?m HTTP upgrade v? STOMP CONNECTED. H?ng ??u ti?n g?m kh?i t?o l?nh c?a ti?n tr?nh ?o.

| Socket | Setup p50 / p95 / p99 ms | Chat commit ? frame p50 / p95 / p99 ms | Inbox commit ? frame p50 / p95 / p99 ms | Frame chat / gi?y |
|---:|---:|---:|---:|---:|
| 10 | 4.127,66 / 4.129,68 / 4.129,68 | 10,99 / 44,63 / 45,04 | 8,14 / 8,52 / 8,52 | 83,60 |
| 50 | 39,83 / 66,67 / 77,99 | 13,73 / 26,65 / 27,00 | 22,06 / 27,33 / 27,33 | 349,59 |
| 100 | 41,85 / 57,94 / 60,56 | 7,62 / 19,60 / 21,49 | 2.738,90 / 2.739,47 / 2.739,51 | 950,83 |
| 200 | 41,23 / 65,70 / 79,38 | 17,27 / 26,85 / 28,14 | 26,10 / 27,43 / 27,49 | 1.382,95 |

| Socket | Chat frames | CPU t?ch l?y trong delivery ms | Heap cu?i MiB | Threads | Queue cu?i | Drop trong delivery | Frame sang nh?m ngo?i quan s?t ???c |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 40 | 1.000 | 228,7 | 82 | 0 | 0 | 0 |
| 50 | 200 | 1.984 | 144,6 | 113 | 0 | 0 | 0 |
| 100 | 400 | 2.375 | 254,6 | 112 | 0 | 0 | 0 |
| 200 | 800 | 1.500 | 153,4 | 116 | 0 | 0 | 0 |

M?t message d?ng m?t query batch ki?m tra group v? phi?n ?? ?i?u ki?n. Chat summary d?ng l?i k?t qu?. L? notification d?ng m?t query batch phi?n cho t?i ?a 100 signal v? g?p badge theo owner. S? query n?y ch? ??m ???ng routing. Auth CONNECT v? watchdog c? query ri?ng. Benchmark x?c nh?n s? socket ?n ??nh cu?i m?i l??t v? registry v? 0 sau khi ??ng.

M?c ti?u p95 chat d??i 500 ms ? 100 socket ??t trong m?u. M?c ti?u notification p95 d??i 1 gi?y ch?a ??t ?n ??nh trong l??t ch?nh. T?i 100 socket, notification c?ng m?t l? c? delay kho?ng 2,74 gi?y. Log cho th?y truy v?n routing b?t ??u trong c?ng gi?y v?i insert, sau ?? c?c frame ??n g?n nhau v? kh?ng c? drop. Ch?a t?ch ???c ch?nh x?c th?i gian ch? sau l?c b?t ??u query, broker/outbound v? client. Kh?ng ?? c?n c? g?n to?n b? delay cho m?t th?nh ph?n.

L??t l?p gi?m log SQL ?? t?ch ?nh h??ng ghi log v? b?t GC trace. ? 100 socket, p95 chat l? 26,29 ms v? p95 notification l? 22,94 ms. M?t l? chat ? 10 v? 200 socket c? tail p95 l?n l??t 995,16 ms v? 1.366,06 ms. Kh?ng ghi nh?n drop hay frame tr?i quy?n trong l??t l?p. Kh?ng th?y GC pause d?i t??ng ?ng trong trace l??t l?p. Hai ph?p ?o cho th?y jitter theo l? c? th? x?y ra. Ch?a ?? m?u ?? x?c nh?n SLO tail g?y ra b?i th?nh ph?n n?o ho?c ?p d?ng cho t?i d?i h?n.

| Socket | Setup p95 ms | Chat p95 ms | Inbox ? frame p95 ms | Frame chat / gi?y |
|---:|---:|---:|---:|---:|
| 10 | 1.260,28 | 995,16 | 11,69 | 27,91 |
| 50 | 80,54 | 14,74 | 20,44 | 511,67 |
| 100 | 54,39 | 26,29 | 22,94 | 783,05 |
| 200 | 91,01 | 1.366,06 | 7,79 | 442,09 |

### Worker th?t, typing v? reconnect tr??c khi b? sung gom burst theo owner

10 event kho?n chi nh?m, 9 ng??i nh?n m?i event v? m?t client ?o frame notification. G?i claim v? consumer Phase 3 ngay sau commit ?? ?o chi ph? x? l? ri?ng. p50/p95/p99 t? business commit ??n inbox commit l? 15,26 / 83,49 / 83,49 ms. T? business commit ??n frame l? 25,14 / 93,22 / 93,22 ms. S? ?o g?m chi ph? claim t?c th?i v? kh?ng g?m ch? v?ng poll m?c ??nh.

M?t burst 20 frame typing t?o m?t frame start. Frame ??u ti?n ??n sau 59,82 ms v? c? stop sau TTL. Ch?n client reconnect ??ng th?i ??t p50/p95/p99 setup 15,02 / 15,31 / 15,31 ms. Ca client ch?m d?ng y?u c?u ??c frame ? JDK v? g?i 1.500 notification v?o h?p th? c?a n?. Tr??c khi gom l?, m?t l??t test ch?m timeout 5 gi?y ? k?t n?i chat kh?c. B?n s?a gom burst theo owner ngay t?i SQL trigger v? c? th?m gi?i h?n theo l? relay. Ca n?y ch?a m? ph?ng TCP b? ngh?n l?u ho?c nhi?u client ch?m c?ng l?c.

### Sau khi gom burst theo owner

Ca 1.500 notification v?o client ng?ng ??c pass l?i sau thay ??i. M?i owner nh?n t?n hi?u bulk v? badge. Chat ? nh?m kh?c v?n qua. L??t t?i sau s?a c? p95 chat 88,13 / 13,76 / 2.702,21 / 27,99 ms t??ng ?ng 10 / 50 / 100 / 200 socket. p95 notification t??ng ?ng l? 24,21 / 15,54 / 23,57 / 24,74 ms. C? 0 drop trong delivery v? 0 frame tr?i quy?n ???c quan s?t. L??t n?y l?i c? tail chat ? 100 socket, v? v?y ng??ng 500 ms ch?a ???c ch?ng minh ?n ??nh.

L??t ?o c?ng b?n gom burst cho outbox 10 event v? 9 recipients ??t p50/p95/p99 business commit ??n inbox 14,42 / 55,36 / 55,36 ms. T? business commit ??n frame l? 24,11 / 59,53 / 59,53 ms. Burst typing 20 frame t?o m?t start sau 28,11 ms. Ch?n reconnect ??ng th?i c? setup p95 17,08 ms.

### B?n b?n giao v?i executor t?ch bi?t

Hai b?i benchmark opt-in ho?n t?t. D??i ??y l? s? c?a b?n ?? x?c minh c? pool executor v? ??ng h? outbox. C?c t?i ??u nh?n ?? frame chat ???c k? v?ng, gi? ?? k?t n?i v? c? 0 frame tr?i quy?n quan s?t ???c. B? ??m drop trong pha delivery v? queue cu?i ??u b?ng 0. D? li?u d??i ??y c?ng ph??ng ph?p ?o loopback v? callback afterCommit c?a c?c l??t tr?n.

| Socket | Setup p50 / p95 / p99 ms | Chat commit ? frame p50 / p95 / p99 ms | Inbox commit ? frame p50 / p95 / p99 ms | Frame chat / gi?y | Heap MiB / threads cu?i |
|---:|---:|---:|---:|---:|---:|
| 10 | 2.073,71 / 2.075,81 / 2.075,81 | 11,48 / 24,36 / 24,53 | 8,43 / 8,75 / 8,75 | 87,91 | 189,6 / 89 |
| 50 | 40,33 / 57,79 / 70,80 | 10,92 / 16,89 / 17,31 | 11,65 / 12,96 / 12,96 | 460,22 | 245,6 / 119 |
| 100 | 39,11 / 51,92 / 54,67 | 10,66 / 23,92 / 24,42 | 21,76 / 22,77 / 22,90 | 908,71 | 163,6 / 120 |
| 200 | 34,24 / 48,27 / 53,23 | 14,16 / 24,05 / 25,64 | 22,77 / 23,76 / 23,88 | 1.638,82 | 162,7 / 126 |

CPU JVM t?ch l?y trong delivery t??ng ?ng 594, 656, 1.703 v? 1.906 ms. ? 100 socket, p95 t? relay nh?n signal ??n client l? 19,23 ms cho chat v? 6,16 ms cho inbox. L??t b?n giao kh?ng t?i hi?n c?c ??t tr? theo l? ?? th?y tr??c ??, n?n ph?p ?o theo ch?ng ch?a k?t lu?n ???c nguy?n nh?n c?a c?c ??t tr? c?. C?c ng??ng p95 ??t trong l??t b?n giao. C?n th?i gian ?o d?i h?n ?? x?c nh?n tail latency ?n ??nh.

Outbox th?t v?i 10 event v? 9 recipients c? p50/p95/p99 commit ? inbox 15,07 / 58,26 / 58,26 ms, commit ? frame 25,23 / 62,33 / 62,33 ms. Burst typing 20 frame t?o m?t start sau 18,82 ms. Ch?n client reconnect ??ng th?i c? setup p95 14,42 ms.

C? th? t?i l?p b?ng `FINORA_PHASE4_PG_PORT`, `FINORA_PHASE4_PG_DATABASE` v? `FINORA_PHASE4_BENCH=true`, r?i ch?y `RealtimeGatewayBenchmarkTest#fourRoomsAndMultipleDevicesAtGroupedLoad` ho?c `#typingBurstReconnectAndOutboxTiming`. Test restart d?ng m?t DB ri?ng qua `FINORA_PHASE4_RESTART_DB`. C?c s? li?u ch? m? t? m?i tr??ng loopback ?? ?o.

## Thay ??i v? rollback

- Dependency WebSocket theo BOM hi?n h?nh. Module `modules/realtime` cung c?p gateway config, JWT/destination interceptor, registry, watchdog, Postgres relay, quy?n dispatch, worker lanes, DTO v? typing/presence.
- `JwtTokenProvider` d?ng c?ng parser cho REST/STOMP. `SecurityConfig` m? ??ng GET upgrade. `AuthService` v? model logout signal gi? REST contract v? th?ng b?o socket sau commit.
- `PublicChangeEvent` th?m t?n wire. `NotificationOutbox` l?y th?i ?i?m s?n s?ng c?a event t?c th?i t? c?ng ??ng h? PostgreSQL m? claim d?ng. Slot scheduler gi? timestamp ?? ??nh. `NotificationService` ??nh d?u bulk trong transaction. V80 th?m trigger signal cho chat/membership/inbox. ?? ??i chi?u checksum c?a V77?V79 v?i b?n ch?p ??u l??t v? x?c nh?n c? ba t?p gi? nguy?n.
- Test unit registry/origin, test PostgreSQL + client WebSocket JDK, harness benchmark t?y ch?n. B?n ?ng d?ng v? c?c file config Nginx ?ang d?ng v?n qu?n l? theo quy tr?nh rollout hi?n t?i.

Rollback gateway b?ng `APP_REALTIME_ENABLED=false` v? b? route Nginx ?? xu?t. REST v? outbox ti?p t?c ch?y v?i V80 additive. Trigger v?n ?i qua guard v? PostgreSQL kh?ng l?u history giao t?n hi?u khi kh?ng c? listener. N?u c?n g? trigger do t?i ho?c v?n ?? DB, t?o migration k? ti?p ?? drop trigger/function sau ki?m tra. Kh?ng s?a migration ?? ?p d?ng. Vi?c kh?i ph?c d? li?u client d?ng REST.

## Phase 5

Web v? Mobile n?n d?ng singleton connection manager theo session, d?n k?t n?i khi logout ho?c background theo ?ng d?ng, refresh token qua REST v? th?c hi?n reconnect/resync theo contract tr?n. B?t ??u v?i chat summary, ph?ng ?ang m? v? badge. Gi? polling cho ???ng fallback cho t?i khi quan s?t ???c ?? ?n ??nh tr?n thi?t b? th?c.
