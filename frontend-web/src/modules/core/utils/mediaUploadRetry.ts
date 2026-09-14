const BUSY_MESSAGE = 'Hệ thống đang bận xử lý ảnh. Vui lòng thử tải lại sau.';
const MAX_RETRIES = 2;
const MAX_WAIT_MS = 10_000;

export class MediaUploadBusyError extends Error {
  readonly retryAfter?: string | null;

  constructor(retryAfter?: string | null) {
    super(BUSY_MESSAGE);
    this.name = 'MediaUploadBusyError';
    this.retryAfter = retryAfter;
  }
}

export function isMediaUploadBusy(status: number, code: unknown): boolean {
  return status === 429 && code === 'IMAGE_PROCESSING_BUSY';
}

function delayFor(retry: number, retryAfter?: string | null): number {
  const header = retryAfter?.trim();
  const requested = !header ? 0 : /^\d+$/.test(header)
    ? Number(header) * 1000
    : Math.max(0, Date.parse(header) - Date.now());
  return Math.max(2000 * 2 ** retry, requested || 0) + Math.floor(Math.random() * 500);
}

export async function retryMediaUpload<T>(send: () => Promise<T>, isCurrent: () => boolean): Promise<T> {
  for (let retry = 0; ; retry++) {
    if (!isCurrent()) throw new Error('Phiên đăng nhập đã thay đổi.');
    try {
      const result = await send();
      if (!isCurrent()) throw new Error('Phiên đăng nhập đã thay đổi.');
      return result;
    } catch (error) {
      if (!(error instanceof MediaUploadBusyError) || retry >= MAX_RETRIES || !isCurrent()) throw error;
      const delay = delayFor(retry, error.retryAfter);
      if (delay > MAX_WAIT_MS) throw error;
      await new Promise<void>(resolve => setTimeout(resolve, delay));
    }
  }
}
