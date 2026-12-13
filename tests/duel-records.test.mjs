import assert from "node:assert/strict";
import test from "node:test";
import {addRecord, matchRecord, playerStandings, recent, standings, summary} from "../src/modules/duel/records.mjs";

const fighter = (Id, user, hp) => ({hp, hero: {
  Id, Name: "主将" + Id, Refine: 7, Tier: 2, Player: {Id: user, Nickname: "同名"},
  market: {Bids: []}
}});
function game(id, outcome, mode = "托管", hero = 100, rival = 2) {
  return matchRecord(id, [fighter(hero, 1, outcome), fighter(200, rival, 0)], [], mode, 0);
}

test("a finished auto match credits both players and a draw credits neither with a win", () => {
  const games = [game(1, 1), game(2, -1), game(3, 0)];
  const players = playerStandings(games, "托管");
  assert.equal(players.length, 2);
  for (const row of players) {
    assert.equal(row.games, 3);
    assert.equal(row.rate, 1 / 3);
    assert.equal(row.draws, 1);
    assert.equal(row.automatic, 3);
    assert.equal(row.defending, row.player.Id === 1 ? 0 : 3);
  }
  assert.equal(playerStandings(games, "手动").length, 0);
  assert.equal(games[0].sides[0].market, undefined);
});

test("manual and mixed attacks count as automatic defense only for the opponent", () => {
  const games = [game(1, 1, "手动"), game(2, -1, "混合"), game(3, -1, "托管", 300)];
  const players = playerStandings(games, "托管");
  const defender = players.find(row => row.player.Id === 2);
  assert.equal(defender.games, 3);
  assert.equal(defender.wins, 2);
  assert.equal(defender.defending, 3);
  assert.equal(players.find(row => row.player.Id === 1).games, 1);
  assert.equal(playerStandings(games, "手动")[0].wins, 1);
  assert.equal(playerStandings(games, "混合")[0].losses, 1);
  assert.equal(playerStandings(games).length, 2);
  assert.equal(standings(games).length, 2);
});

test("same-name players stay distinct, while an unidentifiable legacy opponent is skipped", () => {
  const matches = [game(1, 1), game(2, 1, "托管", 101, 3), game(3, -1)];
  delete matches[2].sides[1].Player.Id;
  const players = playerStandings(matches);
  assert.equal(players.length, 3);
  assert.equal(players.find(row => row.player.Id === 1).games, 3);
  assert.equal(players.find(row => row.player.Id === 2).games, 1);
});

test("qualified leaders precede one-off wins and tie by sample size", () => {
  const games = Array.from({length: 5}, (_, i) => game(i, 1));
  const more = Array.from({length: 7}, (_, i) => game(5 + i, 1, "托管", 101));
  const leaders = standings([...games, ...more, game(12, 1, "手动", 102)]);
  assert.deepEqual(leaders.map(row => row.games), [7, 5, 1]);
  assert.deepEqual(leaders.map(row => row.qualified), [true, true, false]);
  assert.deepEqual(summary([]), {games: 0, rate: 0, wins: 0, losses: 0, draws: 0});
});

test("recent history is newest first, bounded to 100 games and idempotent", () => {
  let records = [];
  for (let i = 0; i < 130; i++) records = addRecord(records, game(i, 1));
  assert.equal(records.length, 100);
  assert.equal(records[0].id, 129);
  assert.equal(records.at(-1).id, 30);
  assert.equal(addRecord(records, game(129, -1)), records);
  assert.equal(summary(records).wins, 100);
});

test("Beijing midnight resets today's view but not the archive or the seven-day view", () => {
  const now = Date.parse("2026-12-13T00:00:00+08:00");
  const records = [0, 1, 6 * 86400000, 7 * 86400000].map(age => ({time: now - age}));
  assert.equal(recent(records, 1, now).length, 1);
  assert.equal(recent(records, 7, now).length, 3);
  assert.equal(recent(records, 0, now).length, 4);
});
