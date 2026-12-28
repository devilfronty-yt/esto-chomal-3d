import { DurableObject } from "cloudflare:workers";
import { ChomalGame } from "../../../js/game-logic.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
const ROOM_CODE = /^[A-Z0-9]{6}$/;
const MAX_PLAYERS = 4;
const MAX_ROOM_SOCKETS = 16;
const MESSAGE_RATE_LIMIT = 60;
const MESSAGE_RATE_WINDOW_MS = 10_000;
const ACTION_RATE_LIMIT = 8;
const ACTION_RATE_WINDOW_MS = 5_000;

const SESSION_DAYS = 30;
const PASSWORD_ITERATIONS = 210000;
const AVATAR_MAX_BYTES = 3 * 1024 * 1024;
const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
let googleKeysCache = null;
let googleKeysExpiry = 0;

function b64urlDecode(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
function b64urlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
async function hmacSign(value, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64urlEncode(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))));
}
async function hashPassword(password, salt) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: b64urlDecode(salt), iterations: PASSWORD_ITERATIONS, hash: "SHA-256" }, material, 256);
  return b64urlEncode(new Uint8Array(bits));
}
async function verifyGoogleCredential(token, clientId) {
  if (!clientId || typeof token !== "string" || token.length > 10000) throw new Error("GOOGLE_LOGIN_NOT_CONFIGURED");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("INVALID_GOOGLE_CREDENTIAL");
  const header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  if (header.alg !== "RS256" || !header.kid) throw new Error("INVALID_GOOGLE_CREDENTIAL");
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") throw new Error("INVALID_GOOGLE_ISSUER");
  if (claims.aud !== clientId || !claims.email || claims.email_verified !== true || claims.exp * 1000 <= Date.now()) throw new Error("INVALID_GOOGLE_CLAIMS");
  if (!googleKeysCache || googleKeysExpiry < Date.now()) {
    const response = await fetch(GOOGLE_JWKS_URL);
    if (!response.ok) throw new Error("GOOGLE_KEYS_UNAVAILABLE");
    const body = await response.json();
    googleKeysCache = body.keys || [];
    googleKeysExpiry = Date.now() + 5 * 60 * 1000;
  }
  const jwk = googleKeysCache.find((key) => key.kid === header.kid && key.use === "sig");
  if (!jwk) throw new Error("GOOGLE_SIGNING_KEY_NOT_FOUND");
  const publicKey = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, b64urlDecode(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!valid) throw new Error("INVALID_GOOGLE_SIGNATURE");
  return { email: claims.email.toLowerCase(), name: String(claims.name || claims.given_name || "Player").slice(0, 40), googleSub: claims.sub, picture: claims.picture || null };
}
async function issueSession(env, userId) {
  const raw = randomHex(32);
  const tokenHash = await sha256(raw);
  const expiresAt = Date.now() + SESSION_DAYS * 86400000;
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").bind(tokenHash, userId, expiresAt, Date.now()).run();
  return { token: raw, expiresAt };
}
async function getSession(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || token.length > 256) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare("SELECT u.id, u.email, u.display_name, u.avatar_key, u.avatar_preset, u.created_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?").bind(tokenHash, Date.now()).first();
  return row || null;
}
function publicProfile(row) {
  return { id: row.id, email: row.email, displayName: row.display_name, avatarKey: row.avatar_key || null, avatarPreset: row.avatar_preset || "avatar-01", createdAt: row.created_at };
}


function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}
function randomHex(bytes = 16) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map((v) => v.toString(16).padStart(2, "0")).join("");
}
function makeRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return [...bytes].map((v) => alphabet[v % alphabet.length]).join("");
}
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((v) => v.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    return { "access-control-allow-origin": origin, "access-control-allow-methods": "GET,POST,PATCH,OPTIONS", "access-control-allow-headers": "content-type,authorization", "vary": "Origin" };
  }
  return {};
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (url.pathname === "/health" && request.method === "GET") return json({ ok: true, service: "esto-chomal-multiplayer", version: 2 }, 200, cors);

    if (request.method === "POST" && url.pathname === "/api/auth/register") {
      if (!env.DB) return json({ error: "AUTH_DATABASE_NOT_CONFIGURED" }, 503, cors);
      const body = await request.json().catch(() => null);
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      const displayName = String(body?.displayName || "").trim().slice(0, 24);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10 || password.length > 128 || !displayName) return json({ error: "INVALID_REGISTRATION" }, 400, cors);
      const existing = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
      if (existing) return json({ error: "EMAIL_ALREADY_REGISTERED" }, 409, cors);
      const userId = randomHex(16), salt = randomHex(16);
      const passwordHash = await hashPassword(password, b64urlEncode(new TextEncoder().encode(salt)));
      await env.DB.prepare("INSERT INTO users (id,email,display_name,password_hash,password_salt,avatar_preset,created_at) VALUES (?,?,?,?,?,'avatar-01',?)").bind(userId,email,displayName,passwordHash,b64urlEncode(new TextEncoder().encode(salt)),Date.now()).run();
      const session = await issueSession(env,userId);
      return json({ profile: { id:userId,email,displayName,avatarKey:null,avatarPreset:"avatar-01",createdAt:Date.now() }, ...session },201,cors);
    }

    if (request.method === "POST" && url.pathname === "/api/auth/login") {
      if (!env.DB) return json({ error: "AUTH_DATABASE_NOT_CONFIGURED" },503,cors);
      const body = await request.json().catch(()=>null);
      const email=String(body?.email||"").trim().toLowerCase(), password=String(body?.password||"");
      if(!email || password.length>128) return json({error:"INVALID_CREDENTIALS"},401,cors);
      const attempt=await env.DB.prepare("SELECT failures,locked_until FROM auth_attempts WHERE email=?").bind(email).first();
      if(attempt?.locked_until>Date.now()) return json({error:"LOGIN_TEMPORARILY_LOCKED"},429,cors);
      const row=await env.DB.prepare("SELECT * FROM users WHERE email=?").bind(email).first();
      const candidate=row?.password_hash ? await hashPassword(password,row.password_salt) : "";
      if(!row || !row.password_hash || candidate!==row.password_hash) {
        const failures=(attempt?.failures||0)+1;
        const lockedUntil=failures>=8?Date.now()+15*60*1000:0;
        await env.DB.prepare("INSERT INTO auth_attempts (email,failures,locked_until,updated_at) VALUES (?,?,?,?) ON CONFLICT(email) DO UPDATE SET failures=excluded.failures,locked_until=excluded.locked_until,updated_at=excluded.updated_at").bind(email,failures,lockedUntil,Date.now()).run();
        return json({error:lockedUntil?"LOGIN_TEMPORARILY_LOCKED":"INVALID_CREDENTIALS"},401,cors);
      }
      await env.DB.prepare("DELETE FROM auth_attempts WHERE email=?").bind(email).run();
      const session=await issueSession(env,row.id);
      return json({profile:publicProfile(row),...session},200,cors);
    }

    if (request.method === "POST" && url.pathname === "/api/auth/google") {
      if (!env.DB) return json({ error: "AUTH_DATABASE_NOT_CONFIGURED" },503,cors);
      try {
        const body=await request.json().catch(()=>null);
        const identity=await verifyGoogleCredential(body?.credential,env.GOOGLE_CLIENT_ID);
        let row=await env.DB.prepare("SELECT * FROM users WHERE google_sub=? OR email=?").bind(identity.googleSub,identity.email).first();
        if(row && row.google_sub && row.google_sub!==identity.googleSub) return json({error:"GOOGLE_ACCOUNT_CONFLICT"},409,cors);
        if(!row) {
          const userId=randomHex(16);
          await env.DB.prepare("INSERT INTO users (id,email,display_name,google_sub,avatar_preset,created_at) VALUES (?,?,?,?,?,?)").bind(userId,identity.email,identity.name,identity.googleSub,"avatar-01",Date.now()).run();
          row=await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(userId).first();
        } else if(!row.google_sub) {
          await env.DB.prepare("UPDATE users SET google_sub=? WHERE id=?").bind(identity.googleSub,row.id).run();
          row.google_sub=identity.googleSub;
        }
        const session=await issueSession(env,row.id);
        return json({profile:publicProfile(row),...session},200,cors);
      } catch(error) { return json({error:error.message||"GOOGLE_LOGIN_FAILED"},401,cors); }
    }

    if (request.method === "GET" && url.pathname === "/api/profile/me") {
      const user=await getSession(request,env);
      if(!user) return json({error:"UNAUTHORIZED"},401,cors);
      return json({profile:publicProfile(user)},200,cors);
    }

    if (request.method === "PATCH" && url.pathname === "/api/profile/me") {
      const user=await getSession(request,env);
      if(!user) return json({error:"UNAUTHORIZED"},401,cors);
      const body=await request.json().catch(()=>null);
      const name=body?.displayName===undefined?user.display_name:String(body.displayName).trim().slice(0,24);
      const preset=body?.avatarPreset===undefined?user.avatar_preset:String(body.avatarPreset);
      const clearAvatar=body?.clearAvatar===true;
      if(!name || !/^avatar-(0[1-9]|1[0-2])$/.test(preset)) return json({error:"INVALID_PROFILE"},400,cors);
      await env.DB.prepare("UPDATE users SET display_name=?,avatar_preset=?,avatar_key=CASE WHEN ? THEN NULL ELSE avatar_key END WHERE id=?").bind(name,preset,clearAvatar?1:0,user.id).run();
      const updated=await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(user.id).first();
      return json({profile:publicProfile(updated)},200,cors);
    }

    if (request.method === "POST" && url.pathname === "/api/profile/avatar") {
      const user=await getSession(request,env);
      if(!user) return json({error:"UNAUTHORIZED"},401,cors);
      if(!env.AVATARS) return json({error:"AVATAR_STORAGE_NOT_CONFIGURED"},503,cors);
      const type=request.headers.get("content-type")||"";
      const ext=({"image/jpeg":"jpg","image/png":"png","image/webp":"webp"})[type];
      if(!ext) return json({error:"UNSUPPORTED_IMAGE_TYPE"},415,cors);
      const declaredSize=Number(request.headers.get("content-length")||0);
      if(declaredSize>AVATAR_MAX_BYTES) return json({error:"AVATAR_SIZE_LIMIT"},413,cors);
      const data=await request.arrayBuffer();
      if(data.byteLength<16 || data.byteLength>AVATAR_MAX_BYTES) return json({error:"AVATAR_SIZE_LIMIT"},413,cors);
      const bytes=new Uint8Array(data);
      const valid=ext==="jpg" ? bytes[0]===0xff&&bytes[1]===0xd8 : ext==="png" ? bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47 : bytes[0]===0x52&&bytes[1]===0x49&&bytes[2]===0x46&&bytes[3]===0x46&&String.fromCharCode(...bytes.slice(8,12))==="WEBP";
      if(!valid) return json({error:"INVALID_IMAGE_FILE"},400,cors);
      const key=user.id+"/"+randomHex(12)+"."+ext;
      await env.AVATARS.put(key,data,{httpMetadata:{contentType:type}});
      await env.DB.prepare("UPDATE users SET avatar_key=? WHERE id=?").bind(key,user.id).run();
      return json({avatarKey:key},201,cors);
    }

    if (request.method === "GET" && url.pathname.startsWith("/api/profile/avatar/")) {
      let key;
      try { key=decodeURIComponent(url.pathname.slice("/api/profile/avatar/".length)); } catch { return json({error:"AVATAR_NOT_FOUND"},404,cors); }
      if(!env.AVATARS || !key || key.includes("..")) return json({error:"AVATAR_NOT_FOUND"},404,cors);
      const object=await env.AVATARS.get(key);
      if(!object) return json({error:"AVATAR_NOT_FOUND"},404,cors);
      return new Response(object.body,{headers:{...cors,"content-type":object.httpMetadata?.contentType||"application/octet-stream","cache-control":"public, max-age=86400","x-content-type-options":"nosniff"}});
    }

    if (request.method === "POST" && url.pathname === "/api/auth/logout") {
      const header=request.headers.get("Authorization")||"";
      const token=header.startsWith("Bearer ")?header.slice(7):"";
      if(token && env.DB) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
      return json({ok:true},200,cors);
    }


    if (request.method === "POST" && url.pathname === "/api/rooms") {
      const body = await request.json().catch(() => null);
      if (!body || ![2, 3, 4].includes(Number(body.playerCount || 4))) return json({ error: "INVALID_PLAYER_COUNT" }, 400, cors);
      const roomCode = makeRoomCode();
      const stub = env.GAME_ROOMS.getByName(roomCode);
      const result = await stub.fetch("https://room.internal/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ roomCode, playerCount: Number(body.playerCount || 4) })
      });
      if (!result.ok) return json({ error: "ROOM_CREATE_FAILED" }, 500, cors);
      return json(await result.json(), 201, cors);
    }

    const joinMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/join$/);
    if (request.method === "POST" && joinMatch) {
      const roomCode = joinMatch[1];
      const body = await request.json().catch(() => null);
      const displayName = String(body?.displayName || "Guest").trim().slice(0, 20);
      if (!displayName) return json({ error: "INVALID_DISPLAY_NAME" }, 400, cors);
      const stub = env.GAME_ROOMS.getByName(roomCode);
      const accountUser = await getSession(request, env);
      const result = await stub.fetch("https://room.internal/join", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName, account: accountUser ? { userId: accountUser.id, avatarKey: null, avatarPreset: accountUser.avatar_preset } : null })
      });
      return new Response(result.body, { status: result.status, headers: { ...JSON_HEADERS, ...cors } });
    }

    const roomMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})$/);
    if (request.method === "GET" && roomMatch) {
      const stub = env.GAME_ROOMS.getByName(roomMatch[1]);
      const result = await stub.fetch("https://room.internal/snapshot");
      return new Response(result.body, { status: result.status, headers: { ...JSON_HEADERS, ...cors } });
    }

    const wsMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/ws$/);
    if (request.method === "GET" && wsMatch) {
      if (request.headers.get("Upgrade") !== "websocket") return json({ error: "WEBSOCKET_UPGRADE_REQUIRED" }, 426, cors);
      const origin = request.headers.get("Origin");
      const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((v) => v.trim()).filter(Boolean);
      if (!origin || !allowed.includes(origin)) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, cors);
      const stub = env.GAME_ROOMS.getByName(wsMatch[1]);
      return stub.fetch(new Request("https://room.internal/connect", request));
    }

    return json({ error: "NOT_FOUND" }, 404, cors);
  }
};

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          code TEXT NOT NULL,
          player_limit INTEGER NOT NULL,
          status TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          state_json TEXT NOT NULL,
          host_player_id TEXT
        );
        CREATE TABLE IF NOT EXISTS player_rate_limits (
          rate_key TEXT PRIMARY KEY,
          window_started INTEGER NOT NULL,
          request_count INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS players (
          player_id TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          joined_at INTEGER NOT NULL,
          ready INTEGER NOT NULL DEFAULT 0,
          user_id TEXT,
          avatar_key TEXT,
          avatar_preset TEXT NOT NULL DEFAULT 'avatar-01',
          online INTEGER NOT NULL DEFAULT 0,
          reconnect_deadline INTEGER,
          reconnect_expired INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS processed_actions (
          action_id TEXT PRIMARY KEY,
          player_id TEXT NOT NULL,
          processed_at INTEGER NOT NULL,
          resulting_revision INTEGER NOT NULL
        );
      `);
      try { this.ctx.storage.sql.exec("ALTER TABLE room ADD COLUMN host_player_id TEXT"); } catch {}
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/create" && request.method === "POST") return this.create(await request.json());
    if (url.pathname === "/join" && request.method === "POST") return this.join(await request.json());
    if (url.pathname === "/snapshot") return this.snapshot();
    if (url.pathname === "/connect" && request.headers.get("Upgrade") === "websocket") return this.connect();
    return json({ error: "NOT_FOUND" }, 404);
  }

  create({ roomCode, playerCount }) {
    const existing = this.ctx.storage.sql.exec("SELECT id FROM room WHERE id = 1").toArray()[0];
    if (existing) return json({ error: "ROOM_ALREADY_EXISTS" }, 409);
    const initial = { schema: 1, phase: "LOBBY", revision: 0, currentTurn: null, game: null };
    this.ctx.storage.sql.exec(
      "INSERT INTO room (id, code, player_limit, status, created_at, state_json, host_player_id) VALUES (1, ?, ?, 'LOBBY', ?, ?, NULL)",
      roomCode, playerCount, Date.now(), JSON.stringify(initial)
    );
    return json({ roomCode, playerLimit: playerCount, status: "LOBBY" }, 201);
  }

  async join({ displayName, account = null }) {
    // Hash outside the transaction, then re-check capacity and insert in one
    // synchronous transaction so concurrent joins cannot overfill a room.
    const playerId = randomHex(8);
    const token = randomHex(24);
    const tokenHash = await sha256(token);
    const joined = this.ctx.storage.transactionSync(() => {
      const room = this.ctx.storage.sql.exec("SELECT player_limit, status FROM room WHERE id = 1").toArray()[0];
      if (!room) return { ok: false, code: "ROOM_NOT_FOUND", status: 404 };
      if (room.status !== "LOBBY") return { ok: false, code: "ROOM_ALREADY_STARTED", status: 409 };
      const count = this.ctx.storage.sql.exec("SELECT COUNT(*) AS count FROM players").one().count;
      if (count >= room.player_limit) return { ok: false, code: "ROOM_FULL", status: 409 };
      this.ctx.storage.sql.exec(
        "INSERT INTO players (player_id, display_name, token_hash, joined_at, ready, user_id, avatar_key, avatar_preset) VALUES (?, ?, ?, ?, 0, ?, ?, ?)",
        playerId, displayName, tokenHash, Date.now(), account?.userId || null, account?.avatarKey || null, account?.avatarPreset || "avatar-01"
      );
      this.ctx.storage.sql.exec(
        "UPDATE room SET host_player_id = COALESCE(host_player_id, ?) WHERE id = 1",
        playerId
      );
      return { ok: true };
    });
    if (!joined.ok) return json({ error: joined.code }, joined.status);
    this.broadcast({ type: "lobby_update", snapshot: this.snapshotData() });
    return json({ roomCode: this.roomCode(), playerId, displayName, token, note: "Store this token securely; it is required to reconnect." }, 201);
  }

  loadRoom() {
    return this.ctx.storage.sql.exec("SELECT code, player_limit, status, created_at, state_json, host_player_id FROM room WHERE id = 1").toArray()[0];
  }

  saveGame(game, status = "PLAYING", playerSeats = null) {
    const room = this.loadRoom();
    const current = JSON.parse(room.state_json);
    const next = { ...current, phase: game.phase, revision: (current.revision || 0) + 1, game: game.toJSON() };
    if (playerSeats) next.playerSeats = playerSeats;
    this.ctx.storage.sql.exec("UPDATE room SET status = ?, state_json = ? WHERE id = 1", status, JSON.stringify(next));
    return next;
  }

  startGame(requesterId) {
    const room = this.loadRoom();
    if (!room) return { ok: false, code: "ROOM_NOT_FOUND" };
    const current = JSON.parse(room.state_json);
    if (current.game) return { ok: false, code: "GAME_ALREADY_STARTED" };
    const players = this.ctx.storage.sql.exec("SELECT player_id, display_name, ready FROM players ORDER BY joined_at").toArray();
    if (players.length < 2) return { ok: false, code: "NEED_AT_LEAST_TWO_PLAYERS" };
    const hostPlayerId = room.host_player_id || players[0].player_id;
    if (hostPlayerId !== requesterId) return { ok: false, code: "HOST_ONLY" };
    if (players.some((player) => !player.ready)) return { ok: false, code: "PLAYERS_NOT_READY" };
    const count = players.length;
    const random = () => {
      const bytes = new Uint32Array(1);
      crypto.getRandomValues(bytes);
      return bytes[0] / 0x100000000;
    };
    const game = new ChomalGame({ mode: "local", playerCount: count, captureGate: true, powerTiles: true, random });
    const playerSeats = {};
    game.players.forEach((seat, index) => {
      seat.isAI = false;
      playerSeats[seat.id] = players[index].player_id;
    });
    this.saveGame(game, "PLAYING", playerSeats);
    return { ok: true };
  }

  applyGameAction(playerId, action, { actionId, expectedRevision } = {}) {
    const room = this.loadRoom();
    if (!room) return { ok: false, code: "ROOM_NOT_FOUND" };
    const state = JSON.parse(room.state_json);
    if (!state.game || room.status !== "PLAYING") return { ok: false, code: "GAME_NOT_STARTED" };
    if (typeof actionId !== "string" || !/^[A-Za-z0-9_-]{12,80}$/.test(actionId)) return { ok: false, code: "INVALID_ACTION_ID" };
    if (this.ctx.storage.sql.exec("SELECT action_id FROM processed_actions WHERE action_id = ?", actionId).toArray().length) return { ok: false, code: "DUPLICATE_ACTION" };
    if (!Number.isInteger(expectedRevision) || expectedRevision !== Number(state.revision || 0)) return { ok: false, code: "STALE_REVISION", revision: Number(state.revision || 0) };
    const game = ChomalGame.fromJSON(state.game, {
      random: () => {
        const bytes = new Uint32Array(1);
        crypto.getRandomValues(bytes);
        return bytes[0] / 0x100000000;
      }
    });
    const activeSeat = game.currentPlayer.id;
    if (state.playerSeats?.[activeSeat] !== playerId) return { ok: false, code: "NOT_YOUR_TURN" };
    if (!action || typeof action.type !== "string") return { ok: false, code: "INVALID_ACTION" };

    if (action.type === "roll") {
      if (game.phase !== "THROW") return { ok: false, code: "INVALID_PHASE" };
      const roll = game.rollCowries();
      const valid = game.getValidTokens();
      const pairs = game.getPairTokens();
      if (valid.length === 0 && pairs.length === 0) {
        game.nextTurn();
      } else {
        game.phase = "MOVE";
      }
      this.saveGame(game);
      return { ok: true, event: { type: "rolled", roll, validTokenIds: valid.map((t) => t.id), pairTokenIds: pairs.map((t) => t.id) } };
    }

    if (action.type === "move") {
      if (game.phase !== "MOVE") return { ok: false, code: "INVALID_PHASE" };
      const tokenId = Number(action.tokenId);
      if (!Number.isInteger(tokenId) || tokenId < 0 || tokenId > 3) return { ok: false, code: "INVALID_TOKEN" };
      const normal = game.getValidTokens().some((t) => t.id === tokenId);
      const paired = game.getPairTokens().some((t) => t.id === tokenId);
      const usePair = action.pair === true;
      if (usePair ? !paired : !normal) return { ok: false, code: "ILLEGAL_MOVE" };
      const result = usePair ? game.movePair(tokenId) : game.moveToken(tokenId);
      if (result.won) {
        game.phase = "WON";
        this.saveGame(game, "FINISHED");
      } else if (result.bonusTurn) {
        game.phase = "THROW";
        this.saveGame(game);
      } else {
        game.nextTurn();
        this.saveGame(game);
      }
      return { ok: true, event: { type: "moved", result: { ...result, captured: result.captured.map((t) => ({ id: t.id, playerId: t.playerId })) } } };
    }
    return { ok: false, code: "UNKNOWN_GAME_ACTION" };
  }

  recordProcessedAction(actionId, playerId) {
    const room = this.loadRoom();
    const revision = Number(JSON.parse(room.state_json).revision || 0);
    this.ctx.storage.sql.exec(
      "INSERT INTO processed_actions (action_id, player_id, processed_at, resulting_revision) VALUES (?, ?, ?, ?)",
      actionId, playerId, Date.now(), revision
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM processed_actions WHERE action_id IN (SELECT action_id FROM processed_actions ORDER BY processed_at DESC LIMIT -1 OFFSET 500)"
    );
  }

  roomCode() {
    const row = this.ctx.storage.sql.exec("SELECT code FROM room WHERE id = 1").toArray()[0];
    return row?.code || null;
  }

  snapshotData() {
    const room = this.ctx.storage.sql.exec("SELECT code, player_limit, status, created_at, state_json, host_player_id FROM room WHERE id = 1").toArray()[0];
    if (!room) return null;
    // Expose only fields required by the public lobby. Account identifiers and
    // private storage keys must never be broadcast to other room participants.
    const players = this.ctx.storage.sql.exec("SELECT player_id, display_name, joined_at, ready, avatar_preset, online, reconnect_deadline FROM players ORDER BY joined_at").toArray()
      .map((player) => ({ ...player, connectionStatus: player.online ? "online" : player.reconnect_expired ? "offline" : player.reconnect_deadline && Number(player.reconnect_deadline) > Date.now() ? "reconnecting" : "offline" }));
    return { roomCode: room.code, playerLimit: room.player_limit, status: room.status, createdAt: room.created_at, hostPlayerId: room.host_player_id || players[0]?.player_id || null, players, state: JSON.parse(room.state_json) };
  }

  snapshot() {
    const data = this.snapshotData();
    return data ? json(data) : json({ error: "ROOM_NOT_FOUND" }, 404);
  }

  connect() {
    if (this.ctx.getWebSockets().length >= MAX_ROOM_SOCKETS) return json({ error: "ROOM_CONNECTION_LIMIT" }, 429);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ authenticated: false, playerId: null });
    return new Response(null, { status: 101, webSocket: client });
  }

  consumeRateLimit(rateKey, limit, windowMs) {
    return this.ctx.storage.transactionSync(() => {
      const now = Date.now();
      const row = this.ctx.storage.sql.exec(
        "SELECT window_started, request_count FROM player_rate_limits WHERE rate_key = ?",
        rateKey
      ).toArray()[0];
      const active = row && now - Number(row.window_started) < windowMs;
      const count = active ? Number(row.request_count) : 0;
      if (count >= limit) return false;
      this.ctx.storage.sql.exec(
        "INSERT INTO player_rate_limits (rate_key, window_started, request_count) VALUES (?, ?, ?) ON CONFLICT(rate_key) DO UPDATE SET window_started = excluded.window_started, request_count = excluded.request_count",
        rateKey, active ? Number(row.window_started) : now, count + 1
      );
      return true;
    });
  }

  migrateHostIfNeeded(departingPlayerId = null) {
    const room = this.loadRoom();
    if (!room) return null;
    const currentHost = this.ctx.storage.sql.exec("SELECT host_player_id FROM room WHERE id = 1").toArray()[0]?.host_player_id || null;
    if (currentHost && currentHost !== departingPlayerId) return currentHost;
    const successor = this.ctx.storage.sql.exec(
      "SELECT player_id FROM players WHERE online = 1 AND player_id != ? ORDER BY joined_at, player_id LIMIT 1",
      departingPlayerId || ""
    ).toArray()[0]?.player_id || null;
    this.ctx.storage.sql.exec("UPDATE room SET host_player_id = ? WHERE id = 1", successor);
    return successor;
  }

  async scheduleReconnectExpiry() {
    const row = this.ctx.storage.sql.exec("SELECT MIN(reconnect_deadline) AS deadline FROM players WHERE online = 0 AND reconnect_expired = 0 AND reconnect_deadline IS NOT NULL").toArray()[0];
    if (row?.deadline) await this.ctx.storage.setAlarm(Number(row.deadline));
    else await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    this.ctx.storage.sql.exec("UPDATE players SET reconnect_expired = 1 WHERE online = 0 AND reconnect_expired = 0 AND reconnect_deadline IS NOT NULL AND reconnect_deadline <= ?", Date.now());
    const hostRow = this.ctx.storage.sql.exec(
      "SELECT r.host_player_id, p.online FROM room r LEFT JOIN players p ON p.player_id = r.host_player_id WHERE r.id = 1"
    ).toArray()[0];
    const hostBefore = hostRow?.host_player_id || null;
    const hostAfter = hostBefore && !hostRow.online ? this.migrateHostIfNeeded(hostBefore) : hostBefore;
    const snapshot = this.snapshotData();
    if (hostBefore !== hostAfter) this.broadcast({ type: "host_changed", hostPlayerId: hostAfter, snapshot });
    this.broadcast({ type: "presence_update", snapshot });
    await this.scheduleReconnectExpiry();
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > 4096) return this.sendError(ws, "INVALID_MESSAGE");
    let packet;
    try { packet = JSON.parse(message); } catch { return this.sendError(ws, "INVALID_JSON"); }
    const attachment = ws.deserializeAttachment() || { authenticated: false, playerId: null };

    if (!attachment.authenticated) {
      if (packet.type !== "auth" || typeof packet.token !== "string") return this.sendError(ws, "AUTH_REQUIRED");
      const tokenHash = await sha256(packet.token);
      const player = this.ctx.storage.sql.exec("SELECT player_id, display_name, reconnect_deadline, reconnect_expired FROM players WHERE token_hash = ?", tokenHash).toArray()[0];
      if (!player) return this.sendError(ws, "AUTH_FAILED");
      if (player.reconnect_expired || (player.reconnect_deadline && Number(player.reconnect_deadline) < Date.now())) return this.sendError(ws, "RECONNECT_EXPIRED");
      for (const existing of this.ctx.getWebSockets()) {
        const attached = existing.deserializeAttachment();
        if (attached?.authenticated && attached.playerId === player.player_id && existing !== ws) {
          try { existing.close(4001, "Replaced by reconnect"); } catch {}
        }
      }
      ws.serializeAttachment({ authenticated: true, playerId: player.player_id });
      this.ctx.storage.sql.exec("UPDATE players SET online = 1, reconnect_deadline = NULL, reconnect_expired = 0 WHERE player_id = ?", player.player_id);
      const previousHost = this.ctx.storage.sql.exec("SELECT host_player_id FROM room WHERE id = 1").toArray()[0]?.host_player_id || null;
      const currentHost = previousHost || this.migrateHostIfNeeded(null) || player.player_id;
      if (!previousHost) this.ctx.storage.sql.exec("UPDATE room SET host_player_id = ? WHERE id = 1", currentHost);
      const currentSnapshot = this.snapshotData();
      if (previousHost !== currentHost) this.broadcast({ type: "host_changed", hostPlayerId: currentHost, snapshot: currentSnapshot });
      ws.send(JSON.stringify({ type: "authenticated", playerId: player.player_id, snapshot: currentSnapshot, reconnected: Boolean(player.reconnect_deadline) }));
      this.broadcast({ type: "presence_update", snapshot: this.snapshotData() });
      await this.scheduleReconnectExpiry();
      return;
    }

    if (!this.consumeRateLimit(`message:${attachment.playerId}`, MESSAGE_RATE_LIMIT, MESSAGE_RATE_WINDOW_MS)) {
      this.sendError(ws, "RATE_LIMITED");
      try { ws.close(4429, "Message rate limit exceeded"); } catch {}
      return;
    }
    if (packet.type === "game_action" && !this.consumeRateLimit(`action:${attachment.playerId}`, ACTION_RATE_LIMIT, ACTION_RATE_WINDOW_MS)) {
      this.sendError(ws, "ACTION_RATE_LIMITED");
      try { ws.close(4429, "Game action rate limit exceeded"); } catch {}
      return;
    }
    if (packet.type === "ping") {
      ws.send(JSON.stringify({ type: "pong", at: Date.now() }));
      return;
    }
    if (packet.type === "start_game") {
      const result = this.startGame(attachment.playerId);
      if (!result.ok) return this.sendError(ws, result.code);
      this.broadcast({ type: "game_started", snapshot: this.snapshotData() });
      return;
    }
    if (packet.type === "game_action") {
      // State mutation, deduplication record, and retention pruning must commit together.
      const result = this.ctx.storage.transactionSync(() => {
        const applied = this.applyGameAction(attachment.playerId, packet.action, { actionId: packet.actionId, expectedRevision: packet.expectedRevision });
        if (applied.ok) this.recordProcessedAction(packet.actionId, attachment.playerId);
        return applied;
      });
      if (!result.ok) return this.sendError(ws, result.code, result.code, { revision: result.revision });
      this.broadcast({ type: "game_state", event: result.event, snapshot: this.snapshotData() });
      return;
    }
    if (packet.type === "ready" && typeof packet.ready === "boolean") {
      const room = this.loadRoom();
      if (!room || room.status !== "LOBBY") return this.sendError(ws, "LOBBY_CLOSED");
      this.ctx.storage.sql.exec("UPDATE players SET ready = ? WHERE player_id = ?", packet.ready ? 1 : 0, attachment.playerId);
      this.broadcast({ type: "lobby_update", snapshot: this.snapshotData() });
      return;
    }
    this.sendError(ws, "UNKNOWN_MESSAGE_TYPE");
  }

  async webSocketClose(ws) {
    const attachment = ws.deserializeAttachment() || {};
    if (attachment.authenticated && attachment.playerId) {
      const stillConnected = this.ctx.getWebSockets().some((socket) => {
        const current = socket.deserializeAttachment();
        return current?.authenticated && current.playerId === attachment.playerId;
      });
      if (!stillConnected) {
        this.ctx.storage.sql.exec("UPDATE players SET online = 0, reconnect_deadline = ? WHERE player_id = ?", Date.now() + 60000, attachment.playerId);
        const hostBefore = this.ctx.storage.sql.exec("SELECT host_player_id FROM room WHERE id = 1").toArray()[0]?.host_player_id || null;
        const hostAfter = hostBefore === attachment.playerId ? this.migrateHostIfNeeded(attachment.playerId) : hostBefore;
        const snapshot = this.snapshotData();
        if (hostBefore !== hostAfter) this.broadcast({ type: "host_changed", hostPlayerId: hostAfter, snapshot });
        this.broadcast({ type: "presence_update", snapshot });
        await this.scheduleReconnectExpiry();
      }
    }
    try { ws.close(); } catch {}
  }

  webSocketError(ws) {
    try { ws.close(1011, "WebSocket error"); } catch {}
  }

  sendError(ws, code, message = code, extra = {}) {
    try { ws.send(JSON.stringify({ type: "error", code, message, ...extra })); } catch {}
  }

  broadcast(packet) {
    const data = JSON.stringify(packet);
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment();
      if (attachment?.authenticated) {
        try { ws.send(data); } catch {}
      }
    }
  }
}
