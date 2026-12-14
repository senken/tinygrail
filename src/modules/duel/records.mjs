export const recordLimit = 100;
export const minGames = 5;
export const dayNumber = time => Math.floor((time + 8 * 3600000) / 86400000);

// Store only what the report needs, never the deal pool, full hero, or market depth.
export function matchRecord(id, players, rounds, mode, drops, time = Date.now()) {
  const sides = players.map(({hero, hp}) => {
    const {Id, Name, Level, Tier, Refine, StarForces, Icon, Player} = hero;
    return {Id, Name, Level, Tier, Refine, StarForces, Icon, hp, Player: {Id: Player.Id, Nickname: Player.Nickname, Avatar: Player.Avatar}};
  });
  return {id, time, sides, mode, drops, rounds, outcome: Math.sign(sides[0].hp - sides[1].hp)};
}

export function addRecord(records, match) {
  if (records.some(item => item.id === match.id)) return records;
  return [match, ...records.slice(0, recordLimit - 1)];
}

export function recent(records, days, now = Date.now()) {
  const end = dayNumber(now);
  return records.filter(record => {
    const age = end - dayNumber(record.time);
    return age >= 0 && (!days || age < days);
  });
}

export function summary(records) {
  const wins = records.filter(r => r.outcome > 0).length;
  const draws = records.filter(r => r.outcome === 0).length;
  const games = records.length;
  return {games, wins, draws, losses: games - wins - draws, rate: games ? wins / games : 0};
}

export function rank(rows, minimum = minGames) {
  return rows.map(row => {
    const games = row.wins + row.draws + row.losses;
    return {...row, games, rate: games ? row.wins / games : 0, qualified: games >= minimum};
  }).sort((a, b) => Number(b.qualified) - Number(a.qualified) ||
    b.rate - a.rate || b.games - a.games || b.draws - a.draws ||
    (a.player?.Nickname ?? a.hero.Name).localeCompare(b.player?.Nickname ?? b.hero.Name, "zh-CN"));
}

export function standings(records) {
  const groups = new Map();
  for (const record of records) {
    const key = record.sides[0].Id ?? "rookie";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return rank(Array.from(groups.values(), games => ({hero: games[0].sides[0], ...summary(games)})));
}

// The character ID alone is not a temple identity: many players own the same character.
export const templeKey = temple => temple.Player?.Id && temple.Id
  ? temple.Player.Id + "/" + temple.Id : null;

export function templeStandings(records, mode = "") {
  const groups = new Map();
  for (const record of records) {
    record.sides.forEach((hero, side) => {
      const key = templeKey(hero);
      if (!key || (mode && mode !== (side ? "托管" : record.mode))) return;
      if (!groups.has(key)) groups.set(key, {hero, wins: 0, draws: 0, losses: 0});
      const group = groups.get(key);
      const outcome = side ? -record.outcome : record.outcome;
      group[outcome > 0 ? "wins" : outcome < 0 ? "losses" : "draws"]++;
    });
  }
  return rank([...groups.values()]);
}

export const challengeRange = 5;
const validRefine = temple => Number.isInteger(temple.Refine) && temple.Refine >= 0;

export function canChallenge(mine, target) {
  return !!(mine && target && templeKey(mine) && templeKey(target) &&
    mine.Player.Id !== target.Player.Id &&
    validRefine(mine) && validRefine(target) &&
    Math.abs(mine.Refine - target.Refine) <= challengeRange);
}

// Limit the initial simulation workload and include a spread of refinement levels.
export function sampleTemples(pool, limit = 32) {
  if (limit <= 0) return [];
  const sorted = pool.filter(item => templeKey(item) && validRefine(item)).sort((a, b) => a.Refine - b.Refine);
  if (limit === 1) return sorted.slice(0, 1);
  if (sorted.length <= limit) return sorted;
  return Array.from({length: limit}, (_, i) => sorted[Math.round(i * (sorted.length - 1) / (limit - 1))]);
}

// A human attacking an auto-controlled temple produces one manual and one
// automatic appearance. Never infer player identity from a nickname or avatar.
export function playerStandings(records, mode = "") {
  const groups = new Map();
  for (const record of records) {
    record.sides.forEach(({Player: player}, side) => {
      const control = side ? "托管" : record.mode;
      if ((mode && mode !== control) || !player.Id) return;
      if (!groups.has(player.Id)) {
        groups.set(player.Id, {player, wins: 0, draws: 0, losses: 0, defending: 0, automatic: 0});
      }
      const group = groups.get(player.Id);
      const result = side ? -record.outcome : record.outcome;
      group[result > 0 ? "wins" : result < 0 ? "losses" : "draws"]++;
      group.defending += side;
      group.automatic += Number(control === "托管");
    });
  }
  return rank([...groups.values()]);
}
