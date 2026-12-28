const ONLINE_SESSION_KEY = "esto_online_room_session";

function normalizeApiBase(value) {
  const raw = String(value || "").replace(/\/$/, "");
  let url;
  try { url = new URL(raw); } catch { return null; }
  const secure = url.protocol === "https:";
  const loopback = url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!secure && !loopback) || url.username || url.password) return null;
  return url.toString().replace(/\/$/, "");
}

export function saveOnlineRoomSession(session, storage = globalThis.sessionStorage) {
  if (!storage || !session) return false;
  const apiBase = normalizeApiBase(session.apiBase);
  const value = {
    apiBase,
    roomCode: String(session.roomCode || "").toUpperCase(),
    playerId: String(session.playerId || ""),
    token: String(session.token || "")
  };
  if (!apiBase || !/^[A-Z0-9]{6}$/.test(value.roomCode) || !value.playerId || !value.token) {
    throw new TypeError("Invalid multiplayer room session");
  }
  storage.setItem(ONLINE_SESSION_KEY, JSON.stringify(value));
  return true;
}

export function loadOnlineRoomSession(storage = globalThis.sessionStorage) {
  if (!storage) return null;
  const raw = storage.getItem(ONLINE_SESSION_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    const apiBase = normalizeApiBase(value?.apiBase);
    if (!value || typeof value !== "object" || !apiBase ||
        !/^[A-Z0-9]{6}$/.test(String(value.roomCode || "")) ||
        !String(value.playerId || "") || !String(value.token || "")) {
      storage.removeItem(ONLINE_SESSION_KEY);
      return null;
    }
    return {
      apiBase,
      roomCode: String(value.roomCode),
      playerId: String(value.playerId),
      token: String(value.token)
    };
  } catch {
    storage.removeItem(ONLINE_SESSION_KEY);
    return null;
  }
}

export function clearOnlineRoomSession(storage = globalThis.sessionStorage) {
  if (!storage) return;
  storage.removeItem(ONLINE_SESSION_KEY);
}
