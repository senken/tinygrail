// Use ordinary cards only to isolate the value of the opposing hand.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fighter, rookie, deal, auto, autoRedraw, plan, resolve, lastRound} from "../../src/modules/duel/engine.mjs";

const decks = JSON.parse(readFileSync(process.argv[2], "utf8")).map(deck => deck.filter(card => !card.Lotus));
const count = Number(process.argv[3] || 12000);
assert.ok(decks.length && decks.every(deck => deck.length >= 6) && Number.isSafeInteger(count) && count > 0);
let seed = 41221;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const hero = {...rookie, Tier: 3, Level: 5, Refine: 10};
let wins = 0, losses = 0, draws = 0;
for (let game = 0; game < count; game++) {
  const pool = decks[game % decks.length];
  const informed = game % 2;
  let players = [fighter(hero), fighter(hero)];
  for (let round = 1; round <= lastRound; round++) {
    const hands = deal(pool, random, [], players).map((hand, i) => autoRedraw(players[i], hand, pool, random));
    const plans = players.map((player, i) => {
      const moves = i === informed
        ? auto(player, hands[i], random, players[1-i], hands[1-i])
        : auto(player, hands[i], random);
      return plan(player, hands[i], moves, true, true);
    });
    const result = resolve(players, plans, round);
    players = result.players;
    if (result.over) {
      const diff = players[informed].hp - players[1-informed].hp;
      if (diff > 0) wins++;
      else if (diff < 0) losses++;
      else draws++;
      break;
    }
  }
}
assert.equal(wins + losses + draws, count);
console.log({wins, losses, draws, winRate: wins / count});
