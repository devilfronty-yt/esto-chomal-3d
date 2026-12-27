import test from "node:test";
import assert from "node:assert/strict";
import { ChomalGame } from "../js/game-logic.js";

test("two-player setup preserves opposite player seats", () => {
  const game = new ChomalGame({ mode: "local", playerCount: 2, random: () => 0 });
  assert.deepEqual(game.players.map((p) => p.id), [0, 2]);
  assert.equal(game.phase, "THROW");
});

test("server-injected random source controls cowrie rolls", () => {
  const game = new ChomalGame({ mode: "local", playerCount: 2, random: () => 0.1 });
  const roll = game.rollCowries();
  assert.equal(roll.openCount, 4);
  assert.equal(roll.value, 4);
  assert.deepEqual(roll.faces, [true, true, true, true]);
});

test("game snapshots round-trip without losing player/token state or references", () => {
  const game = new ChomalGame({ mode: "local", playerCount: 4, random: () => 0 });
  game.players[0].tokens[0].step = 7;
  game.players[0].tokens[1].shield = true;
  game.players[0].hasCaptured = true;
  game.finishOrder.push(game.players[2]);
  game.phase = "MOVE";
  game.currentRoll = 4;

  const restored = ChomalGame.fromJSON(JSON.parse(JSON.stringify(game)), { random: () => 0.25 });
  assert.deepEqual(restored.toJSON(), game.toJSON());
  assert.equal(restored.finishOrder[0], restored.players[2]);
  assert.equal(restored.winner, null);
});
