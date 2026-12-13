import {
  fighter, deal, auto, autoPlay, plan, power, resolve, moves, rookie, hold, holdLimit, drawCount,
  lastRound, cashScale, canRedraw, redraw, resonanceLimit, matchup, matchRange, matchTemples, simulate,
  dailyProgress, recordMatch
} from "./engine.mjs";
import { getLargeCover, normalizeAvatar } from "../../utils/oos.js";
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

function art(card) {
  const frame = row("duel-art", card.Name.slice(0, 1));
  if (card.Icon) {
    const image = element("img", "");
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

function panel(player, side) {
  const hero = player.hero;
  const temple = { Level: hero.Tier, Refine: hero.Refine };
  const theme = getTempleTheme(temple);
  const fill = row("duel-fill");
  fill.style.width = Math.max(0, player.hp / player.max * 100) + "%";
  const bonus = Math.max(0, Math.min(4, hero.Level - 1));
  const grade = element("span", "tc-grade " + theme.label, getTempleGrade(temple));
  const card = row("duel-panel tc-card " + theme.border, art(hero), row("duel-stats",
    owner(hero),
    row("duel-grade", grade, side === "对手" ? "对手 · 电脑代打" : "我方主将"),
    row("duel-identity", row("duel-name", hero.Name), element("b", "duel-refine", "+" + hero.Refine)),
    row("duel-meta", levelBadge(hero.Level), "　圣殿 Lv." + hero.Tier + "　首击 " + (player.first ? "+" + bonus : "已用")),
    row("duel-meta", "常驻攻击 +" + player.attackPermille / 10 + "%　", element("span", "duel-stock", "重抽 " + player.redraws + " 次")),
    row("duel-vitals", "能量 " + player.hp + " / " + player.max, element("span", "", "共鸣 " + player.reserve)),
    row("duel-track", fill)));
  card.style.setProperty("--tier", theme.color);
  card.dataset.finish = hero.Refine >= PLATINUM_REFINE_LEVEL ? "platinum" : hero.Refine >= 10 ? "radiant" : hero.Refine > 0 ? "refined" : "base";
  card.querySelector(".duel-refine").title = "精炼 +" + hero.Refine;
  return card;
}

function back() {
  const card = row("duel-back", row("duel-emblem", row("duel-grail")));
  card.setAttribute("aria-label", "对方暗牌");
  return card;
}

function face(card) {
  const picture = art(card);
  picture.append(levelBadge(card.Level));
  if (card.retained) picture.append(row("duel-kept", "留牌"));
  picture.title = card.Name + " · " + moves[card.specialty] + " +" + card.bonus;
  return picture;
}

function cardName(card) {
  const name = element("strong", "duel-card-name", card.Name);
  name.title = card.Name;
  return name;
}

const currency = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 2});
const money = value => "₵" + currency.format(value);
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
    row("", "充能 " + quote.ratio + " : 1，折合 " + quote.charge + " 股"));
  prices.append(info);
  return prices;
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

export function mountDuel(root, {Cards, Heroes, AsOf, Player, Opponents = []}) {
  if (Cards.length < drawCount + holdLimit) throw new Error("当前卡池不足，请稍后重试。");
  if (!AsOf || Cards.some(card => !(card.Price > 0 && card.Supply > 0) || !Array.isArray(card.Bids))) {
    throw new Error("缺少行情快照，请刷新后重试。");
  }
  const asOf = new Date(AsOf).toLocaleString("zh-CN", {hour12:false, timeZone:"Asia/Shanghai"});
  const heroes = [rookie, ...Heroes].map(item => ({...item, Player: Player || {Nickname: "试玩者"}}));
  let hero = heroes[1] || heroes[0];
  let players, round, hands, choices, opponent, boost, change, automatic;
  let history, seen, total, phase, timer, myCards, enemyCards, saved;
  let generation = 0;
  let motion = true;
  const motionButton = button("", () => {
    motion = !motion;
    showMotion();
  });

  function showMotion() {
    motionButton.textContent = motion ? "动效：完整" : "动效：简化";
    motionButton.title = "切换发牌、翻牌和结算动效";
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
    row("", "每日目标试玩：匹配胜利 1 局或打完 3 局，平局计入场次。完成前每连败一局，下次匹配优先降低 1 级圣殿和 5 级精炼，最多两档，最低为圣殿 Lv.1、精炼 +0。平局或任务完成后恢复普通匹配。对手使用其他玩家的公开圣殿，由电脑代打。退出、自定义陪练及批量模拟不计进度。进度仅在本次试玩中有效，不发奖励。"),
    row("", "精炼每级常驻攻击 +0.1%，最高 +2.5%，按整局累计攻击四舍五入。每 3 级获得 1 点初始共鸣，最多 3 点，每轮最多消耗 2 点。+3 可改专长。+15 / +20 / +25 每局可重抽 1 / 2 / 3 次，每轮最多一次，只能替换本轮新牌。托管会优先换掉较弱的未分配牌。"),
    row("", "每回合双方各抽 " + drawCount + " 张新牌，留牌额外追加。按刮刮乐抽样库存，每张随机 10–60 股，库存低于 10 股时取全部。整局含留牌使用同一快照，每张牌独立估价，不扣除真实库存。"),
    row("", "出售按公开买盘前十档从高到低估价，扣 0.5% 印花税，未成交部分不计。融资取最近约 2,000 股均价与现价较低者，无成交用现价；发行价托底、最高 ₵400，再乘股数和 80%。基价按原精度计算，回款四舍五入到分。不考虑个人成本、持仓及资格，非交易报价。"),
    row("", "每张攻击 = 10 × log₂(1 + 预计回款 / " + cashScale + ")。充能牌比主将低一级以内不折损，此后每低一级效率减半，最低 1/32，折合股数向上取整。回复 = 5 × log₂(1 + 折合股数 / 5)。基础点数四舍五入，专长另加 3–6 点，按钮已含专长。"),
    "左起同列交锋。出售遇融资攻击 +10；充能遇出售抵挡 12、反击 10；融资穿盾。先回后扣。保留的牌本轮空过，下轮追加在右侧，不参与克制，可继续保留。最多留两张，末轮必须打出。所有效果按本轮新抽张数折算。首击与共鸣额外加到总攻击，全充能时共鸣加回复。改专长只作用于一张不匹配的出牌，每局一次。第 6–8 轮双方额外扣 5、10、15。能量归零或满 8 轮时剩余能量高者胜。");
  const banner = row("duel-top", element("b", "", "圣殿对决"), element("span", "", "无收益 · 行情快照 " + asOf), motionButton, rules);
  if (root.parentElement === document.body) {
    const page = document.documentElement;
    const theme = button("切换明暗", () => {
      page.dataset.theme = page.dataset.theme === "dark" ? "light" : "dark";
    });
    page.dataset.theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    banner.insertBefore(theme, motionButton);
  }

  let custom = null;
  let daily = dailyProgress();
  const mission = () => row("duel-mission", element("b", "", daily.done ? "每日试玩 · 已完成" : "每日试玩 · " + daily.played + "/3"),
    element("span", "", daily.done ? "已恢复普通匹配" : daily.losses ? "下局降 " + daily.losses + " 档 · 再打 " + (3 - daily.played) + " 局必完成" : "胜 1 局或打完 3 局"));
  const currentHero = () => custom ? {...hero, ...custom.mine, Assets: 1, Sacrifices: 1} : hero;
  const rivals = () => custom
    ? Cards.map(card => ({...rookie, Name: card.Name, Icon: card.Icon, ...custom.rival, Player: {Nickname: "自定义陪练"}}))
    : matchTemples(Opponents, hero, daily.losses);

  function lobby() {
    cancel();
    phase = "lobby";
    rules.open = false;
    const picker = element("select", "");
    picker.setAttribute("aria-label", "出战圣殿");
    heroes.forEach((choice, index) => picker.add(new Option(choice.Name + "　+" + choice.Refine, index)));
    picker.selectedIndex = heroes.indexOf(hero);
    picker.onchange = () => { hero = heroes[picker.selectedIndex]; custom = null; lobby(); };
    const preview = row("duel-preview", panel(fighter(currentHero()), "我方"));
    const mode = element("span", "duel-mode");
    const options = element("details", "duel-lab", element("summary", "", "对战设置与批量模拟", mode));
    options.open = !!custom;
    const enabled = element("input", "");
    enabled.type = "checkbox";
    enabled.checked = !!custom;
    const toggleCustom = element("label", "duel-custom", enabled, "自定义双方数值 · 满能量开局");
    const grid = row("duel-grid", ...["", "人物等级", "圣殿等级", "精炼"].map(text => element("span", "", text)));
    const fields = [];
    const maxLevel = Math.max(10, hero.Level, ...Cards.map(card => card.Level));
    for (const [name, values] of [["我方", custom?.mine || hero], ["对手", custom?.rival || {...hero, Refine: 0}]]) {
      grid.append(element("b", "", name));
      const side = {};
      for (const [key, label, min, max] of [["Level", "人物等级", 1, maxLevel], ["Tier", "圣殿等级", 1, 3], ["Refine", "精炼", 0, 25]]) {
        const select = element("select", "");
        select.setAttribute("aria-label", name + label);
        for (let n = min; n <= max; n++) select.add(new Option((min ? "Lv." : "+") + n, n));
        select.value = Math.min(max, Math.max(min, values[key]));
        side[key] = select;
        grid.append(select);
      }
      fields.push(side);
    }
    const task = mission();
    const candidates = matchTemples(Opponents, hero, daily.losses);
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
      task.hidden = !!custom;
      hint.hidden = !!custom;
      run.disabled = manual.disabled = autoplay.disabled = !custom && !candidates.length;
      if (run.disabled) options.open = true;
      mode.textContent = custom ? "自定义陪练 · 不计任务" : "玩家圣殿 · 电脑代打";
    }
    function configure() {
      const read = side => ({Level: +side.Level.value, Tier: +side.Tier.value, Refine: +side.Refine.value});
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
    root.replaceChildren(banner, row("duel-lobby",
      row("duel-title", "选择出战圣殿"), picker, preview,
      row("duel-sub", Cards.length + " 名候选角色 · 每轮各抽 " + drawCount + " 张 · 最多保留 " + holdLimit + " 张"),
      task, options,
      row("duel-line", manual, autoplay)));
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
    const suggested = auto(players[0], hands[0], () => 0.5);
    choices = suggested.map((move, index) => choices[index] === hold ? hold : move);
    update();
  });
  const tools = row("duel-tools", resonance, convert, shortcut);
  const log = element("details", "duel-rules duel-log");
  const mid = row("duel-mid", turn, status, end);
  const summary = row("duel-summary");
  const bottom = row("duel-bottom", button("退出", lobby), assist, tools);
  arena.append(upper, enemy, mid, lower, mine, bottom, summary);

  function start(mode) {
    cancel();
    rules.open = false;
    players = matchup(currentHero(), rivals());
    automatic = mode;
    assist.textContent = automatic ? "接管" : "托管";
    history = [];
    saved = [];
    seen = new Map();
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
    hands = deal(Cards, Math.random, saved, players);
    opponent = autoPlay(players[1], hands[1], Cards);
    hands[1] = opponent.actions.map(action => action.card);
    choices = hands[0].map(() => null);
    boost = change = false;
    arena.classList.remove("duel-show");
    turn.replaceChildren(element("b", "", "第 " + round + " / 8 回合"), row("", "战资 " + total));
    upper.replaceChildren(panel(players[1], "对手"));
    lower.replaceChildren(panel(players[0], "我方"));
    enemyCards = hands[1].map(() => row("duel-slot", back()));
    myCards = hands[0].map((card, index) => fillSlot(row("duel-slot"), card, index));
    arrange(enemy, [...enemyCards, ...saved.map(() => row("duel-slot duel-extra", "留牌追加位"))]);
    arrange(mine, myCards);
    update();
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
    const swap = button("重抽", () => {
      if (phase !== "planning" || automatic) return;
      const next = redraw(players[0], hands[0], Cards, index);
      choices[index] = null;
      applyRedraw(next[index], index);
      update();
    }, "duel-redraw");
    swap.setAttribute("aria-label", "重抽 " + card.Name);
    const image = face(card);
    if (card.replaced) image.append(row("duel-kept", "已重抽"));
    image.append(swap);
    tile.replaceChildren(image, cardName(card), marketInfo(card), row("duel-skill"), buttons);
    return tile;
  }

  function applyRedraw(card, index) {
    hands[0][index] = card;
    lower.querySelector(".duel-stock").textContent = "重抽 " + (players[0].redraws - 1) + " 次";
    seen.set(card.replaced.Id, card.replaced);
    const tile = fillSlot(myCards[index], card, index);
    animate(tile, [{transform:"translateY(-24px) rotateY(82deg)", opacity:0}, {transform:"none", opacity:1}], 480);
  }

  function automate() {
    const suggested = autoPlay(players[0], hands[0], Cards, Math.random, choices);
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
    const allowRedraw = !locked && canRedraw(player, hands[0], Cards);
    myCards.forEach((tile, index) => {
      tile.classList.toggle("assigned", choices[index] != null);
      const card = hands[0][index];
      const altered = side.changed === index;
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
      row("", "预计回款 " + money(proceeds(side))),
      row("", round === lastRound ? "末轮不能留牌" : "保留 " + side.saved.length + " / 2 · 下轮追加"));
  }

  async function settle() {
    if (phase !== "planning" || choices.includes(null)) return;
    const session = generation;
    phase = "reveal";
    const plans = [plan(players[0], hands[0], choices, boost, change), opponent];
    const result = resolve(players, plans, round);
    saved = plans[0].saved;
    tools.hidden = true;
    end.disabled = true;
    end.textContent = "结算中";
    status.textContent = "对手揭牌";
    arena.classList.add("duel-show");
    myCards.forEach(tile => tile.querySelectorAll("button").forEach(control => { control.disabled = true; }));
    const flips = opponent.actions.map(async ({card, move, power}, index) => {
      const tile = enemyCards[index];
      const skill = opponent.changed === index ? move : card.specialty;
      const front = row("duel-front", face(card), cardName(card), marketInfo(card),
        row("duel-skill duel-type" + skill, (opponent.changed === index ? "改" : "") + moves[skill] + " +" + card.bonus),
        row("duel-action duel-type" + move, moves[move] + " " + power + " · " + actionValue(card, move)));
      await animate(tile, [{transform:"perspective(600px) rotateY(0)"}, {transform:"perspective(600px) rotateY(90deg)"}], 330, index * 170);
      if (session !== generation) return;
      tile.replaceChildren(front);
      await animate(tile, [{transform:"perspective(600px) rotateY(-90deg)"}, {transform:"perspective(600px) rotateY(0)"}], 330);
    });
    await Promise.all(flips);
    if (session !== generation) return;
    phase = "impact";
    status.textContent = "行动结算";
    const effects = [];
    result.lanes.forEach((text, index) => {
      const own = myCards[index];
      const other = enemyCards[index];
      const label = row("duel-effect", text);
      (other || own).append(label);
      const delay = index * 140;
      effects.push(animate(label, [{opacity:0}, {opacity:1}], 360, delay));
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
    for (const hand of hands) hand.forEach(card => seen.set(card.Id, card));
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
        (card.replaced ? card.replaced.Name + " 重抽为 " : "") + card.Name + " " + card.market.shares + "股 · " + moves[move] +
        (move === hold ? "" : " " + actionValue(card, move) + " → " + power + "点"));
      return row("", element("b", "", (index ? "对手" : "我方") + "  回款 " + money(proceeds(plans[index])) +
        "  攻 " + player.funds +
        "  回 " + player.heal + "  盾 " + player.shield + "  反 " + player.counter + "  受伤 " + player.damage +
        " → " + player.hp), row("", "精炼加攻 +" + player.bonus + "　共鸣 +" + plans[index].cost +
          (plans[index].changed >= 0 ? "　改专长 · " + plans[index].actions[plans[index].changed].card.Name : "")),
        row("", cards.join(" / ")));
    });
    const report = players.map((player, index) =>
      (index ? "对手" : "我方") + " +" + player.heal + "  −" + player.damage);
    status.replaceChildren(...report.map(line => row("", line)));
    summary.textContent = "第 " + round + " 回合　" + report.join("　·　");
    turn.lastChild.textContent = "战资 " + total;
    history.unshift(row("duel-entry", "第 " + round + " 回合" + (result.fatigue ? " · 疲劳 −" + result.fatigue : ""),
      ...entries, row("", result.lanes.join(" / "))));
    log.hidden = false;
    log.replaceChildren(element("summary", "", "战报 · " + round + " 回合"), ...history);
    await Promise.all(effects);
    if (session !== generation) return;
    end.textContent = result.over ? "对局结束" : "准备发牌";
    timer = setTimeout(result.over ? finish : next, automatic ? 500 : 900);
  }

  function finish() {
    clearTimeout(timer);
    phase = "finished";
    const diff = players[0].hp - players[1].hp;
    if (!custom) daily = recordMatch(daily, diff);
    const result = row("duel-finish", row("duel-title", diff > 0 ? "胜利 · 模拟 ₵" + Math.min(400, total * 2) : diff < 0 ? "惜败" : "平局"),
      row("duel-versus", owner(players[0].hero), element("b", "", players[0].hp + " : " + players[1].hp), owner(players[1].hero)),
      row("duel-sub", round + " 回合　对手由电脑代打　战资 " + total),
      row("duel-line", button("再来一局", () => start(automatic), "duel-primary"), button("更换主将", lobby)));
    if (!custom) result.insertBefore(mission(), result.lastChild);
    if (diff > 0) {
      const picks = new Set();
      const label = row("duel-sub", "模拟选奖 · 最多两名，不入账");
      const list = row("duel-picks");
      for (const card of seen.values()) {
        const item = button(row("", face(card), cardName(card)), () => {
          if (picks.has(card)) picks.delete(card);
          else if (picks.size < 2) picks.add(card);
          toggle(item, picks.has(card));
          label.textContent = "模拟选奖 " + picks.size + "/2 · 不入账";
        });
        item.setAttribute("aria-label", card.Name);
        list.append(item);
      }
      result.append(label, list);
    }
    root.replaceChildren(banner, result, log);
  }

  lobby();
  return cancel;
}
