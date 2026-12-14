import { dailyProgress, recordMatch, quote, hold, holdLimit, drawCount, lastRound } from "./engine.mjs";

export const dailyLimit = 3;
export const sharesPerTicket = 200;
export const rewardCards = 16;
export const ticketPrice = 1000;

export function defaultTicketUnits({state, selling, remaining}) {
  if (state.phase === "retry") return state.units;
  return state.phase === "idle" && selling && remaining === dailyLimit ? dailyLimit : 0;
}

export const lease = 15 * 60 * 1000;
const sum = (rows, field) => rows.reduce((n, row) => n + row[field], 0);
const cents = n => Math.round(n * 100) / 100;

export function rewardBook(now = Date.now()) {
  const day = Math.floor((now + 8 * 3600000) / 86400000);
  return {day, sequence: 0, accounts: {}, spent: {}, sold: {}};
}

export function account(book, owner) {
  return book.accounts[owner] ??= {
    used: 0, shards: 1, holdings: {}, energy: {}, ticket: null, receipt: null
  };
}

function release(ticket) {
  ticket.phase = "retry";
  ticket.rows = [];
  ticket.held = [];
  ticket.round = 0;
  ticket.locked = 0;
  ticket.playedCards = 0;
}

export function expire(book, now) {
  for (const {ticket} of Object.values(book.accounts)) {
    if (ticket?.phase === "playing" && now >= ticket.expires) release(ticket);
  }
}

export function begin(book, owner, units, hero, now = Date.now()) {
  expire(book, now);
  const user = account(book, owner);
  let ticket = user.ticket;
  if (ticket) {
    if (ticket.phase !== "retry") throw new Error("已有对局或待领取的模拟奖励，请返回大厅查看。");
    if (units !== ticket.units) throw new Error("重试必须沿用原票档。");
  } else {
    if (!Number.isInteger(units) || units < 1 || user.used + units > dailyLimit) {
      throw new Error("今日模拟次数不足。");
    }
    user.used += units;
    ticket = user.ticket = {units, progress: dailyProgress(), seed: Math.floor(Math.random() * 4294967296)};
    release(ticket);
  }
  const {Id, Name, Level, Assets, Sacrifices} = hero;
  Object.assign(ticket, {
    id: book.day + "-" + ++book.sequence, phase: "playing", expires: now + lease,
    hero: {Id, Name, Level, Assets, Sacrifices}
  });
  return ticket;
}

// Quitting and restarting the same attempt must not roll another opening hand.
// Each round has its own stream so AI and animation timing cannot shift the next deal.
export function drawRandom(ticket, round) {
  if (!ticket) return Math.random;
  let seed = ticket.seed + (ticket.progress.played * lastRound + round) * 0x9e3779b9;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function active(book, owner, id, phase) {
  const ticket = account(book, owner).ticket;
  if (!ticket || ticket.id !== id || ticket.phase !== phase) throw new Error("对局已结束、过期或已在其他窗口处理。");
  return ticket;
}

export function leave(book, owner, id) {
  const ticket = account(book, owner).ticket;
  if (ticket?.id === id && ticket.phase === "playing") release(ticket);
}

// Allocate whole shares. Remove saturated roles before applying largest remainders.
function distribute(rows, amount) {
  for (const row of rows) row.count = 0;
  let open = rows.filter(row => row.limit > 0);
  while (amount && open.length) {
    const weight = sum(open, "weight");
    const full = open.filter(row => row.weight * amount >= row.limit * weight);
    if (full.length) {
      for (const row of full) {
        row.count = row.limit;
        amount -= row.count;
      }
      open = open.filter(row => !row.count);
      continue;
    }
    for (const row of open) row.count = Math.floor(row.weight * amount / weight);
    open.sort((a, b) => b.weight * amount % weight - a.weight * amount % weight);
    const left = amount - sum(open, "count");
    for (let i = 0; i < left; i++) open[i].count++;
    break;
  }
}

// Only our settled actions are eligible. A retained card enters once, when actually played.
export function reserve(book, owner, id, round, actions, now = Date.now()) {
  expire(book, now);
  const ticket = active(book, owner, id, "playing");
  if (round !== ticket.round + 1 || round > lastRound ||
      actions.length !== drawCount + ticket.held.length ||
      new Set(actions.map(a => a.card.Id)).size !== actions.length) throw new Error("出牌轮次或数量异常。");
  const held = [], rows = ticket.playedCards === rewardCards ? ticket.rows : structuredClone(ticket.rows);
  let playedCards = ticket.playedCards;
  for (const [index, {card, move}] of actions.entries()) {
    const {Id, Name, Icon, Level, Supply, Price, ListedPrice, AveragePrice, Bids, market} = card;
    const weight = market.shares;
    const saved = ticket.held[index - drawCount];
    if (!Number.isInteger(move) || move < 0 || move > hold ||
        !Number.isSafeInteger(weight) || weight < 1 || weight > Math.min(60, Supply) ||
        !!card.retained !== !!saved || (saved && (Id !== saved.Id || weight !== saved.weight))) {
      throw new Error("手牌记录异常。");
    }
    const slot = saved?.slot ?? (round - 1) * drawCount + index + 1;
    if (move === hold) {
      if (round === lastRound || held.length >= holdLimit) throw new Error("超出留牌限制。");
      held.push({Id, weight, slot});
      continue;
    }
    if (slot > rewardCards || playedCards >= rewardCards) continue;
    playedCards++;
    let row = rows.find(r => r.card.Id === Id);
    if (!row) {
      row = {card: {Id, Name, Icon, Level, Supply, Price, ListedPrice, AveragePrice, Bids},
        weight: 0, plays: []};
      rows.push(row);
    }
    row.weight += weight;
    row.plays.push({round, move, weight, limit: ticket.units * sharesPerTicket});
  }
  // Once the window closes, even another player's release cannot change the award.
  if (playedCards !== ticket.playedCards) {
    const used = {...book.spent};
    for (const other of Object.values(book.accounts)) {
      if (!other.ticket || other.ticket === ticket) continue;
      for (const row of other.ticket.rows) used[row.card.Id] = (used[row.card.Id] || 0) + row.count;
    }
    for (const row of rows) row.limit = Math.max(0, row.card.Supply - (used[row.card.Id] || 0));
    distribute(rows, ticket.units * sharesPerTicket);
    for (const row of rows) distribute(row.plays, row.count);
  }
  Object.assign(ticket, {rows, round, held, playedCards, expires: now + lease, locked: sum(rows, "count")});
  return ticket.locked;
}

export function complete(book, owner, id, diff, now = Date.now()) {
  expire(book, now);
  const ticket = active(book, owner, id, "playing");
  if (!ticket.round || !Number.isFinite(diff)) throw new Error("尚未完成对局。");
  ticket.progress = recordMatch(ticket.progress, diff);
  if (ticket.progress.done) ticket.phase = "pending";
  else release(ticket);
  return ticket;
}

function remainingBids(bids, sold) {
  return bids.map(({Amount, Price}) => {
    const used = Math.min(sold, Amount);
    sold -= used;
    return {Amount: Amount - used, Price};
  });
}

export function preview(book, owner, id, keep = new Set()) {
  const ticket = active(book, owner, id, "pending");
  const {hero, units, locked} = ticket;
  const user = account(book, owner);
  const capacity = hero.Id && hero.Sacrifices >= 500
    ? Math.max(0, hero.Sacrifices - hero.Assets - (user.energy[hero.Id] || 0)) : 0;
  let room = capacity;
  const rows = ticket.rows.filter(r => r.count).map(({card, plays, count}) => {
    const {Id} = card;
    const amounts = [0, 0, 0];
    for (const play of plays) amounts[play.move] += play.count;
    const kept = keep.has(Id);
    const [sell, finance, charge] = kept ? [0, 0, 0] : amounts;
    const bids = remainingBids(card.Bids, book.sold[Id] || 0);
    const {filled, sale, financePrice, ratio} = quote({...card, Bids: bids}, sell, hero.Level);
    const reasons = [];
    if (sell > filled) reasons.push("买盘不足");
    // Scratch initializes new positions at ₵10 and leaves existing cost unchanged.
    const position = user.holdings[Id] || {count: 0, cost: 10};
    const cost = position.cost;
    let funded = finance;
    if (finance && position.icoRestricted) {
      funded = 0;
      reasons.push("ICO 限制期");
    } else if (finance && finance < 100 && !(position.sacrifices >= 500) &&
        finance !== position.count + count - filled) {
      funded = 0;
      reasons.push("不足 100 股且非清仓");
    }
    return {card, plays, count, amounts, kept, filled, sale, funded, cost,
      financing: cents(Math.min(cost, financePrice) * funded * 0.8),
      charge, ratio, consumed: 0, gain: 0, reasons};
  });
  // One shard per successful batch. Never borrow shares to round up a partial group.
  for (const row of rows.slice().sort((a, b) => a.ratio - b.ratio)) {
    if (row.charge) {
      if (!hero.Id || hero.Sacrifices < 500) row.reasons.push("无可充能圣殿");
      else if (row.card.Id === hero.Id) row.reasons.push("不能自充");
      else if (!room) row.reasons.push("圣殿已满");
      else if (!user.shards) row.reasons.push("缺星光碎片");
      else {
        row.gain = Math.min(room, Math.floor(row.charge / row.ratio));
        row.consumed = row.gain * row.ratio;
        room -= row.gain;
        if (row.consumed < row.charge) row.reasons.push(room ? "不足一组" : "圣殿已满");
      }
    }
    row.held = row.count - row.filled - row.funded - row.consumed;
    if (!Number.isSafeInteger(row.held) || row.held < 0) throw new Error("股份结算异常。");
  }
  const fee = ticketPrice * units, refund = fee - locked * ticketPrice / sharesPerTicket;
  const sale = cents(sum(rows, "sale")), financing = cents(sum(rows, "financing"));
  const held = sum(rows, "held"), filled = sum(rows, "filled"), funded = sum(rows, "funded"), consumed = sum(rows, "consumed");
  if (held + filled + funded + consumed !== locked || refund < 0) throw new Error("股份总数异常。");
  return {id, hero, units, locked, rows, held, filled, funded, consumed, sale, financing,
    fee, refund, net: cents(sale + financing + refund - fee), capacity, gain: capacity - room,
    shards: Number(room < capacity)};
}

export function claim(book, owner, id, keep) {
  const user = account(book, owner);
  if (user.receipt?.id === id) return user.receipt;
  const receipt = preview(book, owner, id, keep);
  for (const row of receipt.rows) {
    const key = row.card.Id;
    book.spent[key] = (book.spent[key] || 0) + row.count;
    book.sold[key] = (book.sold[key] || 0) + row.filled;
    const position = user.holdings[key] ??= {count: 0};
    position.count += row.held;
    position.cost = row.cost;
  }
  user.shards -= receipt.shards;
  if (receipt.gain) user.energy[receipt.hero.Id] = (user.energy[receipt.hero.Id] || 0) + receipt.gain;
  user.ticket = null;
  user.receipt = receipt;
  return receipt;
}

export function practiceOwner(player) {
  return Number.isSafeInteger(player?.Id) && player.Id > 0 ? "player:" + player.Id : "demo";
}

// IndexedDB serializes readwrite transactions across tabs. Resolve only after
// commit, so two simultaneous claims always see the same winning receipt.
export function transact(owner, update, withRecords = false) {
  const key = owner === "demo" ? "today" : "today:" + owner;
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("tg-duel-practice", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("simulation");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("simulation", "readwrite");
      db.close();
      const store = tx.objectStore("simulation");
      // Keep history across Beijing midnight, but never load it on each turn.
      const historyKey = "matches:" + owner;
      const history = withRecords ? store.get(historyKey) : null;
      const read = store.get(key);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || new Error("模拟进度未保存。"));
      read.onsuccess = () => {
        try {
          const now = Date.now();
          const today = rewardBook(now);
          const book = read.result?.day === today.day ? read.result : today;
          expire(book, now);
          const matches = history?.result || [];
          const archive = {matches};
          result = update(book, archive);
          if (history && archive.matches !== matches) store.put(archive.matches, historyKey);
          store.put(book, key);
        } catch (error) {
          reject(error);
          tx.abort();
        }
      };
    };
  });
}
