# FINORA API quản trị AI Gateway

API được phục vụ bởi Spring tại `/api/v1/admin/ai-gateway`. Frontend gửi JWT theo cơ chế Admin hiện có. Controller dùng `Cache-Control: no-store`. Các thay đổi policy, health check Gemini và phép thử LIVE yêu cầu tài khoản Super Admin đã cấu hình cùng `X-System-Audit-Token`. Lấy token ngắn hạn qua `POST /api/v1/admin/system-audit/unlock` theo quy trình hiện tại.

## Tổng quan

| Hành động | Method và đường dẫn tương đối | Kết quả |
| --- | --- | --- |
| Mở dashboard | `GET /overview` | `gateway`, `serviceHealth`, `keyStatusCounts`, `quotaGroupCount`, `metrics`, `ingestion` |
| Làm mới trạng thái | `GET /health` | Gateway và Redis của PFM, probe Spring cho các dịch vụ, trạng thái đồng bộ lịch sử |
| Chỉ số theo kỳ | `GET /metrics` | `metrics` và `ingestion` |
| Biểu đồ | `GET /metrics/timeseries` | Mảng số liệu có `bucket`, tự chọn bước 1, 5, 60 hoặc 240 phút |
| Phân bổ | `GET /metrics/distribution?dimension=service` | Mảng số liệu có `dimension`. Giá trị hợp lệ gồm `alias`, `group`, `service`, `model` |

Các chỉ số có `logical_requests`, `provider_attempts`, `successes`, `failures`, `admission_rejections`, `success_rate`, `error_rate`, `retries`, `fallbacks`, `http_429`, `http_5xx`, `timeouts`, `input_tokens`, `output_tokens`, độ trễ provider trung bình và P50/P95/P99, `average_queue_ms`, `average_admission_ms`, `average_overhead_ms`, `average_attempt_ms`, `average_logical_elapsed_ms`, `peak_group_concurrency` và throughput. Logical request được đếm theo ID nghiệp vụ đã chạm gateway. Giá trị elapsed nghiệp vụ đo từ lúc mở ngữ cảnh đến hết attempt cuối được ghi. Percentile đọc trực tiếp mẫu theo bộ lọc. Chart chỉ có bucket có dữ liệu.

`window=1h|24h|7d|30d` mặc định `24h`. Cho khoảng tùy chỉnh, truyền `from` và `to` theo ISO 8601 UTC, tối đa 31 ngày. Refresh dashboard mỗi 5–10 giây. Khi `gateway.stale` hoặc `ingestion.stale` bật, hiển thị số liệu gần nhất cùng trạng thái dữ liệu. Chế độ mặc định lọc traffic test. Dùng `includeTests=true` khi cần xem cùng các lượt gọi thật từ công cụ kiểm thử.

## API key

| Hành động | Method và đường dẫn | Body hoặc kết quả |
| --- | --- | --- |
| Liệt kê | `GET /keys` | Mảng `{credential, metrics}` với alias, tên hiển thị, provider, group, model, enabled, weight, trạng thái runtime, in-flight, cooldown và timestamps nếu có |
| Chi tiết | `GET /keys/{alias}` | Một phần tử như danh sách |
| Sửa metadata | `PATCH /keys/{alias}` | `{expectedVersion, metadata: {displayName?, enabled?, weight?}}` |
| Bật hoặc tắt | `PATCH /keys/{alias}/status` | `{expectedVersion, enabled}` |
| Thử một key | `POST /keys/{alias}/health-check` | `{ok, status?, category?, inputTokens?, outputTokens?, latencyMs?, alias?}` |
| Thử theo lô | `POST /keys/health-check` | Tối đa 5 key mỗi lượt. Mỗi mục trả `alias` và `result`, `status` hoặc `errorCode`. Dừng thử các key cùng group sau tín hiệu cạn quota |

Giá trị trạng thái gồm `AVAILABLE`, `DISABLED`, `COOLDOWN`, `INVALID`, `UNAVAILABLE`, `UNKNOWN`. Các thao tác thêm/đổi/xóa secret và chuyển key sang project khác thực hiện bằng cấu hình triển khai. Trang quản trị chỉ gửi metadata. Thử key được tính vào quota. Chờ tối đa theo timeout provider và hạn chế một probe mỗi alias mỗi phút.

## Quota

| Hành động | Method và đường dẫn | Body hoặc kết quả |
| --- | --- | --- |
| Danh sách scope | `GET /quota/groups`, `GET /quota/usage` | Mảng theo cặp `id` và `model` |
| Chi tiết group | `GET /quota/groups/{group}` | Tất cả model của group |
| Chỉnh giới hạn | `PATCH /quota/groups/{group}` | `{expectedVersion, model, limits: {rpm?, tpm?, rpd?, concurrency?}}` |
| Biểu đồ | `GET /quota/timeseries?group=project_a&model=gemini-flash-lite-latest` | Cùng cấu trúc time series |
| Lịch sử chỉnh sửa | `GET /quota/changes?page=0&size=20` | Các phiên bản policy ảnh hưởng quota |

Mỗi scope có `aliases`, `environmentCeilings`, `source`, `providerVerificationSource`, `projectIdentifier`, `providerVerifiedAt` và `metrics` gồm RPM, input TPM, RPD, concurrency. `observedUsage` là bộ đếm cục bộ dùng để cấp chỗ, đã bao gồm các reservation của cửa sổ. `reservedUsage` cho biết phần đang giữ chỗ. `effectiveLimit` đã áp dụng safety margin. Dùng `resetAt` ở RPD để hiển thị lần reset giờ Pacific.

Ví dụ đối tượng RPM trả về với fixture Redis có bộ đếm và chưa đặt giới hạn.

```json
{
  "configuredLimit": null,
  "effectiveLimit": null,
  "observedUsage": 1,
  "reservedUsage": 0,
  "remainingQuota": null,
  "usagePercentage": null,
  "status": "UNCONFIGURED",
  "resetAt": null
}
```

Các trường quota còn lại và tỷ lệ cần hiển thị dấu gạch khi giá trị API là `null`. Mức Admin chọn chỉ có thể giảm so với trần môi trường tương ứng.

## Cảnh báo

| Hành động | Method và đường dẫn | Body hoặc kết quả |
| --- | --- | --- |
| Danh sách | `GET /alerts` | Lọc theo `type`, `status`, `severity`, `from`, `to`, `page` và `size`. Thời gian dùng ISO 8601 UTC |
| Thống kê | `GET /alerts/summary` | Đếm theo mức độ và trạng thái |
| Chi tiết | `GET /alerts/{id}` | Metadata phạm vi, giá trị ngưỡng, lần đầu/lần cuối, số lần quan sát, người xác nhận, thời gian phục hồi |
| Xác nhận | `POST /alerts/{id}/acknowledge` | `{updated}` |
| Xác nhận nhiều | `POST /alerts/acknowledge-batch` | `{ids: [UUID]}` tối đa 100 ID |

`ACKNOWLEDGED` giữ cảnh báo mở trong khi điều kiện còn tồn tại. `RESOLVED` do bộ đánh giá ghi sau khi tín hiệu đã qua thời gian ổn định.

## Lịch sử

| Hành động | Method và đường dẫn | Kết quả |
| --- | --- | --- |
| Danh sách | `GET /history?page=0&size=20&sort=newest` | `{content,totalElements,page,size}`, size tối đa 100 |
| Chi tiết event | `GET /history/{id}` | Metadata của một dòng |
| Các attempt cùng request | `GET /history/requests/{requestId}` | Trang tối đa 100 dòng, mặc định 30 ngày |
| Xuất CSV | `GET /history/export` | Tối đa 5.000 dòng theo filter. Trả 422 nếu cần thu hẹp bộ lọc |

Bộ lọc dùng chung `requestId`, `logicalId`, `alias`, `group`, `service`, `model`, `outcome`, `httpStatus`, `kind`, `testMode`, `eventType`, `window`, `from`, `to`, `includeTests`. Sort gồm `newest`, `oldest`, `slowest`. Metadata chính gồm `event_id`, `request_id`, `logical_id`, `call_id`, `service`, `provider`, `model`, `alias`, `quota_group`, `attempt`, `outcome`, `http_status`, input/output tokens, provider/queue/admission/total ms, `fallback_from`, `transitions`, `test_mode`, `completed_at`.

`PROVIDER_ATTEMPT` là một lượt gửi Gemini. `ADMISSION_REJECTED` bị chặn trước khi gửi. `OCR_GEMINI_FALLBACK` là tên dịch vụ. `fallback_from` mô tả đổi key trong một lượt retry. Lịch sử đổi cấu hình nằm ở `/config/versions`, lịch sử chạy MOCK nằm ở `/load-tests`.

## Cấu hình và load test

| Hành động | Method và đường dẫn | Body hoặc kết quả |
| --- | --- | --- |
| Xem hiện tại | `GET /config` | Desired version, effective version, trạng thái áp dụng và danh mục hot reload, env, read-only |
| Mặc định | `GET /config/defaults` | Policy mặc định |
| Kiểm tra | `POST /config/validate` | Gửi trực tiếp đối tượng policy. Nhận policy đã chuẩn hóa hoặc 422 |
| Lưu | `PATCH /config` | `{expectedVersion, config}`. `config` là policy đầy đủ |
| Đặt lại | `POST /config/reset` | `{expectedVersion}` |
| Phiên bản | `GET /config/versions` | Danh sách phiên bản với `page` và `size` |
| Quay lại | `POST /config/rollback` | `{expectedVersion,targetVersion}`. Bản sao tạo thành phiên bản mới |
| Tạo load test | `POST /load-tests` | `{mode,service,concurrency,requests,durationSeconds,maxRequests,maxTokens}` trả 202 và `{id,status}` |
| Danh sách và chi tiết | `GET /load-tests`, `GET /load-tests/{id}` | Trạng thái, tiến trình, lý do dừng, benchmark theo mode |
| Hủy | `POST /load-tests/{id}/cancel` | Job cập nhật `cancelRequested`. Batch đang chạy có thể hoàn tất |

Ví dụ body chạy 20 request giả lập.

```json
{
  "mode": "MOCK",
  "service": "FINAI",
  "concurrency": 20,
  "requests": 20,
  "durationSeconds": 15,
  "maxRequests": 20,
  "maxTokens": 0
}
```

Dùng HTTP 200 `APPLIED` để hiển thị phiên bản đã áp dụng. HTTP 202 `APPLY_PENDING` nghĩa là cấu hình đã lưu và còn đợi Redis. Frontend poll `GET /config` để đối chiếu desired/effective version. Những dòng do env quản lý chỉ được hiển thị trong màn hình. Thay đổi env cần tái tạo container.

## Lỗi thường gặp

| HTTP | Error code | Xử lý trên giao diện |
| ---: | --- | --- |
| 401 | `UNAUTHORIZED`, `SYSTEM_AUDIT_LOCKED`, `SYSTEM_AUDIT_TOKEN_EXPIRED` | Đăng nhập hoặc xác nhận lại |
| 403 | `GATEWAY_SUPER_ADMIN_REQUIRED` | Ẩn hoặc khóa hành động nhạy cảm |
| 404 | `GATEWAY_KEY_NOT_FOUND`, `GATEWAY_QUOTA_GROUP_NOT_FOUND`, `GATEWAY_EVENT_NOT_FOUND`, `GATEWAY_ALERT_NOT_FOUND` | Tải lại đối tượng hoặc danh sách |
| 409 | `GATEWAY_VERSION_CONFLICT`, `GATEWAY_LOAD_TEST_ACTIVE`, `LIVE_LOAD_TEST_QUOTA_UNVERIFIED` | Tải cấu hình mới hoặc hiển thị điều kiện đang chặn |
| 422 | `INVALID_GATEWAY_CONFIGURATION`, `INVALID_GATEWAY_LOAD_TEST`, `GATEWAY_EXPORT_LIMIT` | Kiểm tra field, trần quota hoặc thu hẹp khoảng thời gian |
| 429 | `GATEWAY_RATE_LIMITED` | Đợi trước khi gửi lại |
| 503 | `AI_GATEWAY_UNAVAILABLE` | Hiển thị dữ liệu đã lưu cùng trạng thái kết nối |
