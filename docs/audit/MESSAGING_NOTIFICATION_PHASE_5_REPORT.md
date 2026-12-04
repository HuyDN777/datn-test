# Finora Phase 5 - Web and Mobile Realtime Integration

Verification date 30 November 2026. Local environment with Chromium, Spring Boot, and an isolated PostgreSQL database.

## 1. Executive summary

Web and Expo share the session state machine, event parser, resource scheduler, and history reconciliation. One authenticated foreground runtime has one active STOMP connection and one personal subscription. REST continues to authorize reads, provide UI snapshots, and process writes. In a virtual-clock idle workload, polling fell by 97.22%. Device verification and performance limits are recorded below.

## 2. Architecture before and after

Phase 2 already had request sharing, query and scope caches, cursor pagination, and focus/mount refresh. Frequent refreshes were driven by REST timers. Phase 5 gives the application root ownership of the connection, routes invalidations into the existing polling entry points, and shares resource reads across subscribers. The existing queryCache, useQueryRevalidation, app navigation, and financial refresh policies remain in use for their respective resources.

| Data source | Audited consumers | Phase 2 / fallback cadence | Healthy realtime |
| --- | --- | --- | --- |
| GET /groups/chat-summary | Web GroupManagementScreen, Mobile GroupScreen and FloatingChatIcons, chat previews and group unread | Web 10-15 s; Mobile 4-15 s | One shared summary per account, event-driven refresh and 120 s safety |
| GET /groups/{id}/messages/history and message detail | Web group room, Mobile group room and floating chat | Web 2.5 s; Mobile 3.5-4 s | Open rooms read head on change. Historical updates use message detail when needed. Cursor pagination stays available |
| GET /groups/{id}/typing | Web composer and two Mobile composers | Web 2.5 s; Mobile fallback 3 s for the new indicator | STOMP plus local expiry. No periodic typing GET |
| GET /notifications/badge | Web NotificationDropdown and NotificationScreen, Mobile HomeHeader and Profile | 30 s | One shared badge, event-driven refresh and 120 s safety |
| GET /notifications | Open Web dropdown and NotificationScreen, Mobile NotificationsScreen | 30 s | Event-driven refresh with an open inbox, plus 120 s safety and manual refresh |
| Financial caches and timers | Existing screens and utilities | Per-module policy | Existing policy |

## 3. Connection manager

Both platform adapters use @stomp/stompjs 7.5 with native WebSocket. The application root attaches one lifecycle listener set. A reference count and microtask absorb StrictMode mount/unmount replay. Old sockets close before new sockets open, and a ticket fences old callbacks. The endpoint defaults to /ws/realtime on the API origin, with WS for HTTP and WSS for HTTPS. JWT is carried only in the STOMP CONNECT Authorization header. The sole subscription is /user/queue/realtime.

## 4. State machine

DISCONNECTED waits for credentials. CONNECTING has a 7 s handshake timeout. AUTH_REFRESHING shares the existing REST refresh. SYNCING waits for subscribed resource snapshots. CONNECTED takes effect after successful reconciliation. FALLBACK_POLLING covers loss and failed reconciliation. Network reconnect uses exponential backoff with jitter capped at 30 s. Heartbeats are negotiated at 10 s with tolerance of three beats. Policy rejection puts the credential into fallback; refresh or a changed credential can start another attempt. SUSPENDED stops network work when the runtime goes inactive.

## 5. Event routing

The v1 parser checks version, name, scope, UUIDs, timestamp format and ephemeral payload. Event IDs use an LRU with 2,048 entries. IDs and timestamps are never used as replay cursors. Snapshots are authoritative even when frames arrive out of order.

| Events | Outcome |
| --- | --- |
| message.created | Refresh open room head and chat summary |
| message.updated, message.deleted, message.recalled, reaction.updated | Reconcile open room head and fetch affected message outside the head. Message changes also refresh summary |
| chat.read.updated, chat.summary.updated | Reconcile open room read receipts for read events, and refresh summary |
| notification.created, notification.read.updated, notification.deleted, notification.bulk.updated | Refresh badge and inbox if subscribed |
| badge.updated | Refresh badge |
| group.membership.updated | Refresh summary and matching open room |
| group.access.revoked | Revoke scoped state and cancel in-flight access; remove the group from UI and summary |
| typing.started, typing.stopped, presence.updated | Update bounded, group-scoped in-memory state |

## 6. Cache invalidation

A fixed 75 ms window starts on the first hint. Resource loads are single-flight per account and scope. A hint during a request sets dirty work and queues a follow-up. Subscriber disposal, session changes and revocation cancel affected requests. Serial and generation checks fence late data. Transient errors retain the last successful snapshot. A revoke also invalidates in-flight summary and filters late group-list responses. Chat summary hydrates the name, avatar, preview and unread state without reading each room.

## 7. Chat synchronization

The REST cursor is opaque. The list merges by server message ID, ordered by createdAt and id. A normal head sync preserves previously loaded history. Edits, recall, deletion and reaction outside the head use the existing scoped message endpoint. A 404 from that endpoint removes the item. Recovery searches at most four pages (200 messages) and preserves or replaces the verified range according to anchor availability. The local room view is capped at 400 messages. Existing scroll anchoring and visibility-based read receipts continue to drive pagination and reads.

Creation remains a REST write. A single draft reuses its Idempotency-Key across automatic or user retry. Confirmed response and event converge on the same message ID in either order. Scope checks fence a response after revoke or session change.

## 8. Notification synchronization

Badge reads use the Phase 2 badge endpoint and retain the backend unread value. Inbox refresh is conditional on a subscriber. Bulk operations coalesce up to one refresh per relevant resource per batch, without one request per notification. Local mutation flows keep their existing UX and revalidate affected data.

## 9. Typing and presence

The client publishes groupId and typing to /app/chat/typing. Continuous keystrokes can renew after 2.5 s. Inactivity sends stop after 1.6 s. Local entries expire after about 6.5 s if stop is lost. Room exit, send, revoke and suspend clear typing. Web uses the existing indicator. Mobile uses the existing composer placeholder to display one or more member names while the field is empty. Presence is stored by group and user, with an unknown result when no current information exists. It does not generate read receipts or add a screen.

## 10. JWT refresh and session lifecycle

Web REST and STOMP share a refresh promise, with cross-tab Web Locks where supported. Mobile uses the same authStorage refresh as authFetch. CONNECT reads the current access token. Proactive refresh reconnects with fresh credentials. Web epoch and Mobile epoch, serialized persisted-session writes, and scoped cache reset fence account change and logout. REST refresh rejection at 400, 401 or 403 follows existing session expiry handling. Connectivity errors preserve the session.

## 11. Polling policy

Healthy sessions keep only 120 s safety for active durable resources and no scheduled typing reads. Fallback resumes previous cadences after a grace period of about 1.5 s, with backoff if REST also fails. Subscriber disposal removes its resource timer. Manual revalidation remains available. Both clients default to REST when their flag is unset.

## 12. Reconnect and recovery

Each adapter sends SUBSCRIBE and installs its callback before the first snapshot. Summary, badge, subscribed inbox and open room reconcile over REST. Invalidation arriving during recovery schedules a follow-up before the affected resource reports completion. PostgreSQL relay loss may drop events while STOMP remains healthy, so the safety timer provides eventual reconciliation. The Phase 4 Simple Broker has no subscription receipt. Server-side subscription registration can race the initial REST snapshot and the safety read covers that gap. If an anchor cannot be found within the bounded history scan, the view resets to the verified range and offers the returned cursor to continue.

## 13. Web lifecycle

Visibility, focus, online/offline, same-tab auth changes and cross-tab storage updates feed the root manager. A hidden tab or offline page suspends. Returning to the foreground initiates reconnect and reconciliation. Route changes only replace observers. Tabs have independent sockets.

## 14. Mobile lifecycle

Expo AppState active controls foreground reconnect. Background and inactive close transport and stop resource polling. Network switching while active relies on native socket close or heartbeat timeout. Navigation changes which resources have subscribers. Installing the Expo bundle verifies module resolution and transpilation. Native runtime behavior requires further device verification.

## 15. Modified files

- Web root and Vite proxy, package manifests, core/realtime, core/utils/restPolling.ts, core/api/api.ts and sessionSignal.ts, auth API, group API and useChatHistory, GroupManagementScreen, notification API, NotificationDropdown and NotificationScreen.
- Mobile root, package manifests, core/realtime, auth API, group API and restPolling, useChatHistory, GroupScreen, FloatingChatIcons, notification API and NotificationsScreen.
- tests/realtime/client.test.mjs exercises the shared transport, router, history, scheduler and benchmark.
- Phase 4 backend and V77-V80 did not require Phase 5 changes.

## 16. Benchmark

Virtual time, 120 seconds per scenario after startup. Each client subscribes to a Web room, typing, chat summary at 15 s and badge. Baseline uses disabled realtime at Phase 2 cadences. Phase 5 keeps 120 s safety for three durable resources. Counts are loader calls, corresponding to periodic REST reads for this scenario.

| Clients | Phase 2 reads/min | Phase 5 reads/min | Reduction |
| ---: | ---: | ---: | ---: |
| 10 | 540 | 15 | 97.22% |
| 50 | 2,700 | 75 | 97.22% |
| 100 | 5,400 | 150 | 97.22% |
| 200 | 10,800 | 300 | 97.22% |

Chromium headless against the local production Vite preview, loopback Spring Boot and PostgreSQL, two Web sessions, 50-message head, 12 serial sends. Nearest-rank percentiles in milliseconds. The sample includes 12 distinct server IDs and no duplicate rendered messages.

| Interval | P50 | P95 | P99 |
| --- | ---: | ---: | ---: |
| Chat POST start to visible receiver DOM | 248 | 278 | 278 |
| Frame to history response completion | 122 | 192 | 192 |
| History response completion to visible DOM | 73 | 95 | 95 |
| Frame to visible DOM | 199 | 217 | 217 |
| POST acknowledgement to visible DOM | 215 | 226 | 226 |

The production POST-start-to-DOM P95 of 278 ms is an upper bound on commit-to-UI in that run. The development Vite run measured 1897 ms for that same upper bound. Exact database commit time and commit-to-frame were not instrumented. A single direct notification INSERT reached the browser inbox in 612 ms from starting the fixture process, including process startup. That sample excludes the Phase 3 business-to-outbox queue path. In the full production functional run the receiving page recorded 40 parsed event frames and 77 REST requests including app bootstrap, navigation, recovery and inbox reads.

A separate two-tab production run delivered eight concurrently posted chat messages with two history requests on the receiving tab during the measured burst. The focused client test also sends 40 distinct badge frames during a read. Two simultaneous UI subscribers receive the same initial and follow-up values from two loader calls total. Session diagnostics capture opened and active sockets, active subscriptions, reconnect count and elapsed time, frames, duplicates, invalid frames, fallback and resync time. Resource diagnostics capture event-triggered loads, coalescing, time to subscriber callback, active timers, resource/subscriber count and cache entries. These are local counters without credentials, message bodies or financial data.

SQL statements/minute, network bytes/minute and CPU/RAM were not instrumented. The scenario does not measure 10-200 real sockets, broad multi-group traffic, reconnect storms or repeated native lifecycle changes.

## 17. Regression

Seven shared-client tests passed using `node --experimental-transform-types --test tests/realtime/client.test.mjs`. They cover transport uniqueness and stale callbacks, expired credentials and policy rejection, batched invalidation and revoke, cursor bounds, head-only reads, missed-frame recovery and background cleanup, and idle benchmark targets.

Fifty-seven related Java tests passed against isolated PostgreSQL using Surefire reports. Coverage includes Phase 1 message authorization, attachment access and idempotency, Phase 2 history/summary and badge, Phase 3 notification worker policies and recovery, and Phase 4 gateway security, session and restart tests. This run targeted messaging and notifications.

Production Web build, Mobile TypeScript and Android Expo export with realtime enabled passed. Web repository-wide lint reports existing findings. Focused Web lint and direct Mobile ESLint for the realtime core and data hooks reported no errors. The Expo lint wrapper attempted to scaffold lint for the Mobile project, then rejected its ESLint setup; temporary scaffold changes were removed.

## 18. Browser and device verification

Chromium tested two authenticated Web sessions against the Phase 4 gateway. Observed one subscription per socket, delivery from a REST writer and from the real Web composer into the second Web session, sender deduplication, typing start/stop, short network loss and rejoin, route changes on an existing socket, expired-access refresh with one POST, and active REST fallback when the WebSocket was rejected. Verified inbox insert, badge updates, mark-all, delete, group removal, loss of room access, and logout socket closure. A separate production run confirmed a reply in the opposite direction and edit, recall and deletion of a message loaded by cursor outside the current head.

Physical Android, iOS and emulator tests are **NOT TESTED** in this Windows environment. This includes Web-to-Mobile delivery, Mobile-to-Web delivery, lock/unlock, Wi-Fi to mobile data, native back navigation and native socket/timer stability. Device validation remains required before enabling the native flag for users.

| Requested checks | Evidence and status |
| --- | --- |
| 1-5, connection ownership, StrictMode, route changes and logout | Passed in browser and shared transport verification. |
| 6-8, account changes and refresh | Account generation and stale callback isolation passed in shared tests. Concurrent browser startup and a stale access credential produced one refresh POST and one socket. End-to-end account switch UI was not separately exercised. |
| 9-10, cross-platform delivery | NOT TESTED on a native device. |
| 11-16, room isolation and message ordering | Same-room browser delivery and post-revoke isolation passed. Duplicate event ID and sender UI dedup passed. Both REST/frame order permutations and out-of-order frame timing were not explicitly injected in the browser. |
| 17-21, history and permissions | Out-of-head edit/recall/delete and revoke passed in browser. Historical anchor bound passed in the shared test. Reaction and read-receipt backend regression ran. Browser pixel-level scroll anchoring and read-visibility behavior were not separately instrumented. |
| 22-27, notifications | Browser create/badge/mark-all/delete and shared badge-burst coalescing passed. Reading on Web and observing the result on native Mobile is NOT TESTED. |
| 28-36, recovery | Short offline recovery and unavailable-gateway fallback passed in Chromium. Backend restart and relay behavior ran in the Phase 4 PostgreSQL suite. Shared client tests cover dropped signal with live socket, missing anchor and dirty work during refresh. Long offline recovery was not separately tested with a real client. |
| 37-40, Mobile runtime | NOT TESTED on Android or iOS. |

## 19. Remaining risks

Safety runs every 120 seconds for active healthy resources and provides eventual repair if gateway or PostgreSQL delivery drops a frame. Deep history outside the recovered range can be reloaded via cursor. Timing measurements and fallback behavior are scoped to the local Web environment; device performance and fleet load remain unverified.

## 20. Rollback

Web and Mobile have independent flags. Web uses VITE_REALTIME_ENABLED=true and optional VITE_REALTIME_URL. Mobile uses EXPO_PUBLIC_REALTIME_ENABLED=true and optional EXPO_PUBLIC_REALTIME_URL. The backend uses its existing APP_REALTIME_ENABLED flag. The client flags are resolved at build time. Set the affected flag to false and rebuild that bundle to return to REST polling. The backend gateway can remain available for the other client. Production proxy must forward WebSocket upgrade on /ws/realtime. This work stopped at local verification.

## 21. Phase 6 proposal

Add Expo Push for background and terminated-app delivery. Manage push tokens by device and revoke on logout. Reuse notification IDs for deduplication and route a tap through authorized REST loads. Verify permission changes, delivery, tap handling and logout on real Android and iOS devices.
