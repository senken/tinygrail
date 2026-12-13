import test from "node:test";
import assert from "node:assert/strict";
import { deal, fighter, plan, auto, resolve, rookie } from "../src/modules/duel/engine.mjs";

const pool = Array.from({length: 8}, (_, Id) => ({Id, Level: Id + 1}));
const hand = [0, 1, 2].map(specialty => ({specialty, bonus: 6}));

test("deal equal, independent hands of 3–5 distinct cards", () => {
  for (const roll of [0, 0.5, 0.99]) {
    let calls = 0;
    const hands = deal(pool, () => calls++ === 0 ? roll : Math.min(0.99, calls / 25));
    for (const cards of hands) {
      assert.equal(cards.length, 3 + Math.floor(roll * 3));
      assert.equal(new Set(cards.map(card => card.Id)).size, cards.length);
    }
    assert.notDeepEqual(hands[0], hands[1]);
  }
  assert.equal(pool.length, 8);
});

test("reject partial assignments and unequal hand sizes", () => {
  const player = fighter();
  const ready = plan(player, hand, [0, 1, 2]);
  for (const partial of [plan(player, hand, [2, null, 0]), plan(player, hand.slice(1), [2, 0])]) {
    assert.throws(() => resolve([player, player], [ready, partial], 1), /每张牌/);
  }
});

test("mixed actions resolve by column, then heal and damage simultaneously", () => {
  const player = {...fighter(), hp: 70};
  const result = resolve([player, player], [plan(player, hand, [0, 1, 2]), plan(player, hand, [1, 2, 0])], 1);
  assert.deepEqual(result.lanes, ["出售抢先 +10", "融资穿盾", "充能反击"]);
  assert.deepEqual(result.players.map(side => side.funds), [21, 14]);
  assert.deepEqual(result.players.map(side => side.hp), [65, 49]);
  assert.equal(player.hp, 70);
});

test("refinement bonus, conversion and first strike apply only once per hand", () => {
  const player = fighter({...rookie, Refine: 25, Level: 5});
  const actions = plan(player, hand, [1, 0, 0], true, true);
  assert.deepEqual(actions.actions.map(action => action.power), [29, 18, 18]);
  const result = resolve([player, fighter()], [actions, plan(fighter(), hand, [1, 0, 0])], 1);
  const next = result.players[0];
  assert.equal(next.funds, 31);
  assert.equal(next.convert, false);
  assert.equal(next.reserve, 5);
  assert.equal(next.first, false);
  assert.equal(player.reserve, 10);
});

test("all charge preserves first strike and buffs healing, fatigue settles at round eight", () => {
  const player = {...fighter({...rookie, Refine: 10}), hp: 70};
  const actions = plan(player, hand, [2, 2, 2], true);
  const result = resolve([player, player], [actions, actions], 8);
  assert.equal(result.players[0].first, true);
  assert.equal(result.players[0].hp, 72);
  assert.equal(result.players[0].funds, 0);
  assert.equal(result.over, true);
});

test("saved cards skip their lane and return as extra plays with their original bonus", () => {
  const player = fighter();
  const mine = plan(player, hand, [3, 3, 0], false, true);
  const other = plan(player, hand, [1, 0, 0]);
  const result = resolve([player, player], [mine, other], 1);
  assert.deepEqual(result.lanes, ["保留", "保留", "同招"]);
  assert.equal(result.players[0].funds, 6);
  const cards = pool.slice(0, 2).map((card, index) => ({...card, ...mine.saved[index]}));
  const [next, rival] = deal(pool, () => 0.99, cards);
  assert.equal(rival.length, 5);
  assert.equal(next.length, 7);
  assert.equal(new Set(next.map(card => card.Id)).size, 7);
  assert.deepEqual(next.slice(-2), cards.map(card => ({...card, retained: true})));
  const played = resolve([player, player], [
    plan(player, next, [2, 2, 2, 2, 2, 0, 1]), plan(player, rival, [2, 2, 2, 2, 2])
  ], 2);
  assert.deepEqual(played.lanes.slice(-2), ["追加行动", "追加行动"]);
  assert.equal(played.players[0].funds, Math.round((24 + 29) / 5));
});

test("holding cannot consume conversion, exceed two, or skip final turn", () => {
  const player = fighter({...rookie, Refine: 3});
  const saved = plan(player, hand, [3, 3, 2], false, true);
  const other = plan(player, hand, [0, 0, 0]);
  assert.equal(saved.changed, -1);
  assert.equal(saved.attacks, false);
  assert.throws(() => resolve([player, player], [saved, other], 8), /留牌/);
  assert.throws(() => resolve([player, player], [plan(player, hand, [3, 3, 3]), other], 1), /两张/);
});

test("automatic games terminate within eight turns", () => {
  for (let game = 0; game < 1000; game++) {
    let players = [fighter({...rookie, Refine: game % 26}), fighter()];
    for (let round = 1; ; round++) {
      assert.ok(round <= 8);
      const hands = deal(pool);
      const plans = players.map((player, index) => plan(player, hands[index], auto(player, hands[index]), true, true));
      const result = resolve(players, plans, round);
      players = result.players;
      assert.ok(players.every(player => Number.isFinite(player.hp) && player.reserve >= 0));
      if (result.over) break;
    }
  }
});
