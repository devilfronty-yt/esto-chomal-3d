# ESTO CHOMAL 3D — Multiplayer backend (staging scaffold)

This directory is an isolated Cloudflare Worker + Durable Object backend. It is intentionally separate from the existing static Pages game. The existing `main` branch and live Pages deployment are not changed by this work.

## Current scope

- Room creation with 2–4 player capacity.
- Six-character room codes.
- Join lobby with a one-time random reconnect token.
- Durable Object SQLite persistence for room and lobby state.
- Hibernatable WebSocket connections.
- Authenticated lobby snapshots and ready-state updates.
- Strictly no client-authoritative game moves yet: `game_action` returns `GAME_RULES_NOT_CONNECTED`.

## Endpoints

- `GET /health`
- `POST /api/rooms` — JSON: `{"playerCount":2|3|4}`
- `POST /api/rooms/:CODE/join` — JSON: `{"displayName":"Guest"}`
- `GET /api/rooms/:CODE`
- `GET /api/rooms/:CODE/ws` — WebSocket; first frame must be `{"type":"auth","token":"..."}`
- Authenticated WebSocket messages: `{"type":"ping"}`, `{"type":"ready","ready":true|false}`

The join response contains a bearer-like reconnect token. Store it only in session storage on the client; never put it in URLs, analytics, or logs. The token is stored hashed in Durable Object SQLite.

## Required Cloudflare binding

Bind a SQLite-backed Durable Object namespace named `GAME_ROOMS` to the exported class `GameRoom`. Add the first SQLite class migration for `GameRoom`. Configure `ALLOWED_ORIGINS` with the exact game origin(s), comma-separated. Do not use a wildcard origin in production.

## Security / production gates

- Add per-IP and per-room rate limits before public launch.
- Add abuse controls and room expiry/cleanup alarms.
- Add reconnect-token rotation/revocation and guest identity policy.
- Enforce room host ownership and lobby start rules.
- Implement the server-authoritative Chomal rules engine before accepting any move.
- Add integration tests for simultaneous joins, room capacity, invalid tokens, reconnect, WebSocket hibernation and malicious packets.
- Configure Workers Logs and Traces.
- Run load tests at 2, 4, 20, 100, then larger cohorts. A 10,000-concurrent-player target is a platform-wide load-test objective, not a guarantee of this scaffold or the Free plan.

## Critical integration note

The current browser game logic lives in `js/game-logic.js`. It contains the rules for cowrie rolls, capture gates, paired moves, shields, boosts, safe cells, bonus turns and finish order. Those rules must be ported into a deterministic server module and covered by parity tests against the browser engine before the frontend can switch to online mode. Do not wire the UI to this scaffold as a playable online game yet.
