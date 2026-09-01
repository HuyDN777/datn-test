# Finora

Finora là hệ thống quản lý tài chính cá nhân và tài chính nhóm trên Web và Mobile, tích hợp trợ lý FinAI và quét hóa đơn bằng OCR.

## Mục lục

- [Phạm vi chức năng](#phạm-vi-chức-năng)
- [Kiến trúc](#kiến-trúc)
- [FinAI, phân tích tài chính và OCR](#finai-phân-tích-tài-chính-và-ocr)
- [Nhóm API và realtime](#nhóm-api-và-realtime)
- [Dữ liệu, bảo mật và tác vụ nền](#dữ-liệu-bảo-mật-và-tác-vụ-nền)
- [Chạy hệ thống trên máy local](#chạy-hệ-thống-trên-máy-local)
- [Chạy ứng dụng Mobile](#chạy-ứng-dụng-mobile)
- [Phát triển và dữ liệu demo](#phát-triển-và-dữ-liệu-demo)
- [Triển khai production](#triển-khai-production)
- [Kiểm thử](#kiểm-thử)
- [Xử lý sự cố](#xử-lý-sự-cố)
- [Tài liệu tham khảo](#tài-liệu-tham-khảo)

## Phạm vi chức năng

### Tài chính cá nhân

| Phân hệ | Luồng nghiệp vụ |
| --- | --- |
| Tài khoản và bảo mật | Đăng ký, đăng nhập, Google OAuth, xác thực email, khôi phục mật khẩu, xác thực hai bước, quản lý phiên và cấu hình hồ sơ. |
| Tổng quan và ví | Theo dõi số dư, tài sản, thu chi và giao dịch gần đây. Tạo ví tiền mặt, tài khoản ngân hàng hoặc ví điện tử và điều chỉnh số dư khi cần đối soát. |
| Giao dịch và danh mục | Ghi nhận thu, chi và chuyển tiền giữa các ví. Quản lý danh mục, đính kèm chứng từ và lọc lịch sử theo kỳ. |
| Ngân sách và tiết kiệm | Đặt hạn mức theo kỳ và danh mục, theo dõi chi tiêu so với hạn mức, tạo mục tiêu tiết kiệm và nạp hoặc rút từ mục tiêu. |
| Công nợ và lịch tài chính | Theo dõi khoản đi vay hoặc cho vay, ghi tiền gốc và lãi, tất toán, nhắc hạn và thiết lập giao dịch định kỳ. |
| Báo cáo và phân tích | Xem báo cáo thu chi theo kỳ, phân tích theo danh mục, xuất báo cáo PDF hoặc Excel từ giao diện hỗ trợ và xem dự báo. |

### Tài chính nhóm và gia đình

| Phân hệ | Luồng nghiệp vụ |
| --- | --- |
| Thành viên | Tạo nhóm, mời và quản lý thành viên theo vai trò chủ nhóm, quản trị viên nhóm và thành viên. |
| Chi phí chung | Ghi khoản chi, chọn người trả và người tham gia, chia theo cách phù hợp, theo dõi công nợ ròng và xác nhận các khoản thanh toán. |
| Quỹ nhóm | Ghi nhận tiền góp và chi từ quỹ, tạo kỳ đóng góp, theo dõi nghĩa vụ của từng thành viên, gửi nhắc góp, xác nhận khoản góp và xử lý hoàn ứng. |
| Ví trẻ em | Phụ huynh quản lý ví, tiền tiêu vặt, việc nhà và phần thưởng. Trẻ theo dõi số dư, xem nhiệm vụ và gửi yêu cầu xin tiền. Phụ huynh xét duyệt yêu cầu theo quyền trong nhóm. |
| Trao đổi trong nhóm | Nhắn tin, gửi tệp đính kèm, phản ứng, chỉnh sửa hoặc thu hồi tin, đánh dấu đã đọc. Tin nhắn và thông báo có thể cập nhật qua WebSocket khi bật realtime. |

### Giao diện và quyền truy cập

- **Web** có giao diện người dùng, trang giới thiệu và cổng quản trị tại `/admin`. Các màn hình nghiệp vụ gồm tổng quan, ví, giao dịch, ngân sách, mục tiêu, sổ nợ, lịch nhắc, báo cáo, nhóm, quét hóa đơn và FinAI.
- **Mobile** phục vụ các luồng tài chính cá nhân, tài chính nhóm và ví trẻ em trên Android và iOS. Người dùng có thể chụp hoặc chọn ảnh hóa đơn, theo dõi thông báo và sử dụng FinAI từ ứng dụng.
- **Quản trị** gồm quản lý người dùng và quyền truy cập, danh mục hệ thống, phản hồi, gửi thông báo hệ thống, xem nhật ký kiểm toán, tình trạng dịch vụ, dữ liệu vận hành FinAI, OCR và AI Gateway.
- **Thông báo** tập trung lời mời nhóm, sự kiện tài chính, nhắc lịch, tổng hợp định kỳ và thông báo hệ thống. Worker phía backend xử lý hàng đợi và chống tạo sự kiện trùng lặp.

## Kiến trúc

Web và Mobile gửi yêu cầu đến Spring Boot qua Nginx. Nginx phục vụ giao diện Web và chuyển tiếp API dưới `/api/v1`. Backend xử lý xác thực, phân quyền và nghiệp vụ, lưu dữ liệu trên PostgreSQL, sử dụng Redis và gọi các dịch vụ AI qua mạng nội bộ Docker.

```mermaid
flowchart LR
    Web["Trình duyệt Web"] --> Nginx["Nginx"]
    Mobile["Ứng dụng Expo"] --> Nginx
    Nginx -->|Giao diện Web| Frontend["React + Vite"]
    Nginx -->|REST API và WebSocket| Backend["Spring Boot"]
    Backend --> Postgres["PostgreSQL"]
    Backend --> Redis["Redis"]
    Backend --> FinAI["FastAPI · FinAI và phân tích"]
    Backend --> OCR["FastAPI · OCR hóa đơn"]
    FinAI --> Postgres
    FinAI -->|Hạn mức dùng chung| Redis
    OCR -->|Hạn mức dùng chung| Redis
    FinAI --> Gemini["Google Gemini"]
    OCR -->|Dự phòng nếu được cấu hình| Gemini
```

| Thư mục | Thành phần |
| --- | --- |
| [backend/](./backend/) | Java 21, Spring Boot, Spring Security và Flyway |
| [frontend-web/](./frontend-web/) | React, TypeScript, Vite và Tailwind CSS cho giao diện người dùng và quản trị |
| [frontend-app/](./frontend-app/) | React Native, Expo và TypeScript cho Android và iOS |
| [pfm-ai-service/](./pfm-ai-service/) | FastAPI, LangGraph và Gemini cho FinAI, dự báo và phát hiện bất thường |
| [ai/ocr-service/](./ai/ocr-service/) | FastAPI, PaddleOCR và mô hình phân loại hóa đơn |
| [nginx/](./nginx/) | Reverse proxy cho Web, API và WebSocket tại `/ws/realtime` khi bật realtime |
| [database/](./database/) | Tập lệnh và dữ liệu phục vụ demo |
| [docs/](./docs/) | Tài liệu kỹ thuật, hợp đồng API và hướng dẫn demo |

PostgreSQL 15, Redis 7, backend, frontend web và hai dịch vụ AI chạy trong Docker Compose. Nginx là dịch vụ duy nhất được ánh xạ cổng ra máy host.

## FinAI, phân tích tài chính và OCR

### FinAI Action Agent

1. Web hoặc Mobile gửi tin nhắn tới `POST /api/v1/finai/chat`. Backend xác định người dùng từ phiên xác thực và lưu hội thoại.
2. FinAI dùng công cụ đọc qua backend để lấy dữ liệu cần thiết, chẳng hạn giao dịch, ngân sách, mục tiêu, khoản nợ hoặc số liệu của nhóm mà người dùng có quyền truy cập.
3. Với yêu cầu thay đổi dữ liệu, FinAI trả về một hoặc nhiều đề xuất để người dùng xem trước. Người dùng xác nhận hoặc hủy từng đề xuất.
4. Backend kiểm tra lại quyền, thời hạn và dữ liệu đầu vào trước khi thực thi nghiệp vụ. Giao diện dựa vào trạng thái và kết quả do backend trả về để hiển thị kết quả thực thi.

Ví dụ có thể hỏi *“Tháng này tôi đã chi bao nhiêu cho ăn uống?”* hoặc yêu cầu *“Tạo ngân sách ăn uống 2 triệu cho tháng tới”*. Yêu cầu thứ hai tạo đề xuất để xác nhận. Xem chi tiết trạng thái, cấu trúc phản hồi và phạm vi công cụ trong [hợp đồng FinAI](./docs/FINAI_AGENT_API_CONTRACT.md).

### Phân tích tài chính và AI Gateway

- Dịch vụ phân tích sử dụng lịch sử giao dịch để tạo dự báo số dư, chi tiêu, danh mục và tiến độ mục tiêu. Các API còn cung cấp hồ sơ hành vi, khuyến nghị và phát hiện giao dịch bất thường.
- AI Gateway quản lý khóa Gemini theo dự án, hạn mức theo mô hình và hàng đợi. FinAI và OCR dùng Redis để điều phối hạn mức khi cấu hình gateway dùng chung.
- Portal quản trị cung cấp thông tin vận hành gateway, dự án hạn mức và thông tin sử dụng. [API quản trị AI Gateway](./docs/AI_GATEWAY_MANAGEMENT_API.md)

### Quét hóa đơn

1. Người dùng chụp hoặc chọn ảnh và gửi qua `POST /api/v1/ocr/receipts`.
2. Backend kiểm tra ảnh, chuyển sang dịch vụ OCR. Pipeline tiền xử lý ảnh, đọc văn bản bằng PaddleOCR, phân loại dòng và trích xuất thông tin như cửa hàng, ngày giao dịch và tổng tiền. Gemini Vision có thể hỗ trợ khi kết quả OCR cần kiểm tra thêm và Gemini đã được cấu hình.
3. Người dùng xem lại thông tin, chỉnh sửa nếu cần và chọn ví trước khi tạo giao dịch từ bản nháp bằng `POST /api/v1/ocr/receipts/{id}/create-transaction`.

## Nhóm API và realtime

Các đường dẫn trong bảng tương đối với `/api/v1`. Xem tài liệu API để biết phương thức, tham số và quyền của từng thao tác.

| Nhóm | Đường dẫn |
| --- | --- |
| Đăng nhập, tài khoản và hồ sơ | `/auth`, `/users` |
| Ví, giao dịch và danh mục | `/accounts`, `/transactions`, `/categories`, `/banks` |
| Ngân sách, mục tiêu, công nợ và lịch | `/budgets`, `/goals`, `/debts`, `/schedules` |
| Nhóm, quỹ, tin nhắn và ví trẻ em | `/groups`, `/child` |
| Báo cáo, hành vi và dự báo | `/reports`, `/behavior/profile`, `/forecast`, `/anomalies`, `/recommendations` |
| Hóa đơn và trợ lý | `/ocr`, `/finai` |
| Thông báo và phản hồi | `/notifications`, `/feedbacks` |
| Quản trị và vận hành | `/admin`, `/admin/monitoring`, `/admin/system-audit`, `/admin/ai-gateway` |

Ứng dụng mở kết nối STOMP qua `/ws/realtime` để nhận tín hiệu cập nhật như tin nhắn và thông báo. Backend phát tín hiệu dựa trên thay đổi đã commit trong PostgreSQL. Để bật trong môi trường local, đặt `APP_REALTIME_ENABLED=true`, khai báo đúng origin Web trong `APP_REALTIME_ALLOWED_ORIGINS` và đặt `VITE_REALTIME_ENABLED=true` khi build Web. Với Mobile, thêm `EXPO_PUBLIC_REALTIME_ENABLED=true` vào `frontend-app/.env`. Các biến URL realtime có thể để trống để client suy ra URL từ địa chỉ API.

## Dữ liệu, bảo mật và tác vụ nền

- **PostgreSQL** lưu dữ liệu nghiệp vụ trong schema `core` và nhật ký cùng dữ liệu vận hành trong `ops`. Flyway quản lý phiên bản schema, Hibernate kiểm tra ánh xạ dữ liệu khi backend khởi động.
- **Lưu trữ tệp** dùng volume `upload_data` cho dữ liệu tải lên như ảnh đại diện, hóa đơn và tệp đính kèm. Việc sao lưu cần bao gồm cả PostgreSQL và volume này nếu muốn khôi phục dữ liệu cùng các tệp tham chiếu.
- **Xác thực** dùng JWT và refresh token. Web có cơ chế cookie phiên, Mobile sử dụng token. Backend kiểm tra quyền theo tài khoản, vai trò và phạm vi nhóm, bao gồm quyền truy cập ảnh hóa đơn và tệp đính kèm.
- **API nội bộ** được gọi giữa backend và dịch vụ AI trong mạng Docker. Nginx chặn đường dẫn `/api/internal/` từ bên ngoài. Các công cụ nội bộ FinAI nhận ngữ cảnh xác thực do backend cấp.
- **Tác vụ nền** xử lý lịch thu chi, nhắc hạn, kỳ góp quỹ, tiền tiêu vặt định kỳ, thông báo, gửi thông báo quản trị và thu thập chỉ số vận hành. Nhiều lịch nghiệp vụ sử dụng múi giờ `Asia/Ho_Chi_Minh`.

## Chạy hệ thống trên máy local

Cần Git và Docker với Docker Compose hỗ trợ `build.additional_contexts` (Compose 2.17 trở lên). Các lệnh bên dưới chạy từ thư mục gốc của repository, trừ phần ghi rõ thư mục khác.

### 1. Cấu hình môi trường

Sao chép [`.env.example`](./.env.example) thành `.env` nếu chưa có.

```powershell
# PowerShell
Copy-Item .env.example .env
```

```bash
# Bash
cp .env.example .env
```

| Cấu hình | Giá trị cần chuẩn bị |
| --- | --- |
| `POSTGRES_PASSWORD`, `JWT_SECRET` | Thay giá trị mẫu. Có thể tạo JWT secret bằng `openssl rand -base64 64`. |
| `FINAI_SERVICE_SECRET`, `FINAI_INTERNAL_SECRET` | Tạo hai chuỗi ngẫu nhiên riêng để xác thực giữa backend và FinAI. |
| `SUPER_ADMIN_USER`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` | Đặt thông tin tài khoản quản trị khởi tạo. |
| `GEMINI_API_KEY` hoặc `GEMINI_KEY_POOL` | Cấu hình thông tin xác thực để sử dụng các luồng gọi Gemini. |
| `SMTP_*`, `GOOGLE_*` | Cấu hình SMTP cho các luồng gửi email và Google OAuth nếu dùng đăng nhập Google. |
| `ATTACHMENT_URL_SIGNING_SECRET`, `SYSTEM_AUDIT_VIEW_PASSWORD` | Đặt secret ký URL tệp đính kèm và mật khẩu mở trình xem nhật ký khi sử dụng. |
| `APP_REALTIME_*`, `VITE_REALTIME_*`, `EXPO_PUBLIC_REALTIME_*` | Bật realtime và đồng bộ origin giữa backend và các client. Mặc định realtime tắt. |
| `WEB_PORT` | Cổng truy cập từ máy host, mặc định theo tệp mẫu là `1116`. |

Giữ `POSTGRES_SERVER=postgres`, `REDIS_HOST=redis` và `VITE_API_URL=/api/v1` khi chạy theo cấu hình Compose mặc định. Giữ thông tin xác thực trong tệp môi trường cục bộ.

### 2. Khởi động và kiểm tra

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f backend
```

Flyway áp dụng migration khi backend khởi động. Nếu truy cập ngay sau khi khởi động và nhận HTTP 502, kiểm tra log backend và thử lại sau khi ứng dụng sẵn sàng.

| Địa chỉ | Mục đích |
| --- | --- |
| [http://localhost:1116/](http://localhost:1116/) | Giao diện Web |
| [http://localhost:1116/api/v1/health](http://localhost:1116/api/v1/health) | Kiểm tra API Spring Boot qua Nginx |
| [http://localhost:1116/actuator/health](http://localhost:1116/actuator/health) | Trạng thái sức khỏe của backend và các thành phần được Actuator theo dõi |
| [http://localhost:1116/v3/api-docs](http://localhost:1116/v3/api-docs) | Đặc tả OpenAPI dạng JSON |

Nếu đổi `WEB_PORT` trong `.env`, chạy lại `docker compose up -d` và dùng cổng mới trong URL.

## Chạy ứng dụng Mobile

Dùng Node.js 24 (từ 24.3) và phiên bản Expo Go tương thích với SDK khai báo trong [`frontend-app/package.json`](./frontend-app/package.json). Khởi động stack Docker trước, rồi tạo tệp `frontend-app/.env` với URL phù hợp.

```dotenv
EXPO_PUBLIC_API_URL=http://192.168.1.10:1116/api/v1
```

- **Điện thoại thật** · Thay `192.168.1.10` bằng IP LAN của máy chạy Docker và kết nối hai thiết bị vào cùng mạng.
- **Android Emulator** · Dùng `http://10.0.2.2:1116/api/v1`.
- **iOS Simulator** · Dùng `http://localhost:1116/api/v1` nếu simulator và Docker chạy trên cùng máy.

```bash
cd frontend-app
npm ci
npm start
```

Quét mã QR từ Expo CLI trên điện thoại hoặc mở máy ảo bằng `npm run android` hay `npm run ios`. Nếu Mobile không gọi được API, thử mở URL health trên chính thiết bị và kiểm tra IP, cổng và tường lửa của máy host. Cấu hình `EXPO_PUBLIC_API_URL` trỏ đến Spring Boot qua Nginx, bao gồm cả yêu cầu FinAI và OCR.

## Phát triển và dữ liệu demo

### Phát triển và quản lý dữ liệu

- **Web với Vite** · Chạy `npm ci --legacy-peer-deps` rồi `npm run dev` trong `frontend-web/`. Vite chuyển tiếp API đến `http://localhost:1116` theo mặc định. Nếu đổi cổng Nginx, đặt `VITE_BACKEND_URL` trong `frontend-web/.env.local`.
- **Web trong Docker** · Compose phục vụ bản build tĩnh. Sau khi sửa mã Web hoặc biến `VITE_*` dùng lúc build, chạy `docker compose up -d --build frontend-web`.
- **Migration** · Các tệp SQL nằm trong [`backend/src/main/resources/db/migration/`](./backend/src/main/resources/db/migration/). Flyway lưu lịch sử tại `core.flyway_schema_history`. Có thể mở `psql` bằng `docker compose exec postgres psql -U postgres -d finance_db` và thay tên người dùng, cơ sở dữ liệu nếu đã đổi cấu hình.
- **Dữ liệu demo** · Sau khi backend chạy xong migration, chạy `docker compose --profile demo run --rm demo-seeder` trên môi trường demo. Xem tài khoản và quy trình kiểm tra trong [hướng dẫn seed](./docs/demo-data/SEED_INSTRUCTIONS.md).

Để dừng hệ thống và giữ các volume dữ liệu, chạy `docker compose down`. Tùy chọn `-v` xóa các volume của stack, bao gồm cơ sở dữ liệu, Redis và tệp tải lên.

### Chạy thử các luồng chính

Sau khi seed, dùng các tài khoản mẫu được liệt kê trong [hướng dẫn demo](./docs/demo-data/SEED_INSTRUCTIONS.md).

| Tài khoản demo | Luồng nên kiểm tra |
| --- | --- |
| `bao_dev` | Xem thu chi và ngân sách, vào nhóm Phòng Trọ 302 để đối soát khoản chia, hỏi FinAI về chi tiêu theo kỳ. |
| `minh_father` | Xem nhóm gia đình, mở ví trẻ em, theo dõi việc nhà và duyệt yêu cầu xin tiền. |
| `bin_kid` | Xem số dư ví, tiến độ nhiệm vụ và gửi yêu cầu cho phụ huynh. |
| Tài khoản quản trị đã cấu hình | Vào `/admin` để xem người dùng, phản hồi, trạng thái dịch vụ và AI Gateway. |

## Triển khai production

Dùng [`docker-compose.prod.yml`](./docker-compose.prod.yml). Tạo `.env.production` từ `.env.example`, thay thông tin xác thực mẫu, cấu hình `REDIS_PASSWORD` và đặt `WEB_PORT` theo môi trường triển khai. Compose production mặc định dùng cookie bảo mật và chỉ công bố cổng HTTP của Nginx. Cấu hình HTTPS ở reverse proxy phía trước Nginx hoặc bổ sung cấu hình TLS cho Nginx trước khi mở dịch vụ cho người dùng.

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml config --quiet
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
docker compose --env-file .env.production -f docker-compose.prod.yml ps
```

Cập nhật origin Web và URL Mobile theo tên miền triển khai. Dùng cùng tệp Compose và tệp môi trường cho các lệnh vận hành như `ps` và `logs`. Khi nâng cấp, sao lưu PostgreSQL và volume tệp tải lên trước khi backend mới chạy migration.

Nếu cần SMTP hoặc đăng nhập Google, khai báo các biến tương ứng cho container `backend` trong cấu hình triển khai. Tệp Compose production hiện chưa truyền các biến này vào backend.

## Kiểm thử

| Phạm vi | Cách chạy |
| --- | --- |
| Backend | Trong `backend/`, chạy `./mvnw test` trên Bash hoặc `.\mvnw.cmd test` trên PowerShell với Java 21. Các suite tích hợp PostgreSQL có thể cần cơ sở dữ liệu riêng và biến môi trường khai báo trong lớp test. |
| Web | Trong `frontend-web/`, chạy `npm run lint` và `npm run build` sau khi cài dependency. |
| Mobile | Trong `frontend-app/`, chạy `npm run tsc` và `npm run lint` sau khi cài dependency. |
| Client realtime và media | Từ thư mục gốc, chạy `node --test tests/realtime/client.test.mjs tests/media-upload-retry.test.mjs` với Node.js 24. |
| FinAI và AI Gateway | Trong `pfm-ai-service/`, cài dependency từ `requirements.txt` và cài `pytest`. Sau đó dùng cấu hình test bên dưới. |

Để chạy hai bộ test AI trên máy phát triển, dùng SQLite trong bộ nhớ. Đặt giới hạn 50 hội thoại trong tiến trình test để chạy được kịch bản đồng thời lớn nhất.

```bash
DATABASE_URL='sqlite:///:memory:' FINAI_MAX_CONCURRENT_CHATS=50 python -m pytest test_action_agent.py test_ai_gateway.py -m "not integration"
```

```powershell
$env:DATABASE_URL = 'sqlite:///:memory:'
$env:FINAI_MAX_CONCURRENT_CHATS = '50'
python -m pytest test_action_agent.py test_ai_gateway.py -m "not integration"
```

Hai bài kiểm thử kết nối Redis cần đặt `FINORA_GATEWAY_TEST_REDIS_PORT` trỏ tới một Redis dùng riêng cho kiểm thử.

Các kịch bản Playwright về kết nối và phản hồi lỗi của FinAI nằm trong [`tests/`](./tests/). Các bộ kiểm thử backend nằm trong [`backend/src/test/`](./backend/src/test/).

## Xử lý sự cố

| Triệu chứng | Kiểm tra |
| --- | --- |
| Web hoặc API trả HTTP 502 | Chạy `docker compose ps` và `docker compose logs --tail=100 backend nginx frontend-web`. Kiểm tra PostgreSQL, migration và thời điểm Spring Boot sẵn sàng. |
| Không mở được cổng local | Kiểm tra Docker đang chạy và cổng `WEB_PORT` còn trống. Dùng URL khớp với cổng đã cấu hình. |
| OCR xử lý chậm ở lần chạy đầu | Kiểm tra `docker compose logs --tail=100 ocr-service`. Dịch vụ có thể đang tải mô hình PaddleOCR vào volume `ocr_models`. |
| FinAI không phản hồi hoặc báo giới hạn | Xem log `backend` và `pfm-ai-service`. Kiểm tra khóa Gemini, trạng thái hạn mức của gateway và hai secret kết nối nội bộ. |
| WebSocket không kết nối | Kiểm tra cờ realtime ở backend và client, origin Web, URL `/ws/realtime` và khả năng chuyển tiếp WebSocket của reverse proxy. Rebuild Web sau khi thay biến `VITE_*`. |
| Điện thoại truy cập được Expo nhưng gọi API thất bại | Mở URL health qua IP LAN ngay trên điện thoại. Kiểm tra `EXPO_PUBLIC_API_URL`, cổng Nginx và tường lửa, rồi khởi động lại Expo sau khi sửa biến môi trường. |

## Tài liệu tham khảo

- [Kiến trúc, nghiệp vụ và cơ sở dữ liệu](./backend/docs/README.md)
- [Danh mục API backend](./backend/docs/api/README.md)
- [Hợp đồng API của FinAI](./docs/FINAI_AGENT_API_CONTRACT.md)
- [Dịch vụ OCR](./ai/ocr-service/README.md)
- [Nâng cấp tài chính nhóm](./docs/GROUP_FINANCE_UPGRADE_REPORT.md)
- [Tin nhắn và thông báo](./docs/audit/MESSAGING_NOTIFICATION_FINAL_REPORT.md)
- [Quản trị AI Gateway](./docs/AI_GATEWAY_MANAGEMENT_API.md)
- [Kịch bản trình diễn](./docs/demo-data/DEMO_SCRIPT.md)
