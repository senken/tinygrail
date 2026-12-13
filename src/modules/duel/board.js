import { fighter, draw, auto, preview, resolve, moves, rookie } from "./engine.mjs";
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
  return row("duel-panel", art(player.hero),
    row("duel-stats", element("strong", "", side + " · " + player.hero.Name),
      row("duel-track", fill), row("", player.hp + " / " + player.max + "　共鸣 " + player.reserve)));
}

export function mountDuel(root, {Cards, Heroes}) {
  let hero = Heroes[0] || rookie;
  let players, round, hand, selected, boost, change, automatic, timer, history, seen, total, over;
  const rules = element("details", "duel-rules", element("summary", "", "玩法与克制关系"),
    "双方共享手牌，各选一张同时行动。出售遇融资 +10 攻击；融资穿透护盾；充能遇出售减伤 12 并反击 10，不可连续充能。专长只加成同名动作。共鸣消耗储备，精炼 +3 起可改专长一次。第 6/7/8 轮各扣 5/10/15，能量归零或满 8 轮时剩余能量高者胜。");
  const banner = row("duel-top", "单人试玩 · 不扣款、不发奖、不保存", rules);

  function lobby() {
    clearTimeout(timer);
    const picker = element("select", "");
    picker.setAttribute("aria-label", "出战圣殿");
    const choices = [rookie, ...Heroes];
    choices.forEach((choice, index) => picker.add(new Option(choice.Name + "　+" + choice.Refine, index)));
    picker.selectedIndex = choices.indexOf(hero);
    picker.onchange = () => { hero = choices[picker.selectedIndex]; lobby(); };
    const player = fighter(hero);
    root.replaceChildren(banner, row("duel-title", "选择出战圣殿"), picker,
      panel(player, "我方"), row("duel-sub", "人物 Lv." + hero.Level + " · " + hero.Tier + " 级圣殿 · 精炼 +" + hero.Refine +
        "　首击 +" + Math.max(0, Math.min(4, hero.Level - 1))),
      row("duel-sub", "对手：见习主将 AI　·　刮刮乐抽样 " + Cards.length + " 名角色"),
      row("duel-line", button("手动开局", () => start(false), "primary"), button("全自动代打", () => start(true))));
  }

  function start(mode) {
    players = [fighter(hero), fighter()];
    automatic = mode;
    history = [];
    seen = new Map();
    total = 0;
    over = false;
    next();
  }

  function next() {
    round = history.length + 1;
    hand = draw(Cards);
    hand.forEach(card => seen.set(card.Id, card));
    selected = 0;
    boost = change = false;
    render();
  }

  function play(action) {
    clearTimeout(timer);
    const actions = [action, auto(players[1], hand)];
    const result = resolve(players, actions, round);
    players = result.players;
    over = result.over;
    total += result.funds[0] + result.funds[1];
    const lines = actions.map((choice, index) => {
      const player = players[index];
      return row("", (index ? "AI" : "我方") + " · " + choice.card.Name + " " + moves[choice.move] +
        (choice.move === 2 ? " 回+" + player.heal : " 攻" + result.funds[index]) +
        (choice.cost ? " 共鸣+" + choice.cost : "") + (choice.change ? " 改专长" : "") +
        (player.shield ? " 抵挡12" : "") + (player.counter ? " 被反击10" : "") +
        "　受伤 " + player.damage + " → " + player.hp);
    });
    history.unshift(row("duel-entry", "第 " + round + " 轮" + (result.fatigue ? " · 双方疲劳 −" + result.fatigue : ""), ...lines));
    if (over) render();
    else next();
  }

  function controls() {
    const player = players[0];
    const cards = hand.map((card, index) => {
      const tile = button(art(card), () => { selected = index; render(); }, "duel-card" + (selected === index ? " chosen" : ""));
      tile.title = card.Name;
      tile.append(element("strong", "", card.Name), row("duel-type" + card.specialty, moves[card.specialty] + "+" + card.bonus));
      return tile;
    });
    const switches = row("duel-line");
    if (player.reserve) switches.append(button("共鸣 +" + Math.min(player.reserve, hero.Refine >= 10 ? 5 : 3),
      () => { boost = !boost; render(); }, boost ? "chosen" : ""));
    if (player.convert) switches.append(button("改专长 ×1", () => { change = !change; render(); }, change ? "chosen" : ""));
    const actions = moves.map((name, move) => {
      const action = preview(player, hand[selected], move, boost, change);
      const blocked = move === 2 && player.last === 2;
      const control = button(name + (blocked ? " 冷却" : " " + action.power), () => play(action), "duel-type" + move);
      control.disabled = blocked;
      return control;
    });
    return row("duel-controls", row("duel-hand", ...cards), row("duel-sub", hand[selected].Name + " · Lv." + hand[selected].Level +
      "　选牌后点操作出牌"), switches, row("duel-line", ...actions));
  }

  function finish() {
    const diff = players[0].hp - players[1].hp;
    const summary = row("duel-title", diff > 0 ? "胜利 · 模拟 ₵" + Math.min(400, total * 2) : diff < 0 ? "惜败" : "平局");
    const result = row("", summary, row("duel-line", button("再来一局", () => start(automatic), "primary"), button("更换主将", lobby)));
    if (diff > 0) {
      const picks = new Set();
      const label = row("duel-sub", "模拟选奖 · 最多两名，不入账");
      const list = row("duel-picks");
      for (const card of seen.values()) {
        const item = button(card.Name, () => {
          if (picks.has(card)) picks.delete(card);
          else if (picks.size < 2) picks.add(card);
          item.classList.toggle("chosen", picks.has(card));
          label.textContent = "模拟选奖 " + picks.size + "/2 · 不入账";
        });
        list.append(item);
      }
      result.append(label, list);
    }
    return result;
  }

  function render() {
    clearTimeout(timer);
    const bar = row("duel-line", "第 " + round + " / 8 轮　战资 " + total);
    if (!over) bar.append(button(automatic ? "接管" : "托管", () => { automatic = !automatic; render(); }), button("退出", lobby));
    const log = element("details", "duel-rules", element("summary", "", "此前战报"), ...history.slice(1));
    root.replaceChildren(banner, bar, row("duel-sides", panel(players[0], "我"), panel(players[1], "AI")),
      over ? finish() : controls());
    if (history.length) root.append(history[0]);
    if (history.length > 1) root.append(log);
    if (automatic && !over) timer = setTimeout(() => play(auto(players[0], hand)), 950);
  }

  lobby();
  return () => clearTimeout(timer);
}
