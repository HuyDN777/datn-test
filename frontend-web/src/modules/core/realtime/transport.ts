const eventTypes = [
  'message.created', 'message.updated', 'message.deleted', 'message.recalled', 'reaction.updated',
  'chat.read.updated', 'chat.summary.updated', 'notification.created', 'notification.read.updated',
  'notification.deleted', 'notification.bulk.updated', 'badge.updated', 'group.membership.updated',
  'group.access.revoked', 'typing.started', 'typing.stopped', 'presence.updated',
] as const;

type EventType = typeof eventTypes[number];
export type RealtimeEvent = {
  eventId: string; eventType: EventType; occurredAt: string; scope: 'USER' | 'GROUP';
  groupId?: string; resourceId?: string; payload: { userId?: string; online?: boolean };
};
export type Hint = RealtimeEvent | 'reconcile' | 'state' | 'session' | 'typing';
type Status = 'DISCONNECTED' | 'CONNECTING' | 'SYNCING' | 'CONNECTED' | 'FALLBACK_POLLING' | 'AUTH_REFRESHING' | 'SUSPENDED';
export type Credentials = { userId: string; token: string; session: string };
export type Wire = {
  close(): Promise<void>;
  typing(groupId: string, typing: boolean): void;
};
export type OpenWire = (token: string, handlers: {
  subscribed(): void; event(body: string): void; closed(code?: number): void; rejected(): void;
}) => Wire;

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const validId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const types = new Set<string>(eventTypes);

export function parseEvent(raw: string): RealtimeEvent | undefined {
  if (raw.length > 8192) return;
  try {
    const e = JSON.parse(raw);
    if (!e || e.schemaVersion !== 1 || !types.has(e.eventType) || !validId(e.eventId)
      || typeof e.occurredAt !== 'string' || !Number.isFinite(Date.parse(e.occurredAt))
      || !e.payload || typeof e.payload !== 'object' || Array.isArray(e.payload)) return;
    const personal = e.eventType.startsWith('notification.') || e.eventType === 'badge.updated';
    if (personal ? e.scope !== 'USER' || e.groupId !== undefined : e.scope !== 'GROUP' || !validId(e.groupId)) return;
    if (e.resourceId !== undefined && !validId(e.resourceId)) return;
    if ((e.eventType.startsWith('message.') || e.eventType === 'reaction.updated') && !validId(e.resourceId)) return;
    if (e.eventType.startsWith('typing.') || e.eventType === 'presence.updated') {
      if (!validId(e.payload.userId)) return;
      if (e.eventType === 'presence.updated' && typeof e.payload.online !== 'boolean') return;
    }
    return { eventId: e.eventId, eventType: e.eventType, occurredAt: e.occurredAt, scope: e.scope,
      groupId: e.groupId, resourceId: e.resourceId, payload: { userId: e.payload.userId, online: e.payload.online } };
  } catch { return; }
}

export function websocketUrl(api: string, override: string | undefined, base?: string): string | undefined {
  try {
    const candidate = base ? new URL(override || api, base).toString() : (override || api);
    const match = /^(https?|wss?):\/\/([^/?#@\s]+)(\/[^?#]*)?$/i.exec(candidate);
    if (!match) return;
    const scheme = /^(wss|https)$/i.test(match[1]) ? 'wss' : 'ws';
    return scheme + '://' + match[2] + (override ? (match[3] || '/ws/realtime') : '/ws/realtime');
  } catch { return; }
}

function expiresAt(token: string): number {
  try {
    const segment = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(globalThis.atob(segment.padEnd(Math.ceil(segment.length / 4) * 4, '=')));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : Infinity;
  } catch { return Infinity; }
}

export class Realtime {
  status: Status = 'DISCONNECTED';
  account: string | undefined;
  generation = 0;
  readonly metrics = { sockets: 0, reconnects: 0, reconnectMs: 0, received: 0, duplicates: 0, invalid: 0,
    fallback: 0, refreshes: 0, coalesced: 0, resyncMs: 0 };
  private readonly listeners = new Set<(hint: Hint) => void | Promise<void>>();
  private readonly ids = new Set<string>();
  private readonly revoked = new Set<string>();
  private readonly typing = new Map<string, Map<string, number>>();
  private readonly presence = new Map<string, boolean>();
  private typingTimer?: ReturnType<typeof setTimeout>;
  private retry?: ReturnType<typeof setTimeout>;
  private expiry?: ReturnType<typeof setTimeout>;
  private wire?: Wire;
  private closing = Promise.resolve();
  private session?: string;
  private blocked?: string;
  private active = false;
  private attempt = 0;
  private lostAt?: number;
  private subscribed = false;
  private ticket = 0;
  private starting = false;
  private inSync = false;

  private readonly open: OpenWire | undefined;
  private readonly credentials: () => Credentials | undefined;
  private readonly refresh: () => Promise<unknown>;
  private readonly outgoingTyping = new Set<string>();

  constructor(open: OpenWire | undefined, credentials: () => Credentials | undefined,
              refresh: () => Promise<unknown>) {
    this.open = open;
    this.credentials = credentials;
    this.refresh = refresh;
  }

  subscribe(callback: (hint: Hint) => void | Promise<void>) {
    this.listeners.add(callback);
    return () => { this.listeners.delete(callback); };
  }

  confirmMembership(groupIds: readonly string[]) {
    for (const groupId of groupIds) this.revoked.delete(groupId);
  }
  isRevoked(groupId: string) { return this.revoked.has(groupId); }
  isForeground() { return this.active; }
  diagnostics() {
    return { ...this.metrics, status: this.status, activeSockets: Number(!!this.wire),
      activeSubscriptions: Number(this.subscribed), cacheEntries: this.ids.size + this.revoked.size
        + this.presence.size + [...this.typing.values()].reduce((count, users) => count + users.size, 0),
      activeTimers: Number(!!this.retry) + Number(!!this.expiry) + Number(!!this.typingTimer) };
  }
  typingUsers(groupId: string) { return [...(this.typing.get(groupId)?.keys() ?? [])]; }
  presenceOf(groupId: string, userId: string) {
    if (this.revoked.has(groupId)) return undefined;
    return this.presence.get(groupId + ':' + userId);
  }

  sync(active: boolean, reconcile = false) {
    const auth = this.credentials();
    const resumed = active && !this.active;
    this.active = active;
    const switched = this.session !== auth?.session;
    if (switched) {
      this.stop();
      this.session = auth?.session;
      this.account = auth?.userId;
      this.generation++;
      this.ids.clear();
      this.revoked.clear();
      this.blocked = undefined;
      this.attempt = 0;
      this.lostAt = undefined;
      this.emit('session');
    }
    if (!active || !auth || !this.open) {
      this.stop();
      this.state(!active ? 'SUSPENDED' : !auth ? 'DISCONNECTED' : 'FALLBACK_POLLING');
      if (active && auth && (resumed || reconcile)) this.emit('reconcile');
      return;
    }
    if (this.blocked && this.blocked !== auth.token) this.blocked = undefined;
    if ((reconcile || resumed) && this.status === 'CONNECTED') this.reconcile();
    if (!this.wire && !this.retry && !this.starting && !this.blocked) void this.connect();
  }

  reportTyping(groupId: string, typing: boolean): boolean {
    if (this.status !== 'CONNECTED' || this.revoked.has(groupId) || !this.wire) return false;
    try {
      this.wire.typing(groupId, typing);
      if (typing) this.outgoingTyping.add(groupId); else this.outgoingTyping.delete(groupId);
      return true;
    } catch { return false; }
  }

  private emit(hint: Hint) {
    return Promise.allSettled([...this.listeners].map(listener => {
      try { return listener(hint); } catch { return undefined; }
    }));
  }

  private state(status: Status) {
    if (status === this.status) return;
    if (status === 'FALLBACK_POLLING') this.metrics.fallback++;
    this.status = status;
    this.emit('state');
  }

  private stop() {
    this.ticket++;
    this.starting = false;
    this.inSync = false;
    clearTimeout(this.retry); this.retry = undefined;
    clearTimeout(this.expiry); this.expiry = undefined;
    clearTimeout(this.typingTimer); this.typingTimer = undefined;
    const wire = this.wire;
    this.wire = undefined;
    this.subscribed = false;
    if (wire) {
      for (const group of this.outgoingTyping) {
        try { wire.typing(group, false); } catch { /* server also expires typing */ }
      }
      this.closing = this.closing.then(() => wire.close()).catch(() => {});
    }
    this.outgoingTyping.clear();
    this.typing.clear();
    this.presence.clear();
    this.emit('typing');
  }

  private async connect(forceRefresh = false) {
    if (!this.open || !this.active || this.starting || this.wire) return;
    const ticket = ++this.ticket;
    this.starting = true;
    this.state(this.attempt ? 'FALLBACK_POLLING' : 'CONNECTING');
    try {
      await this.closing;
      if (ticket !== this.ticket) return;
      let auth = this.credentials();
      if ((auth && expiresAt(auth.token) <= Date.now() + 10_000) || forceRefresh) {
        this.state('AUTH_REFRESHING');
        await this.refresh();
        if (ticket !== this.ticket) return;
        auth = this.credentials();
      }
      if (!auth || auth.session !== this.session || expiresAt(auth.token) <= Date.now()) throw new Error('Unavailable session');
      const token = auth.token;
      this.metrics.sockets++;
      this.wire = this.open(token, {
        subscribed: () => {
          if (ticket !== this.ticket) return;
          this.subscribed = true;
          if (this.lostAt !== undefined) {
            this.metrics.reconnects++;
            this.metrics.reconnectMs += Date.now() - this.lostAt;
            this.lostAt = undefined;
          }
          this.attempt = 0;
          this.reconcile();
          const expiry = expiresAt(token);
          if (Number.isFinite(expiry)) {
            this.expiry = setTimeout(() => {
              if (ticket !== this.ticket) return;
              const latest = this.credentials()?.token;
              this.stop();
              void this.connect(latest === token);
            }, Math.min(2_147_000_000, Math.max(0, expiry - Date.now() - 5000)));
          }
        },
        event: (body) => { if (ticket === this.ticket) this.receive(body); },
        closed: (code) => { if (ticket === this.ticket) this.failed(token, code === 1008); },
        rejected: () => { if (ticket === this.ticket) this.failed(token, true); },
      });
    } catch {
      if (ticket === this.ticket) this.failed(undefined, false);
    } finally {
      if (ticket === this.ticket) this.starting = false;
    }
  }

  private failed(token?: string, policy = false) {
    this.stop();
    if (!this.active || !this.credentials()) { this.state('DISCONNECTED'); return; }
    this.state('FALLBACK_POLLING');
    this.lostAt ??= Date.now();
    const refresh = !!token && expiresAt(token) <= Date.now() + 10_000;
    if (policy && !refresh) { this.blocked = token; return; }
    const wait = Math.min(30_000, 1000 * 2 ** Math.min(5, this.attempt++) * (0.8 + Math.random() * 0.4));
    this.retry = setTimeout(() => { this.retry = undefined; void this.connect(refresh); }, wait);
  }

  private async reconcile() {
    if (this.inSync) return;
    const ticket = this.ticket;
    const start = Date.now();
    this.inSync = true;
    this.state('SYNCING');
    const results = await this.emit('reconcile');
    if (ticket !== this.ticket) return;
    this.inSync = false;
    this.metrics.resyncMs += Date.now() - start;
    if (results.some(result => result.status === 'rejected')) {
      this.state('FALLBACK_POLLING');
      this.retry = setTimeout(() => { this.retry = undefined; void this.reconcile(); }, 5000);
    } else this.state('CONNECTED');
  }

  revokeGroup(groupId: string) {
    if (this.revoked.has(groupId)) return;
    this.receiveGroupRevocation({
      eventId: '', eventType: 'group.access.revoked', occurredAt: new Date().toISOString(),
      scope: 'GROUP', groupId, payload: {},
    });
  }

  private receiveGroupRevocation(event: RealtimeEvent) {
    const group = event.groupId!;
    this.revoked.add(group);
    if (this.revoked.size > 256) this.revoked.delete(this.revoked.values().next().value!);
    this.typing.delete(group);
    this.outgoingTyping.delete(group);
    for (const key of this.presence.keys()) if (key.startsWith(group + ':')) this.presence.delete(key);
    this.emit('typing');
    this.emit(event);
  }

  private receive(body: string) {
    this.metrics.received++;
    const event = parseEvent(body);
    if (!event) { this.metrics.invalid++; return; }
    if (this.ids.delete(event.eventId)) { this.ids.add(event.eventId); this.metrics.duplicates++; return; }
    this.ids.add(event.eventId);
    if (this.ids.size > 2048) this.ids.delete(this.ids.values().next().value!);
    const group = event.groupId;
    if (group && event.eventType === 'group.access.revoked') {
      this.receiveGroupRevocation(event);
      return;
    }
    if (group && event.eventType !== 'group.access.revoked' && event.eventType !== 'group.membership.updated' && this.revoked.has(group)) return;
    const user = event.payload.userId;
    if (group && user && event.eventType.startsWith('typing.')) {
      if (user === this.account) return;
      if (!this.typing.has(group) && this.typing.size >= 64) return;
      const users = this.typing.get(group) ?? new Map<string, number>();
      if (event.eventType === 'typing.stopped') users.delete(user);
      else if (users.size < 64 || users.has(user)) users.set(user, Date.now() + 6500);
      if (users.size) this.typing.set(group, users); else this.typing.delete(group);
      this.emit('typing');
      this.expireTyping();
    } else if (group && user && event.eventType === 'presence.updated') {
      this.presence.set(group + ':' + user, event.payload.online!);
      if (this.presence.size > 512) this.presence.delete(this.presence.keys().next().value!);
    }
    this.emit(event);
  }

  private expireTyping() {
    if (this.typingTimer) return;
    if (!this.typing.size) return;
    this.typingTimer = setTimeout(() => {
      this.typingTimer = undefined;
      let changed = false;
      for (const [group, users] of this.typing) {
        for (const [user, until] of users) if (until <= Date.now()) { users.delete(user); changed = true; }
        if (!users.size) this.typing.delete(group);
      }
      if (changed) this.emit('typing');
      this.expireTyping();
    }, 500);
  }
}
