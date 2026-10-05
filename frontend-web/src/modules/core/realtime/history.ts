import type { Refresh } from './resources';

export type MessageKey = { id: string; createdAt: string; groupId: string };
export type Page<M> = { items: M[]; nextCursor: string | null };
export type HistoryState = {
  cursor: string | null; active: boolean; paging: boolean; paged: boolean;
  rev: number; lastHead: string[]; oldest?: string; count: number;
};
type Rest<M> = { page(cursor: string | undefined, signal: AbortSignal): Promise<Page<M>>;
  message(id: string, signal: AbortSignal): Promise<M | null> };
function timeKey(createdAt: string) {
  // Java LocalDateTime can omit seconds and vary fractional precision.
  const [clock, fraction = ''] = createdAt.replace(/Z$/, '').split('.');
  return clock.padEnd(19, ':00') + fraction.padEnd(9, '0');
}
export const compareMessages = (a: MessageKey, b: MessageKey) =>
  timeKey(a.createdAt).localeCompare(timeKey(b.createdAt)) || a.id.localeCompare(b.id);
export const HISTORY_LIMIT = 400;

export async function reconcileHistory<M extends MessageKey>(request: Refresh, view: HistoryState, rest: Rest<M>) {
  const head = await rest.page(undefined, request.signal);
  const ids = new Set(head.items.map(item => item.id));
  const gap = view.lastHead.length > 0 && !view.lastHead.some(id => ids.has(id));
  const replace = request.full || gap;
  const items = [...head.items];
  let cursor = head.nextCursor;
  let pages = 1;
  const anchors = new Set(request.full && view.paged && view.oldest ? [view.oldest] : gap ? view.lastHead : []);
  while (cursor && anchors.size && ![...anchors].some(id => ids.has(id)) && pages < 4) {
    const next = await rest.page(cursor, request.signal);
    next.items.forEach(item => { if (!ids.has(item.id)) { ids.add(item.id); items.push(item); } });
    cursor = next.nextCursor;
    pages++;
  }
  const patches = await Promise.all(request.messages.filter(id => !ids.has(id)).map(async id =>
    [id, await rest.message(id, request.signal)] as const));
  return { items: items.sort(compareMessages), cursor, replace, pages, head: head.items.map(item => item.id), patches };
}
