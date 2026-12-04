import assert from 'node:assert/strict';
import test from 'node:test';
import { Realtime, parseEvent, websocketUrl } from '../../frontend-web/src/modules/core/realtime/transport.ts';
import { createResources } from '../../frontend-web/src/modules/core/realtime/resources.ts';
import { compareMessages, reconcileHistory } from '../../frontend-web/src/modules/core/realtime/history.ts';

const group = '00000000-0000-4000-8000-000000000010';
const ids = i => '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
function frame(type, seq, scope = 'GROUP') {
  return JSON.stringify({ schemaVersion: 1, eventType: type, eventId: ids(seq), occurredAt: new Date(0).toISOString(),
    scope, groupId: scope === 'GROUP' ? group : undefined, resourceId: ids(800 + seq), payload: {} });
}

const pump = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
const step = async (t, milliseconds) => { t.mock.timers.tick(milliseconds); await pump(); };
function fixture(enabled = true) {
  let login = { userId: 'a', session: 'a:1', token: 'test' };
  const wires = [];
  const client = new Realtime(enabled ? (_token, callbacks) => {
    const wire = { callbacks, closed: false, close: async () => { wire.closed = true; }, typing: () => {} };
    wires.push(wire);
    return wire;
  } : undefined, () => login, async () => {});
  return { client, wires, login: value => { login = value; } };
}

test('one active transport, old callbacks fenced, fallback, reconnect and logout', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const { client, wires, login } = fixture();
  const seen = [];
  client.subscribe(hint => { if (typeof hint === 'object') seen.push(hint); });
  client.sync(true);
  client.sync(true);
  client.sync(true, true);
  await pump();
  assert.equal(wires.length, 1);
  wires[0].callbacks.subscribed(); await pump();
  assert.equal(client.status, 'CONNECTED');
  wires[0].callbacks.event(frame('message.created', 1));
  wires[0].callbacks.event(frame('message.created', 1));
  assert.equal(seen.length, 1);
  wires[0].callbacks.closed(1006);
  assert.equal(client.status, 'FALLBACK_POLLING');
  await step(t, 2000);
  assert.equal(wires.length, 2);
  assert.equal(wires[0].closed, true);
  wires[0].callbacks.event(frame('message.created', 2));
  assert.equal(seen.length, 1);
  wires[1].callbacks.subscribed(); await pump();
  assert.equal(client.status, 'CONNECTED');
  client.sync(false); await pump();
  assert.equal(client.status, 'SUSPENDED');
  assert.equal(wires[1].closed, true);
  login({ userId: 'b', session: 'b:1', token: 'new' }); client.sync(true); await pump();
  assert.equal(wires.length, 3);
  login(undefined); client.sync(true); await pump();
  assert.equal(wires[2].closed, true);
  assert.equal(client.account, undefined);
});

test('expired JWT refreshes before CONNECT; policy rejection stays on REST for the same credential', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 20000 });
  const old = 'test.' + Buffer.from(JSON.stringify({ exp: 10 })).toString('base64url') + '.test';
  let login = { userId: 'a', session: 'a:1', token: old };
  let refreshes = 0;
  let connected = [];
  const client = new Realtime((token, handlers) => {
    connected.push({ token, handlers });
    return { close: async () => {}, typing() {} };
  }, () => login, async () => {
    refreshes++;
    login = { ...login, token: 'test.' + Buffer.from(JSON.stringify({ exp: 3600 })).toString('base64url') + '.test' };
  });
  client.sync(true); client.sync(true); await pump();
  assert.equal(refreshes, 1);
  assert.equal(connected.length, 1);
  assert.equal(connected[0].token, login.token);
  connected[0].handlers.rejected();
  await step(t, 60000);
  assert.equal(client.status, 'FALLBACK_POLLING');
  assert.equal(connected.length, 1);
  client.sync(false);
});

test('resource coalesces notifications and dirty work, and aborts an in-flight room on revoke', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const { client, wires } = fixture();
  client.sync(true); await pump();
  wires[0].callbacks.subscribed(); await pump();
  const polling = createResources(client);
  let starts = 0;
  const values = [];
  let settle;
  const load = () => { starts++; return new Promise(resolve => { settle = resolve; }); };
  const attach = () => polling.attach('notification-badge:a', { interval: 30000, load, update: value => values.push(value), error() {} });
  const off1 = attach(); const off2 = attach();
  await step(t, 75);
  assert.equal(starts, 1);
  let refreshDone = false;
  const manual = polling.refreshResource('notification-badge:a').then(ok => { refreshDone = ok; });
  for (let i = 1; i <= 40; i++) wires[0].callbacks.event(frame('badge.updated', i, 'USER'));
  settle(4); await pump(); await step(t, 75);
  assert.equal(starts, 2);
  assert.equal(refreshDone, false);
  settle(5); await manual;
  assert.equal(refreshDone, true);
  assert.deepEqual(values, [4, 4, 5, 5]);

  let signal; let roomResult;
  let errors = 0;
  const offRoom = polling.attach('room:a:' + group, {
    interval: 2500, load(r) { signal = r.signal; return new Promise(resolve => { roomResult = resolve; }); },
    update() { assert.fail('stale room must not be applied'); }, error() { errors++; },
  });
  await step(t, 75);
  wires[0].callbacks.event(frame('group.access.revoked', 99));
  assert.equal(signal.aborted, true);
  roomResult([]);
  await pump();
  assert.equal(errors, 1);
  assert.equal(client.isRevoked(group), true);
  offRoom(); off1(); off2(); client.sync(false);
});

test('recover a missing cursor anchor with bounded pages and a targeted historical mutation', async () => {
  const make = i => ({ id: ids(i), groupId: group, createdAt: String(i).padStart(5, '0') });
  let pages = 0;
  const result = await reconcileHistory({ signal: new AbortController().signal, full: true, messages: [ids(100)] },
    { active: true, paging: false, paged: true, lastHead: [ids(19)], oldest: ids(7), count: 50, rev: 0, cursor: 'old' },
    { page: async () => ({ items: [make(50 - pages++)], nextCursor: 'cursor' + pages }), message: async () => null });
  assert.equal(pages, 4);
  assert.equal(result.items.length, 4);
  assert.equal(result.cursor, 'cursor4');
  assert.equal(result.replace, true);
  assert.deepEqual(result.patches, [[ids(100), null]]);
  const exactSecond = { ...make(9), createdAt: '2026-11-30T10:00:00' };
  assert.ok(compareMessages(exactSecond, { ...make(2), createdAt: '2026-11-30T10:00:00.000004' }) < 0);
  assert.ok(compareMessages(exactSecond, { ...make(5), createdAt: '2026-11-30T10:00' }) > 0);
  assert.ok(parseEvent(frame('message.updated', 1)));
  assert.equal(parseEvent(frame('message.updated', 1, 'USER')), undefined);
  assert.equal(websocketUrl('/api/v1', undefined, 'https://finora.example'), 'wss://finora.example/ws/realtime');
  assert.equal(websocketUrl('http://localhost:8080/api/v1', 'wss://example/ws/realtime?token=x'), undefined);
});

test('a full snapshot does not request an older page for a head-only view with overlap', async () => {
  const message = { id: ids(4), groupId: group, createdAt: '2026-11-30T10:00:00' };
  let pages = 0;
  const snapshot = await reconcileHistory({ signal: new AbortController().signal, full: true, messages: [] },
    { active: true, paging: false, paged: false, lastHead: [ids(4), ids(2)], oldest: ids(2), count: 2, rev: 0, cursor: 'old' }, {
      page: async () => { pages++; return { items: [message], nextCursor: 'next' }; },
      message: async () => null,
    });
  assert.equal(pages, 1);
  assert.deepEqual(snapshot.items, [message]);
});

test('safety snapshot catches a dropped signal and polling stops in background', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const { client, wires } = fixture();
  const registry = createResources(client);
  let backendBadge = 0;
  const snapshots = [];
  const off = registry.attach('notification-badge:a', { interval: 30000,
    load: async () => backendBadge, update: value => snapshots.push(value), error() {} });
  client.sync(true); await pump();
  wires[0].callbacks.subscribed(); await step(t, 75);
  assert.deepEqual(snapshots, [0]);
  backendBadge = 2;
  await step(t, 119999);
  assert.deepEqual(snapshots, [0]);
  await step(t, 1);
  assert.deepEqual(snapshots, [0, 2]);
  client.sync(false);
  await step(t, 240000);
  assert.deepEqual(snapshots, [0, 2]);
  assert.equal(registry.diagnostics().activeTimers, 0);
  off();
  assert.equal(registry.diagnostics().activeResources, 0);
});

test('idle polling timer benchmark at 10/50/100/200 clients', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const size of [10, 50, 100, 200]) {
    const totals = [];
    for (const healthy of [false, true]) {
      let requests = 0;
      const cleanup = [];
      const clients = [];
      for (let i = 0; i < size; i++) {
        const { client, wires } = fixture(healthy);
        clients.push({ client, wires });
        client.sync(true);
        const registry = createResources(client);
        for (const [name, interval] of [['chat-summary:a',15000],['room:a:'+group,2500],
          ['typing:a:'+group,2500],['notification-badge:a',30000]]) {
          cleanup.push(registry.attach(name, { interval, load: async () => { requests++; return []; },
            update() {}, error() {} }));
        }
      }
      await pump();
      for (const { wires } of clients) wires[0]?.callbacks.subscribed();
      await step(t,75); await step(t,100);
      requests = 0;
      for (let at = 0; at < 120000; at += 250) await step(t,250);
      totals.push(requests / 2);
      cleanup.forEach(off => off());
      clients.forEach(({ client }) => client.sync(false));
      await pump();
    }
    const [baseline,realtime] = totals;
    const reduction = 100 * (1 - realtime / baseline);
    console.log('PHASE5_IDLE clients=' + size + ' baseline_req_min=' + baseline + ' realtime_req_min=' + realtime +
      ' reduction=' + reduction.toFixed(2) + '%');
    assert.ok(reduction >= 90);
  }
});
