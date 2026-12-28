# ESTO CHOMAL 3D — Multiplayer backend (staging scaffold)

This directory is an isolated Cloudflare Worker + Durable Object backend. It is intentionally separate from the existing static Pages game. The existing `main` branch and live Pages deployment are not changed by this work.

## Current scope

- Room creation with 2–4 player capacity.
- Six-character room codes.
- Join lobby with a one-time random reconnect token and a 60-second reconnect grace period.
- Automatic client reconnect with bounded exponential backoff.
- Server-side reconnect expiry tracked by Durable Object alarms; expired seats remain reserved for the current match but cannot re-authenticate.
- Game actions require unique action IDs and the current room revision; duplicate and stale actions are rejected.
- Durable Object SQLite persistence for room and lobby state.
- Hibernatable WebSocket connections.
- Authenticated lobby snapshots and ready-state updates; the persisted room host can start only after every joined player is ready.
- Host ownership is stored in Durable Object SQLite. If the current host disconnects, authority transfers to the oldest remaining online player; the UI updates from the authoritative `hostPlayerId` snapshot.
- Authenticated WebSocket messages are capped at 60 per player per 10 seconds; game actions have an additional limit of 8 per player per 5 seconds. Excess traffic receives a rate-limit error and the socket is closed.
- A room caps concurrent WebSocket connections at 16 to limit unauthenticated socket exhaustion.
- Server-authoritative start, cowrie roll and legal token-move validation using the existing `ChomalGame` rules module.
- Browser lobby controls for creating/joining rooms, readiness, host start and live player roster.
- Browser client synchronization for authoritative roll and move snapshots.
- Game state is persisted in the room Durable Object and broadcast after each accepted action.

## Endpoints

- `GET /health`
- `POST /api/rooms` — JSON: `{"playerCount":2|3|4}`
- `POST /api/rooms/:CODE/join` — JSON: `{"displayName":"Guest"}`
- `GET /api/rooms/:CODE` — public lobby snapshot containing player IDs, display names, join times, ready flags and avatar presets only; account IDs and private avatar storage keys are not exposed.
- `GET /api/rooms/:CODE/ws` — WebSocket; first frame must be `{"type":"auth","token":"..."}`
- Game-action packets include `actionId` and `expectedRevision`; the server rejects duplicate IDs (`DUPLICATE_ACTION`) and stale revisions (`STALE_REVISION`).
- Authenticated WebSocket messages: `{"type":"ping"}`, `{"type":"ready","ready":true|false}`, `{"type":"start_game"}` (host only; all joined players must be ready), `{"type":"game_action","action":{"type":"roll"}}`, and `{"type":"game_action","action":{"type":"move","tokenId":0,"pair":false}}`.

The join response contains a bearer-like reconnect token. Store it only in session storage on the client; never put it in URLs, analytics, or logs. The token is stored hashed in Durable Object SQLite.

## Required Cloudflare binding

Bind a SQLite-backed Durable Object namespace named `GAME_ROOMS` to the exported class `GameRoom`. Add the first SQLite class migration for `GameRoom`. Configure `ALLOWED_ORIGINS` with the exact game origin(s), comma-separated. Do not use a wildcard origin in production.

## Security / production gates

- Current room-scoped WebSocket rate limits and connection caps are baseline abuse controls, not global per-IP edge protection. Configure Cloudflare WAF/Rate Limiting for room creation, join and handshake endpoints before public launch.
- Add room expiry/cleanup alarms and reconnect-token rotation/revocation plus a guest identity policy.
- Host migration is implemented for an unexpected host disconnect; it does not migrate a finished/abandoned match to a new room or reassign the disconnected seat.
- Add load/abuse tests for distributed IPs, unauthenticated connection floods and sustained long-running sessions.
- Add robust integration tests for the Durable Object, including simultaneous joins, capacity races, invalid tokens, reconnect, WebSocket hibernation and malicious packets.
- Verify rule parity for every special-case sequence before public matchmaking.
- Runtime tests cover simultaneous joins, room capacity, invalid-token paths, reconnect expiry, host migration, message-rate enforcement and match lifecycle; WebSocket hibernation and distributed edge abuse still require separate validation.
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

## Persistent accounts and player profiles

The Worker now includes:
- Email/password registration and login (passwords are PBKDF2-HMAC-SHA-256 hashed; raw passwords are never stored).
- Google Identity Services credential verification against Google's published signing keys and the configured Web Client ID.
- 30-day opaque bearer sessions stored as SHA-256 hashes in D1; the browser keeps the session token in `sessionStorage`.
- D1-backed display name and avatar preset metadata.
- Browser-local JPG, PNG or WebP profile-photo storage in IndexedDB (3 MB maximum); photos persist on the same browser/device only and are not synced to other players or devices.
- No R2 bucket or payment method is required for profile photos in this zero-billing-risk configuration.
- Player account name and avatar metadata are included in room rosters when a signed-in player joins. Guest room joins remain supported.
- Email login attempts are throttled after repeated failures.

### One-time Cloudflare setup

Run these commands from `multiplayer/worker/` after `npx wrangler login`:

```bash
npx wrangler d1 create esto-chomal-accounts
```

Copy the D1 database UUID returned by Wrangler into `database_id` in `wrangler.jsonc` (replace `REPLACE_WITH_D1_DATABASE_ID`). Create a Google OAuth **Web application** client in Google Cloud Console, add the game origin to its Authorized JavaScript origins, and set the same client ID in the Worker `GOOGLE_CLIENT_ID` variable and the in-game Google Web Client ID field.

Apply the schema and deploy the isolated Worker:

```bash
npx wrangler d1 migrations apply esto-chomal-accounts --remote
npx wrangler deploy
```

No R2 bucket is used. Uploaded profile photos stay in the browser IndexedDB; D1 stores account metadata, and the Durable Object retains room membership and game state separately.

### Account security limitations before public launch

- Email ownership verification and password-reset email flow are not implemented yet.
- Add stronger per-IP throttling, session revocation controls and scheduled expired-session cleanup before broad public release.
- Configure a restrictive Google OAuth consent screen and authorized origins.
- Keep the D1 database ID and bucket names environment-specific; never commit API tokens or service credentials.
- Profile photo upload is limited by MIME type, file signature and 3 MB size; add malware scanning and image re-encoding before a large public launch.


# Android Termux local multiplayer test

This test runs the Worker locally on the Android device. It does **not** deploy to Cloudflare and does not touch the production Pages site or `main` branch.

## Requirements

- Android with Termux (prefer the F-Droid/GitHub Termux build).
- The repository checked out locally at branch `multiplayer-dev`.
- Two independent browser contexts. Chrome + Firefox is easiest; two Chrome tabs may share session storage and are not a reliable two-player test.

## 1. Install tools in Termux

From the repository root:

```bash
pkg update -y
pkg upgrade -y
pkg install -y git nodejs-lts python
node --version
npm --version
```

If you have not cloned the private repository yet, use your authenticated GitHub access to download/clone it. Do not paste a GitHub token into chat or commit it into the repository.

## 2. Install Wrangler locally

```bash
cd esto-chomal-3d/multiplayer/worker
npm install --save-dev wrangler
```

This creates local npm metadata in your checkout. It does not deploy anything.

## 3. Initialize local D1 schema

```bash
npx wrangler d1 migrations apply esto-chomal-accounts-local --local --config wrangler.local.jsonc
```

The local configuration uses a dummy D1 ID only as a local binding identifier. It is not a real Cloudflare database ID.

## 4. Start the local Worker

Keep this Termux session running:

```bash
npx wrangler dev --local --ip 127.0.0.1 --port 8787 --config wrangler.local.jsonc
```

Check the health endpoint from a second Termux session:

```bash
curl http://127.0.0.1:8787/health
```

Expected shape: `{"ok":true,"service":"esto-chomal-multiplayer","version":2}`.

## 5. Serve the game locally

Open a second Termux session and run from the repository root:

```bash
cd esto-chomal-3d
python -m http.server 4173 --bind 127.0.0.1
```

Open `http://127.0.0.1:4173/` in Chrome. In the game's account/multiplayer settings, set the shared Worker URL to:

```
http://127.0.0.1:8787
```

Use a separate browser app/profile for Player 2, open the same local game URL, and join the same room code. If the browser refuses the local HTTP/WebSocket connection, stop: do not switch to the production Worker. Report the exact console/network error so the local origin and secure-context behavior can be adjusted.

## 6. What this validates

- Local Worker startup and `/health`.
- Room create/join and 2-player lobby behavior.
- WebSocket connection and lobby broadcasts.
- Game actions and server-authoritative state synchronization, subject to the app's current implementation.

## Important limitations

- D1 data is local emulation data and can be reset; this is not Cloudflare production storage. Browser IndexedDB avatars remain local to that browser profile.
- Google sign-in is not configured in this local profile. Test guest rooms first; email/password can be tested after confirming local D1 migrations work.
- A single Android device with two browser apps is a functional smoke test, not a true network/device latency test. It does not prove cross-device behavior.
- Do not run `wrangler deploy`, `wrangler d1 migrations apply ... --remote`, or edit `wrangler.jsonc` for this test.
- The production `main` branch and live Pages site remain untouched.
