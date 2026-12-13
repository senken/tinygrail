export const moves = ["出售", "融资", "充能", "保留"];
export const hold = 3;
export const holdLimit = 2;
export const lastRound = 8;
export const rookie = { Name: "见习主将", Level: 1, Tier: 1, Refine: 0, Assets: 1, Sacrifices: 1 };

export function fighter(hero = rookie) {
  const rank = Math.max(0, hero.Refine);
  const max = 100 + hero.Tier * 5;
  const ratio = Math.min(1, hero.Assets / Math.max(1, hero.Sacrifices));
  return {
    hero, max, hp: max - Math.floor(10 * (1 - ratio)),
    reserve: Math.min(10, Math.floor(Math.min(rank, 10) / 2) + Math.floor(Math.max(0, rank - 10) / 3)),
    convert: rank >= 3, first: true
  };
}

export function deal(pool, random = Math.random, saved = []) {
  const count = Math.min(pool.length - saved.length, 3 + Math.floor(random() * 3));
  return Array.from({length: 2}, (_, side) => {
    const deck = side ? pool.slice() : pool.filter(card => !saved.some(held => card.Id === held.Id));
    const fresh = Array.from({length: count}, () => {
      const [card] = deck.splice(Math.floor(random() * deck.length), 1);
      return {...card, specialty: Math.floor(random() * 3), bonus: 3 + Math.min(3, Math.max(0, card.Level - 1))};
    });
    return side ? fresh : fresh.concat(saved.map(card => ({...card, retained: true})));
  });
}

export function auto(player, hand, random = Math.random) {
  return hand.map(card => {
    const roll = random();
    if (roll < 0.45 && (player.hp < player.max || card.specialty !== 2)) return card.specialty;
    return roll < 0.65 ? 0 : roll < 0.9 || player.hp === player.max ? 1 : 2;
  });
}

export function power(card, move, change = false) {
  if (move === hold) return 0;
  return [18, 23, 10][move] + (change || card.specialty === move ? card.bonus : 0);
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
    return {card, move, power: power(card, move, index === changed)};
  });
  const attacks = actions.some(action => action && action.move < 2);
  const cost = boost ? Math.min(player.reserve, player.hero.Refine >= 10 ? 5 : 3) : 0;
  const first = player.first && attacks ? Math.min(4, Math.max(0, player.hero.Level - 1)) : 0;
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
    return {
      funds: Math.round(attack / count) + side.first + (side.attacks ? side.cost : 0),
      heal: Math.min(player.max - player.hp, Math.round(healing / count) + (side.attacks ? 0 : side.cost)),
      shield: Math.round(guard / count),
      counter: Math.round(retaliation / count)
    };
  });
  const next = players.map((player, index) => {
    const own = results[index];
    const incoming = results[1 - index];
    const damage = Math.max(0, incoming.funds - own.shield) + incoming.counter + fatigue;
    const side = plans[index];
    return {...player, ...own, damage, hp: player.hp + own.heal - damage,
      reserve: player.reserve - side.cost, first: player.first && !side.attacks,
      convert: player.convert && side.changed < 0};
  });
  return { players: next, lanes, fatigue, over: round >= lastRound || next.some(player => player.hp <= 0) };
}
