import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../multiplayer/worker/src/index.js", import.meta.url), "utf8");
const client = await readFile(new URL("../multiplayer/client.js", import.meta.url), "utf8");

test("Worker requires a unique action ID and current room revision", () => {
  assert.match(worker, /INVALID_ACTION_ID/);
  assert.match(worker, /DUPLICATE_ACTION/);
  assert.match(worker, /STALE_REVISION/);
  assert.match(worker, /expectedRevision !== Number\(state\.revision \|\| 0\)/);
});

test("accepted game actions are recorded in the Durable Object deduplication table", () => {
  assert.match(worker, /CREATE TABLE IF NOT EXISTS processed_actions/);
  assert.match(worker, /INSERT INTO processed_actions/);
  assert.match(worker, /recordProcessedAction\(packet\.actionId, attachment\.playerId\)/);
  assert.match(worker, /OFFSET 500/);
});

test("reconnect grace is bounded to 60 seconds and expired credentials are rejected", () => {
  assert.match(worker, /Date\.now\(\) \+ 60000/);
  assert.match(worker, /reconnect_expired/);
  assert.match(worker, /RECONNECT_EXPIRED/);
  assert.match(worker, /async alarm\(\)/);
  assert.match(worker, /setAlarm\(Number\(row\.deadline\)\)/);
});

test("client reconnect uses bounded exponential backoff and stops after intentional leave", () => {
  assert.match(client, /scheduleReconnect\(\)/);
  assert.match(client, /Math\.min\(1000 \* \(2 \*\* this\.reconnectAttempts\), 8000, remaining\)/);
  assert.match(client, /if \(!intentional\) \{/);
  assert.match(client, /this\.reconnectDeadline = 0/);
});

test("client game actions carry a unique ID and the latest known revision", () => {
  assert.match(client, /crypto\.randomUUID\(\)/);
  assert.match(client, /expectedRevision: revision/);
  assert.match(client, /ROOM_REVISION_UNAVAILABLE/);
});

test("client refreshes authoritative snapshot after a stale revision response", () => {
  assert.match(client, /packet\.code === "STALE_REVISION"/);
  assert.match(client, /this\.getSnapshot\(\)/);
});

test("game state mutation and action deduplication are committed in one SQLite transaction", () => {
  assert.match(worker, /storage\.transactionSync\(\(\) => \{/);
  assert.match(worker, /if \(applied\.ok\) this\.recordProcessedAction/);
});

test("client starts a fresh reconnect window after an authenticated socket later drops", () => {
  assert.match(client, /if \(!this\.reconnectDeadline\) this\.reconnectDeadline = Date\.now\(\) \+ this\.reconnectWindowMs/);
  assert.match(client, /packet\.code === "RECONNECT_EXPIRED"/);
});


test("online frontend is isolated to the staging Worker", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(app, /STAGING_MULTIPLAYER_API = "https:\/\/esto-chomal-multiplayer-staging\.nb858516\.workers\.dev"/);
  assert.match(app, /apiBase !== STAGING_MULTIPLAYER_API/);
  assert.match(html, /value="https:\/\/esto-chomal-multiplayer-staging\.nb858516\.workers\.dev"/);
});

test("online moves and cowrie throws are sent to the authoritative server", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  const move = app.slice(app.indexOf("async function executeMove"), app.indexOf("game.phase = 'ANIMATING';", app.indexOf("async function executeMove")));
  assert.match(move, /onlineClient\.move\(tokenId, usePair\)/);
  assert.doesNotMatch(move, /game\.move(Token|Pair)\(/);
  const roll = app.slice(app.indexOf("async function handleThrow"), app.indexOf("game.phase = 'ANIMATING';", app.indexOf("async function handleThrow")));
  assert.match(roll, /onlineClient\.roll\(\)/);
  assert.doesNotMatch(roll, /game\.rollCowries\(\)/);
});

test("online turn ownership is checked and automatic rolls are disabled", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /playerSeats\?\.\[playerId\] !== onlinePlayerId/);
  assert.match(app, /function isOnlinePlayersTurn\(\)/);
  assert.match(app, /onlineMode && !isMyOnlineTurn/);
  assert.match(app, /function scheduleOnlineAutoRoll\(\) \{\s*\/\/ Online cowrie throws are always initiated by the active player\./);
});


test("mobile HTML removes the stray escaped newline and opts into safe-area viewport", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /viewport-fit=cover/);
  assert.equal(html.includes("</script>\\n</body>"), false);
});

test("WebGL preserves its drawing buffer for mobile WebView capture", async () => {
  const scene = await readFile(new URL("../js/scene-3d.js", import.meta.url), "utf8");
  assert.match(scene, /preserveDrawingBuffer: true/);
});


test("online action lock remains active until server event animation finishes", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  const sync = app.slice(app.indexOf("async function syncOnlineGame"), app.indexOf("function scheduleOnlineAutoRoll"));
  assert.ok(sync.indexOf("await scene3d.animateCowrieThrow") < sync.indexOf("onlineActionPending = false;"));
  assert.ok(sync.indexOf("await Promise.all(move.movedIds") < sync.indexOf("onlineActionPending = false;"));
});


test("online sync rejects stale revisions and refreshes snapshots on foreground", async () => {
 const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
 assert.ok(app.includes("incomingRevision <= onlineLatestRevision"));
 assert.ok(app.includes("document.addEventListener('visibilitychange'"));
 assert.ok(app.includes("onlineClient.getSnapshot()"));
});
test("online player view uses seat orientation and bottom throw control", async () => {
 const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
 const scene = await readFile(new URL("../js/scene-3d.js", import.meta.url), "utf8");
 assert.ok(scene.includes("setViewerSeat(seatId)"));
 assert.ok(app.includes("scene3d.setViewerSeat(seat !== undefined ? Number(seat) : 0)"));
 assert.ok(app.includes("onlineMode ? 0 : cp.id"));
});
test("developer bomb control is debug-only", async () => {
 const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
 assert.ok(app.includes("get('debug') === '1'"));
});


test("online toggle has one authoritative click listener", async () => {
 const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
 const matches = app.split("el.onlineToggle?.addEventListener('click'").length - 1;
 assert.equal(matches, 1);
});

test("online sync fast-forwards authoritative snapshots while suppressing overlapping animations", async () => {
 const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
 assert.ok(app.includes("onlineAnimationInFlight ||"));
 assert.ok(app.includes("if (skipAnimation) scene3d.hideCowries();"));
 assert.ok(app.includes("scene3d.syncTokens(game);"));
 assert.ok(app.includes("scene3d.updateTokenPositions(game);"));
});

test("WebGL canvas stays transparent so the lobby background remains visible", async () => {
 const scene = await readFile(new URL("../js/scene-3d.js", import.meta.url), "utf8");
 const css = await readFile(new URL("../style.css", import.meta.url), "utf8");
 assert.ok(scene.includes("alpha: true"));
 assert.ok(scene.includes("this.scene.background = null"));
 assert.ok(scene.includes("this.renderer.setClearColor(0x000000, 0)"));
  assert.ok(css.includes("#game-canvas"));
  assert.ok(css.includes("url('assets/lobby_bg.jpg')"));
});


test("online throw button ignores local side-button seat ID while preserving local ownership checks", async () => {
 const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
 assert.match(app, /game\.currentPlayer\.isAI \|\| \(!onlineMode && game\.currentPlayer\.id !== Number\(pid\)\)/);
 assert.match(app, /onlineMode && \(!isOnlinePlayersTurn\(\) \|\| onlineActionPending\)/);
});
