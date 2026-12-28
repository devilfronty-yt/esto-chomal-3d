import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const workerDir = resolve(root, "multiplayer/worker");
const requireFromWorker = createRequire(resolve(workerDir, "package.json"));
const WebSocket = requireFromWorker("ws");

const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const [key, value] = arg.replace(/^--/, "").split("=");
  return [key, value];
}));
const roomCount = Number(args.rooms || 10);
const playerCount = Number(args.players || 4);
const port = Number(args.port || 8788);
const apiBase = `http://127.0.0.1:${port}`;
const origin = "https://game.test";

if (!Number.isInteger(roomCount) || roomCount < 1 || roomCount > 100) {
  throw new Error("--rooms must be an integer from 1 to 100");
}
if (![2, 3, 4].includes(playerCount)) throw new Error("--players must be 2, 3, or 4");
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("--port must be between 1024 and 65535");
if (!apiBase.startsWith("http://127.0.0.1:")) throw new Error("Load tests are restricted to a local loopback Worker");

const timings = { create: [], join: [], auth: [], actionBroadcast: [] };
let worker;
let sockets = [];
let workerOutput = "";

function percentile(values, fraction) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)].toFixed(2));
}

function summarize(values) {
  return {
    samples: values.length,
    p50_ms: percentile(values, 0.50),
    p95_ms: percentile(values, 0.95),
    max_ms: Number(Math.max(...values).toFixed(2)),
  };
}

async function request(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, options);
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

function waitForPacket(socket, type, predicate = () => true, timeoutMs = 10000) {
  return new Promise((resolvePacket, reject) => {
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error(`Timed out waiting for WebSocket packet: ${type}`));
    }, timeoutMs);
    function onMessage(raw) {
      let packet;
      try { packet = JSON.parse(raw.toString()); } catch { return; }
      if (packet.type === "error") {
        clearTimeout(timer);
        socket.off("message", onMessage);
        reject(new Error(`Worker rejected request while waiting for ${type}: ${packet.code}`));
        return;
      }
      if (packet.type !== type || !predicate(packet)) return;
      clearTimeout(timer);
      socket.off("message", onMessage);
      resolvePacket(packet);
    }
    socket.on("message", onMessage);
  });
}

async function connectPlayer(roomCode, player) {
  const started = performance.now();
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/rooms/${roomCode}/ws`, {
    headers: { Origin: origin },
    handshakeTimeout: 10000,
  });
  sockets.push(socket);
  await new Promise((resolveOpen, reject) => {
    socket.once("open", resolveOpen);
    socket.once("error", reject);
  });
  const authenticated = waitForPacket(socket, "authenticated");
  socket.send(JSON.stringify({ type: "auth", token: player.token }));
  const packet = await authenticated;
  if (packet.playerId !== player.playerId) throw new Error("Authenticated seat does not match joined player");
  timings.auth.push(performance.now() - started);
  return { ...player, socket, snapshot: packet.snapshot };
}

async function waitForRoomReady(roomCode, expectedPlayers) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const { response, body } = await request(`/api/rooms/${roomCode}`);
    if (response.ok && body.players?.length === expectedPlayers && body.players.every((player) => Boolean(player.ready))) return body;
    await delay(50);
  }
  throw new Error(`Room ${roomCode} did not reach all-ready state`);
}

async function startWorker() {
  const wranglerBin = resolve(workerDir, "node_modules/.bin/wrangler");
  worker = spawn(wranglerBin, [
    "dev",
    "--config", "wrangler.test.jsonc",
    "--port", String(port),
    "--ip", "127.0.0.1",
    "--local",
  ], {
    cwd: workerDir,
    env: { ...process.env, NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  worker.stdout.on("data", (chunk) => { workerOutput = (workerOutput + chunk.toString()).slice(-4000); });
  worker.stderr.on("data", (chunk) => { workerOutput = (workerOutput + chunk.toString()).slice(-4000); });

  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (worker.exitCode !== null) throw new Error(`Local Wrangler exited with code ${worker.exitCode}:\n${workerOutput}`);
    try {
      const response = await fetch(`${apiBase}/health`);
      if (response.ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error(`Local Wrangler did not become healthy:\n${workerOutput}`);
}

async function stopWorker() {
  if (!worker || worker.exitCode !== null) return;
  worker.kill("SIGTERM");
  await Promise.race([
    new Promise((resolveExit) => worker.once("exit", resolveExit)),
    delay(5000).then(() => worker.kill("SIGKILL")),
  ]);
}

async function run() {
  await startWorker();
  console.log(`Local-only multiplayer load smoke test: ${roomCount} rooms × ${playerCount} players = ${roomCount * playerCount} WebSockets`);

  const createdRooms = await Promise.all(Array.from({ length: roomCount }, async (_, index) => {
    const started = performance.now();
    const { response, body } = await request("/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount }),
    });
    timings.create.push(performance.now() - started);
    if (response.status !== 201 || !/^[A-Z0-9]{6}$/.test(body.roomCode || "")) {
      throw new Error(`Room creation failed: HTTP ${response.status} ${JSON.stringify(body)}`);
    }
    return { roomCode: body.roomCode, index };
  }));

  const roomPlayers = await Promise.all(createdRooms.map(async ({ roomCode }) => {
    const joined = await Promise.all(Array.from({ length: playerCount }, async (_, index) => {
      const started = performance.now();
      const { response, body } = await request(`/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: `Load ${index + 1}` }),
      });
      timings.join.push(performance.now() - started);
      if (response.status !== 201 || !body.playerId || !body.token) {
        throw new Error(`Join failed in ${roomCode}: HTTP ${response.status} ${JSON.stringify(body)}`);
      }
      return body;
    }));
    const overflow = await request(`/api/rooms/${roomCode}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Overflow" }),
    });
    if (overflow.response.status !== 409 || overflow.body.error !== "ROOM_FULL") {
      throw new Error(`Room capacity guard failed in ${roomCode}: ${overflow.response.status} ${JSON.stringify(overflow.body)}`);
    }
    return { roomCode, players: joined };
  }));

  const connectedRooms = await Promise.all(roomPlayers.map(async ({ roomCode, players }) => ({
    roomCode,
    clients: await Promise.all(players.map((player) => connectPlayer(roomCode, player))),
  })));

  await Promise.all(connectedRooms.map(async ({ roomCode, clients }) => {
    for (const client of clients) client.socket.send(JSON.stringify({ type: "ready", ready: true }));
    const readySnapshot = await waitForRoomReady(roomCode, clients.length);
    // The Worker chooses the host using the first row from ORDER BY joined_at.
    // Concurrent HTTP joins can finish in a different order than the clients array.
    const hostPlayerId = readySnapshot.players[0].player_id;
    const hostClient = clients.find((client) => client.playerId === hostPlayerId);
    if (!hostClient) throw new Error(`Host seat missing in ${roomCode}`);
    const started = clients.map((client) => waitForPacket(client.socket, "game_started"));
    hostClient.socket.send(JSON.stringify({ type: "start_game" }));
    const packets = await Promise.all(started);
    const revision = packets[0].snapshot.state.revision;
    if (!packets.every((packet) => packet.snapshot.state.revision === revision)) {
      throw new Error(`Start-game revision diverged in ${roomCode}`);
    }
  }));

  await Promise.all(connectedRooms.map(async ({ roomCode, clients }) => {
    const snapshot = await waitForRoomReady(roomCode, clients.length).catch(async () => {
      const result = await request(`/api/rooms/${roomCode}`);
      if (!result.response.ok) throw new Error(`Could not read room snapshot for ${roomCode}`);
      return result.body;
    });
    const current = snapshot.state;
    const activeSeat = current.game.players[current.game.turnIdx].id;
    const activePlayerId = current.playerSeats[String(activeSeat)];
    const activeClient = clients.find((client) => client.playerId === activePlayerId);
    if (!activeClient) throw new Error(`Active player seat missing in ${roomCode}`);
    const expectedRevision = current.revision;
    const actionId = randomUUID().replace(/-/g, "");
    const broadcasts = clients.map((client) => waitForPacket(client.socket, "game_state"));
    const started = performance.now();
    activeClient.socket.send(JSON.stringify({
      type: "game_action",
      actionId,
      expectedRevision,
      action: { type: "roll" },
    }));
    const packets = await Promise.all(broadcasts);
    const nextRevision = packets[0].snapshot.state.revision;
    if (nextRevision !== expectedRevision + 1 || !packets.every((packet) => packet.snapshot.state.revision === nextRevision)) {
      throw new Error(`Action revision diverged in ${roomCode}`);
    }
    timings.actionBroadcast.push(performance.now() - started);
  }));

  const result = {
    environment: "local Wrangler + Miniflare/workerd; no remote bindings",
    rooms: roomCount,
    players_per_room: playerCount,
    concurrent_websockets: roomCount * playerCount,
    admission: { expected_players: roomCount * playerCount, admitted_players: roomCount * playerCount, overflow_attempts_rejected: roomCount },
    latency: {
      room_create: summarize(timings.create),
      player_join: summarize(timings.join),
      websocket_auth: summarize(timings.auth),
      game_action_broadcast_to_all_room_clients: summarize(timings.actionBroadcast),
    },
    assertions: [
      "Every room admitted exactly its configured player count",
      "Every overflow join was rejected with ROOM_FULL",
      "Every player authenticated over WebSocket",
      "Every room started after all players became ready",
      "Every room broadcast one committed game action at a matching revision to all clients",
    ],
  };
  console.log(JSON.stringify(result, null, 2));
}

try {
  await run();
} finally {
  for (const socket of sockets) {
    try { socket.close(); } catch {}
  }
  await stopWorker();
}
