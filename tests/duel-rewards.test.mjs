import test from "node:test";
import assert from "node:assert/strict";
import {deal, hold, lastRound, rookie} from "../src/modules/duel/engine.mjs";
import {
  account, begin, claim, complete, defaultTicketUnits, drawRandom, expire, leave, lease, practiceOwner, preview, reserve, rewardBook
} from "../src/modules/duel/rewards.mjs";

test("大厅仅在今日三份额度完整且可购票时默认三倍，重试沿用原票", () => {
  const lobby = {state: {phase: "idle"}, selling: true, remaining: 3};
  assert.equal(defaultTicketUnits(lobby), 3);
  for (const remaining of [2, 1, 0, undefined]) {
    assert.equal(defaultTicketUnits({...lobby, remaining}), 0);
  }
  assert.equal(defaultTicketUnits({...lobby, selling: false}), 0);
  for (const phase of ["playing", "pending"]) {
    assert.equal(defaultTicketUnits({...lobby, state: {phase}}), 0);
  }
  assert.equal(defaultTicketUnits({...lobby, remaining: 0, state: {phase: "retry", units: 2}}), 2);
});

test("practice progress follows the authenticated player ID across nickname changes and excludes demo tickets", () => {
  const alice = practiceOwner({Id: 7, Nickname: "same"});
  assert.equal(alice, practiceOwner({Id: 7, Nickname: "renamed"}));
  assert.notEqual(alice, practiceOwner({Id: 8, Nickname: "same"}));
  assert.notEqual(alice, practiceOwner({Nickname: "same"}));
  assert.equal(practiceOwner(), "demo");
});

const hero = {Id: 50, Level: 5, Assets: 900, Sacrifices: 1000};
const makeCard = Id => ({
  Id, Name: String(Id), Level: 5, Supply: 200, Price: 100, AveragePrice: 90, ListedPrice: 15,
  Bids: [{Price: 100, Amount: 12}, {Price: 90, Amount: 3}], market: {shares: 50}
});
const hand = (move, start = 1) => Array.from({length: 4}, (_, i) => ({move, card: makeCard(start + i)}));
function pending(actions, target = hero, units = 1) {
  const book = rewardBook();
  const {id} = begin(book, "a", units, target);
  reserve(book, "a", id, 1, actions);
  complete(book, "a", id, 1);
  return {book, id, user: account(book, "a")};
}

test("three stakes stay capped through round eight, including repeats, high weights and redraws", () => {
  for (const units of [1, 2, 3]) {
    const book = rewardBook();
    const ticket = begin(book, "a", units, hero);
    const actions = hand(1);
    for (const {card} of actions) {
      card.market.shares = 60;
      card.replaced = makeCard(99);
    }
    for (let r = 1; r <= lastRound; r++) {
      assert.equal(reserve(book, "a", ticket.id, r, actions), 200 * units);
      assert.equal(ticket.rows.length, 4);
      assert.throws(() => reserve(book, "a", ticket.id, r, actions));
    }
    assert.throws(() => reserve(book, "a", ticket.id, 9, actions));
    complete(book, "a", ticket.id, 1);
    const receipt = claim(book, "a", ticket.id);
    assert.equal(receipt.funded, 200 * units);
    assert.equal(receipt.financing, 1600 * units);
    assert.equal(receipt.fee, 1000 * units);
    assert.equal(book.spent[99], undefined);
  }
});

test("a held slot survives four rounds without admitting any new fifth-round reward", () => {
  const book = rewardBook();
  const ticket = begin(book, "a", 1, hero);
  const first = hand(1);
  first[0].move = hold;
  reserve(book, "a", ticket.id, 1, first);
  for (let round = 2; round <= 5; round++) {
    const actions = hand(0, 4 * round - 3);
    actions.push({move: round === 5 ? 2 : hold, card: {...makeCard(1), retained: true}});
    reserve(book, "a", ticket.id, round, actions);
  }
  assert.equal(ticket.playedCards, 16);
  assert.deepEqual(ticket.rows.map(r => r.card.Id).sort((a,b) => a-b), Array.from({length:16}, (_,i) => i+1));
  assert.equal(ticket.rows.find(r => r.card.Id === 1).plays[0].round, 5);
});

test("delaying with fresh expensive cards cannot change reward roles, actions or amounts after 16 plays", () => {
  const book = rewardBook();
  const ticket = begin(book, "a", 3, hero);
  for (let r = 1; r <= 4; r++) reserve(book, "a", ticket.id, r, hand(2, r * 4));
  const locked = structuredClone(ticket.rows);
  for (let r = 5; r <= 8; r++) {
    const actions = hand(0, r * 4);
    for (const {card} of actions) card.Bids[0].Price = 99999;
    reserve(book, "a", ticket.id, r, actions);
    assert.deepEqual(ticket.rows, locked);
  }
  complete(book, "a", ticket.id, 1);
  const receipt = claim(book, "a", ticket.id);
  assert.equal(receipt.sale, 0);
  assert.equal(receipt.rows.length, 16);
});

test("retained cards are excluded until played, and split actions are grouped by character", () => {
  const book = rewardBook();
  const ticket = begin(book, "a", 1, hero);
  const actions = hand(0);
  actions[0].move = actions[1].move = hold;
  reserve(book, "a", ticket.id, 1, actions);
  assert.deepEqual(ticket.rows.map(r => r.card.Id), [3, 4]);
  assert.throws(() => reserve(book, "a", ticket.id, 2, hand(1)));
  const retained = actions.slice(0, 2).map(({card}, i) => ({card: {...card, retained: true}, move: i ? hold : 1}));
  reserve(book, "a", ticket.id, 2, [...hand(1, 3), ...retained]);
  complete(book, "a", ticket.id, 1);
  const result = preview(book, "a", ticket.id);
  assert.equal(result.rows.find(r => r.card.Id === 1).plays.length, 1);
  assert.equal(result.rows.find(r => r.card.Id === 2), undefined);
  const mixed = result.rows.find(r => r.card.Id === 3);
  assert.equal(mixed.plays.length, 2);
  assert.equal(mixed.filled, 15);
  assert.equal(mixed.funded, 0);
  assert.equal(mixed.held, mixed.count - mixed.filled);
  const all = new Set(result.rows.map(r => r.card.Id));
  const kept = claim(book, "a", ticket.id, all);
  assert.equal(kept.held, 200);
  assert.equal(kept.net, -1000);
});

test("competing tickets cannot reuse reserved stock or spent bid depth, even with partial supply", () => {
  const book = rewardBook();
  const actions = hand(0);
  for (const {card} of actions) card.Supply = 60;
  const a = begin(book, "a", 1, hero);
  const b = begin(book, "b", 1, hero);
  assert.equal(reserve(book, "a", a.id, 1, actions), 200);
  assert.equal(reserve(book, "b", b.id, 1, actions), 40);
  assert.throws(() => claim(book, "a", a.id));
  complete(book, "a", a.id, 1);
  complete(book, "b", b.id, 1);
  assert.throws(() => begin(book, "a", 2, hero));
  const first = claim(book, "a", a.id);
  assert.equal(first.filled, 60);
  assert.equal(first.sale, 5850.6);
  assert.equal(first.held, 140);
  const second = claim(book, "b", b.id);
  assert.equal(second.refund, 800);
  assert.equal(second.held, 40);
  assert.equal(second.sale, 0);
  assert.deepEqual(Object.values(book.spent), [60, 60, 60, 60]);
  const c = begin(book, "c", 3, hero);
  assert.equal(reserve(book, "c", c.id, 1, actions), 0);
  complete(book, "c", c.id, 1);
  assert.equal(claim(book, "c", c.id).net, 0);
});

test("an opponent releasing stock after the last eligible card cannot change an existing lock", () => {
  const book = rewardBook();
  const a = begin(book, "a", 3, hero);
  const b = begin(book, "b", 3, hero);
  reserve(book, "a", a.id, 1, hand(2));
  for (let r = 1; r <= 4; r++) reserve(book, "b", b.id, r, hand(1));
  assert.equal(b.locked, 200);
  leave(book, "a", a.id);
  assert.equal(reserve(book, "b", b.id, 5, hand(0)), 200);
});

test("100 interleaved accounts do not oversubscribe shared inventory, including retries and claims", () => {
  const book = rewardBook();
  const owners = Array.from({length: 100}, (_, i) => "u" + i);
  for (const owner of owners) begin(book, owner, 3, hero);
  const inventory = () => {
    const used = {...book.spent};
    for (const {ticket} of Object.values(book.accounts)) {
      for (const row of ticket?.rows || []) {
        const id = row.card.Id;
        used[id] = (used[id] || 0) + row.count;
        assert.ok(used[id] <= row.card.Supply);
      }
    }
  };
  for (let r = 1; r <= 4; r++) {
    for (const [i, owner] of owners.entries()) {
      const {id} = account(book, owner).ticket;
      reserve(book, owner, id, r, hand(0, (i + r) % 16 + 1));
      inventory();
      if (r === 4) {
        complete(book, owner, id, i % 3 ? 1 : -1);
        if (i % 3) claim(book, owner, id);
      }
    }
  }
  for (const owner of owners) {
    const user = account(book, owner);
    if (!user.ticket) continue;
    const {id} = begin(book, owner, 3, hero);
    reserve(book, owner, id, 1, hand(0));
    complete(book, owner, id, 1);
    claim(book, owner, id);
  }
  assert.ok(Object.values(book.spent).every(n => n <= 200));
  assert.ok(Object.values(book.sold).every(n => n <= 15));
});

test("expiry and exit free locks without refreshing hands, spending twice, or accepting stale operations", () => {
  const book = rewardBook();
  const pool = Array.from({length: 16}, (_, i) => makeCard(i + 1));
  const ticket = begin(book, "a", 3, hero, 0);
  const {id} = ticket;
  const opening = deal(pool, drawRandom(ticket, 1));
  reserve(book, "a", id, 1, hand(1), 0);
  assert.throws(() => begin(book, "a", 3, hero, 1));
  expire(book, lease);
  assert.equal(ticket.locked, 0);
  assert.equal(ticket.progress.played, 0);
  const retry = begin(book, "a", 3, hero);
  assert.notEqual(retry.id, id);
  assert.deepEqual(deal(pool, drawRandom(retry, 1)), opening);
  assert.throws(() => reserve(book, "a", id, 1, hand(1)));
  leave(book, "a", id);
  assert.equal(retry.phase, "playing");
  reserve(book, "a", retry.id, 1, hand(1));
  leave(book, "a", retry.id);
  assert.equal(retry.locked, 0);
  assert.equal(account(book, "a").used, 3);
  const b = begin(book, "b", 3, hero);
  assert.equal(reserve(book, "b", b.id, 1, hand(1)), 600);
});

test("only the qualifying match pays, including third loss, and duplicate submissions return the initial receipt", () => {
  const book = rewardBook();
  for (let i = 0; i < 3; i++) {
    const {id} = begin(book, "a", 3, hero);
    reserve(book, "a", id, 1, hand(2, i * 4 + 1));
    const ticket = complete(book, "a", id, -1);
    if (i < 2) {
      assert.equal(ticket.locked, 0);
      assert.throws(() => claim(book, "a", id));
    } else {
      const receipt = claim(book, "a", id);
      assert.deepEqual(receipt.rows.map(r => r.card.Id), [9, 10, 11, 12]);
      const after = structuredClone(book);
      assert.equal(claim(book, "a", id, new Set([9])), receipt);
      assert.deepEqual(book, after);
      assert.throws(() => begin(book, "a", 1, hero));
    }
  }
});

test("financing respects simulated old holdings, cost, ICO and sacrifice exemptions", () => {
  const {book, id, user} = pending(hand(1));
  user.holdings = {
    1: {count: 50, cost: 30}, 2: {count: 0, cost: 10, icoRestricted: true},
    3: {count: 50, cost: 30, sacrifices: 500}
  };
  const receipt = claim(book, "a", id);
  assert.deepEqual(receipt.rows.map(r => r.financing), [0, 0, 1200, 400]);
  assert.equal(receipt.held, 100);
  assert.equal(user.holdings[3].count, 50);
});

test("charge spends one shard for a batch, prioritizes efficient cards, caps and keeps incomplete groups", () => {
  const actions = hand(2);
  actions[0].card.Level = 1;
  actions[1].card.Id = hero.Id;
  actions[2].card.Level = 3;
  const {book, id, user} = pending(actions, {...hero, Assets: 921});
  const result = preview(book, "a", id);
  assert.equal(user.shards, 1);
  assert.deepEqual(result.rows.map(r => r.gain), [4, 0, 25, 50]);
  assert.equal(result.consumed, 132);
  assert.equal(result.held, 68);
  assert.equal(result.gain, 79);
  assert.equal(claim(book, "a", id).shards, 1);
  assert.equal(user.shards, 0);
  assert.equal(user.energy[hero.Id], 79);
  const next = begin(book, "a", 2, hero);
  reserve(book, "a", next.id, 1, hand(2));
  complete(book, "a", next.id, 2);
  const again = claim(book, "a", next.id);
  assert.equal(again.shards, 0);
  assert.equal(again.held, 400);
  assert.equal(again.capacity, 21);
});

test("full, missing, no shard, all kept and sub-unit batches consume nothing", () => {
  for (const target of [rookie, {...hero, Assets: 1000}, hero]) {
    const {book, id, user} = pending(hand(2), target);
    if (target === hero) user.shards = 0;
    assert.equal(claim(book, "a", id).held, 200);
    assert.equal(user.receipt.shards, 0);
  }
  const {book, id} = pending(hand(2));
  assert.equal(claim(book, "a", id, new Set([1, 2, 3, 4])).shards, 0);
  const small = hand(2);
  for (const {card} of small) card.Supply = card.market.shares = 31;
  const batch = pending(small, {...hero, Level: 12});
  assert.equal(claim(batch.book, "a", batch.id).shards, 0);
  assert.equal(batch.user.receipt.held, 124);
});

test("daily boundary is Beijing midnight and invalid stakes do not consume daily quota", () => {
  const now = Date.parse("2026-12-12T16:00:00Z");
  const book = rewardBook(now);
  assert.equal(book.day, rewardBook(now - 1).day + 1);
  for (const n of [0, -1, 1.5, 4, NaN]) assert.throws(() => begin(book, "a", n, hero));
  assert.equal(account(book, "a").used, 0);
});
