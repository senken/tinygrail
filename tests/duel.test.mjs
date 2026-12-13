import test from "node:test";
import assert from "node:assert/strict";
import { draw, fighter, preview, auto, resolve, rookie } from "../src/modules/duel/engine.mjs";

const pool = Array.from({length: 8}, (_, Id) => ({Id, Level: Id + 1}));
test("distinct shared hand, 3–5 cards", () => {
  for (const roll of [0, 0.5, 0.99]) {
    const hand = draw(pool, () => roll);
    assert.equal(new Set(hand.map(card => card.Id)).size, 3 + Math.floor(roll * 3));
  }
  assert.equal(pool.length, 8);
});

test("sale versus charge, conversion and cooldown", () => {
  const players = [{...fighter({...rookie, Refine: 6}), hp: 70}, {...fighter(), hp: 70}];
  const actions = [preview(players[0], {specialty: 1, bonus: 4}, 0, true, true),
    preview(players[1], {specialty: 2, bonus: 5}, 2)];
  const result = resolve(players, actions, 1);
  assert.deepEqual(result.players.map(player => player.hp), [60, 72]);
  assert.equal(result.players[0].convert, false);
  assert.equal(result.players[0].reserve, 0);
  assert.throws(() => resolve(result.players, actions, 2), /充能/);
  assert.equal(players[0].reserve, 3);
});

test("sale beats finance, simultaneous knockout and fatigue", () => {
  const players = [fighter(), fighter()].map(player => ({...player, hp: 20}));
  const result = resolve(players, [{move: 0, power: 18, cost: 0}, {move: 1, power: 23, cost: 0}], 6);
  assert.deepEqual(result.players.map(player => player.hp), [-8, -13]);
  assert.equal(result.over, true);
});

test("automatic games terminate within eight turns", () => {
  for (let game = 0; game < 1000; game++) {
    let players = [fighter({...rookie, Refine: game % 26}), fighter()];
    for (let round = 1; ; round++) {
      assert.ok(round <= 8);
      const hand = draw(pool);
      const result = resolve(players, players.map(player => auto(player, hand)), round);
      players = result.players;
      assert.ok(players.every(player => Number.isFinite(player.hp) && player.reserve >= 0));
      if (result.over) break;
    }
  }
});
