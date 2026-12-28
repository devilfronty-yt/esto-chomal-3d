# ESTO CHOMAL 3D — Cloudflare staging edge-protection plan

**Status: design only.** This document does not create Cloudflare rules, change DNS, provision a database, or deploy a Worker.

## 1. Isolation model

- Staging Worker name: `esto-chomal-multiplayer-staging`.
- Staging D1 database name: `esto-chomal-accounts-staging` (must be created separately).
- Staging Durable Object namespace: created independently by the first staging Worker deployment; do not reuse production namespace bindings.
- Allowed browser origin: `https://multiplayer-dev.esto-chomal-game.pages.dev` only.
- Staging Worker config: `multiplayer/worker/wrangler.staging.jsonc`.
- Keep production Worker, production D1, production Durable Object namespace, Pages project and `main` branch out of this setup.

The D1 UUID in the staging config is deliberately a placeholder. Before deployment, create a separate D1 database and replace only the staging config's placeholder. Never copy the production D1 UUID into this file. Google sign-in remains disabled until a staging-specific Web Client ID is configured.

## 2. Important WAF hostname prerequisite

The existing Worker endpoint uses a `workers.dev` hostname. Cloudflare's WAF rate-limiting rules are configured on a zone hostname; they cannot be attached as custom zone rules to Cloudflare's shared `workers.dev` zone.

If edge WAF rate limiting is required, first attach the staging Worker to a dedicated subdomain in a DNS zone controlled by this account, for example `api-staging.<YOUR-OWNED-DOMAIN>`, using a Worker Custom Domain or route. Do not use the Pages `pages.dev` preview hostname as if it were an owned DNS zone. If no owned domain is available, retain Worker-side rate limits and connection caps; do not claim that zone WAF is protecting the `workers.dev` endpoint.

Cloudflare inspects the initial HTTP WebSocket upgrade request with WAF features, but does not inspect messages after the WebSocket is established. The existing Durable Object message/action rate limits therefore remain necessary.

## 3. Proposed zone-level rate-limit rules

Create these rules only after the staging API is reachable through the owned staging hostname. Start conservatively and monitor legitimate players before tightening.

| Rule | Match | Initial threshold | Action |
|---|---|---:|---|
| Room creation | `POST /api/rooms` | 10 requests / 60 seconds / source IP | Block for 60 seconds |
| Room join | `POST /api/rooms/<CODE>/join` | 20 requests / 60 seconds / source IP | Block for 30 seconds |
| WebSocket handshake | `GET /api/rooms/<CODE>/ws` with WebSocket Upgrade | 30 requests / 60 seconds / source IP | Block for 30 seconds |

Expression examples (use the expression editor when the plan exposes the required fields):

```text
(http.request.method eq "POST" and http.request.uri.path eq "/api/rooms")
```

```text
(http.request.method eq "POST"
 and starts_with(http.request.uri.path, "/api/rooms/")
 and ends_with(http.request.uri.path, "/join"))
```

```text
(http.request.method eq "GET"
 and starts_with(http.request.uri.path, "/api/rooms/")
 and ends_with(http.request.uri.path, "/ws")
 and any(http.request.headers["upgrade"][*] eq "websocket"))
```

Use source IP as the counter characteristic. If the account plan offers IP-with-NAT support, evaluate it to reduce false positives for families or players sharing one public IP. Confirm the dashboard supports the expression fields and chosen periods on the account's actual plan; Cloudflare feature availability and limits vary by plan. If the Free plan exposes only path matching and a 10-second period, create only the path-specific rules it supports and tune thresholds for that period—do not paste unsupported expressions.

The example thresholds are starting values, not measured safe limits. A shared household, school, mobile carrier NAT, or venue Wi-Fi can put several real players behind one IP. Observe real traffic and tune before enabling enforcement broadly.

## 4. Do not rate-limit normal gameplay traffic

- Do not apply a blanket limit to all requests on the Worker hostname.
- Do not block `GET /health` during monitoring.
- Do not rate-limit the static Pages game, assets, JavaScript modules, images, or audio.
- Do not add country blocks, broad bot challenges, or blanket WebSocket blocks.
- Do not challenge an established game session. WAF only sees the initial WebSocket upgrade; application-level message limits protect the live connection.
- Do not apply these rules to the production game hostname while staging acceptance is in progress.

## 5. Existing application-layer controls

The Worker currently enforces room-scoped controls independently of WAF:

- 60 authenticated WebSocket messages per player per 10 seconds.
- 8 game actions per player per 5 seconds.
- 16 concurrent WebSocket connections per room.
- Action IDs and expected revisions prevent duplicate and stale actions.
- Room host migration selects the oldest remaining online player.
- Reconnect grace is 60 seconds.

These controls are not a substitute for global edge protection. Cloudflare rate-limit counters are also not a single global counter across every data center; distributed traffic can spread across counters.

## 6. Staging acceptance gates

Before enabling the online game for public players:

1. Create the separate staging D1 database and verify its migrations.
2. Deploy only with `wrangler.staging.jsonc`; inspect the target Worker name and bindings before confirming deployment.
3. Attach a dedicated owned staging hostname if zone WAF protection is required.
4. Add the three endpoint-specific rules in staging first.
5. Verify normal room creation, 2–4 player joins, WebSocket upgrade, reconnect, host migration and a full match from two separate physical devices/networks.
6. Run controlled abuse tests for room-creation floods, join floods, handshake floods, malformed packets and reconnect storms.
7. Compare Cloudflare Security Events, Worker logs/traces and game success rates; lower thresholds only if legitimate traffic remains healthy.
8. Keep `main`, the production Pages project and the existing production Worker unchanged until explicit production approval.

## 7. Deployment commands (not executed)

From `multiplayer/worker/`, after provisioning the separate D1 database and replacing its UUID:

```bash
npx wrangler d1 create esto-chomal-accounts-staging
npx wrangler d1 migrations apply esto-chomal-accounts-staging --remote --config wrangler.staging.jsonc
npx wrangler deploy --config wrangler.staging.jsonc
```

Do not run these commands until staging deployment is explicitly approved. The first deployment provisions a separate Durable Object namespace for this Worker.
