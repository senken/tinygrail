import {
  fighter, deal, auto, autoPlay, autoRedraw, plan, power, resolve, moves, rookie, hold, holdLimit, drawCount,
  lastRound, cashScale, canRedraw, redraw, resonanceLimit, matchup, matchRange, matchTemples, simulate,
  dailyProgress
} from "./engine.mjs";
import {
  account, begin, claim, complete, dailyLimit, defaultTicketUnits, drawRandom, leave, preview as payout, reserve,
  rewardBook, rewardCards, sharesPerTicket, ticketPrice, practiceOwner, transact as savePractice
} from "./rewards.mjs";
import {
  addRecord, canChallenge, challengeRange, dayNumber, matchRecord, minGames, playerStandings,
  rank, recent, recordLimit, sampleTemples, standings, summary as summarize, templeKey, templeStandings
} from "./records.mjs";
import { getLargeCover, normalizeAvatar } from "../../utils/oos.js";
import { startHint, ticketLabel } from "./status.mjs";
import { getLevelColor } from "../../utils/levelColor.js";
import { getTempleGrade, getTempleTheme, PLATINUM_REFINE_LEVEL } from "../../utils/templeTheme.js";

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

const row = (name, ...children) => element("div", name, ...children);
function button(label, click, style = "") {
  const control = element("button", style, label);
  control.type = "button";
  control.onclick = click;
  return control;
}

function art(card, lazy = false) {
  const frame = row("duel-art", card.Name.slice(0, 1));
  if (card.Icon) {
    const image = element("img", "");
    if (lazy) image.loading = "lazy";
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.onload = () => frame.firstChild.remove();
    image.onerror = () => {
      image.onerror = () => image.remove();
      if (/^(https?:)?\/\/lain\.bgm\.tv\//.test(card.Icon)) {
        image.src = card.Icon.replace(/^(https?:)?\/\//, "https://");
      } else image.remove();
    };
    image.src = getLargeCover(card.Icon);
    frame.append(image);
  }
  return frame;
}

function levelBadge(level) {
  const badge = element("span", "duel-level", "lv" + level);
  badge.style.backgroundColor = getLevelColor(level);
  badge.title = "人物等级";
  return badge;
}

function owner(hero) {
  const name = hero.Player.Nickname;
  const portrait = row("duel-avatar", Array.from(name)[0] || "杯");
  const image = element("img", "");
  image.alt = "";
  image.referrerPolicy = "no-referrer";
  image.onerror = () => image.remove();
  image.src = normalizeAvatar(hero.Player.Avatar).replace(/^\/\//, "https://");
  portrait.append(image);
  const label = element("b", "duel-nickname", name);
  label.title = name;
  return row("duel-owner", portrait, label);
}

function templeFrame(hero, ...children) {
  const theme = getTempleTheme({Level: hero.Tier, Refine: hero.Refine});
  const card = row("duel-panel tc-card " + theme.border, ...children);
  card.style.setProperty("--tier", theme.color);
  card.dataset.finish = hero.Refine >= PLATINUM_REFINE_LEVEL ? "platinum" : hero.Refine >= 10 ? "radiant" : hero.Refine > 0 ? "refined" : "base";
  return card;
}

function panel(player, side) {
  const hero = player.hero;
  const temple = { Level: hero.Tier, Refine: hero.Refine };
  const theme = getTempleTheme(temple);
  const fill = row("duel-fill");
  fill.style.width = Math.max(0, player.hp / player.max * 100) + "%";
  const bonus = player.opener ?? Math.max(0, Math.min(4, hero.Level - 1));
  const grade = element("span", "tc-grade " + theme.label, getTempleGrade(temple));
  const card = templeFrame(hero, art(hero), row("duel-stats",
    owner(hero),
    row("duel-grade", grade, side === "对手" ? "对手 · 电脑代打" : "我方主将"),
    row("duel-identity", row("duel-name", hero.Name), element("b", "duel-refine", "+" + hero.Refine)),
    row("duel-meta", levelBadge(hero.Level), "　圣殿 Lv." + hero.Tier + "　首击 " + (player.first ? "+" + bonus : "已用")),
    row("duel-meta", "星之力 " + (hero.StarForces || 0).toLocaleString("zh-CN") + "　星盾 " + (player.barrier || 0)),
    row("duel-meta", "精炼攻击 +" + player.attackPermille / 10 + "%　", element("span", "duel-stock", "重抽 " + player.redraws + " 次")),
    row("duel-vitals", "能量 " + player.hp + " / " + player.max, element("span", "", "共鸣 " + player.reserve)),
    row("duel-track", fill)));
  card.querySelector(".duel-refine").title = "精炼 +" + hero.Refine;
  return card;
}

function battleResult([mine, rival]) {
  function commander({hero}, side) {
    const portrait = art(hero);
    portrait.append(levelBadge(hero.Level));
    const name = row("duel-name", hero.Name);
    name.title = hero.Name;
    return templeFrame(hero, portrait, row("duel-stats",
      owner(hero),
      row("duel-identity", name, element("b", "duel-refine", "+" + hero.Refine)),
      row("duel-meta", side + " · 圣殿 Lv." + hero.Tier),
      row("duel-meta", "星之力 " + (hero.StarForces || 0).toLocaleString("zh-CN"))));
  }
  const diff = mine.hp - rival.hp;
  const score = row("duel-outcome", row("duel-title", diff > 0 ? "胜利" : diff < 0 ? "惜败" : "平局"),
    element("b", "", mine.hp + " : " + rival.hp));
  score.title = "终局能量 · 我方 / 对手";
  return row("duel-showdown", commander(mine, "我方"), score, commander(rival, "对手"));
}

function back() {
  const card = row("duel-back", row("duel-emblem", row("duel-grail")));
  card.setAttribute("aria-label", "对方暗牌");
  return card;
}

function face(card) {
  const picture = art(card);
  picture.append(levelBadge(card.Level));
  if (card.Lotus) {
    const seal = row("duel-lotus", "幻想乡 · 会心");
    seal.title = "出售、融资或充能点数 +50%，最多 +12，已计入牌面。奖励股数不翻倍。";
    picture.append(seal);
  }
  if (card.retained) picture.append(row("duel-kept", "留牌"));
  picture.title = card.Name + " · " + moves[card.specialty] + " +" + card.bonus;
  return picture;
}

function cardName(card) {
  const name = element("strong", "duel-card-name", (card.Lotus ? "✦ " : "") + card.Name);
  name.title = card.Name;
  return name;
}

const currency = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 2});
const money = value => (value < 0 ? "−₵" : "₵") + currency.format(Math.abs(value));
const cash = (card, move) => move === 0 ? card.market.sale : move === 1 ? card.market.finance : 0;
const proceeds = side => side.actions.reduce((sum, action) => sum + (action ? cash(action.card, action.move) : 0), 0);

function marketInfo(card) {
  const quote = card.market;
  const change = (card.Fluctuation * 100).toFixed(2);
  const prices = row("duel-market",
    element("b", "", quote.shares + " 股 × " + money(card.Price)),
    row("", "市值 " + money(quote.value)));
  const depth = card.Bids.map(bid => money(bid.Price) + " × " + bid.Amount).join("、");
  const summary = element("summary", "", "行情明细");
  const info = element("details", "duel-depth", summary,
    row("", "涨跌 " + change + "%　近期均价 " + (card.AveragePrice ? money(card.AveragePrice) : "无成交") +
      "　发行价 " + money(card.ListedPrice)),
    row("", "公开买盘：" + (depth || "无买单")),
    row("", "售出 " + quote.filled + "/" + quote.shares + " 股，税后 " + money(quote.sale)),
    row("", "融资基价 " + money(quote.financePrice) + " × " + quote.shares + " 股 × 80% ≈ " + money(quote.finance)),
    row("", "领奖充能 " + quote.ratio + " : 1，折合 " + quote.charge + " 股"));
  prices.append(info);
  return prices;
}

function enemyFace(card) {
  if (!card.market) return back(); // Old servers do not include the opposing hand.
  const art = face(card);
  if (card.redrawn || card.replaced) art.append(row("duel-kept", "已重抽"));
  const values = moves.slice(0, 3).map((name, move) => {
    const unavailable = move === 0 && !card.market.filled;
    const value = element("span", "duel-option duel-type" + move,
      element("span", "", name), element("b", "", unavailable ? "—" : power(card, move)));
    value.title = name + " · " + actionValue(card, move);
    return value;
  });
  return row("duel-front", art, cardName(card), marketInfo(card),
    row("duel-skill duel-type" + card.specialty, moves[card.specialty] + " +" + card.bonus),
    row("duel-options", ...values));
}

function actionValue(card, move) {
  if (move === 0 && !card.market.filled) return "无买单";
  if (move === 2) return "折合 " + card.market.charge + " 股";
  return money(cash(card, move));
}

function arrange(hand, tiles) {
  hand.replaceChildren(...tiles);
  for (const [index, tile] of tiles.entries()) {
    tile.style.setProperty("--stack", tiles.length - index);
    if (tile.classList.contains("duel-extra")) continue;
    tile.tabIndex = 0;
    const raise = () => {
      if (tile.classList.contains("duel-raised")) return;
      hand.querySelector(".duel-raised")?.classList.remove("duel-raised");
      tile.classList.add("duel-raised");
    };
    tile.addEventListener("focusin", raise);
    tile.onclick = raise;
    tile.onpointerenter = event => {
      if (event.pointerType === "mouse") raise();
    };
  }
  hand.onpointerleave = event => {
    if (event.pointerType === "mouse") hand.querySelector(".duel-raised")?.classList.remove("duel-raised");
  };
}

function toggle(control, active) {
  control.setAttribute("aria-pressed", String(active));
}

function roundEntry({title, sides, lanes}) {
  return row("duel-entry", title, ...sides.map(([stats, effects, cards]) =>
    row("", element("b", "", stats), row("", effects), row("", cards))), row("", lanes));
}

export function mountDuel(root, snapshot, options = {}) {
  const {Cards = [], Heroes, AsOf, Player, Opponents = []} = snapshot;
  const online = !!snapshot.online;
  let seat = snapshot.state, remaining = snapshot.remaining, pageIndex = 0;
  const api = options.api;
  async function send(operation, input = {}) {
    const revision = seat.revision;
    const requestId = crypto.randomUUID().replaceAll("-", "");
    const data = await api(operation, {...input, revision, requestId, owner: Player.Id});
    if (data.state) seat = data.state;
    if (data.repeated) throw new Error("该操作已完成，请查看最新进度");
    return data;
  }
  function fail(error) {
    cancel();
    root.inert = false;
    root.replaceChildren(banner, row("duel-lobby", row("duel-sub", error?.message || "连接中断，请恢复对局"),
      button("恢复最新进度", () => refresh())));
  }
  if (!online && Cards.length < drawCount + holdLimit) throw new Error("当前卡池不足，请稍后重试。");
  if (!online && (!AsOf || Cards.some(card => !(card.Price > 0 && card.Supply > 0) || !Array.isArray(card.Bids)))) {
    throw new Error("缺少行情快照，请刷新后重试。");
  }
  const asOf = new Date(AsOf).toLocaleString("zh-CN", {hour12:false, timeZone:"Asia/Shanghai"});
  const heroes = (Heroes.length ? Heroes : [rookie]).map(item => ({...item, Player: Player || {Nickname: "试玩者"}}));
  const roster = new Map(Opponents.filter(templeKey).map(item => [templeKey(item), item]));
  let challenge = null;
  let rankTab = 0, rankDays = "7", rankMode = "全部操作";
  let hero = heroes[0];
  let players, round, hands, choices, opponent, boost, change, automatic;
  let history, total, phase, timer, myCards, enemyCards, saved;
  const ownerId = practiceOwner(Player);
  const transact = (update, withRecords) => savePractice(ownerId, update, withRecords);
  let book = rewardBook(), storageError = "", matchId = null;
  let matchPool, random, rewardStatus, drops;
  const controlsUsed = new Set();
  let forecast = null;
  let units = online ? defaultTicketUnits(snapshot) : dailyLimit;
  let mockGap = false, mockShard = true;
  const wallet = () => account(book, ownerId);
  const daily = () => wallet().ticket?.progress || dailyProgress();
  const release = id => transact(state => leave(state, ownerId, id));

  async function refresh(message = "") {
    cancel();
    const session = generation;
    if (online) {
      try {
        const data = await api("lobby");
        if (session !== generation) return;
        if (data.Player.Id !== Player.Id) throw new Error("账号已切换，请重新打开对战");
        seat = data.state;
        remaining = data.remaining;
        units = defaultTicketUnits(data);
        Object.assign(snapshot, data);
        const previous = hero.Id;
        heroes.splice(0, heroes.length, ...(data.Heroes.length ? data.Heroes : [rookie]).map(h => ({...h, Player})));
        hero = heroes.find(h => h.Id === previous) || heroes[0];
        challenge = null;
        return lobby(message);
      } catch (e) { if (session === generation) fail(e); }
      return;
    }
    const id = matchId;
    matchId = null;
    try {
      book = await transact(state => {
        if (id) leave(state, ownerId, id);
        return state;
      });
      storageError = "";
    } catch (error) {
      storageError = error.message;
    }
    if (generation === session) lobby(message);
  }
  let generation = 0;
  let motion = true;
  const motionButton = button("", () => {
    motion = !motion;
    showMotion();
  });

  function showMotion() {
    root.classList.toggle("duel-motion", motion);
    motionButton.textContent = motion ? "动效：完整" : "动效：简化";
    motionButton.title = "切换发牌、出招和结算动效";
  }
  showMotion();

  function animate(node, frames, duration, delay = 0) {
    const effect = node.animate(motion ? frames : [{opacity: 0.35}, {opacity: 1}], {
      duration: motion ? duration : Math.min(280, duration),
      delay: motion ? delay : delay / 2, fill: "backwards", easing: "ease-in-out"
    });
    return effect.finished.catch(() => {});
  }

  function cancel() {
    generation++;
    clearTimeout(timer);
    root.getAnimations({subtree: true}).forEach(effect => effect.cancel());
  }

  const rules = element("details", "duel-rules", element("summary", "", "玩法"),
    row("", online ? "每日最多 3 份，胜 1 局或打完 3 局可领，连败最多降两档。关闭后可继续原局，15 分钟无出牌由电脑接管。待领奖 24 小时后全部保留，待重试 24 小时后退款。主动挑战只记战报。"
      : "模拟刮刮乐每天 3 份，按北京时间零点重置。胜 1 局或打完 3 局可领，退出或 15 分钟未结算释放锁定。"),
    row("", "达标局前 4 轮的 16 个发牌位置可计奖，留牌沿用原位置，重抽只替换原位置。按出牌股数分配，库存不足每缺 1 股退 ₵5。未成交、无法融资及充能余股保留。整批成功充能消耗 1 枚星光碎片。"),
    row("", "人物每高于 Lv.1 一级，首次攻击 +1，最多 +10。圣殿每级增加 6 点能量上限，未充满时开局至多少 10 点。该圣殿贡献的星之力提供一次性星盾，1 万为 6 点，最多 12 点，能抵挡攻击和反击，不能抵挡疲劳。"),
    row("", "幻想乡库存越多，抽中概率越高，每张新牌最高 2%，每方每局最多 1 张，重抽不出。会心使出牌点数增加 50%，最多 +12，已计入牌面。有奖票从原额度中最多分配 20 股幻想乡股份，库存或全服额度不足时优先分给普通牌。"),
    row("", "精炼前 25 级每级攻击 +0.4%，之后每级 +0.3%，+50 封顶，整局累计取整。每 3 级获得 1 点初始共鸣，最多 3 点，每轮最多消耗 2 点。+3 可改专长。+15 / +20 / +25 每局可重抽 1 / 2 / 3 次，每轮最多一次，只能替换本轮新牌。对手在发牌时完成重抽。托管根据双方明牌、能量和同列克制选择行动，看不到对方本轮的选择。"),
    row("", "每回合双方各抽 " + drawCount + " 张新牌，留牌额外追加。每张随机 10–60 股，库存低于 10 股时取全部。整局按同一行情快照估价。" +
      (online ? "普通牌沿用刮刮乐持仓池，同票重试沿用原卡池。最终数量和成交价以领奖确认页为准。切换托管后由电脑决定本轮全部操作。" : "模拟对局不扣除真实库存。")),
    row("", "出售按公开买盘前十档从高到低估价，扣 0.5% 印花税，未成交部分不计。融资取最近约 2,000 股均价与现价较低者，无成交用现价；发行价托底、最高 ₵400，再乘股数和 80%。基价按原精度计算，回款四舍五入到分。不考虑个人成本、持仓及资格，非交易报价。"),
    row("", "每张攻击 = 16 × log₂(1 + 预计回款 / " + cashScale + ")，基础上限 72。战斗回复 = 4 × log₂(1 + 本牌股数 / 5)，不受主将等级影响。基础点数四舍五入，专长另加 4–8 点，双方牌面已含专长。领奖充能仍按实际等级差折算，卡牌比主将低两级起效率逐级减半，最低 1/32。"),
    "左起同列交锋。出售遇融资攻击 +10；充能遇出售抵挡 12、反击 10；融资穿盾。先回后扣。保留的牌本轮空过，下轮追加在右侧，不参与克制，可继续保留。最多留两张，末轮必须打出。所有效果按本轮新抽张数折算。首击与共鸣额外加到总攻击，全充能时共鸣加回复。改专长只作用于一张不匹配的出牌，每局一次。第 6–8 轮双方额外扣 5、10、15。能量归零或满 8 轮时剩余能量高者胜。");
  const banner = row("duel-top", element("b", "", "圣殿对战"), element("span", "", online ? "服务端存档 · 战斗估价仅供参考" : "无收益 · 行情快照 " + asOf), motionButton, rules);
  if (root.parentElement === document.body) {
    const page = document.documentElement;
    const theme = button("切换明暗", () => {
      page.dataset.theme = page.dataset.theme === "dark" ? "light" : "dark";
    });
    page.dataset.theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    banner.insertBefore(theme, motionButton);
  }

  let custom = null;
  function mission() {
    const {ticket, used} = wallet();
    const progress = daily();
    const label = ticket?.phase === "pending" ? "模拟奖励待领取" : ticket?.phase === "playing" ? "已有对局进行中"
      : ticket ? "原票重试 · " + progress.played + "/3" : "今日模拟剩余 " + (dailyLimit - used) + " 份";
    const note = ticket?.phase === "pending" ? "已锁定 " + ticket.locked + " 股"
      : progress.losses ? "下局降 " + progress.losses + " 档 · 再打 " + (3 - progress.played) + " 局必完成"
      : !ticket && used >= dailyLimit ? "可继续自由练习" : "胜 1 局或打完 3 局";
    return row("duel-mission", element("b", "", label), element("span", "", note));
  }
  const currentHero = () => custom ? {...hero, ...custom.mine, Assets: 1, Sacrifices: 1} : hero;
  const rivals = () => challenge ? [challenge] : custom
    ? Cards.map(card => ({...rookie, Name: card.Name, Icon: card.Icon, ...custom.rival, Player: {Nickname: "自定义陪练"}}))
    : matchTemples(Opponents, hero, daily().losses);

  function onlineLobby(page, message) {
    const again = seat.phase === "retry";
    const active = seat.phase === "playing";
    const pending = seat.phase === "pending";
    if (message) page.append(row("duel-sub", message));
    const quota = ticketLabel(snapshot, remaining);
    const mission = row("duel-mission");
    const reminder = row("duel-sub");
    function showMission() {
      const note = seat.units ? "原票已完成 " + seat.attempts + "/3 局" :
        units ? "胜 1 局或完成 3 局" : "练习不发放奖励";
      mission.replaceChildren(quota, element("span", "", note));
      reminder.textContent = "15 分钟无出牌将自动接管" +
        (units ? " · 前四轮最多 16 个计奖位置 · 领奖前可选择全部保留" : "");
    }
    showMission();
    page.append(mission);
    if (active || pending) {
      const [a,b] = seat.game.players;
      page.append(row("duel-title", a.hero.Name + " 对 " + b.hero.Name),
        row("duel-sub", "第 " + seat.game.round + " 回合 · " + seat.game.locked + " 股预留"),
        button(pending ? "继续领奖" : "继续原局", resume, "duel-primary"));
    } else if (snapshot.accepting) {
      const select = element("select", "");
      select.setAttribute("aria-label","对战票档");
      if (again) select.add(new Option("原票再战 · 不重复扣款", units));
      else {
        select.add(new Option("免费练习 · 无收益", 0));
        for (let n = 1; snapshot.selling && n <= remaining; n++)
          select.add(new Option(n + " 倍对战 · " + money(n * ticketPrice) + " · 最多 " + n * sharesPerTicket + " 股", n));
      }
      select.value = units;
      select.onchange = () => { units = +select.value; showMission(); };
      page.append(select, reminder,
        row("duel-line",button("手动开局",()=>start(false),"duel-primary"),button("全自动代打",()=>start(true))));
    } else page.append(row("duel-sub","暂时停止新开对局"));
    if (seat.receipt) page.append(button("查看上次结算",()=>rewardsView(seat.receipt)));
  }

  function lobby(message = "") {
    cancel();
    phase = "lobby";
    rules.open = false;
    const picker = element("select", "");
    picker.setAttribute("aria-label", "出战圣殿");
    heroes.forEach((choice, index) => picker.add(new Option(
      choice.Name + "　+" + choice.Refine + "　圣殿 Lv." + choice.Tier, index)));
    picker.selectedIndex = heroes.indexOf(hero);
    picker.onchange = () => { hero = heroes[picker.selectedIndex]; custom = null; lobby(); };
    const preview = row("duel-preview", panel(fighter(currentHero()), "我方"));
    if (online) {
      const page = row("duel-lobby", row("duel-record-links", button("对局记录", () => showRecords(1)),
        button("胜率排行", () => showRecords(0))));
      if (seat.phase === "idle" || seat.phase === "retry")
        page.append(row("duel-title", snapshot.Heroes.length ? "选择出战圣殿 · " + heroes.length + " 座" : "见习主将"), picker, preview);
      onlineLobby(page,message);
      root.replaceChildren(banner,page);
      return;
    }
    const mode = element("span", "duel-mode");
    const options = element("details", "duel-lab", element("summary", "", "对战设置与批量模拟", mode));
    options.open = !!custom;
    const enabled = element("input", "");
    enabled.type = "checkbox";
    enabled.checked = !!custom;
    const toggleCustom = element("label", "duel-custom", enabled, "自定义双方数值 · 满能量开局");
    const grid = row("duel-grid", ...["", "人物等级", "圣殿等级", "精炼", "星之力"].map(text => element("span", "", text)));
    const fields = [];
    const maxLevel = Math.max(10, hero.Level, ...Cards.map(card => card.Level));
    for (const [name, values] of [["我方", custom?.mine || hero], ["对手", custom?.rival || {...hero, Refine: 0}]]) {
      grid.append(element("b", "", name));
      const side = {};
      for (const [key, label, min, max] of [["Level", "人物等级", 1, maxLevel], ["Tier", "圣殿等级", 1, 3], ["Refine", "精炼", 0, 50], ["StarForces", "星之力", 0, 1000000]]) {
        const select = element("select", "");
        select.setAttribute("aria-label", name + label);
        const current = Math.min(max, Math.max(min, values[key] || 0));
        if (key === "StarForces") {
          for (const n of [...new Set([0, 1000, 5000, 10000, 30000, 100000, current])].sort((a,b) => a-b))
            select.add(new Option(n, n));
        } else for (let n = min; n <= max; n++) select.add(new Option((min ? "Lv." : "+") + n, n));
        select.value = current;
        side[key] = select;
        grid.append(select);
      }
      fields.push(side);
    }
    const task = mission();
    const candidates = matchTemples(Opponents, hero, daily().losses);
    const {ticket, used, receipt} = wallet();
    const remaining = dailyLimit - used;
    const paid = !storageError && (ticket ? ticket.phase === "retry" : remaining > 0);
    units = ticket?.units ?? Math.min(units || dailyLimit, remaining);
    const rewards = row("duel-ticket", task);
    if (storageError || message) rewards.append(row("duel-sub", storageError || message));
    if (ticket?.phase === "playing") rewards.append(button("刷新对局状态", () => refresh()));
    if (ticket?.phase === "pending") rewards.append(button("继续模拟领奖", () => rewardsView(), "duel-primary"));
    else if (receipt) rewards.append(button("查看上次模拟回执", () => rewardsView(receipt)));
    if (paid) {
      const select = element("select", "");
      select.setAttribute("aria-label", "模拟票档");
      for (let n = 1; n <= (ticket?.units || remaining); n++) {
        select.add(new Option(n + " 份 · " + money(n * ticketPrice) + " · 最多 " + n * sharesPerTicket + " 股", n));
      }
      select.value = units;
      select.disabled = !!ticket;
      select.onchange = () => { units = +select.value; };
      const settings = element("details", "duel-rules", element("summary", "", "模拟充能设置"));
      const gap = element("input", ""), shard = element("input", "");
      gap.type = shard.type = "checkbox";
      gap.checked = mockGap;
      gap.disabled = !hero.Id;
      gap.onchange = () => { mockGap = gap.checked; };
      shard.checked = used ? !!wallet().shards : mockShard;
      shard.disabled = !!used;
      shard.onchange = () => { mockShard = shard.checked; };
      settings.append(element("label", "", gap, "主将模拟缺口 100 股（默认用圣殿快照）"),
        element("label", "", shard, "星光碎片 × 1（首局后按余额）"));
      rewards.append(select, settings, row("duel-sub", "前四轮最多 " + rewardCards + " 个计奖位置 · 重试免费 · 不扣真实资产"));
    }
    const hint = row("duel-sub", candidates.length
      ? "优先同级圣殿、精炼相差 " + matchRange + " 级以内。连败时降低匹配目标，候选不足时放宽范围。批量模拟按当前档位独立测试，不计任务。"
      : "暂无可匹配的玩家圣殿，请稍后重试或使用自定义陪练。");
    const count = element("select", "");
    count.setAttribute("aria-label", "模拟局数");
    for (const n of [100, 1000, 10000]) count.add(new Option(n.toLocaleString("zh-CN") + " 局", n));
    count.value = "1000";
    const output = row("duel-results");
    output.setAttribute("aria-live", "polite");
    const run = button("开始模拟", runBatch);
    const manual = button("手动开局", () => start(false), "duel-primary");
    const autoplay = button("全自动代打", () => start(true));
    function showMode() {
      grid.hidden = !custom;
      rewards.hidden = !!custom;
      manual.textContent = custom || paid ? "手动开局" : "手动练习";
      autoplay.textContent = custom || paid ? "全自动代打" : "自动练习";
      hint.hidden = !!custom;
      run.disabled = manual.disabled = autoplay.disabled = !custom && !candidates.length;
      if (run.disabled) options.open = true;
      mode.textContent = custom ? "自定义陪练 · 不计任务" : "玩家圣殿 · 电脑代打";
    }
    function configure() {
      const read = side => ({Level: +side.Level.value, Tier: +side.Tier.value, Refine: +side.Refine.value, StarForces: +side.StarForces.value});
      custom = enabled.checked ? {mine: read(fields[0]), rival: read(fields[1])} : null;
      showMode();
      preview.replaceChildren(panel(fighter(currentHero()), "我方"));
      output.replaceChildren();
    }
    enabled.onchange = grid.onchange = configure;
    count.onchange = () => output.replaceChildren();
    showMode();
    function runBatch() {
      const session = generation;
      const limit = +count.value;
      const mine = currentHero(), opponents = rivals();
      const controls = [picker, ...options.querySelectorAll("input,select,button")];
      controls.forEach(control => { control.disabled = true; });
      let stats, done = 0;
      function batch() {
        if (session !== generation) return;
        const size = Math.min(200, limit - done);
        stats = simulate(Cards, mine, opponents, size, Math.random, stats);
        done += size;
        if (done < limit) {
          output.textContent = "模拟中 " + done + " / " + limit;
          timer = setTimeout(batch, 0);
          return;
        }
        controls.forEach(control => { control.disabled = false; });
        const percent = value => (100 * value).toFixed(1) + "%";
        const average = value => (value / limit).toFixed(2);
        output.replaceChildren(
          row("duel-result-head", element("b", "", "我方胜率 " + percent(stats.wins / limit)),
            element("span", "", "平均 " + average(stats.rounds) + " 回合")),
          row("", stats.wins + " 胜　" + stats.draws + " 平　" + stats.losses + " 负"),
          row("", "我方出牌　" + stats.moves.map((n, i) => moves[i] + " " + percent(n / (stats.rounds * drawCount))).join("　")),
          row("", "场均重抽　我方 " + average(stats.redraws[0]) + " 次　对手 " + average(stats.redraws[1]) + " 次"));
      }
      batch();
    }
    options.append(toggleCustom, grid, hint, row("duel-line", count, run), output);
    const links = row("duel-record-links", button("对局记录", () => showRecords(1)),
      button("胜率排行", () => showRecords(0)));
    root.replaceChildren(banner, row("duel-lobby",
      links,
      row("duel-title", Heroes.length ? "选择出战圣殿 · " + Heroes.length + " 座" : "暂无可出战圣殿 · 使用见习主将"), picker, preview,
      row("duel-sub", Cards.length + " 名候选角色 · 每轮各抽 " + drawCount + " 张 · 最多保留 " + holdLimit + " 张"),
      rewards, options,
      row("duel-line", manual, autoplay)));
  }

  function returnToRanks() {
    cancel();
    challenge = null;
    if (options.target) options.close();
    else showRecords(rankTab);
  }

  function challengePicker(target) {
    cancel();
    phase = "challenge";
    custom = null;
    challenge = online ? target : roster.get(templeKey(target));
    const choices = heroes.filter(item => canChallenge(item, challenge))
      .sort((a, b) => Math.abs(a.Refine - challenge.Refine) - Math.abs(b.Refine - challenge.Refine));
    const back = button("返回排行", returnToRanks);
    const page = row("duel-lobby", row("duel-title", "挑战圣殿"));
    root.replaceChildren(banner, page);
    if (!choices.length) {
      page.append(row("duel-sub", "没有可出战的圣殿，请重新选择对手。"), back);
      return;
    }
    hero = choices.includes(hero) ? hero : choices[0];
    const picker = element("select", "");
    picker.setAttribute("aria-label", "选择挑战主将");
    choices.forEach((item, i) => picker.add(new Option(item.Name + "　+" + item.Refine + "　圣殿 Lv." + item.Tier, i)));
    picker.selectedIndex = choices.indexOf(hero);
    const mine = row("duel-preview", panel(fighter(hero), "我方"));
    picker.onchange = () => {
      hero = choices[picker.selectedIndex];
      mine.replaceChildren(panel(fighter(hero), "我方"));
    };
    page.append(row("duel-preview", panel(fighter(challenge), "对手")),
      row("duel-sub", "仅列出精炼相差 " + challengeRange + " 级以内的己方圣殿 · 只记战报，不计排名、不扣票、不领奖"),
      picker, mine, row("duel-line", button("手动挑战", () => start(false), "duel-primary"),
        button("托管挑战", () => start(true))), back);
  }

  async function showRecords(tab) {
    cancel();
    phase = "records";
    const session = generation;
    const page = row("duel-archive");
    const back = button("返回大厅", () => refresh());
    const tabs = ["圣殿胜率榜", "对局记录", "玩家胜率", "主将胜率"].map((name, i) =>
      button(name, () => { tab = i; render(); }));
    const header = row("duel-archive-head", owner(hero), back);
    const times = element("select", "");
    times.setAttribute("aria-label", "时间范围");
    for (const [label, value] of [["最近7天", 7], ["今日", 1], online ? ["最近30天",30] : ["最近 " + recordLimit + " 局", 0]]) {
      times.add(new Option(label, value));
    }
    times.value = rankDays;
    const modes = element("select", "");
    modes.setAttribute("aria-label", "操作类型");
    for (const name of ["全部操作", "手动", "托管", "混合"]) modes.add(new Option(name, name));
    modes.value = rankMode;
    const filters = row("duel-record-links", times, modes);
    const content = row("duel-archive-body", "读取对局记录…");
    if (!options.rankingsOnly) page.append(header);
    page.append(row("duel-line duel-archive-tabs", ...tabs), filters, content);
    if (options.rankingsOnly) root.replaceChildren(page);
    else root.replaceChildren(banner, page);
    let records, run = 0;
    times.onchange = modes.onchange = render;
    render();

    async function render() {
      const token = ++run;
      tabs.forEach((button, i) => toggle(button, i === tab));
      rankTab = tab;
      rankDays = times.value;
      rankMode = modes.value;
      content.replaceChildren();
      if (online && (tab === 0 || tab === 2)) {
        if (render.filter !== [tab,rankDays,rankMode].join("/")) pageIndex = 0;
        render.filter = [tab,rankDays,rankMode].join("/");
        const query = new URLSearchParams({days:rankDays, players:tab===2, page:pageIndex,
          mode:modes.selectedIndex ? modes.value : ""});
        content.append(row("duel-sub","全服 · 满 5 场上榜 · 保底匹配及电脑防守计榜 · 每日最多计 3 场免费随机练习 · 主动挑战不计榜"));
        try {
          const data = await api("ranking?" + query);
          if (session !== generation || token !== run) return;
          content.append(data.rows.length ? ranking(data.rows) : row("duel-empty","当前筛选下暂无满 5 场的记录"));
          const pager = row("duel-line");
          if (pageIndex) pager.append(button("上一页",()=>{pageIndex--;render();}));
          if (data.more) pager.append(button("下一页",()=>{pageIndex++;render();}));
          if (pager.childElementCount) content.append(pager);
        } catch { if (token === run) content.append(button("重新加载排行榜",render)); }
        return;
      }
      if (!records) {
        content.append(row("duel-sub", "读取对局记录…"));
        try {
          records = online ? await api("history") : await transact((state, archive) => archive.matches, true);
        } catch {
          if (token === run) content.replaceChildren(button("重新读取战报", render));
          return;
        }
        if (session !== generation || token !== run) return;
        content.replaceChildren();
      }
      const period = recent(records, +times.value);
      const mode = modes.selectedIndex ? modes.value : "";
      const matches = period.filter(m => !mode || m.mode === mode);
      if (tab === 0) {
        const temples = templeStandings(period, mode).filter(entry => entry.qualified);
        content.append(row("duel-sub", "本机最近 " + recordLimit + " 局 · 双方分别统计，防守计入托管 · 满 " + minGames + " 场参与排名"));
        if (temples.length) content.append(ranking(temples));
        if (!mode || mode === "托管") return simulateHeroes(token);
        if (!temples.length) content.append(row("duel-empty", "当前筛选下暂无满 " + minGames + " 场的圣殿"));
        return;
      }
      const people = tab === 2 ? playerStandings(period, mode) : [];
      const stats = summarize(matches);
      const summary = row("duel-score-strip");
      for (const [title, value] of [["胜率", stats.games ? percent(stats.rate) : "—"],
        ["胜", stats.wins], ["平", stats.draws], ["负", stats.losses]]) {
        summary.append(row("", element("b", "", value), title));
      }
      if (tab === 2) {
        content.append(row("duel-mission", "本机交手玩家 · " + people.length + " 人",
          element("span", "", "双方各计一场 · 对方按托管统计")),
          row("duel-sub", "按每位玩家的操作方式筛选，含自由练习。仅统计本账号最近 " + recordLimit + " 局，不代表全服战绩。"));
      } else {
        content.append(summary, row("duel-sub", (online ? "账号" : "本机") + "最近 " + recordLimit + " 局 · 含主动挑战和练习"));
      }
      if (!(tab === 2 ? people.length : matches.length)) {
        content.append(row("duel-empty", records.length ? "当前筛选下没有对局" : "完成首局匹配后，这里会显示你的战绩。",
          button("查看圣殿胜率榜", () => { tab = 0; modes.selectedIndex = 0; render(); })));
      } else if (tab === 1) {
        content.append(row("duel-record-list", ...matches.map(recordRow)));
      } else {
        content.append(row("duel-sub", "胜率为胜场 ÷ 总场次 · 满 " + minGames + " 场上榜，同胜率优先场次多者"),
          ranking(tab === 2 ? people : standings(matches)));
      }
    }

    function percent(rate) {
      return (rate * 100).toFixed(1) + "%";
    }

    function recordRow(match) {
      const [mine, rival] = match.sides;
      const date = new Date(match.time).toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false
      });
      const result = match.outcome > 0 ? "胜利" : match.outcome < 0 ? "惜败" : "平局";
      const badge = element("b", match.outcome > 0 ? "duel-type2" : match.outcome < 0 ? "duel-loss" : "", result);
      const duel = row("duel-versus", row("duel-opponent", owner(mine), heroLabel(mine)),
        row("duel-final-score", badge, element("b", "", mine.hp + " : " + rival.hp)),
        row("duel-opponent", owner(rival), heroLabel(rival)));
      const label = match.challenge ? "主动挑战" : match.attempt ? "匹配第 " + match.attempt + " 局" : "自由练习";
      const meta = row("duel-record-meta", date + " · " + label + (match.drops ? " · 降 " + match.drops + " 档" : "") +
        " · 我方" + match.mode + " · " + match.rounds.length + " 回合" + (online ? (match.ranked ? " · 计榜" : " · 不计榜") : ""),
        element("span", "", "战报"));
      const detail = element("details", "duel-record", element("summary", "", duel, meta));
      detail.ontoggle = () => {
        if (!detail.open || detail.children.length > 1) return;
        if (match.locked != null) {
          const reward = match.reward;
          const note = reward ? "已领取 · 保留 " + reward.held + " 股 · 净额 " + money(reward.net) +
            " · 充能 +" + reward.gain + " · 星光碎片 × " + reward.shards
            : online ? "待领取 · 返回大厅领取" : dayNumber(match.time) === dayNumber(Date.now()) ? "待模拟领取 · 返回大厅领取" : "未领取 · 已过期";
          detail.append(row("duel-mission", match.locked + " 股 · " + note));
        }
        detail.append(row("duel-sub", "我方人物 Lv." + mine.Level + " · 对方人物 Lv." + rival.Level + " · 对方由电脑代打"),
          ...match.rounds.map(roundEntry));
      };
      return detail;
    }

    function heroLabel(item) {
      return row("duel-hero-label", item.Name + " +" + item.Refine + " · 圣殿 Lv." + item.Tier);
    }

    function ranking(rows) {
      const list = row(rows[0]?.hero ? "duel-record-list duel-temple-list" : "duel-record-list");
      for (const [i, entry] of rows.entries()) {
        const {hero: item, player, wins, draws, losses, rate, qualified} = entry;
        const fill = row("duel-fill");
        fill.style.width = percent(rate);
        const result = row("duel-rank", element("b", "duel-rank-num", qualified ? String(i + 1 + (online && tab!==3 ? pageIndex*30 : 0)) : "—"));
        const stats = wins + " 胜 · " + draws + " 平 · " + losses + " 负";
        const rateBox = row("duel-rate", element("b", "", percent(rate)), qualified ? "" : "待上榜");
        if (player) {
          const identity = owner({Player: player});
          if (player.Id === Player?.Id) identity.append(element("span", "duel-me", "我"));
          result.classList.add("duel-player-rank");
          result.append(row("duel-rank-info", identity, row("duel-track", fill),
            element("span", "", stats + "　托管 " + entry.automatic + " · 被匹配 " + entry.defending)), rateBox);
        } else {
          const own = item.Player.Id === Player?.Id;
          const target = online ? item : roster.get(templeKey(item));
          const eligible = (!online || snapshot.challenges) && heroes.some(h => canChallenge(h, target));
          const select = button(own ? "我的圣殿" : "挑战", () => {
            if (!eligible) return;
            if (options.onChallenge) options.onChallenge(target);
            else challengePicker(target);
          }, "duel-challenge");
          select.disabled = own || !eligible;
          const reason = own ? "" : !target ? "暂不可用" : !eligible ? "无合适主将" : "";
          select.title = own ? "不能挑战自己" : reason || "选择精炼相差不超过 " + challengeRange + " 级的圣殿";
          const picture = art(item, true);
          picture.append(levelBadge(item.Level));
          const frame = templeFrame(item, picture, element("span", "duel-rank-refine", "+" + item.Refine));
          result.classList.add("duel-temple-rank");
          result.append(frame, row("duel-rank-info", heroLabel(item), owner(item), row("duel-track", fill),
            element("span", "", stats)), row("duel-rank-action", rateBox, select, reason));
        }
        list.append(result);
      }
      return list;
    }

    function simulateHeroes(token) {
      const sample = sampleTemples(Opponents);
      if (!sample.length) return content.append(row("duel-empty", "当前没有可匹配的对手。"));
      const pool = [...heroes.filter(templeKey), ...sample];
      const trials = 100;
      const progress = row("duel-sub");
      progress.setAttribute("aria-live", "polite");
      content.append(row("duel-mission", element("b", "", "托管试算 · 每座 " + trials + " 局"),
        element("span", "", "本人圣殿与 " + sample.length + " 座公开圣殿 · 不计入实战")),
        row("duel-sub", "当前快照试算，不参与历史排名。挑战需要双方精炼相差不超过 " + challengeRange + " 级。"), progress);
      const results = [];
      function step() {
        if (session !== generation || run !== token) return;
        if (forecast) {
          progress.replaceWith(ranking(forecast));
          return;
        }
        const item = pool[results.length];
        const peers = Opponents.filter(r => r.Player?.Id !== item.Player.Id);
        if (item.Player.Id !== Player?.Id) peers.push(...heroes.filter(templeKey));
        if (peers.length) {
          const {wins, draws, losses} = simulate(Cards, item, matchTemples(peers, item), trials);
          results.push({hero: item, wins, draws, losses});
        } else return progress.replaceWith(row("duel-sub", "对手不足，暂时无法试算。"));
        progress.textContent = "模拟中 " + results.length + " / " + pool.length;
        if (results.length === pool.length) forecast = rank(results);
        timer = setTimeout(step, 0);
      }
      step();
    }
  }

  const arena = row("duel-arena");
  const enemy = row("duel-hand duel-enemy");
  const mine = row("duel-hand duel-mine");
  const upper = row("duel-upper");
  const lower = row("duel-lower");
  const status = row("duel-progress");
  status.setAttribute("aria-live", "polite");
  const turn = row("duel-round");
  const end = button("结束回合", settle, "duel-primary duel-end");
  const assist = button("托管", () => {
    automatic = !automatic;
    assist.textContent = automatic ? "接管" : "托管";
    if (phase !== "planning") return;
    clearTimeout(timer);
    if (automatic) automate();
    else update();
  });
  const resonance = button("", () => { boost = !boost; update(); });
  const convert = button("改专长", () => { change = !change; update(); });
  const shortcut = button("一键分配", () => {
    const suggested = auto(players[0], hands[0], () => 0.5, players[1], hands[1], choices.map(m => m === hold ? hold : null));
    choices = suggested;
    update();
  });
  const tools = row("duel-tools", resonance, convert, shortcut);
  const log = element("details", "duel-rules duel-log");
  const mid = row("duel-mid", turn, status, end);
  const guide = row("duel-guide", "同列克制　出售 → 融资 → 充能 → 出售", element("span", "", "描边表示你能克制的行动，结算时揭晓对手选择"));
  const summary = row("duel-summary");
  const bottom = row("duel-bottom", button("退出", () => challenge ? returnToRanks() : refresh()), assist, tools);
  arena.append(upper, enemy, guide, mid, lower, mine, bottom, summary);

  function resume() {
    cancel();
    const game = seat.game;
    players = game.players;
    hero = players[0].hero;
    challenge = game.challenge ? players[1].hero : null;
    history = game.history.slice();
    total = game.total;
    automatic = seat.auto;
    assist.textContent = automatic ? "接管" : "托管";
    matchPool = {length: game.poolSize};
    log.open = false;
    log.hidden = !history.length;
    log.replaceChildren(element("summary", "", "战报 · " + history.length + " 回合"), ...history.slice().reverse().map(roundEntry));
    if (seat.phase === "pending") return finish();
    summary.textContent = "";
    root.replaceChildren(banner, arena, log);
    next();
  }

  async function start(mode) {
    if (phase === "starting") return;
    if (challenge && !canChallenge(hero, challenge)) return returnToRanks();
    if (online) {
      const paid = !challenge && units > 0 && !seat.ticket;
      if (paid && !window.confirm("购买 " + units + " 份对战票，立即扣除 " + money(units * ticketPrice) +
        "。胜一局或完成三局可领，15 分钟无操作自动接管，24 小时未领奖默认全部保留。确认购买？")) return;
      phase = "starting";
      const session = generation;
      const cards = row("duel-start-cards", back(), back(), back());
      cards.setAttribute("aria-hidden", "true");
      const kind = challenge ? "主动挑战" : seat.ticket ? "原票再战" : paid ? units + " 倍对战" : "免费练习";
      const loading = row("duel-lobby duel-starting", cards, row("duel-title", "正在开始对战…"),
        row("duel-sub", hero.Name + " · " + kind + " · " + (mode ? "全自动代打" : "手动操作")),
        row("duel-sub", startHint(paid, !challenge && seat.ticket)));
      loading.setAttribute("role", "status");
      rules.open = false;
      root.replaceChildren(banner, loading);
      try {
        await send(challenge ? "challenge" : "start",{hero:hero.Id || 0, auto:mode, units:challenge ? 0 : units,
          rival:challenge?.Player.Id, temple:challenge?.Id});
        if (paid) options.sync();
        if (session === generation) resume();
      } catch(e) { if (session === generation) fail(e); }
      return;
    }
    cancel();
    phase = "starting";
    const session = generation;
    const ticket = wallet().ticket;
    if (!challenge && !custom && !storageError && (ticket ? ticket.phase === "retry" : units > 0)) {
      root.inert = true;
      try {
        const target = mockGap && hero.Id ? {...hero, Assets: hero.Sacrifices - 100} : hero;
        const state = await transact(state => {
          const user = account(state, ownerId);
          if (user.ticket?.id !== ticket?.id || user.used !== wallet().used) throw new Error("其他窗口已更新模拟进度。");
          if (!user.used) user.shards = Number(mockShard);
          const next = begin(state, ownerId, units, target);
          next.pool ??= Cards;
          return state;
        });
        const id = account(state, ownerId).ticket.id;
        if (generation !== session) return release(id);
        book = state;
        matchId = id;
      } catch (error) {
        return refresh(error.message);
      } finally {
        root.inert = false;
      }
    }
    rules.open = false;
    matchPool = matchId ? wallet().ticket.pool : Cards;
    rewardStatus = matchId ? "计奖 0 / " + rewardCards : "";
    drops = challenge ? 0 : daily().losses;
    players = matchup(currentHero(), rivals());
    automatic = mode;
    controlsUsed.clear();
    assist.textContent = automatic ? "接管" : "托管";
    history = [];
    saved = [];
    total = 0;
    log.open = false;
    log.hidden = true;
    summary.textContent = "";
    root.replaceChildren(banner, arena, log);
    next();
  }

  async function next() {
    clearTimeout(timer);
    const session = generation;
    phase = "dealing";
    round = history.length + 1;
    if (online) {
      hands = [seat.game.hand.slice(),seat.game.enemy ?? Array.from({length:drawCount},()=>({}))];
      saved = hands[0].filter(c=>c.retained);
      rewardStatus = seat.units ? "预留 " + seat.game.locked + " 股" : "无收益";
    } else {
      random = drawRandom(matchId && wallet().ticket, round);
      hands = deal(matchPool, random, saved, players);
      hands[1] = autoRedraw(players[1], hands[1], matchPool);
    }
    guide.hidden = !hands[1][0]?.market;
    guide.lastChild.textContent = online && seat.game.rules !== 2 ? "旧局沿用开局数值" : "描边表示你能克制的行动，结算时揭晓对手选择";
    choices = hands[0].map(() => null);
    boost = change = false;
    arena.classList.remove("duel-show");
    turn.replaceChildren(element("b", "", "第 " + round + " / 8 回合"), row("", rewardStatus || "战资 " + total));
    upper.replaceChildren(panel(players[1], "对手"));
    lower.replaceChildren(panel(players[0], "我方"));
    if (hands[1].some(c => c.redrawn || c.replaced))
      upper.querySelector(".duel-stock").textContent = "重抽 " + (players[1].redraws - 1) + " 次";
    enemyCards = hands[1].map(card => row("duel-slot", enemyFace(card)));
    myCards = hands[0].map((card, index) => fillSlot(row("duel-slot"), card, index));
    arrange(enemy, [...enemyCards, ...saved.map(() => row("duel-slot duel-extra", "留牌追加位"))]);
    arrange(mine, myCards);
    update();
    if (online && seat.game.rules === 2)
      turn.append(row("duel-chance", seat.game.lotusChance ? "新牌 · 幻想乡 " + (seat.game.lotusChance / 10000).toFixed(2) + "%" : "本局不再抽取幻想乡"));
    status.textContent = "正在发牌 · " + hands[1].length + " 张";
    const effects = [];
    for (const [side, slots] of [myCards, enemyCards].entries()) {
      slots.forEach((slot, index) => {
        if (hands[side][index].retained) return;
        effects.push(animate(slot, [
          {opacity:0, transform:"translate(120px," + (side ? "-60px" : "65px") + ") rotate(10deg) scale(.55)"},
          {opacity:1, transform:"translate(-4px,0) rotate(-2deg) scale(1.03)", offset:.78},
          {opacity:1, transform:"none"}
        ], 530, 155 * index));
      });
    }
    await Promise.all(effects);
    if (generation !== session) return;
    phase = "planning";
    if (automatic) automate();
    else update();
  }

  function fillSlot(tile, card, index) {
    const buttons = row("duel-choices");
    moves.forEach((name, move) => {
      const choice = button("", () => {
        if (phase !== "planning" || automatic) return;
        choices[index] = move;
        update();
      }, "duel-choice duel-type" + move);
      choice.setAttribute("aria-label", card.Name + " " + name);
      buttons.append(choice);
    });
    const swap = button("重抽", async () => {
      if (phase !== "planning" || automatic) return;
      if (online) {
        const session = generation;
        root.inert = true;
        try {
          await send("redraw",{index});
          if (session !== generation) return;
          choices[index] = null;
          applyRedraw(seat.game.hand[index],index);
          update();
        } catch(e) { if (session === generation) fail(e); }
        finally { root.inert = false; }
        return;
      }
      const next = redraw(players[0], hands[0], matchPool, index, random);
      choices[index] = null;
      applyRedraw(next[index], index);
      update();
    }, "duel-redraw");
    swap.setAttribute("aria-label", "重抽 " + card.Name);
    const image = face(card);
    if (online && seat.units && card.slot > rewardCards) image.append(row("duel-kept","仅战斗"));
    if (card.replaced) image.append(row("duel-kept", "已重抽"));
    image.append(swap);
    tile.replaceChildren(image, cardName(card), marketInfo(card), row("duel-skill"), buttons);
    return tile;
  }

  function applyRedraw(card, index) {
    hands[0][index] = card;
    lower.querySelector(".duel-stock").textContent = "重抽 " + (players[0].redraws - 1) + " 次";
    const tile = fillSlot(myCards[index], card, index);
    animate(tile, [{transform:"translateY(-24px) rotateY(82deg)", opacity:0}, {transform:"none", opacity:1}], 480);
  }

  function automate() {
    if (online) {
      update();
      timer = setTimeout(settle, 1100);
      return;
    }
    if (choices.some(move => move != null)) controlsUsed.add("手动");
    controlsUsed.add("托管");
    const suggested = autoPlay(players[0], hands[0], matchPool, random, choices, players[1], hands[1]);
    choices = suggested.actions.map(({card, move}, index) => {
      if (card !== hands[0][index]) applyRedraw(card, index);
      return move;
    });
    boost = players[0].reserve > 0;
    change = players[0].convert;
    update();
    timer = setTimeout(settle, 1100);
  }

  function update() {
    const player = players[0];
    const side = plan(player, hands[0], choices, boost, change);
    const assigned = choices.filter(move => move != null).length;
    const locked = automatic || phase !== "planning";
    const allowRedraw = !locked && canRedraw(player, hands[0], matchPool);
    myCards.forEach((tile, index) => {
      tile.classList.toggle("assigned", choices[index] != null);
      const card = hands[0][index];
      const altered = side.changed === index;
      enemyCards[index]?.querySelectorAll(".duel-option").forEach((value, move) => {
        const wins = choices[index] === (move + 2) % 3 && (move !== 0 || hands[1][index].market.filled);
        value.classList.toggle("duel-countered", !!wins);
      });
      const skill = altered ? choices[index] : card.specialty;
      const badge = tile.querySelector(".duel-skill");
      badge.className = "duel-skill duel-type" + skill;
      badge.textContent = (altered ? "改" : "") + moves[skill] + " +" + card.bonus;
      tile.querySelector(".duel-redraw").hidden = !allowRedraw || card.retained || choices[index] === hold;
      tile.querySelectorAll(".duel-choice").forEach((control, move) => {
        const selected = move === choices[index];
        toggle(control, selected);
        const keep = move === hold;
        const noBid = move === 0 && !card.market.filled;
        control.disabled = locked || noBid || (keep && (round === lastRound || (!selected && side.saved.length >= holdLimit)));
        if (keep) control.textContent = selected ? "已保留" : "保留";
        else control.replaceChildren(row("", moves[move] + (noBid ? "" : " " + power(card, move, altered && selected))),
          element("span", "duel-amount", actionValue(card, move)));
      });
    });
    resonance.hidden = !player.reserve;
    resonance.textContent = "共鸣 +" + Math.min(player.reserve, resonanceLimit);
    convert.hidden = !player.convert;
    toggle(resonance, boost);
    toggle(convert, change);
    tools.hidden = locked;
    end.disabled = locked || assigned !== choices.length;
    end.textContent = phase === "dealing" ? "发牌中" : automatic ? "托管中" : "结束回合";
    status.replaceChildren(element("b", "", "已分配 " + assigned + " / " + choices.length),
      row("", "战斗估价 " + money(proceeds(side))),
      row("", round === lastRound ? "末轮不能留牌" : "保留 " + side.saved.length + " / 2 · 下轮追加"));
  }

  async function settle() {
    if (phase !== "planning" || (!(online && automatic) && choices.includes(null))) return;
    if (!automatic) controlsUsed.add("手动");
    const session = generation;
    phase = "reveal";
    let plans, result;
    if (online) {
      try {
        end.disabled = true;
        const data = await send("action",{moves:automatic ? undefined : choices,auto:automatic,boost,change});
        if (session !== generation) return;
        result = data.turn;
        plans = result.plans;
        opponent = plans[1];
        choices = plans[0].actions.map(a => a.move);
        plans[0].actions.forEach(({card},i) => {
          if (hands[0][i].Id !== card.Id) applyRedraw(card,i);
        });
        boost = !!plans[0].cost;
        change = plans[0].changed >= 0;
        rewardStatus = seat.units && seat.game ? "预留 " + seat.game.locked + " 股" : "";
        update();
      } catch(e) { if (session === generation) fail(e); return; }
    } else {
      const reply = auto(players[1], hands[1], Math.random, players[0], hands[0]);
      opponent = plan(players[1], hands[1], reply, true, true);
      plans = [plan(players[0], hands[0], choices, boost, change), opponent];
    }
    if (matchId) {
      try {
        const id = matchId;
        const label = await transact(state => {
          const locked = reserve(state, ownerId, id, round, plans[0].actions);
          const count = account(state, ownerId).ticket.playedCards;
          return count === rewardCards ? "已锁定 " + locked + " 股" : "计奖 " + count + " / " + rewardCards;
        });
        if (session !== generation) return;
        rewardStatus = label;
        turn.lastChild.textContent = label;
      } catch (error) {
        if (session === generation) refresh(error.message);
        return;
      }
    }
    result ??= resolve(players, plans, round);
    saved = plans[0].saved;
    tools.hidden = true;
    end.disabled = true;
    end.textContent = "结算中";
    status.textContent = "揭晓对手行动";
    guide.hidden = true;
    arena.classList.add("duel-show");
    myCards.forEach(tile => tile.querySelectorAll("button").forEach(control => { control.disabled = true; }));
    const reveals = opponent.actions.map(async ({card, move, power}, index) => {
      const tile = enemyCards[index];
      const skill = opponent.changed === index ? move : card.specialty;
      const badge = row("duel-skill duel-type" + skill, (opponent.changed === index ? "改" : "") + moves[skill] + " +" + card.bonus);
      const action = row("duel-action duel-type" + move, moves[move] + " " + power + " · " + actionValue(card, move));
      const grid = tile.querySelector(".duel-options");
      if (grid) {
        await animate(grid, [{opacity:1}, {opacity:0,transform:"translateY(6px)"}], 180, index * 120);
        if (session !== generation) return;
        tile.querySelector(".duel-skill").replaceWith(badge);
        grid.replaceWith(action);
      } else tile.replaceChildren(row("duel-front", face(card), cardName(card), marketInfo(card), badge, action));
      await animate(action, [{opacity:0, transform:"scale(.7)"}, {transform:"scale(1.1)",offset:.7}, {opacity:1, transform:"none"}], 360);
    });
    await Promise.all(reveals);
    if (session !== generation) return;
    phase = "impact";
    status.textContent = "行动结算";
    const effects = [];
    result.lanes.forEach((text, index) => {
      const own = myCards[index];
      const other = enemyCards[index];
      const critical = plans.some(side => side.actions[index]?.card.Lotus && side.actions[index].move !== hold);
      const label = row("duel-effect" + (critical ? " duel-critical" : ""), (critical ? "✦ 会心 · " : "") + text);
      (other || own).append(label);
      const delay = index * 140;
      effects.push(animate(label, critical ? [{opacity:0,scale:.6}, {opacity:1,scale:1.15,offset:.7}, {scale:1}] : [{opacity:0}, {opacity:1}], 360, delay));
      for (const tile of [own, other]) {
        if (!tile) continue;
        const held = tile === own && choices[index] === hold;
        const offset = held ? 10 : tile === own ? -22 : 22;
        effects.push(animate(tile, [
          {transform:"none"},
          {transform:"translateY(" + offset + "px) scale(" + (held ? ".91" : "1.04") + ")", filter:"brightness(1.18)"},
          {transform:"none"}
        ], 530, delay));
      }
    });
    await Promise.all(effects);
    if (session !== generation) return;
    players = result.players;
    total += players[0].funds + players[1].funds;
    const entries = players.map((player, index) => {
      const area = index ? upper : lower;
      const oldBar = area.querySelector(".duel-fill");
      const info = panel(player, index ? "对手" : "我方");
      area.replaceChildren(info);
      const bar = info.querySelector(".duel-fill");
      animate(bar, [{width:oldBar.style.width}, {width:bar.style.width}], 850);
      const change = row("duel-float",
        element("b", "duel-type2", player.heal ? "+" + player.heal + " " : ""),
        element("b", "duel-loss", "−" + player.damage));
      info.append(change);
      effects.push(animate(change, [{opacity:0, transform:"translateY(14px)"}, {opacity:1, offset:.18},
        {opacity:1, offset:.85}, {opacity:0, transform:"translateY(-24px)"}], 1200).then(() => change.remove()));
      const cards = plans[index].actions.map(({card, move, power}) =>
        (card.Lotus ? "幻想乡·会心 " : "") + (card.replaced ? card.replaced.Name + " 重抽为 " : "") + card.Name + " " + card.market.shares + "股 · " + moves[move] +
        (move === hold ? "" : " " + actionValue(card, move) + " → " + power + "点"));
      return [(index ? "对手" : "我方") + "  估价 " + money(proceeds(plans[index])) +
        "  攻 " + player.funds +
        "  回 " + player.heal + "  盾 " + player.shield + "  反 " + player.counter + "  受伤 " + player.damage +
        " → " + player.hp, "精炼加攻 +" + player.bonus + "　共鸣 +" + plans[index].cost + "　星盾吸收 " + (player.absorbed || 0) +
          (plans[index].changed >= 0 ? "　改专长 · " + plans[index].actions[plans[index].changed].card.Name : ""),
        cards.join(" / ")];
    });
    const report = players.map((player, index) =>
      (index ? "对手" : "我方") + " +" + player.heal + "  −" + player.damage);
    status.replaceChildren(...report.map(line => row("", line)));
    summary.textContent = "第 " + round + " 回合　" + report.join("　·　");
    turn.children[1].textContent = rewardStatus || "战资 " + total;
    history.push({title: "第 " + round + " 回合" + (result.fatigue ? " · 疲劳 −" + result.fatigue : ""),
      sides: entries, lanes: result.lanes.join(" / ")});
    log.hidden = false;
    log.replaceChildren(element("summary", "", "战报 · " + round + " 回合"), ...history.slice().reverse().map(roundEntry));
    await Promise.all(effects);
    if (session !== generation) return;
    end.textContent = result.over ? "对局结束" : "准备发牌";
    timer = setTimeout(result.over ? finish : next, automatic ? 500 : 900);
  }

  async function finish() {
    clearTimeout(timer);
    phase = "finished";
    const session = generation;
    const diff = players[0].hp - players[1].hp;
    if (online) {
      const battle = battleResult(players);
      if (seat.phase === "pending") return rewardsView(null, battle);
      const back = challenge ? button("返回排行", returnToRanks) : button("返回大厅",()=>refresh());
      root.replaceChildren(banner,row("duel-finish", battle, row("duel-sub",challenge ? "主动挑战 · 不计排名" :
        seat.units ? "原票可再战 · 已完成 " + seat.attempts + " / 3" : "免费练习"), back),log);
      return;
    }
    const id = matchId;
    let warning = "";
    if (!custom) {
      try {
        const mode = controlsUsed.size > 1 ? "混合" : controlsUsed.has("托管") ? "托管" : "手动";
        const match = matchRecord(id, players, history, mode, drops);
        match.challenge = !!challenge;
        const state = await transact((state, archive) => {
          if (id) {
            const ticket = complete(state, ownerId, id, diff);
            match.attempt = ticket.progress.played;
            if (ticket.progress.done) match.locked = ticket.locked;
          } else match.id = "free-" + state.day + "-" + ++state.sequence;
          archive.matches = addRecord(archive.matches, match);
          return state;
        }, true);
        if (generation !== session) return;
        if (id) book = state;
        matchId = null;
      } catch (error) {
        if (generation !== session) return;
        if (id) return refresh(error.message);
        warning = " · 本局记录未保存";
      }
    }
    const battle = battleResult(players);
    if (id && daily().done) return rewardsView(null, battle);
    const result = row("duel-finish", battle,
      row("duel-sub", round + " 回合　对手由电脑代打　战资 " + total),
      id ? mission() : row("duel-sub", custom ? "自定义陪练 · 不计入战绩" :
        (challenge ? "主动挑战" : "自由练习") + " · 不计入模拟领奖" + warning),
      row("duel-line", button(id ? "原票再战" : "再来一局", () => start(automatic), "duel-primary"),
        button(challenge ? "返回排行" : "更换主将", () => challenge ? returnToRanks() : refresh())));
    root.replaceChildren(banner, result, log);
  }

  function rewardsView(receipt, battle) {
    const session = generation;
    const id = receipt?.id || (online ? seat.ticket : wallet().ticket.id);
    let quote, hash, quoteVersion = 0;
    const keep = new Set();
    const page = row("duel-rewards");
    if (battle) page.append(battle);
    const title = row("duel-title", receipt ? (online ? "结算回执" : "已模拟领取") : "选择要保留的股份");
    const receiptNote = receipt?.hero ? receipt.rows.map(item => item.card.Name).join("、") : "超时退款";
    const note = row("duel-sub", receipt ? (online ? receiptNote : "本机模拟回执 · 未交易、未入账")
      : "点击角色保留全部股份，其余按前四轮计奖牌的操作处理。无法处理的部分自动保留。" +
        (online ? "确认后将实际出售、融资和充能。24 小时未领取默认全部保留。" : ""));
    const tabs = row("duel-tabs"), grid = row("duel-picks"), totals = row("duel-totals");
    totals.setAttribute("aria-live", "polite");
    let filter = -1;
    const filters = ["全部", ...moves.slice(0, hold)].map((label, index) =>
      button(label, () => { filter = index - 1; grid.scrollTop = 0; render(); }));
    tabs.append(...filters);
    const all = button("全部保留", () => {
      for (const row of (online ? quote.rows : wallet().ticket.rows)) keep.add(row.card.Id);
      reprice();
    });
    const reset = button("恢复出牌", () => { keep.clear(); reprice(); });
    if (!receipt) tabs.append(all, reset);
    const back = button(receipt ? "返回大厅" : "稍后领取", () => refresh());
    const confirm = button(online ? "确认处理并领取" : "确认模拟领取", async () => {
      confirm.disabled = true;
      page.inert = true;
      try {
        if (online) {
          await send("claim",{keep:[...keep], quote:hash});
          options.sync();
          if (session === generation) rewardsView(seat.receipt,battle);
          return;
        }
        const state = await transact((state, archive) => {
          const {net, held, gain, shards} = claim(state, ownerId, id, keep);
          archive.matches = archive.matches.map(match => match.id === id
            ? {...match, reward: {net, held, gain, shards}} : match);
          return state;
        }, true);
        if (session !== generation) return;
        book = state;
        rewardsView(wallet().receipt, battle);
      } catch (error) {
        if (session === generation) online ? fail(error) : refresh(error.message);
      }
    }, "duel-primary");
    const controls = row("duel-line", back);
    if (!receipt) controls.append(confirm);
    const footer = row("duel-payout", totals, controls);
    page.append(title, note, tabs, grid, footer);
    root.replaceChildren(banner, page);
    if (battle) root.append(log);

    async function reprice() {
      if (!online || receipt) return render();
      const version = ++quoteVersion;
      confirm.disabled = all.disabled = reset.disabled = true;
      grid.inert = true;
      totals.textContent = "正在核对库存和报价…";
      try {
        const data = await send("preview",{keep:[...keep]});
        if (session !== generation || version !== quoteVersion) return;
        quote = data.quote;
        hash = data.hash;
        confirm.disabled = all.disabled = grid.inert = false;
        render();
      } catch(e) { if (session === generation) fail(e); }
    }

    function render() {
      if (online && !receipt && !quote) return;
      const result = receipt || quote || payout(book, ownerId, id, keep);
      const {hero, rows, locked, fee, refund, held, filled, sale, funded, financing, consumed, gain, capacity, shards, net} = result;
      filters.forEach((control, i) => toggle(control, i === filter + 1));
      reset.disabled = !keep.size;
      const scroll = grid.scrollTop;
      grid.replaceChildren();
      for (const item of rows) {
        const {card, amounts, count, plays, reasons} = item;
        if (filter >= 0 && !amounts[filter]) continue;
        const artBox = art(card);
        artBox.append(levelBadge(card.Level));
        const pick = button(artBox, () => {
          if (keep.has(card.Id)) keep.delete(card.Id);
          else keep.add(card.Id);
          reprice();
          grid.querySelector('[data-card="' + card.Id + '"]')?.focus({preventScroll:true});
        }, "duel-pick");
        pick.dataset.card = card.Id;
        pick.disabled = !!receipt;
        pick.setAttribute("aria-label", "保留 " + card.Name + " " + count + " 股");
        toggle(pick, item.kept);
        pick.append(cardName(card), element("b", "", (item.kept ? "✓ 已保留 " : "") + count + " 股"));
        const cardBox = row("duel-prize", pick);
        if (card.Lotus) cardBox.append(row("duel-origin", "✦ 幻想乡"));
        const actions = row("duel-split");
        actions.title = "对局原分配";
        if (item.kept) actions.classList.add("duel-overridden");
        amounts.forEach((n, move) => {
          if (n) actions.append(element("span", "duel-type" + move, moves[move] + " " + n));
        });
        const detail = element("details", "duel-depth", element("summary", "", "分配明细"),
          ...plays.map(p => row("", "第 " + p.round + " 轮 " + moves[p.move] + " " + p.weight + " → " + p.count + " 股")));
        if (item.filled) detail.append(row("", "卖出 " + item.filled + " 股 " + money(item.sale)));
        if (item.funded) detail.append(row("", "融资 " + item.funded + " 股 " + money(item.financing)));
        if (item.consumed) detail.append(row("", "消耗 " + item.consumed + " 股 · 充能 +" + item.gain));
        cardBox.append(actions);
        if (reasons.length) cardBox.append(row("duel-reason", reasons.join("、") + " · 留 " + item.held + " 股"));
        cardBox.append(detail);
        grid.append(cardBox);
      }
      if (!grid.childElementCount) grid.append(row("duel-sub", "没有对应股份"));
      grid.scrollTop = scroll;
      totals.replaceChildren(
        row("duel-payout-head", element("b", "", "共 " + locked + " 股 · 保留 " + held + " 股"),
          element("b", "", "现金净额 " + money(net))),
        row("", "售出 " + filled + " 股 " + money(sale) + "　融资 " + funded + " 股 " + money(financing) +
          "　票价 " + money(fee) + (refund ? "　库存不足退 " + money(refund) : "")),
        row("", (hero?.Name || "超时退款") + " · 消耗 " + consumed + " 股　充能 +" + gain + " / 缺口 " + capacity +
          "　星光碎片消耗 " + shards + " 枚"));
    }
    reprice();
  }

  const syncRankings = () => showRecords(rankTab);
  if (options.rankingsOnly) {
    window.addEventListener("tg-duel-closed", syncRankings);
    syncRankings();
  } else if (online && seat.phase === "playing") resume();
  else if (online && seat.phase !== "idle") lobby();
  else if (options.target) challengePicker(options.target);
  else if (online) lobby();
  else refresh();
  return () => {
    cancel();
    window.removeEventListener("tg-duel-closed", syncRankings);
    if (matchId) release(matchId).catch(() => {}); // Expiry is the fallback on tab close.
  };
}
