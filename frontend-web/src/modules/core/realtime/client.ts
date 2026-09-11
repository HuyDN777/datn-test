import { Client } from '@stomp/stompjs';
import { Realtime, websocketUrl, type OpenWire } from './transport';
import { getWebAccessToken } from '../api/sessionSignal';
import { refreshAccessToken } from '../api/api';
import { getStoredUser, getWebSessionEpoch } from '../../auth/api/authApi';

function credentials() {
  const userId = getStoredUser()?.id;
  const token = getWebAccessToken();
  return userId && token ? { userId, token, session: userId + ':' + getWebSessionEpoch() } : undefined;
}
const refresh = refreshAccessToken;
function attach() {
  const update = () => realtime.sync(!document.hidden && navigator.onLine);
  const focus = () => realtime.sync(!document.hidden && navigator.onLine, true);
  update();
  const handlers = [
    [window, 'finora:session', update],
    [window, 'online', focus], [window, 'offline', update], [window, 'focus', focus],
    [document, 'visibilitychange', focus],
  ] as const;
  handlers.forEach(([target, event, listener]) => target.addEventListener(event, listener));
  return () => {
    handlers.forEach(([target, event, listener]) => target.removeEventListener(event, listener));
    realtime.sync(false);
  };
}

const endpoint = import.meta.env.VITE_REALTIME_ENABLED === 'true' ? websocketUrl(import.meta.env.VITE_API_URL || '/api/v1', import.meta.env.VITE_REALTIME_URL, window.location.origin) : undefined;
const open: OpenWire | undefined = endpoint ? (token, handlers) => {
  const client = new Client({
    brokerURL: endpoint,
    connectHeaders: { Authorization: 'Bearer ' + token },
    connectionTimeout: 7000,
    reconnectDelay: 0,
    heartbeatIncoming: 10000,
    heartbeatOutgoing: 10000,
    heartbeatToleranceMultiplier: 3,
    discardWebsocketOnCommFailure: true,
    onConnect: () => {
      client.subscribe('/user/queue/realtime', frame => handlers.event(frame.body));
      handlers.subscribed();
    },
    onStompError: handlers.rejected,
    onWebSocketClose: event => handlers.closed(event.code),
  });
  client.activate();
  return {
    close: () => client.deactivate({ force: true }),
    typing: (groupId, typing) => client.publish({
      destination: '/app/chat/typing',
      body: JSON.stringify({ groupId, typing }),
    }),
  };
} : undefined;

export const realtime = new Realtime(open, credentials, refresh);
export type { Hint, RealtimeEvent } from './transport';

let users = 0;
let dispose: (() => void) | undefined;
export function mountRealtime() {
  users++;
  queueMicrotask(() => {
    if (users && !dispose) dispose = attach();
  });
  return () => {
    users--;
    queueMicrotask(() => {
      if (!users && dispose) { dispose(); dispose = undefined; }
    });
  };
}
