# ESTO CHOMAL Multiplayer — Staging deployment status

Last updated: 2026-12-28

## Deployed staging resources

- Worker: `esto-chomal-multiplayer-staging`
- Endpoint: `https://esto-chomal-multiplayer-staging.nb858516.workers.dev`
- Worker version tag: `16a1e15d7a494186ac9b0d169735f522`
- Cloudflare deployment ID: `20e181e8-a5fb-4b22-b487-c2f490aa8d1f`
- Durable Object class: `GameRoom`
- Durable Object namespace ID: `2a2f3d435e7d48c5883f2ce9b1b252d0`
- Staging D1: `esto-chomal-accounts-staging`
- Staging D1 UUID: `4594f514-75d0-47ae-bf0f-6fa5520b434a`
- D1 migration `0001_auth.sql`: applied; verified tables `users`, `sessions`, and `auth_attempts` exist.
- Workers.dev subdomain: enabled; preview URLs disabled.
- Worker logs and traces: enabled.
- Allowed browser origin: `https://multiplayer-dev.esto-chomal-game.pages.dev` only.
- Google sign-in: intentionally disabled until a staging-specific Google Web Client ID is supplied.

## Verification status

Cloudflare API confirms the Worker deployment, its 100% active version, the D1 and Durable Object bindings, and the enabled workers.dev hostname.

The external HTTP health endpoint and WebSocket handshake have **not** yet been independently exercised from a browser/network client in this workflow. The Cloudflare API connector cannot make arbitrary outbound HTTP requests to the Worker URL, and the available web fetch could not reach the endpoint. Therefore do not treat `GET /health`, account registration, room creation, or cross-device WebSocket play as runtime-verified.

## Edge WAF limitation

No active DNS zones were returned for this Cloudflare account. A zone-level WAF/Rate Limiting rule cannot be attached to the shared `workers.dev` hostname. Do not claim global per-IP WAF protection is enabled.

To add edge protection, first attach an owned domain to this staging Worker (for example `api-staging.<owned-domain>`) and then create the endpoint-specific rate-limit rules described in `CLOUDFLARE-STAGING-RATE-LIMITS.md`. Until then, the Worker-level message/action limits and room socket cap remain the available abuse controls.

## Production isolation

- Production Pages project and `main` branch were not changed.
- Production Worker and production D1 were not modified.
- This staging deployment uses its own Worker, Durable Object namespace and D1 database.
