# FINORA Backend quản trị AI Gateway

Ngày kiểm thử 29/11/2026, múi giờ Asia/Bangkok.

## Audit và phạm vi

Spring có JWT, role `ADMIN`, tài khoản khởi tạo từ `SUPER_ADMIN_USER` và `SUPER_ADMIN_EMAIL`, audit append-only và cơ chế unlock ngắn hạn. Bảng `ops.service_request_metrics` theo dõi nghiệp vụ FinAI và OCR, gồm tổng provider call ở một số luồng. Bảng này không biểu diễn alias, project, từng retry, sự kiện admission hoặc phiên bản policy. Khối quản trị mới tái sử dụng role, unlock, audit và health cache hiện có.

Gateway trước thay đổi lấy credential qua `GEMINI_KEY_POOL` hoặc `GEMINI_API_KEY`, lấy trần từ `GEMINI_QUOTAS`, dùng chung Redis theo quota model, giữ lease trong giao dịch WATCH/MULTI/EXEC và xử lý cooldown/retry trên gateway. OCR chỉ đi vào Gemini sau audit gate của kết quả PaddleOCR. Nội bộ Spring gọi FastAPI bằng `X-FinAI-Service-Secret`. Nginx chặn prefix nội bộ `/api/internal/` và proxy Admin REST tới Spring.

Trước thay đổi, mỗi provider attempt có metadata trong log tiến trình. Sau thay đổi, PFM và OCR gửi mẫu metadata qua hàng đợi giới hạn tới Redis Stream. Spring thu theo lô, lưu PostgreSQL và cung cấp Admin REST. FastAPI cung cấp một control plane nội bộ cho snapshot, policy, probe và mock load. Redis vẫn là nơi quyết định admission, quota, lease và cooldown. Kiến trúc dùng các service hiện có.

## Kết quả theo trang

| Trang | Backend |
| --- | --- |
| Tổng quan | Health cache, pool/group, in-flight, queue, thống kê theo cửa sổ và bộ lọc, phân bổ, time series, token, retry/fallback, percentile và throughput |
| API key | Alias, tên hiển thị, trạng thái runtime, last used, last health check, thống kê, sửa tên/trọng số, bật/tắt, probe giới hạn theo alias và lô |
| Quota | Project/model, limit cấu hình và hiệu lực, usage và reservation, reset Pacific, safety margin, lịch sử và biểu đồ. Trần chưa xác minh xuất hiện dưới dạng null hoặc trạng thái chưa cấu hình |
| Cảnh báo | Khởi tạo từ snapshot và mẫu lỗi gần nhất, dedup theo fingerprint, cooldown cập nhật, ổn định trước khi resolve, ACK đơn/lô và audit |
| Lịch sử | Metadata đã lọc, phân trang, bộ lọc, chi tiết, nhóm theo request ID và CSV tối đa 5.000 dòng |
| Cấu hình | Validate, version check, policy mặc định, hot reload liên worker, trạng thái áp dụng, lịch sử, reset và rollback |
| Load test | Job MOCK và LIVE, lưu trạng thái/benchmark, giới hạn tài nguyên và hủy. LIVE khóa mặc định |

Hợp đồng endpoint, DTO, ví dụ phản hồi, mã lỗi và mapping tích hợp sáu trang nằm trong [Tài liệu API quản trị](AI_GATEWAY_MANAGEMENT_API.md). Backend hiện dùng Spring MVC và không có Springdoc cho API này.

## Database

Flyway V75 tạo sáu bảng dưới `ops`. Histories sử dụng các index thời gian, request, logical ID, alias và scope. Migration giữ bảng nghiệp vụ và dữ liệu cũ.

| Bảng | Vai trò |
| --- | --- |
| `ai_gateway_state` | Cursor Redis Stream và lần nhập dữ liệu gần nhất |
| `ai_gateway_events` | Provider attempt và admission rejection đã lọc, khóa chính là stream ID |
| `ai_gateway_config_versions` | Mỗi policy hợp lệ cùng phiên bản, actor và loại thay đổi |
| `ai_gateway_alerts` | Vòng đời cảnh báo, một fingerprint mở tại một thời điểm |
| `ai_gateway_load_tests` | Job, tiến trình, chế độ và kết quả. Unique index chặn nhiều job đang hoạt động |
| `ai_gateway_rate_limits` | Nhịp tối thiểu theo admin cho thao tác tốn tài nguyên |

Mặc định giữ 35 ngày history, 60 ngày cảnh báo đã resolve và 30 ngày load test đã kết thúc. Cleanup chạy theo lô tối đa 10.000 dòng mỗi bảng một lần. PostgreSQL advisory lock chọn một worker thu thập và một worker cleanup mỗi lần chạy. Cursor và insert history trong cùng transaction. Cấu hình phiên bản, thay đổi policy và ACK tận dụng audit hệ thống. PostgreSQL nhận batch ngoài đường xử lý provider.

## Redis và runtime

| Key | Dữ liệu và thời hạn |
| --- | --- |
| `<namespace>:<quota-model>` | State hiện tại của gateway, TTL 48 giờ. Bổ sung số token giữ chỗ, thời điểm dùng, outcome và lần probe gần nhất |
| `<namespace>:ops:policy` | Policy version đang có hiệu lực. Có thể khôi phục từ phiên bản mới nhất trong PostgreSQL |
| `<namespace>:ops:events` | Stream giữ gần 20.000 event, TTL 48 giờ. Mỗi process có hàng đợi 512 mẫu và ghi tối đa 64 mỗi batch |
| `<namespace>:ops:queue` | Sorted set các lease đang xếp hàng, TTL 60 giây |
| `<namespace>:ops:probe:<alias>` | Giới hạn probe cho từng alias đã cấu hình, TTL 60 giây |
| `<namespace>:ops:live-probe` | Nhịp giữa các probe LIVE, TTL 2 giây |

Gateway WATCH cả state và version policy khi cấp chỗ, nên các lượt admission sau khi policy áp dụng dùng cùng cấu hình. Lượt đang xử lý giữ lease trước đó và kết thúc bình thường. PostgreSQL version dùng optimistic check kết hợp transaction lock. Spring trả trạng thái chờ nếu chưa xác nhận Redis, rồi đồng bộ lại qua poll. Reset và rollback tạo version mới. Policy runtime không xóa bộ đếm quota.

Quota Gemini gắn project/model. Mỗi job có dữ liệu mẫu riêng. MOCK chạy gateway in-memory và transport giả, không đụng Redis quota thật. LIVE chỉ thử Gemini văn bản, yêu cầu trần RPM/TPM/RPD, Project ID với thời điểm được người vận hành xác minh và cờ bật riêng. Mỗi job LIVE bị giới hạn concurrency 1, tối đa 5 request và budget nội bộ. Health check Gemini vẫn qua quota gateway.

## Bảo mật và giới hạn

- Spring dùng `ROLE_ADMIN` cho màn hình. Xác nhận nhạy cảm đối chiếu tài khoản Super Admin đã cấu hình và token unlock gắn UUID. FastAPI dùng service secret hiện có. Nginx giữ chặn đường nội bộ.
- Secret và membership project thuộc cấu hình triển khai. Metadata hot reload gồm tên, enabled, trọng số, trần nội bộ, margin và ngưỡng/retention. Người vận hành nhập trần theo số đã kiểm tra trong AI Studio. PostgreSQL, Redis Streams và API lưu alias và metadata. Giới hạn ngày và token dùng bộ đếm cục bộ.
- Hàng đợi telemetry có giới hạn và có thể bỏ mẫu khi Redis gián đoạn hoặc tải vượt bộ đệm. Sự kiện đã vào PostgreSQL vẫn truy vấn được. Mốc `ingestion.stale` cho biết lần nhập gần nhất. Dữ liệu từ trước khi cài module không được import từ log cũ. Hệ thống chưa tích hợp API quota của Google Cloud và chưa dự báo thời điểm cạn quota.
- Theo mặc định, các key hiện có của hệ thống vẫn do môi trường cung cấp. Phạm vi deployment riêng của OCR production phải dùng cùng namespace Redis, policy/telemetry code và cấu hình project với PFM. Bản Compose production trong repo chỉ định nghĩa PFM, OCR tách riêng khi hạ tầng đang dùng cách đó.
- Thuật toán, thông số circuit/backoff, thông số timeout/retry/queue thuộc code hoặc env. Secret CRUD REST, đăng ký key tự động, chuyển group qua Admin và dashboard frontend nằm ngoài phần đã triển khai. Việc xác minh LIVE trên quota thật còn chờ bằng chứng project và limits. Thời điểm tạo key do môi trường quản lý có thể là null.

## Kiểm thử phát triển

- Flyway áp V75 thành công trên bản sao schema V74 từ PostgreSQL phát triển. Một database PostgreSQL 15 rỗng cũng chạy đủ V1–V75 với default schema `core` như ứng dụng.
- **46 test Java đạt**. Bộ test kiểm tra phân quyền Admin/Super Admin, unlock, validation, CSV, history và PostgreSQL, config version, tạo/ACK/resolve cảnh báo, cursor nhập dữ liệu, retention và vòng đời load test. Ca tích hợp gọi FastAPI thật với service secret kiểm thử, đọc snapshot Redis và nhập một attempt tổng hợp vào PostgreSQL. Regression bao gồm FinAI client, temporal context, tool registry/execution, Action Agent và audit.
- Docker Linux chạy **130 test PFM đạt, 14 bỏ qua và 73 test OCR đạt**. Test Redis gồm 5, 10, 20, 50 và 100 tác vụ đồng thời, phân loại FinAI/OCR, cập nhật policy trong lúc giữ lease, giữ hạn mức dùng chung và Redis phục hồi. FinAI HTTP, tool calling và đề xuất không lặp qua fallback cũng được chạy. Các ca bỏ qua cần fixture, endpoint legacy hoặc quyền opt-in Gemini thật.
- Hai tệp Compose qua kiểm tra cấu hình và build PFM/OCR ở project kiểm thử. Lần kiểm thử này dùng key giả, PostgreSQL/Redis riêng và không áp dụng V75 vào DB đang phục vụ. Kết quả smoke 5 key từ lần triển khai data plane trước được ghi trong [báo cáo gateway](AI_API_GATEWAY_REPORT.md).

### Benchmark MOCK qua Spring, FastAPI và PostgreSQL

Các số dưới đây đo năm job, mỗi job gửi một burst. Mock chạy trong tiến trình FastAPI kiểm thử ở localhost Windows, có hai alias và giới hạn 12 slot với thời gian provider giả lập khoảng 12 ms. Thời gian API và throughput gồm chi phí điều phối job, HTTP và ghi tiến trình. Đây là phép đo MOCK, chưa đo CPU/RAM riêng hoặc hiệu năng Gemini thật.

| Đồng thời | Thành công | Yêu cầu/giây | Mean ms | P50 ms | P95 ms | P99 ms | Queue mean/P95 ms | Phân bổ mock_1/mock_2 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | 5/5 | 40.31 | 42.40 | 47 | 51 | 51 | 0 / 0 | 3/2 |
| 10 | 10/10 | 89.74 | 41.60 | 44 | 50 | 50 | 0 / 0 | 5/5 |
| 20 | 20/20 | 109.26 | 69.60 | 63 | 84 | 117 | 3.10 / 0 | 10/10 |
| 50 | 50/50 | 177.99 | 125.18 | 129 | 202 | 217 | 3.76 / 0 | 26/24 |
| 100 | 100/100 | 176.00 | 261.84 | 242 | 478 | 491 | 0.47 / 0 | 50/50 |

Tất cả năm job có tỷ lệ thành công 100%, tỷ lệ thất bại và 429 đều bằng 0%.

Tái lập test PostgreSQL với port của PostgreSQL thử nghiệm, user `finora_test` và hai DB dành riêng `finora_gateway_v74_test`, `finora_gateway_v75_fresh_test`. Seed schema V74 vào DB thứ nhất và bỏ bảng Flyway cũ để lớp test tạo baseline 74. Trỏ `FINORA_GATEWAY_TEST_PYTHON_URL` vào FastAPI cô lập dùng service secret và key giả trong fixture. Tạo một attempt tổng hợp có request ID `spring-adapter-fixture` trong cùng namespace Redis của fixture. Đặt `FINORA_GATEWAY_TEST_REDIS_PORT` để chạy ca Python dùng Redis thật.

## Triển khai và quay lại

1. Sao lưu PostgreSQL và giữ tag của các image Spring, PFM, OCR đang chạy. Dùng bản sao staging và Flyway default schema `core` để xác nhận V75 trước khi tái tạo dịch vụ.
2. Giữ `FINAI_SERVICE_SECRET` đồng nhất giữa Spring và PFM. Gắn `SYSTEM_AUDIT_VIEW_PASSWORD` theo quy trình unlock hiện tại. Giữ đúng tài khoản bootstrap `SUPER_ADMIN_USER` và `SUPER_ADMIN_EMAIL`.
3. Giữ `GEMINI_KEY_POOL`, `GEMINI_QUOTAS` và Redis namespace nhất quán giữa PFM và OCR. Để `AI_GATEWAY_LIVE_TEST_VERIFIED=0` trong lúc chưa xác minh quota. Khi đã xác minh, đặt `AI_GATEWAY_QUOTA_PROJECTS` theo cấu trúc `{group: {projectIdentifier, providerVerifiedAt}}`, với thời điểm ISO 8601 có timezone. Dữ liệu này là xác nhận của người vận hành.
4. Trong staging kiểm tra Compose với `docker compose -f docker-compose.prod.yml config --quiet`. Build Spring/PFM bằng `docker compose -f docker-compose.prod.yml build backend pfm-ai-service`. Với OCR build target `pooled` theo [hướng dẫn gateway](AI_API_GATEWAY_REPORT.md) và giữ network/volume OCR hiện có.
5. Khởi động backend theo quy trình triển khai để Flyway áp V75. Kiểm tra `/overview`, `/history`, config version và một job MOCK qua API Admin. Smoke FinAI và OCR theo quota đã duyệt.

Rollback policy qua `POST /config/rollback`. Rollback image bằng các tag đã giữ cho Spring, PFM và OCR, đồng thời giữ PostgreSQL và Redis volume. Bảng V75 có thể để nguyên vì migration chỉ thêm schema quản trị. Sau khi quay về image gateway cũ, xem lại desired/effective version trước khi bật lại module.

## Thay đổi trong repo

- `backend/src/main/java/com/finance/finance/modules/admin/gateway/` gồm Admin REST, client nội bộ, lịch sử, policy, monitor, cảnh báo và load test.
- `backend/src/main/java/com/finance/finance/modules/admin/config/AdminMutationAuditConfig.java` ghi nhận lỗi mutation từ controller mới.
- `backend/src/main/resources/db/migration/V75__ai_gateway_management.sql` và hai lớp test trong `backend/src/test/java/com/finance/finance/modules/admin/gateway/`.
- `pfm-ai-service/ai_gateway.py`, `gateway_ops.py`, `gateway_admin.py`, `main.py` và `test_gateway_admin.py`.
- `ai/ocr-service/app/main.py`, `app/gemini_vision.py` và `Dockerfile` kết nối fallback vào ngữ cảnh telemetry dùng chung.
- `docker-compose.yml`, `docker-compose.prod.yml`, `.env.example` và hai tài liệu trong `docs/`.
