export const moves = ["出售", "融资", "充能"];
export const rookie = { Name: "见习主将", Level: 1, Tier: 1, Refine: 0, Assets: 1, Sacrifices: 1 };

export function fighter(hero = rookie) {
  const rank = Math.max(0, hero.Refine);
  const max = 100 + hero.Tier * 5;
  const ratio = Math.min(1, hero.Assets / Math.max(1, hero.Sacrifices));
  return {
    hero, max, hp: max - Math.floor(10 * (1 - ratio)),
    reserve: Math.min(10, Math.floor(Math.min(rank, 10) / 2) + Math.floor(Math.max(0, rank - 10) / 3)),
    convert: rank >= 3, first: true, last: -1
  };
}

export function draw(pool, random = Math.random) {
  const deck = pool.slice();
  const count = Math.min(deck.length, 3 + Math.floor(random() * 3));
  return Array.from({length: count}, () => {
    const [card] = deck.splice(Math.floor(random() * deck.length), 1);
    return {...card, specialty: Math.floor(random() * 3), bonus: 3 + Math.min(3, Math.max(0, card.Level - 1))};
  });
}

export function preview(player, card, move, boost = false, convert = false) {
  const cost = boost ? Math.min(player.reserve, player.hero.Refine >= 10 ? 5 : 3) : 0;
  const change = convert && player.convert && card.specialty !== move;
  const skill = change || card.specialty === move ? card.bonus : 0;
  const first = player.first && move !== 2 ? Math.min(4, Math.max(0, player.hero.Level - 1)) : 0;
  return {move, card, cost, change, power: [18, 23, 10][move] + first + cost + skill};
}

export function auto(player, hand, random = Math.random) {
  const roll = random();
  const move = roll < 0.4 ? 0 : roll < 0.8 ? 1 : player.last === 2 || player.hp === player.max ? 0 : 2;
  const options = hand.map(card => preview(player, card, move, move !== 2, move !== 2));
  return options.sort((left, right) => right.power - left.power || Number(left.change) - Number(right.change))[0];
}

function attack(own, other) {
  if (own.move === 2) return 0;
  return own.power + (own.move === 0 && other.move === 1 ? 10 : 0);
}

export function resolve(players, actions, round) {
  const fatigue = Math.max(0, round - 5) * 5;
  const funds = actions.map((action, index) => attack(action, actions[1 - index]));
  const next = players.map((player, index) => {
    const own = actions[index];
    const other = actions[1 - index];
    if (own.move === 2 && player.last === 2) throw new Error("不能连续充能");
    const shield = own.move === 2 && other.move === 0 ? 12 : 0;
    const counter = own.move === 0 && other.move === 2 ? 10 : 0;
    const heal = own.move === 2 ? Math.min(player.max - player.hp, own.power) : 0;
    const damage = Math.max(0, funds[1 - index] - shield) + counter + fatigue;
    return {...player, hp: player.hp + heal - damage, last: own.move, heal, damage, shield, counter,
      reserve: player.reserve - own.cost, first: player.first && own.move === 2,
      convert: player.convert && !own.change};
  });
  return { players: next, funds, fatigue, over: round >= 8 || next.some(player => player.hp <= 0) };
}
