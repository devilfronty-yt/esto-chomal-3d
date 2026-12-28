import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("multiplayer Worker + Durable Object runtime", () => {
  it("creates a SQLite-backed room, admits players, and exposes a sanitized snapshot", async () => {
    const createResponse = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount: 2 }),
    });
    expect(createResponse.status).toBe(201);
    const created = await createResponse.json();
    expect(created.roomCode).toMatch(/^[A-Z0-9]{6}$/);

    const joinOne = await SELF.fetch(`https://game.test/api/rooms/${created.roomCode}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Runtime One" }),
    });
    expect(joinOne.status).toBe(201);
    const playerOne = await joinOne.json();
    expect(playerOne.token).toBeTruthy();

    const joinTwo = await SELF.fetch(`https://game.test/api/rooms/${created.roomCode}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Runtime Two" }),
    });
    expect(joinTwo.status).toBe(201);

    const fullJoin = await SELF.fetch(`https://game.test/api/rooms/${created.roomCode}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Runtime Three" }),
    });
    expect(fullJoin.status).toBe(409);
    expect((await fullJoin.json()).error).toBe("ROOM_FULL");

    const snapshotResponse = await SELF.fetch(`https://game.test/api/rooms/${created.roomCode}`);
    expect(snapshotResponse.status).toBe(200);
    const snapshot = await snapshotResponse.json();
    expect(snapshot.players).toHaveLength(2);
    expect(snapshot.players.map((player) => player.display_name)).toEqual(["Runtime One", "Runtime Two"]);
    for (const player of snapshot.players) {
      expect(player).not.toHaveProperty("user_id");
      expect(player).not.toHaveProperty("avatar_key");
    }
    expect(snapshot.state).toMatchObject({ phase: "LOBBY", revision: 0, game: null });
  });

  it("rejects invalid player counts before creating a Durable Object room", async () => {
    const response = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount: 9 }),
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("INVALID_PLAYER_COUNT");
  });
});


function nextPacket(socket, type, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.removeEventListener("message", onMessage);
      reject(new Error(`Timed out waiting for WebSocket packet: ${type}`));
    }, 5000);
    function onMessage(event) {
      let packet;
      try { packet = JSON.parse(event.data); } catch { return; }
      if (packet.type !== type || !predicate(packet)) return;
      clearTimeout(timeout);
      socket.removeEventListener("message", onMessage);
      resolve(packet);
    }
    socket.addEventListener("message", onMessage);
  });
}

async function connectRoomPlayer(roomCode, token) {
  const response = await SELF.fetch(`https://game.test/api/rooms/${roomCode}/ws`, {
    headers: { Upgrade: "websocket", Origin: "https://game.test" },
  });
  expect(response.status).toBe(101);
  expect(response.webSocket).toBeTruthy();
  const socket = response.webSocket;
  socket.accept();
  const authenticated = nextPacket(socket, "authenticated");
  socket.send(JSON.stringify({ type: "auth", token }));
  const packet = await authenticated;
  return { socket, packet };
}

describe("two-player WebSocket match flow", () => {
  it("authenticates two clients, enforces ready/turn rules, and synchronizes legal game actions", async () => {
    const createdResponse = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount: 2 }),
    });
    expect(createdResponse.status).toBe(201);
    const { roomCode } = await createdResponse.json();

    const join = async (displayName) => {
      const response = await SELF.fetch(`https://game.test/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
      });
      expect(response.status).toBe(201);
      return response.json();
    };
    const playerOne = await join("E2E One");
    const playerTwo = await join("E2E Two");

    const one = await connectRoomPlayer(roomCode, playerOne.token);
    const two = await connectRoomPlayer(roomCode, playerTwo.token);
    expect(one.packet.playerId).toBe(playerOne.playerId);
    expect(two.packet.playerId).toBe(playerTwo.playerId);

    const readyError = nextPacket(one.socket, "error", (packet) => packet.code === "PLAYERS_NOT_READY");
    one.socket.send(JSON.stringify({ type: "start_game" }));
    await readyError;

    const oneReady = nextPacket(one.socket, "lobby_update");
    one.socket.send(JSON.stringify({ type: "ready", ready: true }));
    await oneReady;
    const twoReady = nextPacket(two.socket, "lobby_update");
    two.socket.send(JSON.stringify({ type: "ready", ready: true }));
    await twoReady;

    const startedOne = nextPacket(one.socket, "game_started");
    const startedTwo = nextPacket(two.socket, "game_started");
    one.socket.send(JSON.stringify({ type: "start_game" }));
    const startPacketOne = await startedOne;
    const startPacketTwo = await startedTwo;
    expect(startPacketOne.snapshot.state.phase).toBe("THROW");
    expect(startPacketTwo.snapshot.state.revision).toBe(startPacketOne.snapshot.state.revision);

    const state = startPacketOne.snapshot.state;
    const currentSeat = state.game.players[state.game.turnIdx].id;
    const activePlayerId = state.playerSeats[String(currentSeat)];
    const activeSocket = activePlayerId === playerOne.playerId ? one.socket : two.socket;
    const inactiveSocket = activeSocket === one.socket ? two.socket : one.socket;

    const wrongTurn = nextPacket(inactiveSocket, "error", (packet) => packet.code === "NOT_YOUR_TURN");
    inactiveSocket.send(JSON.stringify({
      type: "game_action",
      actionId: "wrongturnaction0001",
      expectedRevision: state.revision,
      action: { type: "roll" },
    }));
    await wrongTurn;

    const rollAction = {
      type: "game_action",
      actionId: "validrollaction00001",
      expectedRevision: state.revision,
      action: { type: "roll" },
    };
    const rolledOne = nextPacket(one.socket, "game_state");
    const rolledTwo = nextPacket(two.socket, "game_state");
    activeSocket.send(JSON.stringify(rollAction));
    const rollPacketOne = await rolledOne;
    const rollPacketTwo = await rolledTwo;
    expect(rollPacketOne.snapshot.state.revision).toBe(state.revision + 1);
    expect(rollPacketTwo.snapshot.state.revision).toBe(rollPacketOne.snapshot.state.revision);
    expect(rollPacketOne.snapshot.state.phase).toBe("MOVE");
    expect(rollPacketOne.event.validTokenIds.length).toBeGreaterThan(0);

    const staleRevisionError = nextPacket(activeSocket, "error", (packet) => packet.code === "STALE_REVISION");
    activeSocket.send(JSON.stringify({
      type: "game_action",
      actionId: "staleaction0000001",
      expectedRevision: state.revision,
      action: { type: "roll" },
    }));
    const stalePacket = await staleRevisionError;
    expect(stalePacket.revision).toBe(rollPacketOne.snapshot.state.revision);

    const duplicate = nextPacket(activeSocket, "error", (packet) => packet.code === "DUPLICATE_ACTION");
    activeSocket.send(JSON.stringify(rollAction));
    await duplicate;

    const movedTokenId = rollPacketOne.event.validTokenIds[0];
    const moveRevision = rollPacketOne.snapshot.state.revision;
    const movedOne = nextPacket(one.socket, "game_state");
    const movedTwo = nextPacket(two.socket, "game_state");
    activeSocket.send(JSON.stringify({
      type: "game_action",
      actionId: "validmoveaction00001",
      expectedRevision: moveRevision,
      action: { type: "move", tokenId: movedTokenId, pair: false },
    }));
    const movePacketOne = await movedOne;
    const movePacketTwo = await movedTwo;
    expect(movePacketOne.snapshot.state.revision).toBe(moveRevision + 1);
    expect(movePacketTwo.snapshot.state.revision).toBe(movePacketOne.snapshot.state.revision);
    const movedPlayer = movePacketOne.snapshot.state.game.players.find((player) => player.id === currentSeat);
    expect(movedPlayer.tokens[movedTokenId].step).toBeGreaterThan(0);

    const peerSocket = activeSocket === one.socket ? two.socket : one.socket;
    const activeToken = activePlayerId === playerOne.playerId ? playerOne.token : playerTwo.token;
    const offlinePresence = nextPacket(peerSocket, "presence_update", (packet) =>
      packet.snapshot.players.some((player) => player.player_id === activePlayerId && player.connectionStatus === "reconnecting")
    );
    activeSocket.close(1001, "simulate network interruption");
    await offlinePresence;

    const onlinePresence = nextPacket(peerSocket, "presence_update", (packet) =>
      packet.snapshot.players.some((player) => player.player_id === activePlayerId && player.connectionStatus === "online")
    );
    const reconnected = await connectRoomPlayer(roomCode, activeToken);
    expect(reconnected.packet.playerId).toBe(activePlayerId);
    expect(reconnected.packet.reconnected).toBe(true);
    expect(reconnected.packet.snapshot.state.revision).toBe(movePacketOne.snapshot.state.revision);
    expect(reconnected.packet.snapshot.state.playerSeats[String(currentSeat)]).toBe(activePlayerId);
    await onlinePresence;

    reconnected.socket.close(1000, "test complete");
    peerSocket.close(1000, "test complete");
  });
});


describe("Durable Object reconnect expiry alarm", () => {
  it("expires a disconnected seat after its 60-second grace and rejects its reconnect token", async () => {
    const createdResponse = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount: 2 }),
    });
    expect(createdResponse.status).toBe(201);
    const { roomCode } = await createdResponse.json();

    const join = async (displayName) => {
      const response = await SELF.fetch(`https://game.test/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
      });
      expect(response.status).toBe(201);
      return response.json();
    };
    const player = await join("Expiry Player");
    const peerPlayer = await join("Expiry Peer");
    const connected = await connectRoomPlayer(roomCode, player.token);
    const peer = await connectRoomPlayer(roomCode, peerPlayer.token);

    const reconnectingPresence = nextPacket(peer.socket, "presence_update", (packet) =>
      packet.snapshot.players.some((entry) => entry.player_id === player.playerId && entry.connectionStatus === "reconnecting")
    );
    connected.socket.close(1001, "simulate disconnect before expiry");
    await reconnectingPresence;

    const roomStub = env.GAME_ROOMS.getByName(roomCode);
    await runInDurableObject(roomStub, async (_instance, state) => {
      const expiredDeadline = Date.now() - 1;
      state.storage.sql.exec(
        "UPDATE players SET reconnect_deadline = ?, reconnect_expired = 0 WHERE player_id = ?",
        expiredDeadline,
        player.playerId
      );
      // Keep the alarm scheduled in the future so the test helper can trigger it deterministically.
      await state.storage.setAlarm(Date.now() + 60000);
    });
    expect(await runDurableObjectAlarm(roomStub)).toBe(true);

    const snapshotResponse = await SELF.fetch(`https://game.test/api/rooms/${roomCode}`);
    expect(snapshotResponse.status).toBe(200);
    const snapshot = await snapshotResponse.json();
    const expiredPlayer = snapshot.players.find((entry) => entry.player_id === player.playerId);
    expect(expiredPlayer.connectionStatus).toBe("offline");

    const wsResponse = await SELF.fetch(`https://game.test/api/rooms/${roomCode}/ws`, {
      headers: { Upgrade: "websocket", Origin: "https://game.test" },
    });
    expect(wsResponse.status).toBe(101);
    const socket = wsResponse.webSocket;
    socket.accept();
    const expiredAuth = nextPacket(socket, "error", (packet) => packet.code === "RECONNECT_EXPIRED");
    socket.send(JSON.stringify({ type: "auth", token: player.token }));
    await expiredAuth;
    socket.close(1000, "test complete");
    peer.socket.close(1000, "test complete");
  });
});


describe("multi-seat and match lifecycle integration", () => {
  it.each([3, 4])("starts a %i-player room with every human mapped to a distinct game seat", async (playerCount) => {
    const created = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount }),
    });
    expect(created.status).toBe(201);
    const { roomCode } = await created.json();

    const players = [];
    for (let index = 0; index < playerCount; index += 1) {
      const response = await SELF.fetch(`https://game.test/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: `Seat ${index + 1}` }),
      });
      expect(response.status).toBe(201);
      players.push(await response.json());
    }
    const clients = await Promise.all(players.map((player) => connectRoomPlayer(roomCode, player.token)));
    for (const client of clients) client.socket.send(JSON.stringify({ type: "ready", ready: true }));

    const started = clients.map((client) => nextPacket(client.socket, "game_started"));
    clients[0].socket.send(JSON.stringify({ type: "start_game" }));
    const packets = await Promise.all(started);
    const state = packets[0].snapshot.state;
    expect(state.phase).toBe("THROW");
    expect(state.game.players).toHaveLength(playerCount);
    expect(Object.keys(state.playerSeats)).toHaveLength(playerCount);
    expect(new Set(Object.values(state.playerSeats))).toEqual(new Set(players.map((player) => player.playerId)));
    expect(packets.every((packet) => packet.snapshot.state.revision === state.revision)).toBe(true);

    for (const client of clients) client.socket.close(1000, "test complete");
  });

  it("serializes simultaneous actions at one revision so only one can commit", async () => {
    const created = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount: 2 }),
    });
    expect(created.status).toBe(201);
    const { roomCode } = await created.json();
    const players = [];
    for (const displayName of ["Race One", "Race Two"]) {
      const response = await SELF.fetch(`https://game.test/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
      });
      expect(response.status).toBe(201);
      players.push(await response.json());
    }
    const clients = await Promise.all(players.map((player) => connectRoomPlayer(roomCode, player.token)));
    for (const client of clients) client.socket.send(JSON.stringify({ type: "ready", ready: true }));
    const started = clients.map((client) => nextPacket(client.socket, "game_started"));
    clients[0].socket.send(JSON.stringify({ type: "start_game" }));
    const [startedPacket] = await Promise.all(started);
    const state = startedPacket.snapshot.state;
    const activePlayerId = state.playerSeats[String(state.game.players[state.game.turnIdx].id)];
    const activeIndex = players.findIndex((player) => player.playerId === activePlayerId);
    const activeSocket = clients[activeIndex].socket;

    const committed = nextPacket(activeSocket, "game_state");
    const rejected = nextPacket(activeSocket, "error", (packet) => packet.code === "STALE_REVISION");
    activeSocket.send(JSON.stringify({
      type: "game_action",
      actionId: "concurrentaction001",
      expectedRevision: state.revision,
      action: { type: "roll" },
    }));
    activeSocket.send(JSON.stringify({
      type: "game_action",
      actionId: "concurrentaction002",
      expectedRevision: state.revision,
      action: { type: "roll" },
    }));

    const [commitPacket, rejectPacket] = await Promise.all([committed, rejected]);
    expect(commitPacket.snapshot.state.revision).toBe(state.revision + 1);
    expect(rejectPacket.revision).toBe(commitPacket.snapshot.state.revision);
    const snapshotResponse = await SELF.fetch(`https://game.test/api/rooms/${roomCode}`);
    const snapshot = await snapshotResponse.json();
    expect(snapshot.state.revision).toBe(state.revision + 1);

    for (const client of clients) client.socket.close(1000, "test complete");
  });

  it("broadcasts a terminal match state and winner when the final token reaches home", async () => {
    const created = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount: 2 }),
    });
    expect(created.status).toBe(201);
    const { roomCode } = await created.json();
    const players = [];
    for (const displayName of ["Final One", "Final Two"]) {
      const response = await SELF.fetch(`https://game.test/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
      });
      expect(response.status).toBe(201);
      players.push(await response.json());
    }
    const clients = await Promise.all(players.map((player) => connectRoomPlayer(roomCode, player.token)));
    for (const client of clients) client.socket.send(JSON.stringify({ type: "ready", ready: true }));
    const started = clients.map((client) => nextPacket(client.socket, "game_started"));
    clients[0].socket.send(JSON.stringify({ type: "start_game" }));
    const [startedPacket] = await Promise.all(started);
    const state = startedPacket.snapshot.state;
    const currentSeat = state.game.players[state.game.turnIdx].id;
    const activePlayerId = state.playerSeats[String(currentSeat)];
    const activeIndex = players.findIndex((player) => player.playerId === activePlayerId);
    const activeSocket = clients[activeIndex].socket;

    const roomStub = env.GAME_ROOMS.getByName(roomCode);
    await runInDurableObject(roomStub, async (_instance, durableState) => {
      const roomRow = durableState.storage.sql.exec("SELECT state_json FROM room WHERE id = 1").one();
      const seeded = JSON.parse(roomRow.state_json);
      seeded.phase = "MOVE";
      seeded.revision += 1;
      seeded.game.phase = "MOVE";
      seeded.game.currentRoll = 1;
      seeded.game.turnIdx = seeded.game.players.findIndex((player) => player.id === currentSeat);
      seeded.game.finishOrder = [];
      seeded.game.winner = null;
      const currentPlayer = seeded.game.players.find((player) => player.id === currentSeat);
      currentPlayer.hasCaptured = true;
      currentPlayer.tokens.forEach((token, index) => { token.step = index === 3 ? 23 : 24; });
      for (const player of seeded.game.players) {
        if (player.id !== currentSeat) player.tokens.forEach((token) => { token.step = 24; });
      }
      durableState.storage.sql.exec("UPDATE room SET state_json = ? WHERE id = 1", JSON.stringify(seeded));
    });

    const finishedOne = nextPacket(activeSocket, "game_state");
    const finishedTwo = nextPacket(clients[1 - activeIndex].socket, "game_state");
    activeSocket.send(JSON.stringify({
      type: "game_action",
      actionId: "finaltokenmove0001",
      expectedRevision: state.revision + 1,
      action: { type: "move", tokenId: 3, pair: false },
    }));
    const [finalPacketOne, finalPacketTwo] = await Promise.all([finishedOne, finishedTwo]);
    for (const packet of [finalPacketOne, finalPacketTwo]) {
      expect(packet.snapshot.state.phase).toBe("WON");
      expect(packet.snapshot.state.game.winner).toBe(currentSeat);
      expect(packet.snapshot.status).toBe("FINISHED");
    }
    expect(finalPacketOne.snapshot.state.revision).toBe(finalPacketTwo.snapshot.state.revision);
    expect(finalPacketOne.snapshot.state.game.finishOrder).toContain(currentSeat);

    for (const client of clients) client.socket.close(1000, "test complete");
  });
});


describe("host migration", () => {
  it("transfers host authority to the oldest online player when the host disconnects", async () => {
    const created = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount: 3 }),
    });
    expect(created.status).toBe(201);
    const { roomCode } = await created.json();
    const players = [];
    for (const displayName of ["Host One", "Player Two", "Player Three"]) {
      const response = await SELF.fetch(`https://game.test/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
      });
      expect(response.status).toBe(201);
      players.push(await response.json());
    }
    const clients = await Promise.all(players.map((player) => connectRoomPlayer(roomCode, player.token)));
    const initial = await SELF.fetch(`https://game.test/api/rooms/${roomCode}`).then((response) => response.json());
    expect(initial.hostPlayerId).toBe(players[0].playerId);

    for (const client of clients) {
      const lobby = nextPacket(client.socket, "lobby_update");
      client.socket.send(JSON.stringify({ type: "ready", ready: true }));
      await lobby;
    }

    const migrated = nextPacket(clients[1].socket, "host_changed");
    clients[0].socket.close(1001, "host device disconnected");
    const migrationPacket = await migrated;
    expect(migrationPacket.hostPlayerId).toBe(players[1].playerId);
    expect(migrationPacket.snapshot.hostPlayerId).toBe(players[1].playerId);

    const started = [clients[1], clients[2]].map((client) => nextPacket(client.socket, "game_started"));
    clients[1].socket.send(JSON.stringify({ type: "start_game" }));
    const startPackets = await Promise.all(started);
    expect(startPackets.every((packet) => packet.snapshot.state.phase === "THROW")).toBe(true);
    expect(startPackets[0].snapshot.state.revision).toBe(startPackets[1].snapshot.state.revision);

    const nextMigration = nextPacket(clients[2].socket, "host_changed");
    clients[1].socket.close(1001, "new host disconnected");
    const nextHostPacket = await nextMigration;
    expect(nextHostPacket.hostPlayerId).toBe(players[2].playerId);

    clients[2].socket.close(1000, "test complete");
  });
});

describe("WebSocket message rate limiting", () => {
  it("closes an authenticated socket after the per-player message burst limit", async () => {
    const created = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount: 2 }),
    });
    expect(created.status).toBe(201);
    const { roomCode } = await created.json();
    const joined = await SELF.fetch(`https://game.test/api/rooms/${roomCode}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Rate Limited" }),
    });
    expect(joined.status).toBe(201);
    const player = await joined.json();
    const client = await connectRoomPlayer(roomCode, player.token);

    const limited = nextPacket(client.socket, "error", (packet) => packet.code === "RATE_LIMITED");
    for (let index = 0; index < 65; index += 1) {
      if (client.socket.readyState !== 1) break;
      client.socket.send(JSON.stringify({ type: "ping" }));
    }
    await limited;
    client.socket.close(1000, "test complete");
  });
});

describe("concurrent room admission", () => {
  it("never admits more players than the room limit during a burst of simultaneous joins", async () => {
    const created = await SELF.fetch("https://game.test/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerCount: 4 }),
    });
    expect(created.status).toBe(201);
    const { roomCode } = await created.json();

    const attempts = await Promise.all(Array.from({ length: 16 }, (_, index) =>
      SELF.fetch(`https://game.test/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: `Burst ${index + 1}` }),
      })
    ));
    const admitted = attempts.filter((response) => response.status === 201);
    const rejected = attempts.filter((response) => response.status === 409);
    expect(admitted).toHaveLength(4);
    expect(rejected).toHaveLength(12);
    const rejectedBodies = await Promise.all(rejected.map((response) => response.json()));
    expect(rejectedBodies.every((body) => body.error === "ROOM_FULL")).toBe(true);

    const snapshot = await SELF.fetch(`https://game.test/api/rooms/${roomCode}`);
    expect((await snapshot.json()).players).toHaveLength(4);
  });
});
