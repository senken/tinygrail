export const moves = ["出售", "融资", "充能", "保留"];
export const hold = 3;
export const holdLimit = 2;
export const drawCount = 4;
export const lastRound = 8;
export const resonanceLimit = 2;
export const matchRange = 2;
const clampRefine = rank => Math.max(0, Math.min(25, rank));
export const rookie = { Name: "见习主将", Level: 1, Tier: 1, Refine: 0, Assets: 1, Sacrifices: 1 };

export function fighter(hero = rookie) {
  const rank = clampRefine(hero.Refine);
  const max = 100 + Math.max(1, Math.min(3, hero.Tier)) * 6;
  const ratio = Math.min(1, hero.Assets / Math.max(1, hero.Sacrifices));
  return {
    hero, max, hp: max - Math.floor(10 * (1 - ratio)),
    reserve: Math.min(3, Math.floor(rank / 3)),
    opener: Math.max(0, Math.min(10, hero.Level - 1)),
    barrier: Math.min(12, Math.round(2 * Math.log2(1 + Math.max(0, hero.StarForces || 0) / 1500))),
    attackPermille: 4 * rank + 3 * Math.max(0, Math.min(25, hero.Refine - 25)), attackRemainder: 0,
    redraws: Math.max(0, Math.floor(rank / 5) - 2),
    convert: rank >= 3, first: true
  };
}

const cents = value => Math.round(value * 100) / 100;
export const cashScale = 3400;
const attackPoints = cash => Math.min(72, Math.round(16 * Math.log2(1 + cash / cashScale)));

export function quote(card, shares, heroLevel) {
  let filled = 0;
  let gross = 0;
  for (const bid of card.Bids) {
    const amount = Math.min(shares - filled, bid.Amount);
    gross += bid.Price * amount;
    filled += amount;
    if (filled === shares) break;
  }
  const sale = cents(gross * 0.995);
  const reference = Math.min(card.Price, card.AveragePrice || card.Price);
  const financePrice = Math.min(400, Math.max(reference, card.ListedPrice));
  const finance = cents(financePrice * shares * 0.8);
  const ratio = 2 ** Math.min(5, Math.max(0, heroLevel - card.Level - 1));
  const charge = Math.ceil(shares / ratio);
  const base = [attackPoints(sale), attackPoints(finance), Math.round(4 * Math.log2(1 + shares / 5))];
  return {shares, value: cents(shares * card.Price), filled, sale, finance, financePrice, charge, ratio, base};
}

function draw(deck, player, random) {
  const [card] = deck.splice(Math.floor(random() * deck.length), 1);
  const limit = Math.min(60, card.Supply);
  const minimum = Math.min(10, limit);
  const shares = minimum + Math.floor(random() * (limit - minimum + 1));
  const market = quote(card, shares, player.hero.Level);
  const specialty = market.filled ? Math.floor(random() * 3) : 1 + Math.floor(random() * 2);
  return {...card, market, specialty, bonus: 4 + Math.min(4, Math.max(0, card.Level - 1))};
}

export function deal(pool, random = Math.random, saved = [], players = [fighter(), fighter()]) {
  if (pool.length < drawCount + saved.length) throw new Error("卡池不足，无法发满手牌");
  return Array.from({length: 2}, (_, side) => {
    const deck = side ? pool.slice() : pool.filter(card => !saved.some(held => card.Id === held.Id));
    const fresh = Array.from({length: drawCount}, () => draw(deck, players[side], random));
    return side ? fresh : fresh.concat(saved.map(({replaced, ...card}) => ({...card, retained: true})));
  });
}

export function canRedraw(player, hand, pool) {
  return player.redraws > 0 && hand.length < pool.length && !hand.some(card => card.replaced);
}

export function redraw(player, hand, pool, index, random = Math.random) {
  if (!canRedraw(player, hand, pool) || !hand[index] || hand[index].retained) {
    throw new Error("本轮无法重抽这张牌");
  }
  const deck = pool.filter(card => !hand.some(held => held.Id === card.Id));
  const next = hand.slice();
  next[index] = {...draw(deck, player, random), replaced: hand[index]};
  return next;
}

// Only evaluate our own unassigned cards. Keep strong hands and save limited redraws.
export function autoRedraw(player, hand, pool, random = Math.random, assigned = []) {
  if (canRedraw(player, hand, pool)) {
    let weakest = -1, threshold = 17;
    hand.forEach((card, index) => {
      if (card.Lotus || card.retained || assigned[index] != null) return;
      const score = Math.max(card.market.filled ? power(card, 0) + 4 : 0, power(card, 1),
        Math.min(player.max - player.hp, power(card, 2)));
      if (score < threshold) {
        weakest = index;
        threshold = score;
      }
    });
    if (weakest >= 0) hand = redraw(player, hand, pool, weakest, random);
  }
  return hand;
}

export function autoPlay(player, hand, pool, random = Math.random, assigned = [], rival, opposing) {
  hand = autoRedraw(player, hand, pool, random, assigned);
  return plan(player, hand, auto(player, hand, random, rival, opposing, assigned), true, true);
}

// Mirror DuelGame.Suggest. Only the cards in play and public energy are inputs.
export function auto(player, hand, random = Math.random, rival, opposing = [], assigned = []) {
  let room = (player.max - player.hp) * drawCount;
  const noise = () => (random() - .5) * 6;
  return hand.map((card, index) => {
    const other = opposing[index];
    let sale = 0, finance = 0, charge = 0;
    if (other?.market && rival) {
      sale = other.market.filled ? Math.exp((power(other, 0) + 3) / 6) : 0;
      finance = Math.exp(power(other, 1) / 6);
      charge = Math.exp(Math.min((rival.max - rival.hp) * drawCount, power(other, 2)) / 6);
      const sum = sale + finance + charge;
      sale /= sum;
      finance /= sum;
      charge /= sum;
    }
    const sell = card.market.filled ? power(card, 0) + 10 * finance - 14 * charge + noise() : -Infinity;
    const fund = power(card, 1) + noise();
    const heal = Math.min(room, power(card, 2)) + 12 * sale - 7 * finance - 2 + noise();
    const move = assigned[index] ?? (heal > Math.max(sell, fund) ? 2 : sell >= fund ? 0 : 1);
    if (move === 2) room = Math.max(0, room - power(card, 2));
    return move;
  });
}

export function autoTurn(players, hands, pool, random = Math.random) {
  const cards = players.map((p, i) => autoRedraw(p, hands[i], pool, random));
  return players.map((p, i) => plan(p, cards[i], auto(p, cards[i], random, players[1-i], cards[1-i]), true, true));
}

export function power(card, move, change = false) {
  if (move === hold) return 0;
  if (move === 0 && !card.market.filled) return 0;
  const points = card.market.base[move] + (change || card.specialty === move ? card.bonus : 0);
  return card.Lotus ? points + Math.min(12, Math.round(points / 2)) : points;
}

export function plan(player, hand, choices, boost = false, convert = false) {
  let changed = -1;
  if (convert && player.convert) {
    hand.forEach((card, index) => {
      if (choices[index] != null && choices[index] !== hold && choices[index] !== card.specialty &&
          (changed < 0 || card.bonus > hand[changed].bonus)) changed = index;
    });
  }
  const actions = hand.map((card, index) => {
    const move = choices[index];
    if (move == null) return null;
    if (!Number.isInteger(move) || !moves[move]) throw new Error("无效操作");
    if (move === 0 && !card.market.filled) throw new Error("无公开买单，不能出售");
    return {card, move, power: power(card, move, index === changed)};
  });
  const attacks = actions.some(action => action && action.move < 2);
  const cost = boost ? Math.min(player.reserve, resonanceLimit) : 0;
  const first = player.first && attacks ? player.opener ?? Math.min(4, Math.max(0, player.hero.Level - 1)) : 0;
  const saved = actions.filter(action => action?.move === hold).map(action => action.card);
  return {actions, changed, cost, first, attacks, saved};
}

export function resolve(players, plans, round) {
  const count = plans[1].actions.length;
  const retained = plans[0].actions.filter(action => action?.card.retained).length;
  if (!count || plans[0].actions.length !== count + retained || plans.some(side => side.actions.includes(null))) {
    throw new Error("请为每张牌分配操作");
  }
  if (plans[1].saved.length || plans[0].saved.length > holdLimit || (round >= lastRound && plans[0].saved.length)) {
    throw new Error("最多保留两张，末回合不能留牌");
  }
  const fatigue = Math.max(0, round - 5) * 5;
  const lanes = plans[0].actions.map((action, index) => {
    const other = plans[1].actions[index];
    if (action.move === hold) return "保留";
    if (!other) return "追加行动";
    if (action.move === other.move) return "同招";
    return ["出售抢先 +10", "融资穿盾", "充能反击"][action.move === (other.move + 2) % 3 ? action.move : other.move];
  });
  const results = plans.map((side, index) => {
    const player = players[index];
    let attack = 0, healing = 0, guard = 0, retaliation = 0;
    side.actions.forEach(({move, power}, slot) => {
      if (move === hold) return;
      const opposing = plans[1 - index].actions[slot]?.move;
      if (move === 2) {
        healing += power;
        if (opposing === 0) {
          guard += 12;
          retaliation += 10;
        }
      } else {
        attack += power + (move === 0 && opposing === 1 ? 10 : 0);
      }
    });
    const base = Math.round(attack / count);
    // Round the cumulative bonus, so even low ranks benefit from several small attacks.
    const earned = player.attackRemainder + base * player.attackPermille;
    const bonus = Math.floor((earned + 500) / 1000);
    return {
      bonus, attackRemainder: earned - 1000 * bonus,
      funds: base + bonus + side.first + (side.attacks ? side.cost : 0),
      heal: Math.min(player.max - player.hp, Math.round(healing / count) + (side.attacks ? 0 : side.cost)),
      shield: Math.round(guard / count),
      counter: Math.round(retaliation / count)
    };
  });
  const next = players.map((player, index) => {
    const own = results[index];
    const incoming = results[1 - index];
    const hit = Math.max(0, incoming.funds - own.shield) + incoming.counter;
    const absorbed = Math.min(player.barrier, hit);
    const damage = hit - absorbed + fatigue;
    const side = plans[index];
    return {...player, ...own, damage, absorbed, barrier: player.barrier - absorbed, hp: player.hp + own.heal - damage,
      reserve: player.reserve - side.cost, first: player.first && !side.attacks,
      redraws: player.redraws - Number(side.actions.some(action => action.card.replaced)),
      convert: player.convert && side.changed < 0};
  });
  return { players: next, lanes, fatigue, over: round >= lastRound || next.some(player => player.hp <= 0) };
}

export function dailyProgress() {
  return {played: 0, losses: 0, done: false};
}

export function recordMatch(progress, outcome) {
  if (progress.done) return progress;
  const played = progress.played + 1;
  const done = outcome > 0 || played >= 3;
  return {played, done, losses: !done && outcome < 0 ? progress.losses + 1 : 0};
}

export function matchTemples(temples, hero, losses = 0) {
  if (!temples.length) return [];
  const tierTarget = Math.max(1, hero.Tier - losses);
  const refineTarget = losses ? Math.max(0, Math.min(50, hero.Refine) - losses * 5) : hero.Refine;
  // Relax the search only when there are no real temples at or below the reduced limits.
  if (losses) {
    const lower = temples.filter(t => t.Tier <= tierTarget && t.Refine <= refineTarget);
    const close = lower.filter(t => Math.abs(t.Level - hero.Level) <= 1);
    if (lower.length) temples = close.length ? close : lower;
  }
  const distance = t => Math.abs(t.Refine - refineTarget);
  const gaps = temples.map(distance).sort((a, b) => a - b);
  const range = Math.max(matchRange, gaps[losses ? Math.min(2, gaps.length - 1) : 0]);
  const nearby = temples.filter(t => distance(t) <= range);
  const tierGap = t => Math.abs(t.Tier - tierTarget);
  const tier = Math.min(...nearby.map(tierGap));
  const peers = nearby.filter(t => tierGap(t) === tier);
  const others = peers.filter(t => t.Id !== hero.Id);
  const candidates = others.length ? others : peers;
  const levelGap = t => Math.abs(t.Level - hero.Level);
  const gap = Math.max(1, Math.min(...candidates.map(levelGap)));
  return candidates.filter(t => levelGap(t) <= gap);
}

export function matchup(hero, rivals, random = Math.random) {
  if (!rivals.length) throw new Error("暂无可匹配的圣殿");
  return [fighter(hero), fighter(rivals[Math.floor(random() * rivals.length)])];
}

export function simulate(pool, hero, rivals, count, random = Math.random, stats = {
  wins: 0, draws: 0, losses: 0, rounds: 0, moves: [0, 0, 0], redraws: [0, 0]
}) {
  for (let game = 0; game < count; game++) {
    let players = matchup(hero, rivals, random);
    for (let round = 1; round <= lastRound; round++) {
      const hands = deal(pool, random, [], players);
      const [mine, rival] = autoTurn(players, hands, pool, random);
      for (const action of mine.actions) stats.moves[action.move]++;
      const result = resolve(players, [mine, rival], round);
      result.players.forEach((next, i) => { stats.redraws[i] += players[i].redraws - next.redraws; });
      players = result.players;
      if (result.over) {
        stats.rounds += round;
        const diff = players[0].hp - players[1].hp;
        if (diff > 0) stats.wins++;
        else if (diff < 0) stats.losses++;
        else stats.draws++;
        break;
      }
    }
  }
  return stats;
}
