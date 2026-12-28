import test from "node:test";
import assert from "node:assert/strict";
import {
  saveOnlineRoomSession,
  loadOnlineRoomSession,
  clearOnlineRoomSession
} from "../multiplayer/session-store.js";

function createStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
}

const validSession = {
  apiBase: "https://game.example.workers.dev/",
  roomCode: "AB12CD",
  playerId: "player-123",
  token: "opaque-reconnect-secret"
};

test("multiplayer room session survives a page reload through tab-scoped storage", () => {
  const storage = createStorage();
  assert.equal(saveOnlineRoomSession(validSession, storage), true);
  assert.deepEqual(loadOnlineRoomSession(storage), {
    ...validSession,
    apiBase: "https://game.example.workers.dev"
  });
});

test("invalid room session data is rejected and removed", () => {
  const storage = createStorage();
  storage.setItem("esto_online_room_session", JSON.stringify({
    apiBase: "javascript:alert(1)",
    roomCode: "not-a-room",
    playerId: "",
    token: ""
  }));
  assert.equal(loadOnlineRoomSession(storage), null);
  assert.equal(storage.getItem("esto_online_room_session"), null);
});

test("malformed session JSON is cleared without throwing", () => {
  const storage = createStorage();
  storage.setItem("esto_online_room_session", "{broken");
  assert.equal(loadOnlineRoomSession(storage), null);
  assert.equal(storage.getItem("esto_online_room_session"), null);
});

test("leaving a room clears the saved reconnect credential", () => {
  const storage = createStorage();
  saveOnlineRoomSession(validSession, storage);
  clearOnlineRoomSession(storage);
  assert.equal(loadOnlineRoomSession(storage), null);
});

test("invalid credentials cannot be persisted", () => {
  const storage = createStorage();
  assert.throws(() => saveOnlineRoomSession({ ...validSession, roomCode: "bad" }, storage), TypeError);
  assert.equal(loadOnlineRoomSession(storage), null);
});

test("plain HTTP is permitted only for loopback browser-test origins", () => {
  const storage = createStorage();
  saveOnlineRoomSession({ ...validSession, apiBase: "http://127.0.0.1:8787" }, storage);
  expectSession = loadOnlineRoomSession(storage);
  assert.equal(expectSession.apiBase, "http://127.0.0.1:8787");
  assert.throws(() => saveOnlineRoomSession({ ...validSession, apiBase: "http://game.example" }, storage), TypeError);
});
