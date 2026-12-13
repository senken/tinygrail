// Pipe a local practice response (Cards and Opponents) to stdin. No account or network access.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {autoPlay, deal, lastRound, matchTemples, matchup, resolve} from "../../src/modules/duel/engine.mjs";
import {begin, claim, complete, drawRandom, preview, reserve, rewardBook} from "../../src/modules/duel/rewards.mjs";

const input = JSON.parse(readFileSync(0, "utf8").trim());
const {Cards, Opponents} = input.Value ?? input;
const count = Number(process.argv[2] || 10000);
assert.ok(Cards.length >= 8 && Opponents.length && Number.isSafeInteger(count) && count > 0);
const heroes = [3, 6, 10, 15, 25, 0, 0, 0].map((Refine, i) => ({
  ...Cards[i], Refine, Tier: [2, 2, 3, 3, 3, 1, 2, 3][i], Assets: 12400, Sacrifices: 12500
}));
const candidates = heroes.map(hero => [0, 1, 2].map(losses => matchTemples(Opponents, hero, losses)));
const stats = new Map();
let matches = 0, fallback = 0, maxDraws = 0, maxCash = -Infinity, best;
function sample(name, receipt) {
  const {rows, held, filled, funded, consumed, locked, shards, gain, capacity, refund, net} = receipt;
  assert.equal(held + filled + funded + consumed, locked);
  assert.equal(locked * 5 + refund, 3000);
  assert.ok(refund >= 0 && gain <= capacity && shards === Number(gain > 0));
  assert.ok(Number.isFinite(net));
  let grossCents = 0;
  for (const {card, count, amounts, filled, sale, funded, financing, consumed, ratio, gain} of rows) {
    assert.ok(count <= card.Supply && count === amounts[0] + amounts[1] + amounts[2]);
    let unfilled = amounts[0], gross = 0;
    for (const bid of card.Bids) {
      const volume = Math.min(unfilled, bid.Amount);
      unfilled -= volume;
      gross += volume * bid.Price;
    }
    assert.equal(filled, amounts[0] - unfilled);
    assert.equal(sale, Math.round(gross * 0.995 * 100) / 100);
    assert.ok(financing <= funded * 8);
    grossCents += Math.round(sale * 100) + Math.round(financing * 100);
    assert.equal(consumed, ratio * gain);
  }
  assert.equal(net, (grossCents + 100 * (refund - 3000)) / 100);
  if (name === "auto" && net > maxCash) {
    maxCash = net;
    const top = rows.reduce((a, b) => a.sale > b.sale ? a : b);
    best = {sale: receipt.sale, financing: receipt.financing, top: top.card.Name,
      filled: top.filled, firstBid: top.card.Bids[0], proceeds: top.sale};
  }
  const values = stats.get(name) || {cash: [], roles: 0, maxShares: 0, shortages: 0, shards: 0, gain: 0};
  values.cash.push(net);
  values.roles += rows.length;
  values.maxShares = Math.max(values.maxShares, locked);
  values.shortages += Number(refund > 0);
  values.shards += shards;
  values.gain += gain;
  stats.set(name, values);
}

for (let i = 0; i < count; i++) {
  const index = i % heroes.length, hero = heroes[index];
  const book = rewardBook();
  const seed = Math.imul(i + 1, 2654435761) >>> 0;
  let ticket;
  do {
    matches++;
    ticket = begin(book, "player", 3, hero);
    ticket.seed = seed;
    const ai = drawRandom(ticket, 0);
    let players = matchup(hero, candidates[index][ticket.progress.losses], ai);
    let draws = 0;
    for (let r = 1; r <= lastRound; r++) {
      const random = drawRandom(ticket, r);
      const hands = deal(Cards, random, [], players);
      const mine = autoPlay(players[0], hands[0], Cards, random);
      const rival = autoPlay(players[1], hands[1], Cards, ai);
      draws += 4 + Number(mine.actions.some(a => a.card.replaced));
      assert.ok(draws <= r * 4 + 3);
      maxDraws = Math.max(maxDraws, draws);
      reserve(book, "player", ticket.id, r, mine.actions);
      const result = resolve(players, [mine, rival], r);
      players = result.players;
      if (result.over) {
        const diff = players[0].hp - players[1].hp;
        complete(book, "player", ticket.id, diff);
        if (ticket.progress.done && diff <= 0) fallback++;
        break;
      }
    }
    assert.ok(ticket.progress.played <= 3);
  } while (!ticket.progress.done);
  const receipt = claim(book, "player", ticket.id);
  assert.equal(claim(book, "player", ticket.id), receipt);
  sample("auto", receipt);

  // Compare identical deal prefixes without combat or redraws. Sell into every bid,
  // finance the rest. This isolates the effect of extra rounds from who wins.
  const stress = rewardBook();
  const forced = begin(stress, "player", 3, hero);
  forced.seed = seed;
  let baseline;
  for (let r = 1; r <= lastRound; r++) {
    const [hand] = deal(Cards, drawRandom(forced, r));
    reserve(stress, "player", forced.id, r, hand.map(card => ({card, move: card.market.filled ? 0 : 1})));
    if (r === 4 || r === lastRound) {
      const copy = structuredClone(stress);
      complete(copy, "player", forced.id, 1);
      const result = preview(copy, "player", forced.id);
      if (baseline) assert.deepEqual(result, baseline);
      else baseline = result;
      sample("round" + r, result);
    }
  }
}

console.log({cards: Cards.length, opponents: Opponents.length, count, matches, fallback, maxDraws, best});
for (const [name, {cash, roles, maxShares, shortages, shards, gain}] of stats) {
  cash.sort((a, b) => a - b);
  const avg = n => +(n / count).toFixed(2);
  console.log(name, {maxShares, shortages, avgRoles: avg(roles), shards, avgCharge: avg(gain),
    mean: avg(cash.reduce((a, b) => a + b, 0)), median: cash[Math.floor(count / 2)],
    p95: cash[Math.floor(count * 0.95)], max: cash.at(-1)});
}
