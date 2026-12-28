const ONLINE_SESSION_KEY = "esto_online_room_session";

export function saveOnlineRoomSession(session, storage = globalThis.sessionStorage) {
  if (!storage || !session) return false;
  const value = {
    apiBase: String(session.apiBase || "").replace(/\/$/, ""),
    roomCode: String(session.roomCode || "").toUpperCase(),
    playerId: String(session.playerId || ""),
    token: String(session.token || "")
  };
  if (!/^https:\/\//i.test(value.apiBase) || !/^[A-Z0-9]{6}$/.test(value.roomCode) || !value.playerId || !value.token) {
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
    if (!value || typeof value !== "object" ||
        !/^https:\/\//i.test(String(value.apiBase || "")) ||
        !/^[A-Z0-9]{6}$/.test(String(value.roomCode || "")) ||
        !String(value.playerId || "") || !String(value.token || "")) {
      storage.removeItem(ONLINE_SESSION_KEY);
      return null;
    }
    return {
      apiBase: String(value.apiBase).replace(/\/$/, ""),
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
