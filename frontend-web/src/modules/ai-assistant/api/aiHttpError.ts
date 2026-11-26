const messages: Record<string, string> = {
  AI_TIMEOUT: 'FinAI chưa xử lý kịp yêu cầu. Vui lòng thử lại.',
  AI_RATE_LIMITED: 'FinAI đang nhận quá nhiều yêu cầu. Vui lòng thử lại sau.',
  AI_QUOTA_EXCEEDED: 'Hạn mức AI hiện đã hết. Vui lòng thử lại khi hạn mức được khôi phục.',
  AI_PROVIDER_UNAVAILABLE: 'Dịch vụ AI đang tạm gián đoạn. Vui lòng thử lại sau.',
  AI_INTERNAL_ERROR: 'FinAI chưa thể xử lý yêu cầu. Vui lòng thử lại sau.',
  AUTHENTICATION_ERROR: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  AUTHORIZATION_ERROR: 'Bạn không có quyền thực hiện yêu cầu này.',
  INVALID_REQUEST: 'Yêu cầu không hợp lệ. Vui lòng kiểm tra lại nội dung.',
  BUSINESS_CONFLICT: 'Không thể thực hiện yêu cầu do xung đột dữ liệu.',
  AI_REQUEST_IN_PROGRESS: 'FinAI vẫn đang xử lý câu hỏi này. Vui lòng chờ trước khi thử lại.',
  AI_DRAFT_STALE: 'Lựa chọn đã hết hạn hoặc hội thoại đã thay đổi. Vui lòng mở lại hội thoại.',
};

const approvedServerMessages: Record<string, readonly string[]> = {
  AI_TIMEOUT: ['Phân tích AI chưa xử lý kịp yêu cầu.'],
  AI_PROVIDER_UNAVAILABLE: [
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
    'Nhà cung cấp AI đang tạm gián đoạn. Vui lòng thử lại sau.',
    'Không thể kết nối đến dịch vụ FinAI lúc này. Vui lòng thử lại sau.',
    'Dịch vụ phân tích tài chính đang tạm gián đoạn.',
  ],
  AI_INTERNAL_ERROR: ['FinAI trả về phản hồi không hợp lệ.'],
};

function isSafeUserMessage(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 300) return false;
  return !/\b(Exception|StackTrace|org\.springframework|java\.|sql|SELECT\s+\*)/i.test(trimmed);
}

export function getAiHttpError(status: number, body: unknown, requestHeader?: string | null, retryHeader?: string | null) {
  const data = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const candidate = data.errorCode;
  const fallback = status === 401 ? 'AUTHENTICATION_ERROR'

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
