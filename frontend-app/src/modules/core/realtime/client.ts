import { Client } from '@stomp/stompjs';
import { Realtime, websocketUrl, type OpenWire } from '../../../../../frontend-web/src/modules/core/realtime/transport';
import { AppState } from 'react-native';
import { API_BASE_URL, authStorage, subscribeMobileAuth } from '../../auth/api/authApi';

function credentials() {
  const userId = authStorage.getUser()?.id;
  const token = authStorage.getToken();
  return userId && token ? { userId, token, session: userId + ':' + authStorage.sessionEpoch() } : undefined;
}
const refresh = () => authStorage.refreshAccessToken();
function attach() {
  const update = () => realtime.sync(AppState.currentState === 'active');
  const auth = subscribeMobileAuth(update);
  const app = AppState.addEventListener('change', state => realtime.sync(state === 'active', true));
  update();
  return () => { auth(); app.remove(); realtime.sync(false); };
}

const endpoint = process.env.EXPO_PUBLIC_REALTIME_ENABLED === 'true' ? websocketUrl(API_BASE_URL, process.env.EXPO_PUBLIC_REALTIME_URL) : undefined;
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
export type { Hint, RealtimeEvent } from '../../../../../frontend-web/src/modules/core/realtime/transport';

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
