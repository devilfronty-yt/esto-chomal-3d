# ESTO CHOMAL 3D — Multiplayer backend (staging scaffold)

This directory is an isolated Cloudflare Worker + Durable Object backend. It is intentionally separate from the existing static Pages game. The existing `main` branch and live Pages deployment are not changed by this work.

## Current scope

- Room creation with 2–4 player capacity.
- Six-character room codes.
- Join lobby with a one-time random reconnect token.
- Durable Object SQLite persistence for room and lobby state.
- Hibernatable WebSocket connections.
- Authenticated lobby snapshots and ready-state updates.
- Server-authoritative start, cowrie roll and legal token-move validation using the existing `ChomalGame` rules module.
- Browser lobby controls for creating/joining rooms, readiness, host start and live player roster.
- Browser client synchronization for authoritative roll and move snapshots.
- Game state is persisted in the room Durable Object and broadcast after each accepted action.

## Endpoints

- `GET /health`
- `POST /api/rooms` — JSON: `{"playerCount":2|3|4}`
- `POST /api/rooms/:CODE/join` — JSON: `{"displayName":"Guest"}`
- `GET /api/rooms/:CODE`
- `GET /api/rooms/:CODE/ws` — WebSocket; first frame must be `{"type":"auth","token":"..."}`
- Authenticated WebSocket messages: `{"type":"ping"}`, `{"type":"ready","ready":true|false}`, `{"type":"start_game"}` (host only; all joined players must be ready), `{"type":"game_action","action":{"type":"roll"}}`, and `{"type":"game_action","action":{"type":"move","tokenId":0,"pair":false}}`.

The join response contains a bearer-like reconnect token. Store it only in session storage on the client; never put it in URLs, analytics, or logs. The token is stored hashed in Durable Object SQLite.

## Required Cloudflare binding

Bind a SQLite-backed Durable Object namespace named `GAME_ROOMS` to the exported class `GameRoom`. Add the first SQLite class migration for `GameRoom`. Configure `ALLOWED_ORIGINS` with the exact game origin(s), comma-separated. Do not use a wildcard origin in production.

## Security / production gates

- Add per-IP and per-room rate limits before public launch.
- Add abuse controls and room expiry/cleanup alarms.
- Add reconnect-token rotation/revocation and guest identity policy.
- Enforce room host ownership and lobby start rules.
- Add robust integration tests for the Durable Object, including simultaneous joins, capacity races, invalid tokens, reconnect, WebSocket hibernation and malicious packets.
- Verify rule parity for every special-case sequence before public matchmaking.
- Add integration tests for simultaneous joins, room capacity, invalid tokens, reconnect, WebSocket hibernation and malicious packets.
- Configure Workers Logs and Traces.
- Run load tests at 2, 4, 20, 100, then larger cohorts. A 10,000-concurrent-player target is a platform-wide load-test objective, not a guarantee of this scaffold or the Free plan.

## Critical integration note

The backend imports the shared `js/game-logic.js` module and uses it as the authoritative rules engine. The UI has an opt-in Online Multiplayer panel. Enter the deployed Worker URL in the panel before creating or joining a room. Online play remains unavailable on the live site until the Worker is deployed and the complete cross-device flow is tested.

## Deploy to a separate staging Worker

From `multiplayer/worker/` run:

```bash
npx wrangler deploy
```

The first deploy creates the SQLite-backed `GameRoom` Durable Object class using migration `v1`. Confirm the exact production game origin in `ALLOWED_ORIGINS` before deployment. The browser lobby requires the resulting `https://...workers.dev` URL in its Server URL field.

Do not change the existing Pages project or merge this branch into `main` until the two-device acceptance tests pass.
