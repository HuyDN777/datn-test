import type { Hint, Realtime } from './transport';

export type Refresh = { signal: AbortSignal; full: boolean; messages: readonly string[] };
type Listener = {
  interval: number; load: (refresh: Refresh) => Promise<unknown>; update: (value: unknown) => void;
  error: (error: unknown) => void;
};
type Work = { full: boolean; messages: Set<string>; eventAt?: number };
const fresh = (): Work => ({ full: false, messages: new Set<string>() });
const permission = (error: unknown) => {
  const e = error as { status?: number; response?: { status?: number } };
  return e?.status ?? e?.response?.status;
};
const revoked = Object.assign(new Error('Group access removed'), { status: 403 });

export function createResources(realtime: Realtime) {
  const resources = new Map<string, ReturnType<typeof create>>();
  const pending = new Map<string, Promise<unknown>>();
  const metrics = { eventRequests: 0, eventSyncSamples: 0, eventToSubscriberMs: 0 };
  const sleep = (interval: number, failures: number) => failures
    ? Math.min(120000, interval * 2 ** Math.min(failures, 5) * (0.8 + Math.random() * 0.4)) : interval;

  function singleFlight<T>(key: string, load: () => Promise<T>): Promise<T> {
    const scoped = realtime.generation + ':' + key;
    const current = pending.get(scoped);
    if (current) return current as Promise<T>;
    const promise = Promise.resolve().then(load).finally(() => {
      if (pending.get(scoped) === promise) pending.delete(scoped);
    });
    pending.set(scoped, promise);
    return promise;
  }

  function create(key: string) {
    const listeners = new Set<Listener>();
    const [type, account, group] = key.split(':');
    let epoch = realtime.generation;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    let dirty: Work | undefined;
    let failures = 0;
    let finished: ((ok: boolean) => void) | undefined;
    let completion: Promise<boolean> | undefined;
    let current: unknown;
    let hasValue = false;
    let serial = 0;
    let revokedLocally = false;
    let priorStatus = realtime.status;
    const available = () => listeners.size > 0 && realtime.account === account && realtime.isForeground();
    const groupRevoked = () => !!group && (realtime.isRevoked(group) || revokedLocally);
    const clear = () => { clearTimeout(timer); timer = undefined; };
    const done = (ok: boolean) => { finished?.(ok); finished = undefined; completion = undefined; };

    function reset() {
      clear();
      request?.abort();
      request = undefined;
      dirty = undefined;
      hasValue = false;
      current = undefined;
      serial++;
      done(false);
    }

    function delay() {
      const normal = Math.min(...[...listeners].map(l => l.interval));
      if (realtime.status === 'CONNECTED' && type === 'typing') return Infinity;
      const interval = realtime.status === 'CONNECTED' && !failures ? 120000 : normal;
      return sleep(interval, failures);
    }

    function schedule(ms: number) {
      clear();
      if (available() && !request && !groupRevoked() && Number.isFinite(ms)) timer = setTimeout(run, ms);
    }

    function invalidate(full = false, message?: string, eventAt?: number) {
      if (!available() || groupRevoked()) return Promise.resolve(true);
      const wasDirty = !!dirty;
      dirty ??= fresh();
      dirty.full ||= full;
      dirty.eventAt ??= eventAt;
      if (message) dirty.messages.add(message);
      if (dirty.messages.size > 24) { dirty.full = true; dirty.messages.clear(); }
      if (!completion) completion = new Promise<boolean>(resolve => { finished = resolve; });
      if (!request && !wasDirty) schedule(75);
      return completion;
    }

    async function run() {
      timer = undefined;
      if (!available() || groupRevoked()) { done(false); return; }
      const loader = listeners.values().next().value?.load;
      if (!loader) { done(false); return; }
      const work = dirty ?? { ...fresh(), full: type === 'room' && realtime.status === 'CONNECTED' };
      dirty = undefined;
      const controller = new AbortController();
      request = controller;
      const version = ++serial;
      let ok = false;
      if (work.eventAt !== undefined) metrics.eventRequests++;
      try {
        const value = await loader({ signal: controller.signal, full: work.full,
          messages: [...work.messages] });
        if (version !== serial || controller.signal.aborted || !available() || groupRevoked()) return;
        if (type === 'chat-summary' && Array.isArray(value)) {
          realtime.confirmMembership(value.map((item: {groupId: string}) => item.groupId));
        }
        current = value;
        hasValue = true;
        failures = 0;
        listeners.forEach(l => l.update(value));
        realtime.metrics.refreshes++;
        if (work.eventAt !== undefined) {
          metrics.eventSyncSamples++;
          metrics.eventToSubscriberMs += Date.now() - work.eventAt;
        }
        ok = true;
      } catch (error) {
        if (version !== serial || controller.signal.aborted || !available()) return;
        failures++;
        if (type === 'room' && group && [403, 404].includes(permission(error) ?? 0)) {
          realtime.revokeGroup(group);
          return;
        }
        if (group && permission(error) === 401) {
          hasValue = false;
          current = undefined;
          revokedLocally = true;
        }
        listeners.forEach(l => l.error(error));
      } finally {
        if (version === serial) {
          request = undefined;
          if (dirty) schedule(75);
          else { done(ok); schedule(delay()); }
        }
      }
    }

    function hint(value: Hint) {
      if (value === 'session') {
        reset();
        epoch = realtime.generation;
        revokedLocally = false;
        listeners.forEach(l => l.error(revoked));
        invalidate(true);
        return;
      }
      if (epoch !== realtime.generation || !available()) {
        if (value === 'state') reset();
        return;
      }
      if (value === 'state') {
        const state = realtime.status;
        if (state === 'CONNECTED' && priorStatus !== state && type === 'typing' && group) {
          reset();
          listeners.forEach(l => l.update(realtime.typingUsers(group)));
        } else if (state !== priorStatus && !request && !dirty) {
          schedule(state === 'FALLBACK_POLLING' ? 1500 : delay());
        }
        priorStatus = state;
        if (dirty && !request && timer === undefined) schedule(75);
        return;
      }
      if (value === 'reconcile') {
        if (type === 'typing') return;
        return invalidate(true).then(ok => { if (!ok) throw new Error('REST reconciliation incomplete'); });
      }
      if (value === 'typing') {
        if (type === 'typing' && group && realtime.status === 'CONNECTED') {
          listeners.forEach(l => l.update(realtime.typingUsers(group)));
        }
        return;
      }
      if (value.eventType === 'group.access.revoked' && group === value.groupId) {
        reset();
        revokedLocally = true;
        listeners.forEach(l => l.error(revoked));
        return;
      }
      if (type === 'chat-summary' && value.eventType === 'group.access.revoked') {
        const retained = Array.isArray(current)
          ? current.filter((item: {groupId: string}) => item.groupId !== value.groupId) : [];
        reset();
        listeners.forEach(l => l.update(retained));
        return queue(true);
      }
      if (type === 'chat-summary' && (value.eventType.startsWith('message.') || value.eventType.startsWith('chat.')
        || value.eventType.startsWith('group.'))) return queue();
      if (type === 'notification-badge' && (value.eventType === 'badge.updated' || value.eventType.startsWith('notification.'))) return queue();
      if (type === 'inbox' && value.eventType.startsWith('notification.')) return queue();
      if (type !== 'room' || group !== value.groupId) return;
      if (value.eventType === 'group.membership.updated') {
        if (!realtime.isRevoked(group)) {
          revokedLocally = false;
          return queue(true);
        }
      }
      if (value.eventType === 'chat.read.updated') return queue(true);
      if (value.eventType.startsWith('message.') || value.eventType === 'reaction.updated') {
        return queue(false, value.eventType === 'message.created' ? undefined : value.resourceId);
      }
    }

    function queue(full = false, id?: string) {
      if (dirty || request) realtime.metrics.coalesced++;
      void invalidate(full, id, Date.now());
    }

    const unsubscribe = realtime.subscribe(hint);
    return {
      attach(listener: Listener) {
        listeners.add(listener);
        if (available() && !groupRevoked()) {
          if (hasValue) listener.update(current);
          else invalidate();
        }
        return () => {
          listeners.delete(listener);
          if (!listeners.size) {
            reset();
            unsubscribe();
            resources.delete(key);
          }
        };
      },
      invalidate,
      diagnostics: () => ({ scheduled: Number(timer !== undefined), cached: Number(hasValue), subscribers: listeners.size }),
    };
  }

  return {
    singleFlight,
    diagnostics() {
      const counts = { activeTimers: 0, cachedResources: 0, subscribers: 0 };
      for (const resource of resources.values()) {
        const { scheduled, cached, subscribers } = resource.diagnostics();
        counts.activeTimers += scheduled;
        counts.cachedResources += cached;
        counts.subscribers += subscribers;
      }
      return { ...metrics, ...counts, activeResources: resources.size };
    },
    refreshResource(key: string) { return resources.get(key)?.invalidate() ?? Promise.resolve(false); },
    attach(key: string, listener: Listener) {
      let resource = resources.get(key);
      if (!resource) { resource = create(key); resources.set(key, resource); }
      return resource.attach(listener);
    },
  };
}
