import test from "node:test";
import assert from "node:assert/strict";
import {
  deal, fighter, plan, auto, resolve, rookie, quote, power, canRedraw, redraw, autoPlay, simulate, matchup, matchTemples, dailyProgress, recordMatch
} from "../src/modules/duel/engine.mjs";

const pool = Array.from({length: 8}, (_, Id) => ({
  Id, Level: Id + 1, Price: 100, Supply: 200, AveragePrice: 80, ListedPrice: 10,
  Bids: [{Price: 98, Amount: 8}, {Price: 90, Amount: 12}]
}));
const hand = [0, 1, 2].map(specialty => ({specialty, bonus: 6, market: {filled: 1, base: [18, 23, 10]}}));

test("visible depth fills high bids first and taxes only matched shares", () => {
  const partial = quote(pool[0], 30, 1);
  assert.equal(partial.filled, 20);
  assert.equal(partial.sale, 1854.68);
  assert.equal(partial.value, 3000);
  assert.equal(quote(pool[0], 10, 1).sale, 959.18);
  assert.equal(partial.base[0], Math.round(16 * Math.log2(1 + 1854.68 / 3400)));
});

test("financing uses average, current fallback, listing floor and cap; charge uses level gap", () => {
  assert.equal(quote(pool[0], 25, 1).finance, 1600);
  assert.equal(quote({...pool[0], AveragePrice: 0}, 25, 1).finance, 2000);
  assert.equal(quote({...pool[0], AveragePrice: 300}, 25, 1).finance, 2000);
  assert.equal(quote({...pool[0], ListedPrice: 150}, 25, 1).finance, 3000);
  assert.equal(quote({...pool[0], ListedPrice: 800}, 25, 1).finance, 8000);
  assert.equal(quote(pool[0], 25, 4).charge, 7);
  assert.equal(quote(pool[0], 33, 16).charge, 2);
});

test("illiquid cards cannot sell, including automatic play and conversion", () => {
  const empty = pool.map(card => ({...card, Bids: [], Supply: 4}));
  const [cards] = deal(empty, () => 0);
  assert.equal(cards[0].market.shares, 4);
  assert.equal(power(cards[0], 0, true), 0);
  assert.ok(!auto(fighter(), cards).includes(0));
  assert.throws(() => plan(fighter(), cards, [0, 1, 2]), /无公开买单/);
  const [next] = deal(pool, () => 0.5, [cards[0]]);
  assert.deepEqual(next.at(-1).market, cards[0].market);
});

test("each side draws exactly four distinct cards independently", () => {
  for (const roll of [0, 0.5, 0.99]) {
    let calls = 0;
    const hands = deal(pool, () => calls++ === 0 ? roll : Math.min(0.99, calls / 25));
    for (const cards of hands) {
      assert.equal(cards.length, 4);
      assert.equal(new Set(cards.map(card => card.Id)).size, cards.length);
    }
    assert.notDeepEqual(hands[0], hands[1]);
    assert.equal(hands[0][0].Id, Math.floor(roll * pool.length));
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
  assert.equal(next.funds, 30);
  assert.equal(next.bonus, 2);
  assert.equal(next.convert, false);
  assert.equal(next.reserve, 1);
  assert.equal(next.first, false);
  assert.equal(player.reserve, 3);
});

test("all charge preserves first strike and buffs healing, fatigue settles at round eight", () => {
  const player = {...fighter({...rookie, Refine: 10}), hp: 70};
  const actions = plan(player, hand, [2, 2, 2], true);
  const result = resolve([player, player], [actions, actions], 8);
  assert.equal(result.players[0].first, true);
  assert.equal(result.players[0].hp, 69);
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
  assert.equal(rival.length, 4);
  assert.equal(next.length, 6);
  assert.equal(new Set(next.map(card => card.Id)).size, 6);
  assert.deepEqual(next.slice(-2), cards.map(card => ({...card, retained: true})));
  const played = resolve([player, player], [
    plan(player, next, [2, 2, 2, 2, 0, 1]), plan(player, rival, [2, 2, 2, 2])
  ], 2);
  assert.deepEqual(played.lanes.slice(-2), ["追加行动", "追加行动"]);
  assert.equal(played.players[0].funds, Math.round((24 + 29) / 4));
});

test("holding cards never reduces the number of new draws", () => {
  const small = pool.slice(0, 6);
  const [first] = deal(small, () => 0);
  for (const count of [0, 1, 2]) {
    const [mine, rival] = deal(small, () => 0, first.slice(0, count));
    assert.equal(mine.length, 4 + count);
    assert.equal(rival.length, 4);
    assert.equal(new Set(mine.map(card => card.Id)).size, mine.length);
  }
  assert.throws(() => deal(small.slice(1), () => 0, first.slice(1, 3)), /卡池不足/);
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

test("small passive bonuses accumulate after resonance runs out", () => {
  let player = fighter({...rookie, Refine: 5});
  const cards = Array(4).fill(hand[0]);
  const enemy = fighter();
  const guard = plan(enemy, cards, [2, 2, 2, 2]);
  for (let round = 1; round <= 5; round++) {
    const attack = plan(player, cards, [0, 0, 0, 0], true);
    player = resolve([player, enemy], [attack, guard], round).players[0];
    assert.equal(player.reserve, 0);
    assert.equal(player.bonus, [0,1,0,1,0][round-1]);
  }
});

test("redraw limits, replacement uniqueness and retained cards", () => {
  const ranks = [0, 14, 15, 19, 20, 24, 25];
  assert.deepEqual(ranks.map(Refine => fighter({...rookie, Refine}).redraws), [0, 0, 1, 1, 2, 2, 3]);
  const player = fighter({...rookie, Refine: 15});
  const [cards, rival] = deal(pool, () => 0);
  assert.throws(() => redraw(fighter(), cards, pool, 0), /无法重抽/);
  const swapped = redraw(player, cards, pool, 0, () => 0);
  assert.ok(cards.every(card => card.Id !== swapped[0].Id));
  assert.equal(swapped[0].replaced, cards[0]);
  assert.throws(() => redraw(player, swapped, pool, 1), /无法重抽/);
  const mine = plan(player, swapped, [3, 1, 1, 1]);
  const result = resolve([player, fighter()], [mine, plan(fighter(), rival, [1, 1, 1, 1])], 1);
  assert.equal(result.players[0].redraws, 0);
  const [next] = deal(pool, () => 0, mine.saved);
  assert.equal(next[4].replaced, undefined);
  assert.equal(canRedraw(result.players[0], next, pool), false);
  assert.equal(canRedraw(player, next, pool), true);
  assert.throws(() => redraw(player, next, pool, 4), /无法重抽/);
});

test("both sides use custom stats and automated redraws respect assigned moves", () => {
  const hero = {...rookie, Level: 6, Tier: 3, Refine: 25};
  const players = matchup(hero, [{...rookie, Level: 5, Tier: 2, Refine: 20}], () => 0);
  assert.deepEqual(players.map(p => [p.hero.Level, p.max, p.redraws]), [[6,118,3],[5,112,2]]);
  const [cards] = deal(pool, () => 0);
  for (const player of players) {
    const action = autoPlay(player, cards, pool, () => 0, [3]);
    assert.equal(action.actions[0].move, 3);
    assert.equal(action.actions[0].card, cards[0]);
    assert.equal(action.actions.filter(a => a.card.replaced).length, 1);
    assert.equal(action.cost, 2);
  }
});

test("matchmaking preserves actual temple, portrait, owner and energy", () => {
  const hero = {...rookie, Id: 1, Level: 6, Tier: 3, Refine: 15};
  const real = {...hero, Id: 2, Player: {Nickname: "玩家", Avatar: "/avatar/a"}, Icon: "/cover/b",
    Assets: 6250, Sacrifices: 12500, Refine: 16};
  const list = matchTemples([hero, real, {...real, Tier: 2}, {...real, Refine: 19}, {...real, Level: 10}], hero);
  assert.deepEqual(list, [real]);
  const rival = matchup(hero, list)[1];
  assert.equal(rival.hero, real);
  assert.equal(rival.hp, 113);
  assert.equal(rival.hero.Player.Avatar, "/avatar/a");
  assert.equal(rival.hero.Icon, "/cover/b");
  assert.deepEqual(matchTemples([real], {...hero, Refine: 35}), [real]);
  assert.throws(() => matchup(hero, []), /暂无/);
});

test("losing steps down through actual temples without modifying the player or the pool", () => {
  const hero = {...rookie, Level: 5, Tier: 3, Refine: 15};
  const opponents = [hero, {...hero, Tier: 2, Refine: 10}, {...hero, Tier: 1, Refine: 5}];
  for (let losses = 0; losses < 3; losses++) {
    const matches = matchTemples(opponents, hero, losses);
    assert.deepEqual(matches, [opponents[losses]]);
  }
  assert.equal(hero.Refine, 15);
  assert.equal(matchTemples([rookie], rookie, 2)[0], rookie);
});

test("daily practice completes on first win or third finish, draws break loss streaks", () => {
  const fresh = dailyProgress();
  const lost = recordMatch(fresh, -3);
  assert.deepEqual(lost, {played: 1, losses: 1, done: false});
  assert.deepEqual(recordMatch(lost, 0), {played: 2, losses: 0, done: false});
  assert.deepEqual(recordMatch(fresh, 1), {played: 1, losses: 0, done: true});
  const twice = recordMatch(lost, -1);
  assert.equal(twice.losses, 2);
  for (const result of [-1, 0, 1]) {
    const complete = recordMatch(twice, result);
    assert.deepEqual(complete, {played: 3, losses: 0, done: true});
    assert.equal(recordMatch(complete, -1), complete);
  }
});

test("batched simulation agrees with uninterrupted play and reports both sides", () => {
  const hero = {...rookie, Refine: 25};
  const rng = () => {
    let seed = 43;
    return () => (seed = seed * 16807 % 2147483647) / 2147483647;
  };
  const random = rng();
  const stats = simulate(pool, hero, [hero], 40, random);
  simulate(pool, hero, [hero], 60, random, stats);
  assert.deepEqual(stats, simulate(pool, hero, [hero], 100, rng()));
  assert.equal(stats.wins + stats.draws + stats.losses, 100);
  assert.equal(stats.moves.reduce((a, b) => a + b), 4 * stats.rounds);
  assert.ok(stats.redraws.every(n => n > 0 && n <= 300));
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

test("star barrier absorbs attacks once and fatigue bypasses it", () => {
  const p = fighter({...rookie, StarForces: 10000});
  assert.equal(p.barrier, 6);
  const cards = Array(4).fill(hand[0]);
  const guard = plan(p, cards, [2,2,2,2]);
  const attack = plan(p, cards, [1,1,1,1]);
  const first = resolve([p,p], [guard,attack], 1).players[0];
  assert.equal(first.hp, p.hp-17);
  assert.equal(first.barrier, 0);
  assert.equal(resolve([first,p], [guard,attack], 2).players[0].damage, 23);
  assert.equal(resolve([p,p], [guard,guard], 8).players[0].barrier, 6);
  assert.equal(fighter({...rookie, StarForces: 999999}).barrier, 12);
});

test("high levels no longer penalize battle healing, settlement keeps its ratio", () => {
  const high = quote(pool[0], 32, 10);
  assert.equal(high.base[2], quote(pool[0], 32, 1).base[2]);
  assert.equal(high.charge, 1);
  assert.equal(fighter({...rookie, Level: 10}).opener, 9);
  assert.deepEqual([0,5,25,35,50,75].map(Refine=>fighter({...rookie, Refine}).attackPermille), [0,20,100,130,175,175]);
});

test("public cards influence decisions without the other side's actual moves", () => {
  const mine = {...fighter(),hp:70};
  const rival = fighter();
  const card = (base) => ({market:{base, filled:1}, specialty:0, bonus:0});
  const decide = base => auto(mine, [card([12,16,12])], () => .5, rival, [card(base)])[0];
  assert.equal(decide([50,1,1]), 2);
  assert.equal(decide([1,50,1]), 0);
  assert.equal(decide([12,1,1]), 2);
  assert.equal(auto(fighter(), [card([1,16,12])], () => .5, {...rival,hp:50}, [card([1,1,50])])[0], 1);
});

test("Lotus critical includes specialty once, caps the increase and never changes rewards", () => {
  const card = {...hand[0], Lotus:true};
  assert.deepEqual([0,1,2,3].map(m=>power(card,m)), [36,35,15,0]);
  assert.equal(power(card,1,true), 41);
  assert.equal(power({...card,market:{...card.market,filled:0}},0),0);
  assert.deepEqual(card.market.base,[18,23,10]);
});
