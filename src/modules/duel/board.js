import { fighter, deal, auto, plan, power, resolve, moves, rookie, hold, holdLimit, drawCount, lastRound, cashScale } from "./engine.mjs";
import { getLargeCover } from "../../utils/oos.js";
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

function panel(player, side) {
  const hero = player.hero;
  const temple = { Level: hero.Tier, Refine: hero.Refine };
  const theme = getTempleTheme(temple);
  const fill = row("duel-fill");
  fill.style.width = Math.max(0, player.hp / player.max * 100) + "%";
  const bonus = Math.max(0, Math.min(4, hero.Level - 1));
  const grade = element("span", "tc-grade " + theme.label, getTempleGrade(temple));
  const card = row("duel-panel tc-card " + theme.border, art(hero), row("duel-stats",
    row("duel-grade", grade, side + "主将"),
    row("duel-identity", row("duel-name", hero.Name), element("b", "duel-refine", "+" + hero.Refine)),
    row("duel-meta", levelBadge(hero.Level), "　圣殿 Lv." + hero.Tier + "　首击 " + (player.first ? "+" + bonus : "已用")),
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

export function mountDuel(root, {Cards, Heroes, AsOf}) {
  if (Cards.length < drawCount + holdLimit) throw new Error("当前卡池不足，请稍后重试。");
  if (!AsOf || Cards.some(card => !(card.Price > 0 && card.Supply > 0) || !Array.isArray(card.Bids))) {
    throw new Error("缺少行情快照，请刷新后重试。");
  }
  const asOf = new Date(AsOf).toLocaleString("zh-CN", {hour12:false, timeZone:"Asia/Shanghai"});
  let hero = Heroes[0] || rookie;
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

  function lobby() {
    cancel();
    phase = "lobby";
    rules.open = false;
    const picker = element("select", "");
    picker.setAttribute("aria-label", "出战圣殿");
    const heroes = [rookie, ...Heroes];
    heroes.forEach((choice, index) => picker.add(new Option(choice.Name + "　+" + choice.Refine, index)));
    picker.selectedIndex = heroes.indexOf(hero);
    picker.onchange = () => { hero = heroes[picker.selectedIndex]; lobby(); };
    root.replaceChildren(banner, row("duel-lobby",
      row("duel-title", "选择出战圣殿"), picker, panel(fighter(hero), "我方"),
      row("duel-sub", Cards.length + " 名候选角色 · 每轮各抽 " + drawCount + " 张 · 最多保留 " + holdLimit + " 张"),
      row("duel-line", button("手动开局", () => start(false), "duel-primary"), button("全自动代打", () => start(true)))));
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
    const rival = Cards[Math.floor(Math.random() * Cards.length)];
    players = [fighter(hero), fighter({...rookie, Name: rival.Name, Level: rival.Level, Icon: rival.Icon})];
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
    opponent = plan(players[1], hands[1], auto(players[1], hands[1]));
    choices = hands[0].map(() => null);
    boost = change = false;
    arena.classList.remove("duel-show");
    turn.replaceChildren(element("b", "", "第 " + round + " / 8 回合"), row("", "战资 " + total));
    upper.replaceChildren(panel(players[1], "对手"));
    lower.replaceChildren(panel(players[0], "我方"));
    enemyCards = hands[1].map(() => row("duel-slot", back()));
    myCards = hands[0].map((card, index) => {
      const tile = row("duel-slot", face(card), cardName(card), marketInfo(card), row("duel-skill"));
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
      tile.append(buttons);
      return tile;
    });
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

  function automate() {
    const suggested = auto(players[0], hands[0]);
    choices = choices.map((move, index) => move ?? suggested[index]);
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
    myCards.forEach((tile, index) => {
      tile.classList.toggle("assigned", choices[index] != null);
      const card = hands[0][index];
      const altered = side.changed === index;
      const skill = altered ? choices[index] : card.specialty;
      const badge = tile.querySelector(".duel-skill");
      badge.className = "duel-skill duel-type" + skill;
      badge.textContent = (altered ? "改" : "") + moves[skill] + " +" + card.bonus;
      tile.querySelectorAll("button").forEach((control, move) => {
        const selected = move === choices[index];
        toggle(control, selected);
        const keep = move === hold;
        const noBid = move === 0 && !card.market.filled;
        control.disabled = locked || noBid || (keep && (round === lastRound || (!selected && side.saved.length >= holdLimit)));
        if (keep) control.textContent = selected ? "已保留" : "保留";
        else control.replaceChildren(row("", moves[move] + (noBid ? "" : " " + power(card, move, altered && selected))),
          element("small", "", actionValue(card, move)));
      });
    });
    resonance.hidden = !player.reserve;
    resonance.textContent = "共鸣 +" + Math.min(player.reserve, hero.Refine >= 10 ? 5 : 3);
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
      const front = row("duel-front", face(card), cardName(card), marketInfo(card),
        row("duel-skill duel-type" + card.specialty, moves[card.specialty] + " +" + card.bonus),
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
        card.Name + " " + card.market.shares + "股 · " + moves[move] +
        (move === hold ? "" : " " + actionValue(card, move) + " → " + power + "点"));
      return row("", element("b", "", (index ? "对手" : "我方") + "  回款 " + money(proceeds(plans[index])) +
        "  攻 " + player.funds +
        "  回 " + player.heal + "  盾 " + player.shield + "  反 " + player.counter + "  受伤 " + player.damage +
        " → " + player.hp), row("", cards.join(" / ")));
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
    const result = row("duel-finish", row("duel-title", diff > 0 ? "胜利 · 模拟 ₵" + Math.min(400, total * 2) : diff < 0 ? "惜败" : "平局"),
      row("duel-sub", round + " 回合　我方 " + players[0].hp + " : " + players[1].hp + " 对手　战资 " + total),
      row("duel-line", button("再来一局", () => start(automatic), "duel-primary"), button("更换主将", lobby)));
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
