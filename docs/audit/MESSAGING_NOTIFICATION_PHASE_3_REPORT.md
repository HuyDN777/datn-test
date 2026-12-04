# Finora · Phase 3 Notification Engine

## Tóm tắt

PostgreSQL lưu event tạo khoản chi nhóm cùng transaction nghiệp vụ. Bốn lịch thông báo dùng khóa slot bền vững và chia người nhận thành lô tối đa 200. Worker dùng lease, token sở hữu và ghi hộp thư cùng bước hoàn tất event. Ngân sách xét ngưỡng trên dữ liệu báo cáo sau khi các thay đổi nghiệp vụ đã được flush. Mục tiêu phát hiện lần vượt mốc 50% và 100% theo tiến độ trước và sau. Thay đổi áp dụng cho backend. Các endpoint và định dạng phản hồi hiện có trong Phase 1 và Phase 2 tiếp tục được sử dụng.

## Kiểm kê producer và chính sách

Trừ các dòng có ghi outbox hoặc campaign, producer ghi in-app đồng bộ. Khi caller mở transaction, notification cùng commit với nghiệp vụ. Trình ghi có khóa dùng unique index để bảo đảm idempotency. Ở các dòng ghi trực tiếp không có khóa riêng, retry phụ thuộc caller và điều kiện nghiệp vụ. Notification có thể mất nếu lỗi bị bắt bên ngoài điểm ghi hoặc lặp nếu hành động được thực hiện lần nữa. Các dòng ghi trạng thái bảo mật hoặc phản hồi nghiệp vụ vẫn được lưu theo điều kiện sẵn có. Cờ âm thanh, rung và cài đặt có tên liên quan tới báo cáo tháng, dự báo số dư hoặc giao dịch thành công chưa có producer in-app tương ứng trong phạm vi này.

| Nguồn và kích hoạt | Actor → người nhận | Type, priority và đích | Điều kiện, khóa và retry |
|---|---|---|---|
| Auth tạo thông báo chào mừng | Hệ thống → tài khoản vừa đăng ký | `SYSTEM`, priority template hoặc normal, `/dashboard` | Template chào mừng và điều kiện đăng ký. Ghi trực tiếp, chưa có khóa notification riêng. |
| Tạo, sửa, xóa/chia giao dịch hoặc đổi hạn mức | Chủ tài khoản hoặc nghiệp vụ ghi sổ → chủ budget | `BUDGET_ALERT` hoặc `BUDGET_EXCEEDED`, high, `/budget` | Theo danh mục, kỳ và ngưỡng. Cờ ngân sách và hai cờ mức cảnh báo. Atomic insert cùng transaction. |
| Đóng góp, sửa khoản đóng góp đã liên kết hoặc đổi đích mục tiêu | Chủ mục tiêu → chính chủ | `GOAL_MILESTONE` normal, `GOAL_ACHIEVED` high, `/goals` | Mốc đã vượt. Có khóa theo mục tiêu và mốc. Không có cờ goal riêng. |
| Tiết kiệm/đầu tư, giao dịch thành công, dự báo số dư | — | — | Rà call site không thấy producer độc lập. |
| Ghi nhận trả nợ | Chủ nợ/vay → chủ record | `DEBT_REMINDER`, normal, chi tiết nợ | Phản hồi nghiệp vụ ghi trực tiếp. Nhắc hạn và xác nhận thanh toán là hai sự kiện khác nhau. |
| Quét nợ active 0–3 ngày đến hạn | Scheduler → chủ khoản nợ | `DEBT_REMINDER`, high ở 0/1 ngày, normal ở 2/3 ngày, `/debts/{id}` | `reminders_enabled` và `debt_due_reminder`. Khóa theo khoản nợ, ngày đến hạn và offset. Lô 200, lần quét sau xử lý lại ứng viên còn trong cửa sổ. |
| Lịch tài chính sắp đến hạn | Scheduler → chủ schedule | `RECURRING_DUE`, normal, `/schedules` | Cờ schedule, cờ nhắc chung và nhắc lịch. `SCHEDULE:{occurrenceId}:UPCOMING` và giữ marker thời điểm gửi và khóa hàng Phase 1. |
| Lịch tài chính chạy thành công/thất bại, tự động hoặc thủ công | Chủ lịch/scheduler → chủ lịch | `RECURRING_DUE`, normal, `/schedules` | Cờ schedule cho job tự động. Giữ chính sách xác nhận của thao tác thủ công. Giao dịch được bảo vệ theo occurrence và state transition Phase 1. |
| Gửi/chấp nhận lời mời nhóm | Thành viên đủ quyền/người được mời → invitee/inviter | `GROUP_INVITATION` hoặc `SYSTEM`, normal, nhóm | State lời mời giới hạn thao tác. Cảnh báo nghiệp vụ theo đối tượng, ghi trực tiếp. |
| Tạo chi nhóm | Người tạo → thành viên khác actor | `GROUP_EXPENSE`, normal, nhóm tab EXPENSES | Bật notification ở thành viên và `group_expense_notify`. Kiểm tra membership lúc xử lý. Outbox, khóa `GROUP_EXPENSE:{expenseId}:CREATED`. |
| Bình luận khoản chi | Người bình luận → tác giả chi phí nếu khác actor | `GROUP_COMMENT`, normal, nhóm | Membership theo đối tượng. Ghi trực tiếp theo comment, chưa có khóa riêng. |
| Nộp quỹ trực tiếp | Contributor → thành viên khác actor có bật thông báo nhóm | `GROUP_FUND_DEPOSIT`, normal, nhóm tab BALANCES | Khóa `GROUP_FUND:{contributionId}:DEPOSITED`, ghi trực tiếp. |
| Quỹ ngoài hệ thống, mở/đóng/nhắc kỳ đóng quỹ | Thành viên có quyền hoặc scheduler → người đóng/người xác nhận | `GROUP_FUND_DEPOSIT`, normal, tab OVERVIEW | Kiểm tra member, cờ nhóm, bỏ child profile như rule cũ. Khóa `GROUP_FINANCE:{target}:{entityId}:{event}`. |
| Xác nhận/từ chối/hủy settlement | Bên trả hoặc bên nhận → bên còn lại theo action | `GROUP_FUND_DEPOSIT`, normal, tab BALANCES + settlement ID | Dùng cùng policy GroupFinance. Chỉ thay cách ghi thông báo, không thay tính toán dư nợ. |
| Hoàn ứng quỹ | Người duyệt/chi → beneficiary | `GROUP_FUND_DEPOSIT`, normal, tab OVERVIEW + reimbursement ID | Dùng cùng policy GroupFinance và các event hoàn ứng hiện hữu. |
| Liên kết/trạng thái ví trẻ, nạp ví, xin tiền, trả lời yêu cầu | Phụ huynh/trẻ → bên liên quan đã liên kết | `SYSTEM`, `CHILD_MONEY_REQUEST`, `CHILD_REQUEST_RESPONDED`, `CHILD_MONEY_RECEIVED`, priority theo action, đường dẫn ví/nhóm | Quyền quản lý hoặc quyền chủ ví và state nghiệp vụ. Các producer ChildManagement/ChildWallet ghi trực tiếp, chưa có khóa riêng. |
| Giao nhiệm vụ, hoàn thành, duyệt/từ chối, thưởng | Phụ huynh/trẻ → trẻ hoặc quản lý nhóm theo action | `CHILD_CHORE_ASSIGNED`, `CHILD_CHORE_COMPLETED`, `CHILD_MONEY_RECEIVED` và phản hồi theo action, đường dẫn nhiệm vụ/nhóm | State nhiệm vụ và quyền gia đình. Ghi trực tiếp, chưa có khóa riêng. |
| Yêu cầu, duyệt, từ chối, thu hồi chia sẻ dữ liệu trẻ | Trẻ/phụ huynh → bên còn lại | `SYSTEM`, normal, luồng chia sẻ gia đình | Quyền và trạng thái chia sẻ. Ghi trực tiếp, chưa có khóa riêng. |
| Tiêu vặt định kỳ | Scheduler → trẻ có user liên kết | `CHILD_MONEY_RECEIVED`, normal, ví của em | Khóa ví và kiểm tra ngày trong từng transaction. `WEEKLY_ALLOWANCE:{walletId}:{dueDate}`. Ledger và inbox cùng commit. |
| Nhắc nhập chi tiêu lúc 20h | Scheduler → user active chưa ghi giao dịch ngày đó | `SYSTEM`, normal, `/add-transaction` | Cờ active template. Không có cờ user riêng. Outbox, khóa theo ngày. |
| Báo cáo tuần | Scheduler → user active thuộc audience | `WEEKLY_SUMMARY`, priority template hoặc normal, `/reports?period=last_week&from=…&to=…` | Cờ báo cáo tuần và template. Khóa theo ngày thứ Hai của kỳ báo cáo. Hàm refresh nội bộ chia sẻ cùng khóa khi tạo row mới. |
| Nhắc lập ngân sách đầu tháng | Scheduler → user active thuộc audience | `BUDGET_ALERT`, priority template hoặc normal, `/budgets` | Template. `MONTHLY_BUDGET:{yyyy-MM}`. Cờ báo cáo tháng áp dụng cho báo cáo tháng, một producer riêng chưa hiện diện. |
| Nhắc VIP hết hạn | Scheduler → user active thuộc audience, gói trả phí sắp hết hạn | `SYSTEM`, priority template hoặc high, `/pricing` | Template và hạn gói 0–3 ngày. `VIP_EXPIRY:{expiry}`. Mỗi hạn gói có một lần nhắc. |
| OCR gần hết lượt miễn phí | Hệ thống OCR → chủ quota | `SYSTEM`, priority template hoặc high, `/pricing` | Template, tier và số lượt. `OCR_LIMIT:{yyyy-MM}`. Khóa OCR có phạm vi riêng với nhắc VIP. |
| Phản hồi feedback | Admin → tác giả feedback | `SYSTEM`, normal, `/feedback` | Phản hồi nghiệp vụ ghi trực tiếp. Chưa có khóa riêng. |
| Admin broadcast | Admin → segment campaign | Type, priority và action campaign | Dùng worker campaign và unique campaign/user hiện hữu. |
| Chat, reaction, đã đọc | Thành viên được cấp quyền | REST chat/unread | Chưa có producer inbox. Contract Phase 4 mô tả sự kiện thay đổi. |

Nguồn đối chiếu thêm gồm [audit producer trước Phase 3](MESSAGING_NOTIFICATION_AUDIT.md), [Phase 1](MESSAGING_NOTIFICATION_PHASE_1_REPORT.md), [Phase 2](MESSAGING_NOTIFICATION_PHASE_2_REPORT.md) và các call site `createNotification`, `NotificationInbox.write`, `NotificationRepository.save`, SQL batch của AdminBroadcast và worker Phase 3.

## Outbox, contract và an toàn dữ liệu

- `NotificationEvent` v1 ghi UUID event, event type, aggregate type/ID, actor, thời điểm, correlation ID và business key. Hai payload có kiểu riêng `GroupExpense(groupId)` và `JobSlot(job,date,afterUserId)`. GROUP_EXPENSE_CREATED là domain event. NOTIFICATION_JOB_DUE là công việc phân phối có slot. Resolver đọc dữ liệu theo ID trong transaction sau commit. Hộp thư lưu quan hệ `outbox_event_id` với event, kể cả sau khi outbox DONE hết thời gian giữ. Payload chỉ chứa ID, loại job và ngày/cursor. Chi tiết tài chính của khoản chi nhóm được tạo sau khi áp quyền membership.
- `enqueueGroupExpense` yêu cầu transaction nghiệp vụ. Unique `(event_type,business_key)` gộp hai enqueue cùng nghiệp vụ. Worker claim tối đa 20 hàng mỗi poll mặc định, lease 60 giây, transaction claim ngắn với `FOR UPDATE SKIP LOCKED`. Claim cấp token mới và đặt lần đủ điều kiện tiếp theo về thời điểm hết lease. Hai worker xử lý đồng thời được giới hạn bởi quyền sở hữu và index dedup.
- Consumer khóa event theo token và lease còn hiệu lực. Ghi inbox và tiến cursor hoặc chuyển DONE cùng transaction. Trường hợp mất lease trước khi hoàn tất làm rollback toàn lô. Lỗi tạm thời lùi 5–300 giây với exponential backoff và jitter ±20%, tối đa 6 lần. Event schema/type không hợp lệ chuyển DEAD. Lease của lần thử cuối hết hạn cũng được thu hồi sang DEAD. Worker chỉ thực hiện DB local.
- Replay chỉ nhận event DEAD, reset attempt và giữ business identity. Cùng recipient và cùng key chỉ có một inbox row đến khi bị hard-delete bởi quy trình quản trị dữ liệu. Xóa mềm vẫn giữ khóa. Cleanup mỗi ngày giữ DONE 30 ngày, dọn tối đa 20 lô × 500. PENDING, PROCESSING và DEAD được giữ để tiếp tục xử lý hoặc điều tra.
- Retry là at-least-once ở mức xử lý. Side effect inbox idempotent qua unique index và atomic insert. State giao dịch tài chính thuộc producer, worker outbox chỉ ghi inbox, cursor và thống kê template. Quyền của người nhận khoản chi được kiểm tra lại khi xử lý, gồm tài khoản còn tồn tại, member còn trong nhóm, bật thông báo và có mặt tại thời điểm event.

## Chính sách budget và goal

Budget dùng projection `core.personal_report_entries` như số liệu budget hiện hành. Projection loại chuyển khoản, giao dịch đã xóa/ẩn khỏi báo cáo và các ledger trung gian của tài chính nhóm. Phần chia chi nhóm được tính cho thành viên chịu chi phí. Các bút toán chi từ tài khoản phụ huynh cho ví trẻ cũng gọi lại cùng bộ đánh giá. Bộ đánh giá gộp danh mục bị tác động trong một transaction, flush trước commit và tuần tự hóa kiểm tra theo chủ budget bằng PostgreSQL advisory xact lock. Khi hai giao dịch đồng thời ghi vào hai ví, câu aggregate thứ hai đọc kết quả đã commit của lần trước. Với nhiều chủ budget trong một nghiệp vụ, khóa theo thứ tự UUID. Chỉ xét kỳ còn hiệu lực theo giờ Việt Nam.

Mỗi lần đánh giá chỉ gửi mức đủ điều kiện cao nhất. Mức 100% ưu tiên hơn mức cấu hình của item, mặc định 80%. Tỷ lệ xét ngưỡng bằng decimal trước khi làm tròn nội dung. Mức 0 nếu được cấu hình sẽ cảnh báo khi bắt đầu có chi. Cờ mức cảnh báo thấp áp dụng cho ngưỡng cấu hình dưới 100. Sau khi đã gửi mức 100, giảm chi hoặc tăng hạn mức trong cùng kỳ không tự tạo cảnh báo thấp hơn. Khóa dùng budget ID, category ID, ngày bắt đầu/kết thúc và phần trăm, vì category là định danh duy nhất của item trong budget. Kỳ mới có khóa mới. Thay số tiền hạn mức không reset khóa.

Mục tiêu giữ hai mốc hiện hữu. Một lần đóng góp có thể ghi cả 50 và 100 nếu vượt cả hai. Khóa mục tiêu serialize hai đóng góp đồng thời. Cả rút tiền và đổi đích đều giữ dedup đã phát theo vòng đời goal. Đổi đích khi goal đang thực hiện có thể làm vượt mốc theo tiến độ mới, với trạng thái nghiệp vụ của thao tác chỉnh sửa giữ nguyên. Hoàn tất thủ công giữ hành vi cũ. Giao dịch đóng góp đã liên kết dùng kiểm tra mốc khi thay đổi số tiền.

## Scheduler, recovery và vận hành

Giữ lịch daily 20h, weekly thứ Hai 08h, monthly ngày 1 lúc 08h, VIP 09h, timezone Asia/Ho_Chi_Minh. Mỗi phút tìm slot đến hạn gần nhất của từng job. Cửa sổ 12 giờ cho daily/VIP và 48 giờ cho weekly/monthly. Job đã quá hạn hoàn tất mà không tạo inbox mới. Chia đợt theo UUID, lấy đúng audience và preference trong SQL, thống kê weekly theo user và khoảng hai tuần của batch. Cursor commit với inbox nên sự kiện lỗi sau khi ghi một lô sẽ bắt đầu lại từ trạng thái đã commit. VIP xét thời hạn theo lúc chạy và chỉ hiện thông báo cho gói còn hiệu lực.

FinancialScheduleScheduler tiếp tục chạy entry point Phase 1 mỗi 5 phút và quét nhắc mỗi giờ. Nhắc lịch khóa schedule và giữ timestamp occurrence. Nhắc nợ xét ngày đến hạn dự kiến và có khóa mỗi ngày-offset. Giữ lịch đóng quỹ và các khóa hiện hữu của ContributionPeriodScheduler. WeeklyAllowanceScheduler giữ 06h, truy vấn keyset 100 ví, mỗi ví một transaction và recheck sau khi khóa. Chế độ cấp bù của tiêu vặt giữ một lần khi đến hạn rồi đặt mốc kế tiếp từ ngày xử lý, tránh tự hạch toán nhiều tuần. AdminBroadcast vẫn dùng ledger riêng. `remind_advance_days` được bảo lưu như cấu hình hiện hữu. Đường nhắc nợ giữ 0–3 ngày và lịch cụ thể giữ offset riêng theo phút.

Micrometer ghi số hàng pending/processing/dead, tuổi pending lớn nhất, latency claim, process, tuổi event khi xử lý, retry, failure, duplicate conflict, thời lượng enqueue/catch-up và ghi inbox theo lô. Log dùng event ID, correlation ID, loại event và mã lỗi đã chuẩn hóa. Có thể lấy số liệu qua actuator registry đang cấu hình. Admin Monitoring có thể đọc các số tổng hợp này ở phase sau.

## Migration, rollback và giới hạn

V79 thêm hai cột nullable vào `core.notifications`, unique partial index, bảng và index outbox. V77/V78 giữ nguyên. Các row cũ có `dedup_key IS NULL`, kể cả row đã xóa mềm. Kiểm tra trên PostgreSQL cô lập cho thấy zero nhóm khóa trùng. Index cột mới bỏ qua hàng lịch sử nhưng vẫn cần quét bảng để tạo index và giữ lock DDL. V79 có lock timeout 5 giây. Bản ghi mới dùng clock và mặc định Postgres, bản cũ có thể tiếp tục insert khi schema đã lên V79. Hệ thống cũ không có đủ dữ liệu để suy ra đầy đủ mọi khóa nghiệp vụ lịch sử. Tại thời điểm chuyển phiên bản, một nghiệp vụ từng báo bằng producer cũ có thể tạo một thông báo có khóa mới hoặc slot gần nhất được ghi lần đầu.

Khi cần rollback, tắt scheduler mới qua `app.notifications.scheduler-enabled=false`, giữ worker để xử lý các event còn hiệu lực rồi tắt qua `app.notifications.worker-enabled=false`. Giữ V79 và dữ liệu, thay binaries theo quy trình rollout. Nếu cần rollback khẩn cấp trước khi drain, lưu lại số lượng và ID PENDING/PROCESSING/DEAD để worker tương thích có thể tiếp tục xử lý. Tránh chạy đồng thời producer trực tiếp cũ và producer outbox mới cho cùng nhóm/slot trong lúc chuyển bản. Với event DEAD, kiểm tra mã lỗi, xác định business identity rồi chạy replay qua service nội bộ hoặc vận hành DB có kiểm soát và ghi audit. Phase này không có HTTP replay endpoint.

Retention khóa phụ thuộc lifetime inbox row. Hard-delete người dùng theo quy trình xóa dữ liệu có thể loại bỏ dedup của người đó. Tải phân tán trên nhiều backend và scheduler backlog trên VPS chưa đo. Mặc định poll 1 giây và claim 20 hàng tạo giới hạn riêng so với harness drain liên tục. Các producer đồng bộ còn lại giữ điều kiện domain hiện có và có thể cần dedup riêng nếu có yêu cầu retry cấp nghiệp vụ.

## Kiểm thử và benchmark

### Chạy kiểm thử

Môi trường PostgreSQL 15.19 loopback, fixture tổng hợp. Chạy Phase 1 và Phase 2 PostgreSQL, hai bộ attachment, unit policy và Phase 3 PostgreSQL. Fault injection ném lỗi tại bước hoàn tất sau khi inbox đã ghi trong transaction. Qua 6 lần lỗi, inbox vẫn rỗng và event thành DEAD. Replay thành công đúng một row. Replay sau xóa mềm giữ trạng thái xóa. Test lease xác nhận đổi token và worker cũ không hoàn tất, ghi lỗi hoặc tạo inbox. Test tuần kiểm tra aggregate kỳ trước và opt-out. Test nhóm kiểm tra actor, người rời nhóm, người vào sau và preference trước khi gửi.

Lệnh Maven package thành công với 43 test, 0 lỗi và 0 bỏ qua. Kết quả gồm 7 test Phase 1, 9 test Phase 2, 7 test attachment, 3 unit test policy và 17 test trong lớp PostgreSQL Phase 3 (10 ca mới và 7 ca kế thừa). Ba ca bổ sung xác nhận đổi hạn mức/đích và góp lại sau rút, hai instance chỉ cấp tiêu vặt một lần, và nhắc nợ tôn trọng opt-out trong khi hai lần quét cùng offset chỉ tạo một row. Benchmark drain chạy riêng và pass.

Test `twoDifferentSettlementRequestsCannotPayTheSameDebtTwice` gặp cùng `IllegalStateException` khi tạo yêu cầu thứ hai trên baseline và trên bản Phase 3. Đây là trường hợp ngoài phạm vi sửa settlement. Bảo vệ không hạch toán giao dịch lặp của scheduler được kiểm chứng bằng các test occurrence Phase 1 và test cấp tiêu vặt đồng thời Phase 3.

### API khoản chi nhóm

MockMvc chạy endpoint thật, fixture độc lập, outbox worker tắt khi đo đường request để tách latency enqueue khỏi latency delivery. Mỗi kích cỡ dùng 5 request làm nóng và 20 request đo. Các số tính theo ms và dùng nearest rank.

| Người nhận | Trước p50 / p95 / p99 | Sau p50 / p95 / p99 |
|---:|---:|---:|
| 5 | 61,28 / 72,10 / 74,63 | 40,56 / 49,55 / 63,51 |
| 20 | 67,71 / 76,33 / 81,12 | 39,21 / 42,41 / 43,19 |
| 100 | 143,99 / 169,14 / 200,50 | 43,91 / 51,88 / 80,52 |

Mỗi workload trả HTTP 201 cho cả 25 request. Ở đường cũ, số lần gọi ghi inbox trên request bằng số người nhận. Đường mới dùng một câu enqueue. Processor fan-out dùng một truy vấn khóa nhóm và một câu fan-out theo tập hợp, ngoài các câu claim/fence/finalize. Đây là số câu theo các nhánh thay đổi, chưa gồm SQL toàn request.

### Drain outbox ở 4 worker

Gọi claim/consumer thật liên tục với bốn token worker, lô 20 và 5 người nhận cho mỗi event. Thời gian enqueue → DONE tính từ timestamp hàng outbox đến SQL chuyển DONE cùng transaction với inbox. p50/p95/p99 của claim có gồm poll rỗng.

| Event | Thời gian (s) | Event/s | Claim p50 / p95 / p99 (ms) | Enqueue → DONE p50 / p95 / p99 (ms) | Inbox |
|---:|---:|---:|---:|---:|---:|
| 100 | 0,674 | 148,27 | 4,409 / 6,471 / 24,542 | 357 / 629 / 678 | 500 |
| 1.000 | 3,436 | 291,08 | 5,111 / 13,165 / 21,498 | 1.849 / 3.279 / 3.499 | 5.000 |
| 10.000 | 28,415 | 351,92 | 10,555 / 20,242 / 29,557 | 16.628 / 28.129 / 29.243 | 50.000 |

Cả ba workload ghi đủ số inbox và DONE, 0 lỗi và 0 bản sao theo khóa. Test fault injection đo đúng kết quả recovery, không đo thời gian downtime thực. Chưa profile CPU/RAM ổn định, thời gian chờ lock riêng biệt hoặc commit-to-visibility qua mạng. Thông lượng harness drain khác nhịp poll cấu hình của worker khi triển khai.

### SQL execution plan

Với 50.000 DONE và 10.000 pending, `EXPLAIN (ANALYZE, BUFFERS)` cho câu claim có `Index Scan using idx_notification_outbox_due`, `LockRows`, `Limit 20`, rồi lookup PK để UPDATE. Execution time 0,818 ms, planner 0,867 ms và 385 buffer hits trong lần đo. Index due 576 kB trong fixture. `idx_notification_outbox_due` bỏ các DONE/DEAD.

Bench weekly dùng 12 giao dịch tổng hợp mỗi user. Cột trước là thời gian hai câu quét toàn bộ users/transactions. Cột sau là hai câu cho một lô tối đa 200 người, gồm lọc eligible và aggregate. Đây là thời gian thực thi phía DB mỗi câu. Không so một batch với tổng thời gian xử lý toàn bộ cohort.

| Số user tạo thêm | Trước users / transactions (ms) | Sau batch users / aggregate (ms) |
|---:|---:|---:|
| 100 | 0,172 / 0,354 | 0,693 / 1,198 |
| 1.000 | 0,583 / 10,408 | 1,749 / 5,283 |
| 10.000 | 3,777 / 53,252 | 0,708 / 4,775 |

Trước dùng sequential scan. Sau dùng `users_pkey` và preference user index ở 1.000/10.000, aggregate dùng bitmap của `idx_transactions_user_date`. Lô nhỏ có thể chậm hơn khi việc lọc và nhóm dữ liệu chạy trong PostgreSQL. Kích thước dữ liệu về JVM bị chặn theo lô. Bảng số không suy ra năng lực VPS.

Để tái lập harness ứng dụng, bật `FINORA_PHASE3_BENCH=true`, đặt `FINORA_PHASE1_PG_PORT` và `FINORA_TEST_PG_DATABASE` tới Postgres test cô lập, tắt hai schedule cấu hình app và chạy `NotificationPhaseThreeBenchmarkTest#groupExpenseApiFanoutWorkloads` hoặc `NotificationBacklogBenchmarkTest#fourWorkersDrainGroupExpenseBacklogs`. Chạy API benchmark trên hai bản cùng fixture. Benchmark backlog cần V79.

## Tệp thay đổi

- `backend/src/main/java/com/finance/finance/modules/notification/engine/` chứa event/outbox, consumer, worker, inbox writer, group delivery, batch scheduler, budget và goal policy, contract realtime.
- `notification/scheduler/DailyNotificationScheduler.java` chuyển cron sang enqueue slot và catch-up. `notification/service/NotificationService.java` dùng khóa tuần chung cho hàm refresh nội bộ.
- `transaction/service/TransactionService.java`, `budget/service/BudgetService.java`, `goal/service/GoalService.java` và `goal/repository/GoalRepository.java` nối policy vào các đường ghi hiện hữu.
- `group/service/GroupExpenseService.java`, `GroupFundService.java`, `GroupFinanceNotifications.java`, `ChildWalletService.java`, `ChildManagementService.java`, `group/scheduler/WeeklyAllowanceScheduler.java`, `group/repository/ChildWalletRepository.java`, `debt/service/DebtService.java`, `debt/repository/DebtRepository.java`, `schedule/service/ScheduleService.java` và `ocr/service/OcrService.java` cập nhật producer/policy tương ứng.
- Migration `V79__notification_outbox_and_dedup.sql`, bộ `NotificationPoliciesTest`, `MessagingPhaseThreePostgresTest`, và hai benchmark PostgreSQL. `MessagingPhaseOnePostgresTest` hỗ trợ chọn DB test cô lập qua biến môi trường, tên mặc định giữ nguyên.

## Ranh giới Phase 4

`PublicChangeEvent` định nghĩa các tên `message.created`, `message.updated`, `message.deleted`, `message.recalled`, `reaction.updated`, `chat.read.updated`, `notification.created`, `notification.read.updated`, `notification.deleted`, `badge.updated`. Đây là phần dữ liệu phiên bản hóa gồm ID đối tượng, scope và thời điểm. Adapter sau commit có thể kiểm tra lại quyền đọc rồi gửi tín hiệu invalidation. WebSocket Gateway cần xác thực phiên, scope theo group hoặc user và cập nhật đăng ký khi membership đổi. Khi reconnect hoặc thiếu dữ liệu, client đồng bộ bằng REST với các cursor Phase 2. UUID event và DB bigserial chỉ là định danh, không được dùng làm vị trí replay theo thứ tự commit. Typing/presence là tín hiệu ngắn hạn, tách khỏi event bền vững. Push trên mobile thuộc thiết kế sau.
