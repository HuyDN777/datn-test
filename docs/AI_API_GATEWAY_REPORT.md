# FINORA AI API Gateway

Nghiệm thu cục bộ ngày 29/11/2026, múi giờ Asia/Bangkok.

## Kiến trúc và các điểm nghẽn trước triển khai

| Luồng | Provider và model | Cách gọi trước thay đổi |
| --- | --- | --- |
| FinAI Action Agent | Gemini Developer API qua `langchain-google-genai` và `google-genai`. `GEMINI_MODEL` mặc định là `gemini-flash-lite-latest`. | Spring gửi lịch sử và context token đến `/api/v1/agent/chat`. FastAPI chạy orchestration đồng bộ trong thread, khởi tạo model theo lượt chat và dùng một key. Mỗi vòng có tối đa hai lần gọi mặc định, một lần ở tầng SDK cho mỗi attempt. Timeout model 18 s, ngân sách request 60 s và timeout đọc của Spring 70 s theo mặc định. |
| Chat Python legacy | Gemini `gemini-flash-lite-latest` hoặc Ollama `qwen2.5:1.5b` theo cấu hình. | LangGraph gọi model đồng bộ trong handler FastAPI `async`, chặn event loop. Chat legacy đi qua Spring hiện được chuyển sang Action Agent. Đường legacy trực tiếp của Python vẫn tồn tại. |
| OCR | PaddleOCR và bộ quy tắc tại chỗ. Gemini Vision dùng cùng alias mặc định qua REST `generateContent`. | OCR và Gemini chạy trong thread pool. Mỗi lần scan cần Vision gửi một yêu cầu với timeout mặc định 15 s và cùng biến key dùng cho chat trong Compose. OCR có thể ghi nội dung lỗi provider vào log. |
| Khuyến nghị | Bộ quy tắc AI5 chạy thực tế. Helper tăng cường cũ có Gemini `gemini-3.5-flash` và Ollama tùy chọn. | Endpoint khuyến nghị hiện chạy bộ quy tắc. Helper LLM được định tuyến qua gateway nếu được gọi. |
| Phân tích khác | Dự báo Prophet và các mô hình, quy tắc tính toán cục bộ. | Hồ sơ, phát hiện bất thường và dự báo dùng dữ liệu và compute nội bộ. |

Theo routing hiện tại, câu chào và một số intent có thể kết thúc với 0 lượt Gemini. Một lượt có model thường bắt đầu bằng 1 vòng. Các luồng cần tool có thể quay lại model với kết quả tool, tối đa 6 vòng và 8 tool call theo cấu hình mặc định. Hai lần thử mỗi vòng tạo trần lý thuyết 12 provider call trước khi xét deadline. Chat LangGraph legacy có vòng lặp riêng theo graph. Redis 7 đã có trong Compose trước thay đổi, nhưng các đường gọi Gemini chưa dùng Redis để phối hợp quota.

Một key được dùng cho nhiều luồng, mỗi vòng retry chỉ biết lỗi của lượt hiện tại và các container có thể cùng đẩy tải lên cùng quota. Khởi tạo SDK lặp lại gây chi phí kết nối. Legacy Python còn giữ kết nối đọc lịch sử trong khi chờ AI. Luồng Action giữ các DB và backend READ riêng, nên tải toàn hệ thống còn phụ thuộc kích thước pool JDBC, worker Python, thời gian tool và năng lực PaddleOCR.

## Quota và khả năng kiểm chứng

| Provider hoặc model | Phạm vi và số liệu có thể xác minh |
| --- | --- |
| Gemini, `gemini-flash-lite-latest` | Google áp RPM, input TPM và RPD theo project và model. Hai key trong cùng project chia sẻ các giới hạn này. API thật phản hồi trong smoke test, còn project ID, tier và giá trị RPM, TPM, RPD thực tế của credential cục bộ chưa được xác minh. |
| Gemini, `gemini-3.5-flash` | Cùng cơ chế quota theo project và model. Các giá trị của project chưa được xác minh. Helper dùng model này hiện nằm ngoài luồng khuyến nghị đang phục vụ. |
| Gemini, `GEMINI_MODEL` ghi đè khi triển khai | Lấy giới hạn đang áp dụng từ AI Studio cho đúng model và project. Alias và ID khác tên cần ánh xạ nếu Google tính chúng vào chung một quota. Tài liệu rate limit không công bố một ngưỡng concurrent cố định cho nhóm model `generateContent` đang dùng ở đây. |
| Ollama cục bộ | Đây là tùy chọn cho hai luồng Python có sẵn. Năng lực đồng thời và độ dài hàng đợi phụ thuộc cấu hình máy chủ Ollama và bộ nhớ khả dụng. Phiên này dùng Gemini Developer API. |

RPD Gemini reset lúc 00:00 giờ Pacific, gồm chuyển đổi DST. Google hiển thị giới hạn đang áp dụng ở AI Studio và có thể giới hạn theo mức chi tiêu. Tài liệu xác nhận 429 `RESOURCE_EXHAUSTED` và 503 khi provider quá tải. Gateway dùng `Retry-After` dạng giây hoặc ngày HTTP, rồi xét chi tiết `google.rpc.RetryInfo` và dấu hiệu quota trong lỗi khi được cung cấp. Không có hợp đồng header số quota còn lại cho các luồng này trong tài liệu đã đối chiếu. [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) · [Gemini troubleshooting và retry](https://ai.google.dev/gemini-api/docs/troubleshooting) · [Ollama Local FAQ](https://docs.ollama.com/faq)

API Models trả phiên bản, khả năng và giới hạn context của model. Dữ liệu quota thực tế cần project và quyền đọc tương ứng trong AI Studio hoặc những metric Cloud Monitoring mà project cung cấp. Môi trường cục bộ có một `GEMINI_API_KEY` và chưa có quyền đối chiếu quota cấp project. Khi chưa nhập giới hạn, gateway tiếp tục quan sát usage và xử lý tín hiệu provider. [Gemini Models API](https://ai.google.dev/api/models) · [AI Studio Rate Limits](https://aistudio.google.com/rate-limit) · [Cloud Monitoring quota metrics](https://docs.cloud.google.com/monitoring/alerts/using-quota-metrics)

## Điều phối sau triển khai

```text
Trước    Spring → Python Action Agent → SDK Gemini → một key
         Spring → OCR → PaddleOCR hoặc REST Gemini → một key

Sau      Spring → Python Action Agent → adapter LangChain ┐
         Spring → OCR → PaddleOCR hoặc adapter REST       ├→ gateway trong mỗi process → Gemini
         Python legacy và helper LLM → adapter LangChain   ┘              ↕
                                                                 Redis hiện tại
```

- Gateway dùng **Quota-Aware Weighted Least Connections**. Nó loại nhóm hoặc key đang cooldown, nhóm hết RPM, TPM, RPD hoặc đạt concurrency đã cấu hình. Nó chấm điểm theo in-flight, áp lực quota, lượt cấp gần đây và trọng số cấu hình hoặc năng lực suy ra từ các giới hạn đã nhập. Trong nhóm, lựa chọn dựa vào in-flight theo credential, EMA độ trễ và lỗi gần đây. Credential lâu chưa được chọn giải quyết điểm hòa.
- Redis `WATCH/MULTI/EXEC` cấp chỗ, ghi quota và lease trong cùng giao dịch theo quota model. Request và input token dùng các bucket theo giây trong cửa sổ phút có biên bảo thủ. RPD dùng ngày Pacific theo thời gian Redis. Gateway đối soát ước lượng input bằng usage sau lượt gọi và giữ estimate khi provider không cung cấp usage. Output token dùng cho quan sát. TTL bảo vệ lease nếu worker dừng giữa lượt.
- Provider I/O chạy đồng thời bên ngoài giao dịch Redis. Action tiếp tục dùng worker thread và deadline hiện tại. Legacy được chuyển sang handler đồng bộ của FastAPI và nhả transaction đọc lịch sử trước khi đợi model. OCR tiếp tục dùng thread pool. Hàng đợi admission có 32 chỗ mỗi process và chờ tối đa 1,5 s mặc định, chỉ dùng khi mọi tuyến thích hợp chưa có chỗ.
- 429 làm nguội toàn bộ project/model. Một lượt retry gặp 429 chỉ có thể chờ chính credential đó phục hồi hoặc chuyển sang project độc lập đã cấu hình và được phép phục vụ. Dấu hiệu hết ngày giữ cooldown qua lần reset Pacific. Dấu hiệu billing hoặc spend cap dừng retry của lượt gọi. 404 làm nguội model trong nhóm. Key lỗi xác thực có cooldown riêng. 500, 502, 503, 504, timeout và lỗi kết nối có backoff, jitter và circuit breaker. Sau ba lỗi liên tiếp, key chỉ nhận một probe đang chạy khi mở lại.
- Các attempt giữ model, generation config, tool declaration và nguyên chuỗi message. Gateway retry từng lần gọi model đã đệm đầy đủ và tắt streaming ở adapter. Vòng lặp đọc tool, phát proposal và xác nhận ghi của Spring nằm ngoài retry. Phương án dùng project dự phòng chỉ áp dụng cho project độc lập được phép phục vụ workload. [Điều khoản Google APIs](https://developers.google.com/terms)

## Cấu hình nhiều credential

Giữ `GEMINI_API_KEY` cho môi trường một key. Khi thiết lập pool, dùng secret configuration ngoài Git. Quota group đại diện cho project đã xác minh. Hai credential cùng project dùng chung một group. Giữ tên group và namespace ổn định khi đổi key để bộ đếm tiếp tục theo project. Dùng alias credential mới khi thay key đã bị cooldown.

```dotenv
GEMINI_KEY_POOL='{"project_a":{"primary":"<secret-a>","secondary":"<secret-b>"}}'
GEMINI_QUOTAS='{}'
GEMINI_QUOTA_MODEL_ALIASES='{}'
AI_GATEWAY_REDIS_NAMESPACE=finora:gemini:v1
AI_GATEWAY_QUEUE_SIZE=32
AI_GATEWAY_QUEUE_SECONDS=1.5
```

`GEMINI_QUOTAS` có cấu trúc `{group: {model: {rpm, tpm, rpd, concurrency, weight}}}`. Các trường quota và concurrency nhận số nguyên dương đo được hoặc xác nhận từ cấu hình vận hành. Có thể bỏ từng trường khi chưa có giá trị. `weight` là hệ số phân phối tùy chọn. `GEMINI_QUOTA_MODEL_ALIASES` ánh xạ ID gửi provider thành ID bộ đếm chung đã kiểm tra. Giữ cùng pool, quota, alias, namespace và Redis trên mọi worker và container có chung quota. Với legacy key, tên group là `legacy`.

## Quan sát và giới hạn vận hành

Uvicorn ghi `gemini_attempt` và `gemini_admission_rejected` dưới dạng JSON. Dùng `credential`, `group` và `quota_model` để phân nhóm. Dùng `outcome`, `upstream_status`, `attempt` và `fallback` để đếm thành công, lỗi, 429, tỷ lệ retry và fallback. Tính mean, P50, P95, P99 từ `latency_ms` và `queue_ms`. Các trường in-flight trước và sau attempt, cooldown, RPM, TPM ước lượng, RPD và giới hạn cấu hình hỗ trợ đối chiếu tải. Log chứa metadata vận hành. Prompt, ảnh, tool results, token ngữ cảnh, response body và secret không được ghi bởi gateway.

Các bộ đếm phản ánh traffic đi qua gateway. Traffic bên ngoài, bucket thật của Google, cache của provider, token ảnh và cách xử lý các lỗi trước khi sinh output có thể làm usage khác AI Studio. OCR dùng reserve ảnh điều chỉnh được qua `GEMINI_VISION_IMAGE_TOKEN_ESTIMATE`. Khi Redis đã cấu hình mà mất kết nối, lượt mới bị chặn để giữ quota. Lease cũ có thể giữ chỗ tới TTL nếu Redis gián đoạn trong lúc trả kết quả. Local memory chỉ thích hợp cho một process. Redis AOF đang có trong Compose, nhưng dữ liệu có thể mất khi thay volume hoặc khôi phục từ bản sao cũ.

Kiểm thử HTTP tải nhắm vào Python qua ASGI, với model giả lập. Các kết quả này chưa phản ánh đường mạng tới Google, Java/JDBC, nhiều replica trên VPS hay throughput PaddleOCR. Alias động có thể thay phiên bản sau ngày kiểm thử. Các project thực tế, tier, giới hạn đang áp dụng và quyền dùng dự phòng cần được đối chiếu khi cấu hình môi trường thật.

## Kiểm thử và benchmark cục bộ

Bộ gateway kiểm tra single key, khóa đồng hạng, quota chung, quota và trọng số khác nhau, RPM/TPM/RPD, đối soát input token, retry hữu hạn, 429/RPD/cooldown, 400/403/404/5xx, timeout, mạng, circuit recovery và Redis tạm mất kết nối. Ca Redis 7 dùng hai client và 50 request cùng lúc, chỉ cấp đúng 17 chỗ với RPM bằng 17. Các ca 5, 10, 20 và 50 chat HTTP xác nhận chạy song song và trả đúng lịch sử từng request. Ca Vision và chat dùng chung giới hạn cùng lúc. Ca Action nhiều tool chèn 429 giữa hai vòng, đối chiếu message và tool results giữa hai attempt, đọc mỗi nguồn một lần và trả đúng một proposal.

Docker Linux chạy **115 test PFM đạt, 14 bỏ qua** và **73 test OCR đạt**. Các ca bỏ qua yêu cầu fixture DB, một HTTP legacy đang chạy hoặc bật riêng live Gemini. Hai ca Prophet lỗi trên Windows tái hiện trên snapshot gốc và chạy đạt trong Docker Linux. Hai smoke test riêng gửi một lượt mỗi luồng tới Gemini thật với credential hiện có. Văn bản nhận được phản hồi và usage metadata. Gemini Vision nhận đúng hóa đơn tổng hợp và tổng 35.000 VND. Hai tệp Compose qua kiểm tra cấu hình và hai image PFM, OCR build thành công cục bộ. VPS chưa được triển khai trong phiên này.

Benchmark chạy `benchmark_ai_gateway.py` trên Windows với cùng Python venv, Redis 7 trong Docker, mock provider cố định 35 ms, bốn burst ở mỗi mức và tám lượt xử lý đồng thời cho mỗi project giả lập. Mã trước là snapshot Git `515fc45`. Cột A giữ năng lực một project và cấp hai key cho cùng quota. Cột A+B thêm một project giả lập có cùng năng lực. Mỗi ô gồm **thành công/giây · trung bình/P50/P95/P99 tính theo ms**. Mọi lượt HTTP trả 200 ở cả ba cấu hình, với 344 request mỗi cấu hình.

| Chat đồng thời | Trước | Gateway A | Gateway A+B |
| ---: | ---: | ---: | ---: |
| 1 | 15.05 · 66.29/64.53/69.29/69.29 | 18.74 · 53.28/47.87/67.41/67.41 | 16.26 · 61.41/53.95/77.77/77.77 |
| 5 | 56.21 · 83.01/81.65/95.50/96.86 | 65.44 · 68.22/68.88/77.74/78.04 | 65.87 · 68.90/69.16/76.43/79.12 |
| 10 | 15.04 · 230.99/122.75/775.71/835.89 | 54.83 · 94.18/81.46/170.08/197.95 | 105.31 · 79.06/79.66/92.55/95.20 |
| 20 | 22.89 · 502.97/660.64/853.37/878.85 | 62.39 · 162.22/172.12/302.06/328.70 | 91.72 · 116.87/102.72/208.63/223.26 |
| 50 | 54.19 · 436.13/395.47/877.09/973.52 | 90.80 · 306.49/307.33/496.70/558.38 | 126.39 · 247.34/244.96/397.26/430.97 |

| Chat đồng thời | Provider 429 trước | Provider 429 sau A / A+B | Queue trung bình/P95 A (ms) | Queue trung bình/P95 A+B (ms) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 0/4 | 0/4 · 0/4 | 0/0 | 0/0 |
| 5 | 0/20 | 0/20 · 0/20 | 0/0 | 0/0 |
| 10 | 6/46 (13.04%) | 0/40 · 0/40 | 20.70/110 | 0/0 |
| 20 | 48/128 (37.50%) | 0/80 · 0/80 | 83.94/234 | 23.46/125 |
| 50 | 48/248 (19.35%) | 0/200 · 0/200 | 82.99/328 | 17.62/156 |

Mã trước chưa đo queue admission. Với 50 chat, một key nhận 248 attempt ở mã trước. A chia 200 attempt thành 100/100. A+B chia 49/51 cho hai key của A và 100 cho B. CPU process ở mức 50 chat lần lượt là 6281,25 ms, 890,62 ms và 812,50 ms. RSS cao nhất trong các mẫu cuối burst lần lượt là 261,78 MiB, 248,46 MiB và 250,24 MiB. CPU và RSS là số đo của process Python, với Redis chạy riêng.

Tái lập bằng bản mã trước đã giải nén và một Redis thử nghiệm riêng. Cài `psutil` trong venv nếu cần số đo RSS.

```bash
cd pfm-ai-service
python benchmark_ai_gateway.py --source /path/to/baseline/pfm-ai-service
python benchmark_ai_gateway.py --redis-port 6379 --shared-project
python benchmark_ai_gateway.py --redis-port 6379
FINORA_GATEWAY_TEST_REDIS_PORT=6379 python -m pytest -q -rs
```

## Docker trên VPS

1. Dùng project name và tệp env đang áp dụng trên VPS. Lưu tag riêng cho image PFM và OCR hiện chạy trước khi build. Giữ bản cấu hình trước triển khai ở nơi lưu secret của VPS.
2. Xác minh credential theo project trong AI Studio. Đặt pool và quota theo phần cấu hình. Bản Compose production truyền mật khẩu Redis hiện có. Giữ Redis trong mạng nội bộ và giữ volume AOF. Chạy `config --quiet` để xác minh cấu hình mà không in biến môi trường.

```bash
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml build pfm-ai-service
docker compose -f docker-compose.prod.yml up -d --no-deps pfm-ai-service
docker compose -f docker-compose.prod.yml logs --since=10m pfm-ai-service
```

3. Compose cục bộ build OCR ở target `pooled`, dùng BuildKit và Compose hỗ trợ `additional_contexts`. Tệp production trong repo hiện chỉ build PFM. Nếu VPS đã triển khai OCR riêng, áp dụng target `pooled` cho container đó, giữ URL và cơ chế triển khai đang dùng. Đặt `AI_GATEWAY_ENABLED=1` và truyền cùng pool, quota, alias, namespace, Redis host/port/password như PFM cho các model có chung quota. [Docker Compose Build Specification](https://docs.docker.com/reference/compose-file/build/#additional_contexts)

```bash
docker buildx build --load --target pooled \
  --build-context finora_ai=./pfm-ai-service \
  -t finora-ocr:gateway ./ai/ocr-service
```

4. Smoke qua luồng Spring với dữ liệu tổng hợp, kiểm tra một chat thường, một lượt cần tool và một ảnh hóa đơn thử nếu môi trường có OCR. Đối chiếu `gemini_attempt`, `gemini_admission_rejected` và AI Studio. SDK và REST dùng cùng quota nếu Redis, project và quota model khớp.

## Rollback

Tái tạo riêng container PFM và OCR có thay đổi bằng image tag đã lưu trước build và cấu hình trước rollout. Với Compose có thể dùng tệp override chỉ định image rollback cùng `up -d --no-deps --no-build`. Giữ `GEMINI_API_KEY` tương thích với bản cũ. PostgreSQL và Redis volume tiếp tục dùng dữ liệu hiện có. Trong thời gian bản cũ gửi Gemini trực tiếp, Redis gateway thiếu các lượt đó. Đối chiếu dashboard provider trước lần kích hoạt lại trong cùng ngày quota.

## File thay đổi

- `pfm-ai-service/ai_gateway.py`, `gemini_models.py`, `action_agent.py`, `agent.py`, `main.py`, `recommender.py` và `requirements.txt`.
- `ai/ocr-service/app/gemini_vision.py` và `ai/ocr-service/Dockerfile`.
- `docker-compose.yml`, `docker-compose.prod.yml`, `.env.example` và `pfm-ai-service/.dockerignore`.
- `pfm-ai-service/test_ai_gateway.py`, `pfm-ai-service/benchmark_ai_gateway.py` và `docs/AI_API_GATEWAY_REPORT.md`.
