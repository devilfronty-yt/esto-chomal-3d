import { SELF } from "cloudflare:test";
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
