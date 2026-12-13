import { fighter, deal, auto, plan, power, resolve, moves, rookie } from "./engine.mjs";
import { getSmallCover } from "../../utils/oos.js";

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
    image.onerror = () => {
      image.onerror = () => image.remove();
      if (/^(https?:)?\/\/lain\.bgm\.tv\//.test(card.Icon)) {
        image.src = card.Icon.replace(/^(https?:)?\/\//, "https://");
      } else image.remove();
    };
    image.src = getSmallCover(card.Icon);
    frame.append(image);
  }
  return frame;
}

function panel(player, side) {
  const fill = row("duel-fill");
  fill.style.width = Math.max(0, player.hp / player.max * 100) + "%";
  const name = player.hero.Name + " +" + player.hero.Refine;
  return row("duel-panel", art(player.hero),
    row("duel-stats", row("duel-name", element("b", "", side), element("strong", "", name)),
      row("duel-track", fill), row("duel-vitals", player.hp + " / " + player.max, element("span", "", "共鸣 " + player.reserve))));
}

function back() {
  const card = row("duel-back", row("duel-sigil", "✦"));
  card.setAttribute("aria-label", "对方暗牌");
  return card;
}

function face(card) {
  const picture = art(card);
  const label = element("strong", "", card.Name);
  picture.append(row("duel-level", "Lv." + card.Level), label);
  picture.title = card.Name + " · " + moves[card.specialty] + " +" + card.bonus;
  return picture;
}

function toggle(control, active) {
  control.setAttribute("aria-pressed", String(active));
}

export function mountDuel(root, {Cards, Heroes}) {
  let hero = Heroes[0] || rookie;
  let players, round, hands, choices, opponent, boost, change, automatic;
  let history, seen, total, phase, timer, myCards, enemyCards;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const rules = element("details", "duel-rules", element("summary", "", "玩法"),
    "双方独立抽等量牌，左起同列交锋。出售遇融资攻击 +10；充能遇出售减伤 12、反击 10；融资穿盾。每张牌都能充能。专长已计入按钮数值。整手攻击、回复、减伤和反击分别除以手牌数并四舍五入，先回后扣。首击与共鸣额外加到总攻击，全充能时共鸣加回复。改专长作用于加成最高的一张不匹配牌，每局一次。第 6–8 轮双方额外扣 5、10、15。能量归零或满 8 轮时，剩余能量高者胜。");
  const banner = row("duel-top", element("b", "", "✦　圣殿对决"), "单人试玩 · 无收益", rules);

  function lobby() {
    clearTimeout(timer);
    phase = "lobby";
    rules.open = false;
    const picker = element("select", "");
    picker.setAttribute("aria-label", "出战圣殿");
    const heroes = [rookie, ...Heroes];
    heroes.forEach((choice, index) => picker.add(new Option(choice.Name + "　+" + choice.Refine, index)));
    picker.selectedIndex = heroes.indexOf(hero);
    picker.onchange = () => { hero = heroes[picker.selectedIndex]; lobby(); };
    const player = fighter(hero);
    root.replaceChildren(banner, row("duel-lobby",
      row("duel-fan", back(), back(), back()), row("duel-title", "选择出战圣殿"), picker,
      panel(player, "我方"), row("duel-sub", "人物 Lv." + hero.Level + " · " + hero.Tier + " 级圣殿 · 首击 +" +
        Math.max(0, Math.min(4, hero.Level - 1))),
      row("duel-sub", Cards.length + " 名候选角色 · 每张牌单独行动，双方同时结算"),
      row("duel-line", button("手动开局", () => start(false), "duel-primary"), button("全自动代打", () => start(true)))));
  }

  const arena = row("duel-arena");
  const enemy = row("duel-hand duel-enemy");
  const mine = row("duel-hand duel-mine");
  const upper = row("duel-hero duel-upper");
  const lower = row("duel-hero duel-lower");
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
    choices = hands[0].map(card => card.specialty);
    update();
  });
  const tools = row("duel-tools", resonance, convert, shortcut);
  const log = element("details", "duel-rules duel-log");
  const mid = row("duel-mid", turn, status, end);
  arena.append(enemy, upper, mid, lower, mine, tools);

  function start(mode) {
    clearTimeout(timer);
    rules.open = false;
    const rival = Cards[Math.floor(Math.random() * Cards.length)];
    players = [fighter(hero), fighter({...rookie, Name: rival.Name, Icon: rival.Icon})];
    automatic = mode;
    assist.textContent = automatic ? "接管" : "托管";
    history = [];
    seen = new Map();
    total = 0;
    log.open = false;
    log.hidden = true;
    root.replaceChildren(banner, arena, log);
    next();
  }

  function next() {
    phase = "planning";
    round = history.length + 1;
    hands = deal(Cards);
    opponent = plan(players[1], hands[1], auto(players[1], hands[1]));
    choices = hands[0].map(() => null);
    boost = change = false;
    arena.classList.remove("duel-impact", "duel-show");
    turn.replaceChildren(element("b", "", "第 " + round + " 回合"), row("", "战资 " + total));
    upper.replaceChildren(button("退出", lobby), panel(players[1], "对手"), assist);
    lower.replaceChildren(panel(players[0], "我方"));
    enemyCards = hands[1].map(() => row("duel-slot", back()));
    myCards = hands[0].map((card, index) => {
      const tile = row("duel-slot", face(card), row("duel-skill duel-type" + card.specialty,
        moves[card.specialty] + " +" + card.bonus));
      moves.forEach((name, move) => {
        const choice = button("", () => {
          if (phase !== "planning" || automatic) return;
          choices[index] = move;
          update();
        }, "duel-choice duel-type" + move);
        choice.setAttribute("aria-label", card.Name + " " + name);
        tile.append(choice);
      });
      return tile;
    });
    for (const slots of [myCards, enemyCards]) {
      slots.forEach((slot, index) => {
        slot.style.setProperty("--slot", index);
        slot.style.setProperty("--tilt", (index - (slots.length - 1) / 2) * 4 + "deg");
      });
    }
    enemy.replaceChildren(...enemyCards);
    mine.replaceChildren(...myCards);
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
        control.disabled = automatic;
        control.replaceChildren(moves[move], element("b", "", power(card, move, altered && selected)));
      });
    });
    resonance.hidden = !player.reserve;
    resonance.textContent = "共鸣 +" + Math.min(player.reserve, hero.Refine >= 10 ? 5 : 3);
    convert.hidden = !player.convert;
    toggle(resonance, boost);
    toggle(convert, change);
    tools.hidden = automatic;
    end.disabled = automatic || assigned !== choices.length;
    end.textContent = automatic ? "托管中" : "结束回合";
    status.replaceChildren(element("b", "", "已分配 " + assigned + " / " + choices.length),
      row("", end.disabled && !automatic ? "逐张选择行动" : "同列同时交锋"));
  }

  function settle() {
    if (phase !== "planning" || choices.includes(null)) return;
    phase = "reveal";
    const plans = [plan(players[0], hands[0], choices, boost, change), opponent];
    const result = resolve(players, plans, round);
    tools.hidden = true;
    end.disabled = true;
    end.textContent = "结算中";
    status.textContent = "双方已锁定";
    opponent.actions.forEach(({card, move, power}, index) => {
      enemyCards[index].append(row("duel-front", face(card),
        row("duel-type" + move, moves[move] + " " + power)));
      myCards[index].querySelectorAll("button").forEach(control => { control.disabled = true; });
    });
    timer = setTimeout(() => {
      status.textContent = "对手揭牌";
      arena.classList.add("duel-show");
      timer = setTimeout(impact, reduced.matches ? 200 : 1050);
    }, 550);

    function impact() {
      phase = "impact";
      arena.classList.add("duel-impact");
      players = result.players;
      total += players[0].funds + players[1].funds;
      for (const hand of hands) hand.forEach(card => seen.set(card.Id, card));
      result.lanes.forEach((text, index) => enemyCards[index].append(row("duel-effect", text)));
      const entries = players.map((player, index) => {
        const area = index ? upper : lower;
        const info = area.querySelector(".duel-panel");
        const bar = info.querySelector(".duel-fill");
        bar.style.width = Math.max(0, player.hp / player.max * 100) + "%";
        info.querySelector(".duel-vitals").replaceChildren(player.hp + " / " + player.max,
          element("span", "", "共鸣 " + player.reserve));
        info.append(row("duel-float", (player.heal ? "+" + player.heal + " " : "") + "−" + player.damage));
        const cards = plans[index].actions.map(action => action.card.Name + "·" + moves[action.move] + action.power);
        return row("", element("b", "", (index ? "对手" : "我方") + "  攻 " + player.funds +
          "  回 " + player.heal + "  盾 " + player.shield + "  反 " + player.counter + "  受伤 " + player.damage +
          " → " + player.hp), row("", cards.join(" / ")));
      });
      status.replaceChildren(...players.slice().reverse().map((player, index) =>
        row("", (index ? "我方" : "对手") + " +" + player.heal + "  −" + player.damage)));
      turn.lastChild.textContent = "战资 " + total;
      history.unshift(row("duel-entry", "第 " + round + " 回合" + (result.fatigue ? " · 疲劳 −" + result.fatigue : ""),
        ...entries, row("", result.lanes.join(" / "))));
      log.hidden = false;
      log.replaceChildren(element("summary", "", "战报 · " + round + " 回合"), ...history);
      timer = setTimeout(result.over ? finish : next, automatic ? 950 : 1900);
    }
  }

  function finish() {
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
        const item = button(face(card), () => {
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
  return () => clearTimeout(timer);
}
